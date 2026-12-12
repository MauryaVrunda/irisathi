"""Read and validate uploaded images without saving them to disk."""

from dataclasses import dataclass

from fastapi import UploadFile
from PIL import Image

from app.core.config import get_settings
from app.utils.image_utils import ImageDecodeError, decode_image


ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
CHUNK_SIZE = 64 * 1024


class UploadTooLargeError(ValueError):
    """Raised when an upload exceeds the configured byte limit."""


class UnsupportedUploadError(ValueError):
    """Raised when an upload declares a disallowed media type."""


@dataclass(frozen=True)
class LoadedImage:
    image: Image.Image
    image_format: str
    filename: str
    byte_size: int


async def load_uploaded_image(upload: UploadFile) -> LoadedImage:
    content_type = (upload.content_type or "").split(";", maxsplit=1)[0].strip().lower()
    if content_type not in ALLOWED_CONTENT_TYPES:
        await upload.close()
        raise UnsupportedUploadError("Upload a JPEG, PNG, or WebP image.")

    max_bytes = get_settings().max_upload_bytes
    chunks: list[bytes] = []
    total = 0
    try:
        while True:
            chunk = await upload.read(min(CHUNK_SIZE, max_bytes - total + 1))
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise UploadTooLargeError(f"Image must be {max_bytes // (1024 * 1024)} MB or smaller.")
            chunks.append(chunk)
    finally:
        await upload.close()

    image_bytes = b"".join(chunks)
    image, image_format = decode_image(image_bytes)
    return LoadedImage(
        image=image,
        image_format=image_format,
        filename=upload.filename or "uploaded-image",
        byte_size=total,
    )
