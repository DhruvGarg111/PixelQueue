import { cloneElement, useEffect, useState } from "react";
import { SHORTCUT_LIST } from "../hooks/useKeyboardShortcuts";
import { Dialog } from "./ui/Dialog";

export function KeyboardShortcutModal({ trigger }) {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const onKeyDown = (event) => {
            if (
                event.key === "?" &&
                event.target.tagName !== "INPUT" &&
                event.target.tagName !== "TEXTAREA"
            )
                setOpen((value) => !value);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    const triggerElement = trigger ? (
        cloneElement(trigger, {
            onClick: (event) => {
                trigger.props.onClick?.(event);
                setOpen(true);
            },
        })
    ) : (
        <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-muted hover:text-ink"
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
        >
            <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
                keyboard
            </span>
        </button>
    );
    return (
        <>
            {triggerElement}
            <Dialog open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts">
                <div className="max-h-[60vh] space-y-1 overflow-y-auto pr-1">
                    {SHORTCUT_LIST.map((shortcut) => (
                        <div
                            key={shortcut.label}
                            className="flex items-center justify-between border-b border-line py-2.5"
                        >
                            <span className="text-xs text-secondary">{shortcut.label}</span>
                            <kbd className="rounded-md border border-line-hover bg-muted px-2 py-0.5 font-mono text-[10px] text-primary">
                                {shortcut.ctrl ? "Ctrl+" : ""}
                                {shortcut.shift ? "Shift+" : ""}
                                {shortcut.key.toUpperCase()}
                            </kbd>
                        </div>
                    ))}
                    {[
                        ["Zoom in", "Ctrl++"],
                        ["Zoom out", "Ctrl+-"],
                        ["Reset zoom", "Ctrl+0"],
                        ["Zoom", "Scroll"],
                    ].map(([label, key]) => (
                        <div key={label} className="flex items-center justify-between py-2.5">
                            <span className="text-xs text-secondary">{label}</span>
                            <kbd className="rounded-md border border-line-hover bg-muted px-2 py-0.5 font-mono text-[10px] text-primary">
                                {key}
                            </kbd>
                        </div>
                    ))}
                </div>
            </Dialog>
        </>
    );
}
