# PixelQueue Modular Monolith and UI/UX Plan

Status: Core infrastructure/dashboard implementation complete; annotation/review polish and release gates pending
Last audited: 2026-08-30
Target branch: `implement/simplification-plan`
Primary audience: maintainers and implementation agents

## Implementation update (2026-08-30)

The branch now contains the first implementation pass for the plan. These
items are live in the checkout rather than merely proposed:

- shared Python package boundaries, root multi-stage Dockerfile, and FastAPI
  static/SPA serving;
- MinIO storage port plus a signed, atomic-streaming `LocalStorageBackend` and
  local upload/download routes;
- `JobDispatcher` with Celery compatibility and a PostgreSQL `job_queue`
  model, migration, leasing/heartbeat/retry helpers, and runner command;
- durable `ProjectEvent` outbox rows, Redis-compatible fan-out, SSE replay via
  `Last-Event-ID`, and retention cleanup;
- compact Compose profile (FastAPI + database runner + PostgreSQL + local
  object volume) with standard Compose kept as the rollback topology;
- project-scoped dashboard snapshot endpoint, truthful audit-backed activity,
  next-action guidance, project search/sort, and same-origin upload targets;
- focused adapter, dispatcher, runner, outbox, config, frontend, lint, build,
  and static-serving tests.

Remaining work is split between deferred annotation/review polish and
environment-dependent gates: live standard/compact Compose
restart/restore demo, browser-level role journeys, migration soak/rollback,
dense annotation/review fixtures, and the eventual removal of
Redis/Celery/MinIO compatibility adapters after an agreed release window. The
compact image has been rebuilt from this checkout after the final SSE fallback
hardening; its migration, readiness, auth/project smoke, dashboard snapshot,
and hardened upload flow pass locally.
The detailed work-package checklists below remain the acceptance criteria for
the remaining work and release gates.

## 1. Purpose

PixelQueue is already a single repository with shared Python packaging, shared
models, and shared services, but it is still deployed as several application
containers: frontend, API, worker, Redis, MinIO, PostgreSQL, and a MinIO
initializer. The interface is similarly divided into separate route-level
screens that share data but do not yet feel like one continuous project
workspace.

This plan moves PixelQueue toward a **modular monolith**:

- one application codebase with explicit feature boundaries;
- one root build definition with web, worker, and compact runtime targets;
- a React application served by the FastAPI web runtime in production;
- PostgreSQL as the durable system of record and job coordination layer;
- replaceable storage and job/event adapters;
- an optional compact deployment with only the application and PostgreSQL;
- a project-centered interface covering upload, annotation, review, and export.

A modular monolith does **not** mean one giant Python module, one giant React
component, or forcing CPU-heavy inference into the HTTP event loop. The goal is
to reduce operational parts while preserving internal boundaries and the option
to run web and job processes independently.

## 2. Current audit snapshot

The following snapshot is evidence for this plan, not a permanent project
status. Re-run the checks before implementation.

### 2.1 Repository state

- Branch: `implement/simplification-plan`.
- The working tree contains a broad, user-owned simplification and redesign.
- The tracked diff currently covers 123 files with 5,428 insertions and 6,974
  deletions, plus untracked files.
- GitNexus maps the existing diff to 88 indexed files, 219 symbols, and 102
  execution flows with aggregate `CRITICAL` risk.
- GitNexus is indexed for PixelQueue, but keyword search is degraded because
  the local LadybugDB FTS extension cannot load. Exact symbol/file analysis and
  source inspection remain usable.

### 2.2 Runtime topology

The current Compose application consists of:

| Service | Responsibility | Target disposition |
| --- | --- | --- |
| `frontend` | Nginx plus built React application | Merge into web runtime |
| `api` | FastAPI, auth, REST, SSE, migrations | Becomes web runtime |
| `worker` | Celery auto-label and export jobs | Same package; separate role by default |
| `redis` | Celery broker/results and SSE pub/sub | Remove after job and event cutovers |
| `minio` | Images, weights, and exports | Make optional through storage adapter |
| `minio-init` | Creates the MinIO bucket | Remove from compact profile |
| `postgres` | Durable application state | Retain |

The API and worker are already coupled at the code level: worker modules import
API configuration, database sessions, models, annotation services, events, and
storage functions. The main fragmentation is packaging and deployment rather
than independent business domains.

### 2.3 Source size and concentration

| Area | Source files | Approximate source lines |
| --- | ---: | ---: |
| API | 49 | 4,151 |
| Worker | 12 | 903 |
| Frontend | 80 | 7,058 |
| Tests | 18 | 1,776 |

Concentrated files that deserve careful extraction rather than wholesale
rewrites include:

- `api/app/services/annotations.py`;
- `frontend/src/pages/ReviewPage.jsx`;
- `frontend/src/components/CanvasStage.jsx`;
- `frontend/src/pages/LoginPage.jsx`;
- `frontend/src/hooks/useAnnotationAutosave.js`;
- `frontend/src/pages/AnnotatePage.jsx`.

### 2.4 Verified baseline

Verified in the current checkout:

- 26 frontend tests passed;
- frontend ESLint passed;
- frontend production build passed;
- Ruff passed for API, worker, and tests;
- Python compilation passed;
- 37 isolated API/worker tests passed;
- `git diff --check` passed.

Not verified in the current audit:

- live PostgreSQL/API integration suite;
- MinIO-backed upload and download behavior;
- live Celery/Redis execution;
- browser-level end-to-end workflows;
- runtime performance on weak hardware or large datasets.

Docker services were not active during the audit. These items are mandatory
gates before a runtime cutover.

## 3. Goals, non-goals, and constraints

### 3.1 Goals

- Reduce the normal self-hosted topology from seven Compose services to three:
  web, worker, and PostgreSQL.
- Provide a compact two-service profile: application with embedded runner plus
  PostgreSQL.
- Use one Python application package and one root Dockerfile.
- Serve the production React build from the web runtime.
- Make local filesystem storage available without removing S3 compatibility.
- Replace Celery/Redis with recoverable PostgreSQL-backed job leasing.
- Replace Redis pub/sub with a durable project-event outbox and resumable SSE.
- Preserve public URLs, API response shapes, authorization, audit records,
  revision conflicts, job idempotency, and export semantics.
