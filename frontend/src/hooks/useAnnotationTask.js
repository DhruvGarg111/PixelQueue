import { useCallback, useEffect, useRef, useState } from "react";
import { getAnnotations, nextTask, triggerAutoLabel } from "../api";
import { useAnnotationStore } from "../store/annotationStore";
import { getErrorMessage } from "../utils/error";
import { useAnnotationAutosave } from "./useAnnotationAutosave";
import { useProjectEvents } from "./useProjectEvents";

/**
 * Manages the annotation task lifecycle: loading, serialized autosave,
 * project-scoped SSE updates, and auto-label triggering.
 */
export const useAnnotationTask = (projectId) => {
    const annotations = useAnnotationStore((s) => s.annotations);
    const setAnnotationsFromServer = useAnnotationStore((s) => s.setAnnotationsFromServer);
    const resetStore = useAnnotationStore((s) => s.reset);

    const [task, setTask] = useState(null);
    const [revision, setRevision] = useState(0);
    const [hydrating, setHydrating] = useState(false);
    const [status, setStatus] = useState("Ready");
    const [autoLabelState, setAutoLabelState] = useState("idle");

    const revisionRef = useRef(0);
    const taskRef = useRef(null);

    useEffect(() => { taskRef.current = task; }, [task]);

    const autosave = useAnnotationAutosave({
        imageId: task?.image_id ?? null,
        revision,
        annotations,
        disabled: hydrating,
        onRevision: (nextRevision) => {
            setRevision(nextRevision);
            revisionRef.current = nextRevision;
        },
        onSnapshot: (bundle) => {
            setAnnotationsFromServer(bundle.annotations);
            setRevision(bundle.revision);
            revisionRef.current = bundle.revision;
        },
    });

    const applyServerBundle = useCallback((bundle, { nextStatus = "Task loaded" } = {}) => {
        autosave.acknowledge();
        setAnnotationsFromServer(bundle.annotations);
        setRevision(bundle.revision);
        revisionRef.current = bundle.revision;
        setStatus(nextStatus);
    }, [autosave, setAnnotationsFromServer]);

    const loadNext = async (excludeTaskId = null) => {
        // Send any pending edits for the current image before switching.
        if (taskRef.current) {
            await autosave.flush();
        }
        setStatus("Loading next task...");
        setHydrating(true);
        try {
            const next = await nextTask(projectId, excludeTaskId || undefined);
            setTask(next);

            const bundle = await getAnnotations(next.image_id);
            applyServerBundle(bundle, { nextStatus: "Task loaded" });
            setAutoLabelState("idle");
        } finally {
            setHydrating(false);
        }
    };

    const handleLoadNext = async () => {
        try {
            await loadNext(task?.id ?? null);
        } catch (err) {
            const message = getErrorMessage(err, "Failed to load task");
            if (message.toLowerCase().includes("no available task")) {
                setStatus("No additional tasks available");
                return;
            }
            setStatus(message);
        }
    };

    useEffect(() => {
        loadNext().catch((err) => setStatus(getErrorMessage(err, "Failed to load task")));
        return () => resetStore();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId]);

    // Route auto-label events from the shared project stream.
    const handleProjectEvent = useCallback((body) => {
        const currentTask = taskRef.current;
        if (!currentTask || body.payload?.image_id !== currentTask.image_id) return;

        if (body.event === "auto_label_queued") {
            setAutoLabelState("queued");
            setStatus("Auto-label job queued");
            return;
        }
        if (body.event === "auto_label_completed") {
            getAnnotations(currentTask.image_id)
                .then((bundle) => {
                    if (taskRef.current?.image_id !== currentTask.image_id) return;
                    applyServerBundle(bundle, { nextStatus: "Auto-label complete" });
                    setAutoLabelState("completed");
                })
                .catch(() => undefined);
        }
    }, [applyServerBundle]);

    useProjectEvents(projectId, { onEvent: handleProjectEvent });

    const onAutoLabel = async () => {
        if (!task) return;
        setAutoLabelState("queued");
        setStatus("Queueing auto-label...");
        try {
            await triggerAutoLabel(task.image_id);
            setStatus("Auto-label job queued");
        } catch (err) {
            setAutoLabelState("failed");
            setStatus(getErrorMessage(err, "Auto-label failed"));
        }
    };

    return {
        task,
        revision,
        status,
        saveState: autosave.saveState,
        saveError: autosave.saveError,
        conflictRevision: autosave.conflictRevision,
        autoLabelState,
        reloadFromServer: autosave.reloadFromServer,
        replaceLocal: autosave.replaceLocal,
        handleLoadNext,
        loadNext,
        onAutoLabel,
        setStatus,
    };
};
