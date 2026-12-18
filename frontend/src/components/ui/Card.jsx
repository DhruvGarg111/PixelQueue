import { cn } from "../../lib/utils";

export function Card({ className, ...props }) {
    return (
        <section
            className={cn(
                "rounded-xl border border-line bg-surface/90 shadow-sm backdrop-blur-xs transition-[border-color,box-shadow]",
                className
            )}
            {...props}
        />
    );
}

export function CardHeader({ className, ...props }) {
    return <div className={cn("flex flex-col gap-1.5 p-5", className)} {...props} />;
}

export function CardTitle({ className, ...props }) {
    return (
        <h2 className={cn("font-display text-lg font-semibold text-ink", className)} {...props} />
    );
}

export function CardContent({ className, ...props }) {
    return <div className={cn("p-5 pt-0", className)} {...props} />;
}
