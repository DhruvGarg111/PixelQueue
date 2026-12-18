from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from app.jobs.execution import MAX_JOB_ATTEMPTS, TransientJobError
from app.jobs.runner import (
    complete_queue_job,
    heartbeat_job,
    lease_next_job,
    mark_queue_job_failed,
    reschedule_queue_job,
    run_forever,
)
from app.models import JobQueue, JobStatus


def _matches_criterion(row, criterion):
    if hasattr(criterion, "clauses"):
        op = criterion.operator.__name__
        if op == "or_":
            return any(_matches_criterion(row, c) for c in criterion.clauses)
        elif op == "and_":
            return all(_matches_criterion(row, c) for c in criterion.clauses)
    left_name = getattr(criterion.left, "name", None) or getattr(criterion.left, "key", None)
    val = getattr(row, left_name, None)
    target = getattr(criterion.right, "value", criterion.right)
    op = criterion.operator.__name__
    if op == "eq":
        return val == target
    elif op == "ne":
        return val != target
    elif op == "ge":
        return val is not None and val >= target
    elif op == "le":
        return val is not None and val <= target
    elif op == "gt":
        return val is not None and val > target
    elif op == "lt":
        return val is not None and val < target
    return False


class FakeQuery:
    def __init__(self, session, rows):
        self.session = session
        self.rows = list(rows)

    def filter(self, *criteria):
        filtered = [
            row for row in self.rows
            if all(_matches_criterion(row, c) for c in criteria)
        ]
        return FakeQuery(self.session, filtered)

    def order_by(self, *args):
        return self

    def with_for_update(self, **kwargs):
        return self

    def first(self):
        return self.rows[0] if self.rows else None

    def update(self, values, synchronize_session=False):
        count = 0
        for row in self.rows:
            count += 1
            for k, v in values.items():
                col_name = getattr(k, "name", getattr(k, "key", str(k)))
                setattr(row, col_name, v)
        return count


class FakeSession:
    def __init__(self, rows=None):
        self.rows = list(rows) if rows else []
        self.commits = 0
        self.rollbacks = 0

    def query(self, model):
        return FakeQuery(self, self.rows)

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def refresh(self, row):
        pass

    def add(self, row):
        if row not in self.rows:
            self.rows.append(row)

    def get(self, model, key):
        for r in self.rows:
            if r.id == key:
                return r
        return None

    def close(self):
        pass


def _row(status=JobStatus.running, owner="runner-a", attempt_count=1, expires_in=300):
    now = datetime.now(timezone.utc)
    return JobQueue(
        id=uuid4(),
        project_id=uuid4(),
        kind="export",
        payload_jsonb={},
        status=status,
        attempt_count=attempt_count,
        lease_owner=owner,
        lease_expires_at=now + timedelta(seconds=expires_in),
        available_at=now,
    )


# -------------------------------------------------------------
# PQ-09: Stale workers cannot heartbeat or finish lost leases
# -------------------------------------------------------------

def test_heartbeat_only_extends_live_and_owned_lease():
    # Active lease owned by runner-a
    row = _row(owner="runner-a", expires_in=300)
    db = FakeSession([row])

    # Runner-b cannot heartbeat runner-a's job
    assert heartbeat_job(db, job_id=row.id, owner="runner-b") is False
    assert db.commits == 0

    # Runner-a can heartbeat its own active job
    assert heartbeat_job(db, job_id=row.id, owner="runner-a", lease_seconds=60) is True
    assert row.heartbeat_at is not None
    assert db.commits == 1


def test_heartbeat_fails_when_lease_expired_or_stolen():
    # Lease already expired
    row = _row(owner="runner-a", expires_in=-10)
    db = FakeSession([row])

    # Expired lease cannot be heartbeated even by the original owner
    assert heartbeat_job(db, job_id=row.id, owner="runner-a") is False
    assert db.rollbacks >= 1


def test_complete_fails_when_lease_lost():
    # Lease expired and re-acquired by runner-b
    row = _row(owner="runner-b", attempt_count=2, expires_in=300)
    db = FakeSession([row])

    # Stale runner-a cannot complete it
    assert complete_queue_job(db, job_id=row.id, owner="runner-a") is False
    assert row.status == JobStatus.running

    # Active owner runner-b completes it
    assert complete_queue_job(db, job_id=row.id, owner="runner-b") is True
    assert row.status == JobStatus.completed
    assert row.lease_owner is None
    assert row.finished_at is not None


# -------------------------------------------------------------
# PQ-10: Error classification (transient vs permanent)
# -------------------------------------------------------------

def test_reschedule_requeues_transient_within_budget():
    row = _row(owner="runner-a", attempt_count=1)
    db = FakeSession([row])

    assert reschedule_queue_job(
        db, job_id=row.id, owner="runner-a", error=TransientJobError("network timeout"), max_attempts=4, backoff_seconds=5
    ) is True
    assert row.status == JobStatus.queued
    assert row.available_at > datetime.now(timezone.utc)
    assert row.lease_owner is None


def test_reschedule_fails_when_attempt_budget_exhausted():
    row = _row(owner="runner-a", attempt_count=4)
    db = FakeSession([row])

    assert reschedule_queue_job(
        db, job_id=row.id, owner="runner-a", error=TransientJobError("network timeout"), max_attempts=4
    ) is True
    assert row.status == JobStatus.failed
    assert row.finished_at is not None


