# PixelQueue Simplification and Product Hardening Plan

Status: Proposed  
Audience: Coding agent implementing the work incrementally  
Repository baseline: `main` at `a1d7d21` when this plan was written  
Primary goal: Make PixelQueue easier to understand, operate, demonstrate, and maintain without removing any user-facing feature.

## 1. Agent operating contract

Follow this document in order. Do not combine high-risk phases merely to reduce the number of commits.

### Required behaviour

1. Inspect the relevant current files before editing them.
2. Preserve unrelated user changes and do not rewrite files outside the active phase.
3. Keep every user-facing feature listed in the feature-parity contract below.
4. Prefer deletion, consolidation, and reuse over new abstractions or dependencies.
5. Keep FastAPI, PostgreSQL, Redis, Celery, MinIO, React, Konva, and Zustand.
6. Keep the backend authoritative for authentication, authorization, dimensions, revisions, review state, and export eligibility.
7. Make one logical commit per phase or independently reversible sub-phase.
8. Run the phase-specific validation before moving to the next phase.
9. Update documentation in the same phase as the behaviour it describes.
10. If a migration cannot preserve existing data safely, stop and document the blocker instead of dropping data.

### Do not add

- Kafka or another broker.
- MongoDB or another database.
- Kubernetes, a service mesh, or Terraform.
- Redux or TanStack Query.
- A transactional outbox in this iteration.
- Redis Streams in this iteration.
- An upload-session table in this iteration.
- A new generic repository layer over SQLAlchemy.
- A new design-system dependency unless an existing dependency cannot meet an accessibility requirement.
- New microservices.

### Scope rule

An internal component may be removed if its user-visible capability remains available. For example, the standalone ML HTTP service may be removed because auto-labeling remains available through the Celery worker.

## 2. Feature-parity contract

All of the following must still work after the final phase:

### Authentication and security

- Email/password registration.
- Email/password login.
- Google OAuth login when configured.
- HTTP-only access and refresh cookies.
- Automatic access-token refresh.
- Refresh-session rotation and revocation.
- Logout.
- CSRF protection for unsafe cookie-authenticated requests.
- Login rate limiting.
- Global and project-level roles.
- Object-level project isolation.
- Audit logging for security-relevant mutations.

### Project workflow

- List projects visible to the current user.
- Create a project.
- Delete a project with authorization.
- List project members.
- Search users by email.
- Add a member or update a member role.
- Navigate between annotation, review, and exports for a project.

### Image and annotation workflow

- Upload one or multiple images through presigned MinIO URLs.
- Create bounding boxes.
- Create polygons.
- Select, move, edit, and delete annotations.
- Edit annotation labels.
- Undo and redo.
- Autosave.
- Detect stale revision writes and return HTTP 409.
- Load the next available task.
- Trigger auto-labeling asynchronously.
- Receive auto-label completion updates without reloading the whole application.
- Distinguish manual and automatic annotations.

### Review and export workflow

- List tasks awaiting review.
- Review one annotation.
- Bulk approve annotations.
- Bulk reject annotations.
- Record review actions.
- Export approved current annotations as COCO.
- Export approved current annotations as YOLO.
- Track queued, running, completed, and failed export jobs.
- Download completed exports from MinIO.

## 3. Target runtime architecture

The final long-running services should be:

1. `frontend`: React application served by Nginx.
2. `api`: FastAPI, SQLAlchemy, authentication, authorization, REST, and SSE.
3. `worker`: Celery jobs for auto-labeling and exports, including local ML providers.
4. `postgres`: authoritative application state.
5. `redis`: Celery broker/result backend and project-scoped Pub/Sub.
6. `minio`: images, models, and generated exports.

`minio-init` may remain as a short-lived Compose initialization job. Remove the long-running `ml-service` and the Compose-only `bootstrap` entry.

Data ownership must remain clear:

- PostgreSQL owns users, memberships, tasks, revisions, reviews, jobs, and audit history.
- MinIO owns binary image, model, and export objects.
- Redis owns no irreplaceable business state.
- SSE notifications are hints; clients re-fetch authoritative state after receiving them.

## 4. Desired frontend information architecture

Use one authenticated application shell:

```text
PixelQueue | Projects | Annotate | Review | Exports | Account
```

