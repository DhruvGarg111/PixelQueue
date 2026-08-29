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
- `task_acks_late` + `worker_prefetch_multiplier=1` mean a crashed worker redelivers rather than loses the message.

## In-worker ML inference

`worker/ml/`:

- `inference.py` — `decode_image_bgr` (same safety limits as upload validation), `resolve_weights` (downloads `ml_models.object_key` weights from MinIO, checksums them, caches on disk), `run_inference` (provider selection and honest reporting).
- `yolo.py` — Ultralytics YOLO instance segmentation; models cached in-process by immutable identity (weights checksum, or name+version). Raises `RuntimeError` when ultralytics is unavailable.
- `cv_fallback.py` — explicit OpenCV contour provider. Its output is labeled `provider: "cv_fallback"` — never as YOLO.

The worker resolves the job's exact model (`job.model_id -> ml_models` row: provider, name, version, object_key), falling back to `DEFAULT_AUTO_LABEL_PROVIDER` only when the job has no model. `AUTO_LABEL_FALLBACK=true` (default) allows the OpenCV fallback when YOLO fails, recording `fallback_used: true`; when disabled, the job fails with a clear error.

Job results record: `provider` (actual), `requested_provider`, `model_version`, `fallback_used`, `prediction_count`, `duration_ms`, and `applied`/`stale`.

## Exports

`worker/tasks/export.py` (COCO JSON or YOLO TXT + images + dataset.yaml in a ZIP):

- queries approved annotations **joined to the current image revision** only;
- streams each image from MinIO to a temp file (`download_to_file`), never holding all images in memory;
- uploads the finished ZIP by file streaming (`put_file` / `fput_object`);
- the temp directory auto-cleans (`TemporaryDirectory`);
- records `images`, `approved_annotations`, and `labels` in `summary_jsonb`;
- idempotent: a completed export is never re-run (no duplicate artifacts).

## Events

Redis channels are project-scoped: `pixelqueue:project:{project_id}`. The SSE route authorizes the project before opening and subscribes only to that channel. Event names (`auto_label_queued`, `auto_label_completed`, `auto_label_failed`, `annotations_saved`, `annotation_reviewed`, `image_committed`, `export_queued`, `export_completed`, `export_failed`) are stable; clients re-fetch authoritative state after events, so publishing is best-effort.
