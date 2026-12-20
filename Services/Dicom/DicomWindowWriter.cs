using FellowOakDicom;
using RadiopaediaConnect.Models;

namespace RadiopaediaConnect.Services.Dicom
{
    /// <summary>
    /// Writes a user-chosen window/level into anonymised DICOM files, so a native DICOM upload
    /// opens with that window instead of the scanner's. Pixel data is not touched.
    /// </summary>
    public static class DicomWindowWriter
    {
        /// <summary>
        /// Replaces WindowCenter/WindowWidth in each file. Any other description of the
        /// default window is removed so it cannot take precedence: the explanation text, which
        /// would name the scanner's window, and a VOI LUT Sequence. The anonymiser's allowlist
        /// already drops the VOI LUT and functional-group sequences; removing them again here
        /// keeps this correct if the allowlist changes. Colour images have no window and are
        /// left alone.
        /// </summary>
        public static async Task ApplyAsync(IEnumerable<string> paths, WindowSettingsDto window)
        {
            if (window.Width < 1) return;

            foreach (var path in paths)
            {
                // ReadAll loads the pixel data too, so nothing still reads from the file when it
                // is replaced below
                var file = await DicomFile.OpenAsync(path, FileReadOption.ReadAll);
                var ds = file.Dataset;

                var photometric = ds.GetSingleValueOrDefault(DicomTag.PhotometricInterpretation, string.Empty);
                if (!photometric.StartsWith("MONOCHROME", StringComparison.OrdinalIgnoreCase))
                    continue;

                ds.AddOrUpdate(DicomTag.WindowCenter, (decimal)Math.Round(window.Center, 2));
                ds.AddOrUpdate(DicomTag.WindowWidth, (decimal)Math.Round(window.Width, 2));
                ds.Remove(DicomTag.WindowCenterWidthExplanation);
                ds.Remove(DicomTag.VOILUTSequence);

                var tmp = path + ".tmp";
                await file.SaveAsync(tmp);
                File.Move(tmp, path, overwrite: true);
            }
        }
    }
}
