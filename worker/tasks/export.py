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
    lock_attempt,
    complete_job,
    fail_job,
    is_transient_dependency_error,
    retry_or_fail,
)

settings = get_settings()


def _fetch_image_and_annotation_rows(db, project_id: str):
    """Query images and current-revision approved annotations in a single joined query (PQ-17)."""
    rows = (
        db.execute(
            text("""
                SELECT
                    i.id AS image_id,
                    i.object_key,
                    i.mime_type,
                    i.width,
                    i.height,
                    i.annotation_revision,
                    a.id,
                    a.label,
                    a.geometry_jsonb
                FROM images i
                JOIN annotations a ON a.image_id = i.id
                WHERE i.project_id = :project_id
                  AND a.revision = i.annotation_revision
                  AND a.status = 'approved'
                ORDER BY i.created_at ASC, a.created_at ASC
            """),
            {"project_id": project_id},
        )
        .mappings()
        .all()
    )
    image_rows_dict = {}
    ann_rows = []
    for r in rows:
        img_id = str(r["image_id"])
        if img_id not in image_rows_dict:
            image_rows_dict[img_id] = {
                "image_id": r["image_id"],
                "object_key": r["object_key"],
                "mime_type": r.get("mime_type"),
                "width": r.get("width"),
                "height": r.get("height"),
                "annotation_revision": r.get("annotation_revision"),
            }
        if r.get("id"):
            ann_rows.append(r)
    return list(image_rows_dict.values()), ann_rows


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
        f"unsupported or unidentifiable format for object '{object_key}'"
    )


def _legacy_image_extension(header: bytes, object_key: str) -> str:
    """Identify supported legacy formats from their bounded file signatures."""
    for signature, ext in (
        (b"\x89PNG\r\n\x1a\n", ".png"), (b"\xff\xd8\xff", ".jpg"),
        (b"GIF87a", ".gif"), (b"GIF89a", ".gif"), (b"BM", ".bmp"),
        (b"II\x2a\x00", ".tiff"), (b"MM\x00\x2a", ".tiff"),
    ):
        if header.startswith(signature):
            return ext
    if header.startswith(b"RIFF") and header[8:12] == b"WEBP":
        return ".webp"
    raise ValueError(f"unsupported or unidentifiable format for object '{object_key}'")


def _build_coco_json(image_rows, ann_rows, image_by_id, category_map):
    """Assemble a COCO-format dict from image and annotation rows."""
    coco = {"images": [], "annotations": [], "categories": []}
    for label, cid in category_map.items():
        coco["categories"].append({"id": cid, "name": label, "supercategory": "object"})

    image_id_map = {str(img["image_id"]): idx + 1 for idx, img in enumerate(image_rows)}

    for img in image_rows:
        int_img_id = image_id_map[str(img["image_id"])]
        suffix = img.get("archive_extension") or _extension_for_mime(img.get("mime_type"), img["object_key"])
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
    bind=True,
    reject_on_worker_lost=True,
    autoretry_for=(TransientJobError,),
    retry_backoff=True,
    retry_backoff_max=60,
    retry_jitter=True,
    max_retries=3,
)
def export_dataset(self, export_id: str) -> None:
    from worker.worker_tasks import JOB_LATENCY, JOB_TOTAL

    with JOB_LATENCY.labels("export").time():
        db = SessionLocal()
        attempt = None
        try:
            export_job = db.get(ExportJob, export_id)
            if not export_job:
                JOB_TOTAL.labels("export", "missing_job").inc()
                return
            redelivered = (self.request.delivery_info or {}).get("redelivered") is True
            if not begin_job(export_job, db=db, allow_resume=redelivered):
                # Exhaustion mutates the row even though no work should run.
                db.commit()
                JOB_TOTAL.labels("export", "not_started").inc()
                return
            claimed = export_job.attempt_count
            db.commit()
            attempt = claimed
            if lock_attempt(db, ExportJob, export_id, attempt) is None:
                return

            image_rows, ann_rows = _fetch_image_and_annotation_rows(db, str(export_job.project_id))
            image_by_id = {str(r["image_id"]): r for r in image_rows}
            labels = sorted({r["label"] for r in ann_rows})
            category_map = {label: idx for idx, label in enumerate(labels)}
            approved_image_ids = {str(r["image_id"]) for r in ann_rows}
            image_rows = [row for row in image_rows if str(row["image_id"]) in approved_image_ids]

            with tempfile.TemporaryDirectory(prefix="annotation-export-") as tmp:
                root = Path(tmp)
                zip_path = root / "dataset.zip"
                labels_dir = root / "labels"
                labels_dir.mkdir(parents=True, exist_ok=True)

                backend = get_storage_backend()
                with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                    for img in image_rows:
                        key = img["object_key"]
                        with backend.open_read(key) as object_stream:
                            header = b""
                            if img.get("mime_type"):
                                suffix = _extension_for_mime(img["mime_type"], key)
                            else:
                                while len(header) < 12:
                                    part = object_stream.read(12 - len(header))
                                    if not part:
                                        break
                                    header += part
                                suffix = _legacy_image_extension(header, key)
                            img["archive_extension"] = suffix
                            arcname = f"images/{img['image_id']}{suffix}"
                            with zf.open(arcname, "w") as dest:
                                dest.write(header)
                                while chunk := object_stream.read(64 * 1024):
                                    dest.write(chunk)

                    if export_job.format.value == "coco":
                        coco = _build_coco_json(image_rows, ann_rows, image_by_id, category_map)
                        zf.writestr("annotations.json", json.dumps(coco, indent=2).encode("utf-8"))
                    else:
                        _build_yolo_labels(ann_rows, category_map, labels_dir)
                        for label_file in labels_dir.glob("*.txt"):
                            zf.write(label_file, arcname=f"labels/{label_file.name}")
                        data_yaml = {
                            "path": ".",
                            "train": "images",
                            "val": "images",
                            "names": {idx: label for label, idx in category_map.items()},
                        }
                        zf.writestr("dataset.yaml", yaml.safe_dump(data_yaml, sort_keys=True).encode("utf-8"))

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
            JOB_TOTAL.labels("export", "completed").inc()
            publish_project_event(
                export_job.project_id,
                "export_completed",
                {"export_id": str(export_job.id), "object_key": object_key},
                db=db,
            )
            db.commit()
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            if attempt is None:
                if is_transient_dependency_error(exc):
                    raise TransientJobError("job claim failed") from exc
                raise
            job = lock_attempt(db, ExportJob, export_id, attempt)
            if job is None:
                return
            if is_transient_dependency_error(exc):
                retry_error = TransientJobError(f"transient dependency failure: {type(exc).__name__}")
                if retry_or_fail(job, retry_error):
                    db.commit()
                    raise retry_error from exc
                publish_project_event(
                    job.project_id,
                    "export_failed",
                    {"export_id": str(job.id), "error": job.error_text},
                    db=db,
                )
                db.commit()
                JOB_TOTAL.labels("export", "failed").inc()
                raise retry_error from exc
            fail_job(job, exc)
            publish_project_event(
                job.project_id,
                "export_failed",
                {"export_id": str(job.id), "error": job.error_text},
                db=db,
            )
            db.commit()
            JOB_TOTAL.labels("export", "failed").inc()
            raise
        finally:
            db.close()