- Make the UI feel like one continuous project workspace.
- Improve readability, keyboard operation, touch targets, status feedback,
  responsive behavior, and error recovery.

### 3.2 Non-goals

- Replacing PostgreSQL with SQLite.
- Rewriting FastAPI, SQLAlchemy, React, Konva, Zustand, or Alembic.
- Changing annotation geometry or coordinate semantics.
- Weakening complete-revision writes or HTTP 409 conflict protection.
- Running Torch/YOLO work inside the FastAPI event loop.
- Replacing the ML provider or training workflow.
- Adding Kubernetes, service discovery, or cloud-specific infrastructure.
- Adding a dark theme before the primary light workflow is coherent.
- Supporting full annotation authoring on narrow mobile screens in the first
  redesign release.
- Combining all migration phases into one pull request.

### 3.3 Invariants

The following behavior must remain true throughout the migration:

- PostgreSQL remains authoritative for business state.
- Upload validation remains byte-based and server-enforced.
- Object keys remain server-generated and project-scoped.
- Annotation saves use an expected revision and reject stale writes.
- Reviews create a complete new annotation revision.
- Auto-label results never overwrite a newer manual revision.
- Jobs are idempotent by job ID.
- Exports include only approved annotations from current image revisions.
- UI event messages are hints; clients re-fetch authoritative state.
- Backend authorization, not hidden frontend controls, enforces permissions.
- Audit logging remains part of the same business transaction where it is now.

## 4. Target architecture

### 4.1 Logical architecture

~~~text
Browser
  |
  | same-origin HTML, assets, REST, uploads, downloads, and SSE
  v
PixelQueue web runtime
  |-- web routes and middleware
  |-- auth module
  |-- project module
  |-- annotation/review module
  |-- export module
  |-- job dispatcher port
  |-- event publisher port
  |-- storage port
  |
  +------------------+------------------+
                     |                  |
                     v                  v
                PostgreSQL        Storage backend
                     ^            local filesystem
                     |            or S3-compatible
                     |
              PixelQueue job runner
              same package/build definition
~~~

### 4.2 Deployment profiles

#### Standard profile - recommended default

~~~text
web + worker + postgres
~~~

- Web and worker use the same application package and root Dockerfile.
- Separate Docker targets may keep heavy ML dependencies out of the web image.
- Storage defaults to a mounted local volume for single-node installations and
  can be changed to S3-compatible storage.
- The worker leases jobs from PostgreSQL.
- This remains operationally simple without risking HTTP responsiveness.

#### Compact profile - optional

~~~text
app-with-embedded-runner + postgres
~~~

- Intended for demos and small single-node installations.
- Includes worker/ML dependencies in the application image.
- Executes jobs in a supervised child process or process pool, never on the
  FastAPI event loop.
- Must expose a warning when configured with multiple web replicas.

#### Scale profile

~~~text
web replicas + worker replicas + postgres + external S3-compatible storage
~~~

- Uses the same modules and database job protocol.
- Job leases prevent duplicate execution.
- SSE resumes from the project-event outbox.
- The local filesystem backend is rejected when multiple application hosts are
  configured.

### 4.3 Proposed Python package layout

~~~text
pixelqueue/
  __init__.py
  main.py
  web/
    app.py
    dependencies.py
    middleware/
    routes/
    static.py
  modules/
    auth/
      models.py
      schemas.py
      service.py
      routes.py
    projects/
      models.py
      schemas.py
      service.py
      routes.py
    annotations/
      models.py
      schemas.py
      service.py
      routes.py
    reviews/
      service.py
      routes.py
    exports/
      models.py
      schemas.py
      service.py
      routes.py
  jobs/
    dispatcher.py
    runner.py
    execution.py
    auto_label.py
    export.py
  infrastructure/
    config.py
    database/
    events/
    storage/
    metrics/
  cli/
  static/
frontend/
  src/
tests/
  modules/
  jobs/
  web/
  integration/
~~~

This is a destination layout, not a requirement to rename every module at
once. Use import-compatible moves and small extraction commits.

### 4.4 Dependency rules

Allowed dependency direction:

~~~text
web routes -> module services -> domain models/rules
                               -> infrastructure ports
infrastructure adapters ------> infrastructure ports
job handlers -> module services and infrastructure ports
~~~

Rules:

- Route modules validate HTTP concerns and call services; they do not contain
  transaction-heavy business workflows.
- Domain services do not import FastAPI request/response classes.
- Domain services receive authorization context rather than importing route
  dependencies.
- Storage, job, and event consumers depend on protocols, not concrete Redis,
  Celery, or MinIO clients.
- Job handlers may reuse annotation/export services but may not call HTTP
  routes.
- Frontend feature code may use shared UI primitives and API clients; shared UI
  primitives may not import feature modules.
- Cross-feature imports go through public feature entry points.

## 5. Proposed infrastructure contracts

These contracts are illustrative. Final types should follow repository naming
and test conventions.

### 5.1 Storage port

~~~python
class StorageBackend(Protocol):
    def create_upload_target(self, *, object_key, content_type, expires_in): ...
    def stat(self, object_key): ...
    def open_read(self, object_key): ...
    def put_stream(self, object_key, stream, *, content_type): ...
    def put_file(self, object_key, path, *, content_type): ...
    def create_download_target(self, *, object_key, expires_in): ...
    def delete(self, object_key): ...
~~~

Required adapters:

- `MinioStorageBackend`: wraps current MinIO behavior without contract changes.
- `LocalStorageBackend`: uses a configured root, normalized object keys,
  temporary files, atomic replacement, streaming reads, and signed application
  URLs.
- `S3StorageBackend`: may initially alias the MinIO adapter if the public
  behavior is compatible, but should not expose MinIO-specific types.

Local storage safety requirements:

- Resolve every target beneath the configured storage root.
- Reject absolute paths, `..`, invalid separators, and decoded traversal.
- Write to a temporary sibling and atomically replace only after validation.
- Never load a full export archive or large image into memory unnecessarily.
- Preserve size, content-type, checksum, and Pillow decode validation.
- Define backup and restore behavior for the mounted data volume.
- Reject local storage when multi-host mode is enabled.

### 5.2 Upload compatibility

