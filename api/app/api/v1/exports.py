from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_project_role
from app.core.config import get_settings
from app.db.session import get_db
from app.models import ExportFormat, ExportJob, JobStatus, ProjectRole, User
from app.schemas.jobs import ExportCreateRequest, ExportJobResponse
from app.services.jobs import DispatchFailedError, create_and_dispatch_job
from app.storage import get_storage_backend


router = APIRouter(tags=["exports"])


def _to_response(job: ExportJob) -> ExportJobResponse:
    download_url = None
    if job.object_key:
        download_url = (
            get_storage_backend()
            .create_download_target(
                object_key=job.object_key,
                expires_in=get_settings().minio_presign_expiry_seconds,
            )
            .url
        )
    return ExportJobResponse(
        id=job.id,
        project_id=job.project_id,
        format=job.format.value,
        status=job.status.value,
        object_key=job.object_key,
        summary_jsonb=job.summary_jsonb,
        error_text=job.error_text,
        created_at=job.created_at,
        finished_at=job.finished_at,
        download_url=download_url,
    )


@router.post("/projects/{project_id}/exports", response_model=ExportJobResponse, status_code=status.HTTP_202_ACCEPTED)
def create_export(
    project_id: UUID,
    payload: ExportCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ExportJobResponse:
    require_project_role(db, current_user, project_id, min_role=ProjectRole.reviewer)
    try:
        export_format = ExportFormat(payload.format)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid export format") from exc

    active_export = (
        db.query(ExportJob)
        .filter(
            ExportJob.project_id == project_id,
            ExportJob.format == export_format,
            ExportJob.status.in_([JobStatus.queued, JobStatus.running]),
        )
        .first()
    )
    if active_export:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"an export job for format '{export_format.value}' is already {active_export.status.value}",
        )

    job = ExportJob(project_id=project_id, format=export_format, status=JobStatus.queued, summary_jsonb={})

    try:
        job = create_and_dispatch_job(
            db,
            project_id=project_id,
            job=job,
            task_name="worker.tasks.export_dataset",
            entity_type="export_job",
            audit_action="export_queued",
            audit_payload={"format": export_format.value},
            event_name="export_queued",
            event_payload={"export_id": str(job.id), "format": export_format.value},
            actor_id=current_user.id,
        )
    except DispatchFailedError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="export job could not be dispatched",
        ) from exc
    return _to_response(job)


def query_project_exports(db: Session, project_id: UUID, limit: int = 100) -> list[ExportJobResponse]:
    """Query export jobs bounded by limit and presign only returned rows (PQ-22)."""
    rows = (
        db.query(ExportJob)
        .filter(ExportJob.project_id == project_id)
        .order_by(ExportJob.created_at.desc())
        .limit(limit)
        .all()
    )
    return [_to_response(r) for r in rows]


@router.get("/projects/{project_id}/exports", response_model=list[ExportJobResponse])
def list_exports(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ExportJobResponse]:
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)
    return query_project_exports(db, project_id, limit=100)


@router.get("/exports/{export_id}", response_model=ExportJobResponse)
def get_export(
    export_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ExportJobResponse:
    job = db.get(ExportJob, export_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="export job not found")
    require_project_role(db, current_user, job.project_id, min_role=ProjectRole.annotator)
    return _to_response(job)
