# PixelQueue

PixelQueue is a self-hosted collaborative image-annotation platform for small
vision teams. Upload images, draw bounding boxes or polygons, review work with
role-based permissions, and export approved annotations as COCO or YOLO data.

## Features

- Email/password authentication with HTTP-only cookie sessions, refresh-token
  rotation, CSRF protection, rate limiting, and optional Google OAuth.
- Projects with admin, reviewer, and annotator memberships.
- Multi-image uploads with server-side byte inspection, Pillow decoding limits,
  checksums, duplicate-commit protection, and server-generated object keys.
- Annotation of bounding boxes and polygons on a zoomable Konva canvas, with
  autosave, undo/redo, revision history, and explicit conflict handling.
- Optional YOLO segmentation auto-labeling in the Celery worker, with an
  explicitly reported OpenCV fallback.
- Support for negative training samples through explicit "No objects" declarations
  and direct task-level review decisions.
- Review queues, per-annotation decisions, bounded bulk review, audit logging,
  and revision-safe writes.
- COCO JSON and YOLO TXT exports containing only approved annotations from the
  current image revisions.
- Project-scoped SSE lifecycle events backed by a durable PostgreSQL outbox;
  the frontend re-fetches authoritative API state after every hint.
- Warm operations-desk React interface with an action-first dashboard,
  annotation workspace, review queue, export history, responsive layout, and
  accessible Radix-based UI primitives.

## Architecture

~~~
Browser (React + Vite + Konva + Zustand)
        | REST / resumable SSE with cookie sessions
        v
web (FastAPI + embedded Vite assets)
        |        |             |
        v        v             v
   postgres   optional Redis  optional MinIO/S3
        ^
        |
worker / database runner (in-process ML)
~~~

The default Compose stack contains six long-running compatibility services and
one short-lived initializer:

| Service | Responsibility |
| --- | --- |
| frontend | Compatibility host for the production Vite build through Nginx. |
| api | FastAPI REST/SSE API, authentication, authorization, uploads, job dispatch, and migrations. |
| worker | Celery auto-label and export tasks; ML inference runs in this process. |
| postgres | Authoritative users, projects, annotations, revisions, jobs, and audit state. |
| redis | Compatibility Celery broker/result backend and low-latency event fan-out. |
| minio | S3-compatible storage for images, model weights, and export archives. |
| minio-init | Creates and locks the configured MinIO bucket idempotently, then exits. |

The default Compose stack keeps Redis, MinIO, and a separate frontend for a
low-risk compatibility deployment. The `compact` profile serves the SPA from
FastAPI, stores objects on a mounted local volume, and leases jobs from
PostgreSQL without Redis. There is no standalone ML service, bootstrap
container, or database init-script mount. The schema is managed only by
Alembic, and demo data is created by the one-off seed command below.

## Run the project with Docker

This is the supported end-to-end local workflow. It runs the API, worker,
frontend, database, queue, and object store together.

### Prerequisites

- Git.
- Docker Desktop (or Docker Engine) with Docker Compose v2.
- Node.js 20+ only if you will run the frontend outside its container.
- Python 3.11+ only if you will run tests or project scripts on the host.

### Step 1: Clone and enter the repository

~~~bash
git clone <repository-url>
cd PixelQueue
~~~

If the repository is already checked out, run all remaining commands from its
root directory.

### Step 2: Create the local environment file

PowerShell:

~~~powershell
Copy-Item .env.example .env
~~~

macOS/Linux:

~~~bash
cp .env.example .env
~~~

The example values are suitable for local development only. Do not use the
default passwords or placeholder JWT secret in a shared or production
environment. Google OAuth is optional; leave its variables empty to disable it.

For a single-node compact deployment, set `LOCAL_STORAGE_URL_SECRET` and run
`docker compose --profile compact up -d --build postgres compact`. The compact
service listens on `COMPACT_PORT` (8010 by default) and persists objects in the
`compact_objects` volume. Local storage is rejected when `DEPLOYMENT_MODE=multi`.

