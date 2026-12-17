"""MinIO adapter: wraps current MinIO behavior without contract changes.

The only module in the application that imports the ``minio`` SDK. Maps
SDK exceptions onto the port's domain-neutral exception types so no
route or job needs MinIO-specific error handling.
"""

from __future__ import annotations

from datetime import timedelta
from typing import BinaryIO

from minio import Minio
from minio.error import S3Error

from app.core.config import get_settings
from app.storage.port import (
    DownloadTarget,
    StorageObjectNotFoundError,
    StorageStat,
    StorageTransientError,
    UploadTarget,
)

_S3_NOT_FOUND_CODES = {"NoSuchKey", "NoSuchObject"}


def _build_minio_client(endpoint: str) -> Minio:
    settings = get_settings()
    return Minio(
        endpoint=endpoint,
        access_key=settings.minio_access_key,
        secret_key=settings.minio_secret_key,
        secure=settings.minio_secure,
        region=settings.minio_region,
    )


class MinioStorageBackend:
    def __init__(self) -> None:
        settings = get_settings()
        self._bucket = settings.minio_bucket
        self._presign_expiry = settings.minio_presign_expiry_seconds
        self._client = _build_minio_client(settings.minio_endpoint)
        public_endpoint = (settings.minio_public_endpoint or "").strip()
        self._presign_client = _build_minio_client(public_endpoint) if public_endpoint else self._client

    # -- internals ---------------------------------------------------------

    def _translate_s3_error(self, exc: S3Error) -> Exception:
        if exc.code in _S3_NOT_FOUND_CODES:
            return StorageObjectNotFoundError(str(exc))
        return StorageTransientError(f"S3Error: {exc}")

    # -- protocol ----------------------------------------------------------

    def ensure_ready(self) -> None:
        if not self._client.bucket_exists(self._bucket):
            self._client.make_bucket(self._bucket)

    def create_upload_target(
        self,
        *,
        object_key: str,
        content_type: str,
        expires_in: int,
    ) -> UploadTarget:
        url = self._presign_client.presigned_put_object(
            self._bucket,
            object_key,
            expires=timedelta(seconds=expires_in or self._presign_expiry),
        )
        return UploadTarget(url=url, method="PUT", expires_in=expires_in or self._presign_expiry)

    def stat(self, object_key: str) -> StorageStat:
        try:
            info = self._client.stat_object(self._bucket, object_key)
        except S3Error as exc:
            raise self._translate_s3_error(exc) from exc
        return StorageStat(
            size=int(info.size),
            etag=getattr(info, "etag", None),
            version_id=getattr(info, "version_id", None),
            last_modified=getattr(info, "last_modified", None),
            content_type=getattr(info, "content_type", None),
        )

    def open_read(self, object_key: str) -> BinaryIO:
        response = None
        try:
            response = self._client.get_object(self._bucket, object_key)
            # The SDK connects lazily; read one byte now so a missing
            # object raises StorageObjectNotFoundError at the call site
            # instead of at the caller's first read.
            first = response.read(1)
        except S3Error as exc:
            if response is not None:
                response.close()
                response.release_conn()
            raise self._translate_s3_error(exc) from exc
        except Exception:
            if response is not None:
                response.close()
                response.release_conn()
            raise
        return _PrefixedStream(response, first)

    def put_stream(
        self,
        object_key: str,
        stream: BinaryIO,
        *,
        content_type: str,
        length: int | None = None,
    ) -> None:
        if length is not None and int(length) < 0:
            raise ValueError("stream length must be non-negative")
        try:
            self._client.put_object(
                self._bucket,
                object_key,
                stream,
                # MinIO supports unknown-length multipart uploads when a
                # valid part size is supplied. Do not buffer an unbounded
                # request body just to discover its length.
                length=int(length) if length is not None else -1,
                content_type=content_type,
                **({"part_size": 10 * 1024 * 1024} if length is None else {}),
            )
        except S3Error as exc:
            raise self._translate_s3_error(exc) from exc

    def put_file(self, object_key: str, path: str, *, content_type: str) -> None:
        self._client.fput_object(self._bucket, object_key, path, content_type=content_type)

    def create_download_target(self, *, object_key: str, expires_in: int) -> DownloadTarget:
        url = self._presign_client.presigned_get_object(
            self._bucket,
            object_key,
            expires=timedelta(seconds=expires_in or self._presign_expiry),
        )
        return DownloadTarget(url=url, expires_in=expires_in or self._presign_expiry)

    def delete(self, object_key: str) -> None:
        try:
            self._client.remove_object(self._bucket, object_key)
        except S3Error as exc:
            if exc.code in _S3_NOT_FOUND_CODES:
                return
            raise self._translate_s3_error(exc) from exc


class _PrefixedStream:
    """Binary stream that replays an already-read byte, then delegates.

    Closing releases the underlying object-store connection (callers use
    context managers); ``read``/``close`` are the used surface.
    """

    def __init__(self, inner: BinaryIO, first: bytes) -> None:
        self._inner = inner
        self._first = first

    def read(self, size: int = -1) -> bytes:
        if self._first:
            if size is None or size < 0:
                remainder = self._inner.read()
                payload = self._first + remainder
                self._first = b""
                return payload
            if size == 0:
                return b""
            take = self._first[:size]
            self._first = self._first[size:]
            if len(take) < size:
                remainder = self._inner.read(size - len(take))
                return take + (remainder or b"")
            return take
        return self._inner.read(size)

    def close(self) -> None:
        try:
            self._inner.close()
        finally:
            self._inner.release_conn()

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        self.close()
        return False
