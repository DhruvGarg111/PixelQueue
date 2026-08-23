"""uploads: trusted object keys, original filename metadata, unique keys

Revision ID: 20260623_0004
Revises: 20260623_0003
Create Date: 2026-06-23

Presigned object keys are now server-generated UUIDs
(`projects/{project_id}/images/{uuid}`); the user-supplied filename is
kept only as untrusted display metadata in `original_filename` and is
never part of a storage path. A unique index on `object_key` makes
duplicate commits idempotent (the existing image/task is returned).

Downgrade drops the column and the unique index. Existing rows keep
their (already trusted) object keys.
"""

from alembic import op

revision = "20260623_0004"
down_revision = "20260623_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE images ADD COLUMN IF NOT EXISTS original_filename VARCHAR(255);")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_images_object_key ON images (object_key);")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_images_object_key;")
    op.execute("ALTER TABLE images DROP COLUMN IF EXISTS original_filename;")