Keep the existing two-step browser workflow:

1. Request an upload target.
2. Upload bytes to the returned URL.
3. Commit the upload through the API.

For MinIO/S3, the target remains a presigned object-store URL. For local
storage, return a short-lived same-origin upload URL backed by FastAPI. The
response should describe the method and required headers so the frontend does
not need storage-backend conditionals.

The commit endpoint remains authoritative and continues to:

- stat the object;
- enforce the maximum byte size;
- inspect the allowed media signature;
- decode under pixel limits;
- derive dimensions and checksum server-side;
- create the image and task idempotently.

### 5.3 Job dispatcher port

~~~python
class JobDispatcher(Protocol):
    def enqueue(self, *, job_id, project_id, kind, payload): ...
~~~

Initial adapters:

- `CeleryJobDispatcher`: exact wrapper over current dispatch behavior.
- `DatabaseJobDispatcher`: inserts an executable queue record in the same
  transaction as the domain job and audit record.

### 5.4 Database job queue

Do not immediately merge `AutoLabelJob` and `ExportJob`; their result data and
API schemas are different. Add execution metadata through a separate queue
table while retaining the existing domain tables.

Proposed `job_queue` fields:

| Field | Purpose |
| --- | --- |
| `id` | Same UUID as the domain job |
| `kind` | `auto_label` or `export` |
| `project_id` | Authorization, event, and cleanup scope |
| `payload_jsonb` | Versioned execution input |
| `status` | `queued`, `running`, `completed`, `failed` |
| `attempt_count` | Durable retry count |
| `available_at` | Backoff and scheduling time |
| `lease_owner` | Worker identity |
| `lease_expires_at` | Crash recovery boundary |
| `heartbeat_at` | Long-running job liveness |
| `created_at` | Queue age |
| `started_at` | Execution start |
| `finished_at` | Terminal time |
| `error_text` | Sanitized bounded error |

Runner behavior:

1. Begin a short transaction.
2. Select an available job with `FOR UPDATE SKIP LOCKED`.
3. Set worker identity, increment attempts, and create a lease.
4. Commit before performing storage or ML work.
5. Heartbeat long-running inference at a bounded interval.
6. Complete or reschedule in a new transaction.
7. Treat expired leases as recoverable work.
8. Preserve the existing domain job result and error fields.

Exactly-once execution is not promised. Business effects must remain
idempotent so at-least-once delivery is safe.

### 5.5 Project event outbox

Replace direct Redis publish calls with an event publisher port. The durable
adapter writes an outbox row in the same transaction as the business change.

Proposed `project_events` fields:

| Field | Purpose |
| --- | --- |
| `id` | Monotonic event cursor |
| `project_id` | Authorization and stream scope |
| `event_name` | Existing frontend event name |
| `payload_jsonb` | Existing event payload |
| `created_at` | Ordering and retention |

SSE behavior:

- Authenticate project membership before opening the stream.
- Send the outbox ID as the SSE event ID.
- Accept `Last-Event-ID` and replay later retained events.
- Send keep-alives without creating business events.
- Preserve existing event names and payload keys.
- Re-fetch authoritative API state after an event.
- Enforce a configurable retention policy through a cleanup job.

The migration should retain the Redis publisher adapter until the SSE outbox
path passes compatibility tests. `publish_project_event` currently has
`CRITICAL` upstream impact and must be migrated in isolation.

## 6. Production frontend integration

### 6.1 Root build definition

Create one root `Dockerfile` with reusable stages:

1. `frontend-build`: install locked Node dependencies and run Vite build.
2. `python-base`: install the shared PixelQueue package and non-ML runtime.
3. `web`: copy frontend assets and install API dependencies.
4. `worker`: install worker dependencies and CPU-only ML wheels.
5. `compact`: include web assets and worker dependencies.

This keeps one build definition while avoiding Torch/Ultralytics in the normal
web image.

### 6.2 Static and SPA routing

FastAPI should:

- register API, health, metrics, OpenAPI, and SSE routes first;
- serve hashed Vite assets with long immutable cache headers;
- serve `index.html` with no-cache or revalidation headers;
- apply the SPA fallback only to `GET` requests accepting HTML;
- return normal API 404 responses under `/api`;
- avoid intercepting `/docs`, `/redoc`, `/openapi.json`, `/readyz`, or metrics;
- continue applying security headers and request IDs.

### 6.3 Local frontend development

Retain `frontend/` as a normal Vite project. Configure the Vite development
proxy for `/api` and SSE so browser code can use same-origin relative URLs in
development and production.

Remove `VITE_API_URL` from most production behavior after compatibility is
confirmed. Keep an explicit override only if a separately hosted frontend
remains a supported advanced mode.

### 6.4 Cookie and OAuth checks

Serving the SPA and API on one origin changes deployment plumbing, not the auth
contract. Verify:

- access-cookie and refresh-cookie paths;
- CSRF cookie/header behavior;
- refresh rotation during concurrent API requests;
- Google callback and frontend redirect URLs;
- secure/same-site/domain production validation;
- logout and expired-session redirects;
- no CORS wildcard when credentials are enabled.

## 7. Frontend architecture

The frontend should remain route-lazy and modular even when it is deployed with
the backend.

### 7.1 Proposed layout

~~~text
frontend/src/
  app/
    App.jsx
    AppShell.jsx
    routing.jsx
    session/
  features/
    auth/
    projects/
    dashboard/
    annotation/
    review/
    exports/
  shared/
    api/
    events/
    hooks/
    ui/
    utils/
    styles/
~~~

Migration rules:

- Move one feature at a time without changing behavior.
- Keep `CanvasStage` isolated behind an annotation feature boundary.
- Preserve route-level lazy loading.
- Keep server data in feature hooks; keep transient canvas editing state in
  Zustand.
- Do not add a second global state library.
- Do not make shared UI components depend on routes or project roles.
- Avoid index barrels that conceal circular imports.

## 8. UI/UX direction

### 8.1 Direction options

| Direction | Description | Trade-off |
| --- | --- | --- |
| Standard | Preserve the current warm paper, ink, and terracotta system; improve consistency and accessibility | Lowest implementation risk |
| Advanced | **Recommended.** Build an “annotation operations desk”: project-centered, compact, task-driven, and canvas-first | Strong identity while preserving usability |
| Avant-Garde | Editorial contact-sheet layout with bolder scale, asymmetry, and more experimental transitions | Highest visual distinction and highest workflow risk |

