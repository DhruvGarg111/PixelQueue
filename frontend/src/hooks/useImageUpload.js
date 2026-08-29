import { useState } from "react";
import { commitUpload, presignUpload } from "../api";
import { getErrorMessage } from "../utils/error";

const normalizeUploadError = (error) => getErrorMessage(error, "Upload failed");
const UPLOAD_CONCURRENCY = 3;

const stateLabels = {
    queued: "Queued",
    uploading: "Uploading...",
    committing: "Validating...",
    completed: "Uploaded",
    failed: "Failed",
};

/**
 * Handles single and batch image uploads with presigned S3 URLs.
 * Tracks one progress row per file (uploading -> validating -> uploaded/
 * failed) and keeps processing later files when one fails. Dimensions
 * are derived server-side during commit validation, so the client does
 * not send authoritative geometry.
 */
export const useImageUpload = (projectId, { onComplete } = {}) => {
    const [uploads, setUploads] = useState([]);
    const [summary, setSummary] = useState(null);
    const [uploading, setUploading] = useState(false);

    const updateFile = (id, patch) => {
        setUploads((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    };

    const reset = () => {
        setUploads([]);
        setSummary(null);
    };

    const onUpload = async (e) => {
        if (!projectId) return;

        const files = Array.from(e.target.files || []);
        if (!files.length) return;

        const rows = files.map((file) => ({
            id: crypto.randomUUID(),
            name: file.name,
            state: "queued",
            message: null,
        }));
        setUploads(rows);
        setSummary(null);
        setUploading(true);

        try {
            let uploadedCount = 0;
            let failedCount = 0;
            let nextIndex = 0;

            const uploadNext = async () => {
                while (nextIndex < rows.length) {
                    const index = nextIndex;
                    nextIndex += 1;
                    const row = rows[index];
                    const file = files[index];
                    const contentType = file.type || "image/png";

                    try {
                        updateFile(row.id, { state: "uploading" });
                        const presigned = await presignUpload(projectId, file.name, contentType);

                        const putRes = await fetch(presigned.upload_url, {
                            method: "PUT",
                            headers: { "Content-Type": contentType },
                            body: file,
                        });
                        if (!putRes.ok) throw new Error(`upload failed (${putRes.status})`);

                        updateFile(row.id, { state: "committing" });
                        await commitUpload(projectId, {
                            object_key: presigned.object_key,
                            original_filename: file.name,
                        });

                        updateFile(row.id, { state: "completed" });
                        uploadedCount += 1;
                    } catch (err) {
                        const message = normalizeUploadError(err);
                        updateFile(row.id, { state: "failed", message });
                        failedCount += 1;
                    }
                }
            };

            const workerCount = Math.min(UPLOAD_CONCURRENCY, rows.length);
            await Promise.all(Array.from({ length: workerCount }, () => uploadNext()));

            setSummary({ total: rows.length, ok: uploadedCount, failed: failedCount });

            if (uploadedCount > 0) {
                await onComplete?.();
            }
        } finally {
            setUploading(false);
            e.target.value = "";
        }
    };

    return { uploads, summary, uploading, stateLabels, onUpload, reset };
};
