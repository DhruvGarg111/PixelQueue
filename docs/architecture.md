# Architecture

## Services

The compatibility runtime is six containers plus one short-lived initializer;
the compact profile replaces them with one application container plus
PostgreSQL:

| Service | Image / build | Role |
|---|---|---|
| `frontend` | `frontend/` (Nginx) | Compatibility static host for the React app. |
| `api` | `api/` (FastAPI + uvicorn) | REST + SSE; owns auth, projects, annotations, uploads, job dispatch, audit. Runs `alembic upgrade head` on start. |
| `worker` | `worker/` (Celery) | Consumes `auto_label_image` and `export_dataset` tasks; runs ML inference in-process. |
| `postgres` | `postgres:16-alpine` | Authoritative application state. |
| `redis` | `redis:7-alpine` | Compatibility Celery broker/result backend and low-latency SSE fan-out. |
| `minio` + `minio-init` | MinIO + mc | Object store for images, model weights, and export archives; `minio-init` creates the bucket idempotently. |

All host port bindings are loopback-only (`127.0.0.1`) for development. There is no ML microservice, no bootstrap container, and no database bootstrap mount — schema comes from Alembic, demo data from `python -m app.cli.seed`.

The root Dockerfile also defines `compact`: FastAPI serves the Vite build,
the database runner leases queued work, and `LocalStorageBackend` stores
objects in a mounted volume.

## Data ownership

- **PostgreSQL** owns users, auth sessions, projects, memberships, images metadata, tasks, annotations (full revision history), review actions, auto-label/export jobs, and audit logs.
- **MinIO** owns binary objects: original images, model weights, and generated export archives.
- **JobQueue** owns durable execution metadata when `JOB_BACKEND=database`;
  Celery remains an explicit rollback adapter.
- **ProjectEvent** is the durable SSE outbox. Redis is optional fan-out and no
  longer the only source of events.
- **StorageBackend** selects MinIO/S3-compatible storage or a signed,
  single-node local filesystem adapter.

## Request/event flows

- **Sessions**: HTTP-only cookies (`pixelqueue_access`, `pixelqueue_refresh`). The frontend bootstraps with `/api/v1/me`; 401 responses trigger a single in-flight refresh (`POST /api/v1/auth/refresh`) shared by all concurrent requests.
- **Uploads**: client requests a target (`POST .../images/presign-upload`) for
  a server-generated object key. MinIO/S3 uses a native presigned PUT; local
  mode uses a short-lived signed FastAPI URL. The client then commits
  (`POST .../images/commit-upload`). The commit stats the object, enforces
  size, inspects magic bytes, decodes with Pillow under pixel limits, derives
  dimensions and checksum server-side, and inserts one image + one task
  (duplicate commits return the existing image).
- **Annotation saves**: `PUT /api/v1/images/{id}/annotations` with `expected_revision`. Writes go through the shared write service: row lock, authorization, revision check (409 on mismatch), insert-a-new-complete-revision, advance `image.annotation_revision`, transition the task, record one audit log, flush an atomic `ProjectEvent` outbox record in the same transaction, commit, and fan out to Redis via post-commit hooks if configured.
- **Auto-label**: `POST .../images/{id}/auto-label` records a job (with
  `base_revision`) and sends it through `JobDispatcher`. Celery remains the
  default adapter; `JOB_BACKEND=database` inserts a durable `JobQueue` row for
  the PostgreSQL runner. The worker decodes the image, resolves its model,
  runs YOLO or the OpenCV fallback, applies predictions through the shared
  service (refusing to overwrite a newer revision), and records provider,
  model version, count, and timing.
- **Review**: per-annotation `POST /api/v1/annotations/{id}/review` and the bounded `POST /api/v1/annotations/bulk-review` both copy the complete current bundle, apply the selected status changes, advance the image revision once, and reject annotations from outdated revisions (409). The response contains new current-row IDs; clients re-fetch the bundle after each review.
- **Exports**: `POST /projects/{id}/exports` queues a job; the worker queries only approved annotations at each image's current revision, streams images to a temp dir, builds a ZIP, uploads it by file streaming, records summary counts, and publishes `export_completed`/`export_failed`.
- **SSE**: `GET /api/v1/events/stream?project_id=...` authorizes the caller,
  replays retained `ProjectEvent` rows after `Last-Event-ID`, and subscribes
  to Redis as a low-latency compatibility path. Large replay gaps emit
  `resync_required` and terminate the stream immediately. Event names and
  payload keys remain unchanged; clients re-fetch state after receiving them.
  Stream helper functions accept an injectable session factory for test
  isolation.

## Dependency layout

One `pyproject.toml` at the repository root is the single source of truth:

- `.[api]` — FastAPI, SQLAlchemy, Alembic, auth, Redis, MinIO, Celery client, Pillow (upload validation).
- `.[worker]` — shared infra plus numpy, OpenCV (headless), Pillow, and the official
  headless Ultralytics distribution (YOLO).
- `.[dev]` — pytest, pytest-asyncio, requests, httpx, FastAPI, Pillow, Ruff.

Each Dockerfile installs its runtime group as a normal wheel install; the test requirements install `.[api,worker,dev]` so imports are available in a clean environment. The worker image pre-installs the pinned CPU-only PyTorch wheels from PyTorch's official CPU index before resolving the worker group, so it never pulls an unused CUDA runtime. Heavy ML packages never enter the API image, and both Python containers run as an unprivileged `pixelqueue` user.

## Frontend surfaces

The React client uses a shared authenticated shell with top navigation rather
than sidebar navigation. The main routes are:

- `/projects` - project list and project creation/deletion controls;
- `/projects/:projectId` - one project-scoped dashboard snapshot with truthful
  activity, next action, statistics, and image thumbnails;
- `/projects/:projectId/annotate` - upload, canvas annotation, autosave, and
  optional auto-labeling;
- `/projects/:projectId/review` - task queue, read-only review canvas,
  comments, and bulk decisions;
- `/projects/:projectId/exports` - COCO/YOLO export creation and job history.

The production frontend is built with Vite and served by FastAPI in the web
image (the separate Nginx host remains available for compatibility).
`VITE_API_URL` is empty by default, so browser calls are same-origin relative
paths; set it only for an intentionally split deployment. Radix UI primitives provide keyboard-accessible tabs,
menus, tooltips, scroll areas, and dialogs, while CSS transitions provide page
and component motion.

## Concurrency model

- Image rows are locked `FOR UPDATE` for every annotation write; two simultaneous saves produce one success and one 409.
- At most one autosave request is in flight per image in the client; edits during a request trigger one follow-up save at the returned revision. Successful saves clear localStorage drafts immediately; drafts with stale revisions are surfaced with conflict metadata for user resolution.
- Jobs are idempotent: completed jobs are not re-executed, delivery/redelivery cannot duplicate exports or auto-label writes. Database mode leases rows with `FOR UPDATE SKIP LOCKED`, heartbeats long work, and recovers expired leases.
- Transient infrastructure failures (Redis/MinIO/DB) retry with bounded backoff + jitter; validation and inference failures never retry. Database operations inside transient error handlers are wrapped in try-except to guarantee `TransientJobError` is always raised, even when the database is unreachable during error handling.
- Local uploads validate the `Content-Length` header before streaming to disk, rejecting oversized payloads early with HTTP 413.