- `Projects` is always available.
- Project tabs appear only when a project ID is present.
- Project tabs respect the current role for usability; the backend still enforces authorization.
- Logout appears only in the account menu.
- The annotation page uses the same shell as the other pages.
- On narrow screens, project tabs become horizontally scrollable rather than opening a permanent sidebar.

The product should use plain language. Replace decorative system terminology with task language:

| Current copy | Replacement |
| --- | --- |
| Authenticate Session | Sign in |
| Synchronizing | Signing in |
| Command center / control plane | Workspace |
| Project Designation | Project name |
| Objective Parameters | Description |
| Launch Project | Create project |
| Load Next Chunk | Next image |
| Auto-Process | Auto-label |
| Ingest Media | Upload images |
| Matrix Offline | No image selected |
| Trigger Pipeline | Create export |
| Pipeline Artifacts | Export history |
| Fetch Artifact | Download |
| Reboot Component | Try again |

## 5. Phase 0 — Baseline and safety net

Risk: Low  
Purpose: Record current behaviour before structural edits.

### Tasks

- [ ] Confirm the branch and record `git status --short`.
- [ ] Record the current Compose service list using `docker compose config --services`.
- [ ] Install frontend dependencies with `npm ci` if necessary.
- [ ] Run frontend lint, tests, and production build.
- [ ] Run Python compilation checks.
- [ ] Run backend tests using the repository's supported environment.
- [ ] Start the complete stack and execute the demo flow when Docker is available.
- [ ] Save the current FastAPI `/openapi.json` as a temporary comparison artifact outside tracked source.
- [ ] Capture screenshots of login, projects, annotation, review, and exports.
- [ ] Record known failing tests separately; do not silently treat existing failures as new regressions.

### Validation commands

```bash
git status --short
docker compose config --services
python -m compileall -q api worker ml-service scripts
cd frontend && npm ci && npm run lint && npm test && npm run build
```

Run the backend test command documented by the repository after its dependencies and infrastructure are available.

### Exit criteria

- A reproducible baseline exists.
- No source code has changed except an optional tracked test-baseline note.
- Every later phase can distinguish a regression from a pre-existing failure.

## 6. Phase 1 — Remove frontend visual and copy noise

Risk: Low  
Purpose: Improve first impression without changing routing or server behaviour.

### Delete

- [ ] `frontend/src/components/BackgroundDecor.jsx`
- [ ] Its import and render call in `frontend/src/main.jsx`

### Modify

- [ ] `frontend/src/styles.css`
- [ ] `frontend/tailwind.config.js`
- [ ] `frontend/src/components/ui/Button.jsx`
- [ ] `frontend/src/components/ui/ErrorBoundary.jsx`
- [ ] User-facing strings across pages and components.

### Implementation details

- [ ] Replace the animated SVG with one static CSS radial gradient and optional subtle grid.
- [ ] Consolidate colours into a small token set: page, panel, elevated panel, border, text, muted text, primary, success, warning, and danger.
- [ ] Remove the global Tailwind overrides that set every shadow to `none` and every major radius to the same value.
- [ ] Use two principal radii: controls and panels.
- [ ] Remove `w-full` from the base Button component. Call sites decide width.
- [ ] Preserve visible keyboard focus styles.
- [ ] Replace internal/cyber jargon using the copy table above.
- [ ] Remove the hard-coded `System Healthy` claim from `ProjectsPage.jsx`.
- [ ] Remove comments beginning with `Bolt Optimization` unless they explain a measured, non-obvious constraint.
- [ ] Do not remove canvas memoization solely because its comment is removed.

### Acceptance criteria

- No animated decorative component is mounted globally.
- The dark visual identity remains recognizable.
- No hard-coded operational-health claim appears in the UI.
- Buttons retain accessible focus, hover, loading, and disabled states.
- Frontend lint, tests, and build pass.

## 7. Phase 2 — Create one application shell and routing model

Risk: Medium  
Purpose: Remove duplicate headers, navigation, and logout implementations.

### Create

- [ ] `frontend/src/app/AppShell.jsx`
- [ ] `frontend/src/app/AuthGuard.jsx`
- [ ] `frontend/src/app/ProjectNavigation.jsx`
- [ ] `frontend/src/app/SessionBootstrap.jsx` or an equivalently focused hook/component.

### Remove after replacement

- [ ] `frontend/src/layouts/Sidebar.jsx`
- [ ] `frontend/src/layouts/AppLayout.jsx`
- [ ] Duplicate annotation-page header and logout handler.

