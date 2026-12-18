import { useEffect, useId, useRef } from "react";

export function Dialog({ open, onClose, title, children }) {
    const titleId = useId();
    const closeRef = useRef(null);
    const contentRef = useRef(null);
    const onCloseRef = useRef(onClose);
    const previouslyFocusedRef = useRef(null);

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        if (!open) return undefined;
        previouslyFocusedRef.current = document.activeElement;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        closeRef.current?.focus();
        const onKeyDown = (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                onCloseRef.current?.();
                return;
            }
            if (event.key !== "Tab") return;

            const focusable = contentRef.current?.querySelectorAll(
                'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            );
            if (!focusable?.length) {
                event.preventDefault();
                return;
            }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.body.style.overflow = previousOverflow;
            document.removeEventListener("keydown", onKeyDown);
            previouslyFocusedRef.current?.focus?.();
        };
    }, [open]);

    if (!open) return null;
    return (
        <div
            className="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
        >
            <button
                type="button"
                className="absolute inset-0 cursor-default"
                onClick={() => onCloseRef.current?.()}
                aria-label="Close dialog"
                tabIndex={-1}
            />
            <div
                ref={contentRef}
                className="dialog-content relative w-full max-w-md rounded-2xl border border-line bg-surface/95 p-6 shadow-2xl backdrop-blur-md"
            >
                <div className="mb-5 flex items-start justify-between gap-4">
                    <h2 id={titleId} className="font-display text-lg font-semibold text-ink">
                        {title}
                    </h2>
                    <button
                        ref={closeRef}
                        type="button"
                        onClick={() => onCloseRef.current?.()}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-quiet hover:bg-muted hover:text-ink"
                        aria-label="Close dialog"
                    >
                        <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
                            close
                        </span>
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
}
