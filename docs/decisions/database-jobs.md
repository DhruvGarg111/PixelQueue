# Decision: PostgreSQL job leasing replaces Celery/Redis dispatch

**Status:** proposed (supersedes [Celery + Redis decision](celery-and-redis.md)
after its migration window).

**Context:** Auto-label and export jobs are dispatched through Celery with
Redis as broker and result backend. Workers already fetch job rows from
PostgreSQL by UUID and are idempotent per job. The modular monolith plan
removes Redis from the default deployment.

**Decision:**

- Introduce a `JobDispatcher` protocol (`enqueue(job_id, project_id, kind,
  payload)`); wrap current Celery dispatch exactly in a `CeleryJobDispatcher`
  while the port is introduced.
- Add a separate `job_queue` execution table (not a merge of AutoLabelJob and
  ExportJob, whose result data and schemas differ) keyed by the domain job
  UUID, with kind, project scope, versioned payload, status, attempt count,
  availability time, lease owner, lease expiry, heartbeat, timestamps, and
  bounded sanitized error text.
- A runner leases jobs with `FOR UPDATE SKIP LOCKED`, sets worker identity and
  attempts, commits the lease before doing storage or ML work, heartbeats
  long-running inference, and completes or reschedules in a new transaction.
  Expired leases are recoverable work.
- Business handlers stay idempotent: at-least-once delivery must never
  duplicate annotations or export records. Exactly-once is not promised.
- Cutover order: export jobs first, auto-label jobs after export soak
  testing; `JOB_BACKEND=celery` remains a configuration rollback during the
  window.

**Consequences:**

- Queued work survives application and runner restarts; two workers can never
  hold the same active lease.
- The `dispatch_failed` safety and audit behavior of
  `create_and_dispatch_job` is preserved through the dispatcher seam.
- Retention and cleanup are required so the queue table does not grow
  unboundedly.
- Rollback: stop the database runner and set `JOB_BACKEND=celery`.
