import { useEffect } from "react";
import { API_URL } from "../api/client";

const EVENT_NAMES = [
    "auto_label_queued",
    "auto_label_completed",
    "auto_label_failed",
    "annotations_saved",
    "annotation_reviewed",
    "export_queued",
    "export_completed",
    "export_failed",
];

// One shared EventSource per active project. Connections are reference
// counted: the shell holds the base reference and subscribers join in,
// so a single stream serves the whole project while it is open.
const connections = new Map();

function getConnection(projectId) {
    let conn = connections.get(projectId);
    if (!conn) {
        const source = new EventSource(
            `${API_URL}/api/v1/events/stream?project_id=${encodeURIComponent(projectId)}`,
            { withCredentials: true }
        );
        const callbacks = new Set();
        const dispatch = (evt) => {
            let body = null;
            try {
                body = JSON.parse(evt.data);
            } catch {
                return;
            }
            for (const callback of callbacks) {
                try {
                    callback(body);
                } catch {
                    // A failing subscriber must not break the stream.
                }
            }
        };
        for (const name of EVENT_NAMES) {
            source.addEventListener(name, dispatch);
        }
        conn = { source, callbacks, refCount: 0 };
        connections.set(projectId, conn);
    }
    return conn;
}

/**
 * Shared project-scoped SSE subscription. `onEvent` receives parsed
 * event bodies ({ project_id, event, payload, ts }) and should filter by
 * `body.event`. The EventSource is opened while any consumer is mounted
 * and closed when the last consumer for this project leaves.
 */
export function useProjectEvents(projectId, { onEvent } = {}) {
    useEffect(() => {
        if (!projectId) {
            return undefined;
        }
        const conn = getConnection(projectId);
        conn.refCount += 1;
        if (onEvent) {
            conn.callbacks.add(onEvent);
        }
        return () => {
            if (onEvent) {
                conn.callbacks.delete(onEvent);
            }
            conn.refCount -= 1;
            if (conn.refCount === 0) {
                conn.source.close();
                connections.delete(projectId);
            }
        };
    }, [onEvent, projectId]);
}
