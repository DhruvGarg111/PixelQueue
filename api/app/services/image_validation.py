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


class ImageValidationError(Exception):
    """The object is not an acceptable image."""


def inspect_magic_bytes(payload: bytes) -> str:
    """Return a format hint from the file signature, or raise."""
    for signature, name in _MAGIC_SIGNATURES.items():
        if payload.startswith(signature):
            return name
    raise ImageValidationError("object is not a supported image")


def decode_image_metadata(payload: bytes) -> dict:
    """Decode image metadata under pixel/dimension limits.

    Returns width, height, frame count, and the decoded format. Raises
    ImageValidationError for malformed bytes, oversized dimensions, or
    decompression bombs.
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

    if image_format not in ALLOWED_DECODED_FORMATS:
        raise ImageValidationError("image format is not supported")

    return {"width": width, "height": height, "frames": frames, "format": image_format}
