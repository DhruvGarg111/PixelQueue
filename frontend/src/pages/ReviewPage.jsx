import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useReviewQueue } from "../hooks/useReviewQueue";
import { ReviewAnnotationCard } from "../components/ReviewAnnotationCard";
import { CanvasStage } from "../components/CanvasStage";
import { EmptyState } from "../components/EmptyState";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { Dialog } from "../components/ui/Dialog";
import { ScrollArea } from "../components/ui/ScrollArea";
import { Skeleton } from "../components/ui/Skeleton";
import { cn } from "../lib/utils";

const TaskListItem = React.memo(({ task, isSelected, onSelect, onRefreshImage }) => {
    const [imgError, setImgError] = useState(false);
    const [lastUrl, setLastUrl] = useState(task.image?.download_url);

    if (task.image?.download_url !== lastUrl) {
        setLastUrl(task.image?.download_url);
        setImgError(false);
    }

    const handleImgError = () => {
        if (!imgError && onRefreshImage) {
            setImgError(true);
            onRefreshImage(task.id);
        }
    };

    return (
        <button
            type="button"
            onClick={() => onSelect(task.id)}
            className={cn(
                "group relative w-full rounded-xl border p-3 text-left transition-all duration-150 active:scale-[0.99]",
                isSelected
                    ? "border-primary bg-primary-subtle/80 shadow-xs ring-1 ring-primary/25"
                    : "border-line bg-surface/90 backdrop-blur-xs hover:border-primary/40 hover:bg-muted/60"
            )}
        >
            <div className="flex items-center gap-3">
                <span className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-muted shadow-xs transition-transform duration-150 group-hover:scale-[1.02]">
                    {task.image?.download_url && !imgError ? (
                        <img
                            src={task.image.download_url}
                            alt=""
                            className="h-full w-full object-cover"
                            onError={handleImgError}
                        />
                    ) : (
                        <span
                            className="material-symbols-outlined text-[21px] text-quiet"
                            aria-hidden="true"
                        >
                            image
                        </span>
                    )}
                </span>
                <span className="min-w-0 flex-1">
                    <span
                        className={cn(
                            "block truncate text-sm font-semibold",
                            isSelected ? "text-primary" : "text-ink"
                        )}
                    >
                        Task #{task.id.slice(0, 8)}
                    </span>
                    <Badge variant="warning" className="mt-1.5">
                        {task.status.replace("_", " ")}
                    </Badge>
                    <span className="mt-1 block truncate font-mono text-[9px] text-quiet">
                        image {task.image_id?.slice(0, 8) || "unknown"}
                    </span>
                </span>
            </div>
        </button>
    );
});
TaskListItem.displayName = "TaskListItem";

function ReviewSkeleton() {
    return (
        <div className="space-y-6 px-5 py-8 sm:px-6 lg:px-8">
            <Skeleton className="h-16 w-2/3" />
            <div className="grid gap-4 xl:grid-cols-[260px_minmax(0,1fr)_320px]">
                <Skeleton className="h-[620px]" />
                <Skeleton className="h-[620px]" />
                <Skeleton className="h-[620px]" />
            </div>
        </div>
    );
}

