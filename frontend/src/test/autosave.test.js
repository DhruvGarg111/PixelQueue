import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { AUTOSAVE, useAnnotationAutosave } from "../hooks/useAnnotationAutosave";

const saveAnnotations = vi.fn();
const getAnnotations = vi.fn();

vi.mock("../api", () => ({
    saveAnnotations: (...args) => saveAnnotations(...args),
    getAnnotations: (...args) => getAnnotations(...args),
}));

const bbox = (id, label) => ({
    id,
    label,
    geometry: { type: "bbox", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    source: "manual",
    status: "draft",
    confidence: null,
});

const makeProps = (overrides = {}) => ({
    imageId: null,
    revision: 3,
    annotations: [],
    onRevision: vi.fn(),
    onSnapshot: vi.fn(),
    disabled: false,
    ...overrides,
});

describe("useAnnotationAutosave", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        saveAnnotations.mockReset();
        getAnnotations.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("serializes saves: one request at a time, retries with the returned revision", async () => {
        let resolveFirst;
        saveAnnotations
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce({ revision: 5 });

        const props = makeProps();
        const { result, rerender } = renderHook((p) => useAnnotationAutosave(p), {
            initialProps: props,
        });

        // Activate the task: image + initial annotations arrive from the server.
        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a1", "car")] });
        });
        expect(result.current.saveState).toBe(AUTOSAVE.DIRTY);

        // Debounce elapses; the first save starts.
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });
        expect(result.current.saveState).toBe(AUTOSAVE.SAVING);
        expect(saveAnnotations).toHaveBeenCalledTimes(1);
        expect(saveAnnotations).toHaveBeenCalledWith(
            "img-1",
            expect.objectContaining({ expected_revision: 3 })
        );

        // The user edits while the request is in flight.
        act(() => {
            rerender({
                ...props,
                imageId: "img-1",
                annotations: [bbox("a1", "car"), bbox("a2", "truck")],
            });
        });

        // The first save completes with revision 4; the queued follow-up
        // fires immediately with the new expected revision and latest items.
        await act(async () => {
            resolveFirst({ revision: 4 });
            await Promise.resolve();
        });
        await act(async () => {
            await Promise.resolve();
        });

        expect(props.onRevision).toHaveBeenCalledWith(4);
        expect(saveAnnotations).toHaveBeenCalledTimes(2);
        expect(saveAnnotations).toHaveBeenLastCalledWith(
            "img-1",
            expect.objectContaining({
                expected_revision: 4,
                annotations: expect.arrayContaining([expect.objectContaining({ label: "truck" })]),
            })
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.saveState).toBe(AUTOSAVE.SAVED);
    });

    it("preserves the local draft on conflict and replaces at the server revision", async () => {
        saveAnnotations
            .mockRejectedValueOnce(new ApiError(409, "revision mismatch", { currentRevision: 7 }))
            .mockResolvedValueOnce({ revision: 8 });

        const props = makeProps();
        const { result, rerender } = renderHook((p) => useAnnotationAutosave(p), {
            initialProps: props,
        });

        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a1", "car")] });
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });

        expect(result.current.saveState).toBe(AUTOSAVE.CONFLICT);
        expect(result.current.conflictRevision).toBe(7);

        // Further edits must not silently overwrite the conflict state.
        act(() => {
            rerender({
                ...props,
                imageId: "img-1",
                annotations: [bbox("a1", "car"), bbox("a2", "truck")],
            });
        });
        expect(result.current.saveState).toBe(AUTOSAVE.CONFLICT);

        // Replace: overwrite the server with the local draft at revision 7.
        await act(async () => {
            await result.current.replaceLocal();
        });
        expect(saveAnnotations).toHaveBeenLastCalledWith(
            "img-1",
            expect.objectContaining({ expected_revision: 7 })
        );
        expect(result.current.saveState).toBe(AUTOSAVE.SAVED);
    });

    it("reloads the server snapshot and acknowledges it without a follow-up save", async () => {
        saveAnnotations.mockResolvedValue({ revision: 9 });
        getAnnotations.mockResolvedValue({ revision: 9, annotations: [bbox("a9", "van")] });

        const props = makeProps();
        const { result, rerender } = renderHook((p) => useAnnotationAutosave(p), {
            initialProps: props,
        });

        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a1", "car")] });
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });

        await act(async () => {
            await result.current.reloadFromServer();
        });
        expect(props.onSnapshot).toHaveBeenCalledWith(expect.objectContaining({ revision: 9 }));
        expect(result.current.saveState).toBe(AUTOSAVE.SAVED);

        // The acknowledged snapshot must not trigger a redundant save.
        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a9", "van")] });
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });
        expect(saveAnnotations).toHaveBeenCalledTimes(1);
    });
});