The implementation default is **Advanced**. It should retain the current warm
palette and functional density without decorative gradients, filler icons,
fake statistics, glassmorphism, or motion that does not explain a state change.

### 8.2 Visual system contract

#### Typography

- Keep Instrument Sans or a metrically compatible self-hosted sans for body
  text.
- Keep Sora for selected display headings, not every label.
- Keep DM Mono for identifiers, timestamps, revisions, and compact operational
  metadata.
- Self-host font files and Material Symbols so the self-hosted product does not
  depend on Google Fonts at runtime.
- Desktop body text: 16px default.
- Supporting text: 14px minimum.
- Operational metadata: 12px minimum and never used for primary instructions.
- Use at most regular, medium, and bold weights on one screen.

#### Color

- Keep warm page and surface neutrals.
- Use terracotta as the primary action/focus accent.
- Reserve green, amber, and red for semantic states.
- Do not introduce isolated blue/purple tones per component.
- Never rely on color alone for annotation status, save state, review state, or
  errors.
- Verify text, icon, focus, and disabled-state contrast against WCAG 2.2 AA.

#### Density and sizing

- Desktop controls: 40px minimum where space permits.
- Touch controls: 44px minimum.
- Canvas tool controls may be compact on desktop but must have tooltips and
  keyboard equivalents.
- Use a 4px base spacing grid with common steps of 8, 12, 16, 24, and 32px.
- Limit corner radii to a small set; avoid making every region a rounded card.
- Use borders and surface changes before large shadows.

#### Motion

- Use motion for page/context transition, panel open/close, job progress, and
  save confirmation.
- Avoid blanket fade-and-rise animations.
- Keep common UI transitions between 120ms and 220ms.
- Respect `prefers-reduced-motion` for every new transition.

### 8.3 Information architecture

Retain stable URLs and deep links:

~~~text
/projects
/projects/:projectId
/projects/:projectId/annotate
/projects/:projectId/review
/projects/:projectId/exports
~~~

Make them feel like one workspace through a persistent project shell:

~~~text
Global bar
  PixelQueue | project switcher | account

Project context bar
  project name | role | Dashboard | Annotate | Review | Export
  progress | current job state | primary next action

Route workspace
  page-specific content
~~~

Do not collapse every route into one component. The monolithic experience
comes from persistent context, shared status, and coherent transitions.

## 9. Page-level UX plan

### 9.1 Authentication

Current strengths to preserve:

- focused login/register route;
- explicit validation;
- optional Google OAuth;
- keyboard-accessible primitives.

Changes:

- Align login visuals with the selected warm operations-desk direction.
- Replace the emoji/data favicon with a real PixelQueue SVG mark.
- Keep one primary action per mode.
- Show password requirements before failed submission.
- Keep server and field errors adjacent to their cause.
- Add an offline/API-unreachable state distinct from invalid credentials.
- Ensure OAuth-disabled installations do not show an inert Google action.
- Preserve entered registration fields after a recoverable server error.
- Do not include fabricated product charts or testimonial content.

Done when:

- login, register, expired session, OAuth-disabled, API-down, and validation
  states have automated coverage;
- keyboard focus enters the first invalid field;
- a screen reader announces form and server errors once;
- mobile controls meet 44px targets.

### 9.2 Projects

Changes:

- Add project search when the list exceeds a practical threshold.
- Provide deterministic sorting: recently active, name, and creation date.
- Make each project card communicate real state: image count, pending review,
  last activity, and the user's role.
- Remove duplicate avatar decoration when member data is unavailable.
- Keep create-project as the dominant action.
- Move delete into an overflow menu with explicit project-name confirmation.
- Add a useful zero state with one create action and a short workflow summary.
- Preserve the currently selected sort/filter in the URL or local state.

Done when:

- projects remain usable with 0, 1, 20, and 200 records;
- card data comes from real backend fields;
- deletion is unavailable to unauthorized roles in the backend and UI;
- list focus order follows the visible order.

### 9.3 Project dashboard

Current loading fans out to project list, task preview, exports, and task stats.
Replace this with a project-scoped dashboard endpoint.

Proposed response:

~~~json
{
  "project": {},
  "my_role": "reviewer",
  "stats": {},
  "next_action": {},
  "recent_tasks": [],
  "recent_images": [],
  "recent_exports": [],
  "recent_activity": []
}
~~~

UI hierarchy:

1. Project identity and role.
2. One real next action.
3. Compact progress and queue health.
4. Recent images requiring attention.
5. Real audit/outbox activity.
6. Team management for authorized users.

Changes:

- Replace equal-weight stat cards with an action-first layout.
- Keep metrics compact and clickable when they map to a real filtered view.
- Do not synthesize “recent activity” from unrelated current rows; return real
  audit/outbox activity or show an honest empty state.
- Show upload, annotation, review, and export readiness in one workflow strip.
- Refresh affected dashboard sections after events without refetching every
  resource.
- Add stale/offline status without hiding previously loaded data.

Done when:

- initial dashboard data requires no more than two HTTP requests;
- the next action respects project role and actual queue state;
- incoming events do not create duplicate refreshes;
- empty, loading, partial-error, and stale-data states are tested.

### 9.4 Annotation workspace

Desktop layout:

~~~text
Project/context bar
Task/image strip

Tool rail | Canvas | Annotation inspector

Save/conflict/job status | Upload | Auto-label | Skip/Next
~~~

Changes:

- Keep the canvas as the visually dominant region.
- Make the tool rail stable; do not move tools when selections change.
- Add searchable/recent labels and explicit shape type.
- Show selected annotation details, source, confidence, review status, and
  delete action in one inspector.
- Make panels resizable on desktop and drawers on narrower screens.
- Preserve zoom and panel state per project where practical.
- Keep a visible task counter and recent image strip.
- Give upload files per-file queued/uploading/committing/completed/failed state.
- Show auto-label queued/running/completed/failed/stale states.
- Keep SaveStatus permanently allocated so the layout does not jump.
- Distinguish saved, saving, retrying, failed, offline, and conflict states.
- On HTTP 409, stop autosave, retain local edits, fetch the server revision,
  and offer reload or deliberate reapply; never silently overwrite.
