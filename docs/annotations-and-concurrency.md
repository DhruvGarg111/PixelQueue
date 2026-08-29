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
6. Write one audit record, commit; routes publish a best-effort event after the commit.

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
- pending edits flush before loading the next image and on unmount.

On HTTP 409 the local draft is preserved: the page shows a conflict banner with **Reload** (discard local, re-apply server snapshot) and **Replace** (overwrite at the reported revision). Local work is never discarded automatically.

## Upload hardening

Uploads are validated from bytes during commit:

- object key is a server UUID: `projects/{project_id}/images/{uuid}` (filename kept only as `original_filename` display metadata);
- `HEAD` size limit (`MAX_IMAGE_BYTES`);
- magic-byte inspection (PNG/JPEG/GIF/BMP/TIFF/WEBP);
- Pillow decode with limits: max side 12,000 px, max 40M pixels, max 200 frames — decompression bombs rejected with 422;
- width/height derived server-side, sha256 checksum stored;
- `object_key` is unique; duplicate commits return the existing image/task.

The same limits are used by the worker when decoding images for auto-labeling.
