import { useCallback, useEffect, useRef, useState } from "react";
import { getAnnotations, getImage, nextTask, triggerAutoLabel } from "../api";
import { useAnnotationStore } from "../store/annotationStore";
import { getErrorMessage } from "../utils/error";
import { isPresignedUrlExpiring } from "../utils/presignedUrl";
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
    const loadInFlightRef = useRef(false);
    const loadRequestRef = useRef(0);

    useEffect(() => {
        taskRef.current = task;
    }, [task]);

    // Keep the stable autosave callbacks separate from the hook's changing
    // state object so project SSE subscribers do not reconnect on every render.
    const {
        saveState,
        saveError,
        conflictRevision,
        flush,
        acknowledge,
        reloadFromServer,
        replaceLocal,
    } = useAnnotationAutosave({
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

    const applyServerBundle = useCallback(
        (bundle, { nextStatus = "Task loaded" } = {}) => {
            acknowledge();
            setAnnotationsFromServer(bundle.annotations);
            setRevision(bundle.revision);
            revisionRef.current = bundle.revision;
            setStatus(nextStatus);
        },
        [acknowledge, setAnnotationsFromServer]
    );

    const loadNext = async (excludeTaskId = null) => {
        if (loadInFlightRef.current) return;
        loadInFlightRef.current = true;
        const requestId = ++loadRequestRef.current;
        setHydrating(true);

        // Send any pending edits for the current image before switching.
        try {
            if (taskRef.current) await flush();
            if (requestId !== loadRequestRef.current) return;
            taskRef.current = null;
            setTask(null);
            setStatus("Loading next task...");
            const next = await nextTask(projectId, excludeTaskId || undefined);
            const bundle = await getAnnotations(next.image_id);
            if (requestId !== loadRequestRef.current) return;
            taskRef.current = next;
            setTask(next);
            applyServerBundle(bundle, { nextStatus: "Task loaded" });
            setAutoLabelState("idle");
        } catch (error) {
            if (requestId === loadRequestRef.current) throw error;
        } finally {
            if (requestId === loadRequestRef.current) {
                loadInFlightRef.current = false;
                setHydrating(false);
            }
        }
    };

    const loadTask = async (taskToLoad) => {
        if (!taskToLoad?.image) {
            return;
        }
        if (taskRef.current?.id === taskToLoad.id) {
            return;
        }
        if (loadInFlightRef.current) return;
        loadInFlightRef.current = true;
        const requestId = ++loadRequestRef.current;
        setHydrating(true);
        try {
            await flush();
            if (requestId !== loadRequestRef.current) return;
            taskRef.current = null;
            setTask(null);
            setStatus("Loading selected image...");
            const [bundle, image] = await Promise.all([
                getAnnotations(taskToLoad.image_id),
                isPresignedUrlExpiring(taskToLoad.image.download_url)
                    ? getImage(projectId, taskToLoad.image_id)
                    : Promise.resolve(taskToLoad.image),
            ]);
            if (requestId !== loadRequestRef.current) return;
            const refreshedTask = { ...taskToLoad, image };
            taskRef.current = refreshedTask;
            setTask(refreshedTask);
            applyServerBundle(bundle, { nextStatus: "Task loaded" });
            setAutoLabelState("idle");
        } catch (error) {
            if (requestId === loadRequestRef.current) {
                setStatus(getErrorMessage(error, "Failed to load selected image"));
            }
        } finally {
            if (requestId === loadRequestRef.current) {
                loadInFlightRef.current = false;
                setHydrating(false);
            }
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
        loadRequestRef.current += 1;
        loadInFlightRef.current = false;
        loadNext().catch((err) => setStatus(getErrorMessage(err, "Failed to load task")));
        return () => {
            loadRequestRef.current += 1;
            loadInFlightRef.current = false;
            resetStore();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId]);

    // Route auto-label events from the shared project stream.
    const handleProjectEvent = useCallback(
        (body) => {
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
                return;
            }
            if (body.event === "auto_label_failed") {
                setAutoLabelState("failed");
                setStatus(body.payload?.error || "Auto-label failed");
            }
        },
        [applyServerBundle]
    );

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
        saveState,
        saveError,
        conflictRevision,
        autoLabelState,
        reloadFromServer,
        replaceLocal,
        handleLoadNext,
        loadNext,
        loadTask,
        onAutoLabel,
        setStatus,
    };
};
