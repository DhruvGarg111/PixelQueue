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
from sqlalchemy import text

revision = "20260623_0004"
down_revision = "20260623_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    # PQ-26: Preflight check for duplicate object_keys before creating unique index
    duplicates = conn.execute(
        text(
            """
            SELECT object_key, COUNT(*) as count
            FROM images
            GROUP BY object_key
            HAVING COUNT(*) > 1
            LIMIT 5;
            """
        )
    ).fetchall()

    if duplicates:
        sample_str = ", ".join(f"'{row[0]}' ({row[1]} occurrences)" for row in duplicates)
        raise RuntimeError(
            f"Preflight check failed: images table contains duplicate object_key values ({sample_str}). "
            "Cannot create unique index 'uq_images_object_key' without risk of data loss. "
            "To remediate, run the operator script `python scripts/remediate_duplicate_object_keys.py` "
            "to inspect and resolve duplicates before upgrading."
        )

    op.execute("ALTER TABLE images ADD COLUMN IF NOT EXISTS original_filename VARCHAR(255);")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_images_object_key ON images (object_key);")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_images_object_key;")
    op.execute("ALTER TABLE images DROP COLUMN IF EXISTS original_filename;")