### Modify

- [ ] `frontend/src/App.jsx`
- [ ] `frontend/src/pages/AnnotatePage.jsx`
- [ ] `frontend/src/pages/ProjectsPage.jsx`
- [ ] `frontend/src/pages/ReviewPage.jsx`
- [ ] `frontend/src/pages/ExportsPage.jsx`

### Implementation details

- [ ] Convert the authenticated routes into nested routes under one guard and shell.
- [ ] Use static page imports unless bundle analysis demonstrates a real need for five route-level lazy chunks.
- [ ] Mount one ErrorBoundary around authenticated route content.
- [ ] Put logout in one account menu in AppShell.
- [ ] Show Projects, Annotate, Review, and Exports in one navigation system.
- [ ] Hide project-specific navigation when no project is selected.
- [ ] Preserve a full-height annotation workspace below the shared header.
- [ ] Make navigation usable at 360 px without a permanent sidebar.
- [ ] Add `aria-current`, meaningful labels, and visible focus treatment.

### Acceptance criteria

- Each authenticated page has exactly one header.
- There is one logout implementation.
- Project routes remain bookmarkable.
- Refreshing a protected URL restores the session and returns to that URL.
- The annotation canvas receives more horizontal space than before.
- Frontend lint, tests, and build pass.

## 8. Phase 3 — Simplify authentication and projects UX

Risk: Low to Medium  
Purpose: Make onboarding and project selection concise and professional.

### Authentication page

- [ ] Reduce `frontend/src/pages/LoginPage.jsx` to a focused authentication surface.
- [ ] Preserve login, registration, password requirements, Google OAuth, OAuth error handling, and auth redirects.
- [ ] Remove marketing grids, control-plane notes, fake operational language, and redundant mode explanations.
- [ ] Keep a short security note about cookie-based sessions.
- [ ] Ensure every input has an associated label and correct autocomplete value.
- [ ] Keep server errors visible without exposing internal exception text.

### Projects page

- [ ] Remove the three large dashboard cards.
- [ ] Show a title, real project count, project grid, empty state, and New project action.
- [ ] Move project creation into a compact dialog or panel.
- [ ] Give each project card one primary `Open project` action.
- [ ] Move team management and deletion into project settings or an overflow menu.
- [ ] Require confirmation before deletion; never delete from a bare icon click.
- [ ] Keep member listing, user search, and role updates.
- [ ] Ensure non-admin users can view the team but cannot mutate it.

### Likely files

- `frontend/src/pages/LoginPage.jsx`
- `frontend/src/pages/ProjectsPage.jsx`
- `frontend/src/components/ProjectCard.jsx`
- `frontend/src/components/ProjectTeamPanel.jsx`
- `frontend/src/components/ui/Input.jsx`
- `frontend/src/components/ui/Button.jsx`
- New small dialog/confirmation components only if needed.

### Acceptance criteria

- Email login, registration, and Google OAuth still work.
- The login/register screen is usable without scrolling on a typical laptop viewport.
- Project deletion always requires confirmation.
- Project settings do not expand every card vertically.
- Role-restricted controls match backend permissions.

## 9. Phase 4 — Improve the annotation workspace

Risk: Medium  
Purpose: Make annotation the product's strongest demonstration screen.

### Layout

- [ ] Use one compact toolbar above the canvas.
- [ ] Group Select, Box, and Polygon tools.
- [ ] Group Undo and Redo.
- [ ] Group Upload images, Auto-label, and Next image.
- [ ] Show zoom controls and Fit to image if already supported internally; otherwise implement them without changing stored geometry.
- [ ] Keep the annotation inspector on the right for desktop.
- [ ] Make the inspector collapsible and render it as a drawer on small screens.

### Status model

Replace free-form mixed status strings with explicit state:

```text
idle -> dirty -> saving -> saved
                  |-> conflict
                  |-> error
```

- [ ] Display `Unsaved`, `Saving…`, `Saved`, `Conflict`, or a concise error.
- [ ] Display auto-label job state separately from autosave state.
- [ ] Display upload state separately from autosave state.
- [ ] Do not overload one status badge with unrelated workflows.

### Upload UI

- [ ] Show one progress row per selected file.
- [ ] Show uploaded, validating, completed, and failed states.
- [ ] Continue processing later files when one file fails.
- [ ] Keep a summary after batch completion.

