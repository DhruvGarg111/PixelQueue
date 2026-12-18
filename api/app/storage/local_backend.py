"""Local filesystem storage backend (plan §5.1 local-safety rules).

Objects live under a configured root; every key resolves beneath that
root or is rejected. Writes land in a temporary sibling and atomically
replace the target only after success. Reads stream from disk. Upload
and download targets are signed same-origin application URLs (see
``tokens.py``); the routes that redeem them live in ``routes_local.py``.

Rejected in multi-host deployments: the local backend is only valid
while one process family owns the volume.
"""

from __future__ import annotations

import os
import json
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO

from app.storage.port import (
    DownloadTarget,
    StorageConfigurationError,
    StorageObjectNotFoundError,
    StorageStat,
    UploadTarget,
)
from app.storage.tokens import StorageTokenPayload, sign_storage_token

# Keys are forward-slash paths of [A-Za-z0-9._-] segments (plus the
# uuid forms the API generates). Anything else - absolute paths, "..",
# backslashes, percent-encoded traversal - is rejected before it ever
# touches the filesystem.
_KEY_PATTERN = re.compile(r"^[A-Za-z0-9._\-]+(?:/[A-Za-z0-9._\-]+)*$")

_FORBIDDEN_KEY_PATTERNS = (
    re.compile(r"(^|/)\.\.(/|$)"),
    re.compile(r"(^|/)\.(/|$)"),
)


def validate_object_key(object_key: str) -> str:
    """Return the normalized key or raise StorageConfigurationError.

    Validation is purely lexical: no path joining happens before the
    key passes, so traversal cannot survive as a filesystem path.
    """
    if not object_key or not isinstance(object_key, str):
        raise StorageConfigurationError("object key must be a non-empty string")
    if "\\" in object_key or object_key.startswith("/") or "\x00" in object_key:
        raise StorageConfigurationError("object key contains invalid characters")
    for pattern in _FORBIDDEN_KEY_PATTERNS:
        if pattern.search(object_key):
            raise StorageConfigurationError("object key contains a forbidden path segment")
    if not _KEY_PATTERN.match(object_key):
        raise StorageConfigurationError("object key contains invalid characters")
    return object_key


def resolve_key_under_root(root: Path, object_key: str) -> Path:
    """Lexically-validated key -> absolute path under ``root``.

    Belt and braces: the validated key is resolved and re-checked
    against the resolved root, so a symlinked root still confines
    writes.
    """
    validate_object_key(object_key)
    resolved_root = root.resolve()
    candidate = Path(root, *object_key.split("/")).resolve()
    try:
        candidate.relative_to(resolved_root)
    except ValueError as exc:
        raise StorageConfigurationError("object key escapes the storage root") from exc
    return candidate


