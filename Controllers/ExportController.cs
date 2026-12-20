using Microsoft.AspNetCore.Mvc;
using RadiopaediaConnect.Models;
using RadiopaediaConnect.Services;

namespace RadiopaediaConnect.Controllers
{
    /// <summary>
    /// Teaching export: writes the case being built to a folder on this machine (frames plus
    /// case.json) instead of uploading it. Takes the same payload as a Radiopaedia submission.
    /// </summary>
    [ApiController]
    [Route("api/export")]
    public class ExportController : ControllerBase
    {
        private readonly CaseProcessorService _processor;
        private readonly ILogger<ExportController> _logger;

        public ExportController(CaseProcessorService processor, ILogger<ExportController> logger)
        {
            _processor = processor;
            _logger = logger;
        }

        /// <summary>
        /// Runs the export and returns when it is finished. Retrieval from the PACS and
        /// rendering happen inside the request, so a large case can take a minute or more.
        /// </summary>
        [HttpPost("case")]
        public async Task<IActionResult> ExportCase([FromBody] SubmitCaseDto request, CancellationToken ct)
        {
            var username = User.FindFirst("urn:radiopaedia:username")?.Value;
            if (string.IsNullOrEmpty(username))
                return Unauthorized("User session invalid. Please log in again.");

            if (request.Studies.Count == 0 || request.Studies.All(s => s.Series.Count == 0))
                return BadRequest(new { message = "Select at least one series to export." });

            try
            {
                var result = await _processor.ExportCaseAsync(request, ct);
                return Ok(new
                {
                    folder = result.Folder,
                    zip = result.ZipPath,
                    download = $"/api/export/download/{Uri.EscapeDataString(Path.GetFileName(result.ZipPath))}",
                    studies = result.Studies,
                    series = result.Series,
                    frames = result.Frames,
                    bytes = result.Bytes,
                });
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                _logger.LogInformation("[EXPORT] Cancelled by the client.");
                return StatusCode(499);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "[EXPORT] Export failed for {Username}.", username);
                return StatusCode(500, new { message = "Export failed: " + ex.Message });
            }
        }

        /// <summary>
        /// Downloads an exported bundle, so it lands on the computer you're working from.
        /// Only a bare file name from the export folder is accepted, never a path.
        /// </summary>
        [HttpGet("download/{name}")]
        public IActionResult Download(string name)
        {
            var username = User.FindFirst("urn:radiopaedia:username")?.Value;
            if (string.IsNullOrEmpty(username))
                return Unauthorized("User session invalid. Please log in again.");

            if (string.IsNullOrWhiteSpace(name) || name != Path.GetFileName(name) || name.StartsWith('.')
                || !name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                return BadRequest(new { message = "Invalid file name." });

            string path = Path.Combine(_processor.GetExportRoot(), name);
            if (!System.IO.File.Exists(path)) return NotFound(new { message = "No such export." });

            return PhysicalFile(path, "application/zip", name);
        }
    }
}
