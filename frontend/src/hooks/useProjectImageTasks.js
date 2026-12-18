import { useCallback, useEffect, useRef, useState } from "react";
import { listTasks } from "../api";
import { getErrorMessage } from "../utils/error";
import { useProjectEvents } from "./useProjectEvents";

const PREVIEW_LIMIT = 16;

export function useProjectImageTasks(projectId) {
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [status, setStatus] = useState(null);
    const requestGenRef = useRef(0);
    const refreshTimerRef = useRef(null);

    const load = useCallback(
        async ({ throwOnError = false } = {}) => {
            if (!projectId) return true;
            const generation = ++requestGenRef.current;
            setLoading(true);
            try {
                const tasks = await listTasks(projectId, undefined, PREVIEW_LIMIT, PREVIEW_LIMIT);
                if (generation !== requestGenRef.current) return false;
                setItems(tasks.slice(0, PREVIEW_LIMIT));
                setStatus(null);
                return true;
            } catch (error) {
                if (generation !== requestGenRef.current) return false;
                setStatus(getErrorMessage(error, "Unable to load project images"));
                if (throwOnError) throw error;
                return false;
            } finally {
                if (generation === requestGenRef.current) {
                    setLoading(false);
                }
            }
        },
        [projectId]
    );

    const scheduleRefresh = useCallback(() => {
        if (refreshTimerRef.current) return;
        refreshTimerRef.current = setTimeout(() => {
            refreshTimerRef.current = null;
            load().catch(() => undefined);
        }, 100);
    }, [load]);

    useEffect(() => {
        load().catch(() => undefined);
        return () => {
            requestGenRef.current += 1;
            if (refreshTimerRef.current) {
                clearTimeout(refreshTimerRef.current);
                refreshTimerRef.current = null;
            }
        };
    }, [load]);

    const handleProjectEvent = useCallback(
        (body) => {
            if (body.event === "resync_required") {
                return load({ throwOnError: true });
            }
            if (body.event === "image_committed" || body.event === "annotations_saved") {
                scheduleRefresh();
            }
        },
        [load, scheduleRefresh]
    );

    useProjectEvents(projectId, { onEvent: handleProjectEvent });

    return { items, loading, status, refresh: load };
}
