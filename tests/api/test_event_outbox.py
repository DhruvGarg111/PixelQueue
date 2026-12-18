from __future__ import annotations

import json
from unittest.mock import Mock
from uuid import uuid4

from app.core.config import get_settings
from app.models import ProjectEvent
from app.services import events


class FakeSession:
    def __init__(self):
        self.row = None
        self.commits = 0
        self.rollbacks = 0
        self.info = {}

    def add(self, row):
        self.row = row

    def flush(self):
        self.row.id = 42

    def commit(self):
        self.commits += 1
        events._dispatch_pending_events(self)

    def rollback(self):
        self.rollbacks += 1
        events._clear_pending_events(self)


def test_record_project_event_persists_without_committing(monkeypatch):
    redis = Mock()
    monkeypatch.setattr(events, "get_redis_client", lambda: redis)
    monkeypatch.setattr(get_settings(), "event_backend", "redis")

    db = FakeSession()
    project_id = uuid4()

    row = events.record_project_event(db, project_id, "annotations_saved", {"image_id": "x"})

    # Row is flushed but NOT committed by the helper
    assert isinstance(db.row, ProjectEvent)
    assert row.id == 42
    assert db.commits == 0
    assert not redis.publish.called

    # Once caller commits, event is fanned out to Redis
    db.commit()
    assert db.commits == 1
    assert redis.publish.called
    body = json.loads(redis.publish.call_args.args[1])
    assert body["id"] == 42
    assert body["event"] == "annotations_saved"


def test_database_mode_never_contacts_redis(monkeypatch):
    redis = Mock()
    monkeypatch.setattr(events, "get_redis_client", lambda: redis)
    monkeypatch.setattr(get_settings(), "event_backend", "database")

    db = FakeSession()
    project_id = uuid4()

    events.record_project_event(db, project_id, "annotations_saved", {"image_id": "x"})
    db.commit()

    assert db.commits == 1
    assert not redis.publish.called


def test_rollback_clears_pending_events(monkeypatch):
    redis = Mock()
    monkeypatch.setattr(events, "get_redis_client", lambda: redis)
    monkeypatch.setattr(get_settings(), "event_backend", "redis")

    db = FakeSession()
    project_id = uuid4()

    events.record_project_event(db, project_id, "annotations_saved", {"image_id": "x"})
    db.rollback()

    assert db.rollbacks == 1
    assert "pending_events" not in db.info
    # Subsequent commit should not dispatch rolled back event
    db.commit()
    assert not redis.publish.called


def test_redis_failure_does_not_raise(monkeypatch):
    redis = Mock()
    redis.publish.side_effect = Exception("Redis connection refused")
    monkeypatch.setattr(events, "get_redis_client", lambda: redis)
    monkeypatch.setattr(get_settings(), "event_backend", "redis")

    db = FakeSession()
    project_id = uuid4()

    events.record_project_event(db, project_id, "annotations_saved", {"image_id": "x"})
    # Commit shouldn't raise even if redis fails
    db.commit()
    assert db.commits == 1


