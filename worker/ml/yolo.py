from __future__ import annotations

from collections import OrderedDict
import os
from typing import Any

import cv2
import numpy as np


def _clip(v: float) -> float:
    return max(0.0, min(1.0, float(v)))


# Loaded YOLO models are cached in-process by their immutable identity
# (checksum of the weights object when an object key is configured,
# otherwise name + version). Reloading weights per job is expensive.
MAX_CACHED_YOLO_MODELS = 4
_yolo_models: OrderedDict[str, Any] = OrderedDict()


def _cache_key(
    model_name: str,
    model_version: str | None,
    weights_path: str | None,
    checksum: str | None,
) -> str:
    if checksum:
        return f"yolo:{checksum}"
    # Direct callers may supply local weights without a checksum. Include a
    # cheap file fingerprint so replacing a file at the same path cannot reuse
    # a stale in-memory model.
    file_identity = ""
    if weights_path:
        try:
            stat = os.stat(weights_path)
            file_identity = f":{stat.st_mtime_ns}:{stat.st_size}"
        except OSError:
            file_identity = ":missing"
    return f"yolo:{model_name}:{model_version or 'unversioned'}:{weights_path or ''}{file_identity}"


def run_yolo_segmentation(
    image_bgr: np.ndarray,
    model_name: str = "yolov8n-seg.pt",
    max_predictions: int = 12,
    model_version: str | None = None,
    weights_path: str | None = None,
    weights_checksum: str | None = None,
) -> list[dict[str, Any]]:
    """YOLO instance-segmentation provider running entirely in-process.

    Raises RuntimeError when ultralytics is unavailable or the model
    cannot be loaded; the caller decides whether to fall back.
    """
    try:
        from ultralytics import YOLO  # type: ignore
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("ultralytics not installed") from exc

    key = _cache_key(model_name, model_version, weights_path, weights_checksum)
    model = _yolo_models.pop(key, None)
    if model is None:
        model = YOLO(weights_path or model_name)
    _yolo_models[key] = model
    while len(_yolo_models) > MAX_CACHED_YOLO_MODELS:
        _yolo_models.popitem(last=False)

    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    try:
        results = model.predict(rgb, verbose=False, max_det=max_predictions)
    except TypeError:
        results = model.predict(rgb, verbose=False)
    except Exception:
        # Do not pin a model that failed inference in the LRU cache; a
        # transient/provider-level failure should not turn every later image
        # into a repeated fallback attempt with the same broken instance.
        _yolo_models.pop(key, None)
        raise
    if not results:
        return []

    result = results[0]
    names = getattr(result, "names", None) or {}
    h, w = rgb.shape[:2]
    predictions: list[dict[str, Any]] = []

    boxes = result.boxes
    if boxes is not None:
        masks_xyn = getattr(result.masks, "xyn", None) if result.masks is not None else None
        masks_xy = getattr(result.masks, "xy", None) if result.masks is not None else None
        boxes_xyxyn = getattr(boxes, "xyxyn", None)
        for idx in range(len(boxes)):
            polygon_norm = masks_xyn[idx] if masks_xyn is not None and idx < len(masks_xyn) else None
            polygon_pixel = masks_xy[idx] if masks_xy is not None and idx < len(masks_xy) else None

            if polygon_norm is not None and len(polygon_norm) >= 3:
                pts = np.asarray(polygon_norm, dtype=np.float32)
                arc_len = cv2.arcLength(pts, closed=True)
                if arc_len > 0 and len(pts) > 8:
                    approx = cv2.approxPolyDP(pts, 0.002 * arc_len, closed=True)
                    if approx is not None and len(approx) >= 3:
                        pts = approx.reshape(-1, 2)
                points = [{"x": _clip(float(pt[0])), "y": _clip(float(pt[1]))} for pt in pts]
                geometry = {"type": "polygon", "points": points}
            elif polygon_pixel is not None and len(polygon_pixel) >= 3:
                pts = np.asarray(polygon_pixel, dtype=np.float32)
                arc_len = cv2.arcLength(pts, closed=True)
                if arc_len > 0 and len(pts) > 8:
                    approx = cv2.approxPolyDP(pts, 0.002 * arc_len, closed=True)
                    if approx is not None and len(approx) >= 3:
                        pts = approx.reshape(-1, 2)
                points = [
                    {"x": _clip(float(pt[0]) / w), "y": _clip(float(pt[1]) / h)}
                    for pt in pts
                ]
                geometry = {"type": "polygon", "points": points}
            else:
                # Detection-only YOLO weights expose boxes without masks.
                # Preserve useful suggestions as normalized bounding boxes
                # instead of silently returning an empty auto-label result.
                if boxes_xyxyn is not None and idx < len(boxes_xyxyn):
                    try:
                        x1, y1, x2, y2 = (float(value) for value in boxes_xyxyn[idx].tolist())
                    except (AttributeError, TypeError, ValueError):
                        continue
                    x1, x2 = sorted((_clip(x1), _clip(x2)))
                    y1, y2 = sorted((_clip(y1), _clip(y2)))
                else:
                    try:
                        x1, y1, x2, y2 = (float(value) for value in boxes.xyxy[idx].tolist())
                    except (AttributeError, TypeError, ValueError):
                        continue
                    x1, x2 = sorted((_clip(x1 / w), _clip(x2 / w)))
                    y1, y2 = sorted((_clip(y1 / h), _clip(y2 / h)))
                if x2 <= x1 or y2 <= y1:
                    continue
                geometry = {
                    "type": "bbox",
                    "x": x1,
                    "y": y1,
                    "w": x2 - x1,
                    "h": y2 - y1,
                }

            cls_id = int(boxes.cls[idx].item()) if boxes.cls is not None else 0
            conf = float(boxes.conf[idx].item()) if boxes.conf is not None else 0.5
            if isinstance(names, (list, tuple)):
                label = str(names[cls_id]) if 0 <= cls_id < len(names) else f"class_{cls_id}"
            else:
                label = str(names.get(cls_id, f"class_{cls_id}"))
            predictions.append(
                {
                    "label": label,
                    "confidence": _clip(conf),
                    "geometry": geometry,
                }
            )
            if len(predictions) >= max_predictions:
                break

    return predictions
