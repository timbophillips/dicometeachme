using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using RadiopaediaConnect.Models;

namespace RadiopaediaConnect.Services
{
    /// <summary>What an export produced, for the caller to report back.</summary>
    /// <param name="Folder">The unpacked case folder.</param>
    /// <param name="ZipPath">The same case as one zip bundle, next to the folder.</param>
    public record CaseExportResult(string Folder, string ZipPath, int Studies, int Series, int Frames, long Bytes);

    /// <summary>
    /// Teaching export: writes the selected series to a folder of frames plus a case.json, for
    /// the teaching web app to import. Same selection, retrieval, splitting and rendering as a
    /// Radiopaedia upload, but frames go through FrameEncoder and nothing leaves this machine.
    ///
    /// The folder holds no patient identifiers: study and series IDs are keyed hashes of the
    /// DICOM UIDs (stable across re-exports, not reversible without this install's key), and
    /// the only text is what the user typed into the case form plus series descriptions.
    /// Teaching structure (reveal steps, quizzes, sessions) belongs to the web app, not here.
    /// </summary>
    public partial class CaseProcessorService
    {
        public const int ExportSchemaVersion = 1;
        public const int TeachingSchemaVersion = 1;

        private static readonly JsonSerializerOptions ExportJson = new()
        {
            WriteIndented = true,
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        };

        /// <summary>
        /// WAILUKU_EXPORT_PATH if set, else "exports" under the app's data folder.
        /// </summary>
        public string GetExportRoot()
        {
            var env = Environment.GetEnvironmentVariable("WAILUKU_EXPORT_PATH");
            return string.IsNullOrWhiteSpace(env)
                ? Path.Combine(_repository.GetStorageRoot(), "exports")
                : env;
        }

        public async Task<CaseExportResult> ExportCaseAsync(SubmitCaseDto request, CancellationToken ct = default)
        {
            string exportRoot = GetExportRoot();
            Directory.CreateDirectory(exportRoot);

            byte[] idKey = LoadOrCreateExportIdKey();
            string folderName = $"{Slug(request.Title, "case")}-{DateTime.Now:yyyyMMdd-HHmmss}";
            string finalDir = Path.Combine(exportRoot, folderName);
            // Built under a temporary name and renamed at the end, so a failed export never
            // leaves a half-written case where the web app might import it.
            string workDir = Path.Combine(exportRoot, "." + folderName + ".partial");

            _logger.LogInformation("[EXPORT] Exporting '{Title}' to {Folder}", request.Title, finalDir);

            var manifest = new ExportManifest
            {
                SchemaVersion = ExportSchemaVersion,
                Generator = "wailuku",
                ExportedAt = DateTime.UtcNow,
                Case = new ExportCaseText
                {
                    Title = request.Title,
                    Presentation = NullIfBlank(request.Presentation),
                    Age = NullIfBlank(request.Age),
                    Sex = NullIfBlank(request.Sex),
                    Discussion = NullIfBlank(request.CaseDiscussion),
                },
            };

            int seriesCount = 0, frameCount = 0;
            try
            {
                Directory.CreateDirectory(workDir);

                foreach (var study in request.Studies)
                {
                    ct.ThrowIfCancellationRequested();
                    string studyId = ExportId(idKey, "study", study.StudyInstanceUid);
                    var studyOut = new ExportStudy
                    {
                        Id = studyId,
                        Order = manifest.Studies.Count,
                        Modality = study.Modality,
                        Findings = NullIfBlank(study.Findings),
                    };

                    foreach (var series in study.Series)
                    {
                        string dicomPath = await EnsureSeriesRetrievedAsync(
                            study.StudyInstanceUid, series.SeriesInstanceUid, study.RemoteNodeName);

                        foreach (var part in await ExpandSeriesForUploadAsync(dicomPath, series))
                        {
                            ct.ThrowIfCancellationRequested();
                            var seriesOut = await ExportSeriesAsync(
                                idKey, studyId, studyOut.Series.Count, dicomPath, part, workDir, ct);
                            if (seriesOut == null) continue;

                            studyOut.Series.Add(seriesOut);
                            seriesCount++;
                            frameCount += seriesOut.Frames.Count;
                        }
                    }

                    if (studyOut.Series.Count > 0) manifest.Studies.Add(studyOut);
                }

                if (frameCount == 0)
                    throw new InvalidOperationException("Nothing to export: no frames were selected.");

                await File.WriteAllTextAsync(
                    Path.Combine(workDir, "case.json"), JsonSerializer.Serialize(manifest, ExportJson), ct);

                // Empty teaching file, so every bundle has the same shape. The teaching
                // editor fills it in (reveal steps, quizzes, annotations, zoom presets).
                await File.WriteAllTextAsync(
                    Path.Combine(workDir, "teaching.json"),
                    JsonSerializer.Serialize(new { schemaVersion = TeachingSchemaVersion, parts = Array.Empty<object>() }, ExportJson),
                    ct);

                Directory.Move(workDir, finalDir);
            }
            catch
            {
                try { if (Directory.Exists(workDir)) Directory.Delete(workDir, true); }
                catch (Exception cleanupEx)
                {
                    _logger.LogWarning("[EXPORT] Could not remove {Path}: {Message}", workDir, cleanupEx.Message);
                }
                throw;
            }

            // The portable bundle: the same files in one zip. Frames are already compressed,
            // so they're stored rather than deflated again.
            string zipPath = finalDir + ".zip";
            System.IO.Compression.ZipFile.CreateFromDirectory(
                finalDir, zipPath, System.IO.Compression.CompressionLevel.NoCompression, includeBaseDirectory: false);

            long bytes = new FileInfo(zipPath).Length;
            _logger.LogInformation("[EXPORT] Done: {Studies} study(ies), {Series} series, {Frames} frame(s), {KB} KB in {Folder}",
                manifest.Studies.Count, seriesCount, frameCount, bytes / 1024, finalDir);

            return new CaseExportResult(finalDir, zipPath, manifest.Studies.Count, seriesCount, frameCount, bytes);
        }

