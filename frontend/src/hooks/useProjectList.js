import { useCallback, useEffect, useState } from "react";
import { createProject, deleteProject, getMe, listProjects } from "../api";
import { useAuthStore } from "../store/authStore";
import { getErrorMessage } from "../utils/error";

/**
 * Manages the project list: loading, creating, and deleting projects.
 */
export const useProjectList = () => {
    const setMe = useAuthStore((s) => s.setMe);

    const [projects, setProjects] = useState([]);
    const [status, setStatus] = useState(null);
    const [loading, setLoading] = useState(false);
    const [initializing, setInitializing] = useState(true);

    const isErrorStatus = status ? /fail|error/i.test(status) : false;

    const load = useCallback(async () => {
        const [meData, projectData] = await Promise.all([getMe(), listProjects()]);
        setMe(meData);
        setProjects(projectData);
    }, [setMe]);

    useEffect(() => {
        load()
            .catch((err) => setStatus(getErrorMessage(err, "Load failed")))
            .finally(() => setInitializing(false));
    }, [load]);

    const onCreate = useCallback(
        async (name, description) => {
            setLoading(true);
            setStatus(null);
            try {
                await createProject(name, description);
                await load();
                setStatus("Project created");
                return true;
            } catch (err) {
                setStatus(getErrorMessage(err, "Create failed"));
                return false;
            } finally {
                setLoading(false);
            }
        },
        [load]
    );

    const onDelete = useCallback(
        async (projectId) => {
            setLoading(true);
            setStatus(null);
            try {
                await deleteProject(projectId);
                await load();
                setStatus("Project deleted");
                return true;
            } catch (err) {
                setStatus(getErrorMessage(err, "Delete failed"));
                return false;
            } finally {
                setLoading(false);
            }
        },
        [load]
    );

    return {
        projects,
        status,
        loading,
        initializing,
        isErrorStatus,
        onCreate,
        onDelete,
    };
};
