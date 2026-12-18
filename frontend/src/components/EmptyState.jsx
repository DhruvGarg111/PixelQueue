import { cn } from "../lib/utils";

export function EmptyState({ icon = "inbox", title, description, action, className }) {
    const iconNode =
        typeof icon === "string" ? (
            <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                {icon}
            </span>
        ) : null;
    return (
        <div
            className={cn(
                "flex min-h-56 flex-col items-center justify-center rounded-xl border border-dashed border-line-hover bg-surface p-8 text-center",
                className
            )}
        >
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary-subtle text-primary">
                {iconNode}
            </div>
            <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
            {description && (
                <p className="mt-2 max-w-sm text-sm leading-6 text-secondary">{description}</p>
            )}
            {action && <div className="mt-5">{action}</div>}
        </div>
    );
}