### Step 3: Validate the Compose configuration

~~~bash
docker compose config --quiet
~~~

This catches malformed YAML and missing environment substitutions before any
container is started.

### Step 4: Build and start the complete stack

~~~bash
docker compose up -d --build
~~~

The first worker build can take longer because it installs the pinned CPU-only
PyTorch and headless Ultralytics dependencies. The API runs
alembic upgrade head before it starts serving requests.

### Step 5: Confirm that services are healthy

~~~bash
docker compose ps
~~~

Check the API readiness endpoint:

PowerShell:

~~~powershell
curl.exe http://localhost:8000/readyz
~~~

macOS/Linux:

~~~bash
curl http://localhost:8000/readyz
~~~

Expected response:

~~~json
{"ok":true}
~~~

The frontend container waits for the API health check. If a service is still
starting, wait a few seconds and run docker compose ps again.

### Step 6: Seed demo users and a project (optional)

~~~bash
docker compose run --rm api python -m app.cli.seed
~~~

The command is idempotent. It creates the following local demo accounts and a
Demo Annotation Project:

| Role | Email | Password |
| --- | --- | --- |
| Global/project admin | admin@example.com | admin123 |
| Reviewer | reviewer@example.com | reviewer123 |
| Annotator | annotator@example.com | annotator123 |

Use these credentials only in the local environment. The seeder never prints passwords.

**Production seeding:** When `APP_ENV=production`, the seeder requires explicit
password environment variables and refuses to auto-generate or print credentials
to stdout. Set `SEED_ADMIN_PASSWORD`, `SEED_REVIEWER_PASSWORD`, and
`SEED_ANNOTATOR_PASSWORD` before running the seeder in production. The seeder
will not run in production at all unless `ALLOW_PRODUCTION_SEED=true` is also
set.

### Step 7: Open the application

| Surface | URL |
| --- | --- |
| PixelQueue | <http://localhost:5173> |
| FastAPI Swagger UI | <http://localhost:8000/docs> |
| FastAPI ReDoc | <http://localhost:8000/redoc> |
| OpenAPI JSON | <http://localhost:8000/openapi.json> |
| MinIO console | <http://localhost:9001> |

Sign in, open the seeded project, upload images from the annotation page, draw
or edit annotations, send work through review, approve annotations, and create
an export. The main application routes are:

~~~
/login
/register
/projects
/projects/:projectId
/projects/:projectId/annotate
/projects/:projectId/review
/projects/:projectId/exports
~~~

### Step 8: Stop or reset the local stack

Stop containers while preserving database and object-store volumes:

~~~bash
docker compose down
~~~

Start them again without rebuilding:

~~~bash
docker compose up -d
~~~

To permanently remove local database and MinIO data, use the following only
when you intend to reset the environment:

~~~bash
docker compose down -v
~~~

## Step-by-step user guide

This guide walks you through the end-to-end workflow of creating and completing an annotation project in PixelQueue, from onboarding to exporting a trained dataset.

### 1. Sign in and understand roles

PixelQueue implements role-based access control with three distinct project roles:

| Role | Permissions | Typical user |
| --- | --- | --- |
| **Admin** | Create/delete projects, manage members, upload images, annotate, review, and export. | Project leads, ML engineers |
| **Reviewer** | View images, review annotations (approve/reject), bulk review, approve negative samples, and export datasets. | Senior annotators, QA leads |
| **Annotator** | View assigned images, draw bounding boxes & polygons, run auto-labeling, declare "No objects", and submit tasks. | Data annotators |

1. Open `http://localhost:5173/login` in your browser.
2. Sign in with the seeded credentials:
   - **Admin**: `admin@example.com` / `admin123`
   - **Reviewer**: `reviewer@example.com` / `reviewer123`
   - **Annotator**: `annotator@example.com` / `annotator123`
3. Or click **Register** to create a new personal account. Sessions use secure HTTP-only cookies with automatic refresh.

### 2. Create a project

