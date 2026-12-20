using System.Text.Json.Serialization;

namespace RadiopaediaConnect.Models
{
    public class SubmitCaseDto
    {
        public string Title { get; set; } = string.Empty;
        public string Presentation { get; set; } = string.Empty;

        public int System { get; set; }
        [JsonPropertyName("diagnostic_certainty")]
        public int DiagnosticCertainty { get; set; }        

        public string Age { get; set; } = string.Empty;
        public string Sex { get; set; } = string.Empty;

        // Patient demographics for display/search in My Cases
        public string PatientName { get; set; } = string.Empty;
        public string PatientId { get; set; } = string.Empty;
        public DateTime? PatientDob { get; set; }

        [JsonPropertyName("body")]
        public string CaseDiscussion { get; set; } = string.Empty;

        public List<SubmitCaseStudyDto> Studies { get; set; } = new();

        /// <summary>
        /// Set when this payload comes from a saved draft the user reopened. Saving again or
        /// submitting then replaces that draft in place instead of leaving a stale copy behind.
        /// </summary>
        [JsonPropertyName("savedCaseId")]
        public Guid? SavedCaseId { get; set; }

        /// <summary>
        /// The case-level DICOM/PNG choice. Only kept for saved drafts; a submitted case records
        /// the effective method on each series instead.
        /// </summary>
        [JsonPropertyName("uploadMethod")]
        public string? UploadMethod { get; set; }
    }

    public class SubmitCaseStudyDto
    {
        [JsonPropertyName("studyinstanceuid")]
        public string StudyInstanceUid { get; set; } = string.Empty;

        [JsonPropertyName("modality")]
        public string Modality { get; set; } = string.Empty;

        [JsonPropertyName("remoteNodeName")]
        public string RemoteNodeName { get; set; } = string.Empty;

        [JsonPropertyName("findings")]
        public string Findings { get; set; } = string.Empty;

        [JsonPropertyName("series")]
        public List<SubmitCaseSeriesDto> Series { get; set; } = new();

        /// <summary>
        /// Set when this study already exists on Radiopaedia (populated from the DB by
        /// GetFullDraftCaseAsync, never from the client). The pipeline skips study
        /// creation and uploads new series directly against this ID.
        /// </summary>
        [JsonIgnore]
        public string? RadiopaediaStudyId { get; set; }
    }

    /// <summary>
    /// Request body for appending studies/series to an existing, already-uploaded case.
    /// Studies whose StudyInstanceUid matches an existing study on the case have their
    /// series added to that study; otherwise a new study is created.
    /// </summary>
    public class AppendCaseDto
    {
        [JsonPropertyName("studies")]
        public List<SubmitCaseStudyDto> Studies { get; set; } = new();
    }

    public class SubmitCaseSeriesDto
    {
        [JsonPropertyName("seriesinstanceuid")]
        public string SeriesInstanceUid { get; set; } = string.Empty;

        [JsonPropertyName("seriesdescription")]
        public string SeriesDescription { get; set; } = string.Empty;

        [JsonPropertyName("modality")]
        public string Modality { get; set; } = string.Empty;

        public int Start { get; set; }
        public int End { get; set; }
        public int Step { get; set; }

        [JsonPropertyName("redactions")]
        public List<RedactionZoneDto> Redactions { get; set; } = new();

        /// <summary>
        /// Window/level chosen in the viewer. PNG uploads are rendered with it; native DICOM
        /// uploads carry it as the files' WindowCenter/WindowWidth. Null means the window
        /// already in the DICOM header.
        /// </summary>
        [JsonPropertyName("window")]
        public WindowSettingsDto? Window { get; set; }

        /// <summary>
        /// Box to keep, in original image pixel coordinates (the same space as Redactions).
        /// Frames are cut to it after redaction. Null means the whole frame.
        /// </summary>
        [JsonPropertyName("crop")]
        public RedactionZoneDto? Crop { get; set; }

        /// <summary>How frames are saved for a teaching export. Null means the defaults.</summary>
        [JsonPropertyName("output")]
        public OutputFormatDto? Output { get; set; }

