"""Celery task: AI auto-label an image via the ML service.

The write side goes through the shared annotation service
(apply_auto_label_revision) so automatic results follow the same
revision, history, task-transition, and stale-result rules as manual
saves. The ML HTTP hop is removed in a later phase (in-worker inference).
"""

from __future__ import annotations

import base64
from datetime import datetime, timezone

import requests
from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models import (
    AutoLabelJob,
    Image,
    JobStatus,
)
from app.services.annotations import apply_auto_label_revision
from app.services.celery_app import celery_app
from app.services.events import publish_project_event
from app.services.minio_client import get_object_bytes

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

            payload = {
                "image_base64": base64.b64encode(get_object_bytes(image.object_key)).decode("utf-8"),
                "provider": settings.default_auto_label_provider,
            }
            if job.model_id:
                model = db.execute(
                    text("SELECT provider, name, version FROM ml_models WHERE id = :id"),
                    {"id": str(job.model_id)},
                ).first()
                if model:
                    payload["provider"] = model.provider
                    payload["model_name"] = model.name
                    payload["model_version"] = model.version

            response = requests.post(
                f"{settings.ml_service_url}/infer/auto-label", json=payload, timeout=60
            )
            response.raise_for_status()
            result = response.json()
            predictions = result.get("predictions", [])

            job, applied = apply_auto_label_revision(db, job=job, items=predictions)
            job.result_jsonb = {
                **job.result_jsonb,
                "provider": result.get("provider"),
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
                job.error_text = str(exc)
                job.finished_at = _now()
                db.commit()
                publish_project_event(
                    job.project_id,
                    "auto_label_failed",
                    {"job_id": str(job.id), "error": str(exc)},
                )
            JOB_TOTAL.labels("auto_label", "failed").inc()
            raise
        finally:
            db.close()