- Keep undo/redo scoped to the current image and clear it deliberately on image
  change.
- Provide keyboard shortcuts for tool selection, undo/redo, save/retry,
  annotation navigation, and next task.

Responsive policy:

- `>=1280px`: full three-region workspace.
- `1024-1279px`: compact rail and narrower inspector.
- `768-1023px`: overlay inspector and reduced task strip.
- `<768px`: inspection/status/upload support; full geometry authoring is
  deferred unless a later touch-canvas milestone proves it reliable.

Done when:

- autosave never overlaps incorrectly or reconnects SSE on rerender;
- switching projects/images cannot apply stale responses;
- 409 conflict recovery preserves local work until the user decides;
- upload and auto-label failures are actionable;
- all primary actions have keyboard equivalents;
- canvas performance is measured with representative annotation counts;
- viewport resize does not lose the selected annotation.

### 9.5 Review workspace

Changes:

- Keep a three-region desktop layout: queue, read-only canvas, decision panel.
- Add filters for pending state, source, label, annotator, and confidence range
  only when the backend can return correct filtered results.
- Add keyboard actions for approve, reject, next annotation, next image, and
  focus comment.
- Keep approve/reject controls sticky and unambiguous.
- Require a comment for rejection only if adopted as an explicit product rule.
- Display source, confidence, current revision, and annotation position.
- Provide image-level progress and queue remaining count.
- Support bounded bulk review with a preview and final confirmation.
- After a revision-creating review, use returned current IDs or refetch the
  bundle; never continue using stale annotation IDs.
- Offer revision comparison only after the data contract is defined; do not
  fake a visual diff from incomplete rows.

Done when:

- rapid keyboard review cannot submit the same annotation twice;
- review controls lock during mutation;
- stale IDs produce a recoverable refresh path;
- bulk review remains bounded and atomic;
- queue selection persists after a background refresh where valid.

### 9.6 Exports

Changes:

- Show export eligibility before the create action:
  approved images, excluded images, and current-revision rule.
- Explain COCO and YOLO by compatibility, not decorative icons alone.
- Prevent accidental duplicate active exports of the same project/format where
  the backend policy permits.
- Show queued, running, completed, failed, and expired-download states.
- Surface sanitized failure categories and a retry action.
- Preserve completed export history with format, counts, timestamps, and
  download state.
- Refresh only export state for export events.
- Do not claim an archive is ready until storage stat/download succeeds.

Done when:

- zero-approved, queued, completed, failed, retry, and expired-link states are
  tested;
- downloaded archives match API-reported counts;
- keyboard and screen-reader users can identify job status without color.

## 10. Accessibility requirements

Apply these requirements to every UI work package:

- WCAG 2.2 AA contrast for text, icons, focus indicators, and controls.
- 16px default desktop body text.
- 44px touch targets; avoid 32px primary navigation on touch layouts.
- Visible focus for links, controls, tool buttons, canvas-adjacent actions, and
  custom menus.
- Correct heading order and page landmarks.
- `aria-live` regions for save, upload, job, and review outcomes without
  repeated announcements.
- Dialog focus trap, initial focus, Escape behavior, and focus restoration.
- No status communicated by color alone.
- Canvas annotations mirrored in a navigable semantic list.
- Keyboard selection of annotations must visually synchronize with the canvas.
- Zoom must not be disabled through viewport settings.
- Reduced-motion support for every added transition.
- Responsive reflow at 320 CSS pixels without page-level horizontal scrolling,
  except the intentionally bounded canvas work surface.

Automated checks do not replace keyboard and screen-reader review. Add automated
axe coverage to browser tests and record manual checks for the main workflow.

## 11. Performance and reliability budgets

These are acceptance targets, not claims about the current system.

- No more than a 10% increase in the existing production JavaScript gzip total
  for the initial shell without an approved justification.
- Keep canvas/Konva code route-lazy.
- Initial dashboard load: at most two application requests.
- One shared SSE connection per active project per browser tab.
- No refetch storm after a single project event.
- Stream uploads and downloads; do not buffer large objects in Python memory.
- ML inference never runs on the FastAPI event loop.
- A worker crash returns its leased job to the available queue after lease
  expiry.
- Repeated delivery of a job does not duplicate annotations or export records.
- Static hashed assets use immutable caching; `index.html` remains revalidated.
- Measure canvas interaction with representative small, medium, and dense
  annotation fixtures before setting a hard frame-time threshold.

## 12. Work packages

Each package should be a separate reviewable pull request or a very small group
of commits. Do not begin a package until its prerequisites and impact analysis
are satisfied.

In the checklists below, `[x]` means the capability is implemented in this
checkout and has a corresponding local check or documented contract. `[ ]`
means it is still a release gate, an environment-dependent verification step,
or an intentionally deferred migration/removal step.

### WP0 - Protect the baseline and record decisions

Prerequisites: none.

Tasks:

- [x] Checkpoint the current simplification/redesign without mixing new work.
- [x] Confirm branch, repository, worktree, and expected package.
- [ ] Repair or refresh the repository GitNexus runner if required.
- [ ] Re-index GitNexus and record freshness.
- [x] Re-run the local and live baseline where infrastructure is available.
- [x] Add ADRs for modular monolith, storage adapters, database jobs, and event
      outbox before deleting accepted Celery/MinIO decisions.
- [x] Record the selected UI direction and mobile annotation policy.

Done when:

- the current work can be restored independently;
- baseline commands and outcomes are recorded;
- architecture decisions have an explicit status;
- no runtime behavior changed.

Rollback: documentation-only revert.

### WP1 - Establish package boundaries without behavior changes

Prerequisites: WP0.

Tasks:

- [x] Define public module entry points.
- [x] Move configuration and database infrastructure behind stable imports.
- [x] Remove the annotation service's dependency on API authorization helpers by
      passing an authorization context or policy function.
- [x] Move worker execution helpers into the application job package.
- [x] Keep compatibility imports while callers migrate.
- [x] Add import-boundary checks or a lightweight architecture test.
- [x] Organize tests by module without rewriting unrelated assertions.

