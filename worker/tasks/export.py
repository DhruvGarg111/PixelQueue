"""Celery task: export a project's approved annotations as COCO or YOLO dataset.

Approved annotations are taken only from each image's current revision.
Image bytes stream to temporary files (never held fully in memory), the
finished ZIP is uploaded by streaming from disk, and the temporary
directory cleans up automatically. A completed export job is never
re-executed (idempotent), so redelivery cannot create duplicate
artifacts. MinIO/DB hiccups retry with bounded backoff and jitter.
"""

from __future__ import annotations

import json
import tempfile
import zipfile
from pathlib import Path

import yaml
from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models import ExportJob
from app.services.celery_app import celery_app
from app.services.events import publish_project_event
from app.storage import get_storage_backend
from worker.converters.geometry import geometry_to_coco, geometry_to_yolo_row
from app.jobs.execution import (
    TransientJobError,
    begin_job,
    complete_job,
    fail_job,
    is_transient_dependency_error,
    retry_or_fail,
)

settings = get_settings()


def _fetch_image_and_annotation_rows(db, project_id: str):
    """Query images and current-revision approved annotations."""
    image_rows = (
        db.execute(
            text("""
                SELECT i.id AS image_id, i.object_key, i.width, i.height
                FROM images i
                WHERE i.project_id = :project_id
                ORDER BY i.created_at ASC
            """),
            {"project_id": project_id},
        )
        .mappings()
        .all()
    )
    ann_rows = (
        db.execute(
            text("""
                SELECT a.id, a.image_id, a.label, a.geometry_jsonb
                FROM annotations a
                JOIN images i ON i.id = a.image_id
                WHERE a.project_id = :project_id
                  AND a.status = 'approved'
                  AND a.revision = i.annotation_revision
                ORDER BY a.created_at ASC
            """),
            {"project_id": project_id},
        )
        .mappings()
        .all()
    )
    return image_rows, ann_rows


def _build_coco_json(image_rows, ann_rows, image_by_id, category_map):
    """Assemble a COCO-format dict from image and annotation rows."""
    coco = {"images": [], "annotations": [], "categories": []}
    for label, cid in category_map.items():
        coco["categories"].append({"id": cid, "name": label, "supercategory": "object"})

    image_id_map = {str(img["image_id"]): idx + 1 for idx, img in enumerate(image_rows)}

    for img in image_rows:
        int_img_id = image_id_map[str(img["image_id"])]
        suffix = Path(img["object_key"]).suffix or ".jpg"
        coco["images"].append(
            {
                "id": int_img_id,
                "file_name": f"{img['image_id']}{suffix}",
                "width": img["width"],
                "height": img["height"],
            }
        )

    ann_id = 1
    for row in ann_rows:
        img = image_by_id[str(row["image_id"])]
        bbox, seg, area = geometry_to_coco(row["geometry_jsonb"], int(img["width"]), int(img["height"]))
        int_img_id = image_id_map[str(row["image_id"])]
        coco["annotations"].append(
            {
                "id": ann_id,
                "image_id": int_img_id,
                "category_id": category_map[row["label"]],
                "bbox": bbox,
                "area": area,
                "segmentation": [seg] if seg else [],
                "iscrowd": 0,
            }
        )
        ann_id += 1
    return coco


def _build_yolo_labels(ann_rows, category_map, labels_dir: Path):
    """Write YOLO label files for each image."""
    for row in ann_rows:
        class_id = category_map[row["label"]]
        line = geometry_to_yolo_row(class_id, row["geometry_jsonb"])
        label_file = labels_dir / f"{row['image_id']}.txt"
        with label_file.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")


