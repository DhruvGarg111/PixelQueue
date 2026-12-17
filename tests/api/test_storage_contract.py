"""Storage adapter contract tests (plan WP3).

One behavioral suite every backend must pass. Currently exercised
against the MinIO adapter on the live stack (localhost:9000 as mapped by
Compose); the local filesystem backend (WP4) will run the same suite.

Skipped (not failed) when the object store is not reachable so unit-only
environments stay green.
"""

from __future__ import annotations

import io
from uuid import uuid4

import pytest

from app.storage.minio_backend import MinioStorageBackend
from app.storage.port import (
    StorageObjectNotFoundError,
    read_bytes,
)

pytestmark = pytest.mark.live


def _live_backend() -> MinioStorageBackend | None:
    try:
        backend = MinioStorageBackend()
        backend.ensure_ready()
        return backend
    except Exception:  # noqa: BLE001 - object store not reachable
        return None


@pytest.fixture(scope="module")
def backend() -> MinioStorageBackend:
    live = _live_backend()
    if live is None:
        pytest.skip("object store not reachable; live contract tests need the Compose stack")
    return live


def test_roundtrip_stream_and_read(backend):
    key = f"contract/{uuid4()}/payload.bin"
    payload = b"pixelqueue-storage-contract" * 128
    backend.put_stream(key, io.BytesIO(payload), content_type="application/octet-stream", length=len(payload))

    assert read_bytes(backend, key) == payload
    backend.delete(key)


def test_stat_reports_size(backend):
    key = f"contract/{uuid4()}/stat.bin"
    payload = b"x" * 1024
    backend.put_stream(key, io.BytesIO(payload), content_type="application/octet-stream", length=len(payload))

    stat = backend.stat(key)
    assert stat.size == 1024
    backend.delete(key)


def test_stat_missing_raises_not_found(backend):
    with pytest.raises(StorageObjectNotFoundError):
        backend.stat(f"contract/{uuid4()}/missing.bin")


def test_open_read_missing_raises_not_found(backend):
    with pytest.raises(StorageObjectNotFoundError):
        backend.open_read(f"contract/{uuid4()}/missing.bin").close()


def test_put_file_streams_from_disk(backend, tmp_path):
    key = f"contract/{uuid4()}/file.bin"
    local = tmp_path / "upload.bin"
    payload = bytes(range(256)) * 4096  # 1 MiB
    local.write_bytes(payload)

    backend.put_file(key, str(local), content_type="application/octet-stream")
    assert read_bytes(backend, key) == payload
    backend.delete(key)


def test_upload_and_download_targets_resolve(backend):
    key = f"contract/{uuid4()}/target.bin"
    backend.put_stream(key, io.BytesIO(b"target"), content_type="application/octet-stream", length=6)

    upload = backend.create_upload_target(object_key=key, content_type="application/octet-stream", expires_in=300)
    download = backend.create_download_target(object_key=key, expires_in=300)

    assert upload.url.startswith("http")
    assert upload.method == "PUT"
    assert upload.expires_in == 300
    assert download.url.startswith("http")
    assert download.expires_in == 300
    backend.delete(key)


def test_delete_is_idempotent(backend):
    key = f"contract/{uuid4()}/todelete.bin"
    backend.put_stream(key, io.BytesIO(b"bye"), content_type="application/octet-stream", length=3)
    backend.delete(key)
    backend.delete(key)  # second delete must not raise
    with pytest.raises(StorageObjectNotFoundError):
        backend.stat(key)
