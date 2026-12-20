namespace RadiopaediaConnect.Models
{
    public class DicomSettings
    {
        public int MaxConcurrentDownloads { get; set; } = 5;

        public ScpSettings Scp { get; set; } = new();
        public List<RemoteNode> RemoteNodes { get; set; } = new();
    }

    public class ScpSettings
    {
        public string AeTitle { get; set; } = "WAILUKU";
        public int Port { get; set; } = 104;
    }

    public class RemoteNode
    {
        public string Name { get; set; } = string.Empty;
        public string AeTitle { get; set; } = string.Empty;
        public string Host { get; set; } = string.Empty;
        public int Port { get; set; } = 104;
        public string CallingAe { get; set; } = "WAILUKU_SCU";
    }
}