from __future__ import annotations

import json
import os
import shutil
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = ROOT / "tmp" / "training"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def main() -> None:
    dataset_yaml = os.getenv("DATASET_YAML", str(ROOT / "tmp" / "dataset" / "dataset.yaml"))
    epochs = int(os.getenv("EPOCHS", "5"))
    imgsz = int(os.getenv("IMGSZ", "640"))
    batch = int(os.getenv("BATCH", "8"))
    seed = int(os.getenv("SEED", "42"))
    model_name = os.getenv("YOLO_MODEL", "yolov8n-seg.pt")
    dataset_yaml_path = Path(dataset_yaml)
    if not dataset_yaml_path.exists():
        raise FileNotFoundError(f"Dataset yaml not found at {dataset_yaml_path}. Run prepare_dataset.py first.")

    model_artifact = OUTPUT_DIR / "model.pt"
    report_path = OUTPUT_DIR / "train_report.json"

    try:
        from ultralytics import YOLO  # type: ignore

        model = YOLO(model_name)
        result = model.train(
            data=str(dataset_yaml_path),
            epochs=epochs,
            imgsz=imgsz,
            batch=batch,
            seed=seed,
            device="cpu",
            project=str(OUTPUT_DIR),
            name="run",
            exist_ok=True,
        )
        best = Path(result.save_dir) / "weights" / "best.pt"
        if not best.is_file():
            raise RuntimeError(f"training completed without a best.pt artifact at {best}")
        # Copy in bounded OS-level chunks and publish atomically so a killed
        # run cannot leave a partially written model artifact.
        artifact_tmp = model_artifact.with_suffix(".pt.tmp")
        try:
            shutil.copyfile(best, artifact_tmp)
            os.replace(artifact_tmp, model_artifact)
        finally:
            artifact_tmp.unlink(missing_ok=True)
        report = {
            "provider": "ultralytics",
            "model_name": model_name,
            "epochs": epochs,
            "imgsz": imgsz,
            "batch": batch,
            "seed": seed,
            "artifact": str(model_artifact),
            "dataset_yaml": str(dataset_yaml_path),
        }
    except Exception as exc:  # noqa: BLE001
        # A training error must never produce a file that looks like a model.
        # Persist a diagnostic report, then fail so registration cannot turn
        # the failed run into an active CV/fallback model.
        report = {
            "provider": "training_failed",
            "model_name": model_name,
            "epochs": epochs,
            "imgsz": imgsz,
            "batch": batch,
            "seed": seed,
            "error": str(exc),
            "dataset_yaml": str(dataset_yaml_path),
        }
        report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        raise RuntimeError(f"YOLO training failed: {exc}") from exc

    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Training report written to {report_path}")
    print(f"Model artifact written to {model_artifact}")


if __name__ == "__main__":
    main()