        private async Task<ExportSeries?> ExportSeriesAsync(
            byte[] idKey, string studyId, int order, string dicomPath, SubmitCaseSeriesDto part,
            string workDir, CancellationToken ct)
        {
            var fileInfos = DicomFrameExpander.FilterToSubSeries(
                await DicomFrameExpander.ScanFilesAsync(Directory.GetFiles(dicomPath, "*.dcm")),
                part.SopInstanceUids);
            var frames = DicomFrameExpander.ApplyWindow(
                DicomFrameExpander.ExpandFrames(fileInfos), part.Start, part.End, part.Step);

            if (frames.Count == 0)
            {
                _logger.LogWarning("[EXPORT] Series {Series}: no frames selected, skipping.", part.LogName);
                return null;
            }

            string seriesId = ExportId(idKey, "series",
                part.IsSubSeries ? $"{part.SeriesInstanceUid}::{part.SubSeriesKey}" : part.SeriesInstanceUid);
            string relDir = Path.Combine("studies", studyId, seriesId);
            string absDir = Path.Combine(workDir, relDir);
            Directory.CreateDirectory(absDir);

            var output = part.Output ?? new OutputFormatDto();
            var seriesOut = new ExportSeries
            {
                Id = seriesId,
                Order = order,
                Label = string.IsNullOrEmpty(part.SubSeriesLabel)
                    ? part.SeriesDescription
                    : $"{part.SeriesDescription} — {part.SubSeriesLabel}",
                Modality = part.Modality,
                Window = part.Window,
                Crop = part.Crop,
                Format = FrameEncoder.Normalise(output.Format),
            };

            for (int i = 0; i < frames.Count; i++)
            {
                ct.ThrowIfCancellationRequested();
                using var rendered = await RenderFrameAsync(
                    frames[i].FilePath, frames[i].FrameIndex, part.Redactions, part.Window, part.Crop);

                int renderedW = rendered.Image.Width, renderedH = rendered.Image.Height;
                var encoded = await FrameEncoder.SaveAsync(rendered, Path.Combine(absDir, $"frame_{i:D4}"), output);

                if (i == 0)
                {
                    seriesOut.Width = encoded.Width;
                    seriesOut.Height = encoded.Height;
                    // Size of one output pixel: the rendered area's physical size over the
                    // output size. After aspect correction both come out (near) equal.
                    var src = rendered.Source;
                    if (src.RowSpacingMm is double row && src.ColumnSpacingMm is double col)
                    {
                        seriesOut.PixelSpacingMm = new[]
                        {
                            Math.Round(renderedH * row / encoded.Height, 4),
                            Math.Round(renderedW * col / encoded.Width, 4),
                        };
                    }
                }

                seriesOut.Frames.Add(Path.Combine(relDir, Path.GetFileName(encoded.Path)).Replace('\\', '/'));
            }

            _logger.LogInformation("[EXPORT] Series {Series}: {Count} frame(s), {W}x{H} {Format}",
                part.LogName, frames.Count, seriesOut.Width, seriesOut.Height, seriesOut.Format);
            return seriesOut;
        }

