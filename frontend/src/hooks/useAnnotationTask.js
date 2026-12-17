import { useCallback, useEffect, useRef, useState } from "react";
import {
    getAnnotations,
    getAutoLabelJob,
    getImage,
    nextTask,
    saveAnnotations,
    triggerAutoLabel,
} from "../api";
import { useAnnotationStore } from "../store/annotationStore";
import { getErrorMessage } from "../utils/error";
import { isPresignedUrlExpiring } from "../utils/presignedUrl";
import {
    AUTOSAVE,
    clearLocalDraft,
    loadLocalDraft,
    useAnnotationAutosave,
} from "./useAnnotationAutosave";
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
    const [draftToRecover, setDraftToRecover] = useState(null);

    const revisionRef = useRef(0);
    const taskRef = useRef(null);
    const loadInFlightRef = useRef(false);
    const loadRequestRef = useRef(0);
    const autoLabelBusyRef = useRef(false);
    const autoLabelJobIdRef = useRef(null);
    const autoLabelPollTimerRef = useRef(null);
    const processedAutoLabelJobsRef = useRef(new Set());

    useEffect(() => {
        taskRef.current = task;
    }, [task]);

    // Keep the stable autosave callbacks separate from the hook's changing
    // state object so project SSE subscribers do not reconnect on every render.
    const {
        saveState,
        saveError,
        conflictRevision,
        getSaveState,
        markDirty,
        flush,
        acknowledge,
        reloadFromServer,
        replaceLocal,
    } = useAnnotationAutosave({
        projectId,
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

    const stopAutoLabelPolling = useCallback(() => {
        if (autoLabelPollTimerRef.current) {
            clearTimeout(autoLabelPollTimerRef.current);
            autoLabelPollTimerRef.current = null;
        }
        autoLabelBusyRef.current = false;
        autoLabelJobIdRef.current = null;
    }, []);

    const checkForDraft = useCallback((projId, imgId, serverBundle) => {
        const draft = loadLocalDraft(projId, imgId);
        // PQ-12: A draft is recoverable if it has the dirty flag set,
        // even when annotations is an empty array (deleting all annotations
        // is valid unsaved work).
        if (!draft || !draft.dirty || !Array.isArray(draft.annotations)) {
            setDraftToRecover(null);
            return;
        }
        // Issue 9: Always surface the draft — annotate with conflict metadata
        // when the server revision has advanced so the UI can offer merge/discard.
        setDraftToRecover({
            ...draft,
            isConflict: draft.revision < serverBundle.revision,
            serverRevision: serverBundle.revision,
        });
    }, []);

    const restoreDraft = useCallback(() => {
        if (!draftToRecover) return;
        setAnnotationsFromServer(draftToRecover.annotations);
        setRevision(draftToRecover.revision);
        revisionRef.current = draftToRecover.revision;
        markDirty();
        setDraftToRecover(null);
    }, [draftToRecover, markDirty, setAnnotationsFromServer]);

    const discardDraft = useCallback(() => {
        if (taskRef.current?.image_id) {
            clearLocalDraft(projectId, taskRef.current.image_id);
        }
        setDraftToRecover(null);
    }, [projectId]);

    const loadNext = async (excludeTaskId = null) => {
        if (loadInFlightRef.current) return;
        loadInFlightRef.current = true;
        const requestId = ++loadRequestRef.current;

        // PQ-06: Keep dirty tracking enabled during flush so edits made
        // while the save is draining are still captured.
        try {
            if (taskRef.current) {
                await flush();
            }
        } catch (flushError) {
            if (requestId === loadRequestRef.current) {
                loadInFlightRef.current = false;
                setStatus(
                    getErrorMessage(flushError, "Failed to save annotations before navigating")
                );
            }
            throw flushError;
        }

        // Only freeze editing AFTER flush has completed successfully
        stopAutoLabelPolling();
        setHydrating(true);

        try {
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
            checkForDraft(projectId, next.image_id, bundle);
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

        // PQ-06: Keep dirty tracking enabled during flush so edits made
        // while the save is draining are still captured.
        try {
            await flush();
        } catch (flushError) {
            if (requestId === loadRequestRef.current) {
                loadInFlightRef.current = false;
                setStatus(
                    getErrorMessage(flushError, "Failed to save annotations before navigating")
                );
            }
            return;
        }

        // Only freeze editing AFTER flush has completed successfully
        stopAutoLabelPolling();
        setHydrating(true);

        try {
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
            checkForDraft(projectId, refreshedTask.image_id, bundle);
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

    const handleAutoLabelCompleted = useCallback(
        (payload = {}) => {
            const jobId = payload.job_id ? String(payload.job_id) : null;
            if (jobId && processedAutoLabelJobsRef.current.has(jobId)) {
                return;
            }
            if (jobId && autoLabelJobIdRef.current && String(autoLabelJobIdRef.current) !== jobId) {
                return;
            }
            if (jobId) {
                processedAutoLabelJobsRef.current.add(jobId);
                if (processedAutoLabelJobsRef.current.size > 32) {
                    const first = processedAutoLabelJobsRef.current.values().next().value;
                    processedAutoLabelJobsRef.current.delete(first);
                }
            }

            stopAutoLabelPolling();
            if (payload.applied === false) {
                setAutoLabelState("completed");
                setStatus("Auto-label was skipped because newer annotations exist");
                return;
            }

            const currentTask = taskRef.current;
            if (!currentTask) return;
            if (payload.image_id && payload.image_id !== currentTask.image_id) return;
            const currentSaveState = getSaveState();
            if (
                currentSaveState === AUTOSAVE.DIRTY ||
                currentSaveState === AUTOSAVE.SAVING ||
                currentSaveState === AUTOSAVE.CONFLICT ||
                currentSaveState === AUTOSAVE.ERROR
            ) {
                setAutoLabelState("completed");
                setStatus("Auto-labeling completed; reload after saving.");
                return;
            }

            // If annotations are directly in the event payload, apply immediately without extra GET roundtrip
            if (Array.isArray(payload.annotations) && payload.revision != null) {
                if (payload.revision < revisionRef.current) {
                    setAutoLabelState("completed");
                    setStatus("Auto-label complete");
                    return;
                }
                applyServerBundle(
                    {
                        annotations: payload.annotations,
                        revision: payload.revision,
                    },
                    {
                        nextStatus: payload.fallback_used
                            ? "Auto-label complete (OpenCV fallback)"
                            : "Auto-label complete",
                    }
                );
                setAutoLabelState("completed");
                return;
            }

            const targetTaskId = currentTask.id;
            const targetImageId = currentTask.image_id;
            const expectedRevision = payload.revision;
            getAnnotations(targetImageId)
                .then((bundle) => {
                    if (
                        taskRef.current?.id !== targetTaskId ||
                        taskRef.current?.image_id !== targetImageId
                    ) {
                        return;
                    }
                    const stateNow = getSaveState();
                    if (
                        stateNow === AUTOSAVE.DIRTY ||
                        stateNow === AUTOSAVE.SAVING ||
                        stateNow === AUTOSAVE.CONFLICT ||
                        stateNow === AUTOSAVE.ERROR
                    ) {
                        setAutoLabelState("completed");
                        setStatus("Auto-labeling completed; reload after saving.");
                        return;
                    }
                    if (expectedRevision != null && bundle.revision < expectedRevision) {
                        // A completion event is emitted after the worker commits,
                        // but a read replica or a briefly stale cache can still
                        // return the previous revision. Do not leave the editor
                        // in a permanently queued state when that happens.
                        setAutoLabelState("failed");
                        setStatus("Auto-label result is not visible yet; reload the task.");
                        return;
                    }
                    if (bundle.revision < revisionRef.current) {
                        setAutoLabelState("completed");
                        setStatus("Auto-label complete");
                        return;
                    }
                    applyServerBundle(bundle, {
                        nextStatus: payload.fallback_used
                            ? "Auto-label complete (OpenCV fallback)"
                            : "Auto-label complete",
                    });
                    setAutoLabelState("completed");
                })
                .catch((error) => {
                    setAutoLabelState("failed");
                    setStatus(getErrorMessage(error, "Auto-label result could not be loaded"));
                });
        },
        [applyServerBundle, getSaveState, stopAutoLabelPolling]
    );

    const scheduleAutoLabelPoll = useCallback(
        (jobId) => {
            if (!jobId) return;
            if (autoLabelPollTimerRef.current) {
                clearTimeout(autoLabelPollTimerRef.current);
            }
            const poll = async () => {
                if (
                    !autoLabelBusyRef.current ||
                    String(autoLabelJobIdRef.current) !== String(jobId)
                ) {
                    return;
                }
                try {
                    const job = await getAutoLabelJob(jobId);
                    if (job.status === "completed") {
                        handleAutoLabelCompleted({
                            ...job.result_jsonb,
                            job_id: job.id,
                            image_id: job.image_id,
                        });
                        return;
                    }
                    if (job.status === "failed") {
                        stopAutoLabelPolling();
                        setAutoLabelState("failed");
                        setStatus(job.error_text || "Auto-label failed");
                        return;
                    }
                } catch {
                    // SSE remains the primary path; transient polling errors
                    // are retried without disrupting the editor.
                }
                autoLabelPollTimerRef.current = setTimeout(poll, 2000);
            };
            autoLabelPollTimerRef.current = setTimeout(poll, 2000);
        },
        [handleAutoLabelCompleted, stopAutoLabelPolling]
    );

    useEffect(() => {
        loadRequestRef.current += 1;
        loadInFlightRef.current = false;
        loadNext().catch((err) => setStatus(getErrorMessage(err, "Failed to load task")));
        const processedAutoLabelJobs = processedAutoLabelJobsRef.current;
        return () => {
            loadRequestRef.current += 1;
            loadInFlightRef.current = false;
            stopAutoLabelPolling();
            processedAutoLabelJobs.clear();
            resetStore();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId]);

    // Route auto-label events from the shared project stream.
    const handleProjectEvent = useCallback(
        (body) => {
            // PQ-04: When the stream signals a cursor gap too large to replay,
            // refetch the current task's data so the UI is never stale.
            if (body.event === "resync_required") {
                const currentTask = taskRef.current;
                if (!currentTask) return true;

                const currentSaveState = getSaveState();
                if (
                    currentSaveState === AUTOSAVE.DIRTY ||
                    currentSaveState === AUTOSAVE.SAVING ||
                    currentSaveState === AUTOSAVE.CONFLICT ||
                    currentSaveState === AUTOSAVE.ERROR
                ) {
                    setStatus(
                        "Project changed elsewhere; save or reload your local changes first."
                    );
                    return false;
                }

                return reloadFromServer({ preserveDirty: true })
                    .then((applied) => {
                        if (taskRef.current?.id !== currentTask.id) return true;
                        if (!applied) {
                            setStatus(
                                "Project changed elsewhere; save or reload your local changes first."
                            );
                            return false;
                        }
                        setAutoLabelState(autoLabelBusyRef.current ? "queued" : "idle");
                        setStatus("Project changed elsewhere; refreshed from server");
                        return true;
                    })
                    .catch((error) => {
                        setStatus(getErrorMessage(error, "Project refresh failed"));
                        return false;
                    });
            }

            const currentTask = taskRef.current;
            if (!currentTask || body.payload?.image_id !== currentTask.image_id) return;

            if (body.event === "auto_label_queued") {
                setAutoLabelState("queued");
                setStatus("Auto-label job queued");
                return;
            }
            if (body.event === "auto_label_completed") {
                handleAutoLabelCompleted(body.payload);
                return;
            }
            if (body.event === "auto_label_failed") {
                const failedJobId = body.payload?.job_id ? String(body.payload.job_id) : null;
                const activeJobId = autoLabelJobIdRef.current
                    ? String(autoLabelJobIdRef.current)
                    : null;
                // A previous job can fail after a newer revision has already
                // queued a replacement. Never stop the replacement's poller
                // (or surface the old error) unless the IDs match exactly.
                if (!failedJobId || !activeJobId || failedJobId !== activeJobId) return;
                stopAutoLabelPolling();
                setAutoLabelState("failed");
                setStatus(body.payload?.error || "Auto-label failed");
            }
        },
        [getSaveState, handleAutoLabelCompleted, reloadFromServer, stopAutoLabelPolling]
    );

    useProjectEvents(projectId, { onEvent: handleProjectEvent });

    const onAutoLabel = async () => {
        const currentTask = taskRef.current;
        if (!currentTask || autoLabelBusyRef.current) return;
        autoLabelBusyRef.current = true;
        setAutoLabelState("queued");
        setStatus("Saving changes before auto-label...");
        try {
            // The worker records the server revision at queue time. Drain
            // autosave first so it cannot intentionally reject a fresh result
            // as stale while the user is still editing.
            await flush();
            if (taskRef.current?.id !== currentTask.id) {
                stopAutoLabelPolling();
                return;
            }
            const result = await triggerAutoLabel(currentTask.image_id);
            if (!result?.job_id) {
                throw new Error("Auto-label job did not return an id");
            }
            autoLabelJobIdRef.current = result.job_id;
            setStatus("Auto-label job queued");
            scheduleAutoLabelPoll(result.job_id);
        } catch (err) {
            autoLabelBusyRef.current = false;
            autoLabelJobIdRef.current = null;
            setAutoLabelState("failed");
            setStatus(getErrorMessage(err, "Auto-label failed"));
        }
    };

    const onNoObjects = async () => {
        const currentTask = taskRef.current;
        if (!currentTask) return;
        try {
            await flush();
            if (taskRef.current?.id !== currentTask.id) return;
            await saveAnnotations(currentTask.image_id, {
                expected_revision: revisionRef.current,
                annotations: [],
                no_objects: true,
            });
            acknowledge();
            clearLocalDraft(projectId, currentTask.image_id);
            await loadNext();
        } catch (err) {
            setStatus(getErrorMessage(err, "Failed to declare no objects"));
            throw err;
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
        draftToRecover,
        restoreDraft,
        discardDraft,
        reloadFromServer,
        replaceLocal,
        handleLoadNext,
        loadNext,
        loadTask,
        onAutoLabel,
        onNoObjects,
        setStatus,
    };
};
