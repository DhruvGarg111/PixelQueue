from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.schemas.image import ImageResponse


class Point(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


class BBoxGeometry(BaseModel):
    type: Literal["bbox"]
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def validate_bounds(self) -> "BBoxGeometry":
        if self.x + self.w > 1.00001 or self.y + self.h > 1.00001:
            raise ValueError("bbox exceeds normalized image bounds")
        return self


class PolygonGeometry(BaseModel):
    type: Literal["polygon"]
    points: list[Point] = Field(min_length=3)

    @model_validator(mode="after")
    def validate_area(self) -> "PolygonGeometry":
        # Three collinear points (or a fully duplicated polygon) are not a
        # drawable object. Reject them here instead of exporting a zero-area
        # annotation that downstream trainers cannot use.
        area = 0.0
        for index, point in enumerate(self.points):
            next_point = self.points[(index + 1) % len(self.points)]
            area += (point.x * next_point.y) - (next_point.x * point.y)
        if abs(area) <= 1e-12:
            raise ValueError("polygon must enclose a non-zero area")
        return self


Geometry = BBoxGeometry | PolygonGeometry


class AnnotationWriteItem(BaseModel):
    label: str = Field(min_length=1, max_length=255)
    geometry: Geometry
    source: Literal["manual", "auto"] = "manual"
    status: Literal["draft", "approved", "rejected"] = "draft"
    confidence: float | None = Field(default=None, ge=0, le=1)


class AnnotationSaveRequest(BaseModel):
    expected_revision: int = Field(ge=0)
    annotations: list[AnnotationWriteItem]
    no_objects: bool = False

    @model_validator(mode="after")
    def validate_no_objects_submission(self) -> "AnnotationSaveRequest":
        if self.no_objects and self.annotations:
            raise ValueError("no_objects submissions must not include annotations")
        return self


class TaskReviewRequest(BaseModel):
    action: Literal["approve", "reject"]
    comment: str | None = None


class AnnotationView(BaseModel):
    id: UUID
    project_id: UUID
    image_id: UUID
    label: str
    geometry: dict
    source: str
    status: str
    confidence: float | None
    revision: int
    created_by: UUID
    updated_by: UUID
    created_at: datetime
    updated_at: datetime


class AnnotationBundleResponse(BaseModel):
    image_id: UUID
    revision: int
    task_status: str | None = None
    image: ImageResponse | None = None
    annotations: list[AnnotationView]


class ReviewRequest(BaseModel):
    action: Literal["approve", "reject"]
    comment: str | None = None


BULK_REVIEW_MAX_ITEMS = 200


class BulkReviewItem(BaseModel):
    annotation_id: UUID
    action: Literal["approve", "reject"]
    comment: str | None = None


class BulkReviewRequest(BaseModel):
    items: list[BulkReviewItem] = Field(min_length=1, max_length=BULK_REVIEW_MAX_ITEMS)

