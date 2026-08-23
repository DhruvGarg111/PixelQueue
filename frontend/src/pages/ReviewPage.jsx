import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useReviewQueue } from "../hooks/useReviewQueue";
import { ReviewAnnotationCard } from "../components/ReviewAnnotationCard";
import { CanvasStage } from "../components/CanvasStage";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { Dialog } from "../components/ui/Dialog";
import { cn } from "../lib/utils";

// Memoized per task so selecting one does not re-render the whole queue list.
const TaskListItem = React.memo(({ task, isSelected, onSelect }) => {
    return (
        <button
            type="button"
            onClick={() => onSelect(task.id)}
            className={`w-full text-left p-3 rounded flex justify-between items-center transition-colors duration-150 border ${isSelected
                ? "bg-primary/10 border-primary"
                : "bg-background-dark border-primary/20 hover:border-primary/50"
                }`}
        >
            <div>
                <strong className={`font-mono text-sm uppercase tracking-wider ${isSelected ? "text-primary font-bold" : "text-slate-300 font-bold"}`}>
                    Task {task.id.slice(0, 8)}
                </strong>
                <div className="font-mono text-[10px] text-primary/70 mt-1 uppercase font-bold tracking-widest">
                    img: {task.image_id.slice(0, 8)}
                </div>
            </div>
            <Badge variant="secondary" className={`text-[9px] uppercase tracking-wider font-bold py-0.5 px-1.5 h-auto rounded border ${isSelected ? "text-primary border-primary bg-primary/10" : "text-primary/50 border-primary/20 bg-background-dark"}`}>
                {task.status.replace("_", " ")}
            </Badge>
        </button>
    );
});
TaskListItem.displayName = "TaskListItem";

