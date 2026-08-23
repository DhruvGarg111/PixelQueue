from __future__ import annotations

from typing import Any

import cv2
import numpy as np


def _clip(v: float) -> float:
    return max(0.0, min(1.0, float(v)))


# Loaded YOLO models are cached in-process by their immutable identity
# (checksum of the weights object when an object key is configured,
# otherwise name + version). Reloading weights per job is expensive.
_yolo_models: dict[str, Any] = {}


def _cache_key(model_name: str, weights_path: str | None, checksum: str | None) -> str:
    if checksum:
        return f"yolo:{checksum}"
    return f"yolo:{model_name}"


def run_yolo_segmentation(
    image_bgr: np.ndarray,
    model_name: str = "yolov8n-seg.pt",
    max_predictions: int = 12,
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

    key = _cache_key(model_name, weights_path, weights_checksum)
    model = _yolo_models.get(key)
    if model is None:
        model = YOLO(weights_path or model_name)
        _yolo_models[key] = model

    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    results = model.predict(rgb, verbose=False)
    if not results:
        return []

    result = results[0]
    names = result.names if hasattr(result, "names") else {}
    h, w = rgb.shape[:2]
    predictions: list[dict[str, Any]] = []

    if result.masks is not None and result.boxes is not None:
        masks = result.masks.xy
        boxes = result.boxes
        for idx in range(min(len(masks), len(boxes))):
            polygon = masks[idx]
            if polygon is None or len(polygon) < 3:
                continue
            points = [{"x": _clip(float(pt[0]) / w), "y": _clip(float(pt[1]) / h)} for pt in polygon]

            cls_id = int(boxes.cls[idx].item()) if boxes.cls is not None else 0
            conf = float(boxes.conf[idx].item()) if boxes.conf is not None else 0.5
            label = str(names.get(cls_id, f"class_{cls_id}"))
            predictions.append(
                {
                    "label": label,
                    "confidence": _clip(conf),
                    "geometry": {"type": "polygon", "points": points},
                }
            )
            if len(predictions) >= max_predictions:
                break

    return predictions