### Inspector

- [ ] Show label, geometry type, source, confidence, and review status.
- [ ] Use a normal label input.
- [ ] Preserve delete and selection behaviour.
- [ ] Avoid exposing UUIDs as primary information.

### Likely files

- `frontend/src/pages/AnnotatePage.jsx`
- `frontend/src/components/CanvasStage.jsx`
- `frontend/src/components/ToolPalette.jsx`
- `frontend/src/components/AnnotationSidebar.jsx`
- `frontend/src/hooks/useAnnotationTask.js`
- `frontend/src/hooks/useImageUpload.js`
- `frontend/src/store/annotationStore.js`

### Acceptance criteria

- Bounding-box and polygon drawing still produce normalized coordinates.
- Undo and redo remain correct after selection, movement, label edit, and deletion.
- The page remains usable at 360 px and 768 px.
- Leaving or loading the next task cannot silently discard a pending save.
- Upload failures identify the affected file.

## 10. Phase 5 — Make review visual and exports straightforward

Risk: Medium  
Purpose: Improve the weakest user workflows without adding backend features.

### Review page

- [ ] Add a read-only mode to `CanvasStage` rather than creating a second renderer.
- [ ] Display the selected review image with all annotation overlays.
- [ ] Highlight the selected annotation and dim non-selected overlays.
- [ ] Keep the task queue on the left and selected annotation details on the right for desktop.
- [ ] Keep individual approve and reject actions.
- [ ] Keep bulk approve and reject actions with confirmation.
- [ ] Add an optional review comment input because the backend already accepts comments.
- [ ] Fix pending count: pending means status is neither approved nor rejected.
- [ ] Avoid firing one unbounded request per annotation for large bulk operations. If the API lacks a bulk endpoint, add a bounded backend bulk-review endpoint in this phase and test authorization.

### Exports page

- [ ] Present COCO and YOLO as two clear format choices with short descriptions.
- [ ] State that only approved annotations from current revisions are included.
- [ ] Replace decorative cards with a responsive export-history table/card list.
- [ ] Show format, creation time, summary, state, error, and download action.
- [ ] Refresh on export completion/failed SSE events.
- [ ] Retain slow polling as a fallback only while jobs are active.

### Likely files

- `frontend/src/pages/ReviewPage.jsx`
- `frontend/src/components/ReviewAnnotationCard.jsx`
- `frontend/src/hooks/useReviewQueue.js`
- `frontend/src/pages/ExportsPage.jsx`
- `frontend/src/components/ExportCard.jsx`
- `frontend/src/hooks/useExportsList.js`
- `frontend/src/components/CanvasStage.jsx`
- Backend annotation review route/schema if adding a bulk endpoint.

### Acceptance criteria

- Reviewers see the geometry they are approving or rejecting.
- Selecting an annotation card highlights the same annotation on the image.
- Approved, rejected, and pending counts are mutually consistent.
- COCO and YOLO jobs still run and download successfully.
- An active export updates without a full-page reload.

## 11. Phase 6 — Consolidate frontend networking, events, and autosave

Risk: Medium to High  
Purpose: Remove duplicated asynchronous logic and prevent stale frontend writes.

### API client

- [ ] Introduce a structured `ApiError` with `status`, `code`, `detail`, and optional current revision.
- [ ] Add a shared in-flight refresh promise so simultaneous 401 responses rotate the refresh token once.
- [ ] Add `AbortSignal` support to requests.
- [ ] Preserve CSRF header behaviour for unsafe cookie-authenticated methods.
- [ ] Preserve non-JSON and 204 handling.
- [ ] Stop detecting conflicts by matching error-message substrings.

### Project events

- [ ] Extract EventSource ownership from `useAnnotationTask.js` into `useProjectEvents.js`.
- [ ] Keep one EventSource per active project shell.
- [ ] Route auto-label and export events to page callbacks or a minimal event store.
- [ ] Re-fetch authoritative API state after an event.
- [ ] Close the EventSource when leaving the project.

### Autosave

- [ ] Replace `lodash.debounce` with one purpose-built `useAnnotationAutosave` hook.
- [ ] Permit only one active save request.
- [ ] If edits occur during a request, save again using the returned revision.
- [ ] Cancel timers, but do not abandon an already accepted server mutation.
- [ ] Associate every save with the current image ID and ignore stale responses after task changes.
- [ ] Expose `markDirty`, `flush`, and explicit save state.
- [ ] Flush before Next image and project navigation.
- [ ] On HTTP 409, preserve the local draft and present Reload or Replace options. Do not automatically discard local work.

