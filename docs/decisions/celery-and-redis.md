# Decision: Celery + Redis for asynchronous jobs

**Status:** adopted.

**Context:** Auto-labeling and dataset exports are long-running and must not block the API; users need job lifecycle visibility (queued/running/completed/failed) and live updates.

**Decision:** Celery tasks (`worker.tasks.auto_label_image`, `worker.tasks.export_dataset`) with Redis as broker and result backend. Redis also carries per-project pub/sub for SSE.

**Consequences:**

- The database job UUID is the Celery task id, so redelivery maps to the same row and jobs are idempotent.
- `create_and_dispatch_job` marks `dispatch_failed` and returns 503 when the broker is down; jobs are never silently stuck queued.
- Worker execution transitions, attempt counts, timestamps, and safe error categories are centralized in `worker/execution.py`; transient failures retry with bounded backoff + jitter; validation failures never retry.
- No outbox or alternative broker is introduced in this iteration: the window between commit and dispatch is acceptable for this product, and a failed dispatch is visible and retryable.
