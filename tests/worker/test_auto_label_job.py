"""Regression tests for the auto-label job model contract."""

from uuid import uuid4

from app.models import AutoLabelJob, JobStatus


def test_auto_label_job_accepts_base_revision():
    job = AutoLabelJob(
        project_id=uuid4(),
        image_id=uuid4(),
        status=JobStatus.queued,
        base_revision=3,
    )

    assert job.base_revision == 3
