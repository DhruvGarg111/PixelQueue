"""partial index for expired lease queries

Revision ID: 20260830_0008
Revises: 20260830_0007
"""

from alembic import op


revision = "20260830_0008"
down_revision = "20260830_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # PQ-21: The runner's expired-lease query filters on
    # status='running' + lease_expires_at. Add a partial index
    # to support this query efficiently.
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_job_queue_expired_lease
        ON job_queue(lease_expires_at)
        WHERE status = 'running';
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS idx_job_queue_expired_lease;")
