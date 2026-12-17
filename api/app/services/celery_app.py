from datetime import datetime, timezone
from celery import Celery

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models import UploadIntent
from app.services.events import purge_project_events
from app.services.auth_sessions import purge_expired_auth_sessions
from app.storage import get_storage_backend


settings = get_settings()

celery_app = Celery(
    "annotation_platform",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    enable_utc=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    beat_schedule={
        "purge-expired-project-events-hourly": {
            "task": "maintenance.purge_project_events",
            "schedule": 3600.0,
        },
        "cleanup-expired-upload-intents-hourly": {
            "task": "maintenance.cleanup_upload_intents",
            "schedule": 3600.0,
        },
        "purge-expired-auth-sessions-daily": {
            "task": "maintenance.purge_auth_sessions",
            "schedule": 86400.0,
        },
    },
)


@celery_app.task(name="maintenance.purge_project_events")
def celery_purge_project_events() -> int:
    """PQ-27: Scheduled periodic event retention cleanup in standard Celery mode."""
    with SessionLocal() as db:
        return purge_project_events(db, commit=True)


@celery_app.task(name="maintenance.purge_auth_sessions")
def celery_purge_auth_sessions() -> int:
    """Scheduled periodic cleanup of expired auth sessions."""
    with SessionLocal() as db:
        return purge_expired_auth_sessions(db)


@celery_app.task(name="maintenance.cleanup_upload_intents")
def celery_cleanup_upload_intents() -> int:
    """PQ-15: Scheduled periodic cleanup of abandoned upload intents."""
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        expired = (
            db.query(UploadIntent)
            .filter(UploadIntent.expires_at < now)
            .limit(200)
            .all()
        )
        if not expired:
            return 0
        backend = get_storage_backend()
        deleted_count = 0
        for intent in expired:
            try:
                backend.delete(intent.object_key)
            except Exception:
                # Retain the intent when storage is unavailable so a future
                # scheduled run can retry the object deletion.
                continue
            db.delete(intent)
            deleted_count += 1
        db.commit()
        return deleted_count
    finally:
        db.close()
