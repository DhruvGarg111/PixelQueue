import { cn } from "../../lib/utils";

export function Skeleton({ className, ...props }) {
    return (
        <div
            className={cn("skeleton-shimmer rounded-lg bg-muted", className)}
            aria-hidden="true"
            {...props}
        />
    );
}
