import React from "react";
import { useAnnotationStore } from "../store/annotationStore";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Badge } from "./ui/Badge";
import { ScrollArea } from "./ui/ScrollArea";
import { useToast } from "./ui/Toaster";
import { cn } from "../lib/utils";
import { ImageThumbnails } from "./ImageThumbnails";

const AnnotationItem = React.memo(function AnnotationItem({
    item,
    idx,
    isSelected,
    isBelowThreshold = false,
    selectAnnotation,
    updateAnnotation,
    removeAnnotation,
}) {
    const icon = item.geometry.type === "polygon" ? "polyline" : "select_all";
    const confidencePct = item.confidence != null ? Math.round(item.confidence * 100) : null;

    return (
        <article
            className={cn(
                "group relative rounded-xl border bg-surface/90 p-3.5 shadow-xs backdrop-blur-xs transition-all duration-150",
                isSelected
                    ? "border-primary bg-primary-subtle/40 shadow-xs ring-1 ring-primary/30"
                    : isBelowThreshold
                      ? "border-line-hover hover:border-line"
                      : "border-line hover:border-line-hover hover:shadow-xs",
                isBelowThreshold &&
                    "border-dashed bg-muted/40 opacity-40 grayscale-[25%] hover:opacity-75"
            )}
            onClick={() => selectAnnotation(item.id)}
            data-testid={`annotation-item-${item.id}`}
            data-below-threshold={isBelowThreshold ? "true" : "false"}
        >
            <div className="flex items-center justify-between gap-3">
                <button
                    type="button"
                    className="flex min-w-0 items-center gap-2 text-left"
                    onClick={() => selectAnnotation(item.id)}
                >
                    <span
                        className={cn(
                            "material-symbols-outlined text-[19px] transition-colors",
                            isSelected ? "text-primary" : "text-quiet group-hover:text-secondary"
                        )}
                        aria-hidden="true"
                    >
                        {icon}
                    </span>
                    <span className="truncate text-xs font-semibold text-ink">
                        {item.label || `Annotation ${idx + 1}`}
                    </span>
                </button>
                <div className="flex items-center gap-1.5">
                    {isBelowThreshold && (
                        <Badge
                            variant="destructive"
                            className="px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider"
                        >
                            Below threshold
                        </Badge>
                    )}
                    <Badge
                        variant="secondary"
                        className="px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider"
                    >
                        {item.geometry.type}
                    </Badge>
                </div>
            </div>

            <Input
                value={item.label ?? ""}
                onChange={(event) => updateAnnotation(item.id, { label: event.target.value })}
                onClick={(event) => event.stopPropagation()}
                placeholder="Label name"
                className="mt-2.5 h-8 text-xs font-medium"
            />

            {confidencePct != null && (
                <div className="mt-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-quiet">Confidence</span>
                        <span
                            className={cn(
                                "font-semibold",
                                confidencePct >= 80
                                    ? "text-success"
                                    : confidencePct >= 50
                                      ? "text-warning"
                                      : "text-danger"
                            )}
                        >
                            {confidencePct}%
                        </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                            className={cn(
                                "h-full rounded-full transition-all duration-300",
                                confidencePct >= 80
                                    ? "bg-success"
                                    : confidencePct >= 50
                                      ? "bg-warning"
                                      : "bg-danger"
                            )}
                            style={{ width: `${confidencePct}%` }}
                        />
                    </div>
                </div>
            )}

            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] text-secondary">
                <span className="capitalize">{item.source}</span>
                <span className="text-line-hover">•</span>
                <span
                    className={cn(
                        "rounded px-1.5 py-0.5 uppercase tracking-wider font-semibold",
                        item.status === "approved"
                            ? "bg-success-light text-success"
                            : item.status === "rejected"
                              ? "bg-danger-light text-danger"
                              : "bg-muted text-secondary"
                    )}
                >
                    {item.status}
                </span>
            </div>

            {isSelected && (
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                        event.stopPropagation();
                        removeAnnotation(item.id);
                    }}
                    className="mt-3 h-8 w-full justify-start text-xs font-medium text-danger hover:bg-danger-light hover:text-danger active:scale-[0.99]"
                >
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                        delete
                    </span>
                    Remove annotation
                </Button>
            )}
        </article>
    );
});

