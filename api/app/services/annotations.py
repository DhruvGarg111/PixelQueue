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
from app.schemas.annotation import AnnotationWriteItem
from app.services.audit import write_audit_log
from app.services.events import record_project_event


class RevisionConflictError(Exception):
    """The write expected an older image revision than the server has."""

    def __init__(self, current_revision: int):
        super().__init__("revision mismatch")
        self.current_revision = current_revision


def _now() -> datetime:
    return datetime.now(timezone.utc)


def serialize_annotation_view(row: Annotation) -> dict:
    """Serialize an Annotation entity into a JSON-compatible dict matching AnnotationView."""
    return {
        "id": str(row.id),
        "project_id": str(row.project_id),
        "image_id": str(row.image_id),
        "label": row.label,
        "geometry": row.geometry_jsonb,
        "source": row.source.value if hasattr(row.source, "value") else str(row.source),
        "status": row.status.value if hasattr(row.status, "value") else str(row.status),
        "confidence": float(row.confidence) if row.confidence is not None else None,
        "revision": row.revision,
        "created_by": str(row.created_by) if row.created_by else None,
        "updated_by": str(row.updated_by) if row.updated_by else None,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


Authorize = Callable[..., ProjectMembership | None]


def _lock_image(db: Session, image_id) -> Image:
    image = db.query(Image).filter(Image.id == image_id).with_for_update().one_or_none()
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="image not found")
    return image


