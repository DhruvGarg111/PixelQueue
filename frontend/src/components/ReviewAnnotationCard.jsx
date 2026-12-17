import React from "react";
import { Badge } from "./ui/Badge";
import { cn } from "../lib/utils";

export const ReviewAnnotationCard = React.memo(({ annotation, selected, onSelect }) => {
    const isApproved = annotation.status === "approved";
    const isRejected = annotation.status === "rejected";
    return (
        <button
            type="button"
            onClick={() => onSelect(annotation.id)}
            aria-pressed={selected}
            className={cn(
                "flex w-full items-center gap-3 rounded-xl border bg-surface/90 px-3 py-2.5 text-left shadow-xs backdrop-blur-xs transition-all",
                selected
                    ? "border-primary bg-primary-subtle/80 ring-1 ring-primary/30"
                    : "border-line hover:border-primary/40 hover:bg-muted/60"
            )}
        >
            <span className="truncate text-sm font-semibold text-ink">
                {annotation.label || "Untitled"}
            </span>
            <span className="hidden font-mono text-[10px] uppercase text-secondary sm:inline">
                {annotation.geometry.type}
            </span>
            <Badge
                variant={isApproved ? "success" : isRejected ? "destructive" : "warning"}
                className="ml-auto shrink-0 px-1.5 py-0.5 text-[9px]"
            >
                {annotation.status}
            </Badge>
        </button>
    );
});
ReviewAnnotationCard.displayName = "ReviewAnnotationCard";
