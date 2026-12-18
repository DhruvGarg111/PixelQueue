from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field


class PresignUploadRequest(BaseModel):
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=1, max_length=100)


class PresignUploadResponse(BaseModel):
    object_key: str
    upload_url: str
    expires_in: int
    method: str = "PUT"
    headers: dict[str, str] = Field(default_factory=dict)


class CommitUploadRequest(BaseModel):
    object_key: str
    # Client-supplied dimensions are accepted for compatibility but the
    # server derives authoritative values by decoding the object.
    width: int | None = Field(default=None, ge=0)
    height: int | None = Field(default=None, ge=0)
    original_filename: str | None = Field(default=None, max_length=255)
    checksum: str | None = None


class ImageResponse(BaseModel):
    id: UUID
    project_id: UUID
    object_key: str
    original_filename: str | None = None
    width: int
    height: int
    checksum: str | None
    annotation_revision: int
    uploaded_by: UUID
    created_at: datetime
    download_url: str | None = None


class TaskResponse(BaseModel):
    id: UUID
    project_id: UUID
    image_id: UUID
    status: str
    assigned_to: UUID | None
    created_at: datetime
    updated_at: datetime
    image: ImageResponse | None = None


class TaskStatsResponse(BaseModel):
    total: int
    open: int
    in_progress: int
    in_review: int
    done: int

