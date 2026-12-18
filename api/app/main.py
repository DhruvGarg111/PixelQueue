from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.csrf import CSRFMiddleware
from app.core.metrics import metrics_middleware
from app.core.rate_limit import limiter
from app.storage import get_storage_backend
from app.web.static import register_static_app

settings = get_settings()
cors_origins = settings.cors_origins
allow_credentials = "*" not in cors_origins


@asynccontextmanager
async def lifespan(app: FastAPI):
    get_storage_backend().ensure_ready()
    app.state.oauth_http_client = httpx.AsyncClient(
        timeout=httpx.Timeout(10.0, connect=5.0),
        limits=httpx.Limits(max_connections=100, max_keepalive_connections=20),
    )
    yield
    if hasattr(app.state, "oauth_http_client") and app.state.oauth_http_client:
        await app.state.oauth_http_client.aclose()


app = FastAPI(title=settings.app_name, version="1.3.0", lifespan=lifespan)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.middleware("http")(metrics_middleware)

app.add_middleware(CSRFMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)

# API, health, metrics, OpenAPI, and SSE routes are registered above;
# static asset mounting and the SPA fallback come last so nothing the
# backend owns is shadowed by the frontend build (plan §6.2).
register_static_app(app)
