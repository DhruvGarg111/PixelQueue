"""Shared decode, model resolution, and provider selection for auto-labeling.

Everything runs inside the worker process; no image bytes are base64
encoded and no internal HTTP hop exists anymore. Decoding uses the same
safety limits as upload validation (see app.services.image_validation).
"""

from __future__ import annotations

import hashlib
import io
import os
import tempfile
import time
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np
from PIL import Image

from app.services.image_validation import ImageValidationError, decode_image_metadata
from app.storage import StorageStat, get_storage_backend
from app.storage.port import read_bytes as _read_object_bytes
from worker.ml.cv_fallback import run_cv_fallback
from worker.ml.yolo import run_yolo_segmentation


class InferenceError(Exception):
    """Inference could not produce predictions for a clear reason."""


@dataclass
class InferenceResult:
    predictions: list[dict[str, Any]]
    requested_provider: str
    provider: str = field(default="cv_fallback")  # provider that actually ran
    model_version: str | None = None
    fallback_used: bool = False
    duration_ms: int = 0


_weights_dir = os.environ.get("ML_WEIGHTS_DIR") or tempfile.gettempdir()
_weight_paths: dict[str, dict[str, Any]] = {}


def _object_signature(obj_stat: StorageStat) -> tuple[str, int, str, str]:
    """Return the cheap storage identity used to avoid re-downloading weights."""
    return (
        str(obj_stat.etag or ""),
        int(obj_stat.size or 0),
        str(obj_stat.version_id or ""),
        str(obj_stat.last_modified or ""),
    )


def _write_weights_atomically(path: str, payload: bytes) -> None:
    """Publish a complete cache file even if workers write concurrently."""
    descriptor, temp_path = tempfile.mkstemp(prefix="pq-model-", suffix=".tmp", dir=_weights_dir)
    try:
        with os.fdopen(descriptor, "wb") as fh:
            fh.write(payload)
        os.replace(temp_path, path)
    finally:
        if os.path.exists(temp_path):
            os.unlink(temp_path)


def decode_image_bgr(payload: bytes) -> tuple[np.ndarray, dict]:
    """Decode image bytes to a BGR array under upload-time safety limits."""
    try:
        metadata = decode_image_metadata(payload)
    except ImageValidationError as exc:
        raise InferenceError(str(exc)) from exc
    try:
        with Image.open(io.BytesIO(payload)) as image:
            rgb = np.array(image.convert("RGB"))
    except Exception as exc:  # noqa: BLE001
        raise InferenceError("image could not be decoded") from exc
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), metadata


def resolve_weights(model_name: str, model_version: str | None, object_key: str | None) -> dict:
    """Fetch and checksum model weights from MinIO when configured.

    Returns {weights_path, weights_checksum, identity}. Weights are
    cached on disk keyed by their content checksum; the in-process YOLO
    cache keys on the same immutable identity, so repeated jobs for the
    same model version never re-download or re-load weights.
    """
    if not object_key:
        return {"weights_path": None, "weights_checksum": None, "identity": f"yolo:{model_name}:{model_version or ''}"}

    signature = _object_signature(get_storage_backend().stat(object_key))
    cached = _weight_paths.get(object_key)
    if cached and cached["signature"] == signature and os.path.exists(cached["weights_path"]):
        return {
            "weights_path": cached["weights_path"],
            "weights_checksum": cached["weights_checksum"],
            "identity": cached["identity"],
        }

    payload = _read_object_bytes(get_storage_backend(), object_key)
    checksum = hashlib.sha256(payload).hexdigest()
    identity = f"yolo:{checksum}"
    path = os.path.join(_weights_dir, f"pq-model-{checksum}.pt")
    _write_weights_atomically(path, payload)
    _weight_paths[object_key] = {
        "signature": signature,
        "weights_path": path,
        "weights_checksum": checksum,
        "identity": identity,
    }
    return {"weights_path": path, "weights_checksum": checksum, "identity": identity}


def run_inference(
    image_bgr: np.ndarray,
    *,
    provider: str,
    model_name: str = "yolov8n-seg.pt",
    model_version: str | None = None,
    model_object_key: str | None = None,
    max_predictions: int = 12,
    allow_fallback: bool = True,
) -> InferenceResult:
    """Run the requested provider locally, falling back honestly.

    - provider 'yolo_seg': loads the job's exact model (weights from
      MinIO when an object key is configured) via ultralytics. If model
      loading or inference fails and fallback is allowed, the OpenCV
      provider runs and `fallback_used` is recorded; otherwise the job
      fails with a clear error.
    - provider 'cv_fallback': runs the OpenCV provider directly.
    - anything else: InferenceError.
    """
    started = time.perf_counter()
    requested = (provider or "cv_fallback").strip()
    fallback_used = False

    if requested == "yolo_seg":
        weights = resolve_weights(model_name, model_version, model_object_key)
        try:
            predictions = run_yolo_segmentation(
                image_bgr,
                model_name=model_name,
                max_predictions=max_predictions,
                weights_path=weights["weights_path"],
                weights_checksum=weights["weights_checksum"],
            )
            if not predictions:
                if not allow_fallback:
                    raise InferenceError("yolo inference returned no predictions and fallback is disabled")
                fallback_used = True
            else:
                return InferenceResult(
                    predictions=predictions,
                    requested_provider=requested,
                    provider="yolo_seg",
                    model_version=model_version,
                    fallback_used=False,
                    duration_ms=int((time.perf_counter() - started) * 1000),
                )
        except InferenceError:
            raise
        except Exception as exc:  # noqa: BLE001
            if not allow_fallback:
                raise InferenceError(f"yolo inference failed and fallback is disabled: {exc}") from exc
            fallback_used = True
    elif requested != "cv_fallback":
        raise InferenceError(f"unknown provider: {requested}")

    predictions = run_cv_fallback(image_bgr, max_predictions)
    return InferenceResult(
        predictions=predictions,
        requested_provider=requested,
        provider="cv_fallback",
        model_version=None,
        fallback_used=fallback_used,
        duration_ms=int((time.perf_counter() - started) * 1000),
    )
