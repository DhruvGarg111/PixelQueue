# Verification record

Baseline re-verified on `implement/simplification-plan` on 2026-08-29 before
the modular monolith work packages began. Commands and outcomes are recorded
so later phases can answer "regression or pre-existing?".

## Static and unit gates

| Check | Command | Result |
| --- | --- | --- |
| Python lint | `test_env/Scripts/python.exe -m ruff check api worker tests` | pass |
| Python compile | `test_env/Scripts/python.exe -m compileall -q api/app worker` | pass |
| Frontend tests | `frontend: npm test` | 26 passed (11 files) |
| Frontend lint | `frontend: npm run lint` | pass |
| Frontend format | `frontend: npm run format:check` | pass |
| Frontend build | `frontend: npm run build` | pass (route-lazy chunks intact) |
| Repo hygiene | `git diff --check` | pass |

## Live integration gates

Run against a fully built Compose stack (postgres, redis, minio, minio-init,
api, worker, frontend all healthy):

| Check | Command | Result |
| --- | --- | --- |
| Full Python suite | `test_env/Scripts/python.exe -m pytest` | 58 passed |
| Demo flow | `tests/integration/run_demo_flow.py` (part of suite) | pass |

The same suite run with the stack down fails 16 tests + 3 errors with
`ConnectionRefusedError` — those are live-stack tests, not code failures.

## GitNexus

- Runner repaired (global gitnexus 1.6.10 reinstalled; the previous shims
  pointed at a missing install).
- Re-indexed 2026-08-29: 1,847 nodes, 4,473 edges, 63 clusters, 150 flows.
- `detect-changes --scope all` on the pre-checkpoint redesign tree reported
  aggregate `critical` risk (expected: that tree is the user's broad redesign
  being checkpointed by WP0, validated live above before commit).

## Not yet verified at baseline

- Browser-level E2E (sign-in -> upload -> annotate -> auto-label -> review ->
  export) — scheduled with the UI work packages.
- Compact/standard topology demos (require the compose profile work).
- Runtime performance with large datasets.

## Decisions

- [Modular monolith deployment](decisions/modular-monolith.md) — proposed
- [Storage adapters](decisions/storage-adapters.md) — proposed
- [PostgreSQL job leasing](decisions/database-jobs.md) — proposed
- [Project-event outbox](decisions/event-outbox.md) — proposed
- [UI direction and mobile policy](decisions/ui-direction.md) — adopted
- Previously accepted decisions (FastAPI, Celery/Redis, MinIO, in-worker
  inference) remain authoritative until each replacement completes its
  migration window.
