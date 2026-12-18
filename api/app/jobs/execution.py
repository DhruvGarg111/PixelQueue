"""Centralized job state transitions.

Tasks use begin/complete/fail instead of mutating job status inline so
every job records consistent finished timestamps, attempt counts, and
safe error categories; started timestamps are recorded when the model
provides that field. These helpers never commit; the
caller owns the transaction boundary.

Moved from ``worker/execution.py`` (which re-exports this module for
compatibility) so both web dispatch and future runners share one
implementation.
"""

from datetime import datetime, timezone

from sqlalchemy.exc import OperationalError
from urllib3.exceptions import HTTPError

from app.models import JobStatus
from app.storage.port import StorageTransientError


class TransientJobError(Exception):
    """A retryable infrastructure hiccup (broker, redis, minio, db)."""


MAX_JOB_ATTEMPTS = 4


def _now() -> datetime:
    return datetime.now(timezone.utc)


def begin_job(job, db=None, *, allow_resume: bool = False, max_attempts: int = MAX_JOB_ATTEMPTS) -> bool:
    """Atomically transition a queued job to running, or resume a running job on redelivery.

    When a SQLAlchemy session is supplied, the domain row is reloaded with a
    row lock before checking its state. This closes the duplicate-delivery
    race while preserving the small, object-only helper used by unit tests.
    If allow_resume is True, a job already marked 'running' (e.g. from Celery
    worker crash redelivery) can be resumed unless max_attempts is exceeded.
    """
    if db is not None:
        model = type(job)
        locked = (
            db.query(model)
            .filter(model.id == job.id)
            .populate_existing()
            .with_for_update()
            .one_or_none()
        )
        if locked is None:
            return False
        job = locked

    if job.status == JobStatus.running and allow_resume:
        current_attempts = job.attempt_count or 0
        if current_attempts >= max_attempts:
            fail_job(job, RuntimeError(f"exceeded maximum attempts ({max_attempts}) on worker redelivery"))
            return False
        job.attempt_count = current_attempts + 1
        return True

    if job.status != JobStatus.queued:
        return False
    job.status = JobStatus.running
    if hasattr(job, "started_at") and job.started_at is None:
        job.started_at = _now()
    job.attempt_count = (job.attempt_count or 0) + 1
    return True


def lock_attempt(db, model, job_id, attempt):
    """Fence work and failure handling against a replacement delivery.

    Hold the domain row lock until commit/rollback, including artifact writes.
    A replacement claiming the row between transactions invalidates this token.
    """
    return (db.query(model).filter_by(id=job_id, status=JobStatus.running, attempt_count=attempt)
            .populate_existing().with_for_update().one_or_none())


def complete_job(job) -> None:
    job.status = JobStatus.completed
    job.finished_at = _now()


def fail_job(job, exc: Exception) -> None:
    job.status = JobStatus.failed
    job.finished_at = _now()
    job.error_text = safe_error_text(exc)


def is_transient_dependency_error(exc: Exception) -> bool:
    """Return whether a dependency failure is safe to retry.

    Object-store transport failures surface as urllib3 errors, storage
    adapter failures as StorageTransientError, and database connection
    failures as OperationalError.
    """
    return isinstance(exc, (StorageTransientError, OperationalError, HTTPError))


def retry_or_fail(job, exc: Exception, *, max_attempts: int = MAX_JOB_ATTEMPTS) -> bool:
    """Requeue while retry budget remains; otherwise mark the job failed."""
    if (job.attempt_count or 0) < max_attempts:
        # The next delivery must be able to pass begin_job's state check.
        job.status = JobStatus.queued
        job.error_text = None
        job.finished_at = None
        return True
    fail_job(job, exc)
    return False


def safe_error_text(exc: Exception, *, prefix: str | None = None, limit: int = 500) -> str:
    """A short, non-secret error category: exception class name, then message."""
    message = str(exc).strip()
    text = f"{type(exc).__name__}: {message}" if message else type(exc).__name__
    if prefix:
        text = f"{prefix}: {text}"
    return text[:limit]
