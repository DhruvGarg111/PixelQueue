"""Pluggable job dispatchers for the modular monolith.

The HTTP layer only knows about this small port. Celery remains the default
during migration; the database adapter makes queued work durable without
requiring Redis.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import JobQueue, JobStatus
from app.services.celery_app import celery_app


TASK_NAMES = {
    "auto_label": "worker.tasks.auto_label_image",
    "export": "worker.tasks.export_dataset",
}


@runtime_checkable
class JobDispatcher(Protocol):
    def enqueue(self, *, job_id: UUID, project_id: UUID, kind: str, payload: dict) -> None:
        """Make a domain job executable."""
        ...


class CeleryJobDispatcher:
    """Compatibility adapter over the existing Celery task names."""

    def enqueue(self, *, job_id: UUID, project_id: UUID, kind: str, payload: dict) -> None:
        task_name = TASK_NAMES.get(kind)
        if not task_name:
            raise ValueError(f"unsupported job kind: {kind}")
        celery_app.send_task(task_name, args=[str(job_id)], task_id=str(job_id))


class DatabaseJobDispatcher:
    """Insert an executable queue row into the caller's transaction."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def enqueue(self, *, job_id: UUID, project_id: UUID, kind: str, payload: dict) -> None:
        if kind not in TASK_NAMES:
            raise ValueError(f"unsupported job kind: {kind}")
        self.db.add(
            JobQueue(
                id=job_id,
                project_id=project_id,
                kind=kind,
                payload_jsonb={"version": 1, **payload},
                status=JobStatus.queued,
            )
        )


def get_job_dispatcher(db: Session | None = None) -> JobDispatcher:
    """Resolve the configured adapter; database mode requires a transaction."""
    settings = get_settings()
    if settings.job_backend == "database":
        if db is None:
            raise RuntimeError("DatabaseJobDispatcher requires a database session")
        return DatabaseJobDispatcher(db)
    return CeleryJobDispatcher()
