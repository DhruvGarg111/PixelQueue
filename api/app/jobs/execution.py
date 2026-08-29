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


def begin_job(job) -> bool:
    """queued -> running. Returns False (idempotent) when already completed."""
    if job.status == JobStatus.completed:
        return False
    job.status = JobStatus.running
    if hasattr(job, "started_at") and job.started_at is None:
        job.started_at = _now()
    job.attempt_count = (job.attempt_count or 0) + 1
    return True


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
    """Return True while retry budget remains; otherwise mark the job failed."""
    if (job.attempt_count or 0) < max_attempts:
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
