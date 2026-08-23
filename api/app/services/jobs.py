"""Database job creation and Celery dispatch, in one place.

The database job UUID doubles as the Celery task ID, so redelivered and
retried messages always map back to the same job row (workers are
idempotent per job). When the broker rejects the task, the job is marked
failed with a safe `dispatch_failed` category instead of being left
queued forever, and the caller returns HTTP 503.
"""

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models import JobStatus
from app.services.audit import write_audit_log
from app.services.celery_app import celery_app
from app.services.events import publish_project_event


class DispatchFailedError(Exception):
    """The broker could not accept the task."""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def create_and_dispatch_job(
    db: Session,
    *,
    project_id,
    job,
    task_name: str,
    entity_type: str,
    audit_action: str,
    audit_payload: dict,
    event_name: str,
    event_payload: dict,
    actor_id,
):
    """Insert the job, commit, and dispatch it with the job UUID as task id.

    Returns the job. Raises DispatchFailedError (job marked failed with
    `dispatch_failed` category) when the broker rejects the task.
    """
    db.add(job)
    db.flush()
    write_audit_log(
        db,
        actor_id=actor_id,
        project_id=project_id,
        entity_type=entity_type,
        entity_id=job.id,
        action=audit_action,
        payload=audit_payload,
    )
    db.commit()
    db.refresh(job)

    try:
        celery_app.send_task(task_name, args=[str(job.id)], task_id=str(job.id))
    except Exception as exc:  # noqa: BLE001
        db.refresh(job)
        job.status = JobStatus.failed
        job.error_text = f"dispatch_failed: {type(exc).__name__}"
        job.finished_at = _now()
        db.commit()
        publish_project_event(
            project_id,
            f"{event_name.replace('_queued', '')}_failed",
            {"job_id": str(job.id), "error": job.error_text},
        )
        raise DispatchFailedError(f"job {job.id} could not be dispatched") from exc

    publish_project_event(project_id, event_name, event_payload)
    return job
