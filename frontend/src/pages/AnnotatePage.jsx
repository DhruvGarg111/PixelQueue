import { useState } from "react";
import { useParams } from "react-router-dom";
import { useAnnotationStore } from "../store/annotationStore";
import { useAnnotationTask } from "../hooks/useAnnotationTask";
import { useImageUpload } from "../hooks/useImageUpload";
import { AnnotationSidebar } from "../components/AnnotationSidebar";
import { CanvasStage } from "../components/CanvasStage";
import { ToolPalette } from "../components/ToolPalette";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { cn } from "../lib/utils";

const SAVE_STATE_LABELS = {
    idle: { label: "Unsaved", tone: "text-amber-400" },
    dirty: { label: "Unsaved", tone: "text-amber-400" },
    saving: { label: "Saving...", tone: "text-[#F59E0B]" },
    saved: { label: "Saved", tone: "text-[#10B981]" },
    conflict: { label: "Conflict", tone: "text-red-400" },
    error: { label: "Save error", tone: "text-red-400" },
};

const AUTO_LABEL_STATES = {
    queued: { label: "Auto-label queued...", tone: "text-amber-400", pulse: true },
    completed: { label: "Auto-label complete", tone: "text-[#10B981]", pulse: false },
    failed: { label: "Auto-label failed", tone: "text-red-400", pulse: false },
};

