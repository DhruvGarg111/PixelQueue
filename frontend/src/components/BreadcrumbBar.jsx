import { Link } from "react-router-dom";
import { SaveStatus } from "./SaveStatus";

export function BreadcrumbBar({
    projectId,
    projectName,
    currentIndex,
    total,
    undo,
    redo,
    canUndo,
    canRedo,
    saveState,
    saveError,
}) {
    return (
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/85 px-3 shadow-xs backdrop-blur-md sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
                <Link
                    to={`/projects/${projectId}`}
                    aria-label="Back to project dashboard"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-secondary transition-colors hover:bg-muted/80 hover:text-ink"
                >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        arrow_back
                    </span>
                </Link>
                <span className="hidden truncate text-sm text-secondary sm:block">
                    {projectName}
                </span>
                <span
                    className="material-symbols-outlined hidden text-[17px] text-quiet sm:block"
                    aria-hidden="true"
                >
                    chevron_right
                </span>
                <span className="truncate text-sm font-semibold text-ink">
                    Image {total ? `${currentIndex + 1} of ${total}` : "workspace"}
                </span>
            </div>
            <div className="flex items-center gap-2 sm:gap-4">
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={undo}
                        disabled={!canUndo}
                        aria-label="Undo"
                        title="Undo (Ctrl+Z)"
                        className="flex h-8 w-8 items-center justify-center rounded-full text-secondary transition-colors hover:bg-muted/80 hover:text-ink disabled:opacity-30"
                    >
                        <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
                            undo
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={redo}
                        disabled={!canRedo}
                        aria-label="Redo"
                        title="Redo (Ctrl+Y)"
                        className="flex h-8 w-8 items-center justify-center rounded-full text-secondary transition-colors hover:bg-muted/80 hover:text-ink disabled:opacity-30"
                    >
                        <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
                            redo
                        </span>
                    </button>
                </div>
                <SaveStatus state={saveState} error={saveError} />
            </div>
        </header>
    );
}
