# Changelog

All notable changes to the PixelQueue project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

## [1.4.0] - 2026-12-18

PixelQueue can now run on a single node with PostgreSQL and a local object
volume. The standard Celery, Redis, and MinIO deployment remains available.

**Upgrading from 1.3:** Back up PostgreSQL and test the Alembic upgrade on a
restored copy before updating your deployment. The new migrations stop if they
find duplicate image object keys or multiple tasks for one image. See the
[deployment guide](docs/deployment.md#migrations-and-backups) for the upgrade steps.

### Added
*   **Compact deployment**: The `compact` Compose profile serves the web app and runs PostgreSQL-backed jobs without Redis or MinIO. Set `LOCAL_STORAGE_URL_SECRET` before starting it.
*   **Annotation and review**: The redesigned workspace keeps revision history, surfaces conflicting drafts, and lets reviewers accept images with no objects as negative training samples.
*   **GitHub Actions CI Workflow**: Added `.github/workflows/ci.yml` with backend (Python 3.12, Ruff, pytest) and frontend (Node 20, Prettier, ESLint, Vitest, Vite build) jobs running on push and pull request.
*   **SSE Real-Time Sidebar Updates**: `useProjectImageTasks` now subscribes to project SSE events (`image_committed`, `resync_required`, `annotations_saved`) for live thumbnail refresh without page reload.
*   **Draft Conflict Surfacing**: `useAnnotationTask` now surfaces stale local drafts with `isConflict` and `serverRevision` metadata instead of silently discarding them, enabling the UI to offer merge/discard options.

### Fixed
*   **Test Boundary Mismatch**: Corrected `job_lease_seconds` test assertions from `ge=5` to `ge=30` to match the `Settings` model constraint.
*   **SSE Session Factory Injection**: `_fetch_event_page` and `_get_max_event_id` now accept an injectable session factory parameter, enabling test isolation via FastAPI `dependency_overrides`.
*   **SSE `resync_required` Stream Termination**: The SSE generator now terminates immediately after emitting `resync_required` instead of advancing the cursor and continuing to stream.
*   **Celery Transient Retry Resilience**: Wrapped database operations in `auto_label.py` and `export.py` transient error handlers with try-except so `TransientJobError` is always raised even when the database is unreachable.
*   **Keyboard Shortcut Case Sensitivity**: `Ctrl+Shift+Z` redo shortcut now works by normalizing key comparison with `toLowerCase()` and properly defining the `shiftMatch` variable.
*   **CSRF Cookie Parsing**: `getCookie` in `client.js` now uses `parts.length >= 2` instead of `=== 2` to handle environments with multiple cookies sharing a name prefix.
*   **Autosave Unmount Draft Cleanup**: `clearLocalDraft()` now executes before the `mountedRef.current` guard in `performSave`, preventing orphaned dirty drafts after successful unmount saves.
*   **Vite Empty Chunk Warning**: Converted `manualChunks` in `vite.config.js` from object-based to function-based approach, eliminating the `Generated an empty chunk: "react"` build warning.

### Security
*   **Production Seed Credential Hardening**: The demo seeder now requires explicit `SEED_ADMIN_PASSWORD`, `SEED_REVIEWER_PASSWORD`, and `SEED_ANNOTATOR_PASSWORD` environment variables in production mode. Auto-generated plaintext credential printing to stdout is disabled.
*   **Upload Content-Length Pre-Check**: `upload_local_object` now validates the `Content-Length` header before streaming to disk, rejecting oversized uploads early with HTTP 413.

### Changed
*   **Auto-labeling**: Inference now runs inside the worker instead of a separate ML service. FastAPI can serve the built frontend from the same origin as the API.
*   **ORM Index Declarations**: Added `__table_args__` with `Index` definitions to `JobQueue`, `ProjectEvent`, and `UploadIntent` models to match Alembic migrations 0006/0007/0008 and prevent `alembic revision --autogenerate` from generating spurious `DROP INDEX` statements.

---

## [1.3.0] - 2026-07-03

### Added
*   **Comprehensive Documentation Hub**: Added detailed setup guides, architecture manuals, data models, developer manuals (backend, frontend, worker), API version 1 references, and a central index inside the `/docs` directory.
*   **Contributing Guidelines**: Created a detailed instruction manual (`CONTRIBUTING.md`) for developer onboarding, branch naming conventions, coding standards, and conventional commits.

### Security
*   **CSRF Protection**: Added double-submit cookie middleware validations for session cookie authentication.
*   **Authentication Throttling**: Implemented rate-limiting, brute-force protection, and lockout policies on authentication endpoints.
*   **Metrics Endpoint Security**: Restricted access to the `/metrics` endpoint behind custom API token authorization.
*   **Database Credentials Enforcement**: Added verification to reject default MinIO credentials in production configuration.
*   **Git Tracking Cleanup**: Removed unneeded local caches, agent temporary files, and dot-directories from version control tracking.

### Performance
*   **Canvas Stage Memoization**: Optimized canvas workspace stage performance by memoizing rendering arrays using React `useMemo` and optimizing drawing events to minimize unnecessary React-Konva component reconciliations.
*   **State History Optimization**: Replaced deep copy procedures in Zustand undo-redo state history with $O(1)$ state references.
*   **Database Flush Reductions**: Avoided redundant `db.flush()` database roundtrips during `commit_upload` tasks and in the auto-label worker loop to improve write performance.

### Refactored
*   **Async OAuth Callback**: Converted Google OAuth callback logic to run asynchronously with connection pool sharing.

## [0.1.0] - 2026-07-02

### Added
*   **Decoupled Microservices Topology**: Configured standard Docker Compose deployment orchestrating 7 services (FastAPI API, Celery Worker, FastAPI ML Service, React Frontend, PostgreSQL, Redis, MinIO).
*   **Role-Based Access Control (RBAC)**: Implemented 3 project-specific member roles (`admin`, `reviewer`, `annotator`) enforced via FastAPI custom dependencies.
*   **Asynchronous AI Auto-Labeling**: Integrated PyTorch YOLOv8 segmentation and OpenCV fallback providers into background Celery workers.
*   **Interactive Annotation Canvas**: Built hardware-accelerated KonvaJS workspace stage supporting zoom, panning, polygon editing, and bounding box drawing.
*   **Dataset Exports Engine**: Implemented asynchronous converters compiling approved annotations into YOLO text annotations and COCO JSON format archives.
*   **Server-Sent Events stream**: Established unidirectional real-time push events to keep the frontend canvas and dashboards in sync with worker task states.
*   **CSRF Protection**: Added double-submit cookie middleware validations for session cookie authentication security.
