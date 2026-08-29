import { useCallback, useEffect, useState } from "react";
import { listTasks } from "../api";
import { getErrorMessage } from "../utils/error";

const PREVIEW_LIMIT = 16;

export function useProjectImageTasks(projectId) {
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [status, setStatus] = useState(null);

    const load = useCallback(async () => {
        if (!projectId) return;
        setLoading(true);
        try {
            const tasks = await listTasks(projectId, undefined, PREVIEW_LIMIT, PREVIEW_LIMIT);
            setItems(tasks.slice(0, PREVIEW_LIMIT));
            setStatus(null);
        } catch (error) {
            setStatus(getErrorMessage(error, "Unable to load project images"));
        } finally {
            setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    return { items, loading, status, refresh: load };
}
