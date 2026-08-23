from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_project_role
from app.db.session import get_db
from app.models import (
    Annotation,
    AnnotationSource,
    AnnotationStatus,
    AnnotationVersion,
    AutoLabelJob,
    Image,
    JobStatus,
    MLModel,
    ProjectRole,
    ReviewAction,
    Task,
    TaskStatus,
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
from app.services.audit import write_audit_log
from app.services.celery_app import celery_app
from app.services.events import publish_project_event
from app.services.minio_client import presign_get


router = APIRouter(tags=["annotations"])


def annotation_to_view(row: Annotation) -> AnnotationView:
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


@router.get("/images/{image_id}/annotations", response_model=AnnotationBundleResponse)
def get_annotations(
    image_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnnotationBundleResponse:
    image = db.get(Image, image_id)
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")

    project_id = image.project_id
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)

    annotations = (
        db.query(Annotation)
        .filter(Annotation.image_id == image_id)
        .order_by(Annotation.created_at.asc())
        .all()
    )
    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    return AnnotationBundleResponse(
        image_id=image_id,
        revision=image.annotation_revision,
        task_status=task.status.value if task else None,
        image=ImageResponse(
            id=image.id,
            project_id=image.project_id,
            object_key=image.object_key,
            width=image.width,
            height=image.height,
            checksum=image.checksum,
            annotation_revision=image.annotation_revision,
            uploaded_by=image.uploaded_by,
            created_at=image.created_at,
            download_url=presign_get(image.object_key),
        ),
        annotations=[annotation_to_view(a) for a in annotations],
    )


@router.put("/images/{image_id}/annotations", response_model=AnnotationBundleResponse)
def save_annotations(
    image_id: UUID,
    payload: AnnotationSaveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnnotationBundleResponse:
    image_row = db.query(Image).filter(Image.id == image_id).with_for_update().one_or_none()
    if not image_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")

    project_id = image_row.project_id
    require_project_role(db, current_user, project_id, min_role=ProjectRole.annotator)

    current_revision = int(image_row.annotation_revision)
    if payload.expected_revision != current_revision:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": "revision mismatch", "current_revision": current_revision},
        )

    new_revision = current_revision + 1

    # Replace current revision set. Historical data stays in annotation_versions.
    db.query(Annotation).filter(Annotation.image_id == image_id).delete(synchronize_session=False)
    inserted: list[Annotation] = []
    for item in payload.annotations:
        annotation_id = uuid4()
        annotation = Annotation(
            id=annotation_id,
            project_id=project_id,
            image_id=image_id,
            label=item.label,
            geometry_jsonb=item.geometry.model_dump(mode="json"),
            source=AnnotationSource(item.source),
            status=AnnotationStatus(item.status),
            confidence=item.confidence,
            created_by=current_user.id,
            updated_by=current_user.id,
            revision=new_revision,
        )
        db.add(annotation)
        db.add(
            AnnotationVersion(
                annotation_id=annotation_id,
                revision=new_revision,
                geometry_jsonb=annotation.geometry_jsonb,
                label=annotation.label,
                source=annotation.source,
                status=annotation.status,
                changed_by=current_user.id,
            )
        )
        inserted.append(annotation)

    image_row.annotation_revision = new_revision
    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    if task:
        task.status = TaskStatus.in_review
        if task.assigned_to is None:
            task.assigned_to = current_user.id

    write_audit_log(
        db,
        actor_id=current_user.id,
        project_id=project_id,
        entity_type="annotation_bundle",
        entity_id=image_id,
        action="annotations_saved",
        payload={"revision": new_revision, "count": len(inserted)},
    )
    db.commit()
    publish_project_event(project_id, "annotations_saved", {"image_id": str(image_id), "revision": new_revision, "count": len(inserted)})

    return AnnotationBundleResponse(
        image_id=image_id,
        revision=new_revision,
        task_status=task.status.value if task else None,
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

    # Generate UUID upfront to avoid db.flush() for audit logging
    job_id = uuid4()
    job = AutoLabelJob(
        id=job_id,
        project_id=project_id,
        image_id=image_id,
        model_id=model.id if model else None,
        status=JobStatus.queued,
        result_jsonb={},
    )
    db.add(job)
    write_audit_log(
        db,
        actor_id=current_user.id,
        project_id=project_id,
        entity_type="auto_label_job",
        entity_id=job.id,
        action="auto_label_queued",
        payload={"image_id": str(image_id)},
    )
    db.commit()
    db.refresh(job)

    celery_app.send_task("worker.tasks.auto_label_image", args=[str(job.id)])
    publish_project_event(project_id, "auto_label_queued", {"job_id": str(job.id), "image_id": str(image_id)})
    return AutoLabelCreateResponse(job_id=job.id, status=job.status.value)


@router.post("/annotations/bulk-review", response_model=list[AnnotationView])
def bulk_review_annotations(
    payload: BulkReviewRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[AnnotationView]:
    """Review up to 200 annotations in one transaction.

    All annotations must belong to the same image so the image revision
    advances exactly once and the task transitions coherently.
    """
    annotation_ids = [item.annotation_id for item in payload.items]
    rows = (
        db.query(Annotation)
        .filter(Annotation.id.in_(annotation_ids))
        .with_for_update()
        .all()
    )
    if len(rows) != len(annotation_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="one or more annotations not found",
        )

    project_ids = {row.project_id for row in rows}
    image_ids = {row.image_id for row in rows}
    if len(image_ids) != 1 or len(project_ids) != 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="bulk review must target a single image",
        )

    project_id = project_ids.pop()
    image_id = image_ids.pop()
    require_project_role(db, current_user, project_id, min_role=ProjectRole.reviewer)

    image = db.query(Image).filter(Image.id == image_id).with_for_update().one_or_none()
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")

    by_id = {row.id: row for row in rows}
    for item in payload.items:
        annotation = by_id[item.annotation_id]
        annotation.status = AnnotationStatus.approved if item.action == "approve" else AnnotationStatus.rejected
        annotation.updated_by = current_user.id
        db.add(
            AnnotationVersion(
                annotation_id=annotation.id,
                revision=image.annotation_revision + 1,
                geometry_jsonb=annotation.geometry_jsonb,
                label=annotation.label,
                source=annotation.source,
                status=annotation.status,
                changed_by=current_user.id,
            )
        )
        db.add(
            ReviewAction(
                annotation_id=annotation.id,
                reviewer_id=current_user.id,
                action=item.action,
                comment=item.comment,
            )
        )

    image.annotation_revision = int(image.annotation_revision) + 1

    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    if task:
        reviewed = db.query(Annotation).filter(Annotation.image_id == image_id).all()
        if reviewed and all(a.status == AnnotationStatus.approved for a in reviewed):
            task.status = TaskStatus.done
        elif any(item.action == "reject" for item in payload.items):
            task.status = TaskStatus.in_progress
            task.assigned_to = None
        else:
            task.status = TaskStatus.in_review

    write_audit_log(
        db,
        actor_id=current_user.id,
        project_id=project_id,
        entity_type="annotation_bundle",
        entity_id=image_id,
        action="annotations_bulk_reviewed",
        payload={"count": len(rows), "revision": image.annotation_revision},
    )
    db.commit()

    for annotation in rows:
        db.refresh(annotation)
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
def review_annotation(
    annotation_id: UUID,
    payload: ReviewRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnnotationView:
    annotation = (
        db.query(Annotation)
        .filter(Annotation.id == annotation_id)
        .with_for_update()
        .one_or_none()
    )
    if not annotation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="annotation not found")

    require_project_role(db, current_user, annotation.project_id, min_role=ProjectRole.reviewer)
    image = db.query(Image).filter(Image.id == annotation.image_id).with_for_update().one_or_none()
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")

    new_revision = int(image.annotation_revision) + 1
    image.annotation_revision = new_revision
    annotation.revision = new_revision
    annotation.status = AnnotationStatus.approved if payload.action == "approve" else AnnotationStatus.rejected
    annotation.updated_by = current_user.id
    db.add(
        AnnotationVersion(
            annotation_id=annotation.id,
            revision=new_revision,
            geometry_jsonb=annotation.geometry_jsonb,
            label=annotation.label,
            source=annotation.source,
            status=annotation.status,
            changed_by=current_user.id,
        )
    )
    db.add(
        ReviewAction(
            annotation_id=annotation.id,
            reviewer_id=current_user.id,
            action=payload.action,
            comment=payload.comment,
        )
    )

    task = db.query(Task).filter(Task.image_id == annotation.image_id).one_or_none()
    if task:
        image_annotations = db.query(Annotation).filter(Annotation.image_id == annotation.image_id).all()
        if image_annotations and all(a.status == AnnotationStatus.approved for a in image_annotations):
            task.status = TaskStatus.done
        elif payload.action == "reject":
            # Rejected work should return to annotation queue for rework.
            task.status = TaskStatus.in_progress
            task.assigned_to = None
        else:
            task.status = TaskStatus.in_review

    write_audit_log(
        db,
        actor_id=current_user.id,
        project_id=annotation.project_id,
        entity_type="annotation",
        entity_id=annotation.id,
        action=f"annotation_{payload.action}",
        payload={"comment": payload.comment},
    )
    db.commit()
    db.refresh(annotation)
    publish_project_event(
        annotation.project_id,
        "annotation_reviewed",
        {"annotation_id": str(annotation.id), "action": payload.action, "revision": new_revision},
    )
    return annotation_to_view(annotation)
