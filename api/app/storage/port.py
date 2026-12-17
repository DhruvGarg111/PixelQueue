"""Storage backend protocol and domain-neutral result types (plan §5.1).

Adapters implement this protocol; routes, jobs, and scripts depend only
on these types, never on a concrete object-store SDK. The MinIO adapter
wraps today's behavior without contract changes; the local filesystem
adapter provides the single-node compact deployment.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import BinaryIO, Protocol, runtime_checkable


class StorageConfigurationError(Exception):
    """The storage backend is configured incorrectly (startup/usage)."""


class StorageObjectNotFoundError(Exception):
    """The requested object does not exist in the backend."""


class StorageTransientError(Exception):
    """A transport/infrastructure failure safe to retry."""


class StorageObjectTooLargeError(Exception):
    """The object exceeded a caller-supplied bounded read limit."""


@dataclass(frozen=True)
class StorageStat:
    size: int
    etag: str | None = None
    version_id: str | None = None
    last_modified: datetime | None = None
    content_type: str | None = None


@dataclass(frozen=True)
class UploadTarget:
    url: str
    method: str = "PUT"
    headers: dict[str, str] | None = None
    expires_in: int = 900


@dataclass(frozen=True)
class DownloadTarget:
    url: str
    method: str = "GET"
    expires_in: int = 900


@runtime_checkable
class StorageBackend(Protocol):
    """Object storage operations used by the application."""

    def ensure_ready(self) -> None:
        """Create/verify the backing bucket or root (idempotent)."""
        ...

    def create_upload_target(
        self,
        *,
        object_key: str,
        content_type: str,
        expires_in: int,
    ) -> UploadTarget:
        """A short-lived URL the browser PUTs the object bytes to."""
        ...

    def stat(self, object_key: str) -> StorageStat:
        """Object identity/size; raises StorageObjectNotFoundError."""
        ...

    def open_read(self, object_key: str) -> BinaryIO:
        """A closeable binary stream over the object bytes."""
        ...

    def put_stream(
        self,
        object_key: str,
        stream: BinaryIO,
        *,
        content_type: str,
        length: int | None = None,
    ) -> None:
        """Store a binary stream without holding it fully in memory.

        The caller retains ownership of ``stream`` and is responsible for closing it.
        """
        ...

    def put_file(self, object_key: str, path: str, *, content_type: str) -> None:
        """Store a local file by streaming it from disk."""
        ...

    def create_download_target(self, *, object_key: str, expires_in: int) -> DownloadTarget:
        """A short-lived URL the browser downloads the object from."""
        ...

    def delete(self, object_key: str) -> None:
        """Remove the object; missing objects are not an error."""
        ...


def read_bytes(
    backend: StorageBackend,
    object_key: str,
    *,
    max_bytes: int | None = None,
) -> bytes:
    """Convenience for small objects (weights, upload validation).

    Large objects (export archives, image batches) must stream through
    ``open_read``/``put_file`` instead.
    """
    if max_bytes is not None and max_bytes < 0:
        raise ValueError("max_bytes must be non-negative")
    stream = backend.open_read(object_key)
    try:
        if max_bytes is None:
            return stream.read()

        chunks: list[bytes] = []
        total = 0
        while True:
            # Ask for one byte beyond the limit so an oversized object is
            # rejected without ever materialising its complete contents.
            chunk = stream.read(min(1024 * 1024, max_bytes - total + 1))
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise StorageObjectTooLargeError(
                    f"object {object_key} exceeds the {max_bytes}-byte read limit"
                )
            chunks.append(chunk)
        return b"".join(chunks)
    finally:
        stream.close()
