"""Celery task: AI auto-label an image via in-process inference.

Decoding, model resolution, and inference all run inside the worker;
the standalone ML HTTP service is gone. The write side goes through
the shared annotation service (apply_auto_label_revision) with the
same revision, history, task-transition, and stale-result rules as
manual saves.
"""

from __future__ import annotations

from datetime import datetime, timezone

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models import AutoLabelJob, Image, JobStatus, MLModel
from app.services.annotations import apply_auto_label_revision
from app.services.celery_app import celery_app
from app.services.events import publish_project_event
from app.services.minio_client import get_object_bytes
from worker.ml.inference import InferenceError, decode_image_bgr, run_inference

settings = get_settings()


def _now():
    return datetime.now(timezone.utc)


@celery_app.task(name="worker.tasks.auto_label_image")
def auto_label_image(job_id: str) -> None:
    from worker.worker_tasks import JOB_LATENCY, JOB_TOTAL

    with JOB_LATENCY.labels("auto_label").time():
        db = SessionLocal()
        try:
            job = db.get(AutoLabelJob, job_id)
            if not job:
                JOB_TOTAL.labels("auto_label", "missing_job").inc()
                return
            if job.status == JobStatus.completed:
                # Idempotent delivery: a completed job has already applied.
                JOB_TOTAL.labels("auto_label", "already_completed").inc()
                return
            job.status = JobStatus.running
            job.started_at = _now()
            db.commit()

            image = db.get(Image, job.image_id)
            if not image:
                raise RuntimeError("image_not_found")

            payload = get_object_bytes(image.object_key)
            image_bgr, _metadata = decode_image_bgr(payload)

            # Resolve the exact model attached to the job; fall back to
            # the configured default when no model is selected.
            model = db.get(MLModel, job.model_id) if job.model_id else None
            if model:
                provider = model.provider
                model_name = model.name or "yolov8n-seg.pt"
                model_version = model.version
                model_object_key = model.object_key
            else:
                provider = settings.default_auto_label_provider
                model_name = "yolov8n-seg.pt" if provider == "yolo_seg" else ""
                model_version = None
                model_object_key = None

            result = run_inference(
                image_bgr,
                provider=provider,
                model_name=model_name,
                model_version=model_version,
                model_object_key=model_object_key,
                max_predictions=settings.auto_label_max_predictions,
                allow_fallback=settings.auto_label_fallback,
            )

            job, applied = apply_auto_label_revision(db, job=job, items=result.predictions)
            job.result_jsonb = {
                **job.result_jsonb,
                "provider": result.provider,
                "requested_provider": result.requested_provider,
                "model_version": result.model_version,
                "fallback_used": result.fallback_used,
                "duration_ms": result.duration_ms,
                "prediction_count": len(result.predictions),
            }
            db.commit()

            JOB_TOTAL.labels("auto_label", "completed" if applied else "stale").inc()
            publish_project_event(
                image.project_id,
                "auto_label_completed",
                {
                    "job_id": str(job.id),
                    "image_id": str(image.id),
                    "count": job.result_jsonb.get("count", 0),
                    "applied": applied,
                },
            )
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            job = db.get(AutoLabelJob, job_id)
            if job:
                job.status = JobStatus.failed
                if isinstance(exc, InferenceError):
                    job.error_text = str(exc)
                else:
                    job.error_text = f"auto-label failed: {exc}"
                job.finished_at = _now()
                db.commit()
                publish_project_event(
                    job.project_id,
                    "auto_label_failed",
                    {"job_id": str(job.id), "error": job.error_text},
                )
            JOB_TOTAL.labels("auto_label", "failed").inc()
            raise
        finally:
            db.close()
