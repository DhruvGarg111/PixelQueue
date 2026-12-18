"""Unit tests for the centralized job execution helpers."""

from types import SimpleNamespace

import pytest
from urllib3.exceptions import MaxRetryError

from app.models import JobStatus
from worker.execution import (
    TransientJobError,
    begin_job,
    complete_job,
    fail_job,
    is_transient_dependency_error,
    retry_or_fail,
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

    assert begin_job(job) is False
    assert job.attempt_count == 1


def test_begin_job_is_idempotent_for_completed_jobs():
    job = make_job(status=JobStatus.completed, attempt_count=3)
    assert begin_job(job) is False
    assert job.status == JobStatus.completed
    assert job.attempt_count == 3


def test_begin_job_supports_export_jobs_without_started_at():
    job = make_job()
    del job.started_at

    assert begin_job(job) is True
    assert job.status == JobStatus.running
    assert job.attempt_count == 1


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


def test_minio_transport_errors_are_retryable():
    error = MaxRetryError(None, "http://minio:9000", reason="connection refused")
    assert is_transient_dependency_error(error) is True


def test_retry_or_fail_marks_exhausted_job_failed():
    error = TransientJobError("transient dependency failure: MaxRetryError")
    retrying = make_job(status=JobStatus.running, attempt_count=3)
    exhausted = make_job(status=JobStatus.running, attempt_count=4)

    assert retry_or_fail(retrying, error) is True
    assert retrying.status == JobStatus.queued
    assert retry_or_fail(exhausted, error) is False
    assert exhausted.status == JobStatus.failed
    assert exhausted.finished_at is not None


def test_begin_job_allows_resume_on_worker_redelivery():
    job = make_job(status=JobStatus.running, attempt_count=1)
    assert begin_job(job, allow_resume=True, max_attempts=4) is True
    assert job.status == JobStatus.running
    assert job.attempt_count == 2


def test_begin_job_fails_exhausted_running_job_on_redelivery():
    job = make_job(status=JobStatus.running, attempt_count=4)
    assert begin_job(job, allow_resume=True, max_attempts=4) is False
    assert job.status == JobStatus.failed
    assert "exceeded maximum attempts" in job.error_text
    assert job.finished_at is not None
