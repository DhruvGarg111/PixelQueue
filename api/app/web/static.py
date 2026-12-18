"""Static asset and SPA serving for the web runtime (plan §6.2).

Registered AFTER every API route so nothing is shadowed:

- hashed Vite assets under ``/assets`` get immutable cache headers;
- other real files at the build root (favicon, icons, manifests) are
  served directly with revalidation semantics;
- ``index.html`` is served with no-cache semantics;
- the SPA fallback applies only to GET requests that accept HTML and
  never to ``/api``, ``/docs``, ``/redoc``, ``/openapi.json``,
  ``/readyz``, ``/healthz``, or ``/metrics``;
- missing assets keep a plain 404 (no HTML body for tooling).

The build directory is configurable (``STATIC_DIR``) so the container
image can point at the copied frontend build.
"""

from __future__ import annotations

from pathlib import Path

from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.staticfiles import StaticFiles

from app.core.config import get_settings

API_RESERVED_PREFIXES = ("/api",)
RESERVED_PATHS = {
    "/docs",
    "/redoc",
    "/openapi.json",
    "/readyz",
    "/healthz",
    "/metrics",
}

IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
REVALIDATE_CACHE = "no-cache"


def default_static_root() -> Path:
    """The configured build directory, else ``api/app/web/static``.

    ``STATIC_DIR`` wins (the web image sets it because pip installs the
    package into site-packages while the frontend build is copied into
    the source tree); the packaged default covers source checkouts.
    """
    configured = get_settings().static_dir.strip()
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parent / "static"


def is_reserved_path(path: str) -> bool:
    if path in RESERVED_PATHS:
        return True
    return any(path == prefix or path.startswith(prefix + "/") for prefix in API_RESERVED_PREFIXES)


def register_static_app(app, static_root: Path | None = None) -> None:
    """Mount SPA + asset serving on an already-routed FastAPI app.

    No-op when the build directory has no ``index.html`` so an API-only
    deployment keeps its current behavior.
    """
    root = (static_root if static_root is not None else default_static_root()).resolve()
    if not (root / "index.html").is_file():
        return

    files = StaticFiles(directory=root)
    assets = StaticFiles(directory=root / "assets", check_dir=False)

    @app.api_route("/{spa_path:path}", methods=["GET", "HEAD"], include_in_schema=False, name="spa_index_or_404")
    async def spa_index_or_404(request: Request, spa_path: str):
        if is_reserved_path("/" + spa_path) or spa_path == "assets":
            raise HTTPException(status_code=404)
        if spa_path.startswith("assets/"):
            response = await assets.get_response(spa_path.removeprefix("assets/"), request.scope)
            response.headers["Cache-Control"] = IMMUTABLE_CACHE
            return response
        try:
            # StaticFiles owns directory confinement and HTTP revalidation.
            response = await files.get_response(spa_path or "index.html", request.scope)
        except HTTPException as exc:
            html_navigation = request.method == "GET" and "text/html" in request.headers.get("accept", "")
            if exc.status_code != 404 or not html_navigation:
                raise
            response = await files.get_response("index.html", request.scope)
        response.headers["Cache-Control"] = REVALIDATE_CACHE
        return response
