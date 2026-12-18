"""Fast unit coverage for task-list image projection."""

from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from app.api.v1 import projects
from app.models import TaskStatus


class _Query:
    def __init__(self, rows):
        self.rows = rows

    def join(self, *_args):
        return self

    def filter(self, *_args):
        return self

    def order_by(self, *_args):
        return self

    def limit(self, value):
        assert value == 3
        return self

    def all(self):
        return self.rows


class _Database:
    def __init__(self, rows):
        self.rows = rows

    def query(self, *entities):
        assert entities == (projects.Task, projects.Image)
        return _Query(self.rows)


class _StatsQuery:
    def __init__(self, rows):
        self.rows = rows

    def filter(self, *_args):
        return self

    def group_by(self, *_args):
        return self

    def all(self):
        return self.rows


class _StatsDatabase:
    def query(self, *_entities):
        return _StatsQuery(
            [
                (TaskStatus.open, 4),
                (TaskStatus.in_review, 3),
                (TaskStatus.done, 5),
            ]
        )


def _task_image(project_id, index):
    now = datetime.now(timezone.utc)
    image_id = uuid4()
    task = SimpleNamespace(
        id=uuid4(),
        project_id=project_id,
        image_id=image_id,
        status=TaskStatus.open,
        assigned_to=None,
        created_at=now,
        updated_at=now,
    )
    image = SimpleNamespace(
        id=image_id,
        project_id=project_id,
        object_key=f"projects/{project_id}/images/{index}",
        original_filename=f"photo-{index}.png",
        width=640,
        height=480,
        checksum=f"checksum-{index}",
        annotation_revision=0,
        uploaded_by=uuid4(),
        created_at=now,
    )
    return task, image


def test_list_tasks_only_signs_requested_image_previews(monkeypatch):
    project_id = uuid4()
    rows = [_task_image(project_id, index) for index in range(3)]
    signed = []
    monkeypatch.setattr(projects, "require_project_role", lambda *_args, **_kwargs: None)

    class _PreviewBackend:
        def create_download_target(self, *, object_key, expires_in):
            from app.storage.port import DownloadTarget

            signed.append(object_key)
            return DownloadTarget(url=f"https://images.test/{object_key}", expires_in=expires_in)

    monkeypatch.setattr(projects, "get_storage_backend", lambda: _PreviewBackend())

    response = projects.list_tasks(
        project_id,
        status_filter=None,
        image_limit=2,
        result_limit=3,
        current_user=SimpleNamespace(),
        db=_Database(rows),
    )

    assert [item.image is not None for item in response] == [True, True, False]
    assert signed == [rows[0][1].object_key, rows[1][1].object_key]


def test_task_stats_are_not_limited_to_the_preview_page(monkeypatch):
    monkeypatch.setattr(projects, "require_project_role", lambda *_args, **_kwargs: None)

    response = projects.get_task_stats(
        uuid4(),
        current_user=SimpleNamespace(),
        db=_StatsDatabase(),
    )

    assert response.model_dump() == {
        "total": 12,
        "open": 4,
        "in_progress": 0,
        "in_review": 3,
        "done": 5,
    }
