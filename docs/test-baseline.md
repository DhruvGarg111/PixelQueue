# Test baseline (Phase 0)

Recorded before the simplification plan's structural changes, on branch
`fix/frontend-dependabot-vulnerabilities`.

Environment notes:

- Python 3.11.16 system; `test_env/` venv is Python 3.12.6 with pytest 8.4.2.
- `pytest-asyncio` is NOT installed in `test_env`, so async-routed tests cannot
  run (pre-existing environment gap, not a regression).
- `tests/ml_service/` fails at collection: `cv2` is not installed in
  `test_env`. ML tests require the ml-service venv.
- Live-stack tests under `tests/api/` (e.g. `test_api_smoke.py`,
  `test_auth_onboarding.py`, `test_annotation_workflow.py`) require the Docker
  stack at `http://localhost:8000`; Docker daemon was not running during
  baseline. They fail with `ConnectionRefusedError`.
- `frontend/package-lock.json` and `node_modules` were present from the
  dependabot branch; `npm ci` not re-run (lockfile in sync).

## Frontend

- `npm run lint`: 0 errors, 7 warnings (pre-existing; react-refresh
  export warning in `Button.jsx`, exhaustive-deps warnings in
  `useExportsList.js`/`useReviewQueue.js`, unused `projectId` in
  `Sidebar.jsx`, plus 3 more).
- `npm test`: 4 files / 8 tests passed (geometry, debounce, apiClient,
  authPage).
- `npm run build`: succeeded (Vite, 219 modules).

## Backend (test_env venv, non-live tests)

- `tests/api` + `tests/worker` subset runnable without the stack:
  14 passed, 1 failed (`test_events_parsing.py::test_stream_events_handles_invalid_json`
  — async test, blocked by missing pytest-asyncio).
- `test_config_validation`, `test_csrf`, `test_metrics_auth`, `test_rate_limit`,
  `test_google_oauth`, `tests/worker/test_geometry.py` pass.

## Artifacts

- FastAPI `/openapi.json` (25 paths) saved as
  `$TEMP/pixelqueue-openapi-baseline.json` for later diffing.
- Compose services (`docker compose config --services`): api, frontend,
  minio, minio-init, ml-service, postgres, redis, worker; `bootstrap` is
  gated behind the `tools` profile.
