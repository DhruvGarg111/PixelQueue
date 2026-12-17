from unittest.mock import MagicMock, patch
import pytest
from pydantic import ValidationError

from app.core.config import Settings


# -------------------------------------------------------------
# PQ-25: Numeric Configuration Boundaries and Range Validation
# -------------------------------------------------------------

def test_config_numeric_settings_reject_negative_or_zero():
    """PQ-25: Negative and zero values are rejected for positive-only numeric settings."""
    # api_port: ge=1
    with pytest.raises(ValidationError):
        Settings(api_port=0)
    with pytest.raises(ValidationError):
        Settings(api_port=-1)

    # minio_presign_expiry_seconds: ge=1
    with pytest.raises(ValidationError):
        Settings(minio_presign_expiry_seconds=0)

    # max_image_bytes: ge=1024
    with pytest.raises(ValidationError):
        Settings(max_image_bytes=0)
    with pytest.raises(ValidationError):
        Settings(max_image_bytes=500)

    # jwt_access_token_minutes: ge=1
    with pytest.raises(ValidationError):
        Settings(jwt_access_token_minutes=0)

    # job_poll_interval_seconds: gt=0.0
    with pytest.raises(ValidationError):
        Settings(job_poll_interval_seconds=0.0)
    with pytest.raises(ValidationError):
        Settings(job_poll_interval_seconds=-0.5)

    # job_lease_seconds: ge=30
    with pytest.raises(ValidationError):
        Settings(job_lease_seconds=0)
    with pytest.raises(ValidationError):
        Settings(job_lease_seconds=29)

    # event_retention_days: ge=1
    with pytest.raises(ValidationError):
        Settings(event_retention_days=0)


def test_config_numeric_settings_reject_excessive_values():
    """PQ-25: Practical upper bounds are enforced for numeric settings."""
    # api_port: le=65535
    with pytest.raises(ValidationError):
        Settings(api_port=70000)

    # minio_presign_expiry_seconds: le=604800 (7 days)
    with pytest.raises(ValidationError):
        Settings(minio_presign_expiry_seconds=1_000_000)

    # max_image_bytes: le=1GB
    with pytest.raises(ValidationError):
        Settings(max_image_bytes=2 * 1024 * 1024 * 1024)

    # auto_label_max_predictions: le=500
    with pytest.raises(ValidationError):
        Settings(auto_label_max_predictions=1000)

    # job_poll_interval_seconds: le=3600.0
    with pytest.raises(ValidationError):
        Settings(job_poll_interval_seconds=4000.0)

    # job_lease_seconds: le=86400 (24 hours)
    with pytest.raises(ValidationError):
        Settings(job_lease_seconds=100_000)

    # event_retention_days: le=3650 (10 years)
    with pytest.raises(ValidationError):
        Settings(event_retention_days=5000)


def test_config_token_durations_cross_field_validation():
    """PQ-25: Refresh token lifetime must be greater than or equal to access token lifetime."""
    with pytest.raises(ValidationError, match="JWT_REFRESH_TOKEN_MINUTES must be greater than or equal to"):
        Settings(jwt_access_token_minutes=60, jwt_refresh_token_minutes=30)


def test_config_valid_boundary_values_accepted():
    """PQ-25: Valid boundary values pass validation."""
    s = Settings(
        api_port=1,
        minio_presign_expiry_seconds=1,
        max_image_bytes=1024,
        jwt_access_token_minutes=1,
        jwt_refresh_token_minutes=1,
        auto_label_max_predictions=1,
        job_poll_interval_seconds=0.01,
        job_lease_seconds=30,
        event_retention_days=1,
    )
    assert s.api_port == 1
    assert s.job_lease_seconds == 30
    assert s.max_image_bytes == 1024


# -------------------------------------------------------------
# PQ-26: Migration 0004 Preflight Duplicate Check
# -------------------------------------------------------------

def test_migration_0004_preflight_aborts_on_duplicate_object_keys():
    """PQ-26: Migration 0004 aborts with clear error message when duplicate object_keys exist."""
    import importlib.util
    spec = importlib.util.spec_from_file_location(
        "migration_0004",
        "api/alembic/versions/20260623_0004_upload_object_keys_and_original_name.py",
    )
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)

    mock_bind = MagicMock()
    # Simulate finding duplicate object_keys
    mock_bind.execute.return_value.fetchall.return_value = [("projects/1/images/dup.jpg", 3)]

    with patch("alembic.op.get_bind", return_value=mock_bind), \
         patch("alembic.op.execute") as mock_execute:
        with pytest.raises(RuntimeError, match="Preflight check failed: images table contains duplicate object_key values"):
            mig.upgrade()

        # CREATE UNIQUE INDEX should NOT have been executed!
        mock_execute.assert_not_called()


def test_migration_0004_clean_upgrade_proceeds():
    """PQ-26: Clean migration creates original_filename column and unique index."""
    import importlib.util
    spec = importlib.util.spec_from_file_location(
        "migration_0004",
        "api/alembic/versions/20260623_0004_upload_object_keys_and_original_name.py",
    )
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)

    mock_bind = MagicMock()
    # Clean: no duplicates
    mock_bind.execute.return_value.fetchall.return_value = []

    with patch("alembic.op.get_bind", return_value=mock_bind), \
         patch("alembic.op.execute") as mock_execute:
        mig.upgrade()

        assert mock_execute.call_count == 2
        calls = [c[0][0] for c in mock_execute.call_args_list]
        assert any("original_filename" in call for call in calls)
        assert any("uq_images_object_key" in call for call in calls)


def test_migration_0009_aborts_before_deleting_duplicate_tasks():
    """Task duplicates must be reconciled explicitly so workflow state survives."""
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "migration_0009",
        "api/alembic/versions/20260902_0009_auto_label_integrity.py",
    )
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)

    mock_bind = MagicMock()
    mock_bind.execute.return_value.fetchall.return_value = [("image-1", 2)]

    with patch("alembic.op.get_bind", return_value=mock_bind), \
         patch("alembic.op.execute") as mock_execute:
        with pytest.raises(RuntimeError, match="multiple rows for an image"):
            mig.upgrade()

        # The migration must not issue the old destructive DELETE or create
        # any constraints until an operator has reconciled the rows.
        mock_execute.assert_not_called()