### Permissions

- [ ] Replace exact-role visibility helpers with a role hierarchy matching the backend.
- [ ] Reviewers must inherit annotator access if the backend does.
- [ ] Admins retain all project capabilities.
- [ ] The backend remains authoritative even when a control is hidden.

### Remove after migration

- [ ] `lodash.debounce` from `frontend/package.json` and lockfile.
- [ ] `frontend/src/test/debounce.test.js`.
- [ ] Duplicated EventSource setup.
- [ ] Message-substring conflict detection.

### Acceptance criteria

- Five concurrent 401 responses cause one refresh request.
- Autosave requests never overlap for the same image.
- Navigating to another task cannot apply an earlier response to the new task.
- A conflict does not silently erase local edits.
- Frontend lint, tests, and build pass.

## 12. Phase 7 — Create one annotation write path and repair history

Risk: High  
Purpose: Preserve history and make manual, automatic, and review writes consistent.

### Design decision

Do not add an annotation-set table. Use the existing `annotations.revision` column as the history mechanism.

Current annotations are rows where:

```sql
annotations.image_id = images.id
AND annotations.revision = images.annotation_revision
```

Older annotation rows remain in `annotations`; they are never deleted during a normal save.

### Create

- [ ] `api/app/services/annotations.py`
- [ ] Focused tests for the service and transaction behaviour.

### Service operations

- [ ] `get_current_annotations(image_id, actor)`
- [ ] `save_annotation_revision(image_id, expected_revision, items, actor, source)`
- [ ] `apply_auto_label_revision(job_id, items)`
- [ ] `review_annotation(annotation_id, action, comment, actor)`
- [ ] `list_annotation_revisions(image_id, actor)` if exposing history.

### Save transaction

1. Lock the image row with `FOR UPDATE`.
2. Authorize the actor against `image.project_id`.
3. Compare `expected_revision` with `image.annotation_revision`.
4. Return HTTP 409 on mismatch.
5. Insert a complete new set of annotation rows with `revision = current + 1`.
6. Update `image.annotation_revision`.
7. Update the associated task state using a central transition function.
8. Write one audit record.
9. Commit.
10. Publish a best-effort event after the commit.

### Migration

- [ ] Add an index on `(image_id, revision)`.
- [ ] Update all current-annotation queries to filter by the image's current revision.
- [ ] Update export queries to join against the current image revision.
- [ ] Update review routes to reject annotations from non-current revisions.
- [ ] Stop deleting annotation rows.
- [ ] Copy any recoverable `annotation_versions` history into revisioned annotation rows using a reversible migration strategy.
- [ ] Keep `annotation_versions` temporarily if verification is incomplete.
- [ ] Drop `annotation_versions` only in a later migration after row counts and sampled history are verified.
- [ ] Never claim deleted historical rows can be recovered if the existing cascade already removed them.

### Auto-label concurrency

- [ ] Record `base_revision` on the auto-label job or in its result/input payload through a migration.
- [ ] When inference completes, lock the image and compare its current revision with `base_revision`.
- [ ] Apply predictions only if the revision is unchanged.
- [ ] If changed, mark the job completed with a stale-result indicator and do not overwrite manual work.

### Acceptance criteria

- Saving revision N+1 leaves revision N queryable.
- Two simultaneous saves produce one success and one 409.
- Manual and auto-label writes call the same service.
- Auto-label cannot overwrite a newer manual revision.
- Reviews and exports operate only on current annotations.
- Migration upgrade and downgrade behaviour is documented and tested against a database copy.

## 13. Phase 8 — Harden uploads without a new workflow table

Risk: Medium  
Purpose: Make the existing presign/commit flow safer and idempotent.

### Presign changes

- [ ] Generate the object key from a server-side UUID.
- [ ] Use `projects/{project_id}/images/{uuid}` as the trusted path.
- [ ] Store or return the original filename as untrusted display metadata, not as a path component.
- [ ] Keep the presigned URL short-lived and scoped to one PUT operation.

### Commit changes

