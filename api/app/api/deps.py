from uuid import UUID
from typing import Callable

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWTError
from sqlalchemy.orm import Session

from app.access import (
    AuthorizationError,
    ProjectMembershipRequiredError,
    resolve_project_role,
)
from app.core.config import get_settings
from app.core.security import decode_token
from app.db.session import get_db
from app.models import ProjectMembership, ProjectRole, User


bearer_scheme = HTTPBearer(auto_error=False)


def _auth_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="invalid authentication credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_access_token(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> str:
    if credentials and credentials.scheme.lower() == "bearer" and credentials.credentials:
        return credentials.credentials

    cookie_name = get_settings().access_token_cookie_name
    cookie_token = request.cookies.get(cookie_name)
    if cookie_token:
        return cookie_token

    raise _auth_error()


def get_current_user(
    token: str = Depends(get_access_token),
    db: Session = Depends(get_db),
) -> User:
    try:
        payload = decode_token(token, expected_type="access")
        subject = payload.get("sub")
    except PyJWTError as exc:
        raise _auth_error() from exc
    if not subject:
        raise _auth_error()

    user = db.get(User, subject)
    if not user:
        raise _auth_error()
    return user


def require_project_role(
    db: Session,
    current_user: User,
    project_id: UUID,
    min_role: ProjectRole = ProjectRole.annotator,
) -> ProjectMembership | None:
    """HTTP wrapper over the domain authorization context."""
    try:
        return resolve_project_role(db, current_user, project_id, min_role)
    except ProjectMembershipRequiredError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="project membership required") from exc
    except AuthorizationError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="insufficient project role") from exc


def authorization_context(db: Session, actor: User) -> Callable[..., ProjectMembership | None]:
    """Policy callable handed to domain services (plan §4.4).

    Services call ``authorize(project_id, min_role=...)``. The wrapper
    keeps HTTP status mapping out of the domain: authorization failures
    surface as HTTP 403 exactly as ``require_project_role`` did.
    """

    def authorize(project_id: UUID, *, min_role: ProjectRole) -> ProjectMembership | None:
        return require_project_role(db, actor, project_id, min_role)

    return authorize
