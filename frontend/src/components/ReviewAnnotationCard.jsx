import React from "react";
import { Badge } from "./ui/Badge";
import { cn } from "../lib/utils";

/**
 * Compact selectable row for one annotation in the review workspace.
 * Clicking selects the annotation, which is highlighted on the canvas
 * and shown in the detail panel.
 */
export const ReviewAnnotationCard = React.memo(({ annotation, selected, onSelect }) => {
    const isApproved = annotation.status === "approved";
    const isRejected = annotation.status === "rejected";

    return (
        <button
            type="button"
            onClick={() => onSelect(annotation.id)}
            aria-pressed={selected}
            className={cn(
                "flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary",
                selected
                    ? "border-primary bg-primary/10"
                    : "border-primary/20 bg-background-dark hover:border-primary/50",
            )}
        >
            <span className="truncate text-sm font-bold text-slate-100">{annotation.label || "Untitled"}</span>
            <span className="hidden sm:inline font-mono text-[10px] uppercase tracking-wider text-slate-400">
                {annotation.geometry.type}
            </span>
            <Badge
                variant={isApproved ? "success" : isRejected ? "destructive" : "warning"}
                className="ml-auto font-bold py-0.5 px-1.5 h-auto rounded text-[9px] uppercase tracking-wider shrink-0"
            >
                {annotation.status}
            </Badge>
        </button>
    );
});

ReviewAnnotationCard.displayName = "ReviewAnnotationCard";
