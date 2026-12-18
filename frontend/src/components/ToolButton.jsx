import { Tooltip } from "./ui/Tooltip";
import { cn } from "../lib/utils";

export function ToolButton({ icon, label, shortcut, active, onClick }) {
    return (
        <Tooltip label={`${label} (${shortcut})`}>
            <button
                type="button"
                onClick={onClick}
                aria-label={label}
                aria-pressed={active}
                className={cn(
                    "relative flex h-10 w-10 items-center justify-center rounded-xl text-secondary transition-all duration-150 active:scale-95",
                    active
                        ? "bg-primary text-white shadow-sm shadow-primary/30 ring-2 ring-primary/25 hover:bg-primary-hover hover:text-white"
                        : "hover:bg-muted/80 hover:text-ink"
                )}
            >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    {icon}
                </span>
                {active && (
                    <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-r-full bg-primary shadow-xs shadow-primary/40" />
                )}
            </button>
        </Tooltip>
    );
}