export function AnnotationSidebar({
    imageTasks = [],
    currentImageId,
    onSelectImage,
    imageTasksLoading = false,
}) {
    const annotations = useAnnotationStore((state) => state.annotations);
    const selectedId = useAnnotationStore((state) => state.selectedId);
    const selectAnnotation = useAnnotationStore((state) => state.selectAnnotation);
    const updateAnnotation = useAnnotationStore((state) => state.updateAnnotation);
    const removeAnnotation = useAnnotationStore((state) => state.removeAnnotation);
    const confidenceThreshold = useAnnotationStore((state) => state.confidenceThreshold ?? 0);
    const setConfidenceThreshold = useAnnotationStore((state) => state.setConfidenceThreshold);
    const removeAnnotationsBelowConfidence = useAnnotationStore(
        (state) => state.removeAnnotationsBelowConfidence
    );
    const { toast } = useToast();

    const hasConfidenceScores = React.useMemo(
        () => annotations.some((ann) => ann.confidence != null),
        [annotations]
    );

    const normalizedThreshold =
        typeof confidenceThreshold === "number" && Number.isFinite(confidenceThreshold)
            ? Math.max(
                  0,
                  Math.min(
                      1,
                      confidenceThreshold > 1 ? confidenceThreshold / 100 : confidenceThreshold
                  )
              )
            : 0;
    const thresholdPct = Math.round(normalizedThreshold * 100);

    const belowThresholdCount = React.useMemo(() => {
        if (normalizedThreshold <= 0) return 0;
        return annotations.filter(
            (it) =>
                it.confidence != null &&
                it.source !== "manual" &&
                it.confidence < normalizedThreshold
        ).length;
    }, [annotations, normalizedThreshold]);

    const handlePurge = () => {
        if (belowThresholdCount === 0) return;
        const count = removeAnnotationsBelowConfidence(confidenceThreshold);
        if (count > 0) {
            toast({
                title: "Annotations purged",
                description: `Removed ${count} annotation${count === 1 ? "" : "s"} below ${thresholdPct}%.`,
                tone: "success",
            });
        }
    };

    return (
        <aside
            className="flex h-full w-full min-w-0 flex-col overflow-hidden border-l border-line bg-surface/95 backdrop-blur-md"
            aria-label="Annotation inspector"
        >
            <div className="shrink-0 border-b border-line px-4 py-4">
                <div className="flex items-center justify-between gap-3">
                    <h2 className="font-display text-lg font-semibold text-ink">Annotations</h2>
                    <Badge>{annotations.length}</Badge>
                </div>
                <p className="mt-1 text-xs leading-5 text-secondary">
                    Select a region to edit its label and metadata.
                </p>
            </div>
            <div className="shrink-0 border-b border-line px-4 py-3">
                <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">Recent images</span>
                    <span className="font-mono text-[10px] text-quiet">
                        {imageTasks.length || "-"}
                    </span>
                </div>
                <ImageThumbnails
                    items={imageTasks}
                    currentImageId={currentImageId}
                    onSelect={onSelectImage}
                    loading={imageTasksLoading}
                />
            </div>
            <ScrollArea className="min-h-0 flex-1">
                <div className="space-y-3 p-4">
                    {hasConfidenceScores && (
                        <div
                            className="rounded-xl border border-line bg-muted/40 p-3.5 shadow-xs space-y-3"
                            data-testid="confidence-filter-card"
                        >
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                                    <span
                                        className="material-symbols-outlined text-[17px] text-primary"
                                        aria-hidden="true"
                                    >
                                        tune
                                    </span>
                                    <span>Confidence filter</span>
                                </div>
                                <span className="font-mono text-xs font-bold text-primary">
                                    {thresholdPct}%
                                </span>
                            </div>

                            <div className="space-y-1">
                                <input
                                    id="confidence-threshold-slider"
                                    type="range"
                                    min="0"
                                    max="100"
                                    step="1"
                                    value={thresholdPct}
                                    onChange={(e) =>
                                        setConfidenceThreshold(Number(e.target.value) / 100)
                                    }
                                    aria-label="Confidence threshold"
                                    aria-valuetext={`${thresholdPct}%`}
                                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-line-hover accent-primary focus:outline-none"
                                />
                                <div className="flex items-center justify-between text-[10px] font-mono text-quiet">
                                    <span>0%</span>
                                    <span>100%</span>
                                </div>
                            </div>

                            <div className="flex items-center justify-between gap-1.5 pt-0.5">
                                <span className="text-[10px] font-medium text-quiet">Presets</span>
                                <div className="flex items-center gap-1">
                                    {[50, 70, 80].map((preset) => (
                                        <button
                                            key={preset}
                                            type="button"
                                            onClick={() => setConfidenceThreshold(preset / 100)}
                                            className={cn(
                                                "rounded-md px-2 py-0.5 font-mono text-[10px] font-medium transition-colors",
                                                thresholdPct === preset
                                                    ? "bg-primary text-white"
                                                    : "border border-line bg-surface text-secondary hover:bg-hover hover:text-ink"
                                            )}
                                        >
                                            {preset}%
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <Button
                                variant="destructive"
                                size="sm"
                                disabled={belowThresholdCount === 0}
                                onClick={handlePurge}
                                className="h-8 w-full justify-center text-xs font-medium"
                                data-testid="purge-button"
                            >
                                <span
                                    className="material-symbols-outlined text-[16px]"
                                    aria-hidden="true"
                                >
                                    delete_sweep
                                </span>
                                {`Purge ${belowThresholdCount} below ${thresholdPct}%`}
                            </Button>
                        </div>
                    )}

                    {annotations.map((item, idx) => {
                        const isBelowThreshold = Boolean(
                            normalizedThreshold > 0 &&
                            item.confidence != null &&
                            item.source !== "manual" &&
                            item.confidence < normalizedThreshold
                        );

                        return (
                            <AnnotationItem
                                key={item.id}
                                item={item}
                                idx={idx}
                                isSelected={selectedId === item.id}
                                isBelowThreshold={isBelowThreshold}
                                selectAnnotation={selectAnnotation}
                                updateAnnotation={updateAnnotation}
                                removeAnnotation={removeAnnotation}
                            />
                        );
                    })}
                    {annotations.length === 0 && (
                        <div className="flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-line-hover p-6 text-center">
                            <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-primary-subtle text-primary">
                                <span
                                    className="material-symbols-outlined text-[20px]"
                                    aria-hidden="true"
                                >
                                    select_all
                                </span>
                            </span>
                            <p className="text-sm font-medium text-ink">No annotations yet</p>
                            <p className="mt-1 text-xs leading-5 text-secondary">
                                Draw a box or polygon on the canvas.
                            </p>
                        </div>
                    )}
                </div>
            </ScrollArea>
        </aside>
    );
}
