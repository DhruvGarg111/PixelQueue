"""Signed application URLs for the local filesystem storage backend."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path
from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from starlette.concurrency import iterate_in_threadpool, run_in_threadpool

from app.core.config import get_settings
from app.storage import StorageObjectNotFoundError, get_storage_backend
from app.storage.local_backend import LocalStorageBackend
from app.storage.tokens import StorageTokenError, storage_token_error_response, verify_storage_token


router = APIRouter(prefix="/api/v1/storage", tags=["storage"])
settings = get_settings()


def _local_backend() -> LocalStorageBackend:
    backend = get_storage_backend()
    if not isinstance(backend, LocalStorageBackend):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="local storage is disabled")
    return backend


def _verify(token: str, *, method: str, object_key: str):
    try:
        payload = verify_storage_token(token, settings.local_storage_url_secret, method=method)
    except StorageTokenError as exc:
        code, detail = storage_token_error_response(exc)
        raise HTTPException(status_code=code, detail=detail) from exc
    if payload.object_key != object_key:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="invalid storage URL")
    return payload


async def _request_to_file(request: Request, destination: Path) -> int:
    """Stream an async request body to disk and return the byte count."""
    total = 0
    with destination.open("wb") as handle:
        async for chunk in request.stream():
            if not chunk:
                continue
            total += len(chunk)
            if total > settings.max_image_bytes:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="upload exceeds maximum size",
                )
            await run_in_threadpool(handle.write, chunk)
    return total


@router.put("/upload/{object_key:path}", status_code=status.HTTP_204_NO_CONTENT)
async def upload_local_object(object_key: str, request: Request, token: str):
    backend = _local_backend()
    payload = _verify(token, method="PUT", object_key=object_key)
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    expected_type = (payload.content_type or "").strip().lower()
    if expected_type and content_type != expected_type:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="content type does not match upload target")

    content_length_header = request.headers.get("content-length")
    if content_length_header is not None:
        try:
            content_length = int(content_length_header)
            if content_length > settings.max_image_bytes:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="upload exceeds maximum size",
                )
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid content-length header")

    path = backend._path(object_key)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(prefix=".pq-upload-", dir=str(path.parent), delete=False) as temporary:
        temporary_path = Path(temporary.name)
    try:
        await _request_to_file(request, temporary_path)
        def _commit():
            os.replace(str(temporary_path), str(path))
            backend._write_metadata(path, content_type or expected_type)
        await run_in_threadpool(_commit)
    finally:
        if temporary_path.exists():
            temporary_path.unlink(missing_ok=True)
    return None


@router.get("/download/{object_key:path}")
async def download_local_object(object_key: str, token: str):
    backend = _local_backend()
    _verify(token, method="GET", object_key=object_key)
    try:
        stat = backend.stat(object_key)
        stream = backend.open_read(object_key)
    except StorageObjectNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="object not found") from exc

    def file_chunks():
        try:
            while True:
                chunk = stream.read(1024 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            stream.close()

    headers = {"Content-Length": str(stat.size), "Cache-Control": "private, max-age=60"}
    if stat.content_type:
        headers["Content-Type"] = stat.content_type
    return StreamingResponse(
        iterate_in_threadpool(file_chunks()),
        headers=headers,
        media_type=stat.content_type or "application/octet-stream",
    )
