using System.IO.Compression;
using System.Text.RegularExpressions;
using FellowOakDicom;
using FellowOakDicom.Imaging;
using FellowOakDicom.IO.Buffer;
using RadiopaediaConnect.Data;
using RadiopaediaConnect.Models;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;
using SixLabors.ImageSharp.Processing;

namespace RadiopaediaConnect.Services
{
    /// <summary>
    /// Builds studies from files uploaded in the browser, as a source alongside the PACS.
    /// DICOM files are stored exactly as a C-MOVE would have stored them. Standard images
    /// (JPEG, PNG, WebP, ...) become one new Secondary Capture series per upload. Zips are
    /// unpacked first. Everything then goes through the normal case pipeline, anonymisation
    /// included, and expires after the usual retention period.
    /// </summary>
    public partial class UploadService
    {
        public const string SourceName = "uploads";
        public const string SourceLabel = "Uploaded files";

        public static readonly string[] ImageModalities = { "OT", "XR", "CT", "MR", "US", "NM", "PT", "MG", "XA", "RF", "DX", "ES", "XC" };

        private const long MaxZipEntryBytes = 2L * 1024 * 1024 * 1024;
        private const int MaxFiles = 20000;
        private const int MaxImageSide = 16384;

        private readonly DicomRepository _repository;
        private readonly ILogger<UploadService> _logger;

        public UploadService(DicomRepository repository, ILogger<UploadService> logger)
        {
            _repository = repository;
            _logger = logger;
        }

        public record UploadOptions(string? Title, string? Modality);

        public record UploadResult(
            List<string> StudyUids, int Studies, int Series, int DicomFiles, int Images, List<string> Skipped);

        private record Input(string Name, string Path);

        public async Task<UploadResult> ImportAsync(
            IReadOnlyList<IFormFile> files, UploadOptions options, string username, CancellationToken ct = default)
        {
            string tempDir = Path.Combine(_repository.GetStorageRoot(), "upload-tmp", Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tempDir);
            var skipped = new List<string>();

            try
            {
                var inputs = await UnpackAsync(files, tempDir, skipped, ct);

                var seriesTouched = new Dictionary<string, (string Study, string Series)>();
                var studyHeaders = new Dictionary<string, DicomDataset>();
                var studyModalities = new Dictionary<string, SortedSet<string>>();
                var images = new List<Input>();
                int dicomCount = 0;

                foreach (var input in inputs)
                {
                    ct.ThrowIfCancellationRequested();
                    var dicom = await TryOpenDicomAsync(input.Path);
                    if (dicom == null)
                    {
                        images.Add(input);
                        continue;
                    }

                    var ds = dicom.Dataset;
                    if (dicom.FileMetaInfo.MediaStorageSOPClassUID == DicomUID.MediaStorageDirectoryStorage)
                        continue; // DICOMDIR: just an index of the other files
                    if (!ds.Contains(DicomTag.PixelData))
                    {
                        skipped.Add($"{input.Name}: DICOM without images (e.g. a report)");
                        continue;
                    }

                    string studyUid, seriesUid, sopUid;
                    try
                    {
                        studyUid = DicomRepository.SanitizeDicomUid(ds.GetString(DicomTag.StudyInstanceUID));
                        seriesUid = DicomRepository.SanitizeDicomUid(ds.GetString(DicomTag.SeriesInstanceUID));
                        sopUid = DicomRepository.SanitizeDicomUid(ds.GetString(DicomTag.SOPInstanceUID));
                    }
                    catch (Exception)
                    {
                        skipped.Add($"{input.Name}: DICOM with missing or invalid UIDs");
                        continue;
                    }

                    string folder = _repository.GetSeriesStoragePath(studyUid, seriesUid);
                    Directory.CreateDirectory(folder);
                    File.Move(input.Path, Path.Combine(folder, sopUid + ".dcm"), overwrite: true);
                    dicomCount++;

                    seriesTouched[seriesUid] = (studyUid, seriesUid);
                    studyHeaders.TryAdd(studyUid, ds);
                    if (!studyModalities.TryGetValue(studyUid, out var mods))
                        studyModalities[studyUid] = mods = new SortedSet<string>();
                    mods.Add(ds.GetSingleValueOrDefault(DicomTag.Modality, "OT"));
                }

                var imageStudy = await StoreImagesAsync(images, options, skipped, ct);
                if (imageStudy != null)
                {
                    seriesTouched[imageStudy.Value.Series] = imageStudy.Value;
                    studyModalities[imageStudy.Value.Study] = new SortedSet<string> { NormaliseModality(options.Modality) };
                }

                foreach (var (studyUid, seriesUid) in seriesTouched.Values)
                    await RegisterSeriesAsync(studyUid, seriesUid);

                var studyUids = studyModalities.Keys.ToList();
                foreach (var studyUid in studyUids)
                {
                    studyHeaders.TryGetValue(studyUid, out var header);
                    await _repository.UpsertUploadedStudyAsync(BuildStudy(studyUid, header, options, username,
                        string.Join("\\", studyModalities[studyUid])));
                }

                int imageCount = imageStudy == null ? 0 : Directory.GetFiles(
                    _repository.GetSeriesStoragePath(imageStudy.Value.Study, imageStudy.Value.Series), "*.dcm").Length;

                _logger.LogInformation(
                    "[UPLOAD] {User} uploaded {Dicom} DICOM file(s) and {Images} image(s): {Studies} study(ies), {Series} series, {Skipped} skipped",
                    username, dicomCount, imageCount, studyUids.Count, seriesTouched.Count, skipped.Count);
                return new UploadResult(studyUids, studyUids.Count, seriesTouched.Count, dicomCount, imageCount, skipped);
            }
            finally
            {
                try { Directory.Delete(tempDir, true); }
                catch (Exception ex) { _logger.LogWarning("[UPLOAD] Could not remove {Path}: {Message}", tempDir, ex.Message); }
            }
        }

        // ── Unpacking ────────────────────────────────────────────────────────────────────

        /// <summary>Copies the uploads to disk, unpacking zips; returns them in natural name order.</summary>
        private async Task<List<Input>> UnpackAsync(IReadOnlyList<IFormFile> files, string tempDir, List<string> skipped, CancellationToken ct)
        {
            var inputs = new List<Input>();
            int n = 0;
            string NextPath() => Path.Combine(tempDir, (n++).ToString("D6"));

            foreach (var file in files)
            {
                if (inputs.Count >= MaxFiles) { skipped.Add($"More than {MaxFiles} files: the rest were ignored"); break; }
                string name = file.FileName;
                string path = NextPath();
                await using (var target = File.Create(path))
                    await file.CopyToAsync(target, ct);

                if (!IsZip(path))
                {
                    inputs.Add(new Input(name, path));
                    continue;
                }

                try
                {
                    using var zip = ZipFile.OpenRead(path);
                    foreach (var entry in zip.Entries)
                    {
                        if (entry.FullName.EndsWith('/') || entry.Length == 0) continue;
                        if (entry.FullName.StartsWith("__MACOSX/") || entry.Name.StartsWith("._") || entry.Name == ".DS_Store") continue;
                        if (inputs.Count >= MaxFiles) { skipped.Add($"More than {MaxFiles} files: the rest were ignored"); break; }
                        if (entry.Length > MaxZipEntryBytes) { skipped.Add($"{name}/{entry.FullName}: too large"); continue; }
                        // Entry names are only used for ordering and messages, never as paths
                        string entryPath = NextPath();
                        entry.ExtractToFile(entryPath);
                        inputs.Add(new Input($"{name}/{entry.FullName}", entryPath));
                    }
                }
                catch (InvalidDataException)
                {
                    skipped.Add($"{name}: damaged zip");
                }
                finally
                {
                    File.Delete(path);
                }
            }

            return inputs.OrderBy(i => NaturalKey(i.Name), StringComparer.Ordinal).ToList();
        }

