from fastapi.testclient import TestClient
from unittest.mock import MagicMock
from starlette.requests import Request
from app.main import app
from app.api.deps import get_db

client = TestClient(app)

def test_login_rate_limiting():
    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.one_or_none.return_value = None

    app.dependency_overrides[get_db] = lambda: mock_db
    try:
        # Perform 5 requests (the limit)
        for i in range(5):
            response = client.post(
                "/api/v1/auth/login",
                json={"email": "test@example.com", "password": "password123"}
            )
            assert response.status_code == 401

        # The 6th request should return 429
        response = client.post(
            "/api/v1/auth/login",
            json={"email": "test@example.com", "password": "password123"}
        )
        assert response.status_code == 429
        assert "rate limit exceeded" in response.text.lower()
    finally:
        app.dependency_overrides.pop(get_db, None)


def _request(peer: str, **headers) -> Request:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": [(key.lower().encode(), value.encode()) for key, value in headers.items()],
        "client": (peer, 1234),
        "server": ("testserver", 80),
        "scheme": "http",
    }
    return Request(scope)


def test_production_rate_limit_ignores_untrusted_forwarded_headers(monkeypatch):
    from app.core import rate_limit

    monkeypatch.setattr(
        rate_limit,
        "settings",
        MagicMock(app_env="production", trusted_proxy_ips=""),
    )
    request = _request("10.0.0.9", **{"X-Forwarded-For": "198.51.100.4"})
    assert rate_limit.get_remote_address_proxy_aware(request) == "10.0.0.9"


def test_production_rate_limit_accepts_forwarded_chain_from_trusted_proxy(monkeypatch):
    from app.core import rate_limit

    monkeypatch.setattr(
        rate_limit,
        "settings",
        MagicMock(app_env="production", trusted_proxy_ips="10.0.0.0/24"),
    )
    request = _request(
        "10.0.0.9",
        **{"X-Forwarded-For": "198.51.100.4, 10.0.0.9"},
    )
    assert rate_limit.get_remote_address_proxy_aware(request) == "198.51.100.4"


def test_malformed_proxy_warning_omits_config_value(monkeypatch, caplog):
    from app.core import rate_limit

    monkeypatch.setattr(rate_limit.settings, "trusted_proxy_ips", "invalid-test-entry,10.0.0.1")
    assert len(rate_limit._trusted_proxy_networks()) == 1
    assert "TRUSTED_PROXY_IPS" in caplog.text
    assert "invalid-test-entry" not in caplog.text
