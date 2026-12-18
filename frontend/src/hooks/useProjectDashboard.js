import { useCallback, useEffect, useRef, useState } from "react";
import { getProjectDashboard, listExports } from "../api";
import { useProjectEvents } from "./useProjectEvents";
import { getErrorMessage } from "../utils/error";
import { useToast } from "../components/ui/Toaster";

function eventToActivity(body, projectName) {
    const payload = body.payload || {};
    const labels = {
        image_committed: ["Images uploaded", "New images joined the project", "image"],
        annotations_saved: ["Annotations updated", "Annotation work was saved", "save"],
        annotation_reviewed: [
            "Review submitted",
            `An annotation was ${payload.action || "reviewed"}`,
            "review",
        ],
        export_completed: ["Export completed", "A dataset export is ready", "export"],
        export_queued: ["Export queued", "A new dataset export started", "export"],
        export_failed: ["Export failed", "An export needs attention", "error"],
        auto_label_completed: [
            "Auto-labeling completed",
            "Suggested annotations are ready",
            "sparkles",
        ],
        auto_label_failed: [
            "Auto-label failed",
            "The suggested annotation job needs attention",
            "error",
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

function storedActivityToView(activity, projectName) {
    const labels = {
        project_created: ["Project created", "folder_open"],
        image_committed: ["Images uploaded", "image"],
        annotations_saved: ["Annotations updated", "save"],
        annotation_reviewed: ["Review submitted", "fact_check"],
        auto_label_queued: ["Auto-label queued", "hourglass_top"],
        export_queued: ["Export queued", "download"],
        export_completed: ["Export completed", "download_done"],
        export_failed: ["Export failed", "error"],
    };
    const [title, icon] = labels[activity.action] || ["Project activity", "activity"];
    const actor = activity.actor_name ? `${activity.actor_name} - ` : "";
    return {
        id: activity.id,
        title: `${title} in ${projectName}`,
        description: `${actor}${activity.entity_type.replaceAll("_", " ")}`,
        icon,
        at: activity.created_at,
    };
}

export function useProjectDashboard(projectId) {
    const [project, setProject] = useState(null);
    const [tasks, setTasks] = useState([]);
    const [exports, setExports] = useState([]);
    const [images, setImages] = useState([]);
    const [activities, setActivities] = useState([]);
    const [nextAction, setNextAction] = useState(null);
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
            const snapshot = await getProjectDashboard(projectId);
            if (activeProjectIdRef.current !== projectId) return;
            const currentProject = snapshot.project || null;
            projectNameRef.current = currentProject?.name || "Project";
            setProject(currentProject);
            setTasks(snapshot.tasks || []);
            setExports(snapshot.exports || []);
            setImages((snapshot.tasks || []).slice(0, 8));
            setTaskStats(
                snapshot.stats || { total: 0, open: 0, in_progress: 0, in_review: 0, done: 0 }
            );
            setActivities(
                (snapshot.activities || []).map((item) =>
                    storedActivityToView(item, currentProject?.name || "Project")
                )
            );
            setNextAction(snapshot.next_action || null);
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
                const snapshot = await getProjectDashboard(projectId);
                if (activeProjectIdRef.current !== projectId) return;
                setTasks(snapshot.tasks || []);
                setImages((snapshot.tasks || []).slice(0, 8));
                setTaskStats(
                    snapshot.stats || { total: 0, open: 0, in_progress: 0, in_review: 0, done: 0 }
                );
                setActivities(
                    (snapshot.activities || []).map((item) =>
                        storedActivityToView(item, projectNameRef.current)
                    )
                );
                setNextAction(snapshot.next_action || null);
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
            if (body.event === "resync_required") {
                return Promise.all([refreshTasks(), refreshExports()])
                    .then(() => true)
                    .catch((error) => {
                        setStatus(getErrorMessage(error, "Unable to refresh project dashboard"));
                        return false;
                    });
            }

            if (
                [
                    "annotations_saved",
                    "annotation_reviewed",
                    "image_committed",
                    "export_completed",
                    "export_queued",
                    "export_failed",
                    "auto_label_completed",
                    "auto_label_failed",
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
        nextAction,
        loading,
        status,
        refresh: load,
        stats: { totalImages, pendingReview, approved, exports: exports.length, completion },
    };
}
