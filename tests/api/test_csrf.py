from fastapi.testclient import TestClient
from unittest.mock import MagicMock
from app.main import app
from app.api.deps import get_db, get_current_user
from app.models import User, GlobalRole

# Set raise_server_exceptions=False to prevent internal validation/mock errors from crashing tests
client = TestClient(app, raise_server_exceptions=False)

def test_csrf_cookie_issued_on_get_request():
    response = client.get("/healthz")
    assert response.status_code == 200
    assert "csrf_token" in response.cookies


def test_csrf_validation_fails_on_mutation_with_cookie_auth_lacking_header():
    mock_db = MagicMock()
    mock_user = User(
        email="test@example.com",
        full_name="Test User",
        global_role=GlobalRole.annotator,
    )
    
    app.dependency_overrides[get_db] = lambda: mock_db
    app.dependency_overrides[get_current_user] = lambda: mock_user
    try:
        # Set auth cookie (representing cookie auth)
        client.cookies.set("pixelqueue_access", "valid_cookie_value")
        
        # Mutation without header -> should be rejected with 403
        response = client.post("/api/v1/projects", json={"name": "New Project"})
        assert response.status_code == 403
        assert "CSRF validation failed" in response.json()["detail"]
    finally:
        client.cookies.clear()
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)


def test_csrf_validation_passes_on_mutation_with_valid_header():
    mock_db = MagicMock()
    mock_user = User(
        email="test@example.com",
        full_name="Test User",
        global_role=GlobalRole.annotator,
    )
    
    app.dependency_overrides[get_db] = lambda: mock_db
    app.dependency_overrides[get_current_user] = lambda: mock_user
    try:
        client.cookies.set("pixelqueue_access", "valid_cookie_value")
        client.cookies.set("csrf_token", "my_secret_csrf_token")
        
        response = client.post(
            "/api/v1/projects",
            json={"name": "New Project"},
            headers={"X-CSRF-Token": "my_secret_csrf_token"}
        )
        # Verify it bypassed the CSRF check (status code should NOT be 403)
        assert response.status_code != 403
    finally:
        client.cookies.clear()
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)


def test_csrf_ignored_for_bearer_auth():
    mock_db = MagicMock()
    mock_user = User(
        email="test@example.com",
        full_name="Test User",
        global_role=GlobalRole.annotator,
    )
    
    app.dependency_overrides[get_db] = lambda: mock_db
    app.dependency_overrides[get_current_user] = lambda: mock_user
    try:
        # Authorization header but no cookies -> CSRF should be ignored
        response = client.post(
            "/api/v1/projects",
            json={"name": "New Project"},
            headers={"Authorization": "Bearer my_access_token"}
        )
        assert response.status_code != 403
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)


def test_csrf_ignored_for_local_presigned_upload():
    """Signed upload capabilities authenticate the direct browser PUT."""
    try:
        client.cookies.set("pixelqueue_access", "valid_cookie_value")
        response = client.put(
            "/api/v1/storage/upload/projects/demo/images/object",
            content=b"not-an-image",
        )
        # The route may be disabled in the default MinIO configuration, but
        # it must not be rejected by the session-CSRF guard first.
        assert response.status_code != 403
    finally:
        client.cookies.clear()


def test_csrf_enforced_for_refresh_cookie_without_access_cookie():
    try:
        client.cookies.set("pixelqueue_refresh", "valid_refresh_cookie")
        response = client.post(
            "/api/v1/auth/refresh",
            json={},
        )
        assert response.status_code == 403
        assert response.json()["detail"] == "CSRF validation failed"
    finally:
        client.cookies.clear()
