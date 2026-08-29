import { cn } from "../lib/utils";

const STATES = {
    idle: { label: "Ready", tone: "text-secondary", dot: "bg-quiet" },
    dirty: { label: "Unsaved", tone: "text-warning", dot: "bg-warning" },
    saving: { label: "Saving", tone: "text-warning", dot: "bg-warning save-pulse" },
    saved: { label: "Saved", tone: "text-success", dot: "bg-success" },
    conflict: { label: "Conflict", tone: "text-danger", dot: "bg-danger" },
    error: { label: "Save error", tone: "text-danger", dot: "bg-danger" },
};

export function SaveStatus({ state = "idle", error }) {
    const status = STATES[state] || STATES.idle;
    return (
        <div
            className={cn(
                "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium",
                state === "saved" && "bg-success-light",
                status.tone
            )}
            title={error?.message || "Autosave status"}
        >
            <span className={cn("h-2 w-2 rounded-full", status.dot)} aria-hidden="true" />
            <span>{status.label}</span>
        </div>
    );
}
