"""durable job queue and project event outbox

Revision ID: 20260830_0006
Revises: 20260623_0005
"""

from alembic import op


revision = "20260830_0006"
down_revision = "20260623_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'job_queue_status_enum') THEN
                CREATE TYPE job_queue_status_enum AS ENUM ('queued','running','completed','failed');
            END IF;
        END$$;
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS job_queue (
            id UUID PRIMARY KEY,
            kind VARCHAR(32) NOT NULL,
            project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            payload_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
            status job_queue_status_enum NOT NULL DEFAULT 'queued',
            attempt_count INTEGER NOT NULL DEFAULT 0,
            available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            lease_owner VARCHAR(128) NULL,
            lease_expires_at TIMESTAMPTZ NULL,
            heartbeat_at TIMESTAMPTZ NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            started_at TIMESTAMPTZ NULL,
            finished_at TIMESTAMPTZ NULL,
            error_text TEXT NULL
        );
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS idx_job_queue_available ON job_queue(status, available_at, created_at);")
    op.execute("CREATE INDEX IF NOT EXISTS idx_job_queue_project ON job_queue(project_id, created_at DESC);")
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS project_events (
            id BIGSERIAL PRIMARY KEY,
            project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            event_name VARCHAR(64) NOT NULL,
            payload_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS idx_project_events_stream ON project_events(project_id, id);")
    op.execute("CREATE INDEX IF NOT EXISTS idx_project_events_retention ON project_events(created_at);")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS project_events;")
    op.execute("DROP TABLE IF EXISTS job_queue;")
    op.execute("DROP TYPE IF EXISTS job_queue_status_enum;")
