import pytest
from pydantic import ValidationError
from app.core.config import Settings

def test_production_validators_for_minio_secrets():
    # In development environment, default minio secrets are allowed
    settings_dev = Settings(
        app_env="development",
        minio_access_key="minioadmin",
        minio_secret_key="minioadmin"
    )
    assert settings_dev.minio_access_key == "minioadmin"
    assert settings_dev.minio_secret_key == "minioadmin"

    # In production environment, default minio secrets must raise ValidationError
    with pytest.raises(ValidationError) as excinfo:
        Settings(
            app_env="production",
            minio_access_key="minioadmin",
            minio_secret_key="minioadmin",
            jwt_secret_key="a-random-secure-jwt-secret-key-123456789",
            auth_cookie_secure=True,
            cors_origin="http://example.com"
        )
    assert "MINIO_SECRET_KEY" in str(excinfo.value) or "MINIO_ACCESS_KEY" in str(excinfo.value)

    # In production environment, valid keys should work
    settings_prod = Settings(
        app_env="production",
        minio_access_key="secureaccesskey",
        minio_secret_key="securesecretkey",
        jwt_secret_key="a-random-secure-jwt-secret-key-123456789",
        auth_cookie_secure=True,
        cors_origin="http://example.com"
    )
    assert settings_prod.minio_access_key == "secureaccesskey"
    assert settings_prod.minio_secret_key == "securesecretkey"


def test_local_storage_requires_secret_and_single_node():
    with pytest.raises(ValidationError, match="LOCAL_STORAGE_URL_SECRET"):
        Settings(storage_backend="local")

    with pytest.raises(ValidationError, match="single-node"):
        Settings(storage_backend="local", local_storage_url_secret="secret", deployment_mode="multi")

    settings = Settings(storage_backend="local", local_storage_url_secret="secret")
    assert settings.storage_backend == "local"


def test_production_local_storage_rejects_placeholder_secret():
    with pytest.raises(ValidationError, match="LOCAL_STORAGE_URL_SECRET"):
        Settings(
            app_env="production",
            storage_backend="local",
            local_storage_url_secret="change-me-local-storage-secret",
            minio_access_key="secureaccesskey",
            minio_secret_key="securesecretkey",
            jwt_secret_key="a-random-secure-jwt-secret-key-123456789",
            auth_cookie_secure=True,
            cors_origin="http://example.com",
        )
