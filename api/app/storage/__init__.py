"""Storage port: the only storage interface routes and jobs may use.

The protocol and its domain-neutral result types live in ``port.py``;
the enabled backend is resolved by ``registry.get_storage_backend()``
from ``STORAGE_BACKEND`` (``minio`` for the standard deployment or ``local``
for the compact single-node profile). Adapters wrap concrete SDKs and are the
only modules allowed to import them.
"""

from app.storage.port import (
    DownloadTarget,
    StorageBackend,
    StorageConfigurationError,
    StorageObjectNotFoundError,
    StorageObjectTooLargeError,
    StorageStat,
    StorageTransientError,
    UploadTarget,
)
from app.storage.registry import get_storage_backend, register_storage_backend, restore_registered_backends
from app.storage.local_backend import LocalStorageBackend

__all__ = [
    "DownloadTarget",
    "StorageBackend",
    "StorageConfigurationError",
    "StorageObjectNotFoundError",
    "StorageObjectTooLargeError",
    "StorageStat",
    "StorageTransientError",
    "UploadTarget",
    "LocalStorageBackend",
    "get_storage_backend",
    "register_storage_backend",
    "restore_registered_backends",
]
