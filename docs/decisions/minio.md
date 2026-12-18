# Decision: MinIO for object storage

**Status:** adopted.

**Context:** Images, model weights, and export archives are binary payloads that should not go through PostgreSQL or the HTTP API.

**Decision:** MinIO (S3-compatible) with presigned URLs for client uploads/downloads and server-side streaming for worker reads and export uploads.

**Consequences:**

- Object keys are server-generated UUIDs (`projects/{id}/images/{uuid}`); user filenames are display metadata only.
- Upload commit validates content from bytes (size, magic bytes, Pillow decode limits, checksum) and is idempotent via a unique object-key index.
- Exports stream images to temp files and upload the ZIP by file streaming, keeping process memory flat on large datasets.
- `minio-init` ensures the bucket exists idempotently; `MINIO_PUBLIC_ENDPOINT` keeps presigned URLs reachable from browsers.
