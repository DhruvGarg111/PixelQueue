"""Live-stack tests for the revisioned annotation write path.

These tests require the Docker stack (postgres, redis, minio, api) at
API_URL (default http://localhost:8000), matching the other tests in
tests/api. Run them with the stack up:

    pytest tests/api/test_revision_history.py
"""

import os
import uuid

import requests

API_URL = os.getenv("API_URL", "http://localhost:8000")


def api(method: str, path: str, token: str | None = None, payload: dict | None = None, expected: int = 200):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    response = requests.request(method, f"{API_URL}{path}", json=payload, headers=headers, timeout=30)
    assert response.status_code == expected, f"{method} {path} -> {response.status_code}: {response.text}"
    if response.headers.get("content-type", "").startswith("application/json"):
        return response.json()
    return response.text


def login(email: str, password: str) -> str:
    return api("POST", "/api/v1/auth/login", payload={"email": email, "password": password})["access_token"]


def make_project(admin: str, prefix: str) -> dict:
    project = api("POST", "/api/v1/projects", token=admin, payload={
        "name": f"{prefix}-{uuid.uuid4().hex[:8]}", "description": "revision history fixture",
    })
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
                 payload={"object_key": presigned["object_key"], "width": 1, "height": 1})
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

    first = api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
                payload={"expected_revision": 0, "annotations": items("car")})
    assert first["revision"] == 1
    assert [a["label"] for a in first["annotations"]] == ["car"]

    # A concurrent writer moved the revision; stale writes get 409.
    api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
        payload={"expected_revision": 1, "annotations": items("car", "truck")}, expected=409)

    # Current-revision queries show only the latest complete set.
    second = api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
                 payload={"expected_revision": 1, "annotations": items("van")})
    assert second["revision"] == 2
    bundle = api("GET", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin)
    assert bundle["revision"] == 2
    assert [a["label"] for a in bundle["annotations"]] == ["van"]

    api("DELETE", f"/api/v1/projects/{ctx['project_id']}", token=admin, expected=204)


def test_review_rejects_outdated_annotation():
    admin = login("admin@example.com", "admin123")
    ctx = make_project(admin, "rev-review")

    saved = api("PUT", f"/api/v1/images/{ctx['image_id']}/annotations", token=admin,
                payload={"expected_revision": 0, "annotations": items("car", "truck")})
    first_id, second_id = (a["id"] for a in saved["annotations"])

    # Reviewing the first annotation advances the image revision.
    reviewed = api("POST", f"/api/v1/annotations/{first_id}/review", token=admin,
                   payload={"action": "approve", "comment": "ok"})
    assert reviewed["status"] == "approved"

    # The second annotation is now part of an outdated revision -> 409.
    api("POST", f"/api/v1/annotations/{second_id}/review", token=admin,
        payload={"action": "approve"}, expected=409)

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
