# Annotations & concurrency

## Storage model

Annotations are rows in `annotations` with a `revision` column; `images.annotation_revision` marks the current revision of an image.

The **current set** is exactly:

```sql
SELECT * FROM annotations
WHERE image_id = :image_id
  AND revision = (SELECT annotation_revision FROM images WHERE id = :image_id);
```

Every save inserts a **complete new set** at `current + 1` and advances the image revision. Old rows are never deleted during a normal save, so the table itself is the history. `annotation_versions` (an older parallel history table) is still written for verification and is scheduled for removal once counts and sampled history are verified.

Migration `20260623_0003` copied recoverable `annotation_versions` history into revisioned annotation rows (deterministic ids, `ON CONFLICT DO NOTHING`, re-runnable) and added `(image_id, revision)` indexing plus `auto_label_jobs.base_revision`.

## Writes

All annotation mutations go through `api/app/services/annotations.py`:

1. Lock the image row `FOR UPDATE`.
2. Authorize the actor against `image.project_id` (hierarchy: annotator ≤ reviewer ≤ admin).
3. Compare `expected_revision` with `image.annotation_revision` — mismatch raises `RevisionConflictError` → HTTP 409 `{"message": "revision mismatch", "current_revision": N}`.
4. Insert a complete new set at `current + 1` (manual saves, reviews, and auto-label through `apply_auto_label_revision`).
5. Advance `image.annotation_revision`, transition the task (save → `in_review`; review → `done` / `in_progress`+unassign / `in_review`).
6. Write one audit record, commit; routes append a project event outbox row
   and keep Redis as a low-latency fan-out adapter during migration.

Two simultaneous saves produce one success and one 409. Reviews only apply to rows at the image's current revision; reviewing an outdated annotation returns 409, and an outdated bulk review rolls back atomically.

Manual saves cannot approve or reject work: the service records every manually saved row as `draft`. Review endpoints are the only way to change review status.

## Auto-label stale detection

Auto-label jobs record `base_revision` (the image revision when queued). When inference finishes, the worker locks the image and applies predictions *only if the revision is unchanged*; otherwise the job is marked completed with `result_jsonb.applied=false, stale=true` and manual work is preserved. Delivered completed jobs are idempotent.

## Client autosave behavior

The frontend autosave hook (`useAnnotationAutosave`) guarantees:

- at most one save request in flight per image;
- edits during a request trigger exactly one follow-up save using the returned revision;
- timers cancel when the task changes, but an accepted server mutation is never abandoned;
- responses for a previous image are ignored;
- pending edits flush before loading the next image and on unmount;
- `clearLocalDraft()` runs before the unmount guard in `performSave`, so
  successful unmount saves always clear localStorage drafts (preventing orphaned
  dirty drafts from triggering false recovery prompts on revisit).

On HTTP 409 the local draft is preserved: the page shows a conflict banner with **Reload** (discard local, re-apply server snapshot) and **Replace** (overwrite at the reported revision). Local work is never discarded automatically.

### Draft conflict surfacing

When loading a task, `useAnnotationTask` checks for a localStorage draft. If a
draft exists with a stale revision (lower than the server's current revision),
it is surfaced with `isConflict: true` and the server's `serverRevision`,
enabling the UI to display a conflict resolution dialog (restore stale draft,
discard it, or merge). Previously, stale drafts were silently discarded.

## Upload hardening

Uploads are validated from bytes during commit:

- object key is a server UUID: `projects/{project_id}/images/{uuid}` (filename kept only as `original_filename` display metadata);
- `HEAD` size limit (`MAX_IMAGE_BYTES`);
- magic-byte inspection (PNG/JPEG/GIF/BMP/TIFF/WEBP);
- Pillow decode with limits: max side 12,000 px, max 40M pixels, max 200 frames — decompression bombs rejected with 422;
- width/height derived server-side, sha256 checksum stored;
- `object_key` is unique; duplicate commits return the existing image/task.

For local storage uploads, the `Content-Length` header is validated before
streaming to disk. Oversized requests are rejected early with HTTP 413,
preventing unnecessary disk I/O from malicious or erroneous payloads.

The same limits are used by the worker when decoding images for auto-labeling.

## No-objects workflow (negative samples)

For negative training images (e.g. background images without any target objects):
- Annotators can declare "No Objects" via the ActionBar button or `PUT .../annotations` with `{ expected_revision, annotations: [], no_objects: true }`.
- This advances the image annotation revision, transitions the task to `in_review`, and records `task_no_objects_declared`.
- In the Review queue, images with zero annotations present task-level **Approve task** and **Reject task** controls (`POST /api/v1/tasks/{task_id}/review`).
- Approving marks the task `done` and captures a complete revision snapshot without dropping existing state; rejecting returns the task to `in_progress` with unassignment.

## Upload intent contracts and abandoned cleanup

Pre-signed uploads create a durable `UploadIntent` record specifying:
- `object_key`, `content_type`, and `max_bytes` contract limit.
- `expires_at` timestamp.
- Commit validation checks actual object size against the intent's recorded `max_bytes`.
- Expired intents and orphaned storage objects are automatically purged periodically by both Celery beat and the compact database runner.
