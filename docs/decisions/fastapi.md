# Decision: FastAPI for the API service

**Status:** adopted (supersedes the earlier Django evaluation).

**Context:** PixelQueue needed a small, typed, async-capable REST API with automatic OpenAPI output, cookie-based auth, SSE streaming, and easy integration with SQLAlchemy and Celery.

**Decision:** FastAPI + Pydantic v2 + SQLAlchemy 2 + Alembic. One `app/` package, route modules under `app/api/v1/`, schemas under `app/schemas/`, services under `app/services/`.

**Consequences:**

- `/openapi.json` is the canonical endpoint/schema reference; hand-maintained endpoint docs are intentionally avoided.
- Validation happens at the boundary (Pydantic) and authorization at the route/service layer (`require_project_role`).
- The API only *dispatches* jobs; heavy work (ML, exports) lives in the worker so the API image stays lean.
- Pydantic settings with production-mode validation reject insecure defaults.
