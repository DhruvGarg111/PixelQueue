# Decision: storage adapters behind a storage port

**Status:** accepted (extends [MinIO decision](minio.md)); MinIO remains the
default compatibility adapter and local storage is enabled for compact mode.

**Context:** Images, model weights, and export archives are stored in MinIO,
accessed through module-level functions in `app/services/minio_client.py`
imported directly by routes and jobs. The modular monolith plan wants local
single-node installs to work without MinIO while keeping S3 compatibility.

**Decision:**

- Introduce a `StorageBackend` protocol (create upload target, stat, open
  read, put stream/file, create download target, delete) as the only storage
  interface used by routes and jobs.
- Wrap current MinIO behavior in a `MinioStorageBackend` adapter with no
  contract changes.
- Add a `LocalStorageBackend` (configured root, normalized keys, temporary
  files with atomic replacement, streaming reads, signed same-origin
  application URLs) for compact single-node installs.
- Reject the local backend when multi-host mode is enabled; multi-host
  deployments require S3-compatible storage.
- The upload commit endpoint stays authoritative: stat, size limit, media
  signature, Pillow decode under pixel limits, server-derived dimensions and
  checksum, idempotent image/task creation.

**Consequences:**

- No route or job imports the MinIO SDK directly after migration.
- Both adapters pass the same contract test suite (traversal, tampering,
  expiry, large-file streaming, restart persistence).
- Object keys stay server-generated and project-scoped; uploads remain
  byte-validated server-side.
- Rollback: set `STORAGE_BACKEND=minio` and retain existing object data.
