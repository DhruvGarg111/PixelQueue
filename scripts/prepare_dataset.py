import argparse
import json
import os
import shutil
import sys
import tempfile
import uuid
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import text


ROOT = Path(__file__).resolve().parents[1]
API_ROOT = ROOT / "api"
for import_root in (ROOT, API_ROOT):
    if str(import_root) not in sys.path:
        sys.path.append(str(import_root))

from app.db.session import SessionLocal  # noqa: E402
from app.storage import get_storage_backend  # noqa: E402
from worker.converters.geometry import geometry_to_yolo_row  # noqa: E402


# Compatibility alias for callers that imported the old script helper. The
# converter is shared with exports so invalid legacy geometry is rejected in
# both training and production dataset paths.
_to_yolo_row = geometry_to_yolo_row


def _split_for_image(image_id: str, val_ratio: float) -> str:
    bucket = (uuid.UUID(image_id).int % 10_000) / 10_000.0
    return "val" if bucket < val_ratio else "train"


def _extension_for_mime(mime_type: str | None, object_key: str) -> str:
    if mime_type:
        mime_map = {
            "image/jpeg": ".jpg",
            "image/jpg": ".jpg",
            "image/png": ".png",
            "image/webp": ".webp",
            "image/gif": ".gif",
            "image/bmp": ".bmp",
            "image/tiff": ".tiff",
        }
        ext = mime_map.get(mime_type.lower().strip())
        if ext:
            return ext
    suffix = Path(object_key).suffix.lower()
    if suffix in {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tiff"}:
        return ".jpg" if suffix == ".jpeg" else suffix
    raise ValueError(
        f"Unknown or unsupported image format for object '{object_key}' "
        f"(mime_type={mime_type!r}). Inspect bytes or set mime_type explicitly."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare YOLO training/validation dataset")
    parser.add_argument("--project-id", default=os.getenv("PROJECT_ID"), help="Filter dataset by project UUID")
    parser.add_argument("--val-ratio", type=float, default=float(os.getenv("VAL_RATIO", "0.2")), help="Validation split ratio")
    parser.add_argument("--output-dir", default=str(ROOT / "tmp" / "dataset"), help="Output dataset directory")
    args = parser.parse_args()

    val_ratio = max(0.05, min(0.5, args.val_ratio))
    target_root = Path(args.output_dir).resolve()

    db = SessionLocal()
    try:
        query = """
            SELECT
                i.id AS image_id,
                i.project_id,
                i.object_key,
                i.mime_type,
                i.width,
                i.height,
                i.annotation_revision,
                a.id AS annotation_id,
                a.label,
                a.geometry_jsonb
            FROM images i
            JOIN tasks t
                ON t.image_id = i.id
               AND t.status = 'done'
            LEFT JOIN annotations a
                ON a.image_id = i.id
               AND a.revision = i.annotation_revision
               AND a.status = 'approved'
        """
        params = {}
        if args.project_id:
            query += " WHERE i.project_id = :project_id"
            params["project_id"] = args.project_id
        query += " ORDER BY i.created_at ASC, a.created_at ASC"

        rows = db.execute(text(query), params).mappings().all()
        # The query is the only database work in this script. Release its
        # transaction/connection before potentially slow object-store reads.
        db.commit()
        if not rows:
            raise RuntimeError("No completed image tasks found for current image revisions.")

        image_dict = {}
        ann_by_image: dict[str, list[dict[str, Any]]] = {}
        for r in rows:
            img_id = str(r["image_id"])
            if img_id not in image_dict:
                image_dict[img_id] = {
                    "image_id": r["image_id"],
                    "object_key": r["object_key"],
                    "mime_type": r.get("mime_type"),
                    "width": r["width"],
                    "height": r["height"],
                    "annotation_revision": r["annotation_revision"],
                }
            ann_by_image.setdefault(img_id, [])
            if r.get("label") is not None:
                ann_by_image[img_id].append(r)

        labels = sorted({str(r["label"]) for r in rows if r.get("label") is not None})
        label_to_id = {label: idx for idx, label in enumerate(labels)}

        # Build into a clean temporary directory
        temp_dir = Path(tempfile.mkdtemp(prefix="pixelqueue-dataset-build-"))
        try:
            images_train = temp_dir / "images" / "train"
            images_val = temp_dir / "images" / "val"
            labels_train = temp_dir / "labels" / "train"
            labels_val = temp_dir / "labels" / "val"
            images_train.mkdir(parents=True, exist_ok=True)
            images_val.mkdir(parents=True, exist_ok=True)
            labels_train.mkdir(parents=True, exist_ok=True)
            labels_val.mkdir(parents=True, exist_ok=True)

            split_counts = {"train": {"images": 0, "annotations": 0}, "val": {"images": 0, "annotations": 0}}
            class_counts = {label: 0 for label in labels}

            backend = get_storage_backend()
            for image_id, image_anns in ann_by_image.items():
                image_row = image_dict[image_id]
                split = _split_for_image(image_id, val_ratio)
                image_dir = images_val if split == "val" else images_train
                label_dir = labels_val if split == "val" else labels_train

                suffix = _extension_for_mime(image_row.get("mime_type"), str(image_row["object_key"]))
                image_path = image_dir / f"{image_id}{suffix}"

                # Stream object from storage to disk
                with backend.open_read(str(image_row["object_key"])) as src, image_path.open("wb") as dst:
                    shutil.copyfileobj(src, dst)

                label_path = label_dir / f"{image_id}.txt"
                yolo_rows: list[str] = []
                for ann in image_anns:
                    label = str(ann["label"])
                    class_id = label_to_id[label]
                    yolo_rows.append(_to_yolo_row(class_id, ann["geometry_jsonb"]))
                    class_counts[label] += 1
                label_path.write_text(
                    "\n".join(yolo_rows) + ("\n" if yolo_rows else ""),
                    encoding="utf-8",
                )

                split_counts[split]["images"] += 1
                split_counts[split]["annotations"] += len(image_anns)

            dataset_yaml = {
                "path": str(target_root),
                "train": "images/train",
                "val": "images/val",
                "names": labels,
            }
            (temp_dir / "dataset.yaml").write_text(yaml.safe_dump(dataset_yaml, sort_keys=False), encoding="utf-8")

            summary = {
                "dataset_root": str(target_root),
                "labels": labels,
                "label_to_id": label_to_id,
                "class_counts": class_counts,
                "split_counts": split_counts,
                "totals": {
                    "images": split_counts["train"]["images"] + split_counts["val"]["images"],
                    "approved_annotations": split_counts["train"]["annotations"] + split_counts["val"]["annotations"],
                },
            }
            (temp_dir / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

            # Atomically replace target directory
            target_root.parent.mkdir(parents=True, exist_ok=True)
            # PQ-19: Atomic swap to avoid destroying the current dataset
            # if a crash occurs between delete and move.
            if target_root.exists():
                backup_path = target_root.with_name(f"{target_root.name}.old")
                if backup_path.exists():
                    shutil.rmtree(backup_path)
                target_root.rename(backup_path)
                try:
                    shutil.move(str(temp_dir), str(target_root))
                    shutil.rmtree(backup_path, ignore_errors=True)
                except Exception:
                    # Restore the old dataset on failure
                    if not target_root.exists() and backup_path.exists():
                        backup_path.rename(target_root)
                    raise
            else:
                shutil.move(str(temp_dir), str(target_root))

            # Backward-compatible summary location
            legacy_summary = ROOT / "tmp" / "prepared_dataset.json"
            legacy_summary.parent.mkdir(parents=True, exist_ok=True)
            legacy_summary.write_text(json.dumps(summary, indent=2), encoding="utf-8")
            print(f"Prepared YOLO dataset at {target_root}")
        finally:
            if temp_dir.exists():
                shutil.rmtree(temp_dir, ignore_errors=True)
    finally:
        db.close()


if __name__ == "__main__":
    main()
