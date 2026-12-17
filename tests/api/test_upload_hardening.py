"""Live-stack tests for hardened uploads (server-verified content).

These tests require the Docker stack (postgres, redis, minio, api) at
API_URL (default http://localhost:8000), matching the other tests in
tests/api. Run them with the stack up:

    pytest tests/api/test_upload_hardening.py
"""

import base64
import io
import os
import struct
import uuid
import zlib

import requests
import pytest

pytestmark = pytest.mark.live

API_URL = os.getenv("API_URL", "http://localhost:8000")

MINIMAL_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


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


def new_project(admin: str) -> str:
    project = api(
        "POST",
        "/api/v1/projects",
        token=admin,
        payload={"name": f"upload-harden-{uuid.uuid4().hex[:8]}", "description": "upload hardening fixture"},
        expected=201,
    )
    return project["id"]


def upload_bytes(project_id: str, token: str, name: str, content_type: str, payload: bytes):
    presigned = api("POST", f"/api/v1/projects/{project_id}/images/presign-upload", token=token,
                    payload={"file_name": name, "content_type": content_type})
    put = requests.put(presigned["upload_url"], data=payload, headers={"Content-Type": content_type}, timeout=30)
    assert put.status_code < 300, f"minio put -> {put.status_code}"
    return presigned["object_key"]


def png_with_declared_dimensions(width: int, height: int) -> bytes:
    """Valid PNG whose (zero-filled) pixel data inflates to huge size.

    The deflate stream is real: it decompresses to `height` scanlines of
    `1 + width * 3` zero bytes, so the file opens cleanly while declaring
    far more pixels than the server allows.
    """
    row = width * 3 + 1
    compressor = zlib.compressobj(level=6)
    stream = io.BytesIO()
    remaining = height * row
    block = 512 * 1024
    while remaining > 0:
        take = min(block, remaining)
        stream.write(compressor.compress(b"\x00" * take))
        remaining -= take
    stream.write(compressor.flush())

    def chunk(ctype: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", stream.getvalue()) + chunk(b"IEND", b"")


def test_disguised_non_image_is_rejected():
    admin = login("admin@example.com", "admin123")
    project_id = new_project(admin)

    object_key = upload_bytes(project_id, admin, "evil.png", "image/png", b"#!/bin/sh\necho pwned\n")
    api("POST", f"/api/v1/projects/{project_id}/images/commit-upload", token=admin,
        payload={"object_key": object_key, "original_filename": "evil.png"}, expected=422)

    api("DELETE", f"/api/v1/projects/{project_id}", token=admin, expected=204)


def test_oversized_declared_dimensions_are_rejected():
    admin = login("admin@example.com", "admin123")
    project_id = new_project(admin)

    bomb = png_with_declared_dimensions(8000, 6000)  # 48M pixels > 40M limit
    object_key = upload_bytes(project_id, admin, "bomb.png", "image/png", bomb)
    api("POST", f"/api/v1/projects/{project_id}/images/commit-upload", token=admin,
        payload={"object_key": object_key}, expected=422)

    api("DELETE", f"/api/v1/projects/{project_id}", token=admin, expected=204)


def test_object_keys_are_server_uuid_and_filename_is_metadata_only():
    admin = login("admin@example.com", "admin123")
    project_id = new_project(admin)

    object_key = upload_bytes(project_id, admin, "photo.png", "image/png", MINIMAL_PNG)
    key_suffix = object_key.rsplit("/", 1)[1]
    uuid.UUID(key_suffix)  # the last path segment must be a server UUID
    assert "photo" not in object_key

    image = api("POST", f"/api/v1/projects/{project_id}/images/commit-upload", token=admin,
                payload={"object_key": object_key, "original_filename": "photo.png"}, expected=201)
    assert image["original_filename"] == "photo.png"
    # Width/height come from the decoded bytes, not the client.
    assert image["width"] == 1 and image["height"] == 1
    assert image["checksum"]

    api("DELETE", f"/api/v1/projects/{project_id}", token=admin, expected=204)


def test_committing_same_object_twice_yields_one_image():
    admin = login("admin@example.com", "admin123")
    project_id = new_project(admin)

    object_key = upload_bytes(project_id, admin, "once.png", "image/png", MINIMAL_PNG)
    first = api("POST", f"/api/v1/projects/{project_id}/images/commit-upload", token=admin,
                payload={"object_key": object_key}, expected=201)
    second = api("POST", f"/api/v1/projects/{project_id}/images/commit-upload", token=admin,
                 payload={"object_key": object_key}, expected=201)

    assert first["id"] == second["id"]

    queue = api("GET", f"/api/v1/projects/{project_id}/tasks?status=open&include_images=1", token=admin)
    assert len(queue) == 1, "duplicate commit must not create a second task"
    assert queue[0]["image"]["id"] == first["id"]
    assert queue[0]["image"]["download_url"]

    api("DELETE", f"/api/v1/projects/{project_id}", token=admin, expected=204)
