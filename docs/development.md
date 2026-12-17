# Development guide

This guide describes the supported development workflow for the current
PixelQueue layout. The root pyproject.toml owns Python dependencies; the
frontend owns its Node manifest and lockfile.

## Repository layout

~~~
api/        FastAPI application, Alembic migrations, and seed CLI
worker/     Celery entry point, tasks, ML providers, and dataset converters
frontend/   React + Vite + Konva + Zustand client
tests/api/  Live-stack API and security integration tests
tests/worker/ Worker geometry, inference, and execution tests
docs/       Operational guides, architecture notes, decisions, and design plan
scripts/    Dataset preparation, training, evaluation, model registration, and demo helpers
~~~

## First-time setup

1. Install Docker Desktop with Compose v2, Python 3.11+, and Node.js 20+.
2. Copy .env.example to .env.
3. Validate the Compose file:

   ~~~bash
   docker compose config --quiet
   ~~~

4. Build and start the complete stack:

   ~~~bash
   docker compose up -d --build
   ~~~

5. Confirm the API and services:

   ~~~bash
   docker compose ps
   ~~~

   PowerShell:

   ~~~powershell
   curl.exe http://localhost:8000/readyz
   ~~~

   macOS/Linux:

   ~~~bash
   curl http://localhost:8000/readyz
   ~~~

6. Seed local demo data if needed:

   ~~~bash
   docker compose run --rm api python -m app.cli.seed
   ~~~

See the root [README](../README.md) for the full PowerShell and
macOS/Linux walkthrough, URLs, demo credentials, and reset instructions.

## Frontend development

To run Vite on the host while the backend services remain in Docker:

~~~bash
docker compose stop frontend
docker compose up -d --build postgres redis minio minio-init api worker
cd frontend
npm ci
npm run dev
~~~

The client uses same-origin relative `/api` paths by default; Vite proxies them
to `http://localhost:8000` during local development. Set `VITE_API_URL` only
for an intentionally split frontend/API deployment.

Useful frontend checks from frontend/:

~~~bash
npm test
npm run lint
npm run format:check
npm run build
~~~

The frontend uses React JSX, Radix primitives, CVA variants, Sonner toasts,
Material Symbols, Konva, and Zustand. Keep page-level layout in pages/,
reusable visual pieces in components/, API calls in src/api/, and stateful
behavior in hooks/ or store/.

## Python environment

Create and activate a virtual environment, then install all runtime and test
groups through the wrapper file:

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

This installs .[api,worker,dev]. Keep API dependencies separate from heavy
worker ML dependencies when editing pyproject.toml; the API image must not pull
PyTorch or Ultralytics.

## Tests and quality checks

With Docker running, run the complete backend and worker suite:

~~~bash
python -m pytest tests/api tests/worker
~~~

The API integration tests target http://localhost:8000 by default. Set API_URL
when using another address. The worker tests and focused API tests can run
without the live stack:

~~~bash
python -m pytest tests/worker tests/api/test_config_validation.py tests/api/test_csrf.py tests/api/test_metrics_auth.py tests/api/test_rate_limit.py tests/api/test_google_oauth.py tests/api/test_events_parsing.py
~~~

Run static checks from the repository root:

~~~bash
python -m ruff check api worker tests
python -m compileall api worker
~~~

Before a frontend change, run:

~~~bash
cd frontend
npm run lint
npm test
npm run format:check
npm run build
~~~

## Running API or worker processes on the host

Docker is the least surprising way to run the complete system. If you run a
Python process on the host, start infrastructure first and use host-reachable
URLs (localhost) rather than the Compose service names (postgres, redis, and
minio). Keep APP_ENV=development for local placeholder credentials.

The API package is under api/; after installing the project editable through
tests/requirements.txt, run from the repository root:

~~~bash
python -m uvicorn app.main:app --app-dir api --reload --host 0.0.0.0 --port 8000
~~~

Run a local worker in a second terminal:

~~~bash
celery -A worker.worker_tasks:celery worker --loglevel=INFO --concurrency=1 --pool=solo --beat
~~~

These commands require compatible host-side environment values and the
database migrations to be applied. For normal development, the Docker API and
worker containers avoid that extra configuration.

## Database migrations

The API container applies alembic upgrade head before serving. Inspect or apply
migrations explicitly with:

~~~bash
docker compose exec api alembic -c api/alembic.ini current
docker compose exec api alembic -c api/alembic.ini upgrade head
~~~

To create a migration:

1. Change the SQLAlchemy model under api/app/models/.
2. Start the infrastructure and API container.
3. Generate a revision from the API container:

   ~~~bash
   docker compose exec api alembic revision --autogenerate -m "describe_change"
   ~~~

4. Review the generated SQL and edit the revision for indexes, data safety,
   idempotency, and downgrade behavior.
5. Apply and test it against a disposable database before using real data.

Migrations live in api/alembic/versions/. Do not add SQL files to a database
init directory; there is intentionally no db/migrations/ bootstrap path.

## Background jobs and ML changes

Register new Celery tasks in worker/tasks/ and import them from
worker/worker_tasks.py. API routes should dispatch through
create_and_dispatch_job in api/app/services/jobs.py so job IDs, audit rows,
broker failure handling, retries, and project events stay consistent.

Inference providers belong in worker/ml/. Keep provider reporting honest:
record the actual provider, model version, fallback flag, prediction count,
and whether the result was stale. The shared annotation service must reject an
auto-label result based on an outdated revision.

## Dataset and model scripts

After approved annotations exist, the optional workflow is:

~~~bash
python scripts/prepare_dataset.py
python scripts/train_yolo.py
python scripts/evaluate.py
python scripts/register_model.py
~~~

The scripts write generated artifacts under tmp/, which is local working data
and must not be committed. prepare_dataset.py uses approved annotations and
creates a deterministic train/validation split; register_model.py uploads the
artifact to MinIO and activates the corresponding database model row.

## Documentation and graph review

Update the relevant document when changing routes, settings, migrations,
services, jobs, or user-facing behavior. For changes to shared functions,
classes, or methods, run the repository's GitNexus impact analysis before
editing and the change analysis after the work. Treat an UNKNOWN result as
unresolved and confirm it with source search.

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) runs on push to `main` and
`implement/*` branches and on pull requests targeting `main`:

- **Backend job**: installs `.[api,worker,dev]`, runs `ruff check .`, and
  `pytest`.
- **Frontend job**: runs `npm ci`, `npm run format:check`, `npm run lint`,
  `npm test`, and `npm run build` from `frontend/`.

All checks must pass before merging. The CI workflow mirrors the local quality
gates described above.
