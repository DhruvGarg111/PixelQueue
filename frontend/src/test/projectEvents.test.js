import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useProjectEvents } from "../hooks/useProjectEvents";

class FakeEventSource {
    static instances = [];

    constructor() {
        this.listeners = new Map();
        this.close = vi.fn();
        FakeEventSource.instances.push(this);
    }

    addEventListener(name, callback) {
        this.listeners.set(name, callback);
    }
}

describe("useProjectEvents", () => {
    afterEach(() => {
        FakeEventSource.instances = [];
        vi.unstubAllGlobals();
    });

    it("delivers auto-label failures to project subscribers", () => {
        const onEvent = vi.fn();
        vi.stubGlobal("EventSource", FakeEventSource);
        const { unmount } = renderHook(() => useProjectEvents("project-1", { onEvent }));
        const source = FakeEventSource.instances[0];

        expect(source.listeners.has("auto_label_failed")).toBe(true);
        act(() => {
            source.listeners.get("auto_label_failed")({
                data: JSON.stringify({
                    event: "auto_label_failed",
                    payload: { image_id: "image-1", error: "InferenceError" },
                }),
            });
        });

        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({ event: "auto_label_failed" })
        );
        unmount();
        expect(source.close).toHaveBeenCalledTimes(1);
    });
});