class LocalStorageBackend:
    """Filesystem-backed StorageBackend for single-node deployments."""

    def __init__(
        self,
        *,
        root: str | Path,
        url_secret: str,
        url_prefix: str = "/api/v1/storage",
        expires_in: int = 900,
        public_base_url: str = "",
    ) -> None:
        self._root = Path(root)
        self._url_secret = url_secret
        self._url_prefix = url_prefix.rstrip("/")
        self._default_expiry = int(expires_in)
        self._public_base_url = public_base_url.rstrip("/")
        if not self._url_secret or not self._url_secret.strip():
            raise StorageConfigurationError("LOCAL_STORAGE_URL_SECRET must be set for the local backend")

    # -- internals ---------------------------------------------------------

    def _path(self, object_key: str) -> Path:
        return resolve_key_under_root(self._root, object_key)

    def _url(self, path: str, token: str) -> str:
        return f"{self._public_base_url}{self._url_prefix}{path}?token={token}"

    # -- protocol ----------------------------------------------------------

    def ensure_ready(self) -> None:
        self._root.mkdir(parents=True, exist_ok=True)
        if not os.access(self._root, os.W_OK):  # pragma: no cover - platform-dependent
            raise StorageConfigurationError(f"storage root {self._root} is not writable")

    def create_upload_target(
        self,
        *,
        object_key: str,
        content_type: str,
        expires_in: int,
    ) -> UploadTarget:
        key = validate_object_key(object_key)
        expiry = int(expires_in or self._default_expiry)
        token = sign_storage_token(
            StorageTokenPayload(object_key=key, method="PUT", expires_at=int(_now_ts()) + expiry, content_type=content_type),
            self._url_secret,
        )
        return UploadTarget(
            url=self._url(f"/upload/{key}", token),
            method="PUT",
            headers={"Content-Type": content_type},
            expires_in=expiry,
        )

    def stat(self, object_key: str) -> StorageStat:
        path = self._path(object_key)
        if not path.is_file():
            raise StorageObjectNotFoundError(f"object {object_key} not found")
        content_type = None
        metadata_path = self._metadata_path(path)
        try:
            content_type = json.loads(metadata_path.read_text(encoding="utf-8")).get("content_type")
        except (FileNotFoundError, OSError, ValueError, AttributeError):
            # Metadata is advisory; legacy objects remain downloadable.
            pass
        return StorageStat(
            size=path.stat().st_size,
            etag=None,
            version_id=None,
            last_modified=datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc),
            content_type=content_type,
        )

    def open_read(self, object_key: str) -> BinaryIO:
        path = self._path(object_key)
        if not path.is_file():
            raise StorageObjectNotFoundError(f"object {object_key} not found")
        return path.open("rb")

    def put_stream(
        self,
        object_key: str,
        stream: BinaryIO,
        *,
        content_type: str,
        length: int | None = None,
    ) -> None:
        if length is not None and int(length) < 0:
            raise StorageConfigurationError("stream length must be non-negative")
        path = self._path(object_key)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Temporary sibling + atomic replace: readers never observe a
        # partially written object.
        descriptor, temp_path = tempfile.mkstemp(prefix=".pq-upload-", dir=str(path.parent))
        try:
            with os.fdopen(descriptor, "wb") as fh:
                if length is not None:
                    remaining = int(length)
                    while remaining > 0:
                        chunk = stream.read(min(1024 * 1024, remaining))
                        if not chunk:
                            raise StorageConfigurationError(
                                f"stream ended before declared length ({length} bytes)"
                            )
                        if len(chunk) > remaining:
                            raise StorageConfigurationError(
                                f"stream is longer than declared length ({length} bytes)"
                            )
                        fh.write(chunk)
                        remaining -= len(chunk)

                    # PQ-18: Reject streams that are longer than declared.
                    extra = stream.read(1)
                    if extra:
                        raise StorageConfigurationError(
                            f"stream is longer than declared length ({length} bytes)"
                        )
                else:
                    while True:
                        chunk = stream.read(1024 * 1024)
                        if not chunk:
                            break
                        fh.write(chunk)
            os.replace(temp_path, path)
            self._write_metadata(path, content_type)
        finally:
            if os.path.exists(temp_path):
                os.unlink(temp_path)

    def put_file(self, object_key: str, file_path: str, *, content_type: str) -> None:
        size = os.path.getsize(file_path)
        with open(file_path, "rb") as fh:
            self.put_stream(object_key, fh, content_type=content_type, length=size)

    def create_download_target(self, *, object_key: str, expires_in: int) -> DownloadTarget:
        key = validate_object_key(object_key)
        expiry = int(expires_in or self._default_expiry)
        token = sign_storage_token(
            StorageTokenPayload(object_key=key, method="GET", expires_at=int(_now_ts()) + expiry),
            self._url_secret,
        )
        return DownloadTarget(
            url=self._url(f"/download/{key}", token),
            expires_in=expiry,
        )

    def delete(self, object_key: str) -> None:
        path = self._path(object_key)
        try:
            path.unlink()
        except FileNotFoundError:
            return
        self._metadata_path(path).unlink(missing_ok=True)
        # Prune empty parent directories up to the root.
        resolved_root = self._root.resolve()
        parent = path.parent
        while parent != resolved_root and parent.is_dir():
            try:
                parent.rmdir()
            except OSError:
                break
            parent = parent.parent

    @staticmethod
    def _metadata_path(path: Path) -> Path:
        return path.with_name(f"{path.name}.meta")

    def _write_metadata(self, path: Path, content_type: str) -> None:
        metadata_path = self._metadata_path(path)
        descriptor, temp_path = tempfile.mkstemp(prefix=".pq-meta-", dir=str(path.parent))
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as fh:
                json.dump({"content_type": content_type}, fh, separators=(",", ":"))
            os.replace(temp_path, metadata_path)
        finally:
            if os.path.exists(temp_path):
                os.unlink(temp_path)


def _now_ts() -> float:
    return datetime.now(timezone.utc).timestamp()
