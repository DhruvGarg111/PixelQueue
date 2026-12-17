from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


PLACEHOLDER_JWT_SECRETS = {
    "",
    "change-me-super-secret-key",
    "replace-with-a-secure-random-value",
    "changeme",
    "secret",
}

PLACEHOLDER_LOCAL_STORAGE_SECRETS = {
    "",
    "change-me-local-storage-secret",
    "replace-with-a-secure-random-value",
    "changeme",
    "secret",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Collaborative AI Annotation Platform API"
    app_env: str = "development"
    log_level: str = "INFO"

    api_host: str = "0.0.0.0"
    api_port: int = Field(default=8000, ge=1, le=65535)
    cors_origin: str = "*"
    # Comma-separated proxy IPs/CIDRs whose forwarding headers may be trusted
    # for rate limiting. Production defaults to trusting none; development
    # keeps the historical proxy-aware behavior for local reverse proxies.
    trusted_proxy_ips: str = ""

    database_url: str = "postgresql+psycopg2://vision:vision@postgres:5432/annotation_platform"
    redis_url: str = "redis://redis:6379/0"

    minio_endpoint: str = "minio:9000"
    minio_public_endpoint: str | None = None
    minio_access_key: str = "minioadmin"
    minio_secret_key: str = "minioadmin"
    minio_secure: bool = False
    minio_region: str = "us-east-1"
    minio_bucket: str = "annotation-artifacts"
    minio_presign_expiry_seconds: int = Field(default=900, ge=1, le=604800)
    # ``minio`` keeps the standard object-store deployment; ``local`` is
    # supported for the single-node compact profile.
    storage_backend: str = "minio"
    local_storage_root: str = "./data/objects"
    local_storage_url_secret: str = ""
    local_storage_url_prefix: str = "/api/v1/storage"
    local_storage_public_base_url: str = ""
    deployment_mode: Literal["single", "multi"] = "single"
    max_image_bytes: int = Field(default=20 * 1024 * 1024, ge=1024, le=1024 * 1024 * 1024)
    allowed_image_content_types: str = "image/png,image/jpeg,image/jpg,image/webp"

    jwt_secret_key: str = "change-me-super-secret-key"
    jwt_algorithm: str = "HS256"
    jwt_access_token_minutes: int = Field(default=30, ge=1, le=525600)
    jwt_refresh_token_minutes: int = Field(default=60 * 24 * 7, ge=1, le=5256000)
    access_token_cookie_name: str = "pixelqueue_access"
    refresh_token_cookie_name: str = "pixelqueue_refresh"
    access_token_cookie_path: str = "/api"
    refresh_token_cookie_path: str = "/api/v1/auth"
    auth_cookie_secure: bool = False
    auth_cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    auth_cookie_domain: str | None = None

    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = ""
    frontend_url: str = "http://localhost:5173"

    default_auto_label_provider: str = "yolo_seg"
    # Provider failures must be visible by default. Operators can explicitly
    # opt into the lower-confidence OpenCV fallback with AUTO_LABEL_FALLBACK.
    auto_label_fallback: bool = False
    auto_label_max_predictions: int = Field(default=12, ge=1, le=500)

    # Absolute path to the built frontend (index.html + assets/). Empty
    # means "packaged default" (api/app/web/static next to the module);
    # the web image sets this because pip installs the package into
    # site-packages while the frontend build is copied into the source
    # tree.
    static_dir: str = ""

    celery_broker_url: str = "redis://redis:6379/0"
    celery_result_backend: str = "redis://redis:6379/1"
    job_backend: Literal["celery", "database"] = "celery"
    event_backend: Literal["redis", "database"] = "database"
    job_poll_interval_seconds: float = Field(default=1.0, gt=0.0, le=3600.0)
    job_lease_seconds: int = Field(default=300, ge=30, le=86400)
    event_retention_days: int = Field(default=30, ge=1, le=3650)

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() == "production"

    @property
    def access_token_ttl_seconds(self) -> int:
        return self.jwt_access_token_minutes * 60

    @property
    def refresh_token_ttl_seconds(self) -> int:
        return self.jwt_refresh_token_minutes * 60
    @property
    def cors_origins(self) -> list[str]:
        if self.cors_origin.strip() == "*":
            return ["*"]
        return [item.strip() for item in self.cors_origin.split(",") if item.strip()]

    @model_validator(mode="after")
    def validate_security_settings(self) -> "Settings":
        storage_backend = self.storage_backend.strip().lower()
        if self.jwt_refresh_token_minutes < self.jwt_access_token_minutes:
            raise ValueError("JWT_REFRESH_TOKEN_MINUTES must be greater than or equal to JWT_ACCESS_TOKEN_MINUTES")
        if self.auth_cookie_samesite == "none" and not self.auth_cookie_secure:
            raise ValueError("SameSite=None cookies require AUTH_COOKIE_SECURE=true")

        if self.is_production:
            if self.jwt_secret_key.strip() in PLACEHOLDER_JWT_SECRETS:
                raise ValueError("JWT_SECRET_KEY must be changed before running in production")
            if not self.auth_cookie_secure:
                raise ValueError("AUTH_COOKIE_SECURE must be true in production")
            if self.cors_origin.strip() == "*":
                raise ValueError("CORS_ORIGIN cannot be '*' in production")
            if storage_backend != "local" and self.minio_secret_key.strip() in {"minioadmin", "minio", ""}:
                raise ValueError("MINIO_SECRET_KEY must not be a default/placeholder value in production")
            if storage_backend != "local" and self.minio_access_key.strip() in {"minioadmin", "minio", ""}:
                raise ValueError("MINIO_ACCESS_KEY must not be a default/placeholder value in production")
            if storage_backend == "local" and self.local_storage_url_secret.strip() in PLACEHOLDER_LOCAL_STORAGE_SECRETS:
                raise ValueError("LOCAL_STORAGE_URL_SECRET must be changed before running local storage in production")

        if storage_backend == "local":
            if self.deployment_mode == "multi":
                raise ValueError("STORAGE_BACKEND=local is only supported in single-node deployments")
            if not self.local_storage_url_secret.strip():
                raise ValueError("LOCAL_STORAGE_URL_SECRET must be set when STORAGE_BACKEND=local")
            if not self.local_storage_root.strip():
                raise ValueError("LOCAL_STORAGE_ROOT must be set when STORAGE_BACKEND=local")

        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
