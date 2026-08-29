import { useCallback, useEffect, useRef, useState } from "react";
import { getTaskStats, listExports, listProjects, listTasks } from "../api";
import { useProjectEvents } from "./useProjectEvents";
import { getErrorMessage } from "../utils/error";
import { useToast } from "../components/ui/Toaster";

function eventToActivity(body, projectName) {
    const payload = body.payload || {};
    const labels = {
        annotations_saved: ["Annotations updated", "Annotation work was saved", "save"],
        annotation_reviewed: [
            "Review submitted",
            `An annotation was ${payload.action || "reviewed"}`,
            "review",
        ],
        export_completed: ["Export completed", "A dataset export is ready", "export"],
        export_queued: ["Export queued", "A new dataset export started", "export"],
        auto_label_completed: [
            "Auto-labeling completed",
            "Suggested annotations are ready",
            "sparkles",
        ],
    };
    const [title, description, icon] = labels[body.event] || [
        "Project activity",
        `${projectName} received an update`,
        "activity",
    ];
    return {
        id: `${body.event}-${body.ts || Date.now()}`,
        title: `${title} in ${projectName}`,
        description,
        icon,
        at: body.ts || new Date().toISOString(),
    };
}

export function useProjectDashboard(projectId) {
    const [project, setProject] = useState(null);
    const [tasks, setTasks] = useState([]);
    const [exports, setExports] = useState([]);
    const [images, setImages] = useState([]);
    const [activities, setActivities] = useState([]);
    const [taskStats, setTaskStats] = useState({
        total: 0,
        open: 0,
        in_progress: 0,
        in_review: 0,
        done: 0,
    });
    const [loading, setLoading] = useState(true);
    const [status, setStatus] = useState(null);
    const projectNameRef = useRef("Project");
    const activeProjectIdRef = useRef(projectId);
    const taskRefreshRef = useRef(null);
    const taskRefreshQueuedRef = useRef(false);
    const { toast } = useToast();

    const load = useCallback(async () => {
        if (!projectId) return;
        setLoading(true);
        try {
            const [projects, taskRows, exportRows, nextTaskStats] = await Promise.all([
                listProjects(),
                listTasks(projectId, undefined, 8, 8),
                listExports(projectId),
                getTaskStats(projectId),
            ]);
            if (activeProjectIdRef.current !== projectId) return;
            const currentProject =
                projects.find((row) => String(row.id) === String(projectId)) || null;
            projectNameRef.current = currentProject?.name || "Project";
            setProject(currentProject);
            setTasks(taskRows);
            setExports(exportRows);
            setImages(taskRows.slice(0, 8));
            setTaskStats(nextTaskStats);
            setStatus(null);
        } catch (error) {
            if (activeProjectIdRef.current === projectId) {
                setStatus(getErrorMessage(error, "Unable to load project dashboard"));
            }
        } finally {
            if (activeProjectIdRef.current === projectId) setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        activeProjectIdRef.current = projectId;
        taskRefreshRef.current = null;
        taskRefreshQueuedRef.current = false;
    }, [projectId]);

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    const refreshTasks = useCallback(() => {
        if (taskRefreshRef.current) {
            taskRefreshQueuedRef.current = true;
            return taskRefreshRef.current;
        }

        const refresh = async () => {
            do {
                taskRefreshQueuedRef.current = false;
                const [taskRows, nextTaskStats] = await Promise.all([
                    listTasks(projectId, undefined, 8, 8),
                    getTaskStats(projectId),
                ]);
                if (activeProjectIdRef.current !== projectId) return;
                setTasks(taskRows);
                setImages(taskRows.slice(0, 8));
                setTaskStats(nextTaskStats);
                setStatus(null);
            } while (taskRefreshQueuedRef.current);
        };
        const promise = refresh().finally(() => {
            if (taskRefreshRef.current === promise) taskRefreshRef.current = null;
        });
        taskRefreshRef.current = promise;
        return promise;
    }, [projectId]);

    const refreshExports = useCallback(async () => {
        const exportRows = await listExports(projectId);
        if (activeProjectIdRef.current !== projectId) return;
        setExports(exportRows);
        setStatus(null);
    }, [projectId]);

    const handleProjectEvent = useCallback(
        (body) => {
            if (
                [
                    "annotations_saved",
                    "annotation_reviewed",
                    "export_completed",
                    "export_queued",
                    "auto_label_completed",
                ].includes(body.event)
            ) {
                setActivities((current) =>
                    [eventToActivity(body, projectNameRef.current), ...current].slice(0, 8)
                );
                if (body.event === "export_completed")
                    toast({
                        title: "Export completed",
                        description: "Your dataset package is ready to download.",
                        tone: "success",
                    });
                const refresh = body.event.startsWith("export_")
                    ? refreshExports()
                    : refreshTasks();
                refresh.catch((error) =>
                    setStatus(getErrorMessage(error, "Unable to refresh project dashboard"))
                );
            }
        },
        [refreshExports, refreshTasks, toast]
    );

    useProjectEvents(projectId, { onEvent: handleProjectEvent });

    const totalImages = taskStats.total;
    const pendingReview = taskStats.in_review;
    const approved = taskStats.done;
    const completion = totalImages ? Math.round((approved / totalImages) * 100) : 0;

    return {
        project,
        tasks,
        exports,
        images,
        activities,
        loading,
        status,
        refresh: load,
        stats: { totalImages, pendingReview, approved, exports: exports.length, completion },
    };
}
