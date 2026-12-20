namespace RadiopaediaConnect.Extensions
{
    /// <summary>
    /// Environment settings. Each is read as WAILUKU_&lt;name&gt; first, then as the
    /// upstream RCONNECT_&lt;name&gt;, so existing deployments keep working.
    /// </summary>
    public static class AppEnv
    {
        public static string? Get(string name)
        {
            var value = Environment.GetEnvironmentVariable("WAILUKU_" + name);
            return string.IsNullOrEmpty(value) ? Environment.GetEnvironmentVariable("RCONNECT_" + name) : value;
        }
    }
}