        private static bool IsZip(string path)
        {
            Span<byte> head = stackalloc byte[4];
            using var fs = File.OpenRead(path);
            return fs.Read(head) == 4 && head[0] == 0x50 && head[1] == 0x4B && head[2] == 0x03 && head[3] == 0x04;
        }

        /// <summary>Pads numbers so "img2" sorts before "img10".</summary>
        private static string NaturalKey(string name) =>
            DigitsRegex().Replace(name.ToLowerInvariant(), m => m.Value.PadLeft(12, '0'));

        [GeneratedRegex(@"\d+")]
        private static partial Regex DigitsRegex();

        private static async Task<DicomFile?> TryOpenDicomAsync(string path)
        {
            try
            {
                var file = await DicomFile.OpenAsync(path, FileReadOption.SkipLargeTags);
                // fo-dicom accepts some non-DICOM files as headerless datasets; require the basics
                return file.Dataset.Contains(DicomTag.SOPInstanceUID) || file.FileMetaInfo.Contains(DicomTag.MediaStorageSOPClassUID)
                    ? file : null;
            }
            catch (Exception)
            {
                return null;
            }
        }

        // ── Standard images → one Secondary Capture series ─────────────────────────────

        private async Task<(string Study, string Series)?> StoreImagesAsync(
            List<Input> images, UploadOptions options, List<string> skipped, CancellationToken ct)
        {
            if (images.Count == 0) return null;

            string studyUid = DicomUIDGenerator.GenerateDerivedFromUUID().UID;
            string seriesUid = DicomUIDGenerator.GenerateDerivedFromUUID().UID;
            string modality = NormaliseModality(options.Modality);
            string title = string.IsNullOrWhiteSpace(options.Title) ? "Uploaded images" : options.Title.Trim();
            var now = DateTime.Now;
            string folder = _repository.GetSeriesStoragePath(studyUid, seriesUid);
            int instance = 0;

            foreach (var input in images)
            {
                ct.ThrowIfCancellationRequested();
                Image<Rgb24> image;
                try
                {
                    image = await Image.LoadAsync<Rgb24>(input.Path, ct);
                }
                catch (Exception)
                {
                    skipped.Add($"{input.Name}: not DICOM or a supported image");
                    continue;
                }

                using (image)
                {
                    if (image.Width > MaxImageSide || image.Height > MaxImageSide)
                    {
                        skipped.Add($"{input.Name}: larger than {MaxImageSide} pixels");
                        continue;
                    }
                    // Phone photos are often stored sideways with an orientation flag
                    image.Mutate(x => x.AutoOrient());

                    var ds = BuildSecondaryCapture(image, studyUid, seriesUid, modality, title, now, ++instance);
                    Directory.CreateDirectory(folder);
                    await new DicomFile(ds).SaveAsync(Path.Combine(folder, ds.GetString(DicomTag.SOPInstanceUID) + ".dcm"));
                }
            }

            return instance == 0 ? null : (studyUid, seriesUid);
        }

