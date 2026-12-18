import { cn } from "../lib/utils";

export function PageHeader({ eyebrow, title, description, actions, className }) {
    return (
        <header
            className={cn(
                "relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between",
                className
            )}
        >
            <div className="min-w-0">
                {eyebrow && (
                    <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary-subtle px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-primary uppercase">
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                        {eyebrow}
                    </div>
                )}
                <h1 className="font-display text-[30px] font-bold tracking-[-0.035em] text-ink">
                    {title}
                </h1>
                {description && (
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-secondary">{description}</p>
                )}
            </div>
            {actions && (
                <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>
            )}
        </header>
    );
}
