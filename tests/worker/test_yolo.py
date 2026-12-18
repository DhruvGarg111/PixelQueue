from __future__ import annotations

import sys
import types
import os
from pathlib import Path

import numpy as np
import pytest

from worker.ml import yolo


class _Scalar:
    def __init__(self, value):
        self.value = value

    def item(self):
        return self.value


class _Boxes:
    cls = [_Scalar(1)]
    conf = [_Scalar(0.8)]
    xyxy = [np.array([10, 20, 50, 60], dtype=float)]

    def __len__(self):
        return 1


class _Result:
    names = {1: "car"}
    masks = None
    boxes = _Boxes()


def test_detection_only_weights_emit_bbox_suggestions(monkeypatch):
    class FakeModel:
        def __init__(self, _weights):
            pass

        def predict(self, _image, verbose=False):
            return [_Result()]

    monkeypatch.setitem(sys.modules, "ultralytics", types.SimpleNamespace(YOLO=FakeModel))
    yolo._yolo_models.clear()

    predictions = yolo.run_yolo_segmentation(
        np.zeros((100, 100, 3), dtype=np.uint8),
        model_name="detector.pt",
        model_version="v1",
    )

    assert len(predictions) == 1
    assert predictions[0]["label"] == "car"
    assert predictions[0]["confidence"] == pytest.approx(0.8)
    assert predictions[0]["geometry"] == {
        "type": "bbox",
        "x": pytest.approx(0.1),
        "y": pytest.approx(0.2),
        "w": pytest.approx(0.4),
        "h": pytest.approx(0.4),
    }


def test_replaced_local_weights_do_not_reuse_cached_model(monkeypatch, tmp_path: Path):
    created = []

    class FakeModel:
        def __init__(self, _weights):
            created.append(_weights)

        def predict(self, _image, verbose=False):
            return []

    monkeypatch.setitem(sys.modules, "ultralytics", types.SimpleNamespace(YOLO=FakeModel))
    yolo._yolo_models.clear()
    weights = tmp_path / "model.pt"
    weights.write_bytes(b"first")

    image = np.zeros((10, 10, 3), dtype=np.uint8)
    yolo.run_yolo_segmentation(image, model_name="local.pt", weights_path=str(weights))
    weights.write_bytes(b"second")
    # Ensure filesystems with coarse timestamp resolution still expose a new
    # fingerprint even when both synthetic artifacts have the same size.
    os.utime(weights, ns=(2_000_000_000, 2_000_000_001))
    yolo.run_yolo_segmentation(image, model_name="local.pt", weights_path=str(weights))

    assert created == [str(weights), str(weights)]


def test_segmentation_with_masks_and_simplification(monkeypatch):
    class FakeMasks:
        # A 50-point circle in normalized coordinates
        theta = np.linspace(0, 2 * np.pi, 50, endpoint=False)
        xyn = [np.column_stack([0.5 + 0.3 * np.cos(theta), 0.5 + 0.3 * np.sin(theta)])]
        xy = None

    class FakeBoxes:
        cls = [_Scalar(0)]
        conf = [_Scalar(0.95)]
        xyxy = [np.array([20, 20, 80, 80], dtype=float)]
        xyxyn = [np.array([0.2, 0.2, 0.8, 0.8], dtype=float)]

        def __len__(self):
            return 1

    class FakeSegResult:
        names = {0: "cup"}
        masks = FakeMasks()
        boxes = FakeBoxes()

    captured_kwargs = {}

    class FakeModel:
        def __init__(self, _weights):
            pass

        def predict(self, _image, verbose=False, **kwargs):
            captured_kwargs.update(kwargs)
            return [FakeSegResult()]

    monkeypatch.setitem(sys.modules, "ultralytics", types.SimpleNamespace(YOLO=FakeModel))
    yolo._yolo_models.clear()

    predictions = yolo.run_yolo_segmentation(
        np.zeros((100, 100, 3), dtype=np.uint8),
        model_name="yolov8n-seg.pt",
        max_predictions=8,
    )

    assert captured_kwargs.get("max_det") == 8
    assert len(predictions) == 1
    assert predictions[0]["label"] == "cup"
    assert predictions[0]["confidence"] == pytest.approx(0.95)
    assert predictions[0]["geometry"]["type"] == "polygon"
    points = predictions[0]["geometry"]["points"]
    # approxPolyDP simplifies the 50 points into fewer vertices while maintaining polygon shape
    assert 3 <= len(points) < 50