1. Navigate to the **Projects** page (`/projects`).
2. Click **New Project** in the upper right.
3. Provide a **Project Name** (e.g. `Robotics Object Detection`) and an optional **Description**.
4. Click **Create Project**.
5. You will land on the project's **Overview Dashboard** (`/projects/:projectId`), showing live completion rates, in-review task queues, approved counts, and recent activity logs.

### 3. Upload dataset images

1. In the top navigation bar, select **Annotate** (`/projects/:projectId/annotate`).
2. In the bottom action bar, click **Upload photos** (or drag and drop image files directly onto the canvas area).
3. Select your image files (`.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp`, `.gif`, `.tiff`).
4. **Validation pipeline**:
   - PixelQueue acquires a signed upload intent contract enforcing a maximum byte limit.
   - The server inspects raw magic bytes (preventing spoofed extensions) and decodes via Pillow with decompression-bomb guards (max 12,000 px side, max 40M pixels).
   - Dimensions and a SHA-256 checksum are derived server-side.
   - Duplicate image uploads within the same project return the existing task idempotently.
5. Once uploaded, the first image immediately opens on the interactive canvas.

### 4. Annotate images on the canvas

The annotation workspace provides a high-performance Konva canvas with pan, zoom, and drawing tools:

- **Bounding Box (`B`)**: Click and drag to create a rectangular bounding box around target objects.
- **Polygon (`P`)**: Click sequentially around irregular shapes to place vertices; click the starting vertex (or double-click) to close the polygon.
- **Select / Move (`V`)**: Click any existing annotation to select it, then drag a box or polygon to reposition it. Geometry remains normalized and bounded on every write.
- **Pan & Zoom**:
  - Hold `Spacebar` and drag with the mouse to pan smoothly across the canvas.
  - Use the mouse scroll wheel to zoom in and out.
- **Category Labels**: With an annotation selected, choose or type a category label in the right-hand Inspector panel.
- **Undo / Redo**: Press `Ctrl+Z` (or `Cmd+Z`) to undo edits; press `Ctrl+Y` (`Cmd+Shift+Z`) to redo.
- **Autosave & Conflict Safety**:
  - Edits are automatically saved in the background with serialized atomic requests.
  - If a network issue or concurrent edit occurs, a non-destructive conflict banner appears offering **Reload** (pull server snapshot) or **Replace** (force your local revision).
- **Declaring "No Objects" (Negative Samples)**:
  - If an image contains none of the target classes (e.g. empty background or distractor images necessary for training model precision), click the **No objects** button in the bottom action bar.
  - This marks the task with `no_objects: true`, records a clean revision snapshot, transitions the task to `in_review`, and loads the next image.

### 5. AI-assisted auto-labeling

1. To generate candidate annotations automatically, click the **Auto-label** button in the bottom action bar.
2. The job is queued asynchronously for the worker:
   - If configured with YOLO model weights, Ultralytics instance segmentation generates polygon predictions (or boxes for detection-only weights).
   - Provider failures are visible by default (`AUTO_LABEL_FALLBACK=false`). Set `AUTO_LABEL_FALLBACK=true` only when the lower-confidence OpenCV contour fallback is acceptable; results report `provider: "cv_fallback"`.
3. **Stale Protection**: If you edit annotations manually while the auto-label job is running, the worker detects the revision change and safely discards its predictions so your manual edits are never overwritten.
4. Auto-labeled annotations appear on the canvas ready for your review and adjustments.

### 6. Review annotations and tasks

Reviewers ensure dataset quality by approving or rejecting annotations before export:

1. Click **Review** in the top navigation (`/projects/:projectId/review`).
2. The review queue lists all tasks awaiting QA (`in_review` status).
3. Select any task to inspect its annotations on the read-only review stage.
4. **Individual Decisions**: Select an annotation, leave an optional feedback comment, and click **Approve** or **Reject**.
5. **Bulk Review**: Click **Approve All** or **Reject All** to batch-approve or batch-reject every annotation on the image at once.
6. **Task-Level Decisions for Negative Samples**:
   - For images with zero annotations (including those declared with "No objects"), direct **Approve task** and **Reject task** buttons are displayed.
   - Approving transitions the task to `done` and captures a complete revision snapshot. Rejecting resets the task to `in_progress` and unassigns it for re-annotation.
