from __future__ import annotations

import io
from pathlib import Path

import pytest

from app.storage.local_backend import LocalStorageBackend, resolve_key_under_root, validate_object_key
from app.storage.port import (
    StorageConfigurationError,
    StorageObjectNotFoundError,
    StorageObjectTooLargeError,
    read_bytes,
)
from app.storage.tokens import StorageTokenError, StorageTokenPayload, sign_storage_token, verify_storage_token


def test_local_backend_roundtrip_is_streamed_and_atomic(tmp_path: Path):
    backend = LocalStorageBackend(root=tmp_path / "objects", url_secret="test-secret")
    backend.ensure_ready()
    key = "projects/1/images/abc"
    payload = b"pixelqueue" * 4096

    backend.put_stream(key, io.BytesIO(payload), content_type="image/png", length=len(payload))

    assert read_bytes(backend, key) == payload
    stat = backend.stat(key)
    assert stat.size == len(payload)
    assert stat.content_type == "image/png"
    assert not list((tmp_path / "objects" / "projects/1/images").glob(".pq-upload-*"))


def test_local_backend_targets_are_signed_and_method_bound(tmp_path: Path):
    backend = LocalStorageBackend(root=tmp_path, url_secret="test-secret")
    upload = backend.create_upload_target(object_key="images/x", content_type="image/png", expires_in=30)
    download = backend.create_download_target(object_key="images/x", expires_in=30)

    assert upload.method == "PUT"
    assert "token=" in upload.url
    assert download.method == "GET"
    assert "token=" in download.url

    token = upload.url.rsplit("token=", 1)[1]
    with pytest.raises(StorageTokenError):
        verify_storage_token(token, "test-secret", method="GET")


def test_local_backend_rejects_traversal_and_absolute_keys(tmp_path: Path):
    for key in ("../escape", "images/../../escape", "/absolute", "images\\escape", ""):
        with pytest.raises(StorageConfigurationError):
            validate_object_key(key)
    with pytest.raises(StorageConfigurationError):
        resolve_key_under_root(tmp_path, "../escape")


def test_local_backend_declared_length_cannot_truncate_or_overrun(tmp_path: Path):
    backend = LocalStorageBackend(root=tmp_path, url_secret="test-secret")
    with pytest.raises(StorageConfigurationError):
        backend.put_stream("images/short", io.BytesIO(b"abc"), content_type="image/png", length=4)
    class OverrunStream:
        def read(self, size=-1):
            return b"x" * (size + 1)

    with pytest.raises(StorageConfigurationError):
        backend.put_stream("images/long", OverrunStream(), content_type="image/png", length=3)
    with pytest.raises(StorageObjectNotFoundError):
        backend.stat("images/short")
    with pytest.raises(StorageObjectNotFoundError):
        backend.stat("images/long")


def test_read_bytes_limit_rejects_oversized_objects(tmp_path: Path):
    backend = LocalStorageBackend(root=tmp_path, url_secret="test-secret")
    backend.put_stream("images/large", io.BytesIO(b"abcdef"), content_type="image/png")

    with pytest.raises(StorageObjectTooLargeError):
        read_bytes(backend, "images/large", max_bytes=5)


def test_local_backend_delete_stops_at_relative_root(tmp_path: Path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    backend = LocalStorageBackend(root="objects", url_secret="test-secret")
    backend.put_stream("nested/images/x", io.BytesIO(b"x"), content_type="image/png")

    backend.delete("nested/images/x")

    assert Path("objects").is_dir()
    assert tmp_path.is_dir()


def test_storage_tokens_reject_expired_and_tampered_payloads():
    token = sign_storage_token(
        StorageTokenPayload(object_key="images/x", method="GET", expires_at=100), "secret"
    )
    with pytest.raises(StorageTokenError, match="expired"):
        verify_storage_token(token, "secret", method="GET", now=100)
    body, signature = token.split(".", 1)
    with pytest.raises(StorageTokenError, match="signature"):
        verify_storage_token(f"{body}.tampered", "secret", method="GET", now=1)
