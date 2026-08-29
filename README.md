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
- Review queues, per-annotation decisions, bounded bulk review, audit logging,
  and revision-safe writes.
- COCO JSON and YOLO TXT exports containing only approved annotations from the
  current image revisions.
- Project-scoped SSE lifecycle events for auto-label and export jobs. Events
  are best-effort hints; the frontend re-fetches authoritative API state.
- Light Clean Violet React interface with project dashboard, annotation
  workspace, review queue, export history, responsive layout, and accessible
  Radix-based UI primitives.

## Architecture

~~~
Browser (React + Vite + Konva + Zustand)
        | REST / SSE with cookie sessions
        v
frontend (Nginx) ---> api (FastAPI + Alembic)
                         |       |       |
                         v       v       v
                    postgres   redis   minio
                         ^       |
                         |       v
                         +--- worker (Celery + in-process ML)
~~~

The Docker Compose stack contains six long-running services and one
short-lived initializer:

| Service | Responsibility |
| --- | --- |
| frontend | Serves the production Vite build through Nginx. |
| api | FastAPI REST/SSE API, authentication, authorization, uploads, job dispatch, and migrations. |
| worker | Celery auto-label and export tasks; ML inference runs in this process. |
| postgres | Authoritative users, projects, annotations, revisions, jobs, and audit state. |
| redis | Celery broker/result backend and best-effort project event bus. |
| minio | S3-compatible storage for images, model weights, and export archives. |
| minio-init | Creates and locks the configured MinIO bucket idempotently, then exits. |

There is no standalone ML service, bootstrap container, or database init-script
mount. The schema is managed only by Alembic, and demo data is created by the
one-off seed command below.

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

Use these credentials only in the local environment.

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

Open <http://localhost:5173>. The frontend defaults to
http://localhost:8000 for API requests. To use another API origin, set
VITE_API_URL before running Vite. This value is also baked into production
frontend builds, so set it at image-build time for a non-local deployment.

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
| Application | APP_ENV, LOG_LEVEL, FRONTEND_URL, CORS_ORIGIN |
| Database/queue | DATABASE_URL, REDIS_URL, CELERY_BROKER_URL, CELERY_RESULT_BACKEND |
| Object storage | MINIO_ENDPOINT, MINIO_PUBLIC_ENDPOINT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY, MINIO_BUCKET |
| Authentication | JWT_SECRET_KEY, token lifetimes, cookie names/paths, AUTH_COOKIE_* |
| Uploads | MAX_IMAGE_BYTES, ALLOWED_IMAGE_CONTENT_TYPES |
| Auto-labeling | DEFAULT_AUTO_LABEL_PROVIDER, AUTO_LABEL_FALLBACK |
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
- SSE is best-effort. Clients reconnect and re-fetch authoritative state.
- Compose does not include Prometheus, Flower, or a production reverse proxy;
  add those services as part of a deployment-specific operations layer.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Keep changes small, update the relevant
docs with configuration or behavior changes, run the focused tests plus the
appropriate full suite, and use Conventional Commits.

## License

[MIT](LICENSE)