Done when:

- web routes, services, and jobs follow the dependency rules;
- all existing API and worker behavior remains unchanged;
- old import paths have a documented removal point;
- focused and full local tests pass.

Rollback: restore compatibility imports and prior package paths.

### WP2 - Build and serve the frontend from the web runtime

Prerequisites: WP1.

Tasks:

- [x] Add root multi-stage Dockerfile targets.
- [x] Copy Vite output into the web image.
- [x] Add explicit static asset and SPA fallback behavior.
- [x] Convert browser API calls to same-origin relative paths.
- [x] Add Vite development proxy configuration.
- [x] Preserve OAuth callback and cookie behavior.
- [x] Add cache headers and API-route shadowing tests.
- [ ] Remove the frontend service only after parity validation.

Done when:

- direct navigation and refresh work for every React route;
- API/OpenAPI/health/metrics/SSE routes are not shadowed;
- the complete auth workflow works through one browser origin;
- frontend container removal is reversible through the previous Compose file.

Rollback: re-enable the frontend/Nginx service and absolute API origin.

### WP3 - Introduce the storage port

Prerequisites: WP1.

Tasks:

- [x] Define storage protocol and domain-neutral result types.
- [x] Wrap current MinIO functions in the MinIO adapter.
- [x] Migrate API, worker, scripts, and tests to the protocol.
- [x] Add adapter contract tests.
- [ ] Keep MinIO as the only enabled backend in this package.

Done when:

- no route or job imports the MinIO SDK directly;
- current presign, stat, validation, weight, and export behavior is unchanged;
- adapter contract tests pass against MinIO.

Rollback: bind the storage port directly to the MinIO adapter.

### WP4 - Add local filesystem storage

Prerequisites: WP3.

Tasks:

- [x] Implement safe key-to-path resolution.
- [x] Implement signed same-origin upload/download targets.
- [x] Implement streaming and atomic writes.
- [x] Add local volume configuration and readiness checks.
- [x] Add traversal, tampering, expiry, large-file, and backup tests.
- [ ] Run the full upload, annotation, inference, and export demo locally.

Done when:

- both storage adapters pass the same behavior suite;
- a compact install can upload, annotate, review, export, restart, and download
  without MinIO;
- multi-host mode rejects local storage.

Rollback: set `STORAGE_BACKEND=minio` and retain existing object data.

### WP5 - Introduce the job dispatcher port

Prerequisites: WP1.

Tasks:

- [x] Wrap Celery dispatch in an adapter.
- [x] Route auto-label and export creation through the dispatcher protocol.
- [x] Preserve dispatch-failure HTTP and audit behavior.
- [x] Add adapter contract tests.
- [ ] Keep Celery/Redis as the only enabled job backend.

Done when:

- route modules do not import Celery;
- current worker tasks and task IDs remain unchanged;
- dispatch failure remains safe and observable.

Rollback: bind the dispatcher directly to Celery.

### WP6 - Add PostgreSQL job leasing

Prerequisites: WP5 and migration review.

Tasks:

- [x] Add `job_queue` migration and indexes.
- [x] Enqueue queue rows transactionally with domain job and audit data.
- [x] Implement lease, heartbeat, retry, completion, and failure operations.
- [x] Implement a runner command using the current job handlers.
- [ ] Cut over export jobs first.
- [ ] Cut over auto-label jobs after export soak testing.
- [ ] Test crash recovery, duplicate delivery, stale revisions, and shutdown.

Done when:

- queued work survives application and runner restarts;
- two workers cannot hold the same active lease;
- expired work is recovered;
- duplicate execution cannot duplicate business results;
- Celery can be re-enabled through configuration during the migration window.

Rollback: stop the database runner and set `JOB_BACKEND=celery`.

### WP7 - Add project-event outbox and resumable SSE

Prerequisites: WP6 is stable; separate CRITICAL-risk review.

Tasks:

- [x] Add project-event table and indexes.
- [x] Replace direct event publishes with the publisher protocol.
- [ ] Write event rows in business transactions.
- [x] Add SSE cursor and `Last-Event-ID` replay.
- [x] Add retention cleanup.
- [x] Update the shared frontend EventSource manager.
- [ ] Run event compatibility tests for every current event name.
- [ ] Remove Redis event usage only after live soak testing.

Done when:

- upload, save, review, auto-label, and export events retain their contracts;
- reconnecting clients recover retained events without duplicate destructive
  actions;
- clients still re-fetch authoritative state;
- Redis can be removed without losing job or event behavior.

Rollback: bind the publisher and SSE subscriber to Redis.

### WP8 - Consolidate Compose profiles and operations

Prerequisites: WP2, WP4, WP6, and WP7.

Tasks:

- [ ] Add standard, compact, and scale profiles.
- [x] Use the root Dockerfile targets.
- [x] Remove frontend, Redis, MinIO, and MinIO initializer from compact mode.
- [x] Keep optional S3/MinIO configuration documented.
- [x] Add readiness, migration, seed, backup, and restore commands.
- [ ] Verify resource limits and graceful worker shutdown.
- [x] Update production security and reverse-proxy guidance.

Done when:

- compact starts with application plus PostgreSQL;
- standard starts web, worker, and PostgreSQL;
- both complete the demo workflow;
- backups cover database and local objects;
- the scale profile rejects unsafe local storage.

Rollback: retain the previous Compose file as a release-level rollback path.

### WP9 - UI foundation and persistent project shell

Prerequisites: UI direction selected; may begin after WP0.

Tasks:

- [x] Consolidate design tokens and remove one-off colors.
- [x] Raise body and control sizes.
- [ ] Self-host fonts and icons.
- [x] Implement global and project context bars.
- [x] Preserve route lazy loading and role-aware navigation.
- [ ] Standardize loading, empty, stale, error, and offline states.
- [ ] Add shared semantic status components.
- [ ] Add browser accessibility tests.

Done when:

- every authenticated route shares stable project context;
- navigation works at 320px without losing access to routes;
- focus, typography, status, and motion requirements pass;
- no page invents a new visual token without review.

Rollback: retain existing shell and token configuration until each route moves.

### WP10 - Dashboard and project-list workflow

Prerequisites: WP9; dashboard API can be developed after WP1.

Tasks:

