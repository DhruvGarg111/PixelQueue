"""Unit tests for in-process ML inference (no HTTP service)."""

from __future__ import annotations

import hashlib
import io
import struct
import zlib

import numpy as np
import pytest

from worker.ml.inference import InferenceError, decode_image_bgr, resolve_weights, run_inference

cv2 = pytest.importorskip("cv2")

try:  # ultralytics is heavy; YOLO paths that need it are skipped without it
    import ultralytics  # noqa: F401

    HAS_ULTRALYTICS = True
except Exception:  # noqa: BLE001
    HAS_ULTRALYTICS = False

from PIL import Image  # noqa: E402


class _FakeWeightsBackend:
    """In-memory storage backend used to exercise weight resolution."""

    def __init__(self):
        self.state = {"etag": "weights-v1", "payload": b"model-weights"}
        self.downloads = 0

    def _stat(self, _object_key):
        from app.storage.port import StorageStat

        return StorageStat(
            size=len(self.state["payload"]),
            etag=self.state["etag"],
            version_id=None,
            last_modified=None,
        )

    def stat(self, object_key):
        return self._stat(object_key)

    def open_read(self, _object_key):
        import io

        self.downloads += 1
        return io.BytesIO(self.state["payload"])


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


@pytest.fixture()
def fake_weights_backend():
    """Register an in-memory backend and restore the registry after."""
    from app.storage import register_storage_backend
    from app.storage.registry import _BACKENDS, restore_registered_backends

    saved = dict(_BACKENDS)
    backend = _FakeWeightsBackend()
    register_storage_backend("minio", backend)
    yield backend
    restore_registered_backends(saved)


def test_resolve_weights_reuses_unchanged_object(monkeypatch, tmp_path, fake_weights_backend):
    import worker.ml.inference as inference

    fake = fake_weights_backend

    inference._weight_paths.clear()
    monkeypatch.setattr(inference, "_weights_dir", str(tmp_path))

    first = resolve_weights("model", "v1", "models/model/v1/model.pt")
    second = resolve_weights("model", "v1", "models/model/v1/model.pt")

    assert fake.downloads == 1
    assert second == first
    inference._weight_paths.clear()


def test_resolve_weights_refreshes_changed_object(monkeypatch, tmp_path, fake_weights_backend):
    import worker.ml.inference as inference

    fake = fake_weights_backend
    fake.state = {"etag": "weights-v1", "payload": b"model-weights-v1"}

    inference._weight_paths.clear()
    monkeypatch.setattr(inference, "_weights_dir", str(tmp_path))

    first = resolve_weights("model", "v1", "models/model/v1/model.pt")
    fake.state.update(etag="weights-v2", payload=b"model-weights-v2")
    second = resolve_weights("model", "v1", "models/model/v1/model.pt")

    assert fake.downloads == 2
    assert second["weights_checksum"] != first["weights_checksum"]
    inference._weight_paths.clear()


def test_resolve_weights_replaces_corrupt_cache_file(monkeypatch, tmp_path, fake_weights_backend):
    import worker.ml.inference as inference

    payload = b"valid-model-weights"
    checksum = hashlib.sha256(payload).hexdigest()
    cached_path = tmp_path / f"pq-model-{checksum}.pt"
    cached_path.write_bytes(b"partial")

    fake_weights_backend.state = {"etag": "weights-v1", "payload": payload}

    inference._weight_paths.clear()
    monkeypatch.setattr(inference, "_weights_dir", str(tmp_path))

    result = resolve_weights("model", "v1", "models/model/v1/model.pt")

    assert result["weights_path"] == str(cached_path)
    assert cached_path.read_bytes() == payload
    inference._weight_paths.clear()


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


def test_empty_yolo_predictions_use_cv_fallback(monkeypatch):
    import worker.ml.inference as inference

    monkeypatch.setattr(inference, "run_yolo_segmentation", lambda *args, **kwargs: [])

    result = inference.run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=True)

    assert result.provider == "cv_fallback"
    assert result.fallback_used is True
    assert result.requested_provider == "yolo_seg"
    assert len(result.predictions) >= 1


def test_cv_fallback_keeps_featureless_image_negative():
    blank = np.full((100, 100, 3), 255, dtype=np.uint8)
    result = run_inference(blank, provider="cv_fallback", max_predictions=12)
    assert result.predictions == []


def test_empty_yolo_predictions_without_fallback_fail_clearly(monkeypatch):
    import worker.ml.inference as inference

    monkeypatch.setattr(inference, "run_yolo_segmentation", lambda *args, **kwargs: [])

    with pytest.raises(InferenceError, match="no predictions and fallback is disabled"):
        inference.run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=False)


def test_storage_transient_error_remains_retryable(monkeypatch):
    """Model-store outages must reach the job retry classifier unchanged."""
    import worker.ml.inference as inference
    from app.storage.port import StorageTransientError

    transient = StorageTransientError("model store temporarily unavailable")

    def fail_resolve(*_args, **_kwargs):
        raise transient

    monkeypatch.setattr(inference, "resolve_weights", fail_resolve)

    with pytest.raises(StorageTransientError) as raised:
        inference.run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=False)
    assert raised.value is transient


@pytest.mark.skipif(HAS_ULTRALYTICS, reason="exercises the missing-ultralytics path")
def test_yolo_requested_without_ultralytics_falls_back_and_is_recorded():
    result = run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=True)
    assert result.provider == "cv_fallback"
    result = run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=True)
    assert result.provider == "cv_fallback"
    assert result.fallback_used is True
    assert result.requested_provider == "yolo_seg"
    assert len(result.predictions) >= 1


@pytest.mark.skipif(HAS_ULTRALYTICS, reason="exercises the missing-ultralytics path")
def test_yolo_failure_with_fallback_disabled_fails_job_clearly():
    with pytest.raises(InferenceError, match="fallback is disabled"):
        run_inference(_solid_bgr(), provider="yolo_seg", allow_fallback=False)


def test_weights_cache_fifo_eviction(monkeypatch, tmp_path):
    import os
    import worker.ml.inference as inference
    from app.storage import StorageStat

    inference._weight_paths.clear()
    monkeypatch.setattr(inference, "MAX_CACHED_WEIGHT_PATHS", 3)
    monkeypatch.setattr(inference, "_weights_dir", str(tmp_path))

    def mock_stat(key):
        return StorageStat(size=100, etag=f"etag-{key}", version_id="1")

    def mock_download(stream):
        key = getattr(stream, "key", "default").replace("/", "_")
        f = tmp_path / f"tmp-{key}.pt"
        f.write_text("weights")
        return str(f), f"hash-{key}"

    class FakeBackend:
        def stat(self, key):
            return mock_stat(key)

        def open_read(self, key):
            class FakeStream:
                def __init__(self, k):
                    self.key = k

                def close(self):
                    pass

            return FakeStream(key)

    monkeypatch.setattr(inference, "get_storage_backend", lambda: FakeBackend())
    monkeypatch.setattr(inference, "_download_weights", mock_download)

    inference.resolve_weights("m1", "v1", "models/m1.pt")
    inference.resolve_weights("m2", "v2", "models/m2.pt")
    inference.resolve_weights("m3", "v3", "models/m3.pt")

    assert len(inference._weight_paths) == 3
    assert "models/m1.pt" in inference._weight_paths

    # Add 4th model - should evict oldest (m1)
    res4 = inference.resolve_weights("m4", "v4", "models/m4.pt")

    assert len(inference._weight_paths) == 3
    assert "models/m1.pt" not in inference._weight_paths
    assert "models/m4.pt" in inference._weight_paths
    assert os.path.exists(res4["weights_path"])