@celery_app.task(
    name="worker.tasks.export_dataset",
    autoretry_for=(TransientJobError,),
    retry_backoff=True,
    retry_backoff_max=60,
    retry_jitter=True,
    max_retries=3,
)
def export_dataset(export_id: str) -> None:
    from worker.worker_tasks import JOB_LATENCY, JOB_TOTAL

    with JOB_LATENCY.labels("export").time():
        db = SessionLocal()
        try:
            export_job = db.get(ExportJob, export_id)
            if not export_job:
                JOB_TOTAL.labels("export", "missing_job").inc()
                return
            if not begin_job(export_job):
                # Idempotent delivery/retry: never re-run a completed export.
                JOB_TOTAL.labels("export", "already_completed").inc()
                return
            db.commit()

            image_rows, ann_rows = _fetch_image_and_annotation_rows(db, str(export_job.project_id))
            image_by_id = {str(r["image_id"]): r for r in image_rows}
            labels = sorted({r["label"] for r in ann_rows})
            category_map = {label: idx for idx, label in enumerate(labels)}
            approved_image_ids = {str(r["image_id"]) for r in ann_rows}
            image_rows = [row for row in image_rows if str(row["image_id"]) in approved_image_ids]

            with tempfile.TemporaryDirectory(prefix="annotation-export-") as tmp:
                root = Path(tmp)
                images_dir = root / "images"
                labels_dir = root / "labels"
                images_dir.mkdir(parents=True, exist_ok=True)
                labels_dir.mkdir(parents=True, exist_ok=True)

                # Stream each image to disk instead of loading it into memory.
                backend = get_storage_backend()
                for img in image_rows:
                    suffix = Path(img["object_key"]).suffix or ".jpg"
                    destination = images_dir / f"{img['image_id']}{suffix}"
                    with backend.open_read(img["object_key"]) as object_stream, destination.open("wb") as fh:
                        while True:
                            chunk = object_stream.read(32 * 1024)
                            if not chunk:
                                break
                            fh.write(chunk)

                if export_job.format.value == "coco":
                    coco = _build_coco_json(image_rows, ann_rows, image_by_id, category_map)
                    (root / "annotations.json").write_text(json.dumps(coco, indent=2), encoding="utf-8")
                else:
                    _build_yolo_labels(ann_rows, category_map, labels_dir)
                    data_yaml = {
                        "path": ".",
                        "train": "images",
                        "val": "images",
                        "names": {idx: label for label, idx in category_map.items()},
                    }
                    (root / "dataset.yaml").write_text(yaml.safe_dump(data_yaml, sort_keys=True), encoding="utf-8")

                zip_path = root / "dataset.zip"
                with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                    for file_path in root.rglob("*"):
                        if file_path == zip_path or not file_path.is_file():
                            continue
                        zf.write(file_path, arcname=file_path.relative_to(root).as_posix())

                object_key = f"projects/{export_job.project_id}/exports/{export_job.id}.zip"
                # Stream the archive from disk rather than reading it whole.
                get_storage_backend().put_file(
                    object_key,
                    str(zip_path),
                    content_type="application/zip",
                )

            export_job.object_key = object_key
            export_job.summary_jsonb = {
                "images": len(image_rows),
                "approved_annotations": len(ann_rows),
                "labels": labels,
            }
            complete_job(export_job)
            db.commit()
            JOB_TOTAL.labels("export", "completed").inc()
            publish_project_event(
                export_job.project_id,
                "export_completed",
                {"export_id": str(export_job.id), "object_key": object_key},
            )
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            if is_transient_dependency_error(exc):
                retry_error = TransientJobError(f"transient dependency failure: {type(exc).__name__}")
                job = db.get(ExportJob, export_id)
                if not job:
                    JOB_TOTAL.labels("export", "missing_job").inc()
                    return
                if retry_or_fail(job, retry_error):
                    raise retry_error from exc
                db.commit()
                publish_project_event(
                    job.project_id,
                    "export_failed",
                    {"export_id": str(job.id), "error": job.error_text},
                )
                JOB_TOTAL.labels("export", "failed").inc()
                raise retry_error from exc
            job = db.get(ExportJob, export_id)
            if job:
                fail_job(job, exc)
                db.commit()
                publish_project_event(
                    job.project_id, "export_failed", {"export_id": str(job.id), "error": job.error_text}
                )
            JOB_TOTAL.labels("export", "failed").inc()
            raise
        finally:
            db.close()
