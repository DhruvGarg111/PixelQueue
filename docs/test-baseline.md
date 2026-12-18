# Verification record

Verification re-run on `implement/simplification-plan` on 2026-09-02 after the
audit remediation work. Commands and outcomes are recorded so later phases can
answer "regression or pre-existing?".

## Static and unit gates

| Check | Command | Result |
| --- | --- | --- |
| Python lint | `ruff check --cache-dir .ruff-cache-final api worker scripts tests` | pass |
| Python compile | `PYTHONPYCACHEPREFIX=.pycache-final python -m compileall -q api worker scripts` | pass |
| Frontend tests | `frontend: npm test -- --run` | 56 passed (13 files) |
| Frontend lint | `frontend: npm run lint` | pass (0 errors, 0 warnings) |
| Frontend format | `frontend: npm run format:check` | pass |
| Frontend build | `frontend: npm run build` | pass (no empty chunk warning) |
| Backend tests | `test_env/Scripts/python.exe -m pytest -o addopts= -m "not live" --basetemp .pytest-final8 tests` | 120 passed, 26 live deselected |
| Repo hygiene | `git diff --check` | pass (line-ending warnings only) |
| CI workflow | `.github/workflows/ci.yml` | Backend + Frontend jobs defined |
| Frontend production dependencies | `npm audit --omit=dev` | 0 vulnerabilities |

## Live integration gates

The current verification session did not start a Compose stack (`docker compose
ps` is empty), so networked PostgreSQL/Redis/MinIO and browser-level flows remain
unverified. Run these only against an isolated, rebuilt stack:

| Check | Command | Result |
| --- | --- | --- |
| Standard/compact Compose config | `docker compose config` and `docker compose --profile compact config` | pass (static render only) |
| Full live Python suite | `test_env/Scripts/python.exe -m pytest -m live` | not run; requires healthy services |
| Demo flow | `tests/integration/run_demo_flow.py` | not run; requires healthy services |

## GitNexus

- The index was usable for exact-symbol impact checks; FTS remained unavailable
  because the native extension could not load its OpenSSL 3 dependencies.
- Final `detect-changes --scope all --repo .` was non-partial and reported 104
  changed files, 509 changed symbols, 160 affected processes, and aggregate
  `critical` risk. This is expected for the broad uncommitted remediation tree;
  it is a review signal, not evidence that every path is unsafe.

## Not yet verified at baseline

- Browser-level E2E (sign-in -> upload -> annotate -> auto-label -> review ->
  export) requires a running isolated stack.
- Compact/standard topology demos require a running isolated Compose stack.
- Runtime performance with large datasets.

## Decisions

- [Modular monolith deployment](decisions/modular-monolith.md) - accepted/implemented
- [Storage adapters](decisions/storage-adapters.md) - accepted
- [PostgreSQL job leasing](decisions/database-jobs.md) - accepted opt-in
- [Project-event outbox](decisions/event-outbox.md) - accepted durable path
- [UI direction and mobile policy](decisions/ui-direction.md) - adopted
- Previously accepted decisions (FastAPI, Celery/Redis, MinIO, in-worker
  inference) remain authoritative until each replacement completes its
  migration window.
