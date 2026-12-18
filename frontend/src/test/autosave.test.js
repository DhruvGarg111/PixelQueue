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

    it("drains a queued follow-up save after unmounting", async () => {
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
        const { rerender, unmount } = renderHook((p) => useAnnotationAutosave(p), {
            initialProps: props,
        });

        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a1", "car")] });
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });
        expect(saveAnnotations).toHaveBeenCalledTimes(1);

        // A newer edit is queued behind request A, then the SPA route removes
        // the hook before A resolves.
        act(() => {
            rerender({
                ...props,
                imageId: "img-1",
                annotations: [bbox("a1", "car"), bbox("a2", "truck")],
            });
        });
        unmount();

        await act(async () => {
            resolveFirst({ revision: 4 });
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(saveAnnotations).toHaveBeenCalledTimes(2);
        expect(saveAnnotations).toHaveBeenLastCalledWith(
            "img-1",
            expect.objectContaining({
                expected_revision: 4,
                annotations: expect.arrayContaining([expect.objectContaining({ label: "truck" })]),
            })
        );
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

    it("flush() waits for both active save and queued follow-up save before resolving (PQ-01)", async () => {
        let resolveFirst;
        let resolveSecond;
        saveAnnotations
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            );

        const props = makeProps();
        const { result, rerender } = renderHook((p) => useAnnotationAutosave(p), {
            initialProps: props,
        });

        // 1. Initial edit and save triggered
        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a1", "car")] });
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });
        expect(result.current.saveState).toBe(AUTOSAVE.SAVING);
        expect(saveAnnotations).toHaveBeenCalledTimes(1);

        // 2. Second edit while Save A is in flight
        act(() => {
            rerender({
                ...props,
                imageId: "img-1",
                annotations: [bbox("a1", "car"), bbox("a2", "truck")],
            });
        });

        // 3. flush() is called
        let flushResolved = false;
        let flushPromise;
        act(() => {
            flushPromise = result.current.flush().then(() => {
                flushResolved = true;
            });
        });

        // flush should NOT be resolved yet while Save A is in flight
        expect(flushResolved).toBe(false);

        // 4. Save A resolves
        await act(async () => {
            resolveFirst({ revision: 4 });
            await Promise.resolve();
        });

        // Save B should have started now, but flush still must NOT be resolved!
        expect(saveAnnotations).toHaveBeenCalledTimes(2);
        expect(flushResolved).toBe(false);

        // 5. Save B resolves
        await act(async () => {
            resolveSecond({ revision: 5 });
            await Promise.resolve();
        });
        await act(async () => {
            await flushPromise;
        });

        // Now flush is resolved, state is SAVED, revision updated to 5
        expect(flushResolved).toBe(true);
        expect(result.current.saveState).toBe(AUTOSAVE.SAVED);
        expect(props.onRevision).toHaveBeenCalledWith(5);
    });

    it("flush() rejects when save fails with conflict or network error (PQ-01)", async () => {
        let rejectFirst;
        saveAnnotations.mockImplementationOnce(
            () =>
                new Promise((_, reject) => {
                    rejectFirst = reject;
                })
        );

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
        expect(result.current.saveState).toBe(AUTOSAVE.SAVING);

        let caughtError = null;
        let flushPromise;
        act(() => {
            flushPromise = result.current.flush().catch((err) => {
                caughtError = err;
            });
        });

        const conflictError = new ApiError(409, "revision mismatch", { currentRevision: 10 });
        await act(async () => {
            rejectFirst(conflictError);
            await Promise.resolve();
        });
        await act(async () => {
            await flushPromise;
        });

        expect(caughtError).toBe(conflictError);
        expect(result.current.saveState).toBe(AUTOSAVE.CONFLICT);
        expect(result.current.conflictRevision).toBe(10);
    });

    it("keeps edits made during a failed save retryable", async () => {
        let rejectFirst;
        saveAnnotations
            .mockImplementationOnce(
                () =>
                    new Promise((_, reject) => {
                        rejectFirst = reject;
                    })
            )
            .mockResolvedValueOnce({ revision: 4 });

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

        act(() => {
            rerender({
                ...props,
                imageId: "img-1",
                annotations: [bbox("a1", "car"), bbox("a2", "truck")],
            });
        });

        let firstFlushError;
        let flushPromise;
        act(() => {
            flushPromise = result.current.flush().catch((err) => {
                firstFlushError = err;
            });
        });
        const networkError = new Error("network down");
        await act(async () => {
            rejectFirst(networkError);
            await flushPromise;
        });

        expect(firstFlushError).toBe(networkError);
        expect(result.current.saveState).toBe(AUTOSAVE.DIRTY);

        await act(async () => {
            await result.current.flush();
        });
        expect(saveAnnotations).toHaveBeenCalledTimes(2);
        expect(saveAnnotations).toHaveBeenLastCalledWith(
            "img-1",
            expect.objectContaining({
                expected_revision: 3,
                annotations: expect.arrayContaining([expect.objectContaining({ label: "truck" })]),
            })
        );
        expect(result.current.saveState).toBe(AUTOSAVE.SAVED);
    });

    it("does not let a previous image's save resolve or drop the next image's flush", async () => {
        let resolveOld;
        let resolveNew;
        saveAnnotations.mockImplementation((imageId) => {
            if (imageId === "img-1") {
                return new Promise((resolve) => {
                    resolveOld = resolve;
                });
            }
            return new Promise((resolve) => {
                resolveNew = resolve;
            });
        });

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
        expect(saveAnnotations).toHaveBeenCalledTimes(1);

        // Switch tasks while the first request is still in flight. The new
        // image's edit queues a save behind the stale request.
        act(() => {
            rerender({
                ...props,
                imageId: "img-2",
                annotations: [bbox("b1", "truck")],
            });
        });

        let flushResolved = false;
        let flushPromise;
        act(() => {
            flushPromise = result.current.flush().then(() => {
                flushResolved = true;
            });
        });
        expect(flushResolved).toBe(false);

        await act(async () => {
            resolveOld({ revision: 4 });
            await Promise.resolve();
        });
        expect(saveAnnotations).toHaveBeenCalledTimes(2);
        expect(saveAnnotations).toHaveBeenLastCalledWith(
            "img-2",
            expect.objectContaining({
                expected_revision: 3,
                annotations: expect.arrayContaining([expect.objectContaining({ label: "truck" })]),
            })
        );
        expect(flushResolved).toBe(false);

        await act(async () => {
            resolveNew({ revision: 5 });
            await flushPromise;
        });
        expect(flushResolved).toBe(true);
        expect(result.current.saveState).toBe(AUTOSAVE.SAVED);
    });

    it("persists local draft to localStorage on edit and clears on successful save (PQ-03)", async () => {
        saveAnnotations.mockResolvedValue({ revision: 4 });
        const props = makeProps({ projectId: "proj-123" });
        const { result, rerender } = renderHook((p) => useAnnotationAutosave(p), {
            initialProps: props,
        });

        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a1", "car")] });
        });

        const draftKey = "pixelqueue_draft:proj-123:img-1";
        const savedDraft = JSON.parse(localStorage.getItem(draftKey));
        expect(savedDraft).toBeTruthy();
        expect(savedDraft.annotations).toHaveLength(1);
        expect(savedDraft.annotations[0].label).toBe("car");

        // After save completes, draft is removed
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });
        expect(result.current.saveState).toBe(AUTOSAVE.SAVED);
        expect(localStorage.getItem(draftKey)).toBeNull();
    });

    it("triggers beforeunload guard when dirty or saving (PQ-03)", async () => {
        const props = makeProps({ projectId: "proj-123" });
        const { rerender } = renderHook((p) => useAnnotationAutosave(p), {
            initialProps: props,
        });

        act(() => {
            rerender({ ...props, imageId: "img-1", annotations: [bbox("a1", "car")] });
        });

        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
    });
});
