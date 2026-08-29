import { Button } from "./ui/Button";
import { KeyboardShortcutModal } from "./KeyboardShortcutModal";

export function ActionBar({
    onUpload,
    uploading,
    onAutoLabel,
    autoLabelDisabled,
    onNext,
    autoLabelLabel,
}) {
    return (
        <footer className="flex min-h-11 shrink-0 items-center justify-between gap-3 border-t border-line bg-surface px-3 sm:px-4">
            <div className="thin-scrollbar flex items-center gap-2 overflow-x-auto">
                <label className="inline-flex h-8 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-line-hover bg-surface px-3 text-xs font-semibold text-ink shadow-xs hover:border-primary/45 hover:bg-primary-subtle hover:text-primary">
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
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
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={onAutoLabel}
                    disabled={autoLabelDisabled}
                    className="whitespace-nowrap"
                >
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                        auto_awesome
                    </span>
                    {autoLabelLabel || "Auto-label"}
                </Button>
                <Button size="sm" onClick={onNext} className="whitespace-nowrap">
                    Next image
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                        arrow_forward
                    </span>
                </Button>
            </div>
            <KeyboardShortcutModal
                trigger={
                    <button
                        type="button"
                        className="flex h-8 items-center gap-2 rounded-lg px-2 text-xs font-medium text-secondary hover:bg-muted hover:text-ink"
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
