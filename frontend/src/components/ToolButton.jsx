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
                    "flex h-10 w-10 items-center justify-center rounded-lg text-secondary transition-colors duration-100 hover:bg-muted hover:text-ink",
                    active &&
                        "bg-primary text-white shadow-sm hover:bg-primary-hover hover:text-white"
                )}
            >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    {icon}
                </span>
            </button>
        </Tooltip>
    );
}