export function ReviewPage() {
    const { projectId = "" } = useParams();
    const {
        tasks, selectedTaskId, setSelectedTaskId,
        bundle, status, bulkProcessing,
        approvedCount, rejectedCount, pendingCount,
        review, approveAll, rejectAll,
    } = useReviewQueue(projectId);

    const [selectedAnnotationId, setSelectedAnnotationId] = useState(null);
    const [comment, setComment] = useState("");
    const [bulkAction, setBulkAction] = useState(null);

    useEffect(() => {
        if (!bundle) {
            setSelectedAnnotationId(null);
            return;
        }
        setSelectedAnnotationId((prev) =>
            prev && bundle.annotations.some((a) => a.id === prev)
                ? prev
                : (bundle.annotations[0]?.id ?? null),
        );
    }, [bundle]);

    const selectedAnnotation = bundle?.annotations.find((a) => a.id === selectedAnnotationId) ?? null;

    const totalCount = approvedCount + rejectedCount + pendingCount;
    const bulkCandidates = bundle
        ? bundle.annotations.filter((a) => a.status !== bulkAction).length
        : 0;

    async function handleReview(action) {
        const ok = await review(selectedAnnotationId, action, comment.trim() || null);
        if (ok !== false) {
            setComment("");
        }
    }

    async function handleBulkConfirm() {
        if (!bulkAction) return;
        const ok = await (bulkAction === "approve" ? approveAll(comment.trim() || null) : rejectAll(comment.trim() || null));
        if (ok !== false) {
            setComment("");
            setBulkAction(null);
        }
    }

    return (
        <div className="flex flex-col gap-6 p-6 overflow-y-auto custom-scrollbar">
            <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-slate-100 font-display mb-2">Review queue</h1>
                    <div className="flex items-center gap-4 text-sm text-slate-400">
                        <span><strong className="text-amber-400">{pendingCount}</strong> pending</span>
                        <span><strong className="text-[#10B981]">{approvedCount}</strong> approved</span>
                        <span><strong className="text-red-400">{rejectedCount}</strong> rejected</span>
                        <span className="text-slate-500">of {totalCount} annotations on this image</span>
                    </div>
                </div>
                <div className="flex items-center gap-4">
                    {status && (
                        <Badge variant="secondary" className="px-3 py-1 font-mono uppercase tracking-wider">
                            {status}
                        </Badge>
                    )}
                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            onClick={() => setBulkAction("reject")}
                            disabled={bundle?.annotations.filter((a) => a.status !== "rejected").length === 0 || bulkProcessing}
                            className="border-red-500/30 text-red-500 hover:bg-red-500/10 hover:border-red-500 font-mono text-[10px] tracking-widest uppercase font-bold gap-2"
                        >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">cancel</span> Reject all
                        </Button>
                        <Button
                            variant="outline"
                            onClick={() => setBulkAction("approve")}
                            disabled={pendingCount === 0 || bulkProcessing}
                            className="border-[#10B981]/30 text-[#10B981] hover:bg-[#10B981]/10 hover:border-[#10B981] font-mono text-[10px] tracking-widest uppercase font-bold gap-2"
                        >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">check_circle</span>
                            {bulkProcessing ? "Processing..." : "Approve all"}
                        </Button>
                    </div>
                </div>
            </header>

            <div className="flex flex-col xl:flex-row gap-6 items-start">
                {/* Left: task queue */}
                <div className="w-full xl:w-72 flex-shrink-0">
                    <div className="flex flex-col max-h-[600px] border border-primary/20 bg-background-dark/80 rounded-lg overflow-hidden">
                        <div className="p-4 border-b border-primary/20">
                            <h2 className="text-sm font-bold text-primary/70 uppercase font-mono tracking-wider">Awaiting review</h2>
                        </div>
                        <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar bg-[#0A1112]">
                            {tasks.map((task) => (
                                <TaskListItem
                                    key={task.id}
                                    task={task}
                                    isSelected={selectedTaskId === task.id}
                                    onSelect={setSelectedTaskId}
                                />
                            ))}
                            {tasks.length === 0 && (
                                <div className="py-12 text-center text-primary/50 text-[11px] font-mono border border-dashed border-primary/30 rounded m-2 uppercase tracking-widest font-bold">
                                    Nothing awaiting review
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Center: read-only canvas */}
                <div className="flex-1 min-w-0 flex flex-col gap-3">
                    {!bundle ? (
                        <div className="flex-1 min-h-[420px] flex flex-col items-center justify-center p-10 border border-dashed border-primary/30 rounded-lg bg-primary/5">
                            <span className="material-symbols-outlined text-[48px] text-primary/30 mb-4" aria-hidden="true">play_circle</span>
                            <h3 className="text-base font-bold text-slate-100 mb-1 font-mono uppercase tracking-widest">No task selected</h3>
                            <p className="text-slate-400 text-center max-w-sm text-sm">Select a task from the queue to review its annotations.</p>
                        </div>
                    ) : (
                        <>
                            <div className="relative flex min-h-[420px] rounded-lg border border-primary/20 bg-[#0A1112] p-2">
                                <div className="w-full">
                                    <CanvasStage
                                        imageUrl={bundle.image?.download_url || ""}
                                        imageWidth={bundle.image?.width}
                                        imageHeight={bundle.image?.height}
                                        readOnly
                                        annotations={bundle.annotations}
                                        highlightedId={selectedAnnotationId}
                                        dimNonSelected
                                        onSelectAnnotation={setSelectedAnnotationId}
                                    />
                                </div>
                            </div>
                            {bundle.annotations.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                    {bundle.annotations.map((ann) => (
                                        <div key={ann.id} className="w-full sm:w-64">
                                            <ReviewAnnotationCard
                                                annotation={ann}
                                                selected={selectedAnnotationId === ann.id}
                                                onSelect={setSelectedAnnotationId}
                                            />
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-center font-mono text-[11px] uppercase tracking-widest text-primary/50 border border-dashed border-primary/20 rounded-lg bg-primary/5 py-6 font-bold">
                                    No annotations on this image
                                </p>
                            )}
                        </>
                    )}
                </div>

                {/* Right: selected annotation details */}
                <div className="w-full xl:w-80 flex-shrink-0">
                    {!selectedAnnotation ? (
                        <div className="rounded-lg border border-primary/20 bg-background-dark/80 p-6 text-sm text-slate-400">
                            Select an annotation on the canvas to review it.
                        </div>
                    ) : (
                        <div className="rounded-lg border border-primary/20 bg-background-dark/80 p-5">
                            <div className="flex items-center justify-between gap-3 mb-4">
                                <h2 className="font-display text-lg font-bold text-slate-100 truncate">
                                    {selectedAnnotation.label || "Untitled"}
                                </h2>
                                <Badge
                                    variant={selectedAnnotation.status === "approved" ? "success" : selectedAnnotation.status === "rejected" ? "destructive" : "warning"}
                                    className="font-bold uppercase"
                                >
                                    {selectedAnnotation.status}
                                </Badge>
                            </div>

                            <dl className="grid grid-cols-2 gap-3 mb-5 font-mono text-xs">
                                <div className="rounded border border-primary/20 bg-background-dark px-3 py-2">
                                    <dt className="text-primary/60 uppercase tracking-wider text-[10px] font-bold mb-1">Type</dt>
                                    <dd className="text-slate-100 font-bold uppercase">{selectedAnnotation.geometry.type}</dd>
                                </div>
                                <div className="rounded border border-primary/20 bg-background-dark px-3 py-2">
                                    <dt className="text-primary/60 uppercase tracking-wider text-[10px] font-bold mb-1">Source</dt>
                                    <dd className={cn("font-bold uppercase", selectedAnnotation.source === "manual" ? "text-slate-100" : "text-primary")}>
                                        {selectedAnnotation.source}
                                    </dd>
                                </div>
                                {selectedAnnotation.confidence != null && (
                                    <div className="rounded border border-primary/20 bg-background-dark px-3 py-2">
                                        <dt className="text-primary/60 uppercase tracking-wider text-[10px] font-bold mb-1">Confidence</dt>
                                        <dd className="text-slate-100 font-bold">{(selectedAnnotation.confidence * 100).toFixed(0)}%</dd>
                                    </div>
                                )}
                            </dl>

                            <div className="space-y-1.5 mb-5">
                                <label htmlFor="review-comment" className="text-xs font-semibold text-slate-300">
                                    Comment (optional)
                                </label>
                                <textarea
                                    id="review-comment"
                                    value={comment}
                                    onChange={(event) => setComment(event.target.value)}
                                    placeholder="Notes for the annotator..."
                                    rows={3}
                                    className="w-full rounded border border-primary/20 bg-background-dark/50 px-3 py-2 text-sm text-slate-100 outline-none transition-colors duration-150 placeholder:text-slate-500 focus:border-primary focus:ring-1 focus:ring-primary resize-y"
                                />
                            </div>

                            <div className="flex gap-2">
                                <Button
                                    variant="outline"
                                    disabled={bulkProcessing}
                                    onClick={() => handleReview("reject")}
                                    className="flex-1 border-red-500/30 text-red-500 hover:bg-red-500/10 hover:border-red-500 font-mono text-[10px] tracking-widest uppercase font-bold gap-2"
                                >
                                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">cancel</span> Reject
                                </Button>
                                <Button
                                    variant="outline"
                                    disabled={bulkProcessing}
                                    onClick={() => handleReview("approve")}
                                    className="flex-1 border-[#10B981]/30 text-[#10B981] hover:bg-[#10B981]/10 hover:border-[#10B981] font-mono text-[10px] tracking-widest uppercase font-bold gap-2"
                                >
                                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">check_circle</span> Approve
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <Dialog
                open={Boolean(bulkAction)}
                onClose={() => setBulkAction(null)}
                title={bulkAction === "approve" ? "Approve all annotations" : "Reject all annotations"}
            >
                <p className="text-sm leading-6 text-slate-300">
                    {bulkAction === "approve"
                        ? `Approve ${bulkCandidates} annotation${bulkCandidates === 1 ? "" : "s"} on this image?`
                        : `Reject ${bulkCandidates} annotation${bulkCandidates === 1 ? "" : "s"} on this image?`}
                </p>
                <div className="mt-6 flex justify-end gap-3">
                    <Button type="button" variant="ghost" onClick={() => setBulkAction(null)}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        variant={bulkAction === "reject" ? "destructive" : "default"}
                        onClick={handleBulkConfirm}
                        disabled={bulkProcessing}
                    >
                        {bulkAction === "approve" ? "Approve all" : "Reject all"}
                    </Button>
                </div>
            </Dialog>
        </div>
    );
}
