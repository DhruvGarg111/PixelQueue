import React from "react";
import { Button } from "./ui/Button";
import { Badge } from "./ui/Badge";
import { cn } from "../lib/utils";

/**
 * One export history row. Renders as a responsive grid row on desktop
 * and stacks as a card on narrow screens.
 */
export const ExportCard = React.memo(({ job }) => {
    const isCompleted = job.status === "completed";
    const isFailed = job.status === "failed";
    const summary = job.summary_jsonb || {};

    return (
        <div
            className={cn(
                "grid gap-3 rounded-lg border bg-background-dark/80 p-4 transition-colors hover:border-primary/50 sm:grid-cols-[1fr_auto_auto] sm:items-center",
                isCompleted ? "border-[#10B981]/30" : isFailed ? "border-red-500/30" : "border-primary/20",
            )}
        >
            <div className="min-w-0">
                <div className="flex items-center gap-3">
                    <strong className="font-mono text-sm uppercase tracking-widest text-slate-100 font-bold">
                        {job.format === "coco" ? "COCO" : "YOLO"}
                    </strong>
                    <Badge
                        variant={isCompleted ? "success" : isFailed ? "destructive" : "warning"}
                        className="font-bold py-0.5 px-2 h-auto"
                    >
                        {job.status}
                    </Badge>
                </div>
                <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                    {new Date(job.created_at).toLocaleString()}
                </p>
                {summary.images != null && (
                    <p className="mt-1 text-xs text-slate-400">
                        {summary.images} image{summary.images === 1 ? "" : "s"}, {summary.approved_annotations ?? 0} approved annotation{summary.approved_annotations === 1 ? "" : "s"}
                        {Array.isArray(summary.labels) && summary.labels.length > 0 ? `, ${summary.labels.length} label${summary.labels.length === 1 ? "" : "s"}` : ""}
                    </p>
                )}
                {job.error_text && (
                    <p className="mt-2 break-all rounded border border-red-500/20 bg-red-500/10 px-2 py-1 font-mono text-[10px] text-red-400" title={job.error_text}>
                        {job.error_text}
                    </p>
                )}
            </div>

            <div className="flex items-center gap-2 sm:flex-col sm:items-end">
                {job.download_url ? (
                    <Button asChild className="h-9 gap-2 bg-primary font-mono text-[10px] uppercase tracking-widest text-background-dark hover:bg-primary/80">
                        <a href={job.download_url} target="_blank" rel="noreferrer">
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">download</span>
                            Download
                        </a>
                    </Button>
                ) : (
                    <div className="flex h-9 items-center gap-2 rounded bg-background-dark px-3 font-mono text-[10px] uppercase tracking-widest text-slate-400 font-bold">
                        <span className="material-symbols-outlined text-[16px] animate-spin opacity-50" aria-hidden="true">sync</span>
                        {isFailed ? "Failed" : "Processing..."}
                    </div>
                )}
            </div>
        </div>
    );
});

ExportCard.displayName = "ExportCard";
