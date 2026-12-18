import asyncio
import json
import logging
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse
from redis.asyncio import Redis
from sqlalchemy import func
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_project_role
from app.core.config import get_settings
from app.db.session import SessionLocal, get_db
from app.models import ProjectEvent, ProjectRole, User
from app.services.events import project_channel

router = APIRouter(prefix="/events", tags=["events"])
logger = logging.getLogger(__name__)

REPLAY_PAGE_SIZE = 100
MAX_REPLAY_THRESHOLD = 5000


def _fetch_event_page(
    project_id: UUID,
    after_id: int,
    limit: int = 100,
    session_factory=SessionLocal,
) -> list[dict] | None:
    db = session_factory()
    try:
        rows = (
            db.query(ProjectEvent)
            .filter(ProjectEvent.project_id == project_id, ProjectEvent.id > after_id)
            .order_by(ProjectEvent.id.asc())
            .limit(limit)
            .all()
        )
        if not isinstance(rows, list):
            return []
        return [
            {
                "id": getattr(row, "id", None),
                "project_id": str(getattr(row, "project_id", project_id)),
                "event": getattr(row, "event_name", "message"),
                "payload": getattr(row, "payload_jsonb", {}) or {},
                "ts": row.created_at.isoformat() if getattr(row, "created_at", None) else None,
            }
            for row in rows
        ]
    except Exception:
        logger.exception("Failed to fetch event page from database")
        raise
    finally:
        db.close()


def _get_max_event_id(project_id: UUID, session_factory=SessionLocal) -> int | None:
    db = session_factory()
    try:
        val = (
            db.query(func.max(ProjectEvent.id))
            .filter(ProjectEvent.project_id == project_id)
            .scalar()
        )
        if isinstance(val, (int, float)):
            return int(val)
        return 0
    except Exception:
        logger.exception("Failed to get max event id from database")
        raise
    finally:
        db.close()


def _get_min_event_id(project_id: UUID, session_factory=SessionLocal) -> int | None:
    """Return the oldest retained event for detecting retention gaps."""
    db = session_factory()
    try:
        val = (
            db.query(func.min(ProjectEvent.id))
            .filter(ProjectEvent.project_id == project_id)
            .scalar()
        )
        return int(val) if isinstance(val, (int, float)) else None
    except Exception:
        logger.exception("Failed to get minimum event id from database")
        raise
    finally:
        db.close()


