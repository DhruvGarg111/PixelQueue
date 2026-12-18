"""Database job creation and Celery dispatch, in one place.

The database job UUID doubles as the Celery task ID, so redelivered and
retried messages always map back to the same job row (workers are
idempotent per job). When the broker rejects the task, the job is marked
failed with a safe `dispatch_failed` category instead of being left
queued forever, and the caller returns HTTP 503.
"""

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy.orm import Session

from app.models import JobStatus
from app.services.audit import write_audit_log
from app.jobs.dispatcher import TASK_NAMES, DatabaseJobDispatcher, get_job_dispatcher
from app.services.events import record_project_event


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
    # SQLAlchemy Python defaults are assigned during flush. Allocate the UUID
    # before writing the outbox payload so queued events never expose the
    # literal ``None`` job id to SSE consumers.
    if getattr(job, "id", None) is None:
        job.id = uuid4()
    event_payload = dict(event_payload)
    for identifier in ("job_id", "export_id"):
        if event_payload.get(identifier) in (None, "None"):
            event_payload[identifier] = str(job.id)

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
    # Resolve the task through the dispatcher registry instead of substring
    # matching. A future task name containing ``export`` or ``auto_label``
    # must not silently select the wrong queue kind.
    kind = next((candidate for candidate, registered in TASK_NAMES.items() if registered == task_name), None)
    if kind is None:
        raise ValueError(f"unsupported task name: {task_name}")

    dispatcher = get_job_dispatcher(db)
    database_dispatch = isinstance(dispatcher, DatabaseJobDispatcher)
    try:
        if database_dispatch:
            dispatcher.enqueue(
                job_id=job.id,
                project_id=project_id,
                kind=kind,
                payload=audit_payload,
            )
        # Database queue rows are inserted before the domain transaction
        # commits, so a job can never be visible without executable metadata.
        # Celery still dispatches after commit so workers can read the row.
        record_project_event(db, project_id, event_name, event_payload)
        db.commit()
        if not database_dispatch:
            dispatcher.enqueue(
                job_id=job.id,
                project_id=project_id,
                kind=kind,
                payload=audit_payload,
            )
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        # If the job was committed before dispatch failure, re-fetch it;
        # otherwise re-add the unpersisted job instance to record failure.
        existing_job = db.get(type(job), job.id)
        if existing_job is not None:
            job = existing_job
        else:
            db.add(job)
        job.status = JobStatus.failed
        job.error_text = f"dispatch_failed: {type(exc).__name__}"
        job.finished_at = _now()
        record_project_event(
            db,
            project_id,
            f"{event_name.replace('_queued', '')}_failed",
            {"job_id": str(job.id), "error": job.error_text},
        )
        db.commit()
        raise DispatchFailedError(f"job {job.id} could not be dispatched") from exc

    return job
