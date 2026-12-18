from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, func
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_project_role
from app.core.security import normalize_email
from app.db.session import get_db
from app.models import ExportJob, Image, Project, ProjectMembership, ProjectRole, Task, TaskStatus, UploadIntent, User
from app.schemas.image import ImageResponse, TaskResponse, TaskStatsResponse
from app.schemas.project import (
    MembershipResponse,
    MembershipUpsertRequest,
    ProjectCreateRequest,
    ProjectResponse,
)
from app.services.audit import write_audit_log
from app.core.config import get_settings
from app.storage import get_storage_backend
from app.api.v1.exports import query_project_exports


router = APIRouter(prefix="/projects", tags=["projects"])


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    # The UUID is generated up front so SQLAlchemy does not flush to get one.
    # A flush still happens before write_audit_log so its FK (project) exists.
    project_id = uuid4()
    project = Project(id=project_id, name=payload.name, description=payload.description, created_by=current_user.id)
    db.add(project)

    membership = ProjectMembership(id=uuid4(), user_id=current_user.id, project_id=project.id, role=ProjectRole.admin)
    db.add(membership)
    db.flush()

    write_audit_log(
        db,
        actor_id=current_user.id,
        project_id=project.id,
        entity_type="project",
        entity_id=project.id,
        action="project_created",
        payload={"name": payload.name},
    )
    db.commit()
    db.refresh(project)

    return ProjectResponse(
        id=project.id,
        name=project.name,
        description=project.description,
        created_by=project.created_by,
        created_at=project.created_at,
        my_role=membership.role.value,
    )


@router.get("", response_model=list[ProjectResponse])
def list_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ProjectResponse]:
    if current_user.global_role.value == "admin":
        projects = db.query(Project).order_by(Project.created_at.desc()).all()
        membership_map = {
            m.project_id: m.role.value
            for m in db.query(ProjectMembership).filter(ProjectMembership.user_id == current_user.id).all()
        }
        return [
            ProjectResponse(
                id=p.id,
                name=p.name,
                description=p.description,
                created_by=p.created_by,
                created_at=p.created_at,
                my_role=membership_map.get(p.id, "admin"),
            )
            for p in projects
        ]

    rows = (
        db.query(Project, ProjectMembership)
        .join(ProjectMembership, ProjectMembership.project_id == Project.id)
        .filter(ProjectMembership.user_id == current_user.id)
        .order_by(Project.created_at.desc())
        .all()
    )
    return [
        ProjectResponse(
            id=project.id,
            name=project.name,
            description=project.description,
            created_by=project.created_by,
            created_at=project.created_at,
            my_role=membership.role.value,
        )
        for project, membership in rows
    ]


@router.get("/{project_id}/members", response_model=list[MembershipResponse])
def list_members(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[MembershipResponse]:
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)
    rows = (
        db.query(ProjectMembership, User)
        .join(User, User.id == ProjectMembership.user_id)
        .filter(ProjectMembership.project_id == project_id)
        .order_by(ProjectMembership.created_at.asc())
        .all()
    )
    return [
        MembershipResponse(
            id=membership.id,
            user_id=membership.user_id,
            project_id=membership.project_id,
            role=membership.role.value,
            created_at=membership.created_at,
            email=user.email,
            full_name=user.full_name,
            global_role=user.global_role.value,
        )
        for membership, user in rows
    ]


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_project_role(db, current_user, project_id, min_role=ProjectRole.admin)

    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="project not found")

    project_name = project.name

    # Collect storage object keys before deleting database rows
    image_keys = [
        row[0] for row in db.query(Image.object_key).filter(Image.project_id == project_id).all() if row[0]
    ]
    export_keys = [
        row[0] for row in db.query(ExportJob.object_key).filter(ExportJob.project_id == project_id).all() if row[0]
    ]
    intent_keys = [
        row[0] for row in db.query(UploadIntent.object_key).filter(UploadIntent.project_id == project_id).all() if row[0]
    ]
    keys_to_delete = image_keys + export_keys + intent_keys

    # Write audit log before deleting project to preserve foreign key integrity
    write_audit_log(
        db,
        actor_id=current_user.id,
        project_id=None,
        entity_type="project",
        entity_id=project_id,
        action="project_deleted",
        payload={"name": project_name},
    )

    db.delete(project)
    db.commit()

    # Clean up storage binaries
    storage = get_storage_backend()
    for key in keys_to_delete:
        try:
            storage.delete(key)
        except Exception:
            pass

    return None


