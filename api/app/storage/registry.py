"""Resolution of the configured storage backend."""

from __future__ import annotations

from app.core.config import get_settings
from app.storage.port import StorageBackend, StorageConfigurationError

_BACKENDS: dict[str, StorageBackend] = {}


def register_storage_backend(name: str, backend: StorageBackend) -> None:
    """Mostly for tests; production backends are resolved from settings."""
    _BACKENDS[name.strip().lower()] = backend


def restore_registered_backends(backends: dict[str, StorageBackend] | None = None) -> None:
    """Reset the cache (tests restore a previously snapshotted state)."""
    if backends is None:
        _BACKENDS.clear()
    else:
        _BACKENDS.clear()
        _BACKENDS.update(backends)


def get_storage_backend() -> StorageBackend:
    """The configured backend instance (cached; one per process).

    ``STORAGE_BACKEND=minio`` keeps the existing object-store deployment;
    ``STORAGE_BACKEND=local`` enables the single-node compact profile.
    """
    name = (get_settings().storage_backend or "minio").strip().lower()
    if name in _BACKENDS:
        return _BACKENDS[name]

    if name == "minio":
        from app.storage.minio_backend import MinioStorageBackend

        backend = MinioStorageBackend()
    elif name == "local":
        from app.storage.local_backend import LocalStorageBackend

        settings = get_settings()
        backend = LocalStorageBackend(
            root=settings.local_storage_root,
            url_secret=settings.local_storage_url_secret,
            url_prefix=settings.local_storage_url_prefix,
            expires_in=settings.minio_presign_expiry_seconds,
            public_base_url=settings.local_storage_public_base_url,
        )
    else:
        raise StorageConfigurationError(
            f"unknown storage backend {name!r}; expected 'minio' or 'local'"
        )

    _BACKENDS[name] = backend
    return backend
