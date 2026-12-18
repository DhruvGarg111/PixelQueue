import { apiRequest } from "./client";

export async function login(email, password) {
    return apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
    });
}

export async function register(fullName, email, password) {
    return apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName, email, password }),
    });
}

export async function logout() {
    return apiRequest("/api/v1/auth/logout", {
        method: "POST",
        retryOnAuth: false,
    });
}

export async function getMe() {
    return apiRequest("/api/v1/me");
}

export async function searchUsers(query, projectId) {
    const value = query.trim();
    if (!value || !projectId) {
        return [];
    }
    return apiRequest(
        `/api/v1/users?project_id=${encodeURIComponent(projectId)}&query=${encodeURIComponent(value)}`
    );
}

export async function listProjects() {
    return apiRequest("/api/v1/projects");
}

export async function createProject(name, description) {
    return apiRequest("/api/v1/projects", {
        method: "POST",
        body: JSON.stringify({ name, description }),
    });
}

export async function deleteProject(projectId) {
    return apiRequest(`/api/v1/projects/${projectId}`, {
        method: "DELETE",
    });
}

export async function listProjectMembers(projectId) {
    return apiRequest(`/api/v1/projects/${projectId}/members`);
}

export async function upsertProjectMember(projectId, payload) {
    return apiRequest(`/api/v1/projects/${projectId}/members`, {
        method: "POST",
        body: JSON.stringify(payload),
    });
}

export async function presignUpload(projectId, fileName, contentType, options = {}) {
    return apiRequest(`/api/v1/projects/${projectId}/images/presign-upload`, {
        method: "POST",
        body: JSON.stringify({ file_name: fileName, content_type: contentType }),
        ...options,
    });
}

export async function commitUpload(projectId, payload, options = {}) {
    return apiRequest(`/api/v1/projects/${projectId}/images/commit-upload`, {
        method: "POST",
        body: JSON.stringify(payload),
        ...options,
    });
}

export async function nextTask(projectId, excludeTaskId) {
    const query = excludeTaskId ? `?exclude_task_id=${encodeURIComponent(excludeTaskId)}` : "";
    return apiRequest(`/api/v1/projects/${projectId}/tasks/next${query}`);
}

export async function listTasks(projectId, status, imageLimit = 0, limit = 0) {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (imageLimit > 0) params.set("include_images", String(imageLimit));
    if (limit > 0) params.set("limit", String(limit));
    const query = params.size ? `?${params.toString()}` : "";
    return apiRequest(`/api/v1/projects/${projectId}/tasks${query}`);
}

export async function getTaskStats(projectId) {
    return apiRequest(`/api/v1/projects/${projectId}/task-stats`);
}

export async function getProjectDashboard(projectId) {
    return apiRequest(`/api/v1/projects/${projectId}/dashboard`);
}

export async function getImage(projectId, imageId) {
    return apiRequest(`/api/v1/projects/${projectId}/images/${imageId}`);
}

export async function getAnnotations(imageId) {
    return apiRequest(`/api/v1/images/${imageId}/annotations`);
}

export async function saveAnnotations(imageId, payload) {
    return apiRequest(`/api/v1/images/${imageId}/annotations`, {
        method: "PUT",
        body: JSON.stringify(payload),
    });
}

export async function triggerAutoLabel(imageId) {
    return apiRequest(`/api/v1/images/${imageId}/auto-label`, { method: "POST" });
}

export async function getAutoLabelJob(jobId) {
    return apiRequest(`/api/v1/auto-label-jobs/${jobId}`);
}

export async function reviewAnnotation(annotationId, action, comment) {
    return apiRequest(`/api/v1/annotations/${annotationId}/review`, {
        method: "POST",
        body: JSON.stringify({ action, comment }),
    });
}

export async function bulkReviewAnnotations(items) {
    return apiRequest("/api/v1/annotations/bulk-review", {
        method: "POST",
        body: JSON.stringify({ items }),
    });
}

export async function reviewTask(taskId, action, comment) {
    return apiRequest(`/api/v1/tasks/${taskId}/review`, {
        method: "POST",
        body: JSON.stringify({ action, comment }),
    });
}

export async function createExport(projectId, format) {
    return apiRequest(`/api/v1/projects/${projectId}/exports`, {
        method: "POST",
        body: JSON.stringify({ format }),
    });
}

export async function listExports(projectId) {
    return apiRequest(`/api/v1/projects/${projectId}/exports`);
}
