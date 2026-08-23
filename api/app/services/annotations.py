"""Central annotation write path.

Every mutation of annotation state (manual saves, auto-label results,
single and bulk reviews) goes through this module so the revision
semantics, task transitions, and audit records stay consistent:

- `annotations` rows are never deleted during a save; each save inserts
  a complete new set at `current + 1` and advances
  `image.annotation_revision`. The current set is the rows where
  `annotation.revision = image.annotation_revision`.
- An image row is locked `FOR UPDATE` for the duration of each write.
- `base_revision` on auto-label jobs prevents automatic writes from
  overwriting newer manual work.

Functions raise `RevisionConflictError` for stale writes; callers map it
to HTTP 409. Authorization is enforced per write against the image's
project.
"""

from datetime import datetime, timezone
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import require_project_role
from app.models import (
    Annotation,
    AnnotationSource,
    AnnotationStatus,
    AnnotationVersion,
    AutoLabelJob,
    Image,
    JobStatus,
    ProjectRole,
    ReviewAction,
    Task,
    TaskStatus,
    User,
)
from app.services.audit import write_audit_log


class RevisionConflictError(Exception):
    """The write expected an older image revision than the server has."""

    def __init__(self, current_revision: int):
        super().__init__("revision mismatch")
        self.current_revision = current_revision


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _lock_image(db: Session, image_id) -> Image:
    image = db.query(Image).filter(Image.id == image_id).with_for_update().one_or_none()
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")
    return image


def _task_after_save(db: Session, image_id, actor: User) -> None:
    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    if not task:
        return
    task.status = TaskStatus.in_review
    if task.assigned_to is None:
        task.assigned_to = actor.id


def _task_after_review(db: Session, image_id, *, rejected: bool) -> None:
    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    if not task:
        return
    image_annotations = db.query(Annotation).filter(Annotation.image_id == image_id).all()
    if image_annotations and all(a.status == AnnotationStatus.approved for a in image_annotations):
        task.status = TaskStatus.done
    elif rejected:
        # Rejected work returns to the annotation queue for rework.
        task.status = TaskStatus.in_progress
        task.assigned_to = None
    else:
        task.status = TaskStatus.in_review


def _insert_annotation_rows(
    db: Session,
    *,
    image: Image,
    revision: int,
    items: list,
    actor: User,
    source_override: AnnotationSource | None = None,
) -> list[Annotation]:
    inserted: list[Annotation] = []
    for item in items:
        annotation_id = uuid4()
        annotation = Annotation(
            id=annotation_id,
            project_id=image.project_id,
            image_id=image.id,
            label=item.label,
            geometry_jsonb=item.geometry.model_dump(mode="json"),
            source=source_override or AnnotationSource(item.source),
            status=AnnotationStatus(item.status),
            confidence=item.confidence,
            created_by=actor.id,
            updated_by=actor.id,
            revision=revision,
        )
        db.add(annotation)
        db.add(
            AnnotationVersion(
                annotation_id=annotation_id,
                revision=revision,
                geometry_jsonb=annotation.geometry_jsonb,
                label=annotation.label,
                source=annotation.source,
                status=annotation.status,
                changed_by=actor.id,
            )
        )
        inserted.append(annotation)
    return inserted


def get_current_annotations(db: Session, image_id) -> list[Annotation]:
    """The annotation rows for the image's current revision."""
    image = db.get(Image, image_id)
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")
    return (
        db.query(Annotation)
        .filter(
            Annotation.image_id == image_id,
            Annotation.revision == image.annotation_revision,
        )
        .order_by(Annotation.created_at.asc())
        .all()
    )


def save_annotation_revision(
    db: Session,
    *,
    image_id,
    expected_revision: int,
    items: list,
    actor: User,
) -> tuple[list[Annotation], int]:
    """Insert a complete new revision of annotations for an image.

    Raises RevisionConflictError when `expected_revision` does not match
    the current image revision. Commits the transaction and returns the
    inserted rows and the new revision.
    """
    image = _lock_image(db, image_id)
    require_project_role(db, actor, image.project_id, min_role=ProjectRole.annotator)

    current_revision = int(image.annotation_revision)
    if expected_revision != current_revision:
        raise RevisionConflictError(current_revision)

    new_revision = current_revision + 1
    inserted = _insert_annotation_rows(db, image=image, revision=new_revision, items=items, actor=actor)

    image.annotation_revision = new_revision
    _task_after_save(db, image.id, actor)
    write_audit_log(
        db,
        actor_id=actor.id,
        project_id=image.project_id,
        entity_type="annotation_bundle",
        entity_id=image.id,
        action="annotations_saved",
        payload={"revision": new_revision, "count": len(inserted)},
    )
    db.commit()
    return inserted, new_revision


