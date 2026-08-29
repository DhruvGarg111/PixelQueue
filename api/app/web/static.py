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


def _safe_child(root: Path, relative: str) -> Path | None:
    """Resolve ``relative`` under ``root``, rejecting traversal."""
    try:
        candidate = (root / relative).resolve()
    except (OSError, ValueError):
        return None
    try:
        candidate.relative_to(root.resolve())
    except ValueError:
        return None
    return candidate


def register_static_app(app, static_root: Path | None = None) -> None:
    """Mount SPA + asset serving on an already-routed FastAPI app.

    No-op when the build directory has no ``index.html`` so an API-only
    deployment keeps its current behavior.
    """
    root = (static_root if static_root is not None else default_static_root()).resolve()
    index_path = root / "index.html"
    assets_root = root / "assets"
    if not index_path.is_file():
        return

    from fastapi.responses import FileResponse
    from starlette.responses import Response as StarletteResponse

    @app.middleware("http")
    async def spa_fallback(request, call_next):
        response = await call_next(request)
        path = request.url.path

        # Hashed assets get immutable caching; missing ones keep their
        # plain 404 from the static mount (no HTML for tooling).
        if path.startswith("/assets/") and response.status_code < 400 and "Cache-Control" not in response.headers:
            response.headers["Cache-Control"] = IMMUTABLE_CACHE

        # SPA fallback: only HTML-accepting GET navigations that routed
        # to nothing outside the reserved API surface.
        if (
            response.status_code == 404
            and request.method == "GET"
            and not is_reserved_path(path)
            and not path.startswith("/assets/")
            and "text/html" in request.headers.get("accept", "")
        ):
            return StarletteResponse(
                content=index_path.read_bytes(),
                status_code=200,
                media_type="text/html; charset=utf-8",
                headers={"Cache-Control": REVALIDATE_CACHE},
            )

        return response

    app.mount("/assets", StaticFiles(directory=str(assets_root)), name="assets")

    @app.get("/{spa_path:path}", include_in_schema=False, name="spa_index_or_404")
    async def spa_index_or_404(spa_path: str):
        if not spa_path:
            return FileResponse(
                str(index_path),
                media_type="text/html; charset=utf-8",
                headers={"Cache-Control": REVALIDATE_CACHE},
            )
        target = _safe_child(root, spa_path)
        if target is not None and target.is_file():
            return FileResponse(
                str(target),
                headers={"Cache-Control": REVALIDATE_CACHE},
            )
        # Unknown concrete path: plain 404; the middleware upgrades
        # HTML-accepting GETs to the SPA shell.
        from starlette.exceptions import HTTPException as StarletteHTTPException

        raise StarletteHTTPException(status_code=404)
