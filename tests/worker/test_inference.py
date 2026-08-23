"""Unit tests for in-process ML inference (no HTTP service)."""

from __future__ import annotations

import io
import struct
import zlib

import numpy as np
import pytest

from worker.ml.inference import InferenceError, decode_image_bgr, run_inference

cv2 = pytest.importorskip("cv2")

try:  # ultralytics is heavy; YOLO paths that need it are skipped without it
    import ultralytics  # noqa: F401

    HAS_ULTRALYTICS = True
except Exception:  # noqa: BLE001
    HAS_ULTRALYTICS = False

from PIL import Image  # noqa: E402


def _png_bytes(width: int = 64, height: int = 48) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(buf, format="PNG")
    return buf.getvalue()


def _solid_bgr(width: int = 128, height: int = 96) -> np.ndarray:
    # A white image with a dark rectangle so contours exist.
    image = np.full((height, width, 3), 255, dtype=np.uint8)
    image[20:60, 30:90] = (0, 0, 0)
    return image


def _oversized_png_bomb() -> bytes:
    """Valid PNG declaring 8000x6000 pixels (48M > 40M limit)."""
    width, height = 8000, 6000
    row = width * 3 + 1
    compressor = zlib.compressobj(level=6)
    stream = io.BytesIO()
    remaining = height * row
    block = 512 * 1024
    while remaining > 0:
        take = min(block, remaining)
        stream.write(compressor.compress(b"\x00" * take))
        remaining -= take
    stream.write(compressor.flush())

    def chunk(ctype: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", stream.getvalue()) + chunk(b"IEND", b"")


def test_decode_accepts_valid_png():
    image_bgr, metadata = decode_image_bgr(_png_bytes(64, 48))
    assert image_bgr.shape[:2] == (48, 64)
    assert metadata["width"] == 64 and metadata["height"] == 48


def test_decode_rejects_non_image():
    with pytest.raises(InferenceError, match="not a supported image"):
        decode_image_bgr(b"#!/bin/sh\necho pwned")


def test_decode_rejects_oversized_pixels():
    with pytest.raises(InferenceError, match="pixel count exceeds allowed limits"):
        decode_image_bgr(_oversized_png_bomb())


def test_cv_fallback_provider_returns_canonical_geometry():
    result = run_inference(_solid_bgr(), provider="cv_fallback", max_predictions=12)
    assert result.provider == "cv_fallback"
    assert result.fallback_used is False
    assert result.model_version is None
    assert len(result.predictions) >= 1
    for prediction in result.predictions:
        geometry = prediction["geometry"]
        assert geometry["type"] in {"bbox", "polygon"}
        assert 0 <= prediction["confidence"] <= 1
        if geometry["type"] == "polygon":
            assert all(0 <= point["x"] <= 1 and 0 <= point["y"] <= 1 for point in geometry["points"])


def test_unknown_provider_fails_clearly():
    with pytest.raises(InferenceError, match="unknown provider"):
        run_inference(_solid_bgr(), provider="not_a_provider")


@pytest.mark.skipif(HAS_ULTRALYTICS, reason="exercises the missing-ultralytics path")
def test_yolo_requested_without_ultralytics_falls_back_and_is_recorded():
    result = run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=True)
    assert result.provider == "cv_fallback"
    assert result.fallback_used is True
    assert result.requested_provider == "yolo_seg"
    assert len(result.predictions) >= 1


@pytest.mark.skipif(HAS_ULTRALYTICS, reason="exercises the missing-ultralytics path")
def test_yolo_failure_with_fallback_disabled_fails_job_clearly():
    with pytest.raises(InferenceError, match="fallback is disabled"):
        run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=False)
