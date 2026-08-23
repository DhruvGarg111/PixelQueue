import { useState } from "react";
import { commitUpload, presignUpload } from "../api";
import { getErrorMessage } from "../utils/error";

const getImageDimensions = async (file) => {
    const bitmap = await createImageBitmap(file);
    try {
        return { width: bitmap.width, height: bitmap.height };
    } finally {
        bitmap.close?.();
    }
};

const normalizeUploadError = (error) => getErrorMessage(error, "Upload failed");

const stateLabels = {
    reading: "Reading",
    uploading: "Uploading...",
    committing: "Validating...",
    completed: "Uploaded",
    failed: "Failed",
};

/**
 * Handles single and batch image uploads with presigned S3 URLs.
 * Tracks one progress row per file (reading -> uploading -> validating
 * -> uploaded/failed) and keeps processing later files when one fails.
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
            state: "reading",
            message: null,
        }));
        setUploads(rows);
        setSummary(null);
        setUploading(true);

        try {
            let uploadedCount = 0;
            const failures = [];

            for (let i = 0; i < rows.length; i += 1) {
                const row = rows[i];
                const file = files[i];
                const contentType = file.type || "image/png";

                try {
                    const dims = await getImageDimensions(file);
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
                        width: dims.width,
                        height: dims.height,
                    });

                    updateFile(row.id, { state: "completed" });
                    uploadedCount += 1;
                } catch (err) {
                    const message = normalizeUploadError(err);
                    updateFile(row.id, { state: "failed", message });
                    failures.push({ fileName: file.name, message });
                }
            }

            setSummary({ total: rows.length, ok: uploadedCount, failed: failures.length });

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