- [x] Add project-scoped dashboard endpoint.
- [x] Return real next action and activity.
- [x] Add project search/sort and truthful card metadata.
- [x] Implement action-first dashboard hierarchy.
- [x] Coalesce event refreshes by affected data area.
- [ ] Cover large-list, empty, partial-error, and stale states.

Done when:

- the dashboard requires no more than two requests;
- no fabricated or inferred activity is displayed as an event;
- the next action is role- and state-correct;
- project selection remains fast with representative list sizes.

Rollback: retain existing hooks behind a feature flag until parity is proven.

### WP11 - Annotation workflow

Prerequisites: WP9; preserve current revision and autosave contracts.

Tasks:

- [ ] Split page orchestration from canvas, task, upload, and inspector regions.
- [ ] Add resizable/overlay panels by viewport.
- [ ] Improve labels, selected-annotation details, and keyboard controls.
- [ ] Implement explicit save/offline/conflict state machine.
- [ ] Integrate job status with auto-label UI.
- [ ] Add dense-canvas and rapid-navigation test fixtures.
- [x] Validate multi-upload and presigned URL renewal.

Done when:

- local work is never silently discarded;
- stale responses cannot replace the active image;
- auto-labeling cannot overwrite a newer manual revision;
- primary annotation actions are keyboard-operable;
- representative canvas performance is measured and recorded.

Rollback: keep the existing annotation route available behind a feature flag.

### WP12 - Review and export workflows

Prerequisites: WP9; review revision contract unchanged.

Tasks:

- [ ] Add review filters and keyboard review flow.
- [ ] Add bounded bulk-review preview.
- [ ] Handle returned/current annotation IDs correctly.
- [ ] Add export eligibility data and failure categories.
- [ ] Add duplicate-active-export policy if approved.
- [ ] Cover complete keyboard and screen-reader journeys.

Done when:

- review mutation cannot reuse stale IDs;
- bulk actions remain atomic and bounded;
- export readiness and status are truthful;
- the complete upload-to-export browser journey passes.

Rollback: retain existing pages behind route-level feature flags.

### WP13 - Remove compatibility code and refresh documentation

Prerequisites: all cutovers stable for an agreed release window.

Tasks:

- [ ] Remove compatibility imports and feature flags no longer required.
- [ ] Remove Celery/Redis and MinIO-only code from the compact dependency set.
- [ ] Remove obsolete Dockerfiles and Nginx configuration.
- [x] Update architecture, development, deployment, security, and backup docs.
- [ ] Replace stale screenshots with images from the implemented interface.
- [ ] Remove or supersede outdated ADRs; do not silently delete decision history.
- [ ] Refresh the test baseline and release notes.

Done when:

- documentation matches the shipped topology and UI;
- no stale environment variables or dead links remain;
- clean-clone setup succeeds from the README;
- GitNexus and all quality gates pass.

Rollback: release-level rollback to the last compatible deployment; database
migrations must retain safe downgrades until the compatibility window closes.

## 13. Dependency sequence

~~~text
WP0
 |
 +--> WP1 --> WP2 -------------------------+
 |      |                                  |
 |      +--> WP3 --> WP4 ------------------+--> WP8 --> WP13
 |      |                                  |
 |      +--> WP5 --> WP6 --> WP7 ----------+
 |
 +--> WP9 --> WP10 --> WP11 --> WP12 ------+--> WP13
~~~

UI work can proceed alongside infrastructure work after WP0, but route/API
contracts must be coordinated. Do not make UI correctness depend on an
unfinished infrastructure adapter.

## 14. Pull request slicing

Recommended sequence:

1. `docs: record modular monolith decisions and baseline`
2. `refactor(core): establish module and infrastructure boundaries`
3. `build(web): serve the Vite application from FastAPI`
4. `refactor(storage): introduce storage backend protocol`
5. `feat(storage): add local filesystem backend`
6. `refactor(jobs): introduce job dispatcher protocol`
7. `feat(jobs): add PostgreSQL queue and runner`
8. `feat(events): add durable project event outbox`
9. `build(compose): add compact and standard profiles`
10. `refactor(ui): establish project workspace and design system`
11. `feat(ui): make dashboard action-first`
12. `feat(ui): improve annotation workflow and conflict recovery`
13. `feat(ui): improve review and export workflows`
14. `docs: remove stale topology and refresh verification record`

Each pull request should:

- have one primary migration seam;
- state enabled and fallback adapters;
- include a rollback method;
- update relevant tests and docs;
- avoid unrelated formatting churn;
- run GitNexus impact before edits and change analysis before commit.

## 15. Verification matrix

### 15.1 Static and unit checks

~~~powershell
.\test_env\Scripts\python.exe -m ruff check api worker tests
.\test_env\Scripts\python.exe -m compileall -q api\app worker
.\test_env\Scripts\python.exe -m pytest -q tests\worker

Set-Location frontend
npm.cmd test
npm.cmd run lint
npm.cmd run format:check
npm.cmd run build
~~~

Update paths as modules move; do not keep obsolete paths merely to preserve the
command text.

### 15.2 Live integration checks

- Authentication: register, login, refresh rotation, logout, OAuth callback.
- Authorization: project roles for every changed endpoint.
- Upload: multiple files, invalid bytes, oversize image, duplicate commit,
  expired upload target, storage restart.
- Annotation: save, autosave retry, simultaneous revision conflict, undo/redo,
  URL renewal.
- Auto-label: queued, retry, stale base revision, provider fallback, worker
  crash, duplicate delivery.
- Review: per-annotation, bulk review, stale ID, refetch current bundle.
- Export: COCO, YOLO, failure, retry, duplicate delivery, archive download.
- Events: every current event, reconnect, replay, retention boundary, project
  authorization.
- Operations: migration, restart, backup, restore, graceful shutdown.

### 15.3 Browser checks

Add a browser suite covering:

1. Sign in.
2. Create/open a project.
3. Upload several images.
4. Annotate and confirm save state.
5. Trigger auto-label and observe status.
6. Review manually and in bulk.
7. Create and download an export.
8. Refresh/reconnect during running jobs.
9. Repeat role-restricted portions as annotator and reviewer.

Run at representative desktop, laptop, tablet, and narrow mobile viewports.
Include automated axe checks and manual keyboard verification.

