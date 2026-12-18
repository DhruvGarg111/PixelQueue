"""annotation revision history and auto-label base revision

Revision ID: 20260623_0003
Revises: add_oauth_provider
Create Date: 2026-06-23

What this migration does:

1. Indexes annotations on (image_id, revision) so current-revision
   queries and revision-history walks stay fast.
2. Adds auto_label_jobs.base_revision so a finishing auto-label job can
   refuse to overwrite newer manual work (stale-result detection).
3. Copies recoverable `annotation_versions` history into the
   `annotations` table as revisioned rows. After this migration the
   `annotations` table itself is the history: rows are never deleted
   during a normal save, and the current set is identified by
   `annotation.revision = image.annotation_revision`.

Reversibility note: the copied rows are indistinguishable from rows
written later by the new save path, so `downgrade()` drops the index
and the base_revision column but intentionally KEEPS the copied rows
(they are valid history under the new model; the pre-migration save
path, if the code were reverted, would delete non-current rows on the
next save, returning the table to the old shape without data loss).

`annotation_versions` is intentionally kept in this revision for
verification (row counts and sampled history) and is dropped only by a
later migration after verification is complete.

Runbook (against a database copy of the previous schema/data before
applying to production):

    docker compose up -d postgres
    # restore a pg_dump copy into a scratch database
    alembic upgrade head
    # verify:
    SELECT count(*) FROM annotation_versions;
    SELECT count(*) FROM annotations;
    SELECT i.id, i.annotation_revision,
           count(*) FILTER (WHERE a.revision = i.annotation_revision) AS current_rows,
           count(*) AS total_rows
    FROM images i JOIN annotations a ON a.image_id = i.id
    GROUP BY i.id, i.annotation_revision
    ORDER BY total_rows DESC LIMIT 10;
    # every image with total_rows > current_rows has retained history.
"""

from alembic import op

revision = "20260623_0003"
down_revision = "add_oauth_provider"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE INDEX IF NOT EXISTS idx_annotations_image_revision ON annotations (image_id, revision);")
    op.execute("ALTER TABLE auto_label_jobs ADD COLUMN IF NOT EXISTS base_revision INTEGER;")
    op.execute(
        """
        UPDATE auto_label_jobs
        SET base_revision = images.annotation_revision
        FROM images
        WHERE auto_label_jobs.image_id = images.id
          AND auto_label_jobs.base_revision IS NULL
        """
    )
    op.execute(
        """
        INSERT INTO annotations (
            id, project_id, image_id, label, geometry_jsonb, source, status,
            confidence, created_by, updated_by, revision, created_at, updated_at
        )
        SELECT
            (md5(av.id::text || ':' || av.revision::text))::uuid,
            a.project_id,
            a.image_id,
            av.label,
            av.geometry_jsonb,
            av.source::text::annotation_source_enum,
            av.status::text::annotation_status_enum,
            a.confidence,
            av.changed_by,
            av.changed_by,
            av.revision,
            av.changed_at,
            av.changed_at
        FROM annotation_versions av
        JOIN annotations a ON a.id = av.annotation_id
        WHERE av.revision < a.revision
        ON CONFLICT (id) DO NOTHING
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS idx_annotations_image_revision;")
    op.execute("ALTER TABLE auto_label_jobs DROP COLUMN IF EXISTS base_revision;")
