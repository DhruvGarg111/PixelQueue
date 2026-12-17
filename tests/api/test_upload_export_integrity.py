from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient

from app.api.deps import get_current_user, require_project_role
from app.db.session import get_db
from app.main import app
from app.models import UploadIntent
from app.services.image_validation import (
    decode_image_metadata,
    get_allowed_formats_from_config,
    ImageValidationError,
)
from worker.tasks.export import _build_coco_json, _extension_for_mime, _fetch_image_and_annotation_rows


mock_user = MagicMock()
mock_user.id = uuid4()
mock_user.global_role.value = "admin"


def override_get_current_user():
    return mock_user


def override_require_project_role():
    return None


@pytest.fixture(autouse=True)
def setup_deps():
    app.dependency_overrides[get_current_user] = override_get_current_user
    app.dependency_overrides[require_project_role] = override_require_project_role
    yield
    app.dependency_overrides.pop(get_current_user, None)
    app.dependency_overrides.pop(require_project_role, None)
    app.dependency_overrides.pop(get_db, None)


# -------------------------------------------------------------
# PQ-13: Export extensions derived from trusted mime_type
# -------------------------------------------------------------

def test_extension_for_mime_derives_correct_extension():
    assert _extension_for_mime("image/png", "projects/p1/images/key1") == ".png"
    assert _extension_for_mime("image/webp", "projects/p1/images/key2") == ".webp"
    assert _extension_for_mime("image/jpeg", "projects/p1/images/key3") == ".jpg"
    assert _extension_for_mime("image/jpg", "projects/p1/images/key4") == ".jpg"


def test_extension_for_mime_raises_for_unknown_format():
    with pytest.raises(ValueError, match="unsupported or unidentifiable"):
        _extension_for_mime(None, "projects/p1/images/unknown_key_no_suffix")


def test_coco_json_uses_matching_mime_extension():
    image_id = uuid4()
    image_rows = [
        {
            "image_id": image_id,
            "object_key": f"projects/p1/images/{image_id}",
            "mime_type": "image/png",
            "width": 800,
            "height": 600,
        }
    ]
    ann_rows = [
        {
            "id": uuid4(),
            "image_id": image_id,
            "label": "car",
            "geometry_jsonb": {"type": "bbox", "x": 0.1, "y": 0.1, "w": 0.5, "h": 0.5},
        }
    ]
    coco = _build_coco_json(image_rows, ann_rows, {str(image_id): image_rows[0]}, {"car": 1})
    assert coco["images"][0]["file_name"] == f"{image_id}.png"


# -------------------------------------------------------------
# PQ-14: Format policy mapping & validation
# -------------------------------------------------------------

def test_get_allowed_formats_from_config():
    policy = "image/png, image/jpeg, image/webp"
    formats = get_allowed_formats_from_config(policy)
    assert formats == {"PNG", "JPEG", "WEBP"}
    assert "BMP" not in formats
    assert "GIF" not in formats


def test_decode_image_metadata_rejects_disallowed_format_by_policy():
    # 1x1 BMP payload
    bmp_payload = (
        b"BM" + (58).to_bytes(4, "little") + (0).to_bytes(4, "little") + (54).to_bytes(4, "little")
        + (40).to_bytes(4, "little") + (1).to_bytes(4, "little") + (1).to_bytes(4, "little")
        + (1).to_bytes(2, "little") + (24).to_bytes(2, "little") + (0).to_bytes(4, "little")
        + (4).to_bytes(4, "little") + (2835).to_bytes(4, "little") + (2835).to_bytes(4, "little")
        + (0).to_bytes(4, "little") + (0).to_bytes(4, "little") + b"\xff\xff\xff\x00"
    )
    # Allowed formats only PNG and JPEG
    with pytest.raises(ImageValidationError, match="image format BMP is not supported"):
        decode_image_metadata(bmp_payload, allowed_formats={"PNG", "JPEG"})


# -------------------------------------------------------------
# PQ-15: Direct upload size fencing, intent expiry & orphan cleanup
# -------------------------------------------------------------

def test_commit_upload_rejects_oversized_and_cleans_storage():
    project_id = uuid4()
    object_key = f"projects/{project_id}/images/{uuid4()}"

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.one_or_none.return_value = None
    mock_db.query.return_value.filter.return_value.with_for_update.return_value.first.return_value = None
    app.dependency_overrides[get_db] = lambda: mock_db

    mock_storage = MagicMock()
    mock_storage.stat.return_value.size = 25 * 1024 * 1024  # 25 MB > 20 MB limit

    with patch("app.api.v1.images.get_storage_backend", return_value=mock_storage):
        client = TestClient(app)
        res = client.post(
            f"/api/v1/projects/{project_id}/images/commit-upload",
            json={"object_key": object_key, "original_filename": "big.png"},
        )
        assert res.status_code == 413
        # Storage object was deleted upon size violation
        mock_storage.delete.assert_called_once_with(object_key)


