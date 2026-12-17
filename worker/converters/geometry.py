"""COCO and YOLO geometry conversion utilities for annotation export."""

from __future__ import annotations

import math
from typing import Any


def point_to_xy(point: Any) -> tuple[float, float]:
    """Normalize a point payload (dict or list/tuple) into (x, y)."""
    if isinstance(point, dict):
        try:
            x, y = float(point["x"]), float(point["y"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError("invalid polygon point payload") from exc
    elif isinstance(point, (list, tuple)) and len(point) == 2:
        x, y = float(point[0]), float(point[1])
    else:
        raise ValueError("invalid polygon point payload")
    if not all(math.isfinite(value) and 0 <= value <= 1 for value in (x, y)):
        raise ValueError("invalid polygon point payload: coordinates must be finite and normalized")
    return x, y


def _bbox_values(geometry: dict[str, Any]) -> tuple[float, float, float, float]:
    try:
        x = float(geometry["x"])
        y = float(geometry["y"])
        w = float(geometry["w"])
        h = float(geometry["h"])
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("invalid bbox geometry") from exc
    if (
        not all(math.isfinite(value) for value in (x, y, w, h))
        or x < 0
        or y < 0
        or w <= 0
        or h <= 0
        or x + w > 1.00001
        or y + h > 1.00001
    ):
        raise ValueError("invalid bbox geometry: values must fit normalized image bounds")
    return x, y, w, h


def polygon_area(points: list[tuple[float, float]]) -> float:
    """Calculate the area of a polygon using the Shoelace formula."""
    if len(points) < 3:
        return 0.0
    area = 0.0
    for idx, (x1, y1) in enumerate(points):
        x2, y2 = points[(idx + 1) % len(points)]
        area += (x1 * y2) - (x2 * y1)
    return abs(area) * 0.5


def geometry_to_coco(
    geometry: dict[str, Any], width: int, height: int
) -> tuple[list[float], list[float], float]:
    """Convert a normalized geometry dict to COCO format (bbox, segmentation, area)."""
    if geometry.get("type") == "bbox":
        x, y, w, h = _bbox_values(geometry)
        x *= width
        y *= height
        w *= width
        h *= height
        return [x, y, w, h], [], w * h

    points = geometry.get("points", [])
    abs_points = [(x * width, y * height) for x, y in (point_to_xy(p) for p in points)]
    if len(abs_points) < 3:
        raise ValueError(f"invalid polygon geometry: polygon must contain at least 3 points, got {len(abs_points)}")

    xs = [p[0] for p in abs_points]
    ys = [p[1] for p in abs_points]
    x_min, x_max = min(xs), max(xs)
    y_min, y_max = min(ys), max(ys)
    bbox = [x_min, y_min, x_max - x_min, y_max - y_min]
    segmentation = [coord for xy in abs_points for coord in xy]
    area = polygon_area(abs_points)
    if area <= 1e-12:
        raise ValueError("invalid polygon geometry: polygon must enclose a non-zero area")
    return bbox, segmentation, area


def geometry_to_yolo_row(class_id: int, geometry: dict[str, Any]) -> str:
    """Convert a normalized geometry dict to a YOLO label row."""
    if geometry.get("type") == "bbox":
        x, y, w, h = _bbox_values(geometry)
        x_center = x + w / 2.0
        y_center = y + h / 2.0
        return f"{class_id} {x_center:.6f} {y_center:.6f} {w:.6f} {h:.6f}"

    pts = geometry.get("points", [])
    if len(pts) < 3:
        raise ValueError(f"invalid polygon geometry: polygon must contain at least 3 points, got {len(pts)}")

    parsed_points = [point_to_xy(point) for point in pts]
    if polygon_area(parsed_points) <= 1e-12:
        raise ValueError("invalid polygon geometry: polygon must enclose a non-zero area")

    # One join instead of repeated string concatenation keeps the per-row
    # allocation cost flat for large label files.
    parts = [str(class_id)]
    for x, y in parsed_points:
        parts.append(f"{x:.6f}")
        parts.append(f"{y:.6f}")
    return " ".join(parts)
