"""Server-side image content validation.

The same limits are used at upload time and when the worker decodes
images for auto-labeling, so a file that passes upload can be decoded
by the worker.
"""

import io
import warnings

from PIL import Image, UnidentifiedImageError

# Decoded-pixel safety limits.
MAX_IMAGE_DIMENSION = 12000
MAX_IMAGE_PIXELS = 40_000_000
MAX_IMAGE_FRAMES = 200

Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS

# Magic-byte signatures for the formats the product accepts.
_MAGIC_SIGNATURES = {
    b"\xff\xd8\xff": "jpeg",
    b"\x89PNG\r\n\x1a\n": "png",
    b"GIF87a": "gif",
    b"GIF89a": "gif",
    b"BM": "bmp",
    b"II*\x00": "tiff",
    b"MM\x00*": "tiff",
    b"RIFF": "webp",  # verified further by Pillow
}

# Content types actually allowed after byte inspection.
ALLOWED_DECODED_FORMATS = {"JPEG", "PNG", "GIF", "BMP", "TIFF", "WEBP"}

MIME_TO_FORMAT = {
    "image/jpeg": "JPEG",
    "image/jpg": "JPEG",
    "image/png": "PNG",
    "image/webp": "WEBP",
    "image/gif": "GIF",
    "image/bmp": "BMP",
    "image/tiff": "TIFF",
}

FORMAT_TO_MIME = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
    "GIF": "image/gif",
    "BMP": "image/bmp",
    "TIFF": "image/tiff",
}

FORMAT_TO_EXT = {
    "JPEG": ".jpg",
    "PNG": ".png",
    "WEBP": ".webp",
    "GIF": ".gif",
    "BMP": ".bmp",
    "TIFF": ".tiff",
}


def get_allowed_formats_from_config(allowed_content_types: str) -> set[str]:
    """Map configured MIME types string to a set of uppercase PIL format names (PQ-14)."""
    formats = set()
    for ctype in allowed_content_types.split(","):
        cleaned = ctype.strip().lower()
        if cleaned in MIME_TO_FORMAT:
            formats.add(MIME_TO_FORMAT[cleaned])
    return formats


class ImageValidationError(Exception):
    """The object is not an acceptable image."""


def inspect_magic_bytes(payload: bytes) -> str:
    """Return a format hint from the file signature, or raise."""
    for signature, name in _MAGIC_SIGNATURES.items():
        if payload.startswith(signature):
            return name
    raise ImageValidationError("object is not a supported image")


def decode_image_metadata(payload: bytes, allowed_formats: set[str] | None = None) -> dict:
    """Decode image metadata under pixel/dimension limits.

    Returns width, height, frame count, and the decoded format. Raises
    ImageValidationError for malformed bytes, oversized dimensions, or
    decompression bombs.

    PQ-14: Validates against caller-specified allowed_formats (from configured policy).
    """
    inspect_magic_bytes(payload)

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(payload)) as image:
                width, height = image.size
                frames = getattr(image, "n_frames", 1)
                image_format = (image.format or "").upper()
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageValidationError("image could not be decoded") from exc

    if width <= 0 or height <= 0 or width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION:
        raise ImageValidationError("image dimensions exceed allowed limits")
    if width * height > MAX_IMAGE_PIXELS:
        raise ImageValidationError("image pixel count exceeds allowed limits")
    if frames > MAX_IMAGE_FRAMES:
        raise ImageValidationError("image frame count exceeds allowed limits")

    # Force a full decode so malformed payloads and decompression bombs
    # surface here rather than on later reads.
    try:
        with Image.open(io.BytesIO(payload)) as image:
            image.load()
            if image_format in {"GIF", "WEBP", "TIFF"} and getattr(image, "n_frames", 1) > 1:
                image.seek(image.n_frames - 1)
                image.load()
    except Image.DecompressionBombError as exc:
        raise ImageValidationError("image exceeds decompression limits") from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageValidationError("image could not be decoded") from exc

    permitted = allowed_formats if allowed_formats is not None else ALLOWED_DECODED_FORMATS
    if image_format not in permitted:
        raise ImageValidationError(f"image format {image_format} is not supported")

    return {"width": width, "height": height, "frames": frames, "format": image_format}
