"""Live-stack tests for the revisioned annotation write path.

These tests require the Docker stack (postgres, redis, minio, api) at
API_URL (default http://localhost:8000), matching the other tests in
tests/api. Run them with the stack up:

    pytest tests/api/test_revision_history.py
"""

import os
import uuid

import requests
import pytest

pytestmark = pytest.mark.live

API_URL = os.getenv("API_URL", "http://localhost:8000")


def api(method: str, path: str, token: str | None = None, payload: dict | None = None, expected: int = 200):
    headers = {"Content-Type": "application/json", "X-Forwarded-For": f"2001:db8::{uuid.uuid4()}"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    response = requests.request(method, f"{API_URL}{path}", json=payload, headers=headers, timeout=30)
    assert response.status_code == expected, f"{method} {path} -> {response.status_code}: {response.text}"
    if response.content and response.headers.get("content-type", "").startswith("application/json"):
        return response.json()
    return response.text


def login(email: str, password: str) -> str:
    return api("POST", "/api/v1/auth/login", payload={"email": email, "password": password})["access_token"]


def make_project(admin: str, prefix: str) -> dict:
    project = api(
        "POST",
        "/api/v1/projects",
        token=admin,
        payload={"name": f"{prefix}-{uuid.uuid4().hex[:8]}", "description": "revision history fixture"},
        expected=201,
    )
    png_b64 = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    )
    import base64

    presigned = api("POST", f"/api/v1/projects/{project['id']}/images/presign-upload", token=admin,
                    payload={"file_name": "pixel.png", "content_type": "image/png"})
    put = requests.put(presigned["upload_url"], data=base64.b64decode(png_b64),
                       headers={"Content-Type": "image/png"}, timeout=30)
    assert put.status_code < 300, f"minio put -> {put.status_code}"
    commit = api("POST", f"/api/v1/projects/{project['id']}/images/commit-upload", token=admin,
                 payload={"object_key": presigned["object_key"], "width": 1, "height": 1}, expected=201)
    return {"project_id": project["id"], "image_id": commit["id"]}


def items(*labels):
    return [
        {"label": label, "geometry": {"type": "bbox", "x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2},
         "source": "manual", "status": "draft", "confidence": None}
        for label in labels
    ]


def test_stale_expected_revision_returns_conflict_and_old_revision_is_retained():
    admin = login("admin@example.com", "admin123")
    ctx = make_project(admin, "rev-conflict")

    submitted = items("car")
    submitted[0]["status"] = "approved"
    first = api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
                payload={"expected_revision": 0, "annotations": submitted})
    assert first["revision"] == 1
    assert [a["label"] for a in first["annotations"]] == ["car"]
    assert first["annotations"][0]["status"] == "draft"

    # A writer using the initial snapshot is stale after the first save.
    api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
        payload={"expected_revision": 0, "annotations": items("car", "truck")}, expected=409)

    # Current-revision queries show only the latest complete set.
    second = api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
                 payload={"expected_revision": 1, "annotations": items("van")})
    assert second["revision"] == 2
    bundle = api("GET", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin)
    assert bundle["revision"] == 2
    assert [a["label"] for a in bundle["annotations"]] == ["van"]

    api("DELETE", f"/api/v1/projects/{ctx['project_id']}", token=admin, expected=204)


def test_review_preserves_untouched_annotations_and_allows_sequential_reviews():
    admin = login("admin@example.com", "admin123")
    ctx = make_project(admin, "rev-review")

    saved = api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
                payload={"expected_revision": 0, "annotations": items("car", "truck")})
    first_id, second_id = (a["id"] for a in saved["annotations"])

    # Reviewing the first annotation creates a complete new snapshot.
    reviewed = api("POST", f"/api/v1/annotations/{first_id}/review", token=admin,
                   payload={"action": "approve", "comment": "ok"})
    assert reviewed["status"] == "approved"

    current = api("GET", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin)
    assert current["revision"] == 2
    current_by_label = {annotation["label"]: annotation for annotation in current["annotations"]}
    assert current_by_label["car"]["status"] == "approved"
    assert current_by_label["truck"]["status"] == "draft"
    current_second_id = next(a["id"] for a in current["annotations"] if a["status"] == "draft")

    # The original second id is outdated, while its copied current row can be reviewed.
    api("POST", f"/api/v1/annotations/{second_id}/review", token=admin,
        payload={"action": "approve"}, expected=409)
    final = api("POST", f"/api/v1/annotations/{current_second_id}/review", token=admin,
                payload={"action": "approve"})
    assert final["status"] == "approved"
    latest = api("GET", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin)
    assert latest["revision"] == 3
    assert all(annotation["status"] == "approved" for annotation in latest["annotations"])

    api("DELETE", f"/api/v1/projects/{ctx['project_id']}", token=admin, expected=204)


def test_bulk_review_rejects_outdated_and_applies_nothing():
    admin = login("admin@example.com", "admin123")
    ctx = make_project(admin, "rev-bulk")

    saved = api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
                payload={"expected_revision": 0, "annotations": items("car", "truck")})
    first, second = saved["annotations"]

    # Advance the revision past the second annotation by reviewing the first.
    api("POST", f"/api/v1/annotations/{first['id']}/review", token=admin,
        payload={"action": "approve"})

    before = api("GET", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin)
    api("POST", "/api/v1/annotations/bulk-review", token=admin, expected=409,
        payload={"items": [
            {"annotation_id": first["id"], "action": "approve"},
            {"annotation_id": second["id"], "action": "approve"},
        ]})
    after = api("GET", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin)
    assert after["revision"] == before["revision"], "outdated bulk review must not advance the revision"

    api("DELETE", f"/api/v1/projects/{ctx['project_id']}", token=admin, expected=204)