- [ ] Require the backend to `HEAD` the object.
- [ ] Enforce maximum stored byte size.
- [ ] Inspect magic bytes rather than trusting object metadata.
- [ ] Decode through Pillow/OpenCV with maximum width, height, total pixels, and frame count.
- [ ] Derive width and height on the server.
- [ ] Calculate and store a checksum.
- [ ] Reject malformed images and decompression bombs.
- [ ] Add a unique constraint on `images.object_key`.
- [ ] Make duplicate commits return the existing image/task instead of creating another task.
- [ ] Avoid returning internal MinIO errors directly to clients.

### Frontend changes

- [ ] Stop treating client-derived dimensions as authoritative.
- [ ] Preserve client-side dimension reading only for local preview if useful.
- [ ] Present validation failures per file.

### Acceptance criteria

- A text or executable payload named `.png` is rejected.
- Excessive decoded dimensions are rejected even when compressed bytes are small.
- Committing one object twice creates one image and one task.
- User-controlled filenames cannot influence trusted object-key prefixes.
- Existing valid PNG and JPEG uploads still work.

## 14. Phase 9 — Move ML inference into the worker

Risk: High  
Purpose: Remove an unnecessary network service while preserving every auto-label capability.

### Move

- [ ] `ml-service/app/providers/yolo_seg.py` to `worker/ml/yolo.py`.
- [ ] `ml-service/app/providers/cv_fallback.py` to `worker/ml/cv_fallback.py`.
- [ ] Shared decoding/provider selection to `worker/ml/inference.py`.

### Worker flow

1. Load the auto-label job and return if it is already completed.
2. Mark it running and record `started_at`.
3. Download image bytes directly from MinIO.
4. Decode under the same image safety limits used at upload.
5. Resolve the exact ML model attached to the job.
6. Download and checksum model weights when an object key is configured.
7. Cache models by immutable model ID/version within the worker process.
8. Run YOLO or the configured fallback locally.
9. Normalize provider output into the canonical geometry schema.
10. Call the shared annotation service.
11. Record actual provider, model version, prediction count, stale-result state, and timing.
12. Publish completion or failure after the database commit.

### Accuracy and honesty requirements

- [ ] Install and test `ultralytics` if YOLO remains advertised.
- [ ] Do not silently label OpenCV fallback output as YOLO output.
- [ ] Use the job's selected model instead of ignoring `model_version`.
- [ ] If model loading fails and fallback is disabled, fail the job clearly.
- [ ] If fallback is enabled, record that fallback occurred.

### Delete after parity tests pass

- [ ] Entire `ml-service/` directory.
- [ ] `ml-service` from Compose.
- [ ] `ML_SERVICE_URL` configuration.
- [ ] ML service health, readiness, metrics, and HTTP request schemas.
- [ ] Worker `requests` dependency if no longer used elsewhere.
- [ ] Documentation describing the internal ML HTTP hop.

### Acceptance criteria

- Auto-label can complete with no `ml-service` container.
- No image is base64-encoded for internal inference.
- The selected model version appears in job results.
- OpenCV fallback is explicit and test-covered.
- Auto-label UI behaviour remains unchanged or improves.

## 15. Phase 10 — Consolidate jobs, events, and export execution

Risk: Medium  
Purpose: Reduce duplicated job state logic without adding another infrastructure pattern.

### Job dispatch helper

- [ ] Create one helper for database job creation and Celery dispatch.
- [ ] Use the database job UUID as the Celery task ID.
- [ ] Mark a job failed with a safe `dispatch_failed` category when broker publication fails.
- [ ] Return HTTP 503 when a newly created job could not be dispatched.
- [ ] Do not leave a job indefinitely queued after a known publish failure.

### Worker execution helper

- [ ] Centralize queued -> running -> completed/failed transitions.
- [ ] Record started, finished, attempt count, and safe error category.
- [ ] Make tasks idempotent: completed tasks return without repeating side effects.
- [ ] Add bounded retries with backoff and jitter for transient dependencies.
- [ ] Do not retry validation or authorization failures.

### Events

- [ ] Replace the global Redis channel with `pixelqueue:project:{project_id}`.
- [ ] Authorize the requested project before opening SSE.
- [ ] Subscribe only to that project's channel.
- [ ] Keep events best-effort and make the frontend re-fetch authoritative state.
- [ ] Preserve SSE event names needed by current clients during migration.

### Export execution