export function AnnotatePage() {
    const { projectId = "" } = useParams();
    const annotations = useAnnotationStore((s) => s.annotations);
    const undo = useAnnotationStore((s) => s.undo);
    const redo = useAnnotationStore((s) => s.redo);
    const canUndo = useAnnotationStore((s) => s._past.length > 0);
    const canRedo = useAnnotationStore((s) => s._future.length > 0);

    const [inspectorOpen, setInspectorOpen] = useState(true);

    const manualCount = annotations.filter((item) => item.source === "manual").length;
    const autoCount = annotations.filter((item) => item.source !== "manual").length;

    const {
        task, revision, saveState, saveError, conflictRevision, autoLabelState,
        handleLoadNext, loadNext, onAutoLabel, reloadFromServer, replaceLocal,
    } = useAnnotationTask(projectId);

    const { uploads, summary, uploading, stateLabels, onUpload } = useImageUpload(projectId, {
        onComplete: () => loadNext(),
    });

    const saveBadge = SAVE_STATE_LABELS[saveState] || SAVE_STATE_LABELS.saved;
    const autoLabelBadge = AUTO_LABEL_STATES[autoLabelState];

    return (
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden bg-background-dark font-display text-slate-100">
            <div className="z-10 flex h-14 w-full flex-shrink-0 items-center justify-between gap-3 border-b border-primary/20 bg-background-dark/95 px-4">
                <div className="flex min-w-0 items-center gap-3">
                    {/* Drawing tools */}
                    <ToolPalette />
                    <div className="hidden h-6 w-px bg-primary/20 sm:block" aria-hidden="true" />

                    {/* Undo / redo */}
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={undo}
                            disabled={!canUndo}
                            title="Undo (Ctrl+Z)"
                            aria-label="Undo"
                            className="flex h-8 w-8 items-center justify-center rounded text-primary/60 transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-30"
                        >
                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">undo</span>
                        </button>
                        <button
                            type="button"
                            onClick={redo}
                            disabled={!canRedo}
                            title="Redo (Ctrl+Y)"
                            aria-label="Redo"
                            className="flex h-8 w-8 items-center justify-center rounded text-primary/60 transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-30"
                        >
                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">redo</span>
                        </button>
                    </div>

                    <div className="hidden h-6 w-px bg-primary/20 sm:block" aria-hidden="true" />

                    {/* Workflow actions */}
                    <div className="flex items-center gap-2 overflow-x-auto custom-scrollbar">
                        <Button variant="secondary" size="sm" onClick={handleLoadNext} className="h-8 text-xs font-mono font-bold bg-primary/10 text-primary hover:bg-primary/20 border border-primary/20">
                            <span className="material-symbols-outlined text-[14px] mr-2" aria-hidden="true">fast_forward</span> Next image
                        </Button>
                        <Button variant="outline" size="sm" onClick={onAutoLabel} disabled={!task} className="h-8 text-xs font-mono border-purple-500/30 text-purple-400 hover:bg-purple-500/10 font-bold">
                            <span className="material-symbols-outlined text-[14px] mr-2" aria-hidden="true">memory</span> Auto-label
                        </Button>
                        <label className="inline-flex items-center justify-center rounded text-xs font-bold transition-colors duration-150 border border-primary/20 bg-background-dark text-slate-100 hover:bg-primary/5 hover:text-primary h-8 px-3 cursor-pointer font-mono uppercase tracking-wider">
                            <span className="material-symbols-outlined text-[14px] mr-2" aria-hidden="true">upload</span>
                            {uploading ? "Uploading..." : "Upload images"}
                            <input type="file" accept="image/*" multiple onChange={onUpload} hidden disabled={uploading} />
                        </label>
                    </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                    {autoLabelBadge && (
                        <span className={cn("font-mono text-[11px] font-bold", autoLabelBadge.tone, autoLabelBadge.pulse && "animate-pulse")}>
                            {autoLabelBadge.label}
                        </span>
                    )}
                    <div className="flex items-center gap-2 rounded border border-primary/20 bg-primary/5 px-2.5 py-1" title={saveError || "Autosave status"}>
                        <span className={cn("relative inline-flex h-2 w-2 rounded-full", saveState === "saved" ? "bg-[#10B981]" : "bg-amber-400 animate-pulse")} aria-hidden="true" />
                        <span className={cn("font-mono text-[11px] font-bold", saveBadge.tone)}>{saveBadge.label}</span>
                    </div>
                    <div className="hidden xl:flex items-center gap-3 ml-1 text-xs font-mono text-primary/70 font-bold">
                        <span className="flex gap-1.5 items-center">TOT: <strong className="text-slate-100">{annotations.length}</strong></span>
                        <span className="flex gap-1.5 items-center">MAN: <strong className="text-slate-100">{manualCount}</strong></span>
                        <span className="flex gap-1.5 items-center text-primary">
                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">memory</span> AUTO: <strong className="text-primary">{autoCount}</strong>
                        </span>
                        <Badge variant="outline" className="border-primary/30 text-primary">REV {revision}</Badge>
                    </div>
                    <button
                        type="button"
                        onClick={() => setInspectorOpen((open) => !open)}
                        aria-expanded={inspectorOpen}
                        aria-label={inspectorOpen ? "Hide inspector" : "Show inspector"}
                        title="Toggle inspector"
                        className="flex h-8 w-8 items-center justify-center rounded text-primary/60 transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                    >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                            {inspectorOpen ? "panel_right_close" : "panel_right_open"}
                        </span>
                    </button>
                </div>
            </div>

            {saveState === "conflict" && (
                <div className="z-10 flex flex-wrap items-center justify-between gap-3 border-b border-amber-400/30 bg-amber-400/10 px-4 py-2">
                    <p className="text-xs text-amber-300">
                        Your unsaved changes conflict with newer changes on the server (revision {conflictRevision}). Your local draft is kept until you choose.
                    </p>
                    <div className="flex shrink-0 gap-2">
                        <Button size="sm" variant="outline" onClick={() => reloadFromServer()}>
                            Reload
                        </Button>
                        <Button size="sm" variant="default" onClick={() => replaceLocal()}>
                            Replace
                        </Button>
                    </div>
                </div>
            )}

            {saveState === "error" && saveError && (
                <div className="z-10 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-300">
                    Save failed: {saveError.message}. Your changes are still here; they will retry on the next edit.
                </div>
            )}

            {uploads.length > 0 && (
                <div className="z-10 flex max-h-44 flex-col gap-1 overflow-y-auto border-b border-primary/20 bg-background-dark/95 px-4 py-2 custom-scrollbar">
                    {uploads.map((row) => (
                        <div key={row.id} className="flex items-center justify-between gap-3 text-xs" title={row.message || row.name}>
                            <span className="truncate font-medium text-slate-300">{row.name}</span>
                            <span className={cn(
                                "shrink-0 font-mono font-bold uppercase tracking-wider",
                                row.state === "completed" && "text-[#10B981]",
                                row.state === "failed" && "text-red-400",
                                (row.state === "uploading" || row.state === "committing" || row.state === "reading") && "text-amber-400",
                            )}>
                                {stateLabels[row.state]}
                            </span>
                        </div>
                    ))}
                    {summary && (
                        <p className="border-t border-primary/10 pt-1 text-xs text-slate-400">
                            {summary.failed === 0
                                ? `Uploaded ${summary.ok} of ${summary.total} images.`
                                : `Uploaded ${summary.ok} of ${summary.total} images; ${summary.failed} failed.`}
                        </p>
                    )}
                </div>
            )}

            <div className="flex flex-1 min-h-0 bg-background-dark/50 p-4">
                <div className="flex-1 relative flex overflow-hidden rounded bg-[#0A1112] shadow-none min-h-[400px]">
                    {!task?.image ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center m-8 border border-primary/20 rounded-lg bg-primary/5">
                            <span className="material-symbols-outlined text-[48px] text-primary/30 mb-4" aria-hidden="true">desktop_windows</span>
                            <h3 className="text-base font-bold text-slate-100 mb-1 font-mono uppercase tracking-widest">No image selected</h3>
                            <p className="text-slate-400 text-center max-w-sm text-sm">Upload images or load the next image to start annotating.</p>
                        </div>
                    ) : (
                        <div className="w-full h-full flex items-center justify-center overflow-hidden" style={{ cursor: "crosshair" }}>
                            <CanvasStage imageUrl={task.image.download_url || ""} imageWidth={task.image.width} imageHeight={task.image.height} />
                        </div>
                    )}
                </div>

                {inspectorOpen && (
                    <div
                        className="fixed inset-0 z-30 bg-black/50 lg:hidden"
                        onClick={() => setInspectorOpen(false)}
                        aria-hidden="true"
                    />
                )}
                <div className={cn(
                    "fixed inset-y-0 right-0 z-40 flex w-[85%] max-w-sm transition-transform duration-200 lg:static lg:z-auto lg:ml-4 lg:w-80 lg:max-w-none lg:translate-x-0",
                    inspectorOpen ? "translate-x-0" : "translate-x-full lg:hidden",
                )}>
                    {task?.image ? (
                        <div className="h-full w-full overflow-y-auto custom-scrollbar">
                            <AnnotationSidebar />
                        </div>
                    ) : (
                        <div className="flex h-full w-full items-center justify-center rounded border border-primary/20 bg-background-dark/80">
                            <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-primary/50 animate-pulse">No image selected</span>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
