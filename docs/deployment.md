# Deployment and operations

PixelQueue ships as a Docker Compose application for local and single-host
deployments. Adapt the Compose file to the target platform when adding a
managed database, managed object storage, a reverse proxy, or horizontal
worker scaling.

## Compose services

~~~
api  frontend  minio  minio-init  postgres  redis  worker
~~~

There are six long-running compatibility services and one initializer. The
optional `compact` profile runs one application container plus PostgreSQL:

- postgres:16-alpine stores authoritative application state.
- redis:7-alpine is the Celery broker/result backend and project SSE bus.
- minio stores images, model weights, and export archives.
- minio-init creates the configured bucket idempotently and then exits.
- api serves FastAPI REST/SSE endpoints and runs Alembic migrations on start.
- worker runs Celery auto-label and export tasks with in-process ML.
- frontend serves the Vite production build through Nginx and proxies API/SSE
  paths when those paths are used by the browser.
- compact (profile): FastAPI serves the Vite build, leases PostgreSQL jobs, and
  stores objects in the `compact_objects` volume. It does not depend on Redis,
  MinIO, or the separate frontend service.

The development Compose ports bind to 127.0.0.1:

| Surface | Default port |
| --- | ---: |
| PostgreSQL | 5432 |
| Redis | 6379 |
| MinIO API | 9000 |
| MinIO console | 9001 |
| FastAPI | 8000 |
| Frontend | 5173 |

The worker metrics server defaults to port 9101 inside the worker container;
the current Compose file does not publish that port to the host. Add a
protected scrape path or a deployment-specific metrics service before exposing
it outside the private network.

## Local deployment

From the repository root:

~~~bash
cp .env.example .env
docker compose config --quiet
docker compose up -d --build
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

Seed demo data only when needed:

~~~bash
docker compose run --rm api python -m app.cli.seed
~~~

The API and frontend are available at http://localhost:8000 and
http://localhost:5173. See the root [README](../README.md) for the complete
first-run sequence, credentials, frontend-local workflow, and data-reset
warning.

### Compact single-node profile

Use the compact profile when one process family should own the local object
volume:

~~~bash
docker compose --profile compact up -d --build postgres compact
curl http://localhost:8010/readyz
~~~

Set a non-placeholder `LOCAL_STORAGE_URL_SECRET` before sharing the service.
Set `COMPACT_PUBLIC_BASE_URL` to the externally reachable origin when the
service is not accessed at `http://localhost:8010`; signed local upload and
download targets use this value.
The profile sets `STORAGE_BACKEND=local`, `JOB_BACKEND=database`, and
`EVENT_BACKEND=database`; `DEPLOYMENT_MODE=multi` is rejected by configuration.

## Production configuration

Use a deployment-specific secret store rather than committing .env. At a
minimum:

- set APP_ENV=production;
- replace JWT_SECRET_KEY with a high-entropy secret;
- set AUTH_COOKIE_SECURE=true and serve the app through HTTPS;
- set explicit browser origins in CORS_ORIGIN (never *);
- if a reverse proxy sets client-IP headers, set TRUSTED_PROXY_IPS to its
  explicit IP/CIDR range; production otherwise uses the direct peer address
  for rate limiting;
- when `STORAGE_BACKEND=minio`, replace default MinIO access and secret keys
  and set `MINIO_PUBLIC_ENDPOINT` to the HTTPS endpoint reachable by browsers
  for presigned upload/download URLs;
- when running the demo seeder, set `SEED_ADMIN_PASSWORD`,
  `SEED_REVIEWER_PASSWORD`, and `SEED_ANNOTATOR_PASSWORD` to strong unique
  values and set `ALLOW_PRODUCTION_SEED=true`. With Compose, export these
  four variables and pass them by name using `docker compose run --rm
  -e ALLOW_PRODUCTION_SEED -e SEED_ADMIN_PASSWORD -e SEED_REVIEWER_PASSWORD
  -e SEED_ANNOTATOR_PASSWORD api python -m app.cli.seed`. Passwords are
  never printed;
- leave `VITE_API_URL` empty when FastAPI serves the SPA from the same origin;
- use durable, backed-up PostgreSQL and object volumes (`compact_objects` for
  local mode);
- place API, frontend, MinIO, and metrics behind the required network controls;
- provide a real reverse proxy/TLS termination layer because Compose does not
  include one.

Production settings validation rejects placeholder JWT secrets, insecure
cookies, wildcard CORS, and default credentials for the selected storage
backend.

## Migrations and backups

The API image runs:

~~~
alembic -c api/alembic.ini upgrade head
~~~

before starting Uvicorn. Alembic is the only schema-management path; there is
no database init-script mount. Before upgrading a database containing real
data:

1. take a pg_dump backup;
2. restore it into a scratch database;
3. run alembic upgrade head against the scratch copy;
4. verify annotation revision history, current-row queries, jobs, and audit
   rows;
5. apply the migration during a controlled deployment window.

Useful inspection commands are:

~~~bash
docker compose exec api alembic -c api/alembic.ini current
docker compose exec api alembic -c api/alembic.ini history
docker compose exec api alembic -c api/alembic.ini upgrade head
~~~

The current head is revision `20260902_0009` (`auto_label_integrity`),
following `20260830_0008` (`idx_job_queue_expired_lease`),
`20260830_0007` (`upload_intents` and `images.mime_type`), and
`20260830_0006` (job queue and project-event outbox).

## Health, metrics, and logs

- /healthz is a lightweight liveness endpoint.
- /readyz checks PostgreSQL and the configured storage backend and is used by
  the API healthcheck.
- /metrics is admin-authenticated and exposes API Prometheus metrics.
- The worker serves Prometheus metrics on its internal WORKER_METRICS_PORT
  (default 9101).
- docker compose logs --no-color api worker frontend is the primary local
  runtime log command.

Compose does not include Prometheus, Grafana, Flower, an external alerting
system, or log retention. Add them in the deployment environment as needed.

## Failure handling

| Symptom | Likely cause and response |
| --- | --- |
| Job creation returns 503 with dispatch_failed | Celery broker unavailable while `JOB_BACKEND=celery`. Restore Redis and retry; the API marks the known failed dispatch instead of leaving a false queued job. |
| Export fails with an S3 error category | MinIO is unavailable or the object is missing. Check bucket access and object retention, then retry. |
| Auto-label fails with fallback disabled | YOLO inference failed and AUTO_LABEL_FALLBACK=false; inspect the worker error and either repair model/runtime inputs or enable the explicit fallback. |
| Completed auto-label reports applied: false, stale: true | Manual work changed the image while inference ran. This is an intentional conflict-safe outcome. |
| SSE disconnects | The frontend reconnects with `Last-Event-ID`; retained outbox rows replay, then authoritative project state is re-fetched. |
| Frontend shows an API/network error | Check VITE_API_URL, CORS_ORIGIN, browser reachability of the API, and the Nginx/API logs. |

## Scaling notes

- PostgreSQL and MinIO are stateful and require persistent storage and backup
  procedures.
- Redis may be restarted without losing authoritative annotation, queue, or
  outbox state when the database adapters are enabled. Celery/Redis remains a
  rollback path during migration.
- Worker tasks use late acknowledgements, a prefetch multiplier of one,
  idempotent job rows, and bounded retries. Scale workers only after sizing CPU
  and memory for the ML provider.
- Keep the worker and API on the same compatible migration version; the API
  applies migrations before serving, while the worker relies on the shared
  schema.
