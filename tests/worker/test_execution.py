"""Unit tests for the centralized job execution helpers."""

from types import SimpleNamespace

import pytest

from app.models import JobStatus
from worker.execution import (
    TransientJobError,
    begin_job,
    complete_job,
    fail_job,
    safe_error_text,
)


def make_job(status=JobStatus.queued, attempt_count=0):
    return SimpleNamespace(
        status=status,
        started_at=None,
        finished_at=None,
        attempt_count=attempt_count,
        error_text=None,
    )


def test_begin_job_transitions_to_running_and_counts_attempts():
    job = make_job()
    assert begin_job(job) is True
    assert job.status == JobStatus.running
    assert job.started_at is not None
    assert job.attempt_count == 1

    begin_job(job)
    assert job.attempt_count == 2


def test_begin_job_is_idempotent_for_completed_jobs():
    job = make_job(status=JobStatus.completed, attempt_count=3)
    assert begin_job(job) is False
    assert job.status == JobStatus.completed
    assert job.attempt_count == 3


def test_complete_job_records_finished_at():
    job = make_job(status=JobStatus.running, attempt_count=1)
    complete_job(job)
    assert job.status == JobStatus.completed
    assert job.finished_at is not None


def test_fail_job_records_safe_error_text():
    job = make_job(status=JobStatus.running)
    fail_job(job, ValueError("boom"))
    assert job.status == JobStatus.failed
    assert job.error_text == "ValueError: boom"
    assert job.finished_at is not None


def test_safe_error_text_truncates_and_prefixes():
    long = "x" * 1000
    text = safe_error_text(RuntimeError(long), prefix="dispatch_failed")
    assert text.startswith("dispatch_failed: RuntimeError: ")
    assert len(text) <= 500


def test_transient_job_error_is_a_normal_exception():
    with pytest.raises(TransientJobError):
        raise TransientJobError("minio read failed")
