# Decision: PostgreSQL job leasing replaces Celery/Redis dispatch

**Status:** accepted as an opt-in migration path (supersedes [Celery + Redis
decision](celery-and-redis.md) after its migration window).

**Context:** Auto-label and export jobs are dispatched through Celery with
Redis as broker and result backend. Workers already fetch job rows from
PostgreSQL by UUID and are idempotent per job. The modular monolith plan
removes Redis from the default deployment.

**Decision:**

- Introduce a `JobDispatcher` protocol (`enqueue(job_id, project_id, kind,
  payload)`); wrap current Celery dispatch exactly in a `CeleryJobDispatcher`
  while the port is introduced.
- Add a separate `job_queue` execution table keyed by the domain job UUID,
  with kind, project scope, versioned payload, status, attempt count,
  availability time, lease owner, lease expiry, heartbeat, timestamps, and
  bounded sanitized error text.
- A runner leases jobs with `FOR UPDATE SKIP LOCKED`, sets worker identity and
  attempts, commits the lease before doing storage or ML work, heartbeats
  long-running inference, and completes or reschedules in a new transaction.
- Implement explicit SQL conditional fencing: `heartbeat_job`, `complete_queue_job`,
  and `reschedule_queue_job` execute atomic conditional updates with `WHERE id = :id
  AND status = 'running' AND lease_owner = :owner AND lease_expires_at >= :now AND attempt_count = :attempt_count`.
  Workers verify the lease fence before committing domain results, and the queue row is finalized
  to `completed` within the same transaction as domain changes, preventing check-to-commit races.
- Classify execution errors explicitly: `TransientJobError` triggers bounded
  rescheduling with exponential backoff up to `MAX_JOB_ATTEMPTS = 4`; permanent
  failures immediately mark the queue job failed. Final queue and domain statuses agree.
- Expired running rows that exhausted attempts (`attempt_count >= MAX_JOB_ATTEMPTS`)
  are atomically reaped to `failed` and excluded from lease candidates.
- The embedded runner loop (`run_forever`) catches operational/database outages,
  rolls back and closes failed sessions, and continues with capped exponential
  backoff and jitter rather than crashing.
- Business handlers stay idempotent: at-least-once delivery must never
  duplicate annotations or export records. Exactly-once is not promised.
- Cutover order: export jobs first, auto-label jobs after export soak
  testing; `JOB_BACKEND=celery` remains a configuration rollback during the
  window.

**Consequences:**

- Queued work survives application and runner restarts; two workers can never
  hold or overwrite the same active lease.
- Fenced SQL updates prevent expired or stolen workers from heartbeating, completing,
  or corrupting queue and domain state.
- Permanent failures fail immediately without wasteful queue retry loops.
- Embedded runners withstand database restarts and transient network outages with
  graceful backoff.
- Retention and cleanup are required so the queue table does not grow
  unboundedly.
- Rollback: stop the database runner and set `JOB_BACKEND=celery`.
