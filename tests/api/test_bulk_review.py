"""Live-stack integration tests for the bounded bulk-review endpoint.

These tests require the Docker stack (postgres, redis, minio, api) at
API_URL (default http://localhost:8000), matching the other tests in
tests/api. Run them with the stack up:

    pytest tests/api/test_bulk_review.py
"""

import os
from uuid import uuid4

import pytest
import requests

pytestmark = pytest.mark.live

API_URL = os.getenv("API_URL", "http://localhost:8000")


def api(method: str, path: str, token: str | None = None, payload: dict | None = None, expected: int = 200):
    headers = {"Content-Type": "application/json", "X-Forwarded-For": f"2001:db8::{uuid4()}"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    response = requests.request(method, f"{API_URL}{path}", json=payload, headers=headers, timeout=30)
    assert response.status_code == expected, f"{method} {path} -> {response.status_code}: {response.text}"
    if response.content and response.headers.get("content-type", "").startswith("application/json"):
        return response.json()
    return response.text


def unique_project_name():
    import uuid

    return f"bulk-review-{uuid.uuid4().hex[:8]}"


@pytest.fixture(scope="module")
def admin():
    token = api("POST", "/api/v1/auth/login", payload={"email": "admin@example.com", "password": "admin123"})["access_token"]
    return token


@pytest.fixture(scope="module")
def reviewer():
    token = api("POST", "/api/v1/auth/login", payload={"email": "reviewer@example.com", "password": "reviewer123"})["access_token"]
    return token


@pytest.fixture(scope="module")
def project_data(admin):
    name = unique_project_name()
    project = api(
        "POST",
        "/api/v1/projects",
        token=admin,
        payload={"name": name, "description": "bulk review fixture"},
        expected=201,
    )
    # Upload a small PNG so there is an image + task to annotate.
    import base64

    png_b64 = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    )
    presigned = api("POST", f"/api/v1/projects/{project['id']}/images/presign-upload", token=admin,
                    payload={"file_name": "pixel.png", "content_type": "image/png"})
    put = requests.put(presigned["upload_url"], data=base64.b64decode(png_b64),
                       headers={"Content-Type": "image/png"}, timeout=30)
    assert put.status_code < 300, f"minio put -> {put.status_code}"
    commit = api("POST", f"/api/v1/projects/{project['id']}/images/commit-upload", token=admin,
                 payload={"object_key": presigned["object_key"], "width": 1, "height": 1}, expected=201)
    bundle = api("GET", f"/api/v1/images/{commit['id']}/annotations", token=admin)
    api(
        "PUT",
        f"/api/v1/images/{commit['id']}/annotations",
        token=admin,
        payload={
            "expected_revision": bundle["revision"],
            "annotations": [
                {
                    "label": "pixel",
                    "geometry": {"type": "bbox", "x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2},
                    "source": "manual",
                    "status": "draft",
                    "confidence": None,
                },
                {
                    "label": "corner",
                    "geometry": {"type": "bbox", "x": 0.5, "y": 0.5, "w": 0.2, "h": 0.2},
                    "source": "manual",
                    "status": "draft",
                    "confidence": None,
                },
            ],
        },
    )
    yield {"project_id": project["id"], "image_id": commit["id"], "token": admin}
    api("DELETE", f"/api/v1/projects/{project['id']}", token=admin, expected=204)


def test_bulk_review_requires_reviewer_role(admin, project_data):
    """Annotators (or unaffiliated users) must not bulk-review."""
    bundle = api("GET", f"/api/v1/images/{project_data['image_id']}/annotations", token=admin)
    assert bundle["annotations"], "fixture should have created at least one annotation via auto-label or manual save"

    items = [{"annotation_id": a["id"], "action": "approve"} for a in bundle["annotations"][:1]]
    # admin is a global admin -> allowed; a fresh registered annotator is denied.
    email = "annotator-denied@example.com"
    try:
        api("POST", "/api/v1/auth/register", payload={"full_name": "Denied", "email": email, "password": "Annotator123"})
    except AssertionError:
        pass  # already registered from a previous run
    denied_token = api("POST", "/api/v1/auth/login", payload={"email": email, "password": "Annotator123"})["access_token"]
    api("POST", "/api/v1/annotations/bulk-review", token=denied_token, payload={"items": items}, expected=403)


def test_bulk_review_approves_and_advances_revision(admin, project_data):
    bundle = api("GET", f"/api/v1/images/{project_data['image_id']}/annotations", token=admin)
    assert len(bundle["annotations"]) == 2

    revision_before = bundle["revision"]
    items = [{"annotation_id": a["id"], "action": "approve", "comment": "bulk ok"} for a in bundle["annotations"]]
    reviewed = api("POST", "/api/v1/annotations/bulk-review", token=admin, payload={"items": items})
    assert len(reviewed) == len(items)
    assert all(a["status"] == "approved" for a in reviewed)

    fresh = api("GET", f"/api/v1/images/{project_data['image_id']}/annotations", token=admin)
    assert fresh["revision"] == revision_before + 1


def test_bulk_review_rejects_missing_annotation(admin, project_data):
    import uuid

    items = [{"annotation_id": str(uuid.uuid4()), "action": "reject"}]
    api("POST", "/api/v1/annotations/bulk-review", token=admin, payload={"items": items}, expected=404)