7. Upon review, the queue automatically advances to the next pending image.

### 7. Export datasets for model training

1. Click **Exports** in the top navigation (`/projects/:projectId/exports`).
2. Click **New Export** and choose your target format:
   - **COCO JSON**: Standard COCO segmentation and bounding-box format containing `images`, `annotations`, `categories`, and license info.
   - **YOLO TXT**: Polygon coordinate format normalized `[0, 1]` per class, accompanied by a `dataset.yaml` definition file ready for YOLOv8/v11 training.
3. **Integrity Guarantee**: Exports strictly include **approved** annotations belonging to each image's latest revision. Unreviewed drafts and rejected annotations are excluded.
4. The background export worker generates a `.zip` archive via streaming downloads to minimize memory usage.
5. When the job completes, click **Download** to save the archive to your machine.

### 8. Team collaboration and audit trail

1. On the project dashboard (`/projects/:projectId`), open the **Team** panel.
2. Invite registered team members by email and assign their project role (`Admin`, `Reviewer`, or `Annotator`).
3. Inspect the **Audit Log** for an immutable, chronological record of all project events: uploads, annotation saves, auto-labeling runs, review decisions, and dataset exports.

## Frontend development outside Docker

Keep the API, worker, PostgreSQL, Redis, and MinIO in Docker, and run only the
Vite development server on the host:

~~~bash
docker compose stop frontend
docker compose up -d --build postgres redis minio minio-init api worker
cd frontend
npm ci
npm run dev
~~~

Open <http://localhost:5173>. The frontend uses relative `/api` requests and
the Vite proxy forwards them to http://localhost:8000 during development. To
use another API origin, set VITE_API_URL before running Vite. This value is
also baked into production frontend builds, so set it at image-build time for
a deliberately split deployment.

From frontend/, the available scripts are:

~~~bash
npm run dev          # Vite development server
npm run build        # Production bundle
npm run preview      # Preview the production bundle
npm test             # Vitest test run
npm run test:watch   # Interactive Vitest run
npm run lint         # ESLint
npm run format       # Prettier write
npm run format:check # Prettier check
~~~

## Host-side Python setup and tests

The root pyproject.toml is the single source of truth for Python runtime and
development dependencies. tests/requirements.txt is a convenience wrapper
that installs the api, worker, and dev groups together.

PowerShell:

~~~powershell
python -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r tests/requirements.txt
~~~

macOS/Linux:

~~~bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r tests/requirements.txt
~~~

With the Docker stack running, execute the complete backend and worker suite:

~~~bash
python -m pytest tests/api tests/worker
~~~

The API tests use http://localhost:8000 by default. Override it when the API
is hosted elsewhere:

~~~powershell
$env:API_URL = "http://localhost:8000"
python -m pytest tests/api tests/worker
~~~

Run the non-live checks individually when the infrastructure stack is not
available:

~~~bash
python -m pytest tests/worker tests/api/test_config_validation.py tests/api/test_csrf.py tests/api/test_metrics_auth.py tests/api/test_rate_limit.py tests/api/test_google_oauth.py tests/api/test_events_parsing.py
python -m ruff check api worker tests
python -m compileall api worker
~~~

## Configuration

.env.example documents every Compose variable. The most important groups are:

