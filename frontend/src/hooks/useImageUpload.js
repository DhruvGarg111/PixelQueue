import { useEffect, useRef, useState } from "react";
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
 *
 * PQ-30: Manages an AbortController per batch and aborts operations on unmount,
 * guarding against state updates on unmounted components and distinguishing
 * cancellation from failure.
 */
export const useImageUpload = (projectId, { onComplete } = {}) => {
    const [uploads, setUploads] = useState([]);
    const [summary, setSummary] = useState(null);
    const [uploading, setUploading] = useState(false);

    const isMounted = useRef(true);
    const abortControllerRef = useRef(null);
    const batchIdRef = useRef(0);

    useEffect(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
            batchIdRef.current += 1;
            abortControllerRef.current?.abort();
        };
    }, []);

    const updateFile = (id, patch) => {
        if (!isMounted.current) return;
        setUploads((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    };

    const reset = () => {
        if (!isMounted.current) return;
        setUploads([]);
        setSummary(null);
    };

    const onUpload = async (e) => {
        if (!projectId) return;

        const files = Array.from(e.target.files || []);
        if (!files.length) return;

        abortControllerRef.current?.abort();
        const batchId = ++batchIdRef.current;
        const controller = new AbortController();
        abortControllerRef.current = controller;
        const signal = controller.signal;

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
                    if (signal.aborted || !isMounted.current) return;

                    const index = nextIndex;
                    nextIndex += 1;
                    const row = rows[index];
                    const file = files[index];
                    const contentType = file.type || "image/png";

                    try {
                        updateFile(row.id, { state: "uploading" });
                        const presigned = await presignUpload(projectId, file.name, contentType, {
                            signal,
                        });

                        if (signal.aborted || !isMounted.current) return;

                        const putRes = await fetch(presigned.upload_url, {
                            method: presigned.method || "PUT",
                            headers: {
                                "Content-Type": contentType,
                                ...(presigned.headers || {}),
                            },
                            body: file,
                            signal,
                        });
                        if (!putRes.ok) throw new Error(`upload failed (${putRes.status})`);

                        if (signal.aborted || !isMounted.current) return;

                        updateFile(row.id, { state: "committing" });
                        await commitUpload(
                            projectId,
                            {
                                object_key: presigned.object_key,
                                original_filename: file.name,
                            },
                            { signal }
                        );

                        if (signal.aborted || !isMounted.current) return;

                        updateFile(row.id, { state: "completed" });
                        uploadedCount += 1;
                    } catch (err) {
                        if (signal.aborted || err.name === "AbortError" || !isMounted.current) {
                            return;
                        }
                        const message = normalizeUploadError(err);
                        updateFile(row.id, { state: "failed", message });
                        failedCount += 1;
                    }
                }
            };

            const workerCount = Math.min(UPLOAD_CONCURRENCY, rows.length);
            await Promise.all(Array.from({ length: workerCount }, () => uploadNext()));

            if (signal.aborted || !isMounted.current) return;

            setSummary({ total: rows.length, ok: uploadedCount, failed: failedCount });

            if (uploadedCount > 0) {
                await onComplete?.();
            }
        } finally {
            if (isMounted.current && batchIdRef.current === batchId) {
                setUploading(false);
            }
            if (e?.target && batchIdRef.current === batchId) {
                e.target.value = "";
            }
        }
    };

    return { uploads, summary, uploading, stateLabels, onUpload, reset };
};