- [ ] Query approved annotations only from each image's current revision.
- [ ] Stream image downloads to temporary files rather than retaining every image in memory.
- [ ] Upload the completed ZIP from a file stream rather than `read_bytes()` for the whole archive.
- [ ] Clean temporary files automatically.
- [ ] Record image, annotation, and label counts in the result.
- [ ] Prevent duplicate execution from creating multiple unrelated artifacts.

### Acceptance criteria

- Broker failure produces a visible failed job or service-unavailable response, not an unexplained queued record.
- Redelivering a completed task does not duplicate annotations or exports.
- An SSE client for project A receives no project B events.
- Large exports do not load the entire ZIP and all images into process memory simultaneously.

## 16. Phase 11 — Simplify Compose, dependency management, and CLI tools

Risk: Medium  
Purpose: Make setup and runtime match the actual architecture.

### Compose

- [ ] Remove `ml-service`.
- [ ] Remove `bootstrap`.
- [ ] Remove the PostgreSQL `./db/migrations` initialization mount.
- [ ] Delete `db/migrations/001_bootstrap.sql` because Alembic already creates `pgcrypto`.
- [ ] Remove `worker` dependency on `api`; both depend on shared infrastructure.
- [ ] Keep internal services on the Compose network.
- [ ] Bind development-only host ports to loopback where practical.
- [ ] Keep MinIO bucket initialization idempotent.
- [ ] Verify clean startup from empty volumes.

### Seed command

- [ ] Move bootstrap behaviour into `api/app/cli/seed.py` or equivalent.
- [ ] Run it with `docker compose run --rm api python -m app.cli.seed`.
- [ ] Make repeated execution safe.

### Dependencies

- [ ] Consolidate Python configuration into one `pyproject.toml` with API, worker/ML, and development groups, or an equally clear single-source dependency layout.
- [ ] Keep heavy ML packages out of the API image.
- [ ] Keep Uvicorn and API-only packages out of the worker image where possible.
- [ ] Remove duplicate pins only after both images and tests install successfully.
- [ ] Keep the frontend dependency list minimal.
- [ ] Remove `lodash.debounce` after Phase 6.
- [ ] Keep Konva, React-Konva, Zustand, Radix Slot, `clsx`, `tailwind-merge`, and `use-image` unless usage disappears.

### Acceptance criteria

- `docker compose config` succeeds.
- A clean `docker compose up --build` starts the application.
- The application no longer references `ml-service` or `ML_SERVICE_URL`.
- Seeding works as a one-off command and is idempotent.
- API and worker dependency installation is reproducible.

## 17. Phase 12 — Consolidate documentation and final verification

Risk: Low  
Purpose: Ensure the repository describes the system that actually exists.

### Documentation target

Keep approximately this set:

```text
README.md
SECURITY.md
docs/
  architecture.md
  authentication-and-rbac.md
  annotations-and-concurrency.md
  async-jobs-and-ml.md
  development.md
  deployment.md
  decisions/
    fastapi.md
    celery-and-redis.md
    minio.md
    in-worker-inference.md
```

FastAPI OpenAPI should be the canonical endpoint and schema reference. Avoid manually duplicating every request and response schema in Markdown.

### Remove or correct inaccurate claims

- [ ] GeoJSON storage.
- [ ] Pixel-coordinate storage.
- [ ] WebSocket usage.
- [ ] `coco_json` and `yolo_txt` request values.
- [ ] YOLO/SAM support that is not installed and tested.
- [ ] Zero latency.
- [ ] Infinite horizontal scaling.
- [ ] 100% ground-truth validity.
- [ ] Prometheus and Flower containers not present in Compose.
- [ ] A separate ML microservice after Phase 9.

### README requirements

- [ ] One-sentence problem statement.
- [ ] Current screenshots or a short GIF.
- [ ] Accurate feature list.
- [ ] Compact architecture diagram.
- [ ] Three-command local setup.
- [ ] Demo accounts or seeding instructions without real credentials.
- [ ] Security highlights.
- [ ] Known limitations stated honestly.
- [ ] Test commands.

### Final verification matrix

