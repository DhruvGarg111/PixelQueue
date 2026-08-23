import { useCallback, useEffect, useState } from "react";
import { API_URL } from "../api/client";
import { createExport, listExports } from "../api";
import { getErrorMessage } from "../utils/error";

/**
 * Manages the exports list: loading, SSE refresh, slow polling as a
 * fallback while jobs are active, and triggering new exports.
 */
export const useExportsList = (projectId) => {
    const [jobs, setJobs] = useState([]);
    const [status, setStatus] = useState("Ready");
    const [busy, setBusy] = useState(false);

    const completedCount = jobs.filter((j) => j.status === "completed").length;
    const failedCount = jobs.filter((j) => j.status === "failed").length;
    const activeCount = jobs.filter((j) => j.status !== "completed" && j.status !== "failed").length;

    const load = useCallback(async () => {
        const data = await listExports(projectId);
        setJobs(data);
    }, [projectId]);

    // Initial load
    useEffect(() => {
        load().catch((err) => setStatus(getErrorMessage(err, "Failed loading exports")));
    }, [load]);

    // Refresh on export lifecycle events; the authoritative state is re-fetched.
    useEffect(() => {
        if (!projectId) return undefined;
        const source = new EventSource(
            `${API_URL}/api/v1/events/stream?project_id=${encodeURIComponent(projectId)}`,
            { withCredentials: true },
        );
        const onExportEvent = () => {
            load().catch(() => {});
        };
        source.addEventListener("export_queued", onExportEvent);
        source.addEventListener("export_completed", onExportEvent);
        source.addEventListener("export_failed", onExportEvent);
        return () => {
            source.removeEventListener("export_queued", onExportEvent);
            source.removeEventListener("export_completed", onExportEvent);
            source.removeEventListener("export_failed", onExportEvent);
            source.close();
        };
    }, [load, projectId]);

    // Slow polling remains only while jobs are active (SSE fallback).
    useEffect(() => {
        if (activeCount === 0) return undefined;
        const interval = setInterval(() => load().catch(() => {}), 5000);
        return () => clearInterval(interval);
    }, [activeCount, load]);

    const trigger = async (format) => {
        setBusy(true);
        try {
            await createExport(projectId, format);
            setStatus(`${format.toUpperCase()} export queued`);
            await load();
        } catch (err) {
            setStatus(getErrorMessage(err, "Export failed"));
        } finally {
            setBusy(false);
        }
    };

    return {
        jobs,
        status,
        busy,
        completedCount,
        failedCount,
        activeCount,
        load,
        trigger,
    };
};
