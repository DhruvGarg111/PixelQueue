import json
import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4
from fastapi.testclient import TestClient
from app.main import app
from app.api.deps import get_current_user, require_project_role
from app.db.session import get_db
from app.core.config import get_settings
from app.models import ProjectEvent


mock_user = MagicMock()
mock_user.id = uuid4()
mock_user.global_role.value = "admin"


def override_get_current_user():
    return mock_user


def override_require_project_role():
    return None


@pytest.fixture(autouse=True)
def setup_dependencies():
    app.dependency_overrides[get_current_user] = override_get_current_user
    app.dependency_overrides[require_project_role] = override_require_project_role
    yield
    app.dependency_overrides.pop(get_current_user, None)
    app.dependency_overrides.pop(require_project_role, None)
    app.dependency_overrides.pop(get_db, None)


@pytest.mark.asyncio
async def test_fresh_connection_starts_at_high_water_no_historical_replay(monkeypatch):
    """PQ-04: Fresh SSE connection without Last-Event-ID begins at current high-water mark."""
    monkeypatch.setattr(get_settings(), "event_backend", "database")
    project_id = uuid4()

    mock_db = MagicMock()
    # Mock high-water id = 150
    mock_db.query.return_value.filter.return_value.scalar.return_value = 150
    # If fetch_event_page was called with after_id > 150, returns empty
    mock_db.query.return_value.filter.return_value.order_by.return_value.limit.return_value.all.return_value = []
    app.dependency_overrides[get_db] = lambda: mock_db

    client = TestClient(app)
    with patch("fastapi.Request.is_disconnected", new_callable=AsyncMock) as mock_disconnected:
        mock_disconnected.side_effect = [False, True]
        response = client.get(f"/api/v1/events/stream?project_id={project_id}")

    assert response.status_code == 200
    content = response.text
    assert "event: stream_connected" in content
    assert '"high_water_id": 150' in content
    # Should not replay old events (1 to 149)
    assert "event: annotations_saved" not in content


@pytest.mark.asyncio
async def test_reconnect_replays_missed_events_in_ascending_order(monkeypatch):
    """PQ-05: Reconnect with since_id catches up missed events in ascending order."""
    monkeypatch.setattr(get_settings(), "event_backend", "database")
    project_id = uuid4()

    mock_db = MagicMock()
    # Mock high-water id = 4
    mock_db.query.return_value.filter.return_value.scalar.return_value = 4

    ev1 = MagicMock(spec=ProjectEvent)
    ev1.id = 2
    ev1.project_id = project_id
    ev1.event_name = "image_committed"
    ev1.payload_jsonb = {"image_id": "img1"}
    ev1.created_at = None

    ev2 = MagicMock(spec=ProjectEvent)
    ev2.id = 3
    ev2.project_id = project_id
    ev2.event_name = "annotations_saved"
    ev2.payload_jsonb = {"image_id": "img1", "count": 5}
    ev2.created_at = None

    ev3 = MagicMock(spec=ProjectEvent)
    ev3.id = 4
    ev3.project_id = project_id
    ev3.event_name = "export_completed"
    ev3.payload_jsonb = {"export_id": "exp1"}
    ev3.created_at = None

    mock_db.query.return_value.filter.return_value.order_by.return_value.limit.return_value.all.side_effect = [
        [ev1, ev2, ev3],
        [],
    ]
    app.dependency_overrides[get_db] = lambda: mock_db
    monkeypatch.setattr("app.api.v1.events._get_min_event_id", lambda *args, **kwargs: 2)

    client = TestClient(app)
    with patch("fastapi.Request.is_disconnected", new_callable=AsyncMock) as mock_disconnected:
        mock_disconnected.side_effect = [False, False, True]
        response = client.get(f"/api/v1/events/stream?project_id={project_id}&since_id=1")

    assert response.status_code == 200
    content = response.text
    assert "id: 2\nevent: image_committed" in content
    assert "id: 3\nevent: annotations_saved" in content
    assert "id: 4\nevent: export_completed" in content


@pytest.mark.asyncio
async def test_reconnect_large_gap_emits_resync_required(monkeypatch):
    """PQ-05: Gap exceeding MAX_REPLAY_THRESHOLD emits resync_required."""
    monkeypatch.setattr(get_settings(), "event_backend", "database")
    project_id = uuid4()

    mock_db = MagicMock()
    # High water = 10000, client asks from cursor 1 (gap = 9999 > 5000)
    mock_db.query.return_value.filter.return_value.scalar.return_value = 10000
    app.dependency_overrides[get_db] = lambda: mock_db

    client = TestClient(app)
    with patch("fastapi.Request.is_disconnected", new_callable=AsyncMock) as mock_disconnected:
        mock_disconnected.side_effect = [False, True]
        response = client.get(f"/api/v1/events/stream?project_id={project_id}&since_id=1")

    assert response.status_code == 200
    content = response.text
    assert "event: resync_required" in content
    assert '"high_water_id": 10000' in content


@pytest.mark.asyncio
@patch("app.api.v1.events.Redis")
async def test_redis_pre_subscribe_and_deduplicate(mock_redis_class, monkeypatch):
    """PQ-06: Redis subscribes first and deduplicates messages already processed by catch-up."""
    monkeypatch.setattr(get_settings(), "event_backend", "redis")
    project_id = uuid4()

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.scalar.return_value = 10
    app.dependency_overrides[get_db] = lambda: mock_db

    mock_redis = MagicMock()
    mock_redis.close = AsyncMock()
    mock_pubsub = AsyncMock()
    mock_redis_class.from_url.return_value = mock_redis
    mock_redis.pubsub.return_value = mock_pubsub

    committed = {
        "id": 11,
        "project_id": str(project_id),
        "event": "live_event",
        "payload": {},
        "ts": None,
    }

    # PubSub has messages with id 10 (already caught up) and id 11 (new live message)
    mock_pubsub.get_message.side_effect = [
        {"data": json.dumps({"id": 10, "project_id": str(project_id), "event": "already_seen", "payload": {}})},
        {"data": json.dumps({"id": 11, "project_id": str(project_id), "event": "live_event", "payload": {}})},
        None,
    ]

    client = TestClient(app)
    with patch("fastapi.Request.is_disconnected", new_callable=AsyncMock) as mock_disconnected:
        mock_disconnected.side_effect = [False, False, False, True]
        with patch("app.api.v1.events._fetch_event_page", side_effect=[[], [committed]]):
            response = client.get(f"/api/v1/events/stream?project_id={project_id}")

    assert response.status_code == 200
    content = response.text
    # Pre-subscribe must be called on the project channel
    assert mock_pubsub.subscribe.called
    # Message id 10 must be deduplicated
    assert "already_seen" not in content
    # Message id 11 must be delivered
    assert "event: live_event" in content
    assert "id: 11" in content
