"""Compatibility facade over the storage port.

New code must import from ``app.storage``; these module-level functions
keep every existing call site working unchanged during the migration
(WP3). Removal point is recorded in the plan's WP13. The facade binds
the enabled backend lazily so importing this module never constructs
SDK clients (worker and API share the import graph).
"""

from __future__ import annotations

from typing import BinaryIO

from app.storage.port import StorageStat, read_bytes
from app.storage.registry import get_storage_backend


def ensure_bucket() -> None:
    get_storage_backend().ensure_ready()


def presign_put(object_key: str, content_type: str) -> str:
    settings_expiry = _presign_expiry()
    return get_storage_backend().create_upload_target(
        object_key=object_key,
        content_type=content_type,
        expires_in=settings_expiry,
    ).url


def presign_get(object_key: str) -> str:
    return get_storage_backend().create_download_target(
        object_key=object_key,
        expires_in=_presign_expiry(),
    ).url


def stat_object(object_key: str) -> StorageStat:
    return get_storage_backend().stat(object_key)


def get_object_bytes(object_key: str) -> bytes:
    return read_bytes(get_storage_backend(), object_key)


def download_to_file(object_key: str, file_path: str) -> None:
    """Stream an object to a local file without holding it in memory."""
    backend = get_storage_backend()
    stream = backend.open_read(object_key)
    try:
        with open(file_path, "wb") as fh:
            while True:
                chunk = stream.read(32 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
    finally:
        stream.close()


def put_bytes(object_key: str, payload: bytes, content_type: str = "application/octet-stream") -> None:
    import io

    backend = get_storage_backend()
    backend.put_stream(object_key, io.BytesIO(payload), content_type=content_type, length=len(payload))


def put_file(object_key: str, file_path: str, content_type: str = "application/octet-stream") -> None:
    get_storage_backend().put_file(object_key, file_path, content_type=content_type)


def open_read(object_key: str) -> BinaryIO:
    return get_storage_backend().open_read(object_key)


def put_stream(object_key: str, stream: BinaryIO, *, content_type: str, length: int | None = None) -> None:
    get_storage_backend().put_stream(object_key, stream, content_type=content_type, length=length)


def _presign_expiry() -> int:
    from app.core.config import get_settings

    return get_settings().minio_presign_expiry_seconds