        /// <summary>
        /// Short ID for a study or series: HMAC-SHA256 of the UID under this install's key.
        /// The same UID always gets the same ID here (so a re-export lines up with the web
        /// app's existing reveal steps and annotations), but the UID can't be recovered from it.
        /// </summary>
        private static string ExportId(byte[] key, string kind, string uid)
        {
            var mac = HMACSHA256.HashData(key, Encoding.UTF8.GetBytes($"{kind}:{uid}"));
            return Convert.ToHexString(mac, 0, 8).ToLowerInvariant();
        }

        private byte[] LoadOrCreateExportIdKey()
        {
            string path = Path.Combine(_repository.GetStorageRoot(), "export-id.key");
            if (File.Exists(path))
            {
                var existing = File.ReadAllBytes(path);
                if (existing.Length >= 32) return existing;
            }
            var key = RandomNumberGenerator.GetBytes(32);
            File.WriteAllBytes(path, key);
            if (!OperatingSystem.IsWindows())
                File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            return key;
        }

        private static string Slug(string? text, string fallback)
        {
            var slug = System.Text.RegularExpressions.Regex.Replace(
                (text ?? string.Empty).Trim().ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-');
            if (slug.Length > 60) slug = slug[..60].TrimEnd('-');
            return slug.Length > 0 ? slug : fallback;
        }

        private static string? NullIfBlank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

        // ── case.json shape (schema version 1) ──────────────────────────────────────────

        private sealed class ExportManifest
        {
            public int SchemaVersion { get; set; }
            public string Generator { get; set; } = "";
            public DateTime ExportedAt { get; set; }
            public ExportCaseText Case { get; set; } = new();
            public List<ExportStudy> Studies { get; set; } = new();
        }

        private sealed class ExportCaseText
        {
            public string Title { get; set; } = "";
            public string? Presentation { get; set; }
            public string? Age { get; set; }
            public string? Sex { get; set; }
            public string? Discussion { get; set; }
        }

        private sealed class ExportStudy
        {
            public string Id { get; set; } = "";
            public int Order { get; set; }
            public string? Modality { get; set; }
            public string? Findings { get; set; }
            public List<ExportSeries> Series { get; set; } = new();
        }

        private sealed class ExportSeries
        {
            public string Id { get; set; } = "";
            public int Order { get; set; }
            public string? Label { get; set; }
            public string? Modality { get; set; }
            public WindowSettingsDto? Window { get; set; }
            public RedactionZoneDto? Crop { get; set; }
            public string Format { get; set; } = "jpeg";
            public int Width { get; set; }
            public int Height { get; set; }
            /// <summary>[row, column] size of one output pixel in mm, when the source says.</summary>
            public double[]? PixelSpacingMm { get; set; }
            public List<string> Frames { get; set; } = new();
        }
    }
}
