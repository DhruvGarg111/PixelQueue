import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Dialog } from "../components/ui/Dialog";

function DialogHarness() {
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState("");

    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>
                Open dialog
            </button>
            <Dialog open={open} onClose={() => setOpen(false)} title="Edit project">
                <input
                    aria-label="Project name"
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                />
                <button type="button">Save</button>
            </Dialog>
        </>
    );
}

describe("Dialog", () => {
    it("preserves focus through parent rerenders and restores it on close", () => {
        render(<DialogHarness />);
        const trigger = screen.getByRole("button", { name: "Open dialog" });
        trigger.focus();
        fireEvent.click(trigger);

        const input = screen.getByRole("textbox", { name: "Project name" });
        input.focus();
        fireEvent.change(input, { target: { value: "Road scenes" } });
        expect(input).toHaveFocus();

        fireEvent.keyDown(document, { key: "Escape" });
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
    });
});
