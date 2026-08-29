import { useEffect, useState, useCallback, useRef } from "react";
import { bulkReviewAnnotations, getAnnotations, listTasks, reviewAnnotation } from "../api";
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
        const rows = await listTasks(projectId, "in_review", 24);
        setTasks(rows);
        setSelectedTaskId((prev) => prev ?? (rows.length > 0 ? rows[0].id : null));
    }, [projectId]);

    // Initial load
    useEffect(() => {
        setLoading(true);
        loadTasks()
            .catch((err) => setStatus(getErrorMessage(err, "Failed loading tasks")))
            .finally(() => setLoading(false));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId]);

    // Load annotations when task selection changes
    useEffect(() => {
        if (!selectedTaskId) return;
        const task = tasks.find((t) => t.id === selectedTaskId);
        if (!task) {
            if (!bundle) setSelectedTaskId(tasks.length > 0 ? tasks[0].id : null);
            return;
        }
        if (!bundle || bundle.image_id !== task.image_id) {
            getAnnotations(task.image_id)
                .then((next) => setBundle(next))
                .catch((err) => setStatus(getErrorMessage(err, "Failed loading annotations")));
        }
    }, [selectedTaskId, tasks, bundle]);

    const review = useCallback(
        async (id, action, comment) => {
            try {
                await reviewAnnotation(id, action, comment);
                const nextStatus = action === "approve" ? "approved" : "rejected";
                setStatus(`Annotation ${nextStatus}`);

                setBundle((current) =>
                    current
                        ? {
                              ...current,
                              annotations: current.annotations.map((a) =>
                                  a.id === id ? { ...a, status: nextStatus } : a
                              ),
                          }
                        : current
                );

                if (!bundleRef.current) return;
                const fresh = await getAnnotations(bundleRef.current.image_id);
                setBundle(fresh);
                await loadTasks();
            } catch (err) {
                setStatus(getErrorMessage(err, "Review failed"));
            }
        },
        [loadTasks]
    );

    const bulkReview = useCallback(
        async (action, comment) => {
            if (!bundleRef.current) return;
            const targetStatus = action === "approve" ? "approved" : "rejected";
            const candidates = bundleRef.current.annotations.filter(
                (a) => a.status !== targetStatus
            );
            if (candidates.length === 0) {
                setStatus(`All annotations are already ${targetStatus}`);
                return;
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

                const fresh = await getAnnotations(bundleRef.current.image_id);
                setBundle(fresh);
                await loadTasks();
            } catch (err) {
                setStatus(getErrorMessage(err, `${verb} failed`));
            } finally {
                setBulkProcessing(false);
            }
        },
        [loadTasks]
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
        approveAll: (comment) => bulkReview("approve", comment),
        rejectAll: (comment) => bulkReview("reject", comment),
    };
};
