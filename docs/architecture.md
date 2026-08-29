# Architecture

## Services

The long-running runtime is six containers plus one short-lived initializer:

| Service | Image / build | Role |
|---|---|---|
| `frontend` | `frontend/` (Nginx) | Serves the React app (Vite build) on port 5173 (host loopback). |
| `api` | `api/` (FastAPI + uvicorn) | REST + SSE; owns auth, projects, annotations, uploads, job dispatch, audit. Runs `alembic upgrade head` on start. |
| `worker` | `worker/` (Celery) | Consumes `auto_label_image` and `export_dataset` tasks; runs ML inference in-process. |
| `postgres` | `postgres:16-alpine` | Authoritative application state. |
| `redis` | `redis:7-alpine` | Celery broker/result backend and per-project SSE pub/sub. |
| `minio` + `minio-init` | MinIO + mc | Object store for images, model weights, and export archives; `minio-init` creates the bucket idempotently. |

All host port bindings are loopback-only (`127.0.0.1`) for development. There is no ML microservice, no bootstrap container, and no database bootstrap mount — schema comes from Alembic, demo data from `python -m app.cli.seed`.

## Data ownership

- **PostgreSQL** owns users, auth sessions, projects, memberships, images metadata, tasks, annotations (full revision history), review actions, auto-label/export jobs, and audit logs.
- **MinIO** owns binary objects: original images, model weights, and generated export archives.
- **Redis** owns no irreplaceable business state. Celery tasks are durable in the broker; SSE is best-effort.

## Request/event flows

- **Sessions**: HTTP-only cookies (`pixelqueue_access`, `pixelqueue_refresh`). The frontend bootstraps with `/api/v1/me`; 401 responses trigger a single in-flight refresh (`POST /api/v1/auth/refresh`) shared by all concurrent requests.
- **Uploads**: client requests a presigned PUT (`POST .../images/presign-upload`) for a server-generated object key (`projects/{project_id}/images/{uuid}`), uploads directly to MinIO, then commits (`POST .../images/commit-upload`). The commit HEADs the object, enforces size, inspects magic bytes, decodes with Pillow under pixel limits, derives dimensions and checksum server-side, and inserts one image + one task (duplicate commits return the existing image).
- **Annotation saves**: `PUT /api/v1/images/{id}/annotations` with `expected_revision`. Writes go through the shared write service: row lock, authorization, revision check (409 on mismatch), insert-a-new-complete-revision, advance `image.annotation_revision`, transition the task, one audit record, commit, then a best-effort `annotations_saved` event.
- **Auto-label**: `POST .../images/{id}/auto-label` records a job (with `base_revision`) and dispatches it with the job UUID as the Celery task id. The worker decodes the image from MinIO under upload limits, resolves the job's model (`ml_models` row or the configured default), runs YOLO or the OpenCV fallback, applies predictions through the shared service (refusing to overwrite a newer revision), records provider/model version/count/timing, and publishes `auto_label_completed`/`auto_label_failed`.
- **Review**: per-annotation `POST /api/v1/annotations/{id}/review` and the bounded `POST /api/v1/annotations/bulk-review` both copy the complete current bundle, apply the selected status changes, advance the image revision once, and reject annotations from outdated revisions (409). The response contains new current-row IDs; clients re-fetch the bundle after each review.
- **Exports**: `POST /projects/{id}/exports` queues a job; the worker queries only approved annotations at each image's current revision, streams images to a temp dir, builds a ZIP, uploads it by file streaming, records summary counts, and publishes `export_completed`/`export_failed`.
- **SSE**: `GET /api/v1/events/stream?project_id=...` authorizes the caller against the project, then subscribes to the Redis channel `pixelqueue:project:{project_id}`. Events keep their names (`auto_label_*`, `annotations_saved`, `annotation_reviewed`, `export_*`, `image_committed`) and are hints: clients re-fetch state after receiving them.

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
- `/projects/:projectId` - client-aggregated dashboard statistics, activity,
  and image thumbnails;
- `/projects/:projectId/annotate` - upload, canvas annotation, autosave, and
  optional auto-labeling;
- `/projects/:projectId/review` - task queue, read-only review canvas,
  comments, and bulk decisions;
- `/projects/:projectId/exports` - COCO/YOLO export creation and job history.

The production frontend is built with Vite and served by Nginx. `VITE_API_URL`
is a build-time value; the default local value points at
`http://localhost:8000`. Radix UI primitives provide keyboard-accessible tabs,
menus, tooltips, scroll areas, and dialogs, while CSS transitions provide page
and component motion.

## Concurrency model

- Image rows are locked `FOR UPDATE` for every annotation write; two simultaneous saves produce one success and one 409.
- At most one autosave request is in flight per image in the client; edits during a request trigger one follow-up save at the returned revision.
- Jobs are idempotent: completed jobs are not re-executed, delivery/redelivery cannot duplicate exports or auto-label writes.
- Transient infrastructure failures (Redis/MinIO/DB) retry with bounded backoff + jitter; validation and inference failures never retry.
