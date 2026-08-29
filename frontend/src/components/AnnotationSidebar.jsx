import React from "react";
import { useAnnotationStore } from "../store/annotationStore";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Badge } from "./ui/Badge";
import { ScrollArea } from "./ui/ScrollArea";
import { cn } from "../lib/utils";
import { ImageThumbnails } from "./ImageThumbnails";

const AnnotationItem = React.memo(function AnnotationItem({
    item,
    idx,
    isSelected,
    selectAnnotation,
    updateAnnotation,
    removeAnnotation,
}) {
    const icon = item.geometry.type === "polygon" ? "polyline" : "select_all";
    return (
        <article
            className={cn(
                "rounded-lg border border-line bg-surface p-3 shadow-xs transition-[border-color,box-shadow]",
                isSelected
                    ? "border-primary shadow-sm before:absolute before:bottom-0 before:left-0 before:top-0 before:w-1 before:bg-primary"
                    : "hover:border-line-hover"
            )}
            onClick={() => selectAnnotation(item.id)}
        >
            <div className="flex items-center justify-between gap-3">
                <button
                    type="button"
                    className="flex min-w-0 items-center gap-2 text-left"
                    onClick={() => selectAnnotation(item.id)}
                >
                    <span
                        className={cn(
                            "material-symbols-outlined text-[18px]",
                            isSelected ? "text-primary" : "text-quiet"
                        )}
                        aria-hidden="true"
                    >
                        {icon}
                    </span>
                    <span className="truncate text-xs font-semibold text-ink">
                        {item.label || `Annotation ${idx + 1}`}
                    </span>
                </button>
                <Badge variant="secondary" className="px-1.5 py-0.5 text-[9px]">
                    {item.geometry.type}
                </Badge>
            </div>
            <Input
                value={item.label}
                onChange={(event) => updateAnnotation(item.id, { label: event.target.value })}
                onClick={(event) => event.stopPropagation()}
                placeholder="Label"
                className="mt-3 h-9 text-xs"
            />
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-medium text-secondary">
                <span className="capitalize">{item.source}</span>
                <span className="text-line-hover">•</span>
                <span
                    className={
                        item.status === "approved"
                            ? "text-success"
                            : item.status === "rejected"
                              ? "text-danger"
                              : "text-warning"
                    }
                >
                    {item.status}
                </span>
                {item.confidence != null && (
                    <>
                        <span className="text-line-hover">•</span>
                        <span>{Math.round(item.confidence * 100)}% confidence</span>
                    </>
                )}
            </div>
            {isSelected && (
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                        event.stopPropagation();
                        removeAnnotation(item.id);
                    }}
                    className="mt-3 h-8 w-full justify-start text-danger hover:bg-danger-light hover:text-danger"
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

    return (
        <aside
            className="flex h-full w-full min-w-0 flex-col overflow-hidden border-l border-line bg-surface"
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
                    {annotations.map((item, idx) => (
                        <div key={item.id} className="relative overflow-hidden rounded-lg">
                            <AnnotationItem
                                item={item}
                                idx={idx}
                                isSelected={selectedId === item.id}
                                selectAnnotation={selectAnnotation}
                                updateAnnotation={updateAnnotation}
                                removeAnnotation={removeAnnotation}
                            />
                        </div>
                    ))}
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