def apply_auto_label_revision(
    db: Session,
    *,
    job,
    items: list,
) -> tuple[AutoLabelJob, bool]:
    """Apply auto-label predictions as a new revision.

    The job records the image revision it was based on when queued
    (`base_revision`). If the image moved on since then, the job is
    marked completed with a stale-result indicator and nothing is
    written, so automatic work can never overwrite newer manual work.

    Idempotent: a job that is already completed returns unchanged.
    Returns (job, applied).
    """
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="auto-label job not found")
    if job.status == JobStatus.completed:
        return job, False

    image = _lock_image(db, job.image_id)

    base_revision = job.base_revision
    if base_revision is not None and int(image.annotation_revision) != int(base_revision):
        job.status = JobStatus.completed
        job.result_jsonb = {**job.result_jsonb, "applied": False, "stale": True}
        job.finished_at = _now()
        db.commit()
        return job, False

    new_revision = int(image.annotation_revision) + 1
    inserted: list[Annotation] = []
    for pred in items:
        annotation_id = uuid4()
        annotation = Annotation(
            id=annotation_id,
            project_id=image.project_id,
            image_id=image.id,
            label=pred.get("label", "object"),
            geometry_jsonb=pred["geometry"],
            source=AnnotationSource.auto,
            status=AnnotationStatus.draft,
            confidence=float(pred.get("confidence", 0.0)),
            created_by=image.uploaded_by,
            updated_by=image.uploaded_by,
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
                changed_by=image.uploaded_by,
            )
        )
        inserted.append(annotation)

    image.annotation_revision = new_revision
    task = db.query(Task).filter(Task.image_id == image.id).one_or_none()
    if task:
        task.status = TaskStatus.in_review
    write_audit_log(
        db,
        actor_id=image.uploaded_by,
        project_id=image.project_id,
        entity_type="auto_label_job",
        entity_id=job.id,
        action="auto_label_applied",
        payload={"revision": new_revision, "count": len(inserted)},
    )
    job.status = JobStatus.completed
    job.result_jsonb = {**job.result_jsonb, "applied": True, "stale": False, "count": len(inserted)}
    job.finished_at = _now()
    db.commit()
    return job, True


def review_annotation(
    db: Session,
    *,
    annotation_id,
    action: str,
    comment: str | None,
    actor: User,
    image: Image | None = None,
) -> Annotation:
    """Review a single annotation, advancing the image revision once.

    Rejects reviews of annotations that are no longer part of the
    image's current revision (HTTP 409).
    """
    annotation = (
        db.query(Annotation)
        .filter(Annotation.id == annotation_id)
        .with_for_update()
        .one_or_none()
    )
    if not annotation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="annotation not found")

    require_project_role(db, actor, annotation.project_id, min_role=ProjectRole.reviewer)

    if image is None:
        image = _lock_image(db, annotation.image_id)
    if int(annotation.revision) != int(image.annotation_revision):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="annotation belongs to an outdated revision",
        )

    new_revision = int(image.annotation_revision) + 1
    annotation.status = AnnotationStatus.approved if action == "approve" else AnnotationStatus.rejected
    annotation.updated_by = actor.id
    annotation.revision = new_revision
    image.annotation_revision = new_revision
    db.add(
        AnnotationVersion(
            annotation_id=annotation.id,
            revision=new_revision,
            geometry_jsonb=annotation.geometry_jsonb,
            label=annotation.label,
            source=annotation.source,
            status=annotation.status,
            changed_by=actor.id,
        )
    )
    db.add(
        ReviewAction(
            annotation_id=annotation.id,
            reviewer_id=actor.id,
            action=action,
            comment=comment,
        )
    )

    _task_after_review(db, image.id, rejected=action == "reject")
    write_audit_log(
        db,
        actor_id=actor.id,
        project_id=annotation.project_id,
        entity_type="annotation",
        entity_id=annotation.id,
        action=f"annotation_{action}",
        payload={"comment": comment},
    )
    db.commit()
    db.refresh(annotation)
    return annotation


def bulk_review_annotations(
    db: Session,
    *,
    items: list,
    actor: User,
) -> list[Annotation]:
    """Review up to 200 annotations of one image in a single transaction.

    All annotations must belong to the same image; the image revision
    advances exactly once and the task transitions once.
    """
    annotation_ids = [item.annotation_id for item in items]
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
    require_project_role(db, actor, project_id, min_role=ProjectRole.reviewer)

    image = _lock_image(db, image_id)

    item_by_id = {item.annotation_id: item for item in items}
    rejected = False
    for annotation in rows:
        if int(annotation.revision) != int(image.annotation_revision):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="annotation belongs to an outdated revision",
            )
        item = item_by_id[annotation.id]
        annotation.status = AnnotationStatus.approved if item.action == "approve" else AnnotationStatus.rejected
        annotation.updated_by = actor.id
        if item.action == "reject":
            rejected = True
        db.add(
            AnnotationVersion(
                annotation_id=annotation.id,
                revision=image.annotation_revision + 1,
                geometry_jsonb=annotation.geometry_jsonb,
                label=annotation.label,
                source=annotation.source,
                status=annotation.status,
                changed_by=actor.id,
            )
        )
        db.add(
            ReviewAction(
                annotation_id=annotation.id,
                reviewer_id=actor.id,
                action=item.action,
                comment=item.comment,
            )
        )

    image.annotation_revision = int(image.annotation_revision) + 1
    _task_after_review(db, image.id, rejected=rejected)
    write_audit_log(
        db,
        actor_id=actor.id,
        project_id=project_id,
        entity_type="annotation_bundle",
        entity_id=image_id,
        action="annotations_bulk_reviewed",
        payload={"count": len(rows), "revision": image.annotation_revision},
    )
    db.commit()
    for annotation in rows:
        db.refresh(annotation)
    return rows
