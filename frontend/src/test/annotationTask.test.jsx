import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { useAnnotationTask } from "../hooks/useAnnotationTask";
import { useAnnotationStore } from "../store/annotationStore";

let sseHandler = null;

const saveAnnotations = vi.fn();
const getAnnotations = vi.fn();
const nextTask = vi.fn();
const getImage = vi.fn();
const triggerAutoLabel = vi.fn();
const getAutoLabelJob = vi.fn();

vi.mock("../api", () => ({
    saveAnnotations: (...args) => saveAnnotations(...args),
    getAnnotations: (...args) => getAnnotations(...args),
    nextTask: (...args) => nextTask(...args),
    getImage: (...args) => getImage(...args),
    triggerAutoLabel: (...args) => triggerAutoLabel(...args),
    getAutoLabelJob: (...args) => getAutoLabelJob(...args),
}));

vi.mock("../hooks/useProjectEvents", () => ({
    useProjectEvents: (projectId, { onEvent }) => {
        sseHandler = onEvent;
    },
}));

const bbox = (id, label) => ({
    id,
    label,
    geometry: { type: "bbox", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    source: "manual",
    status: "draft",
    confidence: null,
});

describe("useAnnotationTask - PQ-01 and PQ-02 safety", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        sseHandler = null;
        saveAnnotations.mockReset();
        getAnnotations.mockReset();
        nextTask.mockReset();
        getImage.mockReset();
        triggerAutoLabel.mockReset();
        getAutoLabelJob.mockReset();
        useAnnotationStore.getState().reset();
        localStorage.clear();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("navigation stays on current task when flush fails (PQ-01)", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [bbox("b1", "cat")] });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));

        // Initial task load completes
        await act(async () => {
            await Promise.resolve();
        });
        expect(result.current.task?.id).toBe("t-1");
        expect(result.current.revision).toBe(1);

        // User edits canvas
        act(() => {
            useAnnotationStore.getState().addAnnotation(bbox("b2", "dog"));
        });

        // Next save will fail with 409 conflict
        saveAnnotations.mockRejectedValueOnce(
            new ApiError(409, "revision conflict", { currentRevision: 2 })
        );

        // User attempts to navigate to next task
        await act(async () => {
            await result.current.handleLoadNext();
        });

        // Crucial guarantee: task does NOT change, stays on t-1
        expect(result.current.task?.id).toBe("t-1");
        expect(result.current.status).toContain("revision conflict");
    });

    it("navigation awaits in-flight and follow-up saves before switching (PQ-01)", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        const task2 = {
            id: "t-2",
            image_id: "img-2",
            image: { download_url: "http://example.com/2.jpg" },
        };

        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [] });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });
        expect(result.current.task?.id).toBe("t-1");

        // Start save A
        let resolveSaveA;
        let resolveSaveB;
        saveAnnotations
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSaveA = resolve;
                    })
            )
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSaveB = resolve;
                    })
            );

        act(() => {
            useAnnotationStore.getState().addAnnotation(bbox("b1", "tree"));
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
        });
        expect(saveAnnotations).toHaveBeenCalledTimes(1);

        // Edit again while Save A in flight
        act(() => {
            useAnnotationStore.getState().addAnnotation(bbox("b2", "flower"));
        });

        // Setup task 2 response
        nextTask.mockResolvedValueOnce(task2);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [] });

        // Trigger navigation
        let navFinished = false;
        let navPromise;
        act(() => {
            navPromise = result.current.loadNext().then(() => {
                navFinished = true;
            });
        });

        expect(navFinished).toBe(false);
        expect(result.current.task?.id).toBe("t-1");

        // Save A finishes
        await act(async () => {
            resolveSaveA({ revision: 2 });
            await Promise.resolve();
        });

        // Save B should be in flight, navigation still not finished, task still t-1
        expect(saveAnnotations).toHaveBeenCalledTimes(2);
        expect(navFinished).toBe(false);
        expect(result.current.task?.id).toBe("t-1");

        // Save B finishes
        await act(async () => {
            resolveSaveB({ revision: 3 });
            await Promise.resolve();
        });
        await act(async () => {
            await navPromise;
        });

        // Navigation completed only after Save B succeeded
        expect(navFinished).toBe(true);
        expect(result.current.task?.id).toBe("t-2");
    });

    it("auto_label_completed does not overwrite dirty or saving annotations (PQ-02)", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({
            revision: 1,
            annotations: [bbox("b1", "user-label")],
        });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });

        // Make user edit so state becomes DIRTY
        act(() => {
            useAnnotationStore.getState().addAnnotation(bbox("b2", "unsaved-user-label"));
        });
        expect(result.current.saveState).toBe("dirty");

        // SSE auto_label_completed arrives
        act(() => {
            sseHandler({
                event: "auto_label_completed",
                payload: {
                    image_id: "img-1",
                    count: 5,
                    applied: true,
                    revision: 2,
                },
            });
        });

        // The auto-label bundle must NOT have been fetched or applied
        expect(getAnnotations).toHaveBeenCalledTimes(1); // only initial load
        expect(result.current.status).toContain("Auto-labeling completed; reload after saving.");
        expect(useAnnotationStore.getState().annotations).toHaveLength(2);
        expect(useAnnotationStore.getState().annotations[1].label).toBe("unsaved-user-label");
        expect(result.current.saveState).toBe("dirty");
    });

    it("auto_label_completed and resync preserve annotations after a save error", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [] });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });

        saveAnnotations.mockRejectedValueOnce(new Error("network down"));
        act(() => {
            useAnnotationStore.getState().addAnnotation(bbox("b1", "unsaved-user-label"));
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(900);
            await Promise.resolve();
        });
        expect(result.current.saveState).toBe("error");

        act(() => {
            sseHandler({
                event: "auto_label_completed",
                payload: { image_id: "img-1", applied: true, revision: 2 },
            });
            sseHandler({ event: "resync_required", payload: {} });
        });

        expect(getAnnotations).toHaveBeenCalledTimes(1);
        expect(useAnnotationStore.getState().annotations[0].label).toBe("unsaved-user-label");
        expect(result.current.status).toContain("save or reload");
    });

    it("flushes dirty annotations before queueing auto-label", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [] });
        saveAnnotations.mockResolvedValueOnce({ revision: 2 });
        triggerAutoLabel.mockResolvedValueOnce({ job_id: "job-1", status: "queued" });
        getAutoLabelJob.mockResolvedValue({ status: "queued" });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });
        act(() => {
            useAnnotationStore.getState().addAnnotation(bbox("b1", "unsaved"));
        });

        await act(async () => {
            await result.current.onAutoLabel();
        });

        expect(saveAnnotations).toHaveBeenCalledTimes(1);
        expect(triggerAutoLabel).toHaveBeenCalledWith("img-1");
        expect(result.current.autoLabelState).toBe("queued");
    });

    it("ignores a stale auto-label failure from a previous job", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [] });
        triggerAutoLabel
            .mockResolvedValueOnce({ job_id: "job-a", status: "queued" })
            .mockResolvedValueOnce({ job_id: "job-b", status: "queued" });
        getAutoLabelJob.mockResolvedValue({ status: "queued" });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });

        await act(async () => {
            await result.current.onAutoLabel();
        });
        expect(result.current.autoLabelState).toBe("queued");

        // Job A became stale and a replacement job B was queued.
        act(() => {
            sseHandler({
                event: "auto_label_completed",
                payload: { image_id: "img-1", job_id: "job-a", applied: false },
            });
        });
        await act(async () => {
            await result.current.onAutoLabel();
        });
        expect(result.current.autoLabelState).toBe("queued");

        // A's late failure must not stop B's poller or overwrite its state.
        act(() => {
            sseHandler({
                event: "auto_label_failed",
                payload: { image_id: "img-1", job_id: "job-a", error: "old failure" },
            });
        });
        expect(result.current.autoLabelState).toBe("queued");
        expect(result.current.status).toBe("Auto-label job queued");

        // The active job's failure is still handled normally.
        act(() => {
            sseHandler({
                event: "auto_label_failed",
                payload: { image_id: "img-1", job_id: "job-b", error: "current failure" },
            });
        });
        expect(result.current.autoLabelState).toBe("failed");
        expect(result.current.status).toBe("current failure");
    });

    it("auto_label_completed applies bundle when state is clean (PQ-02)", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [] });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });
        expect(result.current.task?.id).toBe("t-1");
        expect(["idle", "saved"]).toContain(result.current.saveState);

        // Setup getAnnotations for auto-label update
        getAnnotations.mockResolvedValueOnce({
            revision: 2,
            annotations: [bbox("al-1", "detected-car")],
        });

        // SSE auto_label_completed arrives
        await act(async () => {
            sseHandler({
                event: "auto_label_completed",
                payload: {
                    image_id: "img-1",
                    count: 1,
                    applied: true,
                    revision: 2,
                },
            });
            await Promise.resolve();
        });

        expect(getAnnotations).toHaveBeenCalledTimes(2);
        expect(useAnnotationStore.getState().annotations).toHaveLength(1);
        expect(useAnnotationStore.getState().annotations[0].label).toBe("detected-car");
        expect(result.current.revision).toBe(2);
        expect(result.current.status).toBe("Auto-label complete");
    });

    it("auto_label_completed immediately applies annotations from event payload without extra getAnnotations call", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 1, annotations: [] });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });
        expect(result.current.task?.id).toBe("t-1");
        expect(getAnnotations).toHaveBeenCalledTimes(1);

        // SSE auto_label_completed arrives with annotations directly in payload
        await act(async () => {
            sseHandler({
                event: "auto_label_completed",
                payload: {
                    image_id: "img-1",
                    count: 1,
                    applied: true,
                    revision: 2,
                    annotations: [bbox("al-fast", "fast-detected-cup")],
                },
            });
            await Promise.resolve();
        });

        // Did NOT make an extra getAnnotations HTTP call!
        expect(getAnnotations).toHaveBeenCalledTimes(1);
        expect(useAnnotationStore.getState().annotations).toHaveLength(1);
        expect(useAnnotationStore.getState().annotations[0].label).toBe("fast-detected-cup");
        expect(result.current.revision).toBe(2);
        expect(result.current.status).toBe("Auto-label complete");
    });

    it("auto_label_completed ignores stale task and out-of-order events (PQ-02)", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations.mockResolvedValueOnce({ revision: 3, annotations: [] });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });

        // 1. Event for another image: ignored
        act(() => {
            sseHandler({
                event: "auto_label_completed",
                payload: { image_id: "other-img", count: 1, applied: true, revision: 4 },
            });
        });
        expect(getAnnotations).toHaveBeenCalledTimes(1);

        // 2. Event with applied: false: ignored
        act(() => {
            sseHandler({
                event: "auto_label_completed",
                payload: { image_id: "img-1", count: 0, applied: false },
            });
        });
        expect(getAnnotations).toHaveBeenCalledTimes(1);

        // 3. Out of order event: revision 2 when current is 3: ignored
        getAnnotations.mockResolvedValueOnce({ revision: 2, annotations: [] });
        await act(async () => {
            sseHandler({
                event: "auto_label_completed",
                payload: { image_id: "img-1", count: 1, applied: true, revision: 2 },
            });
            await Promise.resolve();
        });
        // Revision remains 3
        expect(result.current.revision).toBe(3);
    });

    it("does not leave auto-label queued when the completion revision is not visible", async () => {
        const task1 = {
            id: "t-1",
            image_id: "img-1",
            image: { download_url: "http://example.com/1.jpg" },
        };
        nextTask.mockResolvedValueOnce(task1);
        getAnnotations
            .mockResolvedValueOnce({ revision: 1, annotations: [] })
            .mockResolvedValueOnce({ revision: 1, annotations: [] });

        const { result } = renderHook(() => useAnnotationTask("proj-1"));
        await act(async () => {
            await Promise.resolve();
        });

        await act(async () => {
            sseHandler({
                event: "auto_label_completed",
                payload: {
                    image_id: "img-1",
                    count: 1,
                    applied: true,
                    revision: 2,
                },
            });
            await Promise.resolve();
        });

        expect(result.current.autoLabelState).toBe("failed");
        expect(result.current.status).toContain("Auto-label result is not visible yet");
    });
});
