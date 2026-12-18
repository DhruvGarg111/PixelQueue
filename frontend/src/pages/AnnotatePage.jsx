import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { useAnnotationStore } from "../store/annotationStore";
import { useAnnotationTask } from "../hooks/useAnnotationTask";
import { useImageUpload } from "../hooks/useImageUpload";
import { useProjectImageTasks } from "../hooks/useProjectImageTasks";
import { AnnotationSidebar } from "../components/AnnotationSidebar";
import { CanvasStage } from "../components/CanvasStage";
import { ToolStrip } from "../components/ToolStrip";
import { BreadcrumbBar } from "../components/BreadcrumbBar";
import { ActionBar } from "../components/ActionBar";
import { Button } from "../components/ui/Button";
import { Skeleton } from "../components/ui/Skeleton";
import { useToast } from "../components/ui/Toaster";
import { cn } from "../lib/utils";

const AUTO_LABEL_STATES = {
    queued: { label: "Auto-label queued", tone: "text-warning" },
    completed: { label: "Auto-label complete", tone: "text-success" },
    failed: { label: "Auto-label failed", tone: "text-danger" },
};

export function AnnotatePage() {
    const { projectId = "" } = useParams();
    const annotations = useAnnotationStore((state) => state.annotations);
    const undo = useAnnotationStore((state) => state.undo);
    const redo = useAnnotationStore((state) => state.redo);
    const canUndo = useAnnotationStore((state) => state._past.length > 0);
    const canRedo = useAnnotationStore((state) => state._future.length > 0);
    const [inspectorOpen, setInspectorOpen] = useState(true);
    const { toast } = useToast();
    const {
        items: imageTasks,
        loading: imageTasksLoading,
        refresh: refreshImages,
    } = useProjectImageTasks(projectId);
    const {
        task,
        revision,
        status,
        saveState,
        saveError,
        conflictRevision,
        autoLabelState,
        draftToRecover,
        restoreDraft,
        discardDraft,
        handleLoadNext,
        loadNext,
        loadTask,
        onAutoLabel,
        onNoObjects,
        reloadFromServer,
        replaceLocal,
    } = useAnnotationTask(projectId);
    const { uploads, summary, uploading, stateLabels, onUpload } = useImageUpload(projectId, {
        onComplete: async () => {
            await loadNext();
            await refreshImages();
        },
    });

    const currentIndex = useMemo(() => {
        const index = imageTasks.findIndex((item) => item.image_id === task?.image_id);
        return index >= 0 ? index : 0;
    }, [imageTasks, task?.image_id]);
    const autoLabelBadge = AUTO_LABEL_STATES[autoLabelState];
    const projectName = `Project ${String(projectId).slice(0, 8)}`;

    useEffect(() => {
        if (saveState === "saved")
            toast({
                title: "Changes saved",
                description: `Revision ${revision} is synced to the project.`,
                tone: "success",
            });
        if (saveState === "error")
            toast({
                title: "Save failed",
                description: saveError?.message || "Your changes will retry after the next edit.",
                tone: "danger",
            });
    }, [revision, saveError, saveState, toast]);

    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-page font-sans text-ink">
            <BreadcrumbBar
                projectId={projectId}
                projectName={projectName}
                currentIndex={currentIndex}
                total={imageTasks.length}
                undo={undo}
                redo={redo}
                canUndo={canUndo}
                canRedo={canRedo}
                saveState={saveState}
                saveError={saveError}
            />
            {draftToRecover && (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-warning-light bg-warning-light px-4 py-2.5 text-xs text-warning">
                    <div className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                            history
                        </span>
                        <span>
                            Unsaved local draft found from a previous session (rev{" "}
                            {draftToRecover.revision}).
                        </span>
                    </div>
                    <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={discardDraft}>
                            Discard
                        </Button>
                        <Button size="sm" onClick={restoreDraft}>
                            Restore draft
                        </Button>
                    </div>
                </div>
            )}
            {saveState === "conflict" && (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-warning-light bg-warning-light px-4 py-2.5 text-xs text-warning">
                    <div className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                            warning
                        </span>
                        <span>
                            Newer changes exist on the server (revision {conflictRevision}). Your
                            local draft is preserved.
                        </span>
                    </div>
                    <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => reloadFromServer()}>
                            Reload
                        </Button>
                        <Button size="sm" onClick={() => replaceLocal()}>
                            Keep local
                        </Button>
                    </div>
                </div>
            )}
            {saveState === "error" && saveError && (
                <div className="flex shrink-0 items-center gap-2 border-b border-danger-light bg-danger-light px-4 py-2.5 text-xs text-danger">
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                        error
                    </span>
                    Save failed: {saveError.message}. Your changes will retry after the next edit.
                </div>
            )}
            {uploads.length > 0 && (
                <div className="z-20 flex max-h-32 shrink-0 flex-col gap-1 overflow-y-auto border-b border-line bg-surface px-4 py-2 thin-scrollbar">
                    {uploads.map((row) => (
                        <div
                            key={row.id}
                            className="flex items-center justify-between gap-3 text-xs"
                        >
                            <span className="truncate text-secondary">{row.name}</span>
                            <span
                                className={cn(
                                    "font-mono text-[10px] uppercase tracking-wider",
                                    row.state === "completed" && "text-success",
                                    row.state === "failed" && "text-danger",
                                    row.state !== "completed" &&
                                        row.state !== "failed" &&
                                        "text-warning"
                                )}
                            >
                                {stateLabels[row.state]}
                            </span>
                        </div>
                    ))}
                    {summary && (
                        <p className="border-t border-line pt-1 text-xs text-secondary">
                            Uploaded {summary.ok} of {summary.total}
                            {summary.failed ? `; ${summary.failed} failed` : ""}.
                        </p>
                    )}
                </div>
            )}
            <div className="relative flex min-h-0 flex-1">
                <ToolStrip />
                <section
                    className="workspace-canvas relative min-w-0 flex-1 overflow-hidden"
                    aria-label="Annotation canvas"
                >
                    {!task?.image ? (
                        imageTasksLoading ? (
                            <div className="flex h-full items-center justify-center p-8">
                                <div className="w-full max-w-3xl">
                                    <Skeleton className="aspect-[16/10] w-full" />
                                    <div className="mt-3 flex justify-center gap-2">
                                        <Skeleton className="h-8 w-24" />
                                        <Skeleton className="h-8 w-24" />
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                                <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary-subtle text-primary">
                                    <span
                                        className="material-symbols-outlined text-[24px]"
                                        aria-hidden="true"
                                    >
                                        image
                                    </span>
                                </span>
                                <h2 className="font-display text-lg font-semibold text-ink">
                                    No image selected
                                </h2>
                                <p className="mt-2 max-w-sm text-sm leading-6 text-secondary">
                                    Upload images or load the next task to start annotating.
                                </p>
                                <Button onClick={handleLoadNext} className="mt-5">
                                    Load next image
                                </Button>
                            </div>
                        )
                    ) : (
                        <div className="h-full w-full" style={{ cursor: "crosshair" }}>
                            <CanvasStage
                                imageUrl={task.image.download_url || ""}
                                imageWidth={task.image.width}
                                imageHeight={task.image.height}
                            />
                        </div>
                    )}
                    {inspectorOpen && (
                        <button
                            type="button"
                            className="fixed inset-0 z-30 cursor-default bg-slate-900/40 backdrop-blur-sm lg:hidden"
                            onClick={() => setInspectorOpen(false)}
                            aria-label="Close inspector"
                        />
                    )}
                </section>
                <div
                    className={cn(
                        "fixed bottom-0 right-0 top-13 z-40 w-[min(88vw,340px)] transition-transform duration-200 lg:static lg:z-auto lg:block lg:w-[300px] lg:translate-x-0",
                        inspectorOpen ? "translate-x-0" : "translate-x-full lg:hidden"
                    )}
                >
                    <AnnotationSidebar
                        imageTasks={imageTasks}
                        currentImageId={task?.image_id}
                        onSelectImage={loadTask}
                        imageTasksLoading={imageTasksLoading}
                    />
                </div>
                <button
                    type="button"
                    onClick={() => setInspectorOpen((value) => !value)}
                    className="absolute right-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-secondary shadow-md lg:hidden"
                    aria-label={inspectorOpen ? "Close inspector" : "Open inspector"}
                >
                    <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
                        {inspectorOpen ? "close" : "dock_to_right"}
                    </span>
                </button>
            </div>
            <ActionBar
                onUpload={onUpload}
                uploading={uploading}
                onAutoLabel={onAutoLabel}
                autoLabelDisabled={!task || autoLabelState === "queued"}
                onNext={handleLoadNext}
                autoLabelLabel={autoLabelBadge?.label || "Auto-label"}
                autoLabelState={autoLabelState}
                onNoObjects={task ? onNoObjects : undefined}
                noObjectsDisabled={
                    !task ||
                    annotations.length > 0 ||
                    saveState === "dirty" ||
                    saveState === "saving" ||
                    autoLabelState === "queued"
                }
            />
            <div className="flex h-6 shrink-0 items-center justify-between border-t border-line bg-surface/90 px-4 font-mono text-[10px] tracking-[0.08em] text-secondary">
                <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1.5 font-semibold text-ink">
                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-primary" />
                        {annotations.length}{" "}
                        {annotations.length === 1 ? "annotation" : "annotations"}
                    </span>
                    <span className="text-line-hover">•</span>
                    <span>rev {revision}</span>
                </div>
                <div className="flex items-center gap-2">
                    {autoLabelState === "queued" ? (
                        <span className="flex items-center gap-1.5 font-semibold text-primary">
                            <span className="inline-block h-1.5 w-1.5 animate-ping rounded-full bg-primary" />
                            Auto-labeling in progress
                        </span>
                    ) : autoLabelState === "completed" ? (
                        <span className="flex items-center gap-1 font-semibold text-success">
                            <span className="material-symbols-outlined text-[13px]">
                                check_circle
                            </span>
                            Auto-label synced
                        </span>
                    ) : (
                        <span
                            className={cn(
                                "truncate max-w-[320px]",
                                autoLabelBadge?.tone || "text-quiet"
                            )}
                        >
                            {status}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
}
