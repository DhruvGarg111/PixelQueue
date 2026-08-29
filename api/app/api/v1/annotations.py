from uuid import UUID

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
)
from app.schemas.image import ImageResponse
from app.schemas.jobs import AutoLabelCreateResponse
from app.services.annotations import (
    RevisionConflictError,
    bulk_review_annotations,
    get_current_annotations,
    review_annotation,
    save_annotation_revision,
)
from app.services.events import publish_project_event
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
        )
    except RevisionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": "revision mismatch", "current_revision": exc.current_revision},
        ) from exc

    image = db.get(Image, image_id)
    publish_project_event(
        image.project_id,
        "annotations_saved",
        {"image_id": str(image_id), "revision": new_revision, "count": len(inserted)},
    )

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
    image_row = db.get(Image, image_id)
    if not image_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")
    project_id = image_row.project_id
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)

    model = db.query(MLModel).filter(MLModel.is_active.is_(True)).order_by(MLModel.created_at.desc()).first()

    job = AutoLabelJob(
        project_id=project_id,
        image_id=image_id,
        model_id=model.id if model else None,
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

    project_id = rows[0].project_id
    image = db.get(Image, rows[0].image_id)
    for annotation in rows:
        publish_project_event(
            project_id,
            "annotation_reviewed",
            {
                "annotation_id": str(annotation.id),
                "action": annotation.status.value,
                "revision": image.annotation_revision,
            },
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

    image = db.get(Image, annotation.image_id)
    publish_project_event(
        annotation.project_id,
        "annotation_reviewed",
        {
            "annotation_id": str(annotation.id),
            "action": payload.action,
            "revision": image.annotation_revision,
        },
    )
    return annotation_to_view(annotation)
