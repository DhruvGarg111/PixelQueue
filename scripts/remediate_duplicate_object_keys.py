"""Operator remediation tool for duplicate image object_keys (PQ-26).

Analyzes the database for duplicate `images.object_key` values, displays the
affected images and their referenced tasks/annotations, and optionally re-keys
duplicate records to make them unique prior to applying migration 0004.

Usage:
    python scripts/remediate_duplicate_object_keys.py [--dry-run | --apply]
"""

import argparse
import sys
from pathlib import Path

from sqlalchemy import create_engine, text

# Allow the operator tool to run directly from a source checkout without
# requiring the API package to be installed into the active interpreter.
ROOT = Path(__file__).resolve().parents[1]
API_ROOT = ROOT / "api"
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from app.core.config import get_settings  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description="Remediate duplicate object_keys in images table")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="Apply re-keying to duplicate records")
    mode.add_argument("--dry-run", action="store_true", help="Inspect duplicates without changing the database")
    args = parser.parse_args()

    settings = get_settings()
    engine = create_engine(settings.database_url)

    with engine.connect() as conn:
        dup_query = text(
            """
            SELECT object_key, COUNT(*) as cnt
            FROM images
            GROUP BY object_key
            HAVING COUNT(*) > 1
            ORDER BY cnt DESC;
            """
        )
        duplicates = conn.execute(dup_query).fetchall()

        if not duplicates:
            print("[remediate] No duplicate object_keys found in images table.")
            return 0

        print(f"[remediate] Found {len(duplicates)} object_key(s) with duplicate image records:")
        for key, count in duplicates:
            print(f"  - Key: '{key}' ({count} rows)")
            details = conn.execute(
                text(
                    """
                    SELECT i.id, i.project_id, i.created_at,
                           (SELECT COUNT(*) FROM annotations a WHERE a.image_id = i.id) as ann_count,
                           (SELECT COUNT(*) FROM tasks t WHERE t.image_id = i.id) as task_count
                    FROM images i
                    WHERE i.object_key = :key
                    ORDER BY i.created_at ASC;
                    """
                ),
                {"key": key},
            ).fetchall()

            for img_id, proj_id, created, ann_cnt, task_cnt in details:
                print(f"      Image ID: {img_id} (created: {created}, annotations: {ann_cnt}, tasks: {task_cnt})")

        if not args.apply:
            print("\n[remediate] Dry run only. Pass --apply to re-key duplicate rows safely (keeps oldest record as primary).")
            return 0

        print("\n[remediate] Applying safe re-keying to duplicates (keeping oldest record unchanged)...")
        from app.storage import get_storage_backend
        backend = get_storage_backend()

        # The duplicate inspection query starts an implicit SQLAlchemy
        # transaction. End it before opening the write transaction; otherwise
        # SQLAlchemy 2.x raises "transaction already begun" here.
        conn.commit()
        with conn.begin():
            for key, count in duplicates:
                images = conn.execute(
                    text("SELECT id FROM images WHERE object_key = :key ORDER BY created_at ASC;"),
                    {"key": key},
                ).fetchall()
                # Keep the first/oldest unchanged; append '-dup-<id>' to subsequent ones
                for img_row in images[1:]:
                    img_id = img_row[0]
                    new_key = f"{key}-dup-{img_id}"

                    # PQ-10: Copy the storage object BEFORE updating the DB row
                    # so the new key points to a real object.
                    try:
                        with backend.open_read(key) as src_stream:
                            # Read into memory for the copy (images are bounded by max_image_bytes)
                            data = src_stream.read()
                        import io
                        backend.put_stream(
                            new_key,
                            io.BytesIO(data),
                            content_type="application/octet-stream",
                            length=len(data),
                        )
                        # Verify the copy
                        copy_stat = backend.stat(new_key)
                        if copy_stat.size != len(data):
                            raise RuntimeError(
                                f"Copy verification failed for {new_key}: "
                                f"expected {len(data)} bytes, got {copy_stat.size}"
                            )
                    except Exception as copy_err:
                        print(f"  ERROR: Failed to copy storage object '{key}' -> '{new_key}': {copy_err}")
                        print(f"  Skipping image {img_id} to avoid data loss.")
                        continue

                    conn.execute(
                        text("UPDATE images SET object_key = :new_key WHERE id = :id;"),
                        {"new_key": new_key, "id": img_id},
                    )
                    print(f"  Copied and updated image {img_id}: '{key}' -> '{new_key}'")

        print("[remediate] Successfully resolved duplicate object_keys.")
        return 0


if __name__ == "__main__":
    sys.exit(main())