def _task_after_save(
    db: Session,
    image_id,
    actor: User,
    *,
    has_annotations: bool,
    no_objects: bool = False,
) -> None:
    task = db.query(Task).filter(Task.image_id == image_id).one_or_none()
    if not task:
        return
    # PQ-21: Saving an empty draft leaves the task in_progress so it does not enter review unreviewable.
    # Only a submission with annotations OR an explicit no-objects declaration moves to in_review.
    if has_annotations or no_objects:
        task.status = TaskStatus.in_review
    else:
        task.status = TaskStatus.in_progress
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
    no_objects: bool = False,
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
    _task_after_save(
        db,
        image.id,
        actor,
        has_annotations=len(inserted) > 0,
        no_objects=no_objects,
    )
    action_name = "task_no_objects_declared" if (len(inserted) == 0 and no_objects) else "annotations_saved"
    write_audit_log(
        db,
        actor_id=actor.id,
        project_id=image.project_id,
        entity_type="annotation_bundle",
        entity_id=image.id,
        action=action_name,
        payload={"revision": new_revision, "count": len(inserted), "no_objects": no_objects},
    )
    record_project_event(
        db,
        image.project_id,
        action_name,
        {"image_id": str(image.id), "revision": new_revision, "count": len(inserted), "no_objects": no_objects},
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
        job.result_jsonb = {
            **(job.result_jsonb or {}),
            "applied": False,
            "stale": True,
            "current_revision": int(image.annotation_revision),
        }
        job.finished_at = _now()
        return job, False

    new_revision = int(image.annotation_revision) + 1
    actor_id = getattr(job, "requested_by", None) or image.uploaded_by
    inserted: list[Annotation] = []

    # Preserve any existing annotations from the base revision so auto-label
    # supplements user work rather than silently destroying it.
    existing_rows = (
        db.query(Annotation)
        .filter(
            Annotation.image_id == image.id,
            Annotation.revision == image.annotation_revision,
        )
        .all()
    )
    for current in existing_rows:
        annotation_id = uuid4()
        annotation = Annotation(
            id=annotation_id,
            project_id=image.project_id,
            image_id=image.id,
            label=current.label,
            geometry_jsonb=current.geometry_jsonb,
            source=current.source,
            status=current.status,
            confidence=current.confidence,
            created_by=current.created_by,
            updated_by=current.updated_by,
            revision=new_revision,
            created_at=current.created_at,
            updated_at=current.updated_at,
        )
        db.add(annotation)
        inserted.append(annotation)

    for pred in items:
        # Model output is untrusted input too. Validate geometry/label/confidence
        # with the same bounds as manual writes before creating any rows. Skip
        # individual invalid predictions rather than failing the whole job.
        try:
            validated = AnnotationWriteItem.model_validate(
                {
                    "label": pred.get("label", "object"),
                    "geometry": pred.get("geometry"),
                    "source": "auto",
                    "status": "draft",
                    "confidence": pred.get("confidence", 0.0),
                }
            )
        except Exception:
            continue
        annotation_id = uuid4()
        annotation = Annotation(
            id=annotation_id,
            project_id=image.project_id,
            image_id=image.id,
            label=validated.label,
            geometry_jsonb=validated.geometry.model_dump(mode="json"),
            source=AnnotationSource.auto,
            status=AnnotationStatus.draft,
            confidence=validated.confidence,
            created_by=actor_id,
            updated_by=actor_id,
            revision=new_revision,
        )
        db.add(annotation)
        inserted.append(annotation)

    image.annotation_revision = new_revision
    task = db.query(Task).filter(Task.image_id == image.id).one_or_none()
    if task:
        # An empty inference result is not a reviewer submission. Keep the
        # task available for an explicit no-objects declaration instead of
        # creating an unreviewable in_review task.
        task.status = TaskStatus.in_review if inserted else TaskStatus.in_progress
    write_audit_log(
        db,
        actor_id=actor_id,
        project_id=image.project_id,
        entity_type="auto_label_job",
        entity_id=job.id,
        action="auto_label_applied",
        payload={"revision": new_revision, "count": len(inserted), "requested_by": str(actor_id)},
    )
    job.status = JobStatus.completed
    job.result_jsonb = {
        **(job.result_jsonb or {}),
        "applied": True,
        "stale": False,
        "count": len(inserted),
        "revision": new_revision,
        "annotations": [serialize_annotation_view(a) for a in inserted],
    }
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
    record_project_event(
        db,
        annotation.project_id,
        "annotation_reviewed",
        {
            "annotation_id": str(annotation.id),
            "action": action,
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
    record_project_event(
        db,
        project_id,
        "annotations_bulk_reviewed",
        {
            "image_id": str(image_id),
            "revision": image.annotation_revision,
            "count": len(reviewed),
            "annotation_ids": [str(a.id) for a in reviewed],
        },
    )
    db.commit()
    for annotation in reviewed:
        db.refresh(annotation)
    return reviewed


def review_task(
    db: Session,
    *,
    task_id,
    action: str,
    comment: str | None,
    actor: User,
    authorize: Authorize,
) -> Task:
    """Review a task directly (e.g. for no-objects negative submissions) (PQ-21).

    PQ-09: Never advance a revision without creating a complete snapshot.
    Current annotation rows are copied into the new revision so that
    approving/rejecting a task does not make existing annotations disappear.
    """
    task = db.query(Task).filter(Task.id == task_id).with_for_update().one_or_none()
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="task not found")
    authorize(task.project_id, min_role=ProjectRole.reviewer)

    if action not in {"approve", "reject"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid review action")

    image = _lock_image(db, task.image_id)

    # PQ-09: Copy current annotations into the new revision to avoid data loss.
    current_rows = (
        db.query(Annotation)
        .filter(
            Annotation.image_id == image.id,
            Annotation.revision == image.annotation_revision,
        )
        .all()
    )
    if action == "approve":
        # Direct task approval is reserved for an explicit no-objects
        # submission. Non-empty bundles must be reviewed annotation by
        # annotation so draft data cannot silently disappear from exports.
        if task.status != TaskStatus.in_review or current_rows:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="only an in-review no-objects task can be approved directly",
            )
        task.status = TaskStatus.done
    else:
        task.status = TaskStatus.in_progress
        task.assigned_to = None

    new_revision = int(image.annotation_revision) + 1
    _copy_current_annotation_rows(
        db,
        image=image,
        revision=new_revision,
        current_rows=current_rows,
        actor=actor,
        status_overrides={},
    )

    image.annotation_revision = new_revision

    write_audit_log(
        db,
        actor_id=actor.id,
        project_id=task.project_id,
        entity_type="task",
        entity_id=task.id,
        action=f"task_{action}",
        payload={"comment": comment, "revision": image.annotation_revision},
    )
    record_project_event(
        db,
        task.project_id,
        f"task_{action}",
        {"task_id": str(task.id), "image_id": str(image.id), "status": task.status.value},
    )
    db.commit()
    db.refresh(task)
    return task
