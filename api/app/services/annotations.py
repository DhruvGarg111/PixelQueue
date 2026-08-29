"""Central annotation write path.

Every mutation of annotation state (manual saves, auto-label results,
single and bulk reviews) goes through this module so the revision
semantics, task transitions, and audit records stay consistent:

- `annotations` rows are never deleted during a write; each write inserts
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
from typing import Callable
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models import (
    Annotation,
    AnnotationSource,
    AnnotationStatus,
    AnnotationVersion,
    AutoLabelJob,
    Image,
    JobStatus,
    ProjectMembership,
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


Authorize = Callable[..., ProjectMembership | None]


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


def _task_after_review(db: Session, image: Image, *, rejected: bool) -> None:
    task = db.query(Task).filter(Task.image_id == image.id).one_or_none()
    if not task:
        return
    image_annotations = (
        db.query(Annotation)
        .filter(
            Annotation.image_id == image.id,
            Annotation.revision == image.annotation_revision,
        )
        .all()
    )
    if image_annotations and all(a.status == AnnotationStatus.approved for a in image_annotations):
        task.status = TaskStatus.done
    elif rejected or any(a.status == AnnotationStatus.rejected for a in image_annotations):
        # Rejected work returns to the annotation queue for rework.
        task.status = TaskStatus.in_progress
        if rejected:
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
            # Review state is server-owned; manual saves always re-enter the
            # queue as draft. Approve/reject is only available through the
            # reviewer endpoints below.
            status=AnnotationStatus.draft,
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


def _copy_current_annotation_rows(
    db: Session,
    *,
    image: Image,
    revision: int,
    current_rows: list[Annotation],
    actor: User,
    status_overrides: dict,
) -> dict:
    """Copy a complete current bundle into a new revision.

    Review writes are snapshots, just like manual saves. Keeping every row
    in the new revision prevents an individual or partial bulk review from
    making untouched annotations disappear from the current bundle.
    """
    copied = {}
    changed_at = _now()
    for current in current_rows:
        status = status_overrides.get(current.id, current.status)
        changed = current.id in status_overrides
        annotation_id = uuid4()
        annotation = Annotation(
            id=annotation_id,
            project_id=image.project_id,
            image_id=image.id,
            label=current.label,
            geometry_jsonb=current.geometry_jsonb,
            source=current.source,
            status=status,
            confidence=current.confidence,
            created_by=current.created_by,
            updated_by=actor.id if changed else current.updated_by,
            revision=revision,
            created_at=current.created_at,
            updated_at=changed_at if changed else current.updated_at,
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
        copied[current.id] = annotation
    return copied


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
    authorize: Authorize,
) -> tuple[list[Annotation], int]:
    """Insert a complete new revision of annotations for an image.

    Raises RevisionConflictError when `expected_revision` does not match
    the current image revision. Commits the transaction and returns the
    inserted rows and the new revision.
    """
    image = _lock_image(db, image_id)
    authorize(image.project_id, min_role=ProjectRole.annotator)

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
    The caller owns the transaction boundary so predictions and final job
    metadata can be committed atomically. Returns (job, applied).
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
    return job, True


def review_annotation(
    db: Session,
    *,
    annotation_id,
    action: str,
    comment: str | None,
    actor: User,
    authorize: Authorize,
    image: Image | None = None,
) -> Annotation:
    """Review a single annotation in a complete new image revision.

    Rejects reviews of annotations that are no longer part of the
    image's current revision (HTTP 409). Untouched annotations are copied
    into the new revision so one review cannot hide the rest of the bundle.
    """
    annotation = db.query(Annotation).filter(Annotation.id == annotation_id).one_or_none()
    if not annotation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="annotation not found")

    if image is None:
        image = _lock_image(db, annotation.image_id)

    authorize(image.project_id, min_role=ProjectRole.reviewer)
    current_rows = (
        db.query(Annotation)
        .filter(
            Annotation.image_id == image.id,
            Annotation.revision == image.annotation_revision,
        )
        .with_for_update()
        .all()
    )
    current_by_id = {row.id: row for row in current_rows}
    annotation = current_by_id.get(annotation_id)
    if annotation is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="annotation belongs to an outdated revision",
        )

    new_revision = int(image.annotation_revision) + 1
    reviewed_status = AnnotationStatus.approved if action == "approve" else AnnotationStatus.rejected
    copied = _copy_current_annotation_rows(
        db,
        image=image,
        revision=new_revision,
        current_rows=current_rows,
        actor=actor,
        status_overrides={annotation.id: reviewed_status},
    )
    reviewed = copied[annotation.id]
    image.annotation_revision = new_revision
    db.add(
        ReviewAction(
            annotation_id=annotation.id,
            reviewer_id=actor.id,
            action=action,
            comment=comment,
        )
    )

    _task_after_review(db, image, rejected=action == "reject")
    write_audit_log(
        db,
        actor_id=actor.id,
        project_id=annotation.project_id,
        entity_type="annotation",
        entity_id=annotation.id,
        action=f"annotation_{action}",
        payload={
            "comment": comment,
            "previous_annotation_id": str(annotation.id),
            "current_annotation_id": str(reviewed.id),
            "revision": new_revision,
        },
    )
    db.commit()
    db.refresh(reviewed)
    return reviewed


def bulk_review_annotations(
    db: Session,
    *,
    items: list,
    actor: User,
    authorize: Authorize,
) -> list[Annotation]:
    """Review up to 200 annotations of one image in a single transaction.

    All annotations must belong to the same image; the complete current
    bundle is copied, selected statuses are changed, and the image revision
    advances exactly once with one task transition.
    """
    annotation_ids = [item.annotation_id for item in items]
    if len(set(annotation_ids)) != len(annotation_ids):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="duplicate annotation ids are not allowed")

    rows = db.query(Annotation).filter(Annotation.id.in_(annotation_ids)).all()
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
    authorize(project_id, min_role=ProjectRole.reviewer)

    image = _lock_image(db, image_id)

    current_rows = (
        db.query(Annotation)
        .filter(
            Annotation.image_id == image.id,
            Annotation.revision == image.annotation_revision,
        )
        .with_for_update()
        .all()
    )
    current_by_id = {row.id: row for row in current_rows}
    item_by_id = {item.annotation_id: item for item in items}
    if any(annotation_id not in current_by_id for annotation_id in annotation_ids):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="annotation belongs to an outdated revision",
        )

    new_revision = int(image.annotation_revision) + 1
    status_overrides = {
        annotation_id: AnnotationStatus.approved if item.action == "approve" else AnnotationStatus.rejected
        for annotation_id, item in item_by_id.items()
    }
    copied = _copy_current_annotation_rows(
        db,
        image=image,
        revision=new_revision,
        current_rows=current_rows,
        actor=actor,
        status_overrides=status_overrides,
    )
    reviewed = []
    rejected = False
    for annotation_id in annotation_ids:
        item = item_by_id[annotation_id]
        annotation = copied[annotation_id]
        rejected = rejected or item.action == "reject"
        db.add(
            ReviewAction(
                annotation_id=current_by_id[annotation_id].id,
                reviewer_id=actor.id,
                action=item.action,
                comment=item.comment,
            )
        )
        reviewed.append(annotation)

    image.annotation_revision = new_revision
    _task_after_review(db, image, rejected=rejected)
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
    for annotation in reviewed:
        db.refresh(annotation)
    return reviewed
