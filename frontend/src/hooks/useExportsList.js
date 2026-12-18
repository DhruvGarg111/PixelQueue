import { useCallback, useEffect, useState } from "react";
import { createExport, listExports } from "../api";
import { getErrorMessage } from "../utils/error";
import { useProjectEvents } from "./useProjectEvents";
import { useToast } from "../components/ui/Toaster";

/**
 * Manages the exports list: loading, SSE refresh, slow polling as a
 * fallback while jobs are active, and triggering new exports.
 */
export const useExportsList = (projectId) => {
    const [jobs, setJobs] = useState([]);
    const [status, setStatus] = useState("Ready");
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const { toast } = useToast();

    const completedCount = jobs.filter((j) => j.status === "completed").length;
    const failedCount = jobs.filter((j) => j.status === "failed").length;
    const activeCount = jobs.filter(
        (j) => j.status !== "completed" && j.status !== "failed"
    ).length;

    const load = useCallback(async () => {
        const data = await listExports(projectId);
        setJobs(data);
    }, [projectId]);

    // Initial load
    useEffect(() => {
        setLoading(true);
        load()
            .catch((err) => setStatus(getErrorMessage(err, "Failed loading exports")))
            .finally(() => setLoading(false));
    }, [load]);

    // Refresh on export lifecycle events from the shared project stream;
    // the authoritative state is re-fetched after each event.
    const handleExportEvent = useCallback(
        (body) => {
            if (body.event === "resync_required") {
                return load()
                    .then(() => true)
                    .catch((error) => {
                        setStatus(getErrorMessage(error, "Failed refreshing exports"));
                        return false;
                    });
            }
            if (
                body.event === "export_queued" ||
                body.event === "export_completed" ||
                body.event === "export_failed"
            ) {
                load().catch(() => {});
            }
        },
        [load]
    );

    useProjectEvents(projectId, { onEvent: handleExportEvent });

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
            toast({
                title: "Export queued",
                description: `${format.toUpperCase()} is being prepared.`,
                tone: "success",
            });
            await load();
        } catch (err) {
            const message = getErrorMessage(err, "Export failed");
            setStatus(message);
            toast({ title: "Export failed", description: message, tone: "danger" });
        } finally {
            setBusy(false);
        }
    };

    return {
        jobs,
        status,
        busy,
        loading,
        completedCount,
        failedCount,
        activeCount,
        load,
        trigger,
    };
};
