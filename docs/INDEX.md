# Documentation index

PixelQueue keeps the root README as the quick-start entry point and uses the
following focused guides for deeper workflows.

## Start here

- [README](../README.md) - step-by-step Docker setup, URLs, demo credentials,
  frontend-local development, tests, configuration, and reset behavior.
- [Contributing](../CONTRIBUTING.md) - coding standards, endpoint/task workflow,
  frontend expectations, documentation requirements, and review checks.

## System design

- [Architecture](architecture.md) - service boundaries, data ownership,
  request/event flows, frontend surfaces, dependencies, and concurrency.
- [Authentication and RBAC](authentication-and-rbac.md) - sessions, CSRF,
  OAuth, roles, and audit logging.
- [Annotations and concurrency](annotations-and-concurrency.md) - revision
  history, conflict-safe saves, uploads, and autosave.
- [Async jobs and ML](async-jobs-and-ml.md) - Celery jobs, in-worker inference,
  exports, retries, and SSE.
- [Decisions](decisions/) - accepted FastAPI, Celery/Redis, MinIO, and in-worker
  inference decisions.
- [Modular monolith and UI/UX plan](modular-monolith-ui-ux-plan.md) - phased
  architecture consolidation, interface redesign, risk controls, and gates.

## Operations and development

- [Development guide](development.md) - local workflows, migrations, testing,
  dependency maintenance, and dataset/model scripts.
- [Deployment guide](deployment.md) - Compose topology, production
  configuration, backups, health checks, metrics, logs, and failure handling.
- [Verification record](test-baseline.md) - current test, build, accessibility,
  security-scan, and runtime verification results.

The OpenAPI schema served at /openapi.json is the canonical API reference.
The old hand-maintained endpoint pages were removed when the API and runtime
topology were consolidated; use the generated schema for exact request and
response contracts.
