"""HMAC-signed, short-lived URLs for the local filesystem backend.

Local storage has no presign service, so the application itself issues
bounded, key-bound, method-bound URLs (plan §5.2): the token encodes
object key, method, content type, and expiry, signed with the storage
URL secret. The storage routes verify the signature before any bytes
are read or written, so the endpoints authenticate by possession of an
unexpired, untampered token exactly like an S3 presigned URL.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass


class StorageTokenError(Exception):
    """The token is malformed, tampered, expired, or bound to another use."""


@dataclass(frozen=True)
class StorageTokenPayload:
    object_key: str
    method: str
    expires_at: int
    content_type: str | None = None

    def to_dict(self) -> dict:
        payload = {"k": self.object_key, "m": self.method, "exp": self.expires_at}
        if self.content_type is not None:
            payload["ct"] = self.content_type
        return payload


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def sign_storage_token(payload: StorageTokenPayload, secret: str) -> str:
    body = _b64encode(
        json.dumps(payload.to_dict(), separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signature = _b64encode(hmac.new(secret.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest())
    return f"{body}.{signature}"


def verify_storage_token(token: str, secret: str, *, method: str, now: float | None = None) -> StorageTokenPayload:
    """Validate signature, expiry, and method binding; raise on any mismatch."""
    if not token or token.count(".") != 1:
        raise StorageTokenError("malformed token")
    body, signature = token.split(".", 1)

    expected = _b64encode(hmac.new(secret.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(signature, expected):
        raise StorageTokenError("token signature mismatch")

    try:
        decoded = json.loads(_b64decode(body))
        object_key = decoded["k"]
        token_method = decoded["m"]
        expires_at = int(decoded["exp"])
        content_type = decoded.get("ct")
    except (ValueError, KeyError, TypeError) as exc:
        raise StorageTokenError("malformed token payload") from exc

    if token_method != method:
        raise StorageTokenError(f"token is not valid for method {method}")
    if (now if now is not None else time.time()) >= expires_at:
        raise StorageTokenError("token expired")

    return StorageTokenPayload(
        object_key=object_key,
        method=token_method,
        expires_at=expires_at,
        content_type=content_type,
    )


def storage_token_error_response(exc: StorageTokenError) -> tuple[int, str]:
    """HTTP mapping shared by the upload and download routes."""
    if str(exc) == "token expired":
        return 410, "storage URL has expired"
    return 403, "invalid storage URL"
