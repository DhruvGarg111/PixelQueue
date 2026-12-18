import io
from unittest.mock import MagicMock
from uuid import uuid4

from scripts.prepare_dataset import main


def test_prepare_dataset_cleans_stale_files_and_respects_revision(monkeypatch, tmp_path):
    """PQ-16: prepare_dataset outputs only current-revision annotations and removes stale files."""
    monkeypatch.setattr("scripts.prepare_dataset.ROOT", tmp_path)
    tmp_out = tmp_path / "custom-output"

    img1_id = uuid4()
    img2_id = uuid4()

    mock_db = MagicMock()
    # First run: both img1 and img2 present
    run1_rows = [
        {
            "image_id": img1_id,
            "project_id": uuid4(),
            "object_key": f"projects/p1/images/{img1_id}.png",
            "mime_type": "image/png",
            "width": 640,
            "height": 480,
            "annotation_revision": 1,
            "annotation_id": uuid4(),
            "label": "car",
            "geometry_jsonb": {"type": "bbox", "x": 0.1, "y": 0.1, "w": 0.5, "h": 0.5},
        },
        {
            "image_id": img2_id,
            "project_id": uuid4(),
            "object_key": f"projects/p1/images/{img2_id}.jpg",
            "mime_type": "image/jpeg",
            "width": 640,
            "height": 480,
            "annotation_revision": 1,
            "annotation_id": uuid4(),
            "label": "pedestrian",
            "geometry_jsonb": {"type": "bbox", "x": 0.2, "y": 0.2, "w": 0.3, "h": 0.3},
        },
    ]

    mock_db.execute.return_value.mappings.return_value.all.return_value = run1_rows

    mock_storage = MagicMock()
    mock_storage.open_read.side_effect = lambda key: io.BytesIO(b"fake image bytes")

    monkeypatch.setattr("scripts.prepare_dataset.SessionLocal", lambda: mock_db)
    monkeypatch.setattr("scripts.prepare_dataset.get_storage_backend", lambda: mock_storage)
    monkeypatch.setattr(
        "sys.argv",
        ["prepare_dataset.py", "--output-dir", str(tmp_out), "--val-ratio", "0.5"],
    )

    # First run
    main()

    # Verify both images exist somewhere in train or val
    found_img1 = list(tmp_out.glob(f"images/*/{img1_id}.png"))
    found_img2 = list(tmp_out.glob(f"images/*/{img2_id}.jpg"))
    assert len(found_img1) == 1
    assert len(found_img2) == 1

    # Second run: img2 was deleted/unapproved, only img1 remains
    run2_rows = [run1_rows[0]]
    mock_db.execute.return_value.mappings.return_value.all.return_value = run2_rows
    mock_storage.open_read.side_effect = lambda key: io.BytesIO(b"fake image bytes")

    main()

    # img2 MUST be gone from the output directory
    found_img1_after = list(tmp_out.glob(f"images/*/{img1_id}.png"))
    found_img2_after = list(tmp_out.glob(f"images/*/{img2_id}.jpg"))
    found_lbl2_after = list(tmp_out.glob(f"labels/*/{img2_id}.txt"))

    assert len(found_img1_after) == 1
    assert len(found_img2_after) == 0
    assert len(found_lbl2_after) == 0

    assert (tmp_path / "tmp" / "prepared_dataset.json").read_bytes() == (tmp_out / "summary.json").read_bytes()


def test_prepare_dataset_keeps_completed_negative_images(monkeypatch, tmp_path):
    """Completed no-object tasks remain useful negative training samples."""
    monkeypatch.setattr("scripts.prepare_dataset.ROOT", tmp_path)
    tmp_out = tmp_path / "custom-output"
    image_id = uuid4()
    mock_db = MagicMock()
    mock_db.execute.return_value.mappings.return_value.all.return_value = [
        {
            "image_id": image_id,
            "project_id": uuid4(),
            "object_key": f"projects/p1/images/{image_id}.png",
            "mime_type": "image/png",
            "width": 32,
            "height": 24,
            "annotation_revision": 2,
            "annotation_id": None,
            "label": None,
            "geometry_jsonb": None,
        }
    ]
    mock_storage = MagicMock()
    mock_storage.open_read.return_value = io.BytesIO(b"fake image bytes")

    monkeypatch.setattr("scripts.prepare_dataset.SessionLocal", lambda: mock_db)
    monkeypatch.setattr("scripts.prepare_dataset.get_storage_backend", lambda: mock_storage)
    monkeypatch.setattr(
        "sys.argv",
        ["prepare_dataset.py", "--output-dir", str(tmp_out), "--val-ratio", "0.5"],
    )

    main()
    image_files = list((tmp_out / "images").glob("*/*.png"))
    label_files = list((tmp_out / "labels").glob("*/*.txt"))
    assert len(image_files) == 1
    assert len(label_files) == 1
    assert label_files[0].read_text(encoding="utf-8") == ""
    summary = (tmp_out / "summary.json").read_text(encoding="utf-8")
    assert '"approved_annotations": 0' in summary