@router.post("/{project_id}/members", response_model=MembershipResponse, status_code=status.HTTP_201_CREATED)
def upsert_membership(
    project_id: UUID,
    payload: MembershipUpsertRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MembershipResponse:
    require_project_role(db, current_user, project_id, min_role=ProjectRole.admin)

    user = None
    if payload.user_id:
        user = db.get(User, payload.user_id)
    elif payload.email:
        user = (
            db.query(User)
            .filter(func.lower(User.email) == normalize_email(payload.email))
            .one_or_none()
        )
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user not found")

    try:
        target_role = ProjectRole(payload.role)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid project role") from exc

    membership = (
        db.query(ProjectMembership)
        .filter(
            and_(
                ProjectMembership.user_id == user.id,
                ProjectMembership.project_id == project_id,
            )
        )
        .one_or_none()
    )
    if membership and membership.role == ProjectRole.admin and target_role != ProjectRole.admin:
        admin_count = (
            db.query(ProjectMembership)
            .filter(
                ProjectMembership.project_id == project_id,
                ProjectMembership.role == ProjectRole.admin,
            )
            .count()
        )
        if admin_count <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="project must retain at least one admin",
            )
    if membership:
        membership.role = target_role
    else:
        membership = ProjectMembership(id=uuid4(), user_id=user.id, project_id=project_id, role=target_role)
        db.add(membership)
    db.flush()

    write_audit_log(
        db,
        actor_id=current_user.id,
        project_id=project_id,
        entity_type="project_membership",
        entity_id=membership.id,
        action="membership_upserted",
        payload={"user_id": str(user.id), "role": target_role.value},
    )

    db.commit()
    db.refresh(membership)
    return MembershipResponse(
        id=membership.id,
        user_id=membership.user_id,
        project_id=membership.project_id,
        role=membership.role.value,
        created_at=membership.created_at,
        email=user.email,
        full_name=user.full_name,
        global_role=user.global_role.value,
    )


@router.get("/{project_id}/tasks", response_model=list[TaskResponse])
def list_tasks(
    project_id: UUID,
    status_filter: str | None = Query(default=None, alias="status"),
    image_limit: int = Query(default=0, alias="include_images", ge=0, le=50),
    result_limit: int = Query(default=200, alias="limit", ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[TaskResponse]:
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)
    query = db.query(Task, Image).join(Image, Image.id == Task.image_id).filter(Task.project_id == project_id)
    if status_filter:
        try:
            parsed_status = TaskStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid task status") from exc
        query = query.filter(Task.status == parsed_status)
    tasks = query.order_by(Task.updated_at.desc()).limit(result_limit).all()
    return [
        TaskResponse(
            id=t.id,
            project_id=t.project_id,
            image_id=t.image_id,
            status=t.status.value,
            assigned_to=t.assigned_to,
            created_at=t.created_at,
            updated_at=t.updated_at,
            image=(
                ImageResponse(
                    id=image.id,
                    project_id=image.project_id,
                    object_key=image.object_key,
                    original_filename=image.original_filename,
                    width=image.width,
                    height=image.height,
                    checksum=image.checksum,
                    annotation_revision=image.annotation_revision,
                    uploaded_by=image.uploaded_by,
                    created_at=image.created_at,
                    download_url=get_storage_backend()
                    .create_download_target(
                        object_key=image.object_key,
                        expires_in=get_settings().minio_presign_expiry_seconds,
                    )
                    .url,
                )
                if index < image_limit
                else None
            ),
        )
        for index, (t, image) in enumerate(tasks)
    ]


@router.get("/{project_id}/task-stats", response_model=TaskStatsResponse)
def get_task_stats(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskStatsResponse:
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)
    rows = (
        db.query(Task.status, func.count(Task.id))
        .filter(Task.project_id == project_id)
        .group_by(Task.status)
        .all()
    )
    counts = {task_status.value: int(count) for task_status, count in rows}
    return TaskStatsResponse(
        total=sum(counts.values()),
        open=counts.get(TaskStatus.open.value, 0),
        in_progress=counts.get(TaskStatus.in_progress.value, 0),
        in_review=counts.get(TaskStatus.in_review.value, 0),
        done=counts.get(TaskStatus.done.value, 0),
    )


@router.get("/{project_id}/dashboard")
def get_project_dashboard(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="project not found")

    tasks = (
        db.query(Task, Image)
        .join(Image, Image.id == Task.image_id)
        .filter(Task.project_id == project_id)
        .order_by(Task.updated_at.desc())
        .limit(8)
        .all()
    )

    stats_rows = (
        db.query(Task.status, func.count(Task.id))
        .filter(Task.project_id == project_id)
        .group_by(Task.status)
        .all()
    )
    counts = {task_status.value: int(count) for task_status, count in stats_rows}
    stats = {
        "total": sum(counts.values()),
        "open": counts.get(TaskStatus.open.value, 0),
        "in_progress": counts.get(TaskStatus.in_progress.value, 0),
        "in_review": counts.get(TaskStatus.in_review.value, 0),
        "done": counts.get(TaskStatus.done.value, 0),
    }

    exports = query_project_exports(db, project_id, limit=8)

    return {
        "project": {
            "id": str(project.id),
            "name": project.name,
            "description": project.description,
            "created_at": project.created_at.isoformat() if project.created_at else None,
        },
        "tasks": [
            {
                "id": str(t.id),
                "project_id": str(t.project_id),
                "image_id": str(t.image_id),
                "status": t.status.value,
            }
            for t, _ in tasks
        ] if tasks and isinstance(tasks[0], tuple) else [],
        "stats": stats,
        "exports": exports,
        "activities": [],
        "next_action": None,
    }
