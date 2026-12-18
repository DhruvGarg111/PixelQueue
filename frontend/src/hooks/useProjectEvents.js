import { useEffect, useRef } from "react";
import { API_URL } from "../api/client";

const EVENT_NAMES = [
    "image_committed",
    "auto_label_queued",
    "auto_label_completed",
    "auto_label_failed",
    "annotations_saved",
    "annotation_reviewed",
    "annotations_bulk_reviewed",
    "export_queued",
    "export_completed",
    "export_failed",
    "task_approve",
    "task_reject",
    "task_no_objects_declared",
    "stream_connected",
    "resync_required",
    "error",
];

const RESYNC_RETRY_BASE_MS = 1000;
const RESYNC_RETRY_MAX_MS = 10000;

// One shared EventSource per active project. Connections are reference
// counted so a single stream serves the whole project while it is open.
const connections = new Map();

// Persist the highest event ID seen per project for the application session.
const lastEventIds = new Map();

function getConnection(projectId) {
    let conn = connections.get(projectId);
    if (!conn) {
        const callbacks = new Set();
        conn = {
            source: null,
            callbacks,
            refCount: 0,
            reconnect: null,
            disposed: false,
            resyncBody: null,
            resyncPromise: null,
            resyncRetryTimer: null,
            resyncAttempt: 0,
        };

        const scheduleResyncRetry = (body) => {
            if (conn.disposed || conn.resyncRetryTimer) return;
            const attempt = Math.max(conn.resyncAttempt, 1);
            const delay = Math.min(RESYNC_RETRY_BASE_MS * 2 ** (attempt - 1), RESYNC_RETRY_MAX_MS);
            conn.resyncRetryTimer = setTimeout(() => {
                conn.resyncRetryTimer = null;
                if (conn.disposed || conn.resyncBody !== body) return;
                beginResyncAttempt(body);
            }, delay);
        };

        const runResync = async (body) => {
            if (conn.disposed || conn.resyncBody !== body) return;

            const results = await Promise.all(
                [...callbacks].map(async (callback) => {
                    try {
                        // Resync subscribers may return a promise while they
                        // reload their authoritative state. A literal false
                        // (or a rejected promise) means the refresh was
                        // deferred/failed and the cursor must not advance.
                        return (
                            (await callback({
                                ...body,
                                event: "resync_required",
                                _requiresRefresh: true,
                            })) !== false
                        );
                    } catch {
                        return false;
                    }
                })
            );
            if (conn.disposed || conn.resyncBody !== body) return;

            if (results.every(Boolean)) {
                // Only move the cursor after every subscriber has refreshed.
                // Reconnecting earlier would ask the server for events after
                // the high-water mark and permanently skip the gap.
                const previous = lastEventIds.get(projectId);
                if (previous == null || Number(body.high_water_id) > Number(previous)) {
                    lastEventIds.set(projectId, body.high_water_id);
                }
                conn.resyncBody = null;
                conn.resyncAttempt = 0;
                conn.reconnect?.();
                return;
            }

            conn.resyncAttempt = Math.min(conn.resyncAttempt + 1, 6);
            scheduleResyncRetry(body);
        };

        function beginResyncAttempt(body) {
            const attempt = runResync(body);
            let tracked;
            tracked = attempt.finally(() => {
                if (conn.resyncPromise === tracked) {
                    conn.resyncPromise = null;
                }
            });
            // `runResync` handles subscriber failures and normally cannot
            // reject, but keep an unexpected error from becoming an
            // unhandled rejection that would strand the connection.
            tracked.catch(() => undefined);
            conn.resyncPromise = tracked;
        }

        const startResync = (body) => {
            if (conn.disposed || body.high_water_id == null) return;
            if (conn.resyncBody === body || conn.resyncPromise) return;
            conn.resyncBody = body;
            conn.resyncAttempt = 0;
            // The server closes the stream after emitting resync_required.
            // Explicitly close it too so EventSource cannot reconnect with the
            // old cursor while the refresh is still in progress.
            conn.source?.close();
            conn.source = null;
            beginResyncAttempt(body);
        };

        const connect = () => {
            if (conn.disposed) return;
            const lastId = lastEventIds.get(projectId);
            const sinceParam = lastId != null ? `&since_id=${encodeURIComponent(lastId)}` : "";
            const source = new EventSource(
                `${API_URL}/api/v1/events/stream?project_id=${encodeURIComponent(projectId)}${sinceParam}`,
                { withCredentials: true }
            );
            conn.source = source;

            const dispatch = (evt) => {
                let body;
                try {
                    body = JSON.parse(evt.data);
                } catch {
                    return;
                }

                if (evt.type === "stream_connected" && body.high_water_id != null) {
                    if (lastEventIds.get(projectId) == null) {
                        lastEventIds.set(projectId, body.high_water_id);
                    }
                }

                // JavaScript cannot change an existing EventSource URL. Close
                // and recreate it after a gap so the browser does not resend
                // the stale Last-Event-ID and enter a resync loop.
                if (evt.type === "resync_required" && body.high_water_id != null) {
                    startResync(body);
                    return;
                }

                if (body.id != null) {
                    const previous = lastEventIds.get(projectId) || 0;
                    if (body.id <= previous) {
                        return;
                    }
                    lastEventIds.set(projectId, body.id);
                }

                for (const callback of callbacks) {
                    try {
                        const result = callback(body);
                        // Normal events are fire-and-forget, but prevent an
                        // async subscriber rejection from becoming an
                        // unhandled promise rejection.
                        result?.catch?.(() => undefined);
                    } catch {
                        // A failing subscriber must not break the stream.
                    }
                }
            };

            for (const name of EVENT_NAMES) {
                source.addEventListener(name, dispatch);
            }
        };

        conn.reconnect = () => {
            if (conn.disposed || conn.refCount === 0) return;
            conn.source?.close();
            conn.source = null;
            connect();
        };
        connect();
        connections.set(projectId, conn);
    }
    return conn;
}

/**
 * Shared project-scoped SSE subscription. `onEvent` receives parsed event
 * bodies ({ project_id, event, payload, ts }). For `resync_required`, return
 * a promise that resolves after the subscriber has refreshed its state, or
 * return `false`/reject to keep the cursor parked and retry the refresh.
 */
export function useProjectEvents(projectId, { onEvent } = {}) {
    const onEventRef = useRef(onEvent);
    onEventRef.current = onEvent;

    useEffect(() => {
        if (!projectId) {
            return undefined;
        }
        const conn = getConnection(projectId);
        conn.refCount += 1;
        const callback = (event) => onEventRef.current?.(event);
        conn.callbacks.add(callback);
        return () => {
            conn.callbacks.delete(callback);
            conn.refCount -= 1;
            if (conn.refCount === 0) {
                conn.disposed = true;
                if (conn.resyncRetryTimer) {
                    clearTimeout(conn.resyncRetryTimer);
                    conn.resyncRetryTimer = null;
                }
                conn.resyncBody = null;
                conn.source?.close();
                conn.source = null;
                connections.delete(projectId);
            }
        };
    }, [projectId]);
}