def test_mark_queue_job_failed_permanently():
    row = _row(owner="runner-a", attempt_count=1)
    db = FakeSession([row])

    assert mark_queue_job_failed(
        db, job_id=row.id, owner="runner-a", error=ValueError("corrupted model weights")
    ) is True
    assert row.status == JobStatus.failed
    assert "ValueError" in row.error_text
    assert row.lease_owner is None


def test_mark_queue_job_failed_rejects_expired_lease():
    row = _row(owner="runner-a", attempt_count=1, expires_in=-10)
    db = FakeSession([row])

    assert mark_queue_job_failed(
        db, job_id=row.id, owner="runner-a", error=ValueError("late failure")
    ) is False
    assert row.status == JobStatus.running
    assert row.lease_owner == "runner-a"


# -------------------------------------------------------------
# PQ-11: Expired running job attempt exhaustion
# -------------------------------------------------------------

def test_lease_next_job_reaps_exhausted_expired_jobs():
    # Expired running job that exhausted all 4 attempts
    exhausted_row = _row(owner="old-worker", attempt_count=MAX_JOB_ATTEMPTS, expires_in=-60)
    db = FakeSession([exhausted_row])

    # Attempting to lease should reap exhausted_row to failed and return None
    claimed = lease_next_job(db, owner="new-worker")
    assert claimed is None
    assert exhausted_row.status == JobStatus.failed
    assert "attempt_limit_exceeded" in exhausted_row.error_text


def test_lease_next_job_reclaims_unexhausted_expired_job():
    # Expired running job with only 1 attempt
    expired_row = _row(owner="old-worker", attempt_count=1, expires_in=-60)
    db = FakeSession([expired_row])

    claimed = lease_next_job(db, owner="new-worker")
    assert claimed is expired_row
    assert claimed.status == JobStatus.running
    assert claimed.lease_owner == "new-worker"
    assert claimed.attempt_count == 2


def test_lease_next_job_requeues_domain_row_after_worker_loss():
    """A reclaimed lease must not strand the domain job in ``running``."""
    expired_row = _row(owner="old-worker", attempt_count=1, expires_in=-60)
    domain_job = SimpleNamespace(
        status=JobStatus.running,
        error_text="",
        finished_at=datetime.now(timezone.utc),
    )
    db = FakeSession([expired_row])

    with patch("app.jobs.runner._get_domain_job", return_value=domain_job):
        claimed = lease_next_job(db, owner="new-worker")

    assert claimed is expired_row
    assert claimed.status == JobStatus.running
    assert claimed.lease_owner == "new-worker"
    assert domain_job.status == JobStatus.queued
    assert domain_job.error_text is None
    assert domain_job.finished_at is None


# -------------------------------------------------------------
# PQ-12: Embedded runner backoff on database outages
# -------------------------------------------------------------

def test_run_forever_backs_off_on_database_error(monkeypatch):
    calls = []

    def failing_run_once(*args, **kwargs):
        calls.append("called")
        if len(calls) == 1:
            raise Exception("connection refused")
        return False

    monkeypatch.setattr("app.jobs.runner.run_once", failing_run_once)

    slept_delays = []
    monkeypatch.setattr("time.sleep", lambda d: slept_delays.append(d))

    # Run loop for 2 iterations: 1 error (backoff sleep) + 1 clean poll (idle sleep), then break
    with patch("app.jobs.runner.get_settings") as mock_settings:
        mock_settings.return_value.job_poll_interval_seconds = 1.0

        # We execute run_forever in a controlled break
        def stop_after_second_sleep(d):
            slept_delays.append(d)
            if len(slept_delays) >= 2:
                raise StopIteration

        monkeypatch.setattr("time.sleep", stop_after_second_sleep)

        try:
            run_forever(owner="test-worker")
        except StopIteration:
            pass

    assert len(calls) == 2
    # First sleep was backoff sleep (> 0.5s due to initial backoff + jitter)
    assert slept_delays[0] >= 0.5
    # Second sleep was standard poll interval (1.0s)
    assert slept_delays[1] == 1.0


def test_two_workers_lease_expiration_fencing():
    """Acceptance test: Worker A's lease expires and Worker B acquires it;
    Worker A cannot heartbeat, reschedule, or complete the job afterward."""
    # Shared database row
    row = _row(owner="worker-a", attempt_count=1, expires_in=-10)  # already expired
    db_a = FakeSession([row])
    db_b = FakeSession([row])

    # Worker B claims the expired job
    claimed_b = lease_next_job(db_b, owner="worker-b")
    assert claimed_b is not None
    assert row.lease_owner == "worker-b"
    assert row.attempt_count == 2

    # Worker A attempts heartbeat -> rejected
    assert heartbeat_job(db_a, job_id=row.id, owner="worker-a", attempt_count=1) is False

    # Worker A attempts reschedule -> rejected
    assert reschedule_queue_job(
        db_a, job_id=row.id, owner="worker-a", error=RuntimeError("failed"), attempt_count=1
    ) is False

    # Worker A attempts completion -> rejected
    assert complete_queue_job(db_a, job_id=row.id, owner="worker-a", attempt_count=1) is False

    # Status must still be running owned by worker-b
    assert row.status == JobStatus.running
    assert row.lease_owner == "worker-b"

    # Worker B successfully completes it
    assert complete_queue_job(db_b, job_id=row.id, owner="worker-b", attempt_count=2) is True
    assert row.status == JobStatus.completed
