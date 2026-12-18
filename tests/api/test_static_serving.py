"""Cache headers and API-route shadowing for the web runtime (plan §6.2).

Runs against a fixture build directory so no frontend build is needed.
"""

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.web.static import register_static_app


@pytest.fixture()
def fixture_build(tmp_path: Path) -> Path:
    (tmp_path / "index.html").write_text("<html><body>PixelQueue SPA</body></html>", encoding="utf-8")
    assets = tmp_path / "assets"
    assets.mkdir()
    (assets / "index-abc123.js").write_text("console.log('bundle')", encoding="utf-8")
    (tmp_path / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    return tmp_path


@pytest.fixture()
def app_with_static(fixture_build: Path) -> FastAPI:
    app = FastAPI()

    @app.get("/api/v1/ping")
    def ping():
        return {"pong": True}

    @app.get("/readyz")
    def readyz():
        return {"ok": True}

    register_static_app(app, static_root=fixture_build)
    return app


@pytest.fixture()
def client(app_with_static: FastAPI) -> TestClient:
    return TestClient(app_with_static)


def test_root_serves_index_html_with_revalidation(client: TestClient):
    response = client.get("/", headers={"accept": "text/html"})
    assert response.status_code == 200
    assert "PixelQueue SPA" in response.text
    assert response.headers["cache-control"] == "no-cache"


def test_hashed_assets_are_immutable(client: TestClient):
    response = client.get("/assets/index-abc123.js")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_missing_asset_returns_plain_404(client: TestClient):
    response = client.get("/assets/does-not-exist.js")
    assert response.status_code == 404
    assert "text/html" not in response.headers.get("content-type", "")


def test_spa_fallback_for_html_navigation(client: TestClient):
    response = client.get("/projects/some-id/annotate", headers={"accept": "text/html"})
    assert response.status_code == 200
    assert "PixelQueue SPA" in response.text


def test_spa_fallback_ignored_for_json_clients(client: TestClient):
    response = client.get("/projects/some-id/annotate", headers={"accept": "application/json"})
    assert response.status_code == 404


def test_spa_fallback_ignored_for_non_get(client: TestClient, app_with_static: FastAPI):
    client_with = TestClient(app_with_static)
    response = client_with.post("/projects/some-id/annotate", headers={"accept": "text/html"})
    assert response.status_code == 405 or response.status_code == 404


def test_api_routes_are_never_shadowed(client: TestClient):
    response = client.get("/api/v1/ping", headers={"accept": "text/html"})
    assert response.status_code == 200
    assert response.json() == {"pong": True}


def test_unknown_api_path_returns_json_404_not_spa(client: TestClient):
    response = client.get("/api/v1/definitely-not-a-route", headers={"accept": "text/html"})
    assert response.status_code == 404
    assert "PixelQueue SPA" not in response.text


def test_reserved_paths_are_not_served_as_spa(client: TestClient):
    for reserved in ("/docs", "/openapi.json"):
        response = client.get(reserved, headers={"accept": "text/html"})
        assert response.status_code != 200 or "PixelQueue SPA" not in response.text


def test_real_file_at_build_root_is_served(client: TestClient):
    response = client.get("/favicon.svg")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-cache"


def test_root_file_revalidates(client: TestClient):
    first = client.get("/favicon.svg")
    cached = client.get("/favicon.svg", headers={"if-none-match": first.headers["etag"]})
    assert cached.status_code == 304
    assert cached.headers["cache-control"] == "no-cache"


def test_reserved_path_cannot_be_served_from_build(client: TestClient, fixture_build: Path):
    (fixture_build / "api").mkdir()
    (fixture_build / "api" / "unused.txt").write_text("not an API route", encoding="utf-8")
    assert client.get("/api/unused.txt", headers={"accept": "text/html"}).status_code == 404


def test_traversal_is_rejected(client: TestClient, fixture_build: Path):
    response = client.get("/..%2f..%2fsecret.txt", headers={"accept": "text/html"})
    # Either a 404 or the SPA shell is acceptable; never a file outside root.
    assert response.status_code in (200, 404)
    if response.status_code == 200:
        assert "PixelQueue SPA" in response.text


def test_register_is_noop_without_index(tmp_path: Path):
    app = FastAPI()
    register_static_app(app, static_root=tmp_path)  # empty dir
    assert not any(getattr(r, "name", "") == "spa_index_or_404" for r in app.routes)
