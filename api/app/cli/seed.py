"""Idempotent demo seeding.

Creates the demo users, a demo project with memberships, and an active
ML model entry when they do not exist yet. Safe to run repeatedly:

    docker compose run --rm api python -m app.cli.seed
"""

from __future__ import annotations

import os

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.session import SessionLocal
from app.models import GlobalRole, MLModel, Project, ProjectMembership, ProjectRole, User


def ensure_user(db, email: str, full_name: str, password: str, global_role: GlobalRole) -> User:
    existing = db.query(User).filter(User.email == email).one_or_none()
    if existing:
        return existing
    user = User(
        email=email,
        full_name=full_name,
        password_hash=hash_password(password),
        global_role=global_role,
    )
    db.add(user)
    db.flush()
    return user


def seed_database(*, allow_production: bool | None = None) -> None:
    settings = get_settings()
    is_production = settings.app_env.lower() in ("production", "prod")
    override_prod = (
        allow_production
        if allow_production is not None
        else os.getenv("ALLOW_PRODUCTION_SEED", "").lower() in ("1", "true", "yes")
    )

    if is_production and not override_prod:
        raise RuntimeError(
            "Demo seeder refused to run in production environment without explicit ALLOW_PRODUCTION_SEED=true override (PQ-35)."
        )

    # In production, require explicit environment passwords
    admin_password = os.getenv("SEED_ADMIN_PASSWORD")
    reviewer_password = os.getenv("SEED_REVIEWER_PASSWORD")
    annotator_password = os.getenv("SEED_ANNOTATOR_PASSWORD")

    if is_production:
        missing_env = []
        if not admin_password:
            missing_env.append("SEED_ADMIN_PASSWORD")
        if not reviewer_password:
            missing_env.append("SEED_REVIEWER_PASSWORD")
        if not annotator_password:
            missing_env.append("SEED_ANNOTATOR_PASSWORD")
        if missing_env:
            raise RuntimeError(
                f"Production seeding requires explicit environment variables: {', '.join(missing_env)}. "
                "Auto-generated password printing to stdout is disabled in production for security."
            )
    else:
        admin_password = admin_password or "admin123"
        reviewer_password = reviewer_password or "reviewer123"
        annotator_password = annotator_password or "annotator123"

    db = SessionLocal()
    try:
        admin = ensure_user(db, "admin@example.com", "Admin User", admin_password, GlobalRole.admin)
        reviewer = ensure_user(db, "reviewer@example.com", "Reviewer User", reviewer_password, GlobalRole.reviewer)
        annotator = ensure_user(db, "annotator@example.com", "Annotator User", annotator_password, GlobalRole.annotator)

        project_name = os.getenv("SEED_PROJECT_NAME", "Demo Annotation Project")
        project = db.query(Project).filter(Project.name == project_name).one_or_none()
        if not project:
            project = Project(name=project_name, description="Seeded demo project", created_by=admin.id)
            db.add(project)
            db.flush()

        for user, role in [
            (admin, ProjectRole.admin),
            (reviewer, ProjectRole.reviewer),
            (annotator, ProjectRole.annotator),
        ]:
            membership = (
                db.query(ProjectMembership)
                .filter(ProjectMembership.project_id == project.id, ProjectMembership.user_id == user.id)
                .one_or_none()
            )
            if not membership:
                db.add(ProjectMembership(project_id=project.id, user_id=user.id, role=role))

        active_model = db.query(MLModel).filter(MLModel.is_active.is_(True)).one_or_none()
        if not active_model:
            db.add(
                MLModel(
                    name="yolov8n-seg.pt",
                    version="1.2.0",
                    provider="yolo_seg",
                    object_key=None,
                    is_active=True,
                    metrics_jsonb={"note": "seeded model entry"},
                )
            )

        db.commit()
        print("Seed complete.")
        if not is_production:
            print("Users:")
            print(f" - admin@example.com / {admin_password}")
            print(f" - reviewer@example.com / {reviewer_password}")
            print(f" - annotator@example.com / {annotator_password}")
        else:
            print("Production users seeded successfully from environment credentials.")
        print(f"Project: {project_name}")
    finally:
        db.close()


def main() -> None:
    seed_database()


if __name__ == "__main__":
    main()
