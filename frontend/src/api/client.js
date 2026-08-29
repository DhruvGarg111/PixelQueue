import { useAuthStore } from "../store/authStore";

// Same-origin API access: browser code uses relative /api paths in both
// development (Vite proxy) and production (FastAPI serves the SPA), so no
// separately-configured API origin is required (plan §6.3). VITE_API_URL
// remains an explicit override for advanced split deployments.
const configuredApiUrl = import.meta.env.VITE_API_URL || "";
const API_URL = (configuredApiUrl ?? "").replace(/\/+$/, "");

function getCookie(name) {
    if (typeof document === "undefined") return null;
    const value = `; ${document.cookie}`;
    const parts = value.split(`; ${name}=`);
    if (parts.length === 2) return decodeURIComponent(parts.pop().split(";").shift());
    return null;
}

/**
 * Structured API error. `status` is the HTTP status, `code` an optional
 * machine-readable code from the server, `detail` the raw detail payload,
 * and `currentRevision` the server-side annotation revision when a save
 * conflicts (HTTP 409).
 */
export class ApiError extends Error {
    constructor(status, message, { code = null, detail = null, currentRevision = null } = {}) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.code = code;
        this.detail = detail;
        this.currentRevision = currentRevision;
    }
}

// Shared in-flight refresh: concurrent 401 responses rotate the session once.
let refreshPromise = null;

async function refreshSession() {
    if (!refreshPromise) {
        refreshPromise = (async () => {
            try {
                await apiRequest("/api/v1/auth/refresh", {
                    method: "POST",
                    retryOnAuth: false,
                });
                return true;
            } catch {
                useAuthStore.getState().clear();
                return false;
            } finally {
                refreshPromise = null;
            }
        })();
    }
    return refreshPromise;
}

async function readErrorBody(response) {
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
        try {
            return await response.json();
        } catch {
            return null;
        }
    }
    const text = await response.text();
    return text || null;
}

function toApiError(response, body) {
    let message = `HTTP ${response.status}`;
    let code = null;
    let detail = null;
    let currentRevision = null;

    if (typeof body === "string" && body) {
        message = body;
        detail = body;
    } else if (body && typeof body === "object") {
        detail = body.detail ?? null;
        if (typeof detail === "string") {
            message = detail;
            code = typeof body.code === "string" ? body.code : null;
        } else if (detail && typeof detail === "object") {
            message = typeof detail.message === "string" ? detail.message : message;
            code = typeof detail.code === "string" ? detail.code : null;
            currentRevision =
                typeof detail.current_revision === "number" ? detail.current_revision : null;
        }
    }

    return new ApiError(response.status, message, { code, detail, currentRevision });
}

export async function apiRequest(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;

    if (!headers.has("Content-Type") && options.body && !isFormData) {
        headers.set("Content-Type", "application/json");
    }

    // Attach CSRF Token for mutating requests
    const method = (options.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        const csrfToken = getCookie("csrf_token");
        if (csrfToken) {
            headers.set("X-CSRF-Token", csrfToken);
        }
    }

    const response = await fetch(`${API_URL}${path}`, {
        ...options,
        headers,
        cache: options.cache ?? "no-store",
        credentials: "include",
    });

    const shouldRetryWithRefresh =
        response.status === 401 &&
        options.retryOnAuth !== false &&
        !path.startsWith("/api/v1/auth/");

    if (shouldRetryWithRefresh) {
        const refreshed = await refreshSession();
        if (!refreshed) {
            throw new ApiError(response.status, "unauthorized", { detail: "unauthorized" });
        }
        return apiRequest(path, { ...options, retryOnAuth: false });
    }

    if (!response.ok) {
        const body = await readErrorBody(response);
        if (response.status === 401) {
            useAuthStore.getState().clear();
        }
        throw toApiError(response, body);
    }

    if (response.status === 204) {
        return {};
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
        return await response.json();
    }

    return await response.text();
}

export { API_URL };
