import { useCallback, useEffect, useRef, useState } from "react";
import { getAnnotations, saveAnnotations } from "../api";
import { ApiError } from "../api/client";

export const AUTOSAVE = {
    IDLE: "idle",
    DIRTY: "dirty",
    SAVING: "saving",
    SAVED: "saved",
    CONFLICT: "conflict",
    ERROR: "error",
};

const SAVE_DEBOUNCE_MS = 800;
const DRAFT_PREFIX = "pixelqueue_draft:";

export function getDraftKey(projectId, imageId) {
    if (!imageId) return null;
    return `${DRAFT_PREFIX}${projectId || "default"}:${imageId}`;
}

export function saveLocalDraft(projectId, imageId, revision, annotations) {
    const key = getDraftKey(projectId, imageId);
    if (!key) return;
    try {
        localStorage.setItem(
            key,
            JSON.stringify({
                projectId,
                imageId,
                revision,
                annotations,
                dirty: true,
                savedAt: Date.now(),
            })
        );
    } catch {
        // Ignore storage quotas or restrictions
    }
}

export function clearLocalDraft(projectId, imageId) {
    const key = getDraftKey(projectId, imageId);
    if (!key) return;
    try {
        localStorage.removeItem(key);
    } catch {
        // Ignore
    }
}

