from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import authorization_context, get_current_user, require_project_role
from app.core.config import get_settings
from app.db.session import get_db
from app.models import (
    AutoLabelJob,
    Image,
    JobStatus,
    MLModel,
    ProjectRole,
    Task,
    User,
)
from app.schemas.annotation import (
    AnnotationBundleResponse,
    AnnotationSaveRequest,
    AnnotationView,
    BulkReviewRequest,
    ReviewRequest,
    TaskReviewRequest,
)
from app.schemas.image import ImageResponse, TaskResponse
from app.schemas.jobs import AutoLabelCreateResponse, AutoLabelJobResponse
from app.services.annotations import (
    RevisionConflictError,
    bulk_review_annotations,
    get_current_annotations,
    review_annotation,
    review_task,
    save_annotation_revision,
)
from app.services.jobs import DispatchFailedError, create_and_dispatch_job
from app.storage import get_storage_backend


router = APIRouter(tags=["annotations"])


def annotation_to_view(row) -> AnnotationView:
    return AnnotationView(
        id=row.id,
        project_id=row.project_id,
        image_id=row.image_id,
        label=row.label,
        geometry=row.geometry_jsonb,
        source=row.source.value,
        status=row.status.value,
        confidence=row.confidence,
        revision=row.revision,
        created_by=row.created_by,
        updated_by=row.updated_by,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _image_response(image: Image) -> ImageResponse:
    return ImageResponse(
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
        .create_download_target(object_key=image.object_key, expires_in=get_settings().minio_presign_expiry_seconds)
        .url,
    )


@router.get("/images/{image_id}/annotations", response_model=AnnotationBundleResponse)
def get_annotations(
    image_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnnotationBundleResponse:
    image = db.get(Image, image_id)
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")

    require_project_role(db, current_user, image.project_id, min_role=ProjectRole.annotator)

    annotations = get_current_annotations(db, image_id)
    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    return AnnotationBundleResponse(
        image_id=image_id,
        revision=image.annotation_revision,
        task_status=task.status.value if task else None,
        image=_image_response(image),
        annotations=[annotation_to_view(a) for a in annotations],
    )


@router.put("/images/{image_id}/annotations", response_model=AnnotationBundleResponse)
def save_annotations(
    image_id: UUID,
    payload: AnnotationSaveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnnotationBundleResponse:
    try:
        inserted, new_revision = save_annotation_revision(
            db,
            image_id=image_id,
            expected_revision=payload.expected_revision,
            items=payload.annotations,
            actor=current_user,
            authorize=authorization_context(db, current_user),
            no_objects=payload.no_objects,
        )
    except RevisionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": "revision mismatch", "current_revision": exc.current_revision},
        ) from exc

    image = db.get(Image, image_id)
    task_status = None
    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    if task:
        task_status = task.status.value
    return AnnotationBundleResponse(
        image_id=image_id,
        revision=new_revision,
        task_status=task_status,
        image=_image_response(image),
        annotations=[annotation_to_view(x) for x in inserted],
    )


@router.post("/images/{image_id}/auto-label", response_model=AutoLabelCreateResponse, status_code=status.HTTP_202_ACCEPTED)
def trigger_auto_label(
    image_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AutoLabelCreateResponse:
    # Lock the image while checking for a pending request. This serializes
    # concurrent clicks for the same image; the partial unique index is the
    # database backstop for requests arriving on different connections.
    image_row = db.query(Image).filter(Image.id == image_id).with_for_update().one_or_none()
    if not image_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")
    project_id = image_row.project_id
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)

    existing = (
        db.query(AutoLabelJob)
        .filter(
            AutoLabelJob.image_id == image_id,
            AutoLabelJob.base_revision == image_row.annotation_revision,
            AutoLabelJob.status.in_([JobStatus.queued, JobStatus.running]),
        )
        .order_by(AutoLabelJob.created_at.desc())
        .first()
    )
    if existing:
        stale_threshold = datetime.now(timezone.utc) - timedelta(minutes=5)
        ref_time = existing.started_at or existing.created_at
        if ref_time and (ref_time.replace(tzinfo=timezone.utc) if ref_time.tzinfo is None else ref_time) < stale_threshold:
            existing.status = JobStatus.failed
            existing.error_text = "Job timed out in pending state"
            existing.finished_at = datetime.now(timezone.utc)
            db.flush()
        else:
            return AutoLabelCreateResponse(job_id=existing.id, status=existing.status.value)

    model = db.query(MLModel).filter(MLModel.is_active.is_(True)).order_by(MLModel.created_at.desc()).first()

    job = AutoLabelJob(
        id=uuid4(),
        project_id=project_id,
        image_id=image_id,
        model_id=model.id if model else None,
        requested_by=current_user.id,
        status=JobStatus.queued,
        base_revision=image_row.annotation_revision,
        result_jsonb={},
    )
    try:
        job = create_and_dispatch_job(
            db,
            project_id=project_id,
            job=job,
            task_name="worker.tasks.auto_label_image",
            entity_type="auto_label_job",
            audit_action="auto_label_queued",
            audit_payload={"image_id": str(image_id), "base_revision": image_row.annotation_revision},
            event_name="auto_label_queued",
            event_payload={"job_id": str(job.id), "image_id": str(image_id)},
            actor_id=current_user.id,
        )
    except DispatchFailedError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="auto-label job could not be dispatched",
        ) from exc
    return AutoLabelCreateResponse(job_id=job.id, status=job.status.value)


@router.get("/auto-label-jobs/{job_id}", response_model=AutoLabelJobResponse)
def get_auto_label_job(
    job_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AutoLabelJobResponse:
    """Return durable auto-label state for SSE reconnect/poll fallbacks."""
    job = db.get(AutoLabelJob, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="auto-label job not found")
    require_project_role(db, current_user, job.project_id, min_role=ProjectRole.annotator)
    return AutoLabelJobResponse(
        id=job.id,
        project_id=job.project_id,
        image_id=job.image_id,
        status=job.status.value,
        base_revision=job.base_revision,
        result_jsonb=job.result_jsonb or {},
        error_text=job.error_text,
        created_at=job.created_at,
        started_at=job.started_at,
        finished_at=job.finished_at,
    )


@router.post("/annotations/bulk-review", response_model=list[AnnotationView])
def bulk_review(
    payload: BulkReviewRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[AnnotationView]:
    rows = bulk_review_annotations(
        db,
        items=payload.items,
        actor=current_user,
        authorize=authorization_context(db, current_user),
    )
    return [annotation_to_view(a) for a in rows]


@router.post("/annotations/{annotation_id}/review", response_model=AnnotationView)
def review_annotation_route(
    annotation_id: UUID,
    payload: ReviewRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnnotationView:
    annotation = review_annotation(
        db,
        annotation_id=annotation_id,
        action=payload.action,
        comment=payload.comment,
        actor=current_user,
        authorize=authorization_context(db, current_user),
    )
    return annotation_to_view(annotation)


@router.post("/tasks/{task_id}/review", response_model=TaskResponse)
def review_task_endpoint(
    task_id: UUID,
    payload: TaskReviewRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskResponse:
    task = review_task(
        db,
        task_id=task_id,
        action=payload.action,
        comment=payload.comment,
        actor=current_user,
        authorize=authorization_context(db, current_user),
    )
    return TaskResponse(
        id=task.id,
        project_id=task.project_id,
        image_id=task.image_id,
        status=task.status.value,
        assigned_to=task.assigned_to,
        due_at=task.due_at,
        created_at=task.created_at,
        updated_at=task.updated_at,
    )