def test_commit_upload_rejects_expired_intent_and_cleans_storage():
    project_id = uuid4()
    object_key = f"projects/{project_id}/images/{uuid4()}"

    expired_intent = UploadIntent(
        project_id=project_id,
        user_id=mock_user.id,
        object_key=object_key,
        content_type="image/png",
        max_bytes=20 * 1024 * 1024,
        expires_at=datetime.now(timezone.utc) - timedelta(seconds=10),
    )

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.one_or_none.return_value = None
    mock_db.query.return_value.filter.return_value.with_for_update.return_value.first.return_value = expired_intent
    app.dependency_overrides[get_db] = lambda: mock_db

    mock_storage = MagicMock()
    with patch("app.api.v1.images.get_storage_backend", return_value=mock_storage):
        client = TestClient(app)
        res = client.post(
            f"/api/v1/projects/{project_id}/images/commit-upload",
            json={"object_key": object_key, "original_filename": "expired.png"},
        )
        assert res.status_code == 400
        assert "expired" in res.json()["detail"]
        mock_storage.delete.assert_called_once_with(object_key)


def test_commit_upload_rejects_other_user_intent():
    project_id = uuid4()
    object_key = f"projects/{project_id}/images/{uuid4()}"

    other_user_intent = UploadIntent(
        project_id=project_id,
        user_id=uuid4(),  # Different user
        object_key=object_key,
        content_type="image/png",
        max_bytes=20 * 1024 * 1024,
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
    )

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.one_or_none.return_value = None
    mock_db.query.return_value.filter.return_value.first.return_value = other_user_intent
    app.dependency_overrides[get_db] = lambda: mock_db

    client = TestClient(app)
    res = client.post(
        f"/api/v1/projects/{project_id}/images/commit-upload",
        json={"object_key": object_key, "original_filename": "stolen.png"},
    )
    assert res.status_code == 403


# -------------------------------------------------------------
# PQ-18: Export single snapshot query
# -------------------------------------------------------------

def test_fetch_export_snapshot_executes_single_joined_query():
    project_id = str(uuid4())
    mock_db = MagicMock()

    img1_id = uuid4()
    ann1_id = uuid4()
    ann2_id = uuid4()

    mock_rows = [
        {
            "image_id": img1_id,
            "object_key": f"projects/{project_id}/images/{img1_id}",
            "mime_type": "image/png",
            "width": 640,
            "height": 480,
            "annotation_revision": 2,
            "id": ann1_id,
            "label": "cat",
            "geometry_jsonb": {"type": "bbox", "x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2},
        },
        {
            "image_id": img1_id,
            "object_key": f"projects/{project_id}/images/{img1_id}",
            "mime_type": "image/png",
            "width": 640,
            "height": 480,
            "annotation_revision": 2,
            "id": ann2_id,
            "label": "dog",
            "geometry_jsonb": {"type": "bbox", "x": 0.4, "y": 0.4, "w": 0.2, "h": 0.2},
        },
    ]

    mock_db.execute.return_value.mappings.return_value.all.return_value = mock_rows

    image_rows, ann_rows = _fetch_image_and_annotation_rows(mock_db, project_id)

    # Single SQL execution
    assert mock_db.execute.call_count == 1
    # Check SQL joins on revision
    sql_text = str(mock_db.execute.call_args[0][0])
    assert "a.revision = i.annotation_revision" in sql_text
    assert "a.status = 'approved'" in sql_text

    # Result structure
    assert len(image_rows) == 1
    assert image_rows[0]["image_id"] == img1_id
    assert len(ann_rows) == 2


# -------------------------------------------------------------
# PQ-32: COCO (1-based) vs YOLO (0-based) Category Mapping
# -------------------------------------------------------------

def test_category_mapping_yolo_zero_based_coco_one_based():
    labels = ["cat", "dog", "zebra"]
    yolo_category_map = {label: idx for idx, label in enumerate(labels)}
    coco_category_map = {label: idx + 1 for idx, label in enumerate(labels)}

    assert yolo_category_map["cat"] == 0
    assert yolo_category_map["dog"] == 1
    assert yolo_category_map["zebra"] == 2

    assert coco_category_map["cat"] == 1
    assert coco_category_map["dog"] == 2
    assert coco_category_map["zebra"] == 3

    img_id = uuid4()
    image_rows = [{"image_id": img_id, "object_key": "k", "mime_type": "image/png", "width": 100, "height": 100}]
    ann_rows = [
        {"id": uuid4(), "image_id": img_id, "label": "cat", "geometry_jsonb": {"type": "bbox", "x": 0, "y": 0, "w": 0.5, "h": 0.5}},
        {"id": uuid4(), "image_id": img_id, "label": "dog", "geometry_jsonb": {"type": "bbox", "x": 0.5, "y": 0.5, "w": 0.5, "h": 0.5}},
    ]
    coco = _build_coco_json(image_rows, ann_rows, {str(img_id): image_rows[0]}, coco_category_map)

    # Categories have 1-based IDs
    cat_ids = {c["id"] for c in coco["categories"]}
    assert 0 not in cat_ids
    assert cat_ids == {1, 2, 3}

    # Annotations reference valid categories
    ann_cat_ids = {a["category_id"] for a in coco["annotations"]}
    assert ann_cat_ids.issubset(cat_ids)
    assert ann_cat_ids == {1, 2}

