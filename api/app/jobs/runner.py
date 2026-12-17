"""PostgreSQL-backed job runner.

The runner provides at-least-once delivery. A short transaction acquires a
lease with ``FOR UPDATE SKIP LOCKED``; the handler then runs outside that
transaction and a second transaction records completion or retry state.
"""

from __future__ import annotations

import argparse
import logging
import random
import socket
import threading
import time
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.jobs.execution import MAX_JOB_ATTEMPTS, TransientJobError, fail_job, safe_error_text
from app.models import JobQueue, JobStatus
from app.services.events import purge_project_events

logger = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _record_domain_failure_event(db: Session, domain_job) -> None:
    if not domain_job:
        return
    try:
        from app.services.events import record_project_event

        table_name = getattr(domain_job, "__tablename__", "")
        if table_name == "auto_label_jobs":
            record_project_event(
                db,
                domain_job.project_id,
                "auto_label_failed",
                {
                    "job_id": str(domain_job.id),
                    "image_id": str(domain_job.image_id),
                    "error": getattr(domain_job, "error_text", None) or "auto-label failed",
                },
            )
        elif table_name == "export_jobs":
            record_project_event(
                db,
                domain_job.project_id,
                "export_failed",
                {
                    "job_id": str(domain_job.id),
                    "export_id": str(domain_job.id),
                    "error": getattr(domain_job, "error_text", None) or "export failed",
                },
            )
    except Exception as exc:
        logger.warning("Failed to record domain failure event: %s", exc)


def lease_next_job(db: Session, *, owner: str, lease_seconds: int | None = None) -> JobQueue | None:
    """Claim one available or expired queue row and commit the lease.

    PQ-11: Atomically fails exhausted expired rows and ensures rows at or above
    MAX_JOB_ATTEMPTS are never leased again.
    """
    settings = get_settings()
    now = _now()
    duration = int(lease_seconds or settings.job_lease_seconds)

    # 1. Mark running rows whose lease expired and attempts are exhausted as
    # failed. Keep their IDs so the domain job cannot remain stuck in running.
    exhausted_query = db.query(JobQueue).filter(
        JobQueue.status == JobStatus.running,
        JobQueue.lease_expires_at < now,
        JobQueue.attempt_count >= MAX_JOB_ATTEMPTS,
    )
    exhausted_rows = exhausted_query.all() if hasattr(exhausted_query, "all") else []
    db.query(JobQueue).filter(
        JobQueue.status == JobStatus.running,
        JobQueue.lease_expires_at < now,
        JobQueue.attempt_count >= MAX_JOB_ATTEMPTS,
    ).update(
        {
            JobQueue.status: JobStatus.failed,
            JobQueue.finished_at: now,
            JobQueue.error_text: "attempt_limit_exceeded: lease expired on final attempt",
            JobQueue.lease_owner: None,
            JobQueue.lease_expires_at: None,
        },
        synchronize_session=False,
    )
    for exhausted in exhausted_rows:
        domain_job = _get_domain_job(db, exhausted)
        if domain_job and domain_job.status not in (JobStatus.completed, JobStatus.failed):
            fail_job(domain_job, RuntimeError("attempt_limit_exceeded: lease expired on final attempt"))
            _record_domain_failure_event(db, domain_job)

    # 2. Select only unexhausted candidates
    row = (
        db.query(JobQueue)
        .filter(
            JobQueue.attempt_count < MAX_JOB_ATTEMPTS,
            or_(
                and_(JobQueue.status == JobStatus.queued, JobQueue.available_at <= now),
                and_(JobQueue.status == JobStatus.running, JobQueue.lease_expires_at < now),
            ),
        )
        .order_by(JobQueue.available_at.asc(), JobQueue.created_at.asc())
        .with_for_update(skip_locked=True)
        .first()
    )
    if row is None:
        db.commit()
        return None

    # A process can die after the domain task commits ``running`` but before
    # it finishes. Reclaiming only the queue lease would make the next handler
    # see a permanently-running domain row, return immediately, and allow the
    # runner to mark the queue row complete without doing the work. Reconcile
    # the domain state while holding the queue row lock before issuing a new
    # lease. Completed/failed domain work is finalized without re-execution;
    # unfinished work is made queueable for the next attempt.
    if row.status == JobStatus.running and row.lease_expires_at < now:
        domain_job = _get_domain_job(db, row)
        if domain_job is not None:
            if domain_job.status == JobStatus.completed:
                row.status = JobStatus.completed
                row.finished_at = now
                row.lease_owner = None
                row.lease_expires_at = None
                row.heartbeat_at = None
                db.commit()
                return None
            if domain_job.status == JobStatus.failed:
                row.status = JobStatus.failed
                row.finished_at = now
                row.error_text = domain_job.error_text or "domain task failed"
                row.lease_owner = None
                row.lease_expires_at = None
                row.heartbeat_at = None
                db.commit()
                return None
            if domain_job.status == JobStatus.running:
                domain_job.status = JobStatus.queued
                domain_job.error_text = None
                domain_job.finished_at = None

    row.status = JobStatus.running
    row.lease_owner = owner
    row.lease_expires_at = now + timedelta(seconds=duration)
    row.heartbeat_at = now
    row.started_at = row.started_at or now
    row.attempt_count = (row.attempt_count or 0) + 1
    db.commit()
    db.refresh(row)
    return row


def heartbeat_job(
    db: Session,
    *,
    job_id: UUID,
    owner: str,
    attempt_count: int | None = None,
    lease_seconds: int | None = None,
) -> bool:
    """Extend a live lease only when this runner still owns it (PQ-09)."""
    duration = int(lease_seconds or get_settings().job_lease_seconds)
    now = _now()
    new_expiry = now + timedelta(seconds=duration)

    query = db.query(JobQueue).filter(
        JobQueue.id == job_id,
        JobQueue.status == JobStatus.running,
        JobQueue.lease_owner == owner,
        JobQueue.lease_expires_at >= now,
    )
    if attempt_count is not None:
        query = query.filter(JobQueue.attempt_count == attempt_count)

    updated = query.update(
        {
            JobQueue.heartbeat_at: now,
            JobQueue.lease_expires_at: new_expiry,
        },
        synchronize_session=False,
    )
    if updated == 1:
        db.commit()
        return True
    db.rollback()
    return False


def complete_queue_job(
    db: Session,
    *,
    job_id: UUID,
    owner: str,
    attempt_count: int | None = None,
) -> bool:
    """Mark queue row completed with SQL fencing verification (PQ-09)."""
    now = _now()
    query = db.query(JobQueue).filter(
        JobQueue.id == job_id,
        JobQueue.status == JobStatus.running,
        JobQueue.lease_owner == owner,
        JobQueue.lease_expires_at >= now,
    )
    if attempt_count is not None:
        query = query.filter(JobQueue.attempt_count == attempt_count)

    updated = query.update(
        {
            JobQueue.status: JobStatus.completed,
            JobQueue.finished_at: now,
            JobQueue.lease_owner: None,
            JobQueue.lease_expires_at: None,
        },
        synchronize_session=False,
    )
    if updated == 1:
        db.commit()
        return True
    db.rollback()
    return False


def mark_queue_job_failed(
    db: Session,
    *,
    job_id: UUID,
    owner: str,
    error: Exception,
    attempt_count: int | None = None,
) -> bool:
    """Permanently fail a queue job with SQL fencing verification (PQ-09, PQ-10)."""
    now = _now()
    query = db.query(JobQueue).filter(
        JobQueue.id == job_id,
        JobQueue.status == JobStatus.running,
        JobQueue.lease_owner == owner,
        JobQueue.lease_expires_at >= now,
    )
    if attempt_count is not None:
        query = query.filter(JobQueue.attempt_count == attempt_count)

    domain_job = _get_domain_job(db, query.first()) if hasattr(query, "first") else None
    updated = query.update(
        {
            JobQueue.status: JobStatus.failed,
            JobQueue.finished_at: now,
            JobQueue.error_text: safe_error_text(error, limit=500),
            JobQueue.lease_owner: None,
            JobQueue.lease_expires_at: None,
            JobQueue.heartbeat_at: None,
        },
        synchronize_session=False,
    )
    if updated == 1:
        if domain_job and domain_job.status not in (JobStatus.completed, JobStatus.failed):
            fail_job(domain_job, error)
            _record_domain_failure_event(db, domain_job)
        db.commit()
        return True
    db.rollback()
    return False


def reschedule_queue_job(
    db: Session,
    *,
    job_id: UUID,
    owner: str,
    error: Exception,
    max_attempts: int = MAX_JOB_ATTEMPTS,
    backoff_seconds: int = 0,
    attempt_count: int | None = None,
) -> bool:
    """Retry a leased row or mark it failed when its budget is exhausted (PQ-09, PQ-10)."""
    now = _now()
    query = db.query(JobQueue).filter(
        JobQueue.id == job_id,
        JobQueue.status == JobStatus.running,
        JobQueue.lease_owner == owner,
        JobQueue.lease_expires_at >= now,
    )
    if attempt_count is not None:
        query = query.filter(JobQueue.attempt_count == attempt_count)

    row = query.first()
    if row is None:
        db.rollback()
        return False

    current_attempts = row.attempt_count or 0
    error_msg = safe_error_text(error, limit=500)
    domain_job = _get_domain_job(db, row)

    if current_attempts < max_attempts:
        new_status = JobStatus.queued
        available_at = now + timedelta(seconds=max(0, backoff_seconds))
        finished_at = None
        if domain_job and domain_job.status == JobStatus.running:
            domain_job.status = JobStatus.queued
            domain_job.error_text = None
            domain_job.finished_at = None
    else:
        new_status = JobStatus.failed
        available_at = row.available_at
        finished_at = now
        if domain_job and domain_job.status not in (JobStatus.completed, JobStatus.failed):
            fail_job(domain_job, error)
            _record_domain_failure_event(db, domain_job)

    updated = query.update(
        {
            JobQueue.error_text: error_msg,
            JobQueue.status: new_status,
            JobQueue.available_at: available_at,
            JobQueue.finished_at: finished_at,
            JobQueue.lease_owner: None,
            JobQueue.lease_expires_at: None,
            JobQueue.heartbeat_at: None,
        },
        synchronize_session=False,
    )
    if updated == 1:
        db.commit()
        return True
    db.rollback()
    return False


def _get_domain_job(db: Session, row: JobQueue):
    if row is None:
        return None
    if row.kind == "auto_label":
        from app.models import AutoLabelJob

        return db.get(AutoLabelJob, row.id)
    elif row.kind == "export":
        from app.models import ExportJob

        return db.get(ExportJob, row.id)
    return None


def _run_handler(row: JobQueue) -> None:
    """Invoke the existing idempotent task implementation directly."""
    job_id = str(row.id)
    if row.kind == "auto_label":
        from worker.tasks.auto_label import auto_label_image

        auto_label_image.run(job_id)
    elif row.kind == "export":
        from worker.tasks.export import export_dataset

        export_dataset.run(job_id)
    else:
        raise ValueError(f"unsupported queued job kind: {row.kind}")


def run_once(*, owner: str | None = None) -> bool:
    """Lease and execute at most one job; return whether work was found."""
    runner_owner = owner or f"{socket.gethostname()}:{uuid4()}"
    db = SessionLocal()
    try:
        row = lease_next_job(db, owner=runner_owner)
        if row is None:
            return False
        stop_heartbeat = threading.Event()
        current_attempt = row.attempt_count

        def heartbeat_loop() -> None:
            # PQ-22: Heartbeat interval must be comfortably below lease
            # duration. Config already enforces ge=30, but guard here too.
            lease_secs = max(30, get_settings().job_lease_seconds)
            interval = max(2, lease_secs // 4)
            while not stop_heartbeat.wait(interval):
                heartbeat_db = SessionLocal()
                try:
                    if not heartbeat_job(
                        db=heartbeat_db,
                        job_id=row.id,
                        owner=runner_owner,
                        attempt_count=current_attempt,
                    ):
                        return
                except Exception as exc:
                    logger.warning("Heartbeat attempt failed due to database error: %s", safe_error_text(exc))
                finally:
                    heartbeat_db.close()

        heartbeat_thread = threading.Thread(
            target=heartbeat_loop, name="pixelqueue-job-heartbeat", daemon=True
        )
        heartbeat_thread.start()
        try:
            _run_handler(row)
            # PQ-07/PQ-10: The domain task now completes the queue row
            # atomically within its own commit (when job_backend=database).
            # Refresh to see the current state and only act if the domain
            # task didn't already finalize the queue row.
            db.expire_all()
            refreshed = db.get(JobQueue, row.id)
            if refreshed and refreshed.status in (JobStatus.completed, JobStatus.failed):
                # Domain task already finalized — nothing more to do.
                pass
            else:
                # Celery backend or domain task didn't finalize queue row
                domain_job = _get_domain_job(db, row)
                if domain_job is not None and domain_job.status == JobStatus.failed:
                    mark_queue_job_failed(
                        db,
                        job_id=row.id,
                        owner=runner_owner,
                        error=RuntimeError(domain_job.error_text or "domain task failed"),
                        attempt_count=current_attempt,
                    )
                else:
                    complete_queue_job(
                        db,
                        job_id=row.id,
                        owner=runner_owner,
                        attempt_count=current_attempt,
                    )
        except TransientJobError as exc:
            db.rollback()
            reschedule_queue_job(
                db,
                job_id=row.id,
                owner=runner_owner,
                error=exc,
                max_attempts=MAX_JOB_ATTEMPTS,
                backoff_seconds=2 ** min(current_attempt or 1, 6),
                attempt_count=current_attempt,
            )
        except Exception as exc:  # noqa: BLE001 - permanent failure
            db.rollback()
            mark_queue_job_failed(
                db,
                job_id=row.id,
                owner=runner_owner,
                error=exc,
                attempt_count=current_attempt,
            )
        finally:
            stop_heartbeat.set()
            heartbeat_thread.join(timeout=1)
        return True
    finally:
        db.close()


def run_forever(*, owner: str | None = None, once: bool = False) -> None:
    """Poll and execute jobs with exponential backoff on database outages (PQ-12)."""
    settings = get_settings()
    runner_owner = owner or f"{socket.gethostname()}:{uuid4()}"
    consecutive_errors = 0
    max_backoff = 30.0
    last_maintenance_ts = 0.0
    maintenance_interval = 3600.0

    while True:
        # PQ-27: Scheduled periodic event retention cleanup in compact mode
        now_ts = time.time()
        if now_ts - last_maintenance_ts >= maintenance_interval:
            last_maintenance_ts = now_ts
            try:
                with SessionLocal() as maint_db:
                    purged = purge_project_events(maint_db, commit=True)
                    if purged > 0:
                        logger.info("Purged %d expired project events during periodic maintenance.", purged)
            except Exception as maint_exc:
                logger.warning("Periodic event purge failed: %s", safe_error_text(maint_exc))

            try:
                with SessionLocal() as cleanup_db:
                    from app.models import UploadIntent
                    expired = (
                        cleanup_db.query(UploadIntent)
                        .filter(UploadIntent.expires_at < _now())
                        # An in-flight commit owns its blob until it finishes.
                        .with_for_update(skip_locked=True)
                        .limit(100)
                        .all()
                    )
                    if expired:
                        from app.storage import get_storage_backend
                        backend = get_storage_backend()
                        deleted_count = 0
                        for intent in expired:
                            try:
                                backend.delete(intent.object_key)
                            except Exception:
                                # Keep the intent when storage is down so a
                                # later maintenance pass can retry deletion.
                                continue
                            cleanup_db.delete(intent)
                            deleted_count += 1
                        cleanup_db.commit()
                        logger.info("Cleaned up %d expired upload intents.", deleted_count)
            except Exception as cleanup_exc:
                logger.warning("Upload intent cleanup failed: %s", safe_error_text(cleanup_exc))

            try:
                with SessionLocal() as auth_db:
                    from app.services.auth_sessions import purge_expired_auth_sessions

                    purged_sessions = purge_expired_auth_sessions(auth_db)
                    if purged_sessions > 0:
                        logger.info("Purged %d expired auth sessions during periodic maintenance.", purged_sessions)
            except Exception as auth_exc:
                logger.warning("Periodic auth session purge failed: %s", safe_error_text(auth_exc))

        try:
            found = run_once(owner=runner_owner)
            consecutive_errors = 0
            if once:
                return
            if not found:
                time.sleep(max(0.1, settings.job_poll_interval_seconds))
        except Exception as exc:
            if once:
                raise
            consecutive_errors += 1
            backoff = min(max_backoff, (2 ** min(consecutive_errors, 5)) * 0.5)
            jitter = random.uniform(0, 0.5 * backoff)
            delay = backoff + jitter
            logger.warning(
                "Job runner encountered error during poll/execution (retry %d); backing off for %.2fs: %s",
                consecutive_errors,
                delay,
                safe_error_text(exc),
            )
            time.sleep(delay)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run PixelQueue PostgreSQL jobs")
    parser.add_argument("--once", action="store_true", help="process at most one available job")
    parser.add_argument("--owner", default=None, help="stable worker identity for leases")
    args = parser.parse_args()
    run_forever(owner=args.owner, once=args.once)


if __name__ == "__main__":  # pragma: no cover - command entry point
    main()