export function loadLocalDraft(projectId, imageId) {
    const key = getDraftKey(projectId, imageId);
    if (!key) return null;
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

/**
 * Purpose-built autosave for one image's annotation set.
 *
 * Guarantees:
 * - at most one save request in flight per image;
 * - edits made while a save is in flight trigger one follow-up save
 *   using the revision returned by the accepted save;
 * - pending timers are cancelled when the task changes, but an already
 *   accepted server mutation is never abandoned;
 * - flush() awaits both the active request and any queued follow-up save
 *   before resolving, and rejects on save failure or conflict;
 * - responses are ignored once the hook moves to a different image;
 * - an HTTP 409 keeps the local draft intact and surfaces Reload and
 *   Replace options instead of discarding local work;
 * - local drafts persist across browser crashes or unmounts until verified saved.
 *
 * @param {object} props
 * @param {string|null} [props.projectId] project id
 * @param {string|null} props.imageId current task image id
 * @param {number} props.revision server revision for the current image
 * @param {Array} props.annotations local annotation items
 * @param {(revision: number) => void} props.onRevision revision callback
 * @param {(bundle: object) => void} props.onSnapshot applies a server
 *   snapshot (annotations + revision) to the store
 * @param {boolean} [props.disabled] true while hydrating server state
 */
export function useAnnotationAutosave({
    projectId = "",
    imageId,
    revision,
    annotations,
    onRevision,
    onSnapshot,
    disabled = false,
}) {
    const [saveState, setSaveState] = useState(AUTOSAVE.IDLE);
    const [saveError, setSaveError] = useState(null);
    const [conflictRevision, setConflictRevision] = useState(null);

    const stateRef = useRef(AUTOSAVE.IDLE);
    const projectIdRef = useRef(projectId);
    const imageIdRef = useRef(imageId);
    const imageGenerationRef = useRef(0);
    const revisionRef = useRef(revision);
    const annotationsRef = useRef(annotations);
    const timerRef = useRef(null);
    const inFlightRef = useRef(false);
    const inFlightTokenRef = useRef(null);
    const saveAgainRef = useRef(false);
    const skipNextRef = useRef(false);
    const mountedRef = useRef(true);
    const performSaveRef = useRef(null);
    const saveErrorRef = useRef(null);
    const conflictRevisionRef = useRef(null);
    const drainWaitersRef = useRef([]);

    const updateState = useCallback((next) => {
        stateRef.current = next;
        setSaveState(next);
    }, []);

    const notifyWaiters = useCallback((err) => {
        const waiters = drainWaitersRef.current;
        drainWaitersRef.current = [];
        for (const waiter of waiters) {
            if (err) {
                waiter.reject(err);
            } else {
                waiter.resolve();
            }
        }
    }, []);

    useEffect(() => {
        projectIdRef.current = projectId;
    }, [projectId]);
    useEffect(() => {
        imageIdRef.current = imageId;
        imageGenerationRef.current += 1;
    }, [imageId]);
    useEffect(() => {
        revisionRef.current = revision;
    }, [revision]);
    useEffect(() => {
        annotationsRef.current = annotations;
    }, [annotations]);

    // Lightweight route/unload guard whenever state is dirty, saving, or in conflict.
    useEffect(() => {
        const handleBeforeUnload = (e) => {
            const state = stateRef.current;
            if (
                state === AUTOSAVE.DIRTY ||
                state === AUTOSAVE.SAVING ||
                state === AUTOSAVE.CONFLICT ||
                state === AUTOSAVE.ERROR ||
                saveAgainRef.current ||
                timerRef.current !== null
            ) {
                e.preventDefault();
                e.returnValue = "";
                return "";
            }
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => {
            window.removeEventListener("beforeunload", handleBeforeUnload);
        };
    }, []);

    // Task change: stop timers and drop queued follow-ups. An in-flight
    // request is left to complete server-side; its response is ignored
    // because the image id no longer matches.
    useEffect(() => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        saveAgainRef.current = false;
        skipNextRef.current = false;
        setConflictRevision(null);
        conflictRevisionRef.current = null;
        setSaveError(null);
        saveErrorRef.current = null;
        notifyWaiters(null);
        updateState(AUTOSAVE.IDLE);
    }, [imageId, notifyWaiters, updateState]);

    // Unmount: fire a pending save (never discard accepted work), ignore
    // any response that arrives after the component is gone.
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (timerRef.current) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
                void performSaveRef.current?.();
            }
        };
    }, []);

    const performSave = useCallback(async () => {
        const image = imageIdRef.current;
        const generation = imageGenerationRef.current;
        if (!image) {
            notifyWaiters(null);
            return;
        }
        if (inFlightRef.current) {
            saveAgainRef.current = true;
            return;
        }
        if (stateRef.current === AUTOSAVE.CONFLICT) {
            const err =
                saveErrorRef.current ||
                new ApiError(409, "revision mismatch", {
                    currentRevision: conflictRevisionRef.current,
                });
            notifyWaiters(err);
            return;
        }

        const expectedRevision = revisionRef.current;
        const items = annotationsRef.current;
        inFlightRef.current = true;
        inFlightTokenRef.current = { image, generation };
        updateState(AUTOSAVE.SAVING);
        setSaveError(null);
        saveErrorRef.current = null;
        let lastErr = null;

        try {
            const result = await saveAnnotations(image, {
                expected_revision: expectedRevision,
                annotations: items.map((item) => ({
                    label: item.label,
                    geometry: item.geometry,
                    source: item.source,
                    status: item.status,
                    confidence: item.confidence,
                })),
            });
            // PQ-05 / Issue 8: Clear draft as soon as save succeeds if no newer edits are queued
            const followUpForThisRequest =
                saveAgainRef.current &&
                imageIdRef.current === image &&
                imageGenerationRef.current === generation;
            if (!followUpForThisRequest) {
                clearLocalDraft(projectIdRef.current, image);
            }
            // Keep the coordinator's revision current even if the component
            // unmounted while the request was in flight. A queued follow-up
            // must use the revision returned by this accepted save or it can
            // immediately fail with a false conflict during route changes.
            // Do not copy a stale image's revision into a newly loaded task.
            const requestIsCurrent =
                imageIdRef.current === image && imageGenerationRef.current === generation;
            if (requestIsCurrent) {
                revisionRef.current = result.revision;
            }
            if (!mountedRef.current || !requestIsCurrent) {
                return;
            }
            onRevision(result.revision);
            updateState(AUTOSAVE.SAVED);
        } catch (err) {
            lastErr = err;
            if (
                !mountedRef.current ||
                imageIdRef.current !== image ||
                imageGenerationRef.current !== generation
            ) {
                return;
            }
            if (err instanceof ApiError && err.status === 409) {
                const confRev = err.currentRevision ?? revisionRef.current;
                setConflictRevision(confRev);
                conflictRevisionRef.current = confRev;
                setSaveError(err);
                saveErrorRef.current = err;
                updateState(AUTOSAVE.CONFLICT);
            } else {
                setSaveError(err);
                saveErrorRef.current = err;
                // An edit made while the request was in flight is newer than
                // the failed snapshot. Keep the coordinator dirty so flush()
                // can retry it immediately instead of requiring another edit.
                updateState(saveAgainRef.current ? AUTOSAVE.DIRTY : AUTOSAVE.ERROR);
            }
        } finally {
            inFlightRef.current = false;
            if (
                inFlightTokenRef.current?.image === image &&
                inFlightTokenRef.current?.generation === generation
            ) {
                inFlightTokenRef.current = null;
            }
            const requestIsCurrent =
                imageIdRef.current === image && imageGenerationRef.current === generation;
            if (!requestIsCurrent) {
                // The request belongs to a previous image/task instance. Do
                // not reject or resolve waiters created for the new image;
                // hand off a queued save only after the stale request has
                // released the single-flight lock.
                if (mountedRef.current && saveAgainRef.current) {
                    saveAgainRef.current = false;
                    void performSaveRef.current?.();
                } else {
                    saveAgainRef.current = false;
                }
            } else if (!lastErr && saveAgainRef.current) {
                // Drain a queued edit even after unmount. The API request is
                // still valid and is the only way to ensure the server gets
                // the latest local draft before the route is discarded.
                saveAgainRef.current = false;
                void performSaveRef.current?.();
            } else {
                saveAgainRef.current = false;
                notifyWaiters(lastErr);
            }
        }
    }, [notifyWaiters, onRevision, updateState]);

    performSaveRef.current = performSave;

    const flush = useCallback(async () => {
        if (disabled || !imageIdRef.current) {
            return;
        }
        if (stateRef.current === AUTOSAVE.CONFLICT) {
            throw (
                saveErrorRef.current ||
                new ApiError(409, "revision mismatch", {
                    currentRevision: conflictRevisionRef.current,
                })
            );
        }
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        const currentRequest = inFlightTokenRef.current;
        const requestIsForCurrentImage =
            !inFlightRef.current ||
            (currentRequest?.image === imageIdRef.current &&
                currentRequest?.generation === imageGenerationRef.current);
        if (
            !inFlightRef.current &&
            stateRef.current !== AUTOSAVE.DIRTY &&
            stateRef.current !== AUTOSAVE.ERROR &&
            !saveAgainRef.current
        ) {
            return;
        }
        if (
            inFlightRef.current &&
            !requestIsForCurrentImage &&
            stateRef.current !== AUTOSAVE.DIRTY &&
            stateRef.current !== AUTOSAVE.ERROR &&
            !saveAgainRef.current
        ) {
            return;
        }

        return new Promise((resolve, reject) => {
            drainWaitersRef.current.push({ resolve, reject });
            if (!inFlightRef.current) {
                void performSaveRef.current?.();
            }
        });
    }, [disabled]);

    const markDirty = useCallback(() => {
        if (disabled || !imageIdRef.current) {
            return;
        }
        if (stateRef.current === AUTOSAVE.CONFLICT) {
            return;
        }
        if (skipNextRef.current) {
            skipNextRef.current = false;
            return;
        }
        if (stateRef.current !== AUTOSAVE.SAVING) {
            updateState(AUTOSAVE.DIRTY);
        }
        saveLocalDraft(
            projectIdRef.current,
            imageIdRef.current,
            revisionRef.current,
            annotationsRef.current
        );
        if (inFlightRef.current) {
            saveAgainRef.current = true;
            return;
        }
        if (timerRef.current) {
            clearTimeout(timerRef.current);
        }
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            void performSaveRef.current?.();
        }, SAVE_DEBOUNCE_MS);
    }, [disabled, updateState]);

    // Autosave whenever the local annotation set changes.
    useEffect(() => {
        if (disabled || !imageId) {
            return;
        }
        markDirty();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [annotations]);

    const acknowledge = useCallback(() => {
        skipNextRef.current = true;
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        saveAgainRef.current = false;
        setConflictRevision(null);
        conflictRevisionRef.current = null;
        setSaveError(null);
        saveErrorRef.current = null;
        updateState(AUTOSAVE.SAVED);
    }, [updateState]);

    const reloadFromServer = useCallback(
        async ({ preserveDirty = false } = {}) => {
            const image = imageIdRef.current;
            if (!image) {
                return false;
            }
            const bundle = await getAnnotations(image);
            if (!mountedRef.current || imageIdRef.current !== image) {
                return false;
            }
            if (
                preserveDirty &&
                [AUTOSAVE.DIRTY, AUTOSAVE.SAVING, AUTOSAVE.CONFLICT, AUTOSAVE.ERROR].includes(
                    stateRef.current
                )
            ) {
                return false;
            }
            clearLocalDraft(projectIdRef.current, image);
            onSnapshot?.(bundle);
            acknowledge();
            return true;
        },
        [acknowledge, onSnapshot]
    );

    const replaceLocal = useCallback(async () => {
        if (conflictRevisionRef.current == null && conflictRevision == null) {
            return;
        }
        const nextRev = conflictRevisionRef.current ?? conflictRevision;
        revisionRef.current = nextRev;
        setConflictRevision(null);
        conflictRevisionRef.current = null;
        setSaveError(null);
        saveErrorRef.current = null;
        updateState(AUTOSAVE.DIRTY);
        return new Promise((resolve, reject) => {
            drainWaitersRef.current.push({ resolve, reject });
            void performSaveRef.current?.();
        });
    }, [conflictRevision, updateState]);

    const getSaveState = useCallback(() => stateRef.current, []);

    return {
        saveState,
        saveError,
        conflictRevision,
        getSaveState,
        markDirty,
        flush,
        acknowledge,
        reloadFromServer,
        replaceLocal,
    };
}
