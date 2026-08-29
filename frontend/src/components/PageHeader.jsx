import { cn } from "../lib/utils";

export function PageHeader({ eyebrow, title, description, actions, className }) {
    return (
        <header
            className={cn(
                "flex flex-col gap-5 md:flex-row md:items-end md:justify-between",
                className
            )}
        >
            <div className="min-w-0">
                {eyebrow && (
                    <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
                        {eyebrow}
                    </p>
                )}
                <h1 className="font-display text-[30px] font-bold tracking-[-0.035em] text-ink">
                    {title}
                </h1>
                {description && (
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-secondary">{description}</p>
                )}
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-3">{actions}</div>}
        </header>
    );
}
