# Decision: modular monolith deployment

**Status:** accepted and implemented incrementally on `implement/simplification-plan`.

**Context:** PixelQueue is one repository with shared models and services but
is deployed as seven Compose services (frontend, api, worker, redis, minio,
minio-init, postgres). The API and worker already share configuration,
database, models, services, events, and storage code, so the fragmentation is
packaging, not business domains. The full reasoning and phased work packages
live in [the modular monolith and UI/UX plan](../modular-monolith-ui-ux-plan.md).

**Decision:**

- Move to one application codebase (one Python package, one root build
  definition) with explicit internal boundaries: web routes -> module
  services -> domain models -> infrastructure ports.
- Deploy a standard profile of web + worker + postgres; web and worker share
  the same package and build targets, with heavy ML dependencies kept out of
  the web image.
- Add an optional compact profile (application with embedded supervised job
  runner + postgres) for demos and small installs; jobs never run on the
  FastAPI event loop.
- Serve the production React build from the FastAPI web runtime on one origin,
  with the SPA fallback limited to HTML-accepting GET requests.
- Preserve all current public URLs, API shapes, authorization, audit records,
  revision-conflict, idempotency, and export semantics during the migration.

**Consequences:**

- Operational surface drops from seven services to three (or two in compact
  mode) once Redis and MinIO become optional.
- Web and worker remain separate processes by default, so HTTP responsiveness
  is not coupled to inference work.
- Each cutover (storage, jobs, events, frontend serving) lands behind an
  adapter boundary with a configuration rollback to the previous adapter.
- Rollback at the deployment level retains the previous Compose file.
