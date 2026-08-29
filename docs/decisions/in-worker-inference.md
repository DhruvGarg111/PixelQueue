# Decision: ML inference runs inside the Celery worker

**Status:** adopted (supersedes ADR 005 — the standalone `ml-service` is removed).

**Context:** The original design ran a separate FastAPI ML service and base64-encoded images over an internal HTTP hop. That added a service to operate and health-check, an extra failure boundary, and prevented the worker from applying inference results transactionally with the database write.

**Decision:** Delete `ml-service/`; providers live in `worker/ml/` (`yolo.py`, `cv_fallback.py`, `inference.py`) and run in-process:

- decode under the same upload safety limits;
- resolve the job's exact model (weights from MinIO, checksummed and cached by immutable identity);
- run Ultralytics YOLO when requested and available, with an explicit OpenCV fallback when enabled (`AUTO_LABEL_FALLBACK`);
- report honestly — actual provider, model version, fallback flag, prediction count, timing — in `job.result_jsonb`;
- apply results through the shared annotation service with stale-base-revision protection.

**Consequences:**

- Auto-labeling works with zero ML containers; the worker image carries numpy/OpenCV/Pillow/ultralytics while the API image stays lean.
- No image is base64-encoded for internal inference; bytes stream from MinIO.
- Model failures fail jobs clearly when fallback is disabled; fallback output is never labeled as YOLO.
- `ML_SERVICE_URL`, its health/metrics endpoints, and the Compose entry are gone; the docs describe in-worker inference.