- [ ] Run all frontend lint, tests, and build.
- [ ] Run all backend, worker, and ML-provider tests.
- [ ] Run migrations from an empty database.
- [ ] Run migrations against a copy of the previous schema/data.
- [ ] Start the complete stack from empty volumes.
- [ ] Run the complete demo flow.
- [ ] Test two-browser annotation conflict handling.
- [ ] Test cross-project IDOR attempts for every resource type.
- [ ] Test a disguised non-image upload and a decompression-bomb fixture.
- [ ] Test Redis unavailable during job creation.
- [ ] Test duplicate Celery delivery.
- [ ] Test SSE project isolation.
- [ ] Test COCO and YOLO output with known fixtures.
- [ ] Test desktop, tablet, and 360 px frontend layouts.
- [ ] Search the repository for stale service names, endpoint values, and terminology.

Useful final searches:

```bash
rg -n "ml-service|ML_SERVICE_URL|GeoJSON|coco_json|yolo_txt|WebSocket|System Healthy|Bolt Optimization" .
rg -n "Load Next Chunk|Auto-Process|Ingest Media|Matrix Offline|Fetch Artifact|Trigger Pipeline" frontend/src
```

## 18. Required test additions

At minimum, add or retain tests for:

### Frontend

- Session bootstrap and protected redirects.
- Single-flight refresh after concurrent 401 responses.
- Role hierarchy and navigation visibility.
- Autosave serialization.
- Autosave flush before task navigation.
- Conflict preservation of local work.
- Upload per-file failure reporting.
- Correct review counts.
- Review canvas selection/highlighting.
- Export refresh after completion event.

### Backend/API

- Authentication, refresh rotation, logout, and CSRF.
- Project-level authorization and IDOR denial.
- UUID-based object-key generation.
- File signature and decoded-pixel validation.
- Idempotent upload commit.
- Annotation revision history retention.
- Concurrent revision conflict.
- Review rejection of an old revision.
- Bulk-review authorization if a bulk endpoint is introduced.
- Auto-label stale base revision.
- Dispatch failure state.
- Project-scoped SSE authorization.

### Worker

- Idempotent auto-label task.
- Idempotent export task.
- Actual model selection by model ID/version.
- Explicit OpenCV fallback reporting.
- COCO conversion fixture.
- YOLO conversion fixture.
- Current-revision-only export query.
- Export streaming and temporary-file cleanup.

## 19. Stop conditions

The implementing agent must stop and report instead of guessing when:

- Existing uncommitted changes overlap the phase's files and cannot be preserved safely.
- An annotation-history migration would discard rows.
- The current production data shape differs from the checked-in migrations.
- Google OAuth credentials or external configuration are required for a destructive verification step.
- MinIO object movement or deletion would affect an unknown bucket or prefix.
- A permission requirement conflicts with the backend role model.
- A feature appears unused but is externally consumed and removal would break compatibility.
- A dependency removal breaks a supported environment and no safe replacement has been validated.

## 20. Completion definition

This plan is complete only when all of the following are true:

- [ ] Every feature in the feature-parity contract works.
- [ ] The UI has one navigation system and consistent plain-language copy.
- [ ] The animated global background, duplicate sidebar/header, fake health card, and decorative dashboard cards are gone.
- [ ] Reviewers can see the annotation geometry they are reviewing.
- [ ] Autosave cannot overlap, target the wrong image, or silently discard conflicts.
- [ ] Annotation history survives later revisions.
- [ ] Auto-label cannot overwrite newer manual work.
- [ ] Upload content and dimensions are server-verified.
- [ ] Inference runs in the Celery worker without an internal HTTP service.
- [ ] Jobs are idempotent and known dispatch failures are visible.
- [ ] SSE subscriptions are project-scoped.
- [ ] Exports contain only approved annotations from current revisions.
- [ ] Compose has no `ml-service`, `bootstrap`, or duplicate database bootstrap path.
- [ ] Documentation makes no unsupported claim.
- [ ] A new developer can start, seed, test, and understand the application from the README.

## 21. Recommended execution order summary

Do not skip directly to backend restructuring. Execute in this order:

1. Baseline.
2. Visual/copy cleanup.
3. Shared application shell.
4. Authentication/projects UX.
5. Annotation UX.
6. Review/exports UX.
7. Frontend networking and autosave.
8. Annotation history and shared write service.
9. Upload hardening.
10. In-worker ML inference.
11. Job/event/export consolidation.
12. Compose and dependency cleanup.
13. Documentation and full regression verification.

The desired outcome is not the fewest lines at any cost. It is the fewest independent concepts and failure boundaries needed to preserve PixelQueue's complete workflow.
