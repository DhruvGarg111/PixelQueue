"""Regression tests for the auto-label job model contract and revision application."""

from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

from app.models import (
    Annotation,
    AnnotationSource,
    AnnotationStatus,
    AutoLabelJob,
    Image,
    JobStatus,
    Task,
    TaskStatus,
)
from app.services.annotations import apply_auto_label_revision


def test_auto_label_job_accepts_base_revision():
    job = AutoLabelJob(
        project_id=uuid4(),
        image_id=uuid4(),
        status=JobStatus.queued,
        base_revision=3,
    )

    assert job.base_revision == 3


def test_apply_auto_label_revision_preserves_existing_annotations():
    image_id = uuid4()
    project_id = uuid4()
    user_id = uuid4()

    image = SimpleNamespace(
        id=image_id,
        project_id=project_id,
        annotation_revision=2,
        uploaded_by=user_id,
    )
    job = SimpleNamespace(
        id=uuid4(),
        project_id=project_id,
        image_id=image_id,
        status=JobStatus.running,
        base_revision=2,
        requested_by=user_id,
        result_jsonb={},
        finished_at=None,
    )

    existing_ann = SimpleNamespace(
        id=uuid4(),
        project_id=project_id,
        image_id=image_id,
        label="existing_manual",
        geometry_jsonb={"type": "bbox", "x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2},
        source=AnnotationSource.manual,
        status=AnnotationStatus.draft,
        confidence=None,
        created_by=user_id,
        updated_by=user_id,
        revision=2,
        created_at=None,
        updated_at=None,
    )

    task = SimpleNamespace(id=uuid4(), image_id=image_id, status=TaskStatus.in_progress)

    added_objects = []
    db = MagicMock()

    def mock_query(model):
        q = MagicMock()
        if model is Image:
            q.filter.return_value.with_for_update.return_value.one_or_none.return_value = image
        elif model is Annotation:
            q.filter.return_value.all.return_value = [existing_ann]
        elif model is Task:
            q.filter.return_value.one_or_none.return_value = task
        return q

    db.query.side_effect = mock_query
    db.add.side_effect = lambda obj: added_objects.append(obj)

    predictions = [
        {
            "label": "car",
            "geometry": {"type": "bbox", "x": 0.3, "y": 0.3, "w": 0.4, "h": 0.4},
            "confidence": 0.9,
        }
    ]

    updated_job, applied = apply_auto_label_revision(db, job=job, items=predictions)

    assert applied is True
    assert updated_job.status == JobStatus.completed
    assert image.annotation_revision == 3

    added_annotations = [obj for obj in added_objects if isinstance(obj, Annotation)]
    assert len(added_annotations) == 2

    labels = {ann.label for ann in added_annotations}
    assert "existing_manual" in labels
    assert "car" in labels
    assert all(ann.revision == 3 for ann in added_annotations)


def test_apply_auto_label_revision_skips_invalid_geometry_gracefully():
    image_id = uuid4()
    project_id = uuid4()
    user_id = uuid4()

    image = SimpleNamespace(
        id=image_id,
        project_id=project_id,
        annotation_revision=1,
        uploaded_by=user_id,
    )
    job = SimpleNamespace(
        id=uuid4(),
        project_id=project_id,
        image_id=image_id,
        status=JobStatus.running,
        base_revision=1,
        requested_by=user_id,
        result_jsonb={},
        finished_at=None,
    )

    task = SimpleNamespace(id=uuid4(), image_id=image_id, status=TaskStatus.in_progress)
    added_objects = []
    db = MagicMock()

    def mock_query(model):
        q = MagicMock()
        if model is Image:
            q.filter.return_value.with_for_update.return_value.one_or_none.return_value = image
        elif model is Annotation:
            q.filter.return_value.all.return_value = []
        elif model is Task:
            q.filter.return_value.one_or_none.return_value = task
        return q

    db.query.side_effect = mock_query
    db.add.side_effect = lambda obj: added_objects.append(obj)

    predictions = [
        {
            "label": "bad_poly",
            "geometry": {
                "type": "polygon",
                "points": [{"x": 0.1, "y": 0.1}, {"x": 0.1, "y": 0.1}, {"x": 0.1, "y": 0.1}],
            },
            "confidence": 0.2,
        },
        {
            "label": "valid_box",
            "geometry": {"type": "bbox", "x": 0.2, "y": 0.2, "w": 0.5, "h": 0.5},
            "confidence": 0.85,
        },
    ]

    updated_job, applied = apply_auto_label_revision(db, job=job, items=predictions)

    assert applied is True
    assert updated_job.status == JobStatus.completed
    assert image.annotation_revision == 2

    added_annotations = [obj for obj in added_objects if isinstance(obj, Annotation)]
    assert len(added_annotations) == 1
    assert added_annotations[0].label == "valid_box"