        private static DicomDataset BuildSecondaryCapture(
            Image<Rgb24> image, string studyUid, string seriesUid, string modality, string title, DateTime now, int instance)
        {
            int w = image.Width, h = image.Height;
            var rgb = new byte[w * h * 3];
            image.CopyPixelDataTo(rgb);

            bool grey = true;
            for (int i = 0; i < rgb.Length && grey; i += 3)
                grey = rgb[i] == rgb[i + 1] && rgb[i] == rgb[i + 2];

            byte[] pixels = rgb;
            if (grey)
            {
                pixels = new byte[w * h];
                for (int i = 0; i < pixels.Length; i++) pixels[i] = rgb[i * 3];
            }

            var ds = new DicomDataset(DicomTransferSyntax.ExplicitVRLittleEndian)
            {
                { DicomTag.SpecificCharacterSet, "ISO_IR 192" },
                { DicomTag.SOPClassUID, DicomUID.SecondaryCaptureImageStorage },
                { DicomTag.SOPInstanceUID, DicomUIDGenerator.GenerateDerivedFromUUID().UID },
                { DicomTag.StudyInstanceUID, studyUid },
                { DicomTag.SeriesInstanceUID, seriesUid },
                { DicomTag.PatientName, "Uploaded^Images" },
                { DicomTag.PatientID, "UPLOAD-" + studyUid[^8..] },
                { DicomTag.StudyDate, now.ToString("yyyyMMdd") },
                { DicomTag.StudyTime, now.ToString("HHmmss") },
                { DicomTag.StudyDescription, title },
                { DicomTag.SeriesDescription, title },
                { DicomTag.Modality, modality },
                { DicomTag.ConversionType, "WSD" },
                { DicomTag.SeriesNumber, 1 },
                { DicomTag.InstanceNumber, instance },
                { DicomTag.Rows, (ushort)h },
                { DicomTag.Columns, (ushort)w },
                { DicomTag.BitsAllocated, (ushort)8 },
                { DicomTag.BitsStored, (ushort)8 },
                { DicomTag.HighBit, (ushort)7 },
                { DicomTag.PixelRepresentation, (ushort)0 },
            };

            if (grey)
            {
                ds.Add(DicomTag.SamplesPerPixel, (ushort)1);
                ds.Add(DicomTag.PhotometricInterpretation, PhotometricInterpretation.Monochrome2.Value);
                ds.Add(DicomTag.WindowCenter, "127.5");
                ds.Add(DicomTag.WindowWidth, "256");
            }
            else
            {
                ds.Add(DicomTag.SamplesPerPixel, (ushort)3);
                ds.Add(DicomTag.PhotometricInterpretation, PhotometricInterpretation.Rgb.Value);
                ds.Add(DicomTag.PlanarConfiguration, (ushort)0);
            }

            var pixelData = DicomPixelData.Create(ds, true);
            pixelData.AddFrame(new MemoryByteBuffer(pixels));
            return ds;
        }

        public static string NormaliseModality(string? modality)
        {
            var m = modality?.Trim().ToUpperInvariant();
            return m != null && ImageModalities.Contains(m) ? m : "OT";
        }

        // ── Registering what was stored ──────────────────────────────────────────────────

        private async Task RegisterSeriesAsync(string studyUid, string seriesUid)
        {
            string folder = _repository.GetSeriesStoragePath(studyUid, seriesUid);
            var files = Directory.GetFiles(folder, "*.dcm");
            if (files.Length == 0) return;
            var first = await DicomFile.OpenAsync(files[0], FileReadOption.SkipLargeTags);
            await _repository.MarkSeriesAsRetrievedAsync(new DicomSeries
            {
                SeriesInstanceUid = seriesUid,
                StudyInstanceUid = studyUid,
                StoragePath = folder,
                IsRetrieved = true,
                LastAccessedAt = DateTime.UtcNow,
                RetrievedAt = DateTime.UtcNow,
                Modality = first.Dataset.GetSingleValueOrDefault(DicomTag.Modality, "OT"),
                SeriesDescription = first.Dataset.GetSingleValueOrDefault(DicomTag.SeriesDescription, "No Description"),
                NumberOfInstances = files.Length,
            });
        }

        private static UploadedStudy BuildStudy(string studyUid, DicomDataset? header, UploadOptions options, string username, string modalities)
        {
            if (header == null)
            {
                return new UploadedStudy
                {
                    StudyInstanceUid = studyUid,
                    UploadedBy = username,
                    UploadedAt = DateTime.UtcNow,
                    PatientName = "Uploaded^Images",
                    PatientId = "UPLOAD-" + studyUid[^8..],
                    StudyDate = DateTime.Now.ToString("yyyyMMdd"),
                    StudyDescription = string.IsNullOrWhiteSpace(options.Title) ? "Uploaded images" : options.Title.Trim(),
                    Modality = modalities,
                };
            }

            string Get(DicomTag tag) => header.GetSingleValueOrDefault(tag, string.Empty);
            string patientId = Get(DicomTag.PatientID);
            return new UploadedStudy
            {
                StudyInstanceUid = studyUid,
                UploadedBy = username,
                UploadedAt = DateTime.UtcNow,
                PatientName = Get(DicomTag.PatientName),
                // Without a patient ID, related-study lookups would match every ID-less upload
                PatientId = string.IsNullOrWhiteSpace(patientId) ? "UPLOAD-" + studyUid[^8..] : patientId,
                PatientSex = Get(DicomTag.PatientSex),
                PatientAge = Get(DicomTag.PatientAge),
                PatientBirthDate = Get(DicomTag.PatientBirthDate),
                StudyDate = Get(DicomTag.StudyDate),
                StudyDescription = Get(DicomTag.StudyDescription),
                AccessionNumber = Get(DicomTag.AccessionNumber),
                Modality = modalities,
            };
        }

