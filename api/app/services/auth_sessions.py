from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import create_refresh_token, decode_token, hash_token
from app.models import AuthSession, User


class AuthSessionError(Exception):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


def create_auth_session(db: Session, user: User) -> tuple[AuthSession, str]:
    settings = get_settings()
    session = AuthSession(
        user_id=user.id,
        refresh_token_hash="",
        expires_at=_now() + timedelta(minutes=settings.jwt_refresh_token_minutes),
        last_used_at=_now(),
    )
    db.add(session)
    db.flush()

    refresh_token = create_refresh_token(str(user.id), str(session.id))
    session.refresh_token_hash = hash_token(refresh_token)
    return session, refresh_token


def validate_refresh_session(db: Session, refresh_token: str) -> tuple[User, AuthSession]:
    try:
        payload = decode_token(refresh_token, expected_type="refresh")
    except Exception as exc:  # noqa: BLE001
        raise AuthSessionError("invalid refresh token") from exc

    session_id = payload.get("sid")
    user_id = payload.get("sub")
    if not session_id or not user_id:
        raise AuthSessionError("invalid refresh token")

    # Refresh-token rotation must be serialized per session.  Without a row
    # lock, two concurrent requests can both validate the same token before
    # either request revokes it, allowing the token to be replayed twice.
    session = db.get(AuthSession, session_id, with_for_update=True)
    if not session or str(session.user_id) != str(user_id):
        raise AuthSessionError("invalid refresh token")
    if session.revoked_at is not None:
        raise AuthSessionError("refresh session revoked")
    if session.expires_at <= _now():
        raise AuthSessionError("refresh session expired")
    if session.refresh_token_hash != hash_token(refresh_token):
        raise AuthSessionError("invalid refresh token")

    user = db.get(User, user_id)
    if not user:
        raise AuthSessionError("user not found")

    session.last_used_at = _now()
    return user, session


def revoke_auth_session(session: AuthSession) -> None:
    now = _now()
    session.last_used_at = now
    if session.revoked_at is None:
        session.revoked_at = now


def purge_expired_auth_sessions(db: Session, *, retention_days: int = 7) -> int:
    """Purge expired and long-revoked auth session rows."""
    from sqlalchemy import and_, or_

    cutoff = _now()
    revoked_cutoff = cutoff - timedelta(days=retention_days)
    deleted = (
        db.query(AuthSession)
        .filter(
            or_(
                AuthSession.expires_at < cutoff,
                and_(AuthSession.revoked_at.is_not(None), AuthSession.revoked_at < revoked_cutoff),
            )
        )
        .delete(synchronize_session=False)
    )
    db.commit()
    return deleted