@router.get("/stream")
async def stream_events(
    request: Request,
    project_id: UUID = Query(...),
    since_id: int | None = Query(default=None),
    last_event_id: int | None = Header(default=None, alias="Last-Event-ID"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)
    settings = get_settings()

    # Derive a session factory from the injected db session so that
    # background threads (asyncio.to_thread) create sessions against the
    # same engine — critical for test isolation where dependency_overrides
    # swaps the engine.  Falls back to the module-level SessionLocal when
    # the bind cannot be determined (always safe for production).
    _sf = SessionLocal
    try:
        _engine = db.get_bind()
        if isinstance(_engine, Engine):
            from sqlalchemy.orm import sessionmaker as _sm
            _sf = _sm(bind=_engine, autoflush=False, autocommit=False, expire_on_commit=False, class_=Session)
    except Exception:
        pass
    if not isinstance(db, Session):
        # Dependency overrides in unit tests may provide a lightweight fake
        # session. Reuse it rather than constructing a real production engine.
        def _fake_session_factory():
            return db

        _sf = _fake_session_factory
    session_factory = _sf
    # The dependency session is only needed for authorization and engine
    # discovery. Close it before returning the infinite response so an SSE
    # client does not pin one database connection for its entire lifetime.
    db.close()

    async def event_generator():
        channel = project_channel(project_id)
        redis = None
        pubsub = None

        # PQ-06: Subscribe to Redis FIRST so live messages are buffered during database catchup
        if settings.event_backend == "redis":
            try:
                redis = Redis.from_url(
                    settings.redis_url,
                    decode_responses=True,
                    socket_connect_timeout=1,
                    socket_timeout=1,
                )
                pubsub = redis.pubsub()
                await pubsub.subscribe(channel)
            except Exception:
                logger.exception(
                    "Redis pubsub connection failed; falling back to database polling"
                )
                if pubsub is not None:
                    try:
                        await pubsub.close()
                    except Exception:
                        pass
                if redis is not None:
                    try:
                        await redis.close()
                    except Exception:
                        pass
                redis = None
                pubsub = None

        effective_since = last_event_id if last_event_id is not None else since_id
        try:
            high_water = await asyncio.to_thread(_get_max_event_id, project_id, session_factory)
        except Exception:
            logger.exception("Failed to get initial high water mark; aborting stream")
            yield 'event: error\ndata: {"error": "database_unavailable"}\n\n'
            return
        if high_water is None:
            high_water = 0

        if effective_since is None:
            # PQ-04: Fresh connection starts at current high-water mark; no old activity replayed
            cursor = high_water
            yield f"event: stream_connected\ndata: {json.dumps({'project_id': str(project_id), 'high_water_id': high_water})}\n\n"
        else:
            cursor = int(effective_since)
            # PQ-05: Check if gap exceeds threshold
            if cursor > high_water or high_water - cursor > MAX_REPLAY_THRESHOLD:
                yield f"event: resync_required\ndata: {json.dumps({'project_id': str(project_id), 'high_water_id': high_water})}\n\n"
                return
            try:
                earliest = await asyncio.to_thread(_get_min_event_id, project_id, session_factory)
            except Exception:
                logger.exception("Failed to check event retention gap")
                yield 'event: error\ndata: {"error": "database_error_during_replay"}\n\n'
                return
            if earliest is not None and cursor < earliest - 1:
                yield f"event: resync_required\ndata: {json.dumps({'project_id': str(project_id), 'high_water_id': high_water})}\n\n"
                return
            else:
                # PQ-05: Page through all missed events in ascending order without a 500-row cap
                while cursor < high_water:
                    if await request.is_disconnected():
                        break
                    try:
                        events_page = await asyncio.to_thread(
                            _fetch_event_page, project_id, cursor, REPLAY_PAGE_SIZE, session_factory
                        )
                    except Exception:
                        logger.exception("Database error during event replay")
                        yield 'event: error\ndata: {"error": "database_error_during_replay"}\n\n'
                        return
                    if not events_page:
                        # A non-empty high-water gap with no retained rows is
                        # a retention/restore hole; never silently advance a
                        # client past events it can no longer replay.
                        yield f"event: resync_required\ndata: {json.dumps({'project_id': str(project_id), 'high_water_id': high_water})}\n\n"
                        return
                    for body in events_page:
                        cursor = body["id"]
                        yield f"id: {cursor}\nevent: {body['event']}\ndata: {json.dumps(body)}\n\n"

        poll_counter = 0
        try:
            while True:
                poll_counter += 1
                if await request.is_disconnected():
                    break

                message = None
                if pubsub is not None:
                    try:
                        message = await pubsub.get_message(
                            ignore_subscribe_messages=True, timeout=1.0
                        )
                    except Exception:
                        logger.exception("Pubsub read failed; falling back to database polling")
                        try:
                            await pubsub.close()
                        except Exception:
                            pass
                        try:
                            if redis is not None:
                                await redis.close()
                        except Exception:
                            pass
                        pubsub = None
                        redis = None

                # PQ-02/PQ-03: Redis is used ONLY as a wake-up signal.
                # We never extract cursor positions or event payloads from
                # pub/sub messages because the sequence IDs are assigned
                # pre-commit and can arrive out of commit order. Instead,
                # any Redis message triggers an immediate DB poll which
                # returns rows in committed, ascending ID order.
                if pubsub is not None and message is not None:
                    # Wake-up received — fall through to DB poll below
                    pass

                # PQ-02/PQ-03/PQ-25: Unified DB poll — used after Redis
                # wake-up, on periodic interval, or in pure DB-polling mode.
                # Redis messages only trigger this poll; cursor is advanced
                # exclusively from committed DB rows in ascending ID order.
                should_poll = (
                    pubsub is None
                    or (message is not None)  # Redis wake-up
                    or (poll_counter % 5 == 0)  # Periodic safety net
                )
                if should_poll:
                    try:
                        db_events = await asyncio.to_thread(
                            _fetch_event_page, project_id, cursor, REPLAY_PAGE_SIZE, session_factory
                        )
                    except Exception:
                        logger.exception("Database poll failed in SSE stream")
                        yield 'event: error\ndata: {"error": "database_poll_failed"}\n\n'
                        await asyncio.sleep(2)
                        continue

                    if db_events:
                        while db_events:
                            for body in db_events:
                                if body["id"] > cursor:
                                    cursor = body["id"]
                                    yield f"id: {cursor}\nevent: {body['event']}\ndata: {json.dumps(body)}\n\n"
                            if len(db_events) < REPLAY_PAGE_SIZE:
                                break
                            if await request.is_disconnected():
                                break
                            db_events = await asyncio.to_thread(
                                _fetch_event_page, project_id, cursor, REPLAY_PAGE_SIZE, session_factory
                            )
                        continue

                yield "event: ping\ndata: {}\n\n"
                await asyncio.sleep(1)
        finally:
            if pubsub is not None:
                try:
                    await pubsub.unsubscribe(channel)
                except Exception:
                    pass
                try:
                    await pubsub.close()
                except Exception:
                    pass
            if redis is not None:
                try:
                    await redis.close()
                except Exception:
                    pass

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
