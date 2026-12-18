"""enforce task, model, and auto-label job uniqueness

Revision ID: 20260902_0009
Revises: 20260830_0008
"""

from alembic import op
from sqlalchemy import text


revision = "20260902_0009"
down_revision = "20260830_0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Never silently discard a task row while repairing the uniqueness
    # invariant. A task carries workflow state (status, assignee, due date,
    # and progress), and choosing one duplicate row would irreversibly lose
    # that state. Require an operator to reconcile the rows explicitly before
    # this migration can proceed.
    conn = op.get_bind()
    duplicates = conn.execute(
        text(
            """
            SELECT image_id, COUNT(*) AS task_count
            FROM tasks
            GROUP BY image_id
            HAVING COUNT(*) > 1
            LIMIT 5;
            """
        )
    ).fetchall()
    if duplicates:
        sample = ", ".join(f"{row[0]} ({row[1]} tasks)" for row in duplicates)
        raise RuntimeError(
            "Preflight check failed: tasks table contains multiple rows for an image "
            f"({sample}). Refusing to delete duplicate tasks because workflow state "
            "(status, assignee, due date, or progress) may be lost. Reconcile the "
            "duplicate task rows manually, then rerun the migration."
        )

    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_task_image ON tasks(image_id);")

    # Keep the newest pending auto-label request. Completed/stale jobs remain
    # available for audit and do not participate in the uniqueness rule.
    op.execute(
        """
        WITH ranked AS (
            SELECT id,
                   ROW_NUMBER() OVER (
                       PARTITION BY image_id, base_revision
                       ORDER BY created_at DESC, id DESC
                   ) AS position
            FROM auto_label_jobs
            WHERE status IN ('queued', 'running')
        )
        UPDATE auto_label_jobs AS jobs
        SET status = 'failed',
            error_text = 'superseded by a newer auto-label request',
            finished_at = NOW()
        FROM ranked
        WHERE jobs.id = ranked.id
          AND ranked.position > 1;
        """
    )
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_auto_label_jobs_pending_image_revision
        ON auto_label_jobs(image_id, base_revision)
        WHERE status IN ('queued', 'running');
        """
    )

    # There should be exactly one active model. Keep the most recently
    # registered active model when repairing pre-existing data.
    op.execute(
        """
        WITH ranked AS (
            SELECT id,
                   ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS position
            FROM ml_models
            WHERE is_active = TRUE
        )
        UPDATE ml_models AS models
        SET is_active = FALSE
        FROM ranked
        WHERE models.id = ranked.id
          AND ranked.position > 1;
        """
    )
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_ml_models_one_active
        ON ml_models(is_active)
        WHERE is_active = TRUE;
        """
    )
    op.execute(
        """
        ALTER TABLE auto_label_jobs
        ADD COLUMN IF NOT EXISTS requested_by UUID NULL
        REFERENCES users(id) ON DELETE SET NULL;
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_ml_models_one_active;")
    op.execute("DROP INDEX IF EXISTS uq_auto_label_jobs_pending_image_revision;")
    op.execute("DROP INDEX IF EXISTS uq_task_image;")
    op.execute("ALTER TABLE auto_label_jobs DROP COLUMN IF EXISTS requested_by;")
