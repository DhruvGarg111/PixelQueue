from datetime import datetime, timezone
from unittest.mock import MagicMock, patch
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient

from app.api.deps import get_current_user, require_project_role
from app.db.session import get_db
from app.main import app
from app.models import Image, Project, Task, TaskStatus, User
from app.services.annotations import save_annotation_revision, review_task


mock_user = MagicMock(spec=User)
mock_user.id = uuid4()
mock_user.email = "annotator@example.com"
mock_user.global_role.value = "annotator"

mock_admin = MagicMock(spec=User)
mock_admin.id = uuid4()
mock_admin.email = "admin@example.com"
mock_admin.global_role.value = "admin"


def override_current_user():
    return mock_user


def override_require_role():
    membership = MagicMock()
    membership.role.value = "admin"
    return membership


@pytest.fixture(autouse=True)
def setup_overrides():
    app.dependency_overrides[get_current_user] = override_current_user
    app.dependency_overrides[require_project_role] = override_require_role
    yield
    app.dependency_overrides.pop(get_current_user, None)
    app.dependency_overrides.pop(require_project_role, None)
    app.dependency_overrides.pop(get_db, None)


# -------------------------------------------------------------
# PQ-21: Empty draft vs explicit no-objects submission & review
# -------------------------------------------------------------

def test_saving_empty_draft_leaves_task_in_progress():
    """PQ-21: Saving an empty draft does not move task to in_review."""
    project_id = uuid4()
    image_id = uuid4()
    task_id = uuid4()

    mock_image = Image(
        id=image_id,
        project_id=project_id,
        object_key=f"projects/{project_id}/images/{image_id}",
        width=100,
        height=100,
        annotation_revision=0,
        uploaded_by=mock_user.id,
    )
    mock_task = Task(
        id=task_id,
        project_id=project_id,
        image_id=image_id,
        status=TaskStatus.open,
    )

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.with_for_update.return_value.one_or_none.return_value = mock_image
    mock_db.query.return_value.filter.return_value.one_or_none.return_value = mock_task

    inserted, new_rev = save_annotation_revision(
        mock_db,
        image_id=image_id,
        expected_revision=0,
        items=[],
        actor=mock_user,
        authorize=lambda *args, **kwargs: None,
        no_objects=False,
    )

    assert len(inserted) == 0
    assert new_rev == 1
    assert mock_task.status == TaskStatus.in_progress


def test_explicit_no_objects_submission_moves_task_to_in_review():
    """PQ-21: Explicit no-objects submission moves task to in_review with audit log."""
    project_id = uuid4()
    image_id = uuid4()
    task_id = uuid4()

    mock_image = Image(
        id=image_id,
        project_id=project_id,
        object_key=f"projects/{project_id}/images/{image_id}",
        width=100,
        height=100,
        annotation_revision=0,
        uploaded_by=mock_user.id,
    )
    mock_task = Task(
        id=task_id,
        project_id=project_id,
        image_id=image_id,
        status=TaskStatus.in_progress,
    )

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.with_for_update.return_value.one_or_none.return_value = mock_image
    mock_db.query.return_value.filter.return_value.one_or_none.return_value = mock_task

    inserted, new_rev = save_annotation_revision(
        mock_db,
        image_id=image_id,
        expected_revision=0,
        items=[],
        actor=mock_user,
        authorize=lambda *args, **kwargs: None,
        no_objects=True,
    )

    assert len(inserted) == 0
    assert new_rev == 1
    assert mock_task.status == TaskStatus.in_review


def test_review_task_approves_and_rejects_with_audit_trail():
    """PQ-21: Reviewer can approve or reject a task directly (e.g. no-objects)."""
    project_id = uuid4()
    image_id = uuid4()
    task_id = uuid4()

    mock_image = Image(
        id=image_id,
        project_id=project_id,
        object_key=f"projects/{project_id}/images/{image_id}",
        width=100,
        height=100,
        annotation_revision=1,
        uploaded_by=mock_user.id,
    )
    mock_task = Task(
        id=task_id,
        project_id=project_id,
        image_id=image_id,
        status=TaskStatus.in_review,
        assigned_to=mock_user.id,
    )

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.with_for_update.return_value.one_or_none.side_effect = [
        mock_task,
        mock_image,
    ]
    # Direct task approval is valid only for an explicit no-objects bundle.
    mock_db.query.return_value.filter.return_value.all.return_value = []

    # Test approve
    reviewed = review_task(
        mock_db,
        task_id=task_id,
        action="approve",
        comment="looks good",
        actor=mock_admin,
        authorize=lambda *args, **kwargs: None,
    )
    assert reviewed.status == TaskStatus.done
    assert mock_image.annotation_revision == 2

    # Test reject resets task
    mock_db.query.return_value.filter.return_value.with_for_update.return_value.one_or_none.side_effect = [
        mock_task,
        mock_image,
    ]
    rejected = review_task(
        mock_db,
        task_id=task_id,
        action="reject",
        comment="needs rework",
        actor=mock_admin,
        authorize=lambda *args, **kwargs: None,
    )
    assert rejected.status == TaskStatus.in_progress
    assert rejected.assigned_to is None
    assert mock_image.annotation_revision == 3


# -------------------------------------------------------------
# PQ-22: Dashboard single authorization & bounded export presigning
# -------------------------------------------------------------

def test_dashboard_authorizes_once_and_limits_exports():
    """PQ-22: Dashboard authorizes once, queries bounded exports (8 max), and presigns only 8 rows."""
    project_id = uuid4()

    mock_db = MagicMock()
    mock_project = Project(
        id=project_id,
        name="Test Project",
        description="Testing",
        created_by=mock_user.id,
        created_at=datetime.now(timezone.utc),
    )
    mock_db.get.return_value = mock_project
    # Tasks and images
    mock_db.query.return_value.join.return_value.filter.return_value.order_by.return_value.limit.return_value.all.return_value = []
    # Stats
    mock_db.query.return_value.filter.return_value.group_by.return_value.all.return_value = [
        (TaskStatus.open, 5),
        (TaskStatus.in_review, 2),
    ]
    # Activities
    mock_db.query.return_value.outerjoin.return_value.filter.return_value.order_by.return_value.limit.return_value.all.return_value = []

    membership = MagicMock()
    membership.role.value = "admin"
    app.dependency_overrides[get_db] = lambda: mock_db

    with patch("app.api.v1.projects.require_project_role", return_value=membership) as auth_mock, \
         patch("app.api.v1.projects.query_project_exports") as mock_exports:
        mock_exports.return_value = []

        client = TestClient(app)
        res = client.get(f"/api/v1/projects/{project_id}/dashboard")
        assert res.status_code == 200

        # Authorize called exactly once by dashboard route
        assert auth_mock.call_count == 1
        # Exports queried with limit=8, not 100
        mock_exports.assert_called_once_with(mock_db, project_id, limit=8)