        /// <summary>
        /// Set when the user split a source series into independent parts in the picker
        /// (e.g. the two planes of a biplane angio run, which the PACS stores under one
        /// SeriesInstanceUID). Null means "the whole series" — the default for everything else.
        /// </summary>
        [JsonPropertyName("subseriesKey")]
        public string? SubSeriesKey { get; set; }

        /// <summary>Display suffix for the split part, e.g. "BIPLANE A".</summary>
        [JsonPropertyName("subseriesLabel")]
        public string? SubSeriesLabel { get; set; }

        /// <summary>
        /// The SOP Instance UIDs belonging to this part. Empty means every instance in the
        /// series, so unsplit series behave exactly as before.
        /// </summary>
        [JsonPropertyName("sopInstanceUids")]
        public List<string> SopInstanceUids { get; set; } = new();

        [JsonIgnore]
        public bool IsSubSeries => !string.IsNullOrEmpty(SubSeriesKey);

        /// <summary>
        /// Filesystem-safe, collision-free name for this series' working directories. Two parts
        /// of the same source series would otherwise share a processing folder and ZIP path.
        /// </summary>
        [JsonIgnore]
        public string StorageKey => IsSubSeries
            ? $"{Slug(SeriesInstanceUid)}__{Slug(SubSeriesKey!)}"
            : Slug(SeriesInstanceUid);

        /// <summary>
        /// Seed for the anonymised SeriesInstanceUID. Radiopaedia derives a series from the
        /// (deterministically hashed) SeriesInstanceUID in the uploaded files, so both parts of
        /// a split series would be merged back together server-side unless they hash differently.
        /// Null keeps the file's own UID, which is what unsplit series want.
        /// </summary>
        [JsonIgnore]
        public string? SeriesUidSeed => IsSubSeries ? $"{SeriesInstanceUid}::{SubSeriesKey}" : null;

        /// <summary>Label for logs: the series UID plus the split part when there is one.</summary>
        [JsonIgnore]
        public string LogName => IsSubSeries
            ? $"{SeriesInstanceUid} [{SubSeriesLabel ?? SubSeriesKey}]"
            : SeriesInstanceUid;

        private static string Slug(string value) =>
            System.Text.RegularExpressions.Regex.Replace(value, "[^A-Za-z0-9._-]", "_");

        /// <summary>
        /// Requested upload method: "dicom" (native DICOM via S3) or "png" (rendered ZIP).
        /// Defaults to "dicom". The pipeline enforces fallback to "png" when redactions are
        /// present, and at runtime when a multiframe run turns out to be a video stream whose
        /// frames cannot be separated.
        /// </summary>
        [JsonPropertyName("uploadMethod")]
        public string UploadMethod { get; set; } = "dicom";

        /// <summary>
        /// Returns true when native DICOM upload is eligible.
        /// Redactions and a crop always force PNG. A chosen window does not: native DICOM carries it in
        /// the WindowCenter/WindowWidth tags of the anonymised files. Whether a multiframe run can be split into one
        /// instance per frame is decided in the pipeline, once the files are on disk.
        /// </summary>
        [System.Text.Json.Serialization.JsonIgnore]
        public bool RequestsDicom => UploadMethod == "dicom" && !Redactions.Any() && Crop == null;

        /// <summary>DraftCaseSeries row ID (populated from the DB, never from the client).</summary>
        [JsonIgnore]
        public long RowId { get; set; }

        /// <summary>True when this series has already been uploaded to Radiopaedia.</summary>
        [JsonIgnore]
        public bool IsUploaded { get; set; }
    }

    public class RedactionZoneDto
    {
        [JsonPropertyName("x")]
        public double X { get; set; }
        [JsonPropertyName("y")]
        public double Y { get; set; }
        [JsonPropertyName("w")]
        public double W { get; set; }
        [JsonPropertyName("h")]
        public double H { get; set; }
    }

    /// <summary>
    /// A display window in the units of the rescaled pixel data (e.g. Hounsfield units for CT),
    /// the same units as DICOM WindowCenter/WindowWidth and Cornerstone's viewport.voi.
    /// </summary>
    public class WindowSettingsDto
    {
        [JsonPropertyName("center")]
        public double Center { get; set; }
        [JsonPropertyName("width")]
        public double Width { get; set; }
    }

