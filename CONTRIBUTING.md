# Contributing to PixelQueue

Thank you for contributing. PixelQueue is a FastAPI API, a Celery worker with
in-process ML inference, and a React/Vite frontend. Keep changes focused,
reviewable, and documented when they alter behavior or operations.

## Project structure

~~~
api/             FastAPI routes, services, models, schemas, and Alembic migrations
frontend/        React/Vite client, UI components, hooks, and tests
worker/          Celery entry point, tasks, ML providers, and converters
tests/           API integration, security, worker, and geometry tests
docs/            Operational guides, architecture, decisions, and design plan
pyproject.toml   Single source of truth for Python dependency groups and Ruff
docker-compose.yml  Local runtime topology
~~~

## Before you start

Follow the [development guide](docs/development.md) or the step-by-step
[README setup](README.md#run-the-project-with-docker). The normal workflow is:

~~~bash
docker compose up -d --build
docker compose run --rm api python -m app.cli.seed
~~~

## Branches and commits

Use descriptive branch names such as:

- feat/short-feature-name
- fix/short-bug-name
- chore/short-maintenance-name

Use [Conventional Commits](https://www.conventionalcommits.org/), for example:

~~~text
feat(api): add project export filter
fix(canvas): preserve draft after revision conflict
chore(docs): document local worker setup
~~~

## Coding standards

Python settings live in pyproject.toml. Run:

~~~bash
python -m ruff check api worker tests
python -m compileall api worker
~~~

Frontend settings live in frontend/. Run:

~~~bash
cd frontend
npm run lint
npm test
npm run format:check
npm run build
~~~

Use the existing shared UI primitives and utilities before adding new variants.
Keep page-specific orchestration in pages, reusable visuals in components, API
calls in src/api/, and asynchronous behavior in hooks or stores.

## Adding an API endpoint

1. Confirm the route, response, authorization, and error behavior.
2. Add or update SQLAlchemy models only when persistence is required.
3. Create an Alembic migration for schema changes; never rely on a database
   init-script mount.
4. Add Pydantic request/response schemas.
5. Add the route under api/app/api/v1/ and register it in the router.
6. Enforce authentication and project roles in the backend. UI visibility is
   only a usability feature, not a security boundary.
7. Add API tests covering success, authorization, validation, and conflict
   behavior.
8. Update the relevant docs and verify /openapi.json.

## Adding a Celery task

1. Add the task under worker/tasks/ and register its import in
   worker/worker_tasks.py.
2. Dispatch from the API through create_and_dispatch_job in
   api/app/services/jobs.py.
3. Use the database job UUID as the Celery task ID and preserve idempotency.
4. Classify transient infrastructure errors separately from validation or
   inference errors; only transient failures should retry.
5. Publish project-scoped lifecycle events after authoritative state changes.
6. Add worker execution tests and a live API test when the task has an API
   trigger.

## Frontend changes

The current interface is the light Clean Violet design described in
[docs/frontend-redesign-plan.md](docs/frontend-redesign-plan.md). Preserve:

- accessible labels, focus states, keyboard operation, and dialog focus
  restoration;
- the top navigation and three-zone annotation/review workspace;
- Sonner feedback for asynchronous user-visible outcomes;
- revision-conflict behavior that preserves local drafts;
- responsive layouts for narrow screens.

Do not add Framer Motion, a command palette, a dark-mode token system, or a new
icon library without an explicit design decision.

## Documentation requirements

Update documentation when changing:

- environment variables, ports, Compose services, or deployment assumptions;
- API routes, response contracts, authentication, roles, or security behavior;
- migrations, data ownership, jobs, ML providers, exports, or SSE events;
- frontend routes, major workflows, or user-visible interaction behavior.

The root README is the entry point. Keep detailed operational and architectural
material in docs/ and keep the OpenAPI document as the canonical endpoint
reference.

## Graph and review checks

For changes to shared functions, classes, or methods, run GitNexus impact
analysis before editing. Treat UNKNOWN as unresolved and confirm callers with
source search. After implementation, run the GitNexus change analysis before
committing. The graph is a review aid; tests and direct source review remain
required, especially when the graph reports truncation or cross-language gaps.

## Pull request checklist

- [ ] Scope and branch are correct; unrelated worktree changes are excluded.
- [ ] API/worker tests pass, including live-stack tests when applicable.
- [ ] Frontend tests, lint, formatting, and production build pass when UI code changed.
- [ ] Ruff and Python compilation pass when Python code changed.
- [ ] Migrations were reviewed and exercised against a disposable database.
- [ ] Security, authorization, conflict, and failure paths have tests.
- [ ] README or relevant docs were updated for behavior/configuration changes.
- [ ] No secrets, generated datasets, model artifacts, debug code, or mock data
  were added unintentionally.
