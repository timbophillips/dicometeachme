using FellowOakDicom;
using RadiopaediaConnect.Models;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.Formats;
using SixLabors.ImageSharp.Formats.Jpeg;
using SixLabors.ImageSharp.Formats.Png;
using SixLabors.ImageSharp.Formats.Webp;
using SixLabors.ImageSharp.PixelFormats;
using SixLabors.ImageSharp.Processing;

namespace RadiopaediaConnect.Services
{
    /// <summary>What the DICOM header says about a frame, as far as encoding cares.</summary>
    /// <param name="IsGreyscale">MONOCHROME1/2: saved single-channel (L8) to a third of the size.</param>
    /// <param name="PixelAspect">
    /// Physical pixel height divided by width. 1 for square pixels; anything else is corrected
    /// by stretching one side (never shrinking), so anatomy keeps its true proportions.
    /// </param>
    /// <param name="RowSpacingMm">Vertical size of one source pixel in mm, if the header says.</param>
    /// <param name="ColumnSpacingMm">Horizontal size of one source pixel in mm, if the header says.</param>
    public record FrameSource(bool IsGreyscale, double PixelAspect,
        double? RowSpacingMm = null, double? ColumnSpacingMm = null);

    /// <summary>A saved frame: where it went and its size after aspect correction and resizing.</summary>
    public record EncodedFrame(string Path, int Width, int Height);

    /// <summary>A rendered frame (windowed, redacted, cropped) and what is known about its source.</summary>
    public sealed record RenderedFrame(Image<Bgra32> Image, FrameSource Source) : IDisposable
    {
        public void Dispose() => Image.Dispose();
    }

    /// <summary>
    /// Saves rendered frames for teaching exports: JPEG, WebP or PNG, greyscale when the source
    /// is, square pixels, and no larger than the requested long side. Radiopaedia uploads don't
    /// use this; they keep full-size PNG.
    /// </summary>
    public static class FrameEncoder
    {
        public static FrameSource DescribeSource(DicomDataset ds)
        {
            var photometric = ds.GetSingleValueOrDefault(DicomTag.PhotometricInterpretation, string.Empty);
            bool grey = photometric.StartsWith("MONOCHROME", StringComparison.OrdinalIgnoreCase);
            double? row = null, col = null;
            foreach (var tag in new[] { DicomTag.PixelSpacing, DicomTag.ImagerPixelSpacing })
            {
                if (ds.TryGetValues<double>(tag, out var v) && v != null && v.Length >= 2 && v[0] > 0 && v[1] > 0)
                {
                    row = v[0];
                    col = v[1];
                    break;
                }
            }
            return new FrameSource(grey, ReadPixelAspect(ds), row, col);
        }

        /// <summary>
        /// Pixel Aspect Ratio (0028,0034) if present, else the ratio of the two Pixel Spacing
        /// values (row spacing / column spacing), else Imager Pixel Spacing. Both store the
        /// vertical value first. Missing or nonsensical values mean square pixels.
        /// </summary>
        public static double ReadPixelAspect(DicomDataset ds)
        {
            static double? Ratio(DicomDataset d, DicomTag tag)
            {
                if (!d.TryGetValues<double>(tag, out var v) || v == null || v.Length < 2) return null;
                if (v[0] <= 0 || v[1] <= 0) return null;
                return v[0] / v[1];
            }

            var ratio = Ratio(ds, DicomTag.PixelAspectRatio)
                        ?? Ratio(ds, DicomTag.PixelSpacing)
                        ?? Ratio(ds, DicomTag.ImagerPixelSpacing)
                        ?? 1.0;

            // Ignore rounding noise and implausible values
            if (Math.Abs(ratio - 1.0) < 0.01 || ratio < 0.25 || ratio > 4) return 1.0;
            return ratio;
        }

        /// <summary>File extension for a format name, with the dot.</summary>
        public static string Extension(string? format) => Normalise(format) switch
        {
            "png" => ".png",
            "webp" => ".webp",
            _ => ".jpg",
        };

        /// <summary>
        /// Saves a frame as pathWithoutExtension + the format's extension and returns the full
        /// path and size. Order: fix pixel aspect, shrink to the long side, then encode.
        /// </summary>
        public static async Task<EncodedFrame> SaveAsync(RenderedFrame frame, string pathWithoutExtension, OutputFormatDto? options)
        {
            options ??= new OutputFormatDto();
            var image = frame.Image;

            int width = image.Width;
            int height = image.Height;

            // Non-square pixels: stretch the shorter pixel dimension to match the longer, so no
            // detail is lost. Tall pixels (aspect > 1) stretch the height, wide ones the width.
            double aspect = frame.Source.PixelAspect;
            if (aspect > 1.0)
                height = Math.Max(1, (int)Math.Round(height * aspect));
            else if (aspect < 1.0)
                width = Math.Max(1, (int)Math.Round(width / aspect));

            // Shrink (never enlarge) so the longer side fits
            if (options.MaxSize > 0 && Math.Max(width, height) > options.MaxSize)
            {
                double scale = (double)options.MaxSize / Math.Max(width, height);
                width = Math.Max(1, (int)Math.Round(width * scale));
                height = Math.Max(1, (int)Math.Round(height * scale));
            }

            if (width != image.Width || height != image.Height)
                image.Mutate(ctx => ctx.Resize(width, height, KnownResamplers.Lanczos3));

            int quality = Math.Clamp(options.Quality, 1, 100);
            string format = Normalise(options.Format);
            string path = pathWithoutExtension + Extension(format);

            if (frame.Source.IsGreyscale)
            {
                using var grey = image.CloneAs<L8>();
                await grey.SaveAsync(path, Encoder(format, quality, greyscale: true));
            }
            else
            {
                using var rgb = image.CloneAs<Rgb24>();
                await rgb.SaveAsync(path, Encoder(format, quality, greyscale: false));
            }

            return new EncodedFrame(path, width, height);
        }

        /// <summary>"jpeg", "webp" or "png"; anything else means JPEG.</summary>
        public static string Normalise(string? format) => (format ?? "jpeg").Trim().ToLowerInvariant() switch
        {
            "png" => "png",
            "webp" => "webp",
            _ => "jpeg",
        };

        private static IImageEncoder Encoder(string format, int quality, bool greyscale) => format switch
        {
            "png" => new PngEncoder
            {
                ColorType = greyscale ? PngColorType.Grayscale : PngColorType.Rgb,
                BitDepth = PngBitDepth.Bit8,
            },
            "webp" => new WebpEncoder
            {
                FileFormat = WebpFileFormatType.Lossy,
                Quality = quality,
            },
            _ => new JpegEncoder
            {
                Quality = quality,
                ColorType = greyscale ? JpegEncodingColor.Luminance : JpegEncodingColor.YCbCrRatio420,
            },
        };
    }
}
