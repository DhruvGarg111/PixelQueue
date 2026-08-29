"""Project-role authorization context, free of HTTP concerns.

The web layer keeps its FastAPI dependency wrappers in
``app.api.deps``; domain services receive the authorization
decision as a callable (an "authorization context") so they never
import route or request machinery. The rules here are the single
source of the role hierarchy; ``app.api.deps`` and the frontend
mirror them.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.orm import Session

from app.models import ProjectMembership, ProjectRole, User


class AuthorizationError(Exception):
    """The actor lacks the required project role (maps to HTTP 403)."""


class ProjectMembershipRequiredError(AuthorizationError):
    """The actor is not a member of the project (maps to HTTP 403)."""


ROLE_ORDER: dict[str, int] = {
    "annotator": 1,
    "reviewer": 2,
    "admin": 3,
}


def get_project_membership(
    db: Session,
    user_id: UUID,
    project_id: UUID,
) -> ProjectMembership | None:
    return (
        db.query(ProjectMembership)
        .filter(ProjectMembership.user_id == user_id, ProjectMembership.project_id == project_id)
        .one_or_none()
    )


def resolve_project_role(
    db: Session,
    actor: User,
    project_id: UUID,
    min_role: ProjectRole,
) -> ProjectMembership | None:
    """Raise AuthorizationError when the actor cannot act on the project.

    Returns the membership (or None for global admins, matching the
    historical ``require_project_role`` contract).
    """
    if actor.global_role.value == "admin":
        return None
    membership = get_project_membership(db, actor.id, project_id)
    if not membership:
        raise ProjectMembershipRequiredError("project membership required")
    if ROLE_ORDER[membership.role.value] < ROLE_ORDER[min_role.value]:
        raise AuthorizationError("insufficient project role")
    return membership
