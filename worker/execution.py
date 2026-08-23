"""Centralized Celery job state transitions.

Tasks use begin/complete/fail instead of mutating job status inline so
every job records consistent started/finished timestamps, attempt
counts, and safe error categories. These helpers never commit; the
caller owns the transaction boundary.
"""

from datetime import datetime, timezone

from app.models import JobStatus


class TransientJobError(Exception):
    """A retryable infrastructure hiccup (broker, redis, minio, db)."""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def begin_job(job) -> bool:
    """queued -> running. Returns False (idempotent) when already completed."""
    if job.status == JobStatus.completed:
        return False
    job.status = JobStatus.running
    if job.started_at is None:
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


def safe_error_text(exc: Exception, *, prefix: str | None = None, limit: int = 500) -> str:
    """A short, non-secret error category: exception class name, then message."""
    message = str(exc).strip()
    text = f"{type(exc).__name__}: {message}" if message else type(exc).__name__
    if prefix:
        text = f"{prefix}: {text}"
    return text[:limit]
