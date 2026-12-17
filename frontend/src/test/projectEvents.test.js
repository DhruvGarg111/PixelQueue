import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useProjectEvents } from "../hooks/useProjectEvents";

class FakeEventSource {
    static instances = [];

    constructor(url) {
        this.url = url;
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
        vi.useRealTimers();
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

    it("deduplicates already processed event IDs and passes since_id on reconnect", () => {
        const onEvent = vi.fn();
        vi.stubGlobal("EventSource", FakeEventSource);

        // First mount
        const { unmount } = renderHook(() => useProjectEvents("project-cursor-test", { onEvent }));
        const source1 = FakeEventSource.instances[0];

        // Receive event with id 50
        act(() => {
            source1.listeners.get("annotations_saved")({
                data: JSON.stringify({
                    id: 50,
                    event: "annotations_saved",
                    payload: { image_id: "image-1" },
                }),
            });
        });
        expect(onEvent).toHaveBeenCalledTimes(1);

        // Duplicate event with id 50 (or lower) should be ignored
        act(() => {
            source1.listeners.get("annotations_saved")({
                data: JSON.stringify({
                    id: 50,
                    event: "annotations_saved",
                    payload: { image_id: "image-1" },
                }),
            });
        });
        expect(onEvent).toHaveBeenCalledTimes(1);

        // Higher event id 51 is delivered
        act(() => {
            source1.listeners.get("annotations_saved")({
                data: JSON.stringify({
                    id: 51,
                    event: "annotations_saved",
                    payload: { image_id: "image-1" },
                }),
            });
        });
        expect(onEvent).toHaveBeenCalledTimes(2);

        // Unmount closes connection
        unmount();
        expect(source1.close).toHaveBeenCalledTimes(1);

        // Remount for the same project should pass &since_id=51
        const onEvent2 = vi.fn();
        const hook2 = renderHook(() =>
            useProjectEvents("project-cursor-test", { onEvent: onEvent2 })
        );
        const source2 = FakeEventSource.instances[1];
        expect(source2.url).toContain("since_id=51");
        hook2.unmount();
    });

    it("waits for an async resync refresh before advancing the cursor", async () => {
        let resolveRefresh;
        const onEvent = vi.fn(
            () =>
                new Promise((resolve) => {
                    resolveRefresh = resolve;
                })
        );
        vi.stubGlobal("EventSource", FakeEventSource);

        const { unmount } = renderHook(() => useProjectEvents("project-resync-async", { onEvent }));
        const source1 = FakeEventSource.instances[0];

        act(() => {
            source1.listeners.get("resync_required")({
                type: "resync_required",
                data: JSON.stringify({ high_water_id: 42 }),
            });
        });
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({ event: "resync_required", _requiresRefresh: true })
        );
        expect(source1.close).toHaveBeenCalledTimes(1);
        expect(FakeEventSource.instances).toHaveLength(1);

        await act(async () => {
            resolveRefresh(true);
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(FakeEventSource.instances).toHaveLength(2);
        expect(FakeEventSource.instances[1].url).toContain("since_id=42");
        unmount();
    });

    it("retries a deferred resync without advancing the cursor", async () => {
        vi.useFakeTimers();
        let attempts = 0;
        const onEvent = vi.fn(() => {
            attempts += 1;
            return attempts > 1;
        });
        vi.stubGlobal("EventSource", FakeEventSource);

        const { unmount } = renderHook(() => useProjectEvents("project-resync-retry", { onEvent }));
        const source1 = FakeEventSource.instances[0];
        act(() => {
            source1.listeners.get("resync_required")({
                type: "resync_required",
                data: JSON.stringify({ high_water_id: 77 }),
            });
        });
        await act(async () => {
            await Promise.resolve();
        });

        expect(attempts).toBe(1);
        expect(FakeEventSource.instances).toHaveLength(1);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(attempts).toBe(2);
        expect(FakeEventSource.instances).toHaveLength(2);
        expect(FakeEventSource.instances[1].url).toContain("since_id=77");
        unmount();
    });

    it("does not reconnect EventSource when onEvent callback reference changes", () => {
        vi.stubGlobal("EventSource", FakeEventSource);
        let _count = 0;
        const { rerender, unmount } = renderHook(
            ({ onEvent }) => useProjectEvents("project-stable-ref", { onEvent }),
            {
                initialProps: {
                    onEvent: () => {
                        _count += 1;
                    },
                },
            }
        );

        expect(FakeEventSource.instances).toHaveLength(1);
        const initialSource = FakeEventSource.instances[0];

        // Rerender with a new function reference
        rerender({
            onEvent: () => {
                _count += 2;
            },
        });

        // Must NOT close the connection or create a new EventSource
        expect(initialSource.close).not.toHaveBeenCalled();
        expect(FakeEventSource.instances).toHaveLength(1);

        unmount();
        expect(initialSource.close).toHaveBeenCalledTimes(1);
    });
});