| Group | Variables |
| --- | --- |
| Application | APP_ENV, LOG_LEVEL, FRONTEND_URL, CORS_ORIGIN, TRUSTED_PROXY_IPS |
| Database/queue | DATABASE_URL, JOB_BACKEND, EVENT_BACKEND, REDIS_URL, CELERY_BROKER_URL, CELERY_RESULT_BACKEND |
| Object storage | STORAGE_BACKEND, LOCAL_STORAGE_ROOT, LOCAL_STORAGE_URL_SECRET, MINIO_ENDPOINT, MINIO_PUBLIC_ENDPOINT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY, MINIO_BUCKET |
| Authentication | JWT_SECRET_KEY, token lifetimes, cookie names/paths, AUTH_COOKIE_* |
| Uploads | MAX_IMAGE_BYTES, ALLOWED_IMAGE_CONTENT_TYPES |
| Auto-labeling | DEFAULT_AUTO_LABEL_PROVIDER, AUTO_LABEL_FALLBACK |
| Seeding | SEED_ADMIN_PASSWORD, SEED_REVIEWER_PASSWORD, SEED_ANNOTATOR_PASSWORD, ALLOW_PRODUCTION_SEED |
| Frontend | VITE_API_URL, FRONTEND_PORT |
| Optional OAuth | GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI |

For production, set APP_ENV=production, use a randomly generated JWT_SECRET_KEY,
set AUTH_COOKIE_SECURE=true, use explicit HTTPS CORS origins, replace default
MinIO credentials, and configure a browser-reachable MINIO_PUBLIC_ENDPOINT. The
API rejects insecure production settings during startup.

## Documentation map

- [Development guide](docs/development.md): contributor setup, migrations,
  frontend workflow, tests, and dependency maintenance.
- [Deployment guide](docs/deployment.md): Compose operations, production
  configuration, migrations, monitoring, and failure handling.
- [Architecture](docs/architecture.md): service boundaries, data ownership,
  request flows, and concurrency model.
- [Authentication and RBAC](docs/authentication-and-rbac.md): sessions, CSRF,
  roles, OAuth, and audit logging.
- [Annotations and concurrency](docs/annotations-and-concurrency.md): revision
  storage, conflict handling, uploads, and autosave.
- [Async jobs and ML](docs/async-jobs-and-ml.md): Celery execution, inference,
  exports, and SSE events.
- [Modular monolith and UI/UX plan](docs/modular-monolith-ui-ux-plan.md): phased
  architecture consolidation, interface redesign, risk controls, and gates.
- [Architecture decisions](docs/decisions/): the accepted FastAPI, Celery,
  MinIO, and in-worker inference decisions.

The OpenAPI schema at /openapi.json is the canonical API endpoint and schema
reference; hand-maintained endpoint lists are intentionally not duplicated.

## Security notes

- Never commit .env, credentials, model weights, or generated datasets.
- Sessions use HTTP-only cookies; unsafe cookie-authenticated requests require
  the matching CSRF token.
- Upload validation is byte-based and applies the same decode limits in the
  API and worker.
- Project authorization is enforced by the backend, not only by hidden UI
  controls.
- Redis is a broker/event bus, not irreplaceable business storage.

## Known limitations

- Exports include only approved annotations from each image's current revision.
- YOLO inference requires the worker's Ultralytics package and model weights;
  when enabled, the OpenCV provider is an explicit fallback rather than a
  mislabeled YOLO result.
- SSE events are durable in the PostgreSQL outbox. Fresh connections begin at
  the current high-water mark without historical replay. Reconnecting clients
  replay missed events up to a ceiling of 5,000 events via `Last-Event-ID` or
  the `since_id` query parameter; connections with gaps exceeding 5,000 events
  receive a `resync_required` event and the stream terminates, prompting a
  full-state refetch before reconnection.
- Compose does not include Prometheus, Flower, or a production reverse proxy;
  add those services as part of a deployment-specific operations layer.

## Continuous integration

Push and pull-request changes are verified by GitHub Actions (`.github/workflows/ci.yml`):

- **Backend**: Python 3.12, Ruff lint, pytest.
- **Frontend**: Node 20, Prettier format check, ESLint, Vitest, Vite production build.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Keep changes small, update the relevant
docs with configuration or behavior changes, run the focused tests plus the
appropriate full suite, and use Conventional Commits.

## License

[MIT](LICENSE)
