# Async jobs & ML

## Dispatch

`api/app/services/jobs.py: create_and_dispatch_job` is the single place that creates a job row and dispatches its Celery task:

- the **database job UUID is the Celery task id**;
- an audit record is written and the job row committed before dispatch;
- if the broker rejects the task, the job is marked `failed` with a safe `dispatch_failed: <ExceptionType>` category, a failure event is published, and the API returns **503** — a job is never left queued after a known publish failure;
- success publishes the lifecycle event (`auto_label_queued` / `export_queued`).

## Execution

`worker/execution.py` centralizes transitions (`begin_job` / `complete_job` / `fail_job`):

- `queued -> running` records `started_at` and increments `attempt_count`;
- completion records `finished_at`; failures record a safe error category (`ExceptionType: message`, truncated);
- `begin_job` returns False for completed jobs → **idempotency**: redelivery or retry of a completed task returns without side effects (no duplicate auto-label revisions, no duplicate exports);
- tasks retry **transient** failures only (MinIO `S3Error`, DB `OperationalError`) with Celery autoretry backoff (exponential, max 60 s, jitter, max 3 attempts); validation/inference failures (`InferenceError`, missing image) never retry;
- **transient retry resilience**: database operations inside transient error handlers are wrapped in try-except to guarantee `TransientJobError` is always raised for Celery retry, even when the database itself is unreachable during the error handling path;
- `task_acks_late` + `worker_prefetch_multiplier=1` mean a crashed worker redelivers rather than loses the message;
- in database mode (`JOB_BACKEND=database`), `runner.py` leases jobs using `FOR UPDATE SKIP LOCKED`. Workers verify lease fences (`status == running`, `lease_owner is not None`, `attempt_count == job.attempt_count`, and `lease_expires_at >= now`) before committing domain changes. The queue row is finalized in the **same transaction** as the domain commit;
- background heartbeats run with an interval of `max(30, job_lease_seconds) // 4`, guaranteeing frequent lease renewal well before expiry.

## In-worker ML inference

`worker/ml/`:

- `inference.py` — `decode_image_bgr` (same safety limits as upload validation), `resolve_weights` (downloads `ml_models.object_key` weights from MinIO, checksums them, caches on disk), `run_inference` (provider selection and honest reporting).
- `yolo.py` — Ultralytics YOLO instance segmentation; models cached in-process by immutable identity (weights checksum, or name+version). Raises `RuntimeError` when ultralytics is unavailable.
- `cv_fallback.py` — explicit OpenCV contour provider. Its output is labeled `provider: "cv_fallback"` — never as YOLO.

The worker resolves the job's exact model (`job.model_id -> ml_models` row: provider, name, version, object_key), falling back to `DEFAULT_AUTO_LABEL_PROVIDER` only when the job has no model. `AUTO_LABEL_FALLBACK=false` by default makes provider failures visible; operators may explicitly enable the lower-confidence OpenCV fallback, which is recorded as `fallback_used: true`.

Job results record: `provider` (actual), `requested_provider`, `model_version`, `fallback_used`, `prediction_count`, `duration_ms`, and `applied`/`stale`.

## Exports

`worker/tasks/export.py` (COCO JSON or YOLO TXT + images + dataset.yaml in a ZIP):

- queries approved annotations **joined to the current image revision** only;
- streams each image from storage to a temp file (`download_to_file`), never holding all images in memory;
- uploads artifacts to attempt-specific temporary keys (`export_id-attempt-N.zip`) before atomic promotion inside the fenced completion path, preventing stale workers from corrupting artifacts;
- the temp directory auto-cleans (`TemporaryDirectory`);
- records `images`, `approved_annotations`, and `labels` in `summary_jsonb`;
- idempotent: a completed export is never re-run (no duplicate artifacts).

## Events and maintenance

- Project events are assigned monotonic sequence IDs inside caller transactions. An exclusive advisory lock (`pg_advisory_xact_lock`) on the project serializes sequence allocation at flush time, ensuring IDs commit in strictly ascending order without holes.
- Redis pub/sub acts as a low-latency wake-up notification. The SSE endpoint queries PostgreSQL in ascending ID order, draining multiple pages during bursts and falling back to periodic polling as a safety net. SSE stream helper functions accept an injectable session factory parameter (defaulting to `SessionLocal`) for test isolation via FastAPI `dependency_overrides`.
- Large event replay gaps trigger a `resync_required` event and the SSE generator **terminates immediately**, prompting all frontend consumers (`useAnnotationTask`, `useProjectDashboard`, `useExportsList`, `useProjectImageTasks`) to perform authoritative full-state refreshes before reconnecting.
- `useProjectImageTasks` subscribes to project SSE events (`image_committed`, `resync_required`, `annotations_saved`) for real-time sidebar thumbnail updates without page reload.
- Periodic cleanup runs hourly (via Celery beat in standard mode, and runner maintenance in compact mode) to purge expired outbox rows and abandoned upload intents.