    /// <summary>
    /// How frames are saved for a teaching export (not used for Radiopaedia uploads, which
    /// stay full-size PNG). Defaults: JPEG at quality 88, long side at most 1024 px.
    /// </summary>
    public class OutputFormatDto
    {
        /// <summary>"jpeg", "webp" or "png".</summary>
        [JsonPropertyName("format")]
        public string Format { get; set; } = "jpeg";

        /// <summary>1–100, for JPEG and WebP.</summary>
        [JsonPropertyName("quality")]
        public int Quality { get; set; } = 88;

        /// <summary>Longest side in pixels; 0 keeps the rendered size.</summary>
        [JsonPropertyName("maxSize")]
        public int MaxSize { get; set; } = 1024;
    }

    public class DraftCase
    {
        public Guid Id { get; set; }
        public string Username { get; set; } = string.Empty;
        public string Title { get; set; }
        public string Presentation { get; set; }
        public int System { get; set; }
        public string Age { get; set; }
        public string Sex { get; set; }
        public int DiagnosticCertainty { get; set; }
        public string CaseDiscussion { get; set; }
        public DateTime CreatedAt { get; set; }
        public string Status { get; set; }
        public string? RadiopaediaCaseId { get; set; }
        public string? ErrorMessage { get; set; }
        public string? UploadMethod { get; set; }

        // Patient demographics
        public string? PatientName { get; set; }
        public string? PatientId { get; set; }
        public DateTime? PatientDob { get; set; }

        // Radiopaedia-side state, refreshed by CaseReconciliationService
        public string? RemoteStatus { get; set; }
        public string? RemoteVisibility { get; set; }
        public DateTime? RemoteCheckedAt { get; set; }
    }

    public class CaseListItemDto
    {
        public Guid Id { get; set; }
        public string Title { get; set; } = string.Empty;
        public string Presentation { get; set; } = string.Empty;
        public string Age { get; set; } = string.Empty;
        public string Sex { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public string? RadiopaediaCaseId { get; set; }
        public string? ErrorMessage { get; set; }

        // Patient demographics for display/search
        public string? PatientName { get; set; }
        public string? PatientId { get; set; }
        public DateTime? PatientDob { get; set; }

        // Radiopaedia-side state, refreshed by CaseReconciliationService
        public string? RemoteStatus { get; set; }
        public string? RemoteVisibility { get; set; }
        public DateTime? RemoteCheckedAt { get; set; }
    }

    public class AdminCaseListItemDto : CaseListItemDto
    {
        public string Username { get; set; } = string.Empty;
    }

    public class CaseDetailDto
    {
        public Guid Id { get; set; }
        public string? Title { get; set; }
        public string? Presentation { get; set; }
        public int System { get; set; }
        public string? Age { get; set; }
        public string? Sex { get; set; }
        public int DiagnosticCertainty { get; set; }
        public string? CaseDiscussion { get; set; }
        public string? Status { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? RadiopaediaCaseId { get; set; }
        public string? ErrorMessage { get; set; }

        // Patient demographics
        public string? PatientName { get; set; }
        public string? PatientId { get; set; }
        public DateTime? PatientDob { get; set; }

        // Radiopaedia-side state, refreshed by CaseReconciliationService
        public string? RemoteStatus { get; set; }
        public string? RemoteVisibility { get; set; }
        public DateTime? RemoteCheckedAt { get; set; }

        public List<CaseDetailStudyDto> Studies { get; set; } = new();
    }

    public class CaseDetailStudyDto
    {
        public long Id { get; set; }
        public string StudyInstanceUid { get; set; } = string.Empty;
        public string? RemoteNodeName { get; set; }
        public string? Modality { get; set; }
        public string? Findings { get; set; }
        public string? RadiopaediaStudyId { get; set; }
        public List<CaseDetailSeriesDto> Series { get; set; } = new();
    }

    public class CaseDetailSeriesDto
    {
        public long Id { get; set; }
        public string SeriesInstanceUid { get; set; } = string.Empty;
        public string? SeriesDescription { get; set; }
        public string? SubSeriesLabel { get; set; }
        public string? Modality { get; set; }
        public int StartFrame { get; set; }
        public int EndFrame { get; set; }
        public int StepFrame { get; set; }
        public int SelectedFrameCount { get; set; }
        public int RedactionCount { get; set; }
    }
}