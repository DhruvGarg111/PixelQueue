import json
import logging
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from redis import Redis, RedisError
from sqlalchemy import event as sa_event
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import ProjectEvent

logger = logging.getLogger(__name__)

_redis_client: Redis | None = None


def get_redis_client() -> Redis:
    global _redis_client
    if _redis_client is None:
        settings = get_settings()
        _redis_client = Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_connect_timeout=1,
            socket_timeout=1,
        )
    return _redis_client


class _LazyRedisProxy:
    def __getattr__(self, name):
        return getattr(get_redis_client(), name)


redis_client = _LazyRedisProxy()


def project_channel(project_id: UUID | str) -> str:
    """One Redis pub/sub channel per project."""
    return f"pixelqueue:project:{project_id}"


def fanout_project_event(
    project_id: UUID | str,
    event: str,
    payload: dict | None = None,
    *,
    event_id: int | str | None = None,
    created_at: datetime | None = None,
) -> None:
    """Fan out an event to Redis pub/sub if Redis backend is configured.

    Never touches Redis in database-only mode. Never throws on Redis error.
    """
    settings = get_settings()
    if settings.event_backend != "redis":
        return

    body = {
        "project_id": str(project_id),
        "event": event,
        "payload": payload or {},
        "ts": (created_at or datetime.now(timezone.utc)).isoformat(),
    }
    if event_id is not None:
        body["id"] = event_id

    try:
        client = get_redis_client()
        client.publish(project_channel(project_id), json.dumps(body))
    except RedisError:
        logger.exception(
            "Failed to fan out project event to Redis",
            extra={"project_id": str(project_id), "event": event},
        )
    except Exception:
        logger.exception(
            "Unexpected error during Redis fanout",
            extra={"project_id": str(project_id), "event": event},
        )


def record_project_event(
    db: Session,
    project_id: UUID,
    event: str,
    payload: dict | None = None,
) -> ProjectEvent:
    """Record an event in the transactional outbox table.

    Adds and flushes the row within the caller's transaction without committing.
    Registers the event on the session so it is fanned out to Redis automatically
    upon successful commit. A rollback discards the outbox row and queued fanout.
    """
    row = ProjectEvent(
        project_id=project_id,
        event_name=event,
        payload_jsonb=payload or {},
    )
    # PQ-03: Acquire an exclusive transaction-level lock for this project
    # before allocating the sequence ID. This guarantees that concurrent
    # transactions for the same project commit their sequence IDs in strict
    # ascending order, eliminating out-of-order sequence commits.
    bind_getter = getattr(db, "get_bind", None)
    bind = bind_getter() if callable(bind_getter) else None
    if bind and getattr(bind, "dialect", None) and bind.dialect.name == "postgresql":
        from sqlalchemy import text

        lock_key = project_id.int & 0x7FFFFFFFFFFFFFFF
        # A failed lock is a failed transaction. Propagating the database
        # error lets the caller roll back instead of allocating an event id
        # without the ordering guarantee this outbox relies on.
        db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key})
    elif bind and hasattr(db, "query"):
        from app.models import Project

        db.query(Project.id).filter(Project.id == project_id).with_for_update().first()

    db.add(row)
    db.flush()

    info = getattr(db, "info", None)
    if info is None:
        try:
            db.info = {}
            info = db.info
        except Exception:
            info = None
    if info is not None and isinstance(info, dict):
        pending: list[dict[str, Any]] = info.setdefault("pending_events", [])
        pending.append(
            {
                "project_id": project_id,
                "event": event,
                "payload": payload or {},
                "event_id": row.id,
                "created_at": row.created_at,
            }
        )
    return row


@sa_event.listens_for(Session, "after_commit")
def _dispatch_pending_events(session: Session) -> None:
    info = getattr(session, "info", None)
    if not isinstance(info, dict):
        return
    pending = info.pop("pending_events", None)
    if not pending:
        return
    for item in pending:
        try:
            fanout_project_event(
                item["project_id"],
                item["event"],
                item["payload"],
                event_id=item.get("event_id"),
                created_at=item.get("created_at"),
            )
        except Exception:
            logger.exception("Failed to dispatch committed project event")


@sa_event.listens_for(Session, "after_rollback")
def _clear_pending_events(session: Session) -> None:
    info = getattr(session, "info", None)
    if isinstance(info, dict):
        info.pop("pending_events", None)


def publish_project_event(
    project_id: UUID,
    event: str,
    payload: dict | None = None,
    *,
    db: Session | None = None,
) -> None:
    """Convenience helper.

    If db is supplied, records in outbox within the caller's transaction
    (caller owns commit). If db is None, directly fans out to Redis.
    """
    if db is not None:
        record_project_event(db, project_id, event, payload)
    else:
        fanout_project_event(project_id, event, payload)


def purge_project_events(
    db: Session,
    *,
    retention_days: int | None = None,
    batch_size: int = 500,
    commit: bool = False,
) -> int:
    """Delete outbox rows older than the configured retention window in batches (PQ-27)."""
    from datetime import timedelta

    cutoff = datetime.now(timezone.utc) - timedelta(
        days=retention_days or get_settings().event_retention_days
    )
    total_deleted = 0
    while True:
        ids_to_delete = [
            row[0]
            for row in db.query(ProjectEvent.id)
            .filter(ProjectEvent.created_at < cutoff)
            .limit(batch_size)
            .all()
        ]
        if not ids_to_delete:
            break
        deleted = (
            db.query(ProjectEvent)
            .filter(ProjectEvent.id.in_(ids_to_delete))
            .delete(synchronize_session=False)
        )
        if not deleted:
            break
        total_deleted += deleted
        if commit:
            db.commit()
    if commit and total_deleted > 0:
        db.commit()
    return total_deleted


def run_event_retention_cleanup() -> int:
    """Topology-independent entry point for event retention (PQ-23).

    Can be wired into Celery beat, a cron job, or a management command.
    Returns the number of purged rows.
    """
    from app.db.session import SessionLocal
    db = SessionLocal()
    try:
        return purge_project_events(db, commit=True)
    finally:
        db.close()
