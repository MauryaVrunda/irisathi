"""Safe in-memory decoding for uploaded retinal images."""

from io import BytesIO
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError


ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_IMAGE_PIXELS = 40_000_000


class ImageDecodeError(ValueError):
    """Raised when bytes are not a supported, safely decodable image."""


def decode_image(image_bytes: bytes) -> tuple[Image.Image, str]:
    if not image_bytes:
        raise ImageDecodeError("The uploaded file is empty.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(image_bytes)) as probe:
                image_format = (probe.format or "").upper()
                if image_format not in ALLOWED_FORMATS:
                    raise ImageDecodeError("Use a JPEG, PNG, or WebP image.")
                if probe.width * probe.height > MAX_IMAGE_PIXELS:
                    raise ImageDecodeError("The image dimensions are too large to process safely.")
                if getattr(probe, "n_frames", 1) > 1:
                    raise ImageDecodeError("Animated images are not supported.")
                probe.verify()

            with Image.open(BytesIO(image_bytes)) as source:
                image = ImageOps.exif_transpose(source).convert("RGB")
                return image.copy(), image_format
    except ImageDecodeError:
        raise
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ImageDecodeError("The uploaded file is not a readable image.") from exc
