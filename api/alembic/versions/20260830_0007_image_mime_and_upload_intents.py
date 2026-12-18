"""image mime_type and upload_intents table

Revision ID: 20260830_0007
Revises: 20260830_0006
"""

from alembic import op


revision = "20260830_0007"
down_revision = "20260830_0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE images ADD COLUMN IF NOT EXISTS mime_type VARCHAR(64);")
    # PQ-11: Previously this UPDATE guessed MIME types from filename extensions,
    # but extensions are untrusted metadata. Leave unverified MIME values as
    # NULL — the export pipeline and commit-upload path inspect actual bytes.
    # Existing rows committed through the validated upload path already have
    # correct mime_type set from byte inspection at commit time.
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS upload_intents (
            id UUID PRIMARY KEY,
            project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            object_key VARCHAR(512) NOT NULL UNIQUE,
            content_type VARCHAR(128) NOT NULL,
            max_bytes BIGINT NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS idx_upload_intents_key ON upload_intents(object_key);")
    op.execute("CREATE INDEX IF NOT EXISTS idx_upload_intents_expires ON upload_intents(expires_at);")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS upload_intents;")
    op.execute("ALTER TABLE images DROP COLUMN IF EXISTS mime_type;")
