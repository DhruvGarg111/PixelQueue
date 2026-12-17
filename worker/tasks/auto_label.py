"""Celery task: AI auto-label an image via in-process inference.

Decoding, model resolution, and inference all run inside the worker;
the standalone ML HTTP service is gone. The write side goes through
the shared annotation service (apply_auto_label_revision) with the
same revision, history, task-transition, and stale-result rules as
manual saves.

Transient infrastructure failures (minio/redis/db) retry with bounded
backoff and jitter; validation and inference failures never retry.
"""

from __future__ import annotations

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models import AutoLabelJob, Image, MLModel
from app.services.annotations import apply_auto_label_revision
from app.services.celery_app import celery_app
from app.services.events import publish_project_event
from app.storage import get_storage_backend
from app.storage.port import read_bytes
from app.jobs.execution import (
    TransientJobError,
    begin_job,
    lock_attempt,
    complete_job,
    fail_job,
    is_transient_dependency_error,
    retry_or_fail,
)
from worker.ml.inference import decode_image_bgr, run_inference

settings = get_settings()


@celery_app.task(
    name="worker.tasks.auto_label_image",
    bind=True,
    reject_on_worker_lost=True,
    autoretry_for=(TransientJobError,),
    retry_backoff=True,
    retry_backoff_max=60,
    retry_jitter=True,
    max_retries=3,
)
def auto_label_image(self, job_id: str) -> None:
    from worker.worker_tasks import JOB_LATENCY, JOB_TOTAL

    with JOB_LATENCY.labels("auto_label").time():
        db = SessionLocal()
        attempt = None
        try:
            job = db.get(AutoLabelJob, job_id)
            if not job:
                JOB_TOTAL.labels("auto_label", "missing_job").inc()
                return
            redelivered = (self.request.delivery_info or {}).get("redelivered") is True
            if not begin_job(job, db=db, allow_resume=redelivered):
                # Exhaustion mutates the row even though no work should run.
                db.commit()
                JOB_TOTAL.labels("auto_label", "not_started").inc()
                return
            claimed = job.attempt_count
            db.commit()
            attempt = claimed
            if lock_attempt(db, AutoLabelJob, job_id, attempt) is None:
                return

            image = db.get(Image, job.image_id)
            if not image:
                raise RuntimeError("image_not_found")

            payload = read_bytes(get_storage_backend(), image.object_key)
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
            complete_job(job)

            JOB_TOTAL.labels("auto_label", "completed" if applied else "stale").inc()
            event_payload = {
                "job_id": str(job.id),
                "image_id": str(image.id),
                "count": job.result_jsonb.get("count", 0),
                "applied": applied,
                "revision": job.result_jsonb.get("revision"),
                "annotations": job.result_jsonb.get("annotations", []),
                "provider": result.provider,
                "requested_provider": result.requested_provider,
                "fallback_used": result.fallback_used,
            }
            publish_project_event(
                image.project_id,
                "auto_label_completed",
                event_payload,
                db=db,
            )
            db.commit()
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            if attempt is None:
                if is_transient_dependency_error(exc):
                    raise TransientJobError("job claim failed") from exc
                raise
            job = lock_attempt(db, AutoLabelJob, job_id, attempt)
            if job is None:
                return
            if is_transient_dependency_error(exc):
                retry_error = TransientJobError(f"transient dependency failure: {type(exc).__name__}")
                if retry_or_fail(job, retry_error):
                    db.commit()
                    # Celery's autoretry wrapper applies bounded backoff and jitter.
                    raise retry_error from exc
                publish_project_event(
                    job.project_id,
                    "auto_label_failed",
                    {"job_id": str(job.id), "image_id": str(job.image_id), "error": job.error_text},
                    db=db,
                )
                db.commit()
                JOB_TOTAL.labels("auto_label", "failed").inc()
                raise retry_error from exc
            fail_job(job, exc)
            publish_project_event(
                job.project_id,
                "auto_label_failed",
                {"job_id": str(job.id), "image_id": str(job.image_id), "error": job.error_text},
                db=db,
            )
            db.commit()
            JOB_TOTAL.labels("auto_label", "failed").inc()
            raise
        finally:
            db.close()
