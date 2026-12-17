import { Button } from "./ui/Button";
import { KeyboardShortcutModal } from "./KeyboardShortcutModal";

export function ActionBar({
    onUpload,
    uploading,
    onAutoLabel,
    autoLabelDisabled,
    onNext,
    autoLabelLabel,
    autoLabelState,
    onNoObjects,
    noObjectsDisabled,
}) {
    const isAutoLabeling = autoLabelState === "queued";

    return (
        <footer className="flex min-h-12 shrink-0 items-center justify-between gap-3 border-t border-line bg-surface/85 px-3 shadow-xs backdrop-blur-md sm:px-5">
            <div className="thin-scrollbar flex items-center gap-2.5 overflow-x-auto py-1">
                <label className="group inline-flex h-8.5 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-line-hover bg-surface/90 px-4 text-xs font-semibold text-ink shadow-xs backdrop-blur-xs transition-all duration-150 hover:border-primary/45 hover:bg-primary-subtle hover:text-primary active:scale-[0.98]">
                    <span
                        className="material-symbols-outlined text-[17px] transition-transform duration-150 group-hover:-translate-y-0.5"
                        aria-hidden="true"
                    >
                        upload
                    </span>
                    {uploading ? "Uploading photos..." : "Upload photos"}
                    <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={onUpload}
                        hidden
                        disabled={uploading}
                    />
                </label>

                {isAutoLabeling ? (
                    <div
                        className="animate-glow-pulse inline-flex h-8.5 items-center gap-2 whitespace-nowrap rounded-full border border-primary/40 bg-primary-subtle px-4 text-xs font-semibold text-primary shadow-xs"
                        role="status"
                        aria-live="polite"
                    >
                        <span
                            className="material-symbols-outlined animate-spin-slow text-[17px] text-primary"
                            aria-hidden="true"
                        >
                            progress_activity
                        </span>
                        <span>Auto-labeling...</span>
                    </div>
                ) : (
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={onAutoLabel}
                        disabled={autoLabelDisabled}
                        className="group h-8.5 whitespace-nowrap rounded-full px-4 hover:border-primary/50 hover:bg-primary-subtle active:scale-[0.98]"
                    >
                        <span
                            className="material-symbols-outlined text-[17px] text-primary transition-transform duration-150 group-hover:scale-110"
                            aria-hidden="true"
                        >
                            auto_awesome
                        </span>
                        {autoLabelLabel || "Auto-label"}
                    </Button>
                )}

                {onNoObjects && (
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={onNoObjects}
                        disabled={noObjectsDisabled}
                        className="h-8.5 whitespace-nowrap rounded-full px-4 text-secondary hover:text-ink active:scale-[0.98]"
                    >
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                            block
                        </span>
                        No objects
                    </Button>
                )}

                <Button
                    size="sm"
                    onClick={onNext}
                    className="group h-8.5 whitespace-nowrap rounded-full px-4 font-semibold shadow-xs shadow-primary/20 active:scale-[0.98]"
                >
                    Next image
                    <span
                        className="material-symbols-outlined text-[17px] transition-transform duration-150 group-hover:translate-x-0.5"
                        aria-hidden="true"
                    >
                        arrow_forward
                    </span>
                </Button>
            </div>
            <KeyboardShortcutModal
                trigger={
                    <button
                        type="button"
                        className="flex h-8.5 items-center gap-2 rounded-full border border-transparent px-3 text-xs font-medium text-secondary transition-colors duration-150 hover:border-line hover:bg-muted/80 hover:text-ink active:scale-[0.98]"
                        aria-label="Keyboard shortcuts"
                    >
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                            keyboard
                        </span>
                        <span className="hidden sm:inline">Shortcuts</span>
                    </button>
                }
            />
        </footer>
    );
}
