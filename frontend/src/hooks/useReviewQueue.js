import { useEffect, useState, useCallback, useRef } from "react";
import {
    bulkReviewAnnotations,
    getAnnotations,
    getImage,
    listTasks,
    reviewAnnotation,
    reviewTask,
} from "../api";
import { isPresignedUrlExpiring } from "../utils/presignedUrl";
import { getErrorMessage } from "../utils/error";

/**
 * Manages the review queue: loading tasks, selecting, reviewing
 * individual annotations, and bulk approve/reject operations.
 */
export const useReviewQueue = (projectId) => {
    const [tasks, setTasks] = useState([]);
    const [selectedTaskId, setSelectedTaskId] = useState(null);
    const [bundle, setBundle] = useState(null);
    const [status, setStatus] = useState("Ready");
    const [bulkProcessing, setBulkProcessing] = useState(false);
    const [loading, setLoading] = useState(true);

    const requestGenRef = useRef(0);
    const taskRequestGenRef = useRef(0);

    const bundleRef = useRef(bundle);
    bundleRef.current = bundle;

    const approvedCount = bundle
        ? bundle.annotations.filter((a) => a.status === "approved").length
        : 0;
    const rejectedCount = bundle
        ? bundle.annotations.filter((a) => a.status === "rejected").length
        : 0;
    // Pending means the annotation is neither approved nor rejected.
    const pendingCount = bundle
        ? bundle.annotations.filter((a) => a.status !== "approved" && a.status !== "rejected")
              .length
        : 0;

    const loadTasks = useCallback(async () => {
        const generation = ++taskRequestGenRef.current;
        const rows = await listTasks(projectId, "in_review", 24, 24);
        if (generation !== taskRequestGenRef.current) return;
        setTasks(rows);
        setSelectedTaskId((prev) => {
            if (rows.length === 0) return null;
            if (prev && rows.some((r) => r.id === prev)) return prev;
            return rows[0].id;
        });
    }, [projectId]);

    // Initial load
    useEffect(() => {
        let active = true;
        setLoading(true);
        loadTasks()
            .catch((err) => {
                if (active) setStatus(getErrorMessage(err, "Failed loading tasks"));
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
            taskRequestGenRef.current += 1;
            requestGenRef.current += 1;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId]);

    // Load annotations when task selection changes (clearing stale bundle if task is gone)
    useEffect(() => {
        if (!selectedTaskId) {
            setBundle(null);
            return;
        }
        const task = tasks.find((t) => t.id === selectedTaskId);
        if (!task) {
            setBundle(null);
            return;
        }
        // PQ-14: Guard against out-of-order responses. A slow response for
        // a previous task selection must not overwrite the current bundle.
        const gen = ++requestGenRef.current;
        const imagePromise =
            task.image && !isPresignedUrlExpiring(task.image.download_url)
                ? Promise.resolve(task.image)
                : Promise.resolve()
                      .then(() => getImage(projectId, task.image_id))
                      .catch(() => task.image);

        Promise.all([getAnnotations(task.image_id), imagePromise])
            .then(([next, freshImage]) => {
                if (requestGenRef.current === gen) {
                    if (freshImage && freshImage !== task.image) {
                        setTasks((prev) =>
                            prev.map((t) => (t.id === task.id ? { ...t, image: freshImage } : t))
                        );
                    }
                    setBundle({
                        ...next,
                        image: freshImage || next?.image || task.image,
                    });
                }
            })
            .catch((err) => {
                if (requestGenRef.current === gen) {
                    setStatus(getErrorMessage(err, "Failed loading annotations"));
                }
            });
    }, [projectId, selectedTaskId, tasks]);

    const review = useCallback(
        async (id, action, comment) => {
            try {
                await reviewAnnotation(id, action, comment);
            } catch (err) {
                setStatus(getErrorMessage(err, "Review failed"));
                return { ok: false, committed: false, error: err };
            }

            const nextStatus = action === "approve" ? "approved" : "rejected";
            setStatus(`Annotation ${nextStatus}`);

            try {
                const rows = await listTasks(projectId, "in_review", 24, 24);
                setTasks(rows);
                const nextId = rows.some((r) => r.id === selectedTaskId)
                    ? selectedTaskId
                    : rows.length > 0
                      ? rows[0].id
                      : null;
                setSelectedTaskId(nextId);
                if (nextId) {
                    const nextTask = rows.find((r) => r.id === nextId);
                    const fresh = await getAnnotations(nextTask.image_id);
                    setBundle(fresh);
                } else {
                    setBundle(null);
                }
                return { ok: true, committed: true };
            } catch (refreshErr) {
                setStatus("Review saved, but queue refresh failed. Please refresh the page.");
                return { ok: true, committed: true, refreshFailed: true, error: refreshErr };
            }
        },
        [projectId, selectedTaskId]
    );

    const bulkReview = useCallback(
        async (action, comment) => {
            if (!bundleRef.current) return { ok: false, committed: false };
            const targetStatus = action === "approve" ? "approved" : "rejected";
            const candidates = bundleRef.current.annotations.filter(
                (a) => a.status !== targetStatus
            );
            if (candidates.length === 0) {
                setStatus(`All annotations are already ${targetStatus}`);
                return { ok: true, committed: false };
            }

            setBulkProcessing(true);
            const verb = action === "approve" ? "Approving" : "Rejecting";
            setStatus(`${verb} ${candidates.length} annotations...`);

            try {
                const items = candidates.map((a) => ({
                    annotation_id: a.id,
                    action,
                    comment: comment ?? null,
                }));
                const reviewed = await bulkReviewAnnotations(items);
                setStatus(
                    reviewed.length === 1
                        ? `Reviewed ${reviewed.length} annotation`
                        : `Reviewed ${reviewed.length} annotations`
                );
            } catch (err) {
                setBulkProcessing(false);
                setStatus(getErrorMessage(err, `${verb} failed`));
                return { ok: false, committed: false, error: err };
            }

            try {
                const rows = await listTasks(projectId, "in_review", 24, 24);
                setTasks(rows);
                const nextId = rows.some((r) => r.id === selectedTaskId)
                    ? selectedTaskId
                    : rows.length > 0
                      ? rows[0].id
                      : null;
                setSelectedTaskId(nextId);
                if (nextId) {
                    const nextTask = rows.find((r) => r.id === nextId);
                    const fresh = await getAnnotations(nextTask.image_id);
                    setBundle(fresh);
                } else {
                    setBundle(null);
                }
                setBulkProcessing(false);
                return { ok: true, committed: true };
            } catch (refreshErr) {
                setStatus("Reviews saved, but queue refresh failed. Please refresh the page.");
                setBulkProcessing(false);
                return { ok: true, committed: true, refreshFailed: true, error: refreshErr };
            }
        },
        [projectId, selectedTaskId]
    );

    const reviewCurrentTask = useCallback(
        async (action, comment) => {
            if (!selectedTaskId) return { ok: false, committed: false };
            try {
                await reviewTask(selectedTaskId, action, comment);
            } catch (err) {
                setStatus(getErrorMessage(err, "Task review failed"));
                return { ok: false, committed: false, error: err };
            }

            const nextStatus = action === "approve" ? "approved" : "rejected";
            setStatus(`Task ${nextStatus}`);

            try {
                const rows = await listTasks(projectId, "in_review", 24, 24);
                setTasks(rows);
                const nextId = rows.length > 0 ? rows[0].id : null;
                setSelectedTaskId(nextId);
                if (nextId) {
                    const nextTask = rows.find((r) => r.id === nextId);
                    const fresh = await getAnnotations(nextTask.image_id);
                    setBundle(fresh);
                } else {
                    setBundle(null);
                }
                return { ok: true, committed: true };
            } catch (refreshErr) {
                setStatus("Review saved, but queue refresh failed. Please refresh the page.");
                return { ok: true, committed: true, refreshFailed: true, error: refreshErr };
            }
        },
        [projectId, selectedTaskId]
    );

    const refreshTaskImage = useCallback(
        async (taskId) => {
            const targetTask = tasks.find((t) => t.id === taskId);
            if (!targetTask?.image_id) return;
            try {
                const freshImage = await getImage(projectId, targetTask.image_id);
                setTasks((prev) =>
                    prev.map((t) => (t.id === taskId ? { ...t, image: freshImage } : t))
                );
            } catch {
                // Ignore refresh errors
            }
        },
        [projectId, tasks]
    );

    return {
        tasks,
        selectedTaskId,
        setSelectedTaskId,
        bundle,
        status,
        loading,
        bulkProcessing,
        approvedCount,
        rejectedCount,
        pendingCount,
        review,
        reviewCurrentTask,
        approveAll: (comment) => bulkReview("approve", comment),
        rejectAll: (comment) => bulkReview("reject", comment),
        refreshTaskImage,
    };
};