export function ReviewPage() {
    const { projectId = "" } = useParams();
    const {
        tasks,
        selectedTaskId,
        setSelectedTaskId,
        bundle,
        status,
        loading,
        bulkProcessing,
        approvedCount,
        rejectedCount,
        pendingCount,
        review,
        reviewCurrentTask,
        approveAll,
        rejectAll,
        refreshTaskImage,
    } = useReviewQueue(projectId);
    const [selectedAnnotationId, setSelectedAnnotationId] = useState(null);
    const [comment, setComment] = useState("");
    const [bulkAction, setBulkAction] = useState(null);

    useEffect(() => {
        if (!bundle) {
            setSelectedAnnotationId(null);
            return;
        }
        setSelectedAnnotationId((previous) =>
            previous && bundle.annotations.some((annotation) => annotation.id === previous)
                ? previous
                : (bundle.annotations[0]?.id ?? null)
        );
    }, [bundle]);

    const selectedAnnotation =
        bundle?.annotations.find((annotation) => annotation.id === selectedAnnotationId) ?? null;
    const totalCount = approvedCount + rejectedCount + pendingCount;
    const bulkTargetStatus = bulkAction === "approve" ? "approved" : "rejected";
    const bulkCandidates =
        bundle?.annotations.filter((annotation) => annotation.status !== bulkTargetStatus).length ??
        0;

    async function handleReview(action) {
        const result = await review(selectedAnnotationId, action, comment.trim() || null);
        if (result?.committed) {
            setComment("");
        }
    }

    async function handleBulkConfirm() {
        if (!bulkAction) return;
        const result = await (bulkAction === "approve"
            ? approveAll(comment.trim() || null)
            : rejectAll(comment.trim() || null));
        if (result?.committed) {
            setComment("");
            setBulkAction(null);
        }
    }

    if (loading && tasks.length === 0) return <ReviewSkeleton />;

    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto w-full max-w-[1440px] space-y-6 px-5 py-7 sm:px-6 lg:px-8">
                <nav
                    className="flex items-center gap-1 text-xs text-secondary"
                    aria-label="Breadcrumb"
                >
                    <Link to="/projects" className="hover:text-primary">
                        Projects
                    </Link>
                    <span
                        className="material-symbols-outlined text-[16px] text-quiet"
                        aria-hidden="true"
                    >
                        chevron_right
                    </span>
                    <Link to={`/projects/${projectId}`} className="hover:text-primary">
                        Project dashboard
                    </Link>
                    <span
                        className="material-symbols-outlined text-[16px] text-quiet"
                        aria-hidden="true"
                    >
                        chevron_right
                    </span>
                    <span className="font-medium text-ink">Review queue</span>
                </nav>
                <div className="relative overflow-hidden rounded-2xl border border-line/80 bg-gradient-to-br from-primary-subtle/70 via-surface to-accent-subtle/40 p-6 shadow-xs backdrop-blur-md sm:p-8">
                    <PageHeader
                        eyebrow="Quality Assurance"
                        title="Review Queue"
                        description="Approve or reject annotations before they become part of a dataset export."
                        actions={
                            <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="warning" className="rounded-full font-mono">
                                    {pendingCount} pending
                                </Badge>
                                <Badge variant="success" className="rounded-full font-mono">
                                    {approvedCount} approved
                                </Badge>
                                <Badge variant="destructive" className="rounded-full font-mono">
                                    {rejectedCount} rejected
                                </Badge>
                            </div>
                        }
                    />
                </div>
                {status && status !== "Ready" && (
                    <div
                        role="status"
                        className="rounded-xl border border-primary/20 bg-primary-subtle px-4 py-3 text-sm text-secondary shadow-xs backdrop-blur-xs"
                    >
                        {status}
                    </div>
                )}

                <div className="grid items-start gap-4 xl:grid-cols-[260px_minmax(0,1fr)_320px]">
                    <Card className="overflow-hidden">
                        <div className="flex items-center justify-between border-b border-line px-4 py-4">
                            <h2 className="font-display text-lg font-semibold text-ink">
                                Review Queue
                            </h2>
                            <Badge variant="secondary">{tasks.length} pending</Badge>
                        </div>
                        <ScrollArea className="h-[620px]">
                            <div className="space-y-2 p-3">
                                {tasks.map((task) => (
                                    <TaskListItem
                                        key={task.id}
                                        task={task}
                                        isSelected={selectedTaskId === task.id}
                                        onSelect={setSelectedTaskId}
                                        onRefreshImage={refreshTaskImage}
                                    />
                                ))}
                                {tasks.length === 0 && (
                                    <EmptyState
                                        icon="fact_check"
                                        title="Queue clear"
                                        description="There are no images waiting for review."
                                        className="min-h-48 border-0 px-2 shadow-none"
                                    />
                                )}
                            </div>
                        </ScrollArea>
                    </Card>

                    <div className="min-w-0 space-y-4">
                        {!bundle ? (
                            <EmptyState
                                icon="image"
                                title="Select an image"
                                description="Choose a task from the queue to inspect its annotations."
                            />
                        ) : (
                            <>
                                <Card className="overflow-hidden p-2">
                                    <div className="flex min-h-[500px] items-center justify-center rounded-lg bg-muted p-2">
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
                                </Card>
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <p className="text-xs font-semibold text-ink">
                                            Annotations
                                        </p>
                                        <p className="mt-1 text-xs text-secondary">
                                            {totalCount} on this image
                                        </p>
                                    </div>
                                    <span className="text-xs text-secondary">
                                        Select a shape to inspect
                                    </span>
                                </div>
                                {bundle.annotations.length > 0 ? (
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {bundle.annotations.map((annotation) => (
                                            <ReviewAnnotationCard
                                                key={annotation.id}
                                                annotation={annotation}
                                                selected={selectedAnnotationId === annotation.id}
                                                onSelect={setSelectedAnnotationId}
                                            />
                                        ))}
                                    </div>
                                ) : (
                                    <div className="space-y-4">
                                        <EmptyState
                                            icon="image"
                                            title="No annotations"
                                            description="This image has no annotations. You can approve or reject the task directly."
                                        />
                                        <div className="flex justify-center gap-2">
                                            <Button
                                                variant="outline"
                                                disabled={bulkProcessing}
                                                onClick={async () => {
                                                    const res = await reviewCurrentTask(
                                                        "reject",
                                                        comment.trim() || null
                                                    );
                                                    if (res?.committed) setComment("");
                                                }}
                                                className="border-danger text-danger hover:bg-danger-light"
                                            >
                                                Reject task
                                            </Button>
                                            <Button
                                                disabled={bulkProcessing}
                                                onClick={async () => {
                                                    const res = await reviewCurrentTask(
                                                        "approve",
                                                        comment.trim() || null
                                                    );
                                                    if (res?.committed) setComment("");
                                                }}
                                                className="border-success bg-success hover:bg-emerald-600"
                                            >
                                                Approve task
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    <Card className="xl:sticky xl:top-0">
                        {!selectedAnnotation ? (
                            <div className="flex min-h-64 flex-col items-center justify-center p-6 text-center">
                                <span
                                    className="material-symbols-outlined text-[24px] text-quiet"
                                    aria-hidden="true"
                                >
                                    comment
                                </span>
                                <p className="mt-3 text-sm font-medium text-ink">
                                    Annotation Details
                                </p>
                                <p className="mt-1 text-xs leading-5 text-secondary">
                                    Select an annotation to review its metadata and leave a note.
                                </p>
                            </div>
                        ) : (
                            <div className="p-5">
                                <div className="flex items-start justify-between gap-3">
                                    <h2 className="font-display text-lg font-semibold text-ink">
                                        Annotation Details
                                    </h2>
                                    <Badge
                                        variant={
                                            selectedAnnotation.status === "approved"
                                                ? "success"
                                                : selectedAnnotation.status === "rejected"
                                                  ? "destructive"
                                                  : "warning"
                                        }
                                    >
                                        {selectedAnnotation.status}
                                    </Badge>
                                </div>
                                <dl className="mt-5 space-y-4 text-sm">
                                    <div className="flex justify-between gap-4">
                                        <dt className="text-secondary">Label Name</dt>
                                        <dd className="rounded-md bg-primary-light px-2 py-0.5 font-medium text-primary-hover">
                                            {selectedAnnotation.label || "Untitled"}
                                        </dd>
                                    </div>
                                    <div className="flex justify-between gap-4">
                                        <dt className="text-secondary">Type</dt>
                                        <dd className="font-medium uppercase text-ink">
                                            {selectedAnnotation.geometry.type}
                                        </dd>
                                    </div>
                                    <div className="flex justify-between gap-4">
                                        <dt className="text-secondary">Source</dt>
                                        <dd className="font-medium capitalize text-ink">
                                            {selectedAnnotation.source}
                                        </dd>
                                    </div>
                                    {selectedAnnotation.confidence != null && (
                                        <div className="flex justify-between gap-4">
                                            <dt className="text-secondary">Confidence</dt>
                                            <dd className="font-medium text-ink">
                                                {(selectedAnnotation.confidence * 100).toFixed(0)}%
                                            </dd>
                                        </div>
                                    )}
                                </dl>
                                <div className="my-5 h-px bg-line" />
                                <div className="space-y-2">
                                    <label
                                        htmlFor="review-comment"
                                        className="text-sm font-medium text-ink"
                                    >
                                        Review Comment
                                    </label>
                                    <textarea
                                        id="review-comment"
                                        value={comment}
                                        onChange={(event) => setComment(event.target.value)}
                                        placeholder="Add review feedback..."
                                        rows={4}
                                        className="w-full resize-y rounded-lg border border-line-hover bg-surface px-3 py-2.5 text-sm text-ink shadow-xs outline-none placeholder:text-quiet focus:border-primary focus:shadow-focus"
                                    />
                                </div>
                                <div className="mt-5 grid grid-cols-2 gap-2">
                                    <Button
                                        variant="outline"
                                        disabled={bulkProcessing}
                                        onClick={() => handleReview("reject")}
                                        className="border-danger text-danger hover:border-danger hover:bg-danger-light hover:text-danger"
                                    >
                                        <span
                                            className="material-symbols-outlined text-[18px]"
                                            aria-hidden="true"
                                        >
                                            close
                                        </span>
                                        Reject
                                    </Button>
                                    <Button
                                        disabled={bulkProcessing}
                                        onClick={() => handleReview("approve")}
                                        className="border-success bg-success hover:border-green-700 hover:bg-green-700"
                                    >
                                        <span
                                            className="material-symbols-outlined text-[18px]"
                                            aria-hidden="true"
                                        >
                                            check
                                        </span>
                                        Approve
                                    </Button>
                                </div>
                            </div>
                        )}
                    </Card>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-sm">
                    <p className="text-xs text-secondary">
                        Bulk actions apply to all annotations on the selected image.
                    </p>
                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            onClick={() => setBulkAction("reject")}
                            disabled={bulkCandidates === 0 || bulkProcessing}
                            className="border-danger text-danger hover:bg-danger-light hover:text-danger"
                        >
                            Reject all
                        </Button>
                        <Button
                            variant="outline"
                            onClick={() => setBulkAction("approve")}
                            disabled={
                                !bundle ||
                                bundle.annotations.every(
                                    (annotation) => annotation.status === "approved"
                                ) ||
                                bulkProcessing
                            }
                        >
                            Approve all
                        </Button>
                    </div>
                </div>
                <Dialog
                    open={Boolean(bulkAction)}
                    onClose={() => setBulkAction(null)}
                    title={
                        bulkAction === "approve"
                            ? "Approve all annotations"
                            : "Reject all annotations"
                    }
                >
                    <p className="text-sm leading-6 text-secondary">
                        {bulkAction === "approve"
                            ? `Approve ${bulkCandidates} annotation${bulkCandidates === 1 ? "" : "s"} on this image?`
                            : `Reject ${bulkCandidates} annotation${bulkCandidates === 1 ? "" : "s"} on this image?`}
                    </p>
                    <div className="mt-6 flex justify-end gap-2">
                        <Button type="button" variant="ghost" onClick={() => setBulkAction(null)}>
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant={bulkAction === "reject" ? "destructive" : "default"}
                            onClick={handleBulkConfirm}
                            loading={bulkProcessing}
                        >
                            {bulkAction === "approve" ? "Approve all" : "Reject all"}
                        </Button>
                    </div>
                </Dialog>
            </div>
        </div>
    );
}
