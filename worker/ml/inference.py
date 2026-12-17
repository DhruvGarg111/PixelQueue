"""Shared decode, model resolution, and provider selection for auto-labeling.

Everything runs inside the worker process; no image bytes are base64
encoded and no internal HTTP hop exists anymore. Decoding uses the same
safety limits as upload validation (see app.services.image_validation).
"""

from __future__ import annotations

import hashlib
import os
import tempfile
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np
from urllib3.exceptions import HTTPError

from app.services.image_validation import ImageValidationError, decode_image_metadata
from app.storage import StorageStat, get_storage_backend
from app.storage.port import StorageTransientError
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
_weight_paths: OrderedDict[str, dict[str, Any]] = OrderedDict()
MAX_CACHED_WEIGHT_PATHS = 16


def _object_signature(obj_stat: StorageStat) -> tuple[str, int, str, str]:
    """Return the cheap storage identity used to avoid re-downloading weights."""
    return (
        str(obj_stat.etag or ""),
        int(obj_stat.size or 0),
        str(obj_stat.version_id or ""),
        str(obj_stat.last_modified or ""),
    )


def _download_weights(stream) -> tuple[str, str]:
    """Download and hash weights in bounded chunks into a temporary file."""
    os.makedirs(_weights_dir, exist_ok=True)
    descriptor, temp_path = tempfile.mkstemp(prefix="pq-model-", suffix=".tmp", dir=_weights_dir)
    digest = hashlib.sha256()
    try:
        with os.fdopen(descriptor, "wb") as fh:
            while True:
                chunk = stream.read(1024 * 1024)
                if not chunk:
                    break
                digest.update(chunk)
                fh.write(chunk)
        return temp_path, digest.hexdigest()
    except Exception:
        if os.path.exists(temp_path):
            os.unlink(temp_path)
        raise


def decode_image_bgr(payload: bytes) -> tuple[np.ndarray, dict]:
    """Decode image bytes to a BGR array under upload-time safety limits."""
    try:
        metadata = decode_image_metadata(payload)
    except ImageValidationError as exc:
        raise InferenceError(str(exc)) from exc
    try:
        bgr = cv2.imdecode(np.frombuffer(payload, np.uint8), cv2.IMREAD_COLOR)
        if bgr is None:
            raise InferenceError("image could not be decoded")
    except Exception as exc:  # noqa: BLE001
        if isinstance(exc, InferenceError):
            raise
        raise InferenceError("image could not be decoded") from exc
    return bgr, metadata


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
        _weight_paths.move_to_end(object_key)
        return {
            "weights_path": cached["weights_path"],
            "weights_checksum": cached["weights_checksum"],
            "identity": cached["identity"],
        }

    backend = get_storage_backend()
    # Stream model weights instead of materialising an unbounded object in
    # memory. The checksum is computed while writing the atomic cache file.
    stream = backend.open_read(object_key)
    temporary_path = None
    try:
        temporary_path, checksum = _download_weights(stream)
        identity = f"yolo:{checksum}"
        path = os.path.join(_weights_dir, f"pq-model-{checksum}.pt")
        if os.path.exists(path) and os.path.getsize(path) == os.path.getsize(temporary_path):
            os.unlink(temporary_path)
        else:
            os.replace(temporary_path, path)
        temporary_path = None
    finally:
        stream.close()
        if temporary_path and os.path.exists(temporary_path):
            os.unlink(temporary_path)
    previous = _weight_paths.get(object_key)
    _weight_paths[object_key] = {
        "signature": signature,
        "weights_path": path,
        "weights_checksum": checksum,
        "identity": identity,
    }
    _weight_paths.move_to_end(object_key)
    previous_path = previous.get("weights_path") if previous else None
    if previous_path and previous_path != path and not any(
        item.get("weights_path") == previous_path for item in _weight_paths.values()
    ):
        try:
            os.unlink(previous_path)
        except FileNotFoundError:
            pass
    while len(_weight_paths) > MAX_CACHED_WEIGHT_PATHS:
        _, evicted = _weight_paths.popitem(last=False)
        evicted_path = evicted.get("weights_path")
        # Multiple object keys can point to the same immutable checksum. Only
        # remove a file once no remaining cache entry references it.
        if evicted_path and all(
            item.get("weights_path") != evicted_path for item in _weight_paths.values()
        ):
            try:
                os.unlink(evicted_path)
            except FileNotFoundError:
                pass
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
        try:
            weights = resolve_weights(model_name, model_version, model_object_key)
            predictions = run_yolo_segmentation(
                image_bgr,
                model_name=model_name,
                model_version=model_version,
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
        except (StorageTransientError, HTTPError):
            # Preserve dependency failures when fallback is disabled so the
            # job wrapper can classify them as retryable. Wrapping a
            # MinIO/network outage in InferenceError turns a bounded retry
            # into a permanent failure (the default path). An operator who
            # explicitly enabled the documented fallback still gets the
            # lower-confidence provider instead.
            if not allow_fallback:
                raise
            fallback_used = True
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
        model_version=model_version if requested == "yolo_seg" else None,
        fallback_used=fallback_used,
        duration_ms=int((time.perf_counter() - started) * 1000),
    )