        // ── Search, for the "Uploaded files" source ──────────────────────────────────────

        public async Task<List<DicomStudyDto>> FindStudiesAsync(DicomSearchCriteria criteria, string username)
        {
            var studies = await _repository.GetUploadedStudiesAsync(username);
            var results = new List<DicomStudyDto>();
            foreach (var s in studies)
            {
                // The draft screen looks up "related studies" by patient ID
                if (!string.IsNullOrEmpty(criteria.PatientId) && s.PatientId != criteria.PatientId) continue;
                if (!string.IsNullOrEmpty(criteria.AccessionNumber) && s.AccessionNumber != criteria.AccessionNumber) continue;
                if (!string.IsNullOrEmpty(criteria.PatientName) &&
                    !(s.PatientName ?? "").Contains(criteria.PatientName.Trim('*'), StringComparison.OrdinalIgnoreCase)) continue;

                var series = (await _repository.GetSeriesForStudyAsync(s.StudyInstanceUid)).ToList();
                results.Add(new DicomStudyDto
                {
                    StudyInstanceUid = s.StudyInstanceUid,
                    PatientName = s.PatientName ?? string.Empty,
                    PatientId = s.PatientId ?? string.Empty,
                    PatientSex = s.PatientSex ?? string.Empty,
                    PatientAge = s.PatientAge ?? string.Empty,
                    PatientBirthDate = ParseDate(s.PatientBirthDate) ?? new DateTime(),
                    StudyDate = ParseDate(s.StudyDate) ?? s.UploadedAt,
                    StudyDescription = s.StudyDescription ?? string.Empty,
                    AccessionNumber = s.AccessionNumber ?? string.Empty,
                    Modality = s.Modality ?? string.Empty,
                    InstanceCount = series.Sum(x => x.NumberOfInstances),
                    RemoteNodeName = SourceName,
                });
            }
            return results;
        }

        public async Task<List<DicomSeriesDto>> FindSeriesAsync(string studyUid)
        {
            var results = new List<DicomSeriesDto>();
            foreach (var s in await _repository.GetSeriesForStudyAsync(studyUid))
            {
                int number = 0;
                if (!string.IsNullOrEmpty(s.StoragePath) && Directory.Exists(s.StoragePath))
                {
                    var first = Directory.EnumerateFiles(s.StoragePath, "*.dcm").FirstOrDefault();
                    if (first == null) continue;
                    var file = await DicomFile.OpenAsync(first, FileReadOption.SkipLargeTags);
                    number = file.Dataset.GetSingleValueOrDefault(DicomTag.SeriesNumber, 0);
                }
                else continue;

                results.Add(new DicomSeriesDto
                {
                    SeriesInstanceUid = s.SeriesInstanceUid,
                    StudyInstanceUid = studyUid,
                    Modality = s.Modality,
                    SeriesDescription = s.SeriesDescription ?? string.Empty,
                    SeriesNumber = number,
                    InstanceCount = s.NumberOfInstances,
                    RemoteNodeName = SourceName,
                });
            }
            return results.OrderBy(r => r.SeriesNumber).ToList();
        }

        private static DateTime? ParseDate(string? dicomDate) =>
            DateTime.TryParseExact(dicomDate, "yyyyMMdd", null, System.Globalization.DateTimeStyles.None, out var d) ? d : null;
    }
}
