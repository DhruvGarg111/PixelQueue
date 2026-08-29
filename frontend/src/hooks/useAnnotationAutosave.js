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

/**
 * Purpose-built autosave for one image's annotation set.
 *
 * Guarantees:
 * - at most one save request in flight per image;
 * - edits made while a save is in flight trigger one follow-up save
 *   using the revision returned by the accepted save;
 * - pending timers are cancelled when the task changes, but an already
 *   accepted server mutation is never abandoned;
 * - responses are ignored once the hook moves to a different image;
 * - an HTTP 409 keeps the local draft intact and surfaces Reload and
 *   Replace options instead of discarding local work.
 *
 * @param {object} props
 * @param {string|null} props.imageId current task image id
 * @param {number} props.revision server revision for the current image
 * @param {Array} props.annotations local annotation items
 * @param {(revision: number) => void} props.onRevision revision callback
 * @param {(bundle: object) => void} props.onSnapshot applies a server
 *   snapshot (annotations + revision) to the store
 * @param {boolean} [props.disabled] true while hydrating server state
 */
export function useAnnotationAutosave({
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
    const imageIdRef = useRef(imageId);
    const revisionRef = useRef(revision);
    const annotationsRef = useRef(annotations);
    const timerRef = useRef(null);
    const inFlightRef = useRef(false);
    const saveAgainRef = useRef(false);
    const skipNextRef = useRef(false);
    const mountedRef = useRef(true);
    const performSaveRef = useRef(null);

    const updateState = useCallback((next) => {
        stateRef.current = next;
        setSaveState(next);
    }, []);

    useEffect(() => {
        imageIdRef.current = imageId;
    }, [imageId]);
    useEffect(() => {
        revisionRef.current = revision;
    }, [revision]);
    useEffect(() => {
        annotationsRef.current = annotations;
    }, [annotations]);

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
        setSaveError(null);
        updateState(AUTOSAVE.IDLE);
    }, [imageId, updateState]);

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
        if (!image) {
            return;
        }
        if (inFlightRef.current) {
            saveAgainRef.current = true;
            return;
        }
        const expectedRevision = revisionRef.current;
        const items = annotationsRef.current;
        inFlightRef.current = true;
        updateState(AUTOSAVE.SAVING);
        setSaveError(null);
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
            if (!mountedRef.current || imageIdRef.current !== image) {
                return;
            }
            // Record the accepted revision immediately so a follow-up save
            // (edits made while this request was in flight) uses it, even
            // before the parent re-renders with the new revision prop.
            revisionRef.current = result.revision;
            onRevision(result.revision);
            updateState(AUTOSAVE.SAVED);
        } catch (err) {
            if (!mountedRef.current || imageIdRef.current !== image) {
                return;
            }
            if (err instanceof ApiError && err.status === 409) {
                setConflictRevision(err.currentRevision ?? revisionRef.current);
                setSaveError(err);
                updateState(AUTOSAVE.CONFLICT);
            } else {
                setSaveError(err);
                updateState(AUTOSAVE.ERROR);
            }
        } finally {
            inFlightRef.current = false;
            if (saveAgainRef.current && mountedRef.current && imageIdRef.current === image) {
                saveAgainRef.current = false;
                void performSaveRef.current?.();
            }
        }
    }, [onRevision, updateState]);

    performSaveRef.current = performSave;

    const flush = useCallback(async () => {
        if (disabled || !imageIdRef.current) {
            return;
        }
        if (stateRef.current === AUTOSAVE.CONFLICT) {
            return;
        }
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        await performSaveRef.current?.();
    }, [disabled]);

    const markDirty = useCallback(() => {
        if (disabled || !imageIdRef.current) {
            return;
        }
        // A conflict keeps the local draft untouched until the user
        // chooses Reload (discard) or Replace (overwrite).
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

    /**
     * Marks the current state as server-synced. Call before applying a
     * server snapshot (task load, auto-label result, reload) so the
     * snapshot does not trigger a redundant save.
     */
    const acknowledge = useCallback(() => {
        skipNextRef.current = true;
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        saveAgainRef.current = false;
        setConflictRevision(null);
        setSaveError(null);
        updateState(AUTOSAVE.SAVED);
    }, [updateState]);

    /** Discard local drafts and re-apply the server's current snapshot. */
    const reloadFromServer = useCallback(async () => {
        const image = imageIdRef.current;
        if (!image) {
            return;
        }
        const bundle = await getAnnotations(image);
        if (!mountedRef.current || imageIdRef.current !== image) {
            return;
        }
        onSnapshot?.(bundle);
        acknowledge();
    }, [acknowledge, onSnapshot]);

    /** Overwrite the server with the local draft at the reported revision. */
    const replaceLocal = useCallback(async () => {
        if (conflictRevision == null) {
            return;
        }
        revisionRef.current = conflictRevision;
        setConflictRevision(null);
        setSaveError(null);
        updateState(AUTOSAVE.DIRTY);
        await performSaveRef.current?.();
    }, [conflictRevision, updateState]);

    return {
        saveState,
        saveError,
        conflictRevision,
        markDirty,
        flush,
        acknowledge,
        reloadFromServer,
        replaceLocal,
    };
}