### 15.4 GitNexus gates

Before editing a function, class, or method:

~~~powershell
node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .
~~~

- Stop and warn on `HIGH` or `CRITICAL` risk.
- Treat `UNKNOWN` as unresolved and confirm with source search.
- Record callers, affected processes, and risk in the work log or PR.

Before committing:

~~~powershell
node .gitnexus/run.cjs detect-changes --scope all --repo .
node .gitnexus/run.cjs detect-changes --scope compare --base-ref main --repo .
~~~

`partial: true` or `truncated: true` is not a clean result. Re-run with enough
coverage.

### 15.5 Repository hygiene

~~~powershell
git diff --check
git status --short
git diff --stat
docker compose config --quiet
docker compose config --services
~~~

Stage only the files named by the active work package.

## 16. Risk register

| Risk | Impact | Mitigation | Rollback |
| --- | --- | --- | --- |
| Existing dirty tree hides scope | Critical | Checkpoint first; narrow PRs; compare exact files | Restore checkpoint/worktree |
| Event migration breaks refreshes | Critical | Isolated outbox phase; contract tests for every event | Redis publisher/subscriber adapter |
| Job leasing duplicates effects | Critical | Idempotent handlers, leases, crash and redelivery tests | Celery dispatcher |
| Embedded ML blocks HTTP | High | Separate process/pool; standard profile remains default | Separate worker role |
| Local storage used across hosts | High | Reject unsafe config; S3 required for multi-host | S3/MinIO adapter |
| SPA fallback shadows API/docs | High | Route ordering and 404/cache tests | Frontend/Nginx service |
| Cookie/OAuth origin regression | High | Same-origin auth E2E and config validation | Previous frontend origin |
| Upload semantics diverge by backend | High | Shared adapter contract and end-to-end tests | MinIO backend |
| Database queue grows indefinitely | Medium | Retention, indexes, metrics, cleanup job | Pause dispatcher and cleanup safely |
| Outbox grows indefinitely | Medium | Retention policy and cursor-aware cleanup | Pause cleanup and retain rows |
| UI redesign changes business behavior | High | Feature flags; keep services/hooks contracts | Existing routes/pages |
| Small type and controls remain | Medium | Token-level minimums and viewport tests | N/A; fix before release |
| Remote fonts break self-hosted UI | Medium | Bundle fonts/icons | System fallback stack |
| Ultralytics licensing mismatch | High | Complete license review before distribution | Disable/remove affected provider |

## 17. Observability requirements

Add or retain metrics for:

- HTTP latency/error rate by route class;
- active SSE connections and reconnects;
- queued/running/failed jobs by kind;
- queue age, attempts, lease expirations, and recovery count;
- job runtime and provider/model identity;
- storage read/write failures and transferred bytes;
- outbox age and retained row count;
- annotation conflict and autosave failure count;
- export completion and failure categories.

Logs should include request ID, project ID, job ID, event ID, storage backend,
and worker identity where applicable. Never log credentials, cookies, raw JWTs,
signed URLs, or sensitive object contents.

## 18. Security requirements

- Preserve CSRF validation for unsafe cookie-authenticated requests.
- Validate storage keys and signed local URLs against traversal and tampering.
- Keep uploaded objects private by default.
- Bind local development ports to loopback unless explicitly configured.
- Overwrite, rather than append to, untrusted forwarding headers at the trusted
  reverse proxy.
- Keep production secret and cookie validation.
- Apply rate limiting to local upload/download token endpoints.
- Bound job payload and event payload sizes.
- Sanitize job failure messages returned to clients.
- Verify archive paths to prevent ZIP traversal.
- Define file permissions and backup encryption for local storage.
- Review dependency and ML model licensing before public deployment.

## 19. Decisions to confirm

The plan can proceed with the recommended defaults unless maintainers choose
otherwise.

| Decision | Recommended default |
| --- | --- |
| Normal deployment | Standard: web + worker + PostgreSQL |
| Small/demo deployment | Compact embedded-runner profile |
| Job backend | PostgreSQL leasing |
| Event backend | PostgreSQL outbox plus resumable SSE |
| Compact storage | Local filesystem volume |
| Scale storage | S3-compatible |
| UI direction | Advanced annotation operations desk |
| Mobile authoring | View/upload/review first; full drawing deferred |
| Fonts/icons | Self-host current open font assets |
| Route strategy | Preserve deep links inside persistent project shell |

## 20. Initiative definition of done

The initiative is complete only when all of the following are true:

- [x] One application package owns web, domain, jobs, and infrastructure ports.
- [x] One root Dockerfile defines web, worker, and compact targets.
- [x] Production React assets are served by the web runtime.
- [ ] Standard deployment requires only web, worker, and PostgreSQL, plus an
      explicitly selected storage backend.
- [x] Compact deployment requires only application and PostgreSQL.
- [ ] Redis is not required by the default job or event path.
- [x] MinIO is optional rather than mandatory.
- [ ] Upload, annotation, auto-label, review, and export invariants are preserved.
- [ ] Jobs recover safely after runner crashes.
- [x] SSE reconnects can resume retained project events.
- [x] The UI uses a persistent project workspace and action-first dashboard.
- [x] Annotation conflicts and job failures have deliberate recovery paths.
- [ ] Typography, targets, focus, contrast, and reduced motion meet the stated
      accessibility requirements.
- [ ] Browser E2E covers the complete role-aware workflow.
- [ ] Compact and standard live demos pass after restart and restore.
- [x] Architecture, deployment, development, security, and backup docs match
      the shipped system.
- [x] GitNexus change analysis is complete and non-truncated.
- [ ] No unrelated dirty files are included in the implementation commits.

## 21. Recommended first implementation batch

Do not begin with Redis or MinIO removal. The first implementation batch should
contain only:

1. WP0 baseline protection and decisions.
2. WP1 import/package boundaries with behavior unchanged.
3. WP2 production frontend integration.
4. WP9 design tokens and persistent project shell, without page-level workflow
   rewrites.

This batch produces visible simplification and UI cohesion while retaining the
existing storage, job, event, and annotation safety paths. Storage, jobs, events,
and detailed workflow redesign then proceed through independently reversible
packages.
