import React from "react";
import { Button } from "./ui/Button";
import { Badge } from "./ui/Badge";
import { cn } from "../lib/utils";

export const ExportCard = React.memo(({ job }) => {
    const isCompleted = job.status === "completed";
    const isFailed = job.status === "failed";
    const summary = job.summary_jsonb || {};
    return (
        <article
            className={cn(
                "grid gap-4 rounded-xl border bg-surface p-4 shadow-sm transition-colors hover:border-line-hover sm:grid-cols-[auto_1fr_auto] sm:items-center",
                isCompleted
                    ? "border-success-light"
                    : isFailed
                      ? "border-danger-light"
                      : "border-line"
            )}
        >
            <div
                className={cn(
                    "flex h-11 w-11 items-center justify-center rounded-xl",
                    isCompleted
                        ? "bg-success-light text-success"
                        : isFailed
                          ? "bg-danger-light text-danger"
                          : "bg-primary-subtle text-primary"
                )}
            >
                <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                    archive
                </span>
            </div>
            <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                    <strong className="font-display text-sm font-semibold text-ink">
                        {job.format === "coco" ? "COCO JSON" : "YOLO TXT"}
                    </strong>
                    <Badge variant={isCompleted ? "success" : isFailed ? "destructive" : "warning"}>
                        {job.status}
                    </Badge>
                </div>
                <p className="mt-1 text-xs text-secondary">
                    Created {new Date(job.created_at).toLocaleString()}
                </p>
                {summary.images != null && (
                    <p className="mt-2 text-xs text-secondary">
                        {summary.images} image{summary.images === 1 ? "" : "s"} ·{" "}
                        {summary.approved_annotations ?? 0} approved annotation
                        {summary.approved_annotations === 1 ? "" : "s"}
                        {Array.isArray(summary.labels) && summary.labels.length > 0
                            ? ` · ${summary.labels.length} label${summary.labels.length === 1 ? "" : "s"}`
                            : ""}
                    </p>
                )}
                {job.error_text && (
                    <p className="mt-2 flex items-start gap-2 break-all rounded-lg border border-danger-light bg-danger-light px-3 py-2 text-xs text-danger">
                        <span
                            className="material-symbols-outlined mt-0.5 shrink-0 text-[17px]"
                            aria-hidden="true"
                        >
                            warning
                        </span>
                        {job.error_text}
                    </p>
                )}
            </div>
            <div className="flex justify-start sm:justify-end">
                {job.download_url ? (
                    <Button asChild>
                        <a href={job.download_url} target="_blank" rel="noreferrer">
                            <span
                                className="material-symbols-outlined text-[18px]"
                                aria-hidden="true"
                            >
                                download
                            </span>
                            Download
                        </a>
                    </Button>
                ) : (
                    <div className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-xs text-secondary">
                        <span
                            className={`material-symbols-outlined text-[17px] ${!isFailed && !isCompleted ? "animate-spin" : ""}`}
                            aria-hidden="true"
                        >
                            {isFailed
                                ? "error"
                                : isCompleted
                                  ? "check_circle"
                                  : "progress_activity"}
                        </span>
                        {isFailed ? "Failed" : "Processing"}
                    </div>
                )}
            </div>
        </article>
    );
});
ExportCard.displayName = "ExportCard";
