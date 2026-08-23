import { useEffect } from "react";

/**
 * Minimal accessible modal dialog. Closes on backdrop click or Escape.
 */
export function Dialog({ open, onClose, title, children }) {
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        function onKeyDown(event) {
            if (event.key === "Escape") {
                onClose();
            }
        }
        document.addEventListener("keydown", onKeyDown);
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.removeEventListener("keydown", onKeyDown);
            document.body.style.overflow = previousOverflow;
        };
    }, [open, onClose]);

    if (!open) {
        return null;
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label={title}
        >
            <div className="absolute inset-0 bg-black/60" onClick={onClose} aria-hidden="true" />
            <div className="relative w-full max-w-md rounded-lg border border-primary/20 bg-background-dark p-6 shadow-2xl">
                <h2 className="mb-4 font-display text-lg font-bold text-slate-100">{title}</h2>
                {children}
            </div>
        </div>
    );
}
