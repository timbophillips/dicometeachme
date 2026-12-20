using Microsoft.AspNetCore.Mvc;
using RadiopaediaConnect.Services;

namespace RadiopaediaConnect.Controllers
{
    /// <summary>
    /// Upload DICOM files, zips of them, or standard images to start a case without a PACS.
    /// The studies then appear under the "Uploaded files" source in the search.
    /// </summary>
    [ApiController]
    [Route("api/uploads")]
    public class UploadsController : ControllerBase
    {
        private const long MaxUploadBytes = 4L * 1024 * 1024 * 1024;

        private readonly UploadService _uploads;
        private readonly ILogger<UploadsController> _logger;

        public UploadsController(UploadService uploads, ILogger<UploadsController> logger)
        {
            _uploads = uploads;
            _logger = logger;
        }

        [HttpGet("modalities")]
        public IActionResult Modalities() => Ok(UploadService.ImageModalities);

        [HttpPost]
        [RequestSizeLimit(MaxUploadBytes)]
        [RequestFormLimits(MultipartBodyLengthLimit = MaxUploadBytes, ValueCountLimit = 50000)]
        public async Task<IActionResult> Upload([FromForm] string? title, [FromForm] string? modality, CancellationToken ct)
        {
            var username = User.FindFirst("urn:radiopaedia:username")?.Value;
            if (string.IsNullOrEmpty(username))
                return Unauthorized("User session invalid. Please log in again.");

            var files = Request.Form.Files;
            if (files.Count == 0) return BadRequest(new { message = "No files were uploaded." });

            try
            {
                var result = await _uploads.ImportAsync(files, new UploadService.UploadOptions(title, modality), username, ct);
                if (result.Studies == 0)
                    return BadRequest(new { message = "None of the files could be used.", skipped = result.Skipped });
                return Ok(result);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return StatusCode(499);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "[UPLOAD] Upload failed");
                return StatusCode(500, new { message = "Upload failed: " + ex.Message });
            }
        }
    }
}
