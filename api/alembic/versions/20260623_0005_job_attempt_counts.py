"""job attempt counts for status transitions

Revision ID: 20260623_0005
Revises: 20260623_0004
Create Date: 2026-06-23

Tracks how many times a Celery task attempted a job, so retry behavior
is visible alongside started/finished timestamps and error categories.

Downgrade drops the columns.
"""

from alembic import op

revision = "20260623_0005"
down_revision = "20260623_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE auto_label_jobs ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0;")
    op.execute("ALTER TABLE export_jobs ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0;")


def downgrade() -> None:
    op.execute("ALTER TABLE auto_label_jobs DROP COLUMN IF EXISTS attempt_count;")
    op.execute("ALTER TABLE export_jobs DROP COLUMN IF EXISTS attempt_count;")
