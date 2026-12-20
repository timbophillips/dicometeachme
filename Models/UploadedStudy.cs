namespace RadiopaediaConnect.Models
{
    /// <summary>A study made from files uploaded in the browser instead of retrieved from a PACS.</summary>
    public class UploadedStudy
    {
        public string StudyInstanceUid { get; set; } = string.Empty;
        public string UploadedBy { get; set; } = string.Empty;
        public DateTime UploadedAt { get; set; }
        public string? PatientName { get; set; }
        public string? PatientId { get; set; }
        public string? PatientSex { get; set; }
        public string? PatientAge { get; set; }
        public string? PatientBirthDate { get; set; }
        public string? StudyDate { get; set; }
        public string? StudyDescription { get; set; }
        public string? Modality { get; set; }
        public string? AccessionNumber { get; set; }
    }
}
