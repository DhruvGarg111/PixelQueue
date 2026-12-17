import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useReviewQueue } from "../hooks/useReviewQueue";

const listTasks = vi.fn();
const getAnnotations = vi.fn();
const getImage = vi.fn();
const reviewAnnotation = vi.fn();
const bulkReviewAnnotations = vi.fn();

vi.mock("../api", () => ({
    listTasks: (...args) => listTasks(...args),
    getAnnotations: (...args) => getAnnotations(...args),
    getImage: (...args) => getImage(...args),
    reviewAnnotation: (...args) => reviewAnnotation(...args),
    bulkReviewAnnotations: (...args) => bulkReviewAnnotations(...args),
}));

describe("useReviewQueue - PQ-19 and PQ-20 review flow", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getImage.mockResolvedValue(null);
    });

    it("reconciles selection and clears bundle when queue is emptied (PQ-19)", async () => {
        const tasksInitial = [{ id: "task-1", image_id: "img-1", status: "in_review" }];
        listTasks.mockResolvedValueOnce(tasksInitial);
        getAnnotations.mockResolvedValueOnce({
            image_id: "img-1",
            annotations: [{ id: "ann-1", status: "draft" }],
        });

        const { result } = renderHook(() => useReviewQueue("proj-1"));

        // Wait for initial load
        await act(async () => {
            await Promise.resolve();
        });

        expect(result.current.selectedTaskId).toBe("task-1");
        expect(result.current.bundle?.image_id).toBe("img-1");

        // When task-1 is reviewed, listTasks returns empty []
        reviewAnnotation.mockResolvedValueOnce({ id: "ann-1", status: "approved" });
        listTasks.mockResolvedValueOnce([]);

        let reviewResult;
        await act(async () => {
            reviewResult = await result.current.review("ann-1", "approve", "good");
        });

        expect(reviewResult.committed).toBe(true);
        // Stale bundle must be cleared!
        expect(result.current.selectedTaskId).toBeNull();
        expect(result.current.bundle).toBeNull();
        expect(result.current.tasks).toHaveLength(0);
    });

    it("advances selection to next remaining task when first task is reviewed (PQ-19)", async () => {
        const tasksInitial = [
            { id: "task-1", image_id: "img-1", status: "in_review" },
            { id: "task-2", image_id: "img-2", status: "in_review" },
        ];
        listTasks.mockResolvedValueOnce(tasksInitial);
        getAnnotations.mockImplementation((imgId) =>
            Promise.resolve({
                image_id: imgId,
                annotations: [{ id: `ann-${imgId}`, status: "draft" }],
            })
        );

        const { result } = renderHook(() => useReviewQueue("proj-1"));

        await act(async () => {
            await Promise.resolve();
        });

        expect(result.current.selectedTaskId).toBe("task-1");

        // Review task-1, remaining is [task-2]
        reviewAnnotation.mockResolvedValueOnce({ id: "ann-img-1", status: "approved" });
        listTasks.mockResolvedValueOnce([{ id: "task-2", image_id: "img-2", status: "in_review" }]);

        await act(async () => {
            await result.current.review("ann-img-1", "approve", "good");
        });

        expect(result.current.selectedTaskId).toBe("task-2");
        expect(result.current.bundle?.image_id).toBe("img-2");
    });

    it("reports refresh failure distinctly and marks mutation committed (PQ-19 & PQ-20)", async () => {
        const tasksInitial = [{ id: "task-1", image_id: "img-1", status: "in_review" }];
        listTasks.mockResolvedValueOnce(tasksInitial);
        getAnnotations.mockResolvedValue({
            image_id: "img-1",
            annotations: [{ id: "ann-1", status: "draft" }],
        });

        const { result } = renderHook(() => useReviewQueue("proj-1"));

        await act(async () => {
            await Promise.resolve();
        });

        // Mutation succeeds, but queue refresh fails (e.g. temporary network drop)
        reviewAnnotation.mockResolvedValueOnce({ id: "ann-1", status: "approved" });
        listTasks.mockRejectedValueOnce(new Error("network error on refresh"));

        let reviewResult;
        await act(async () => {
            reviewResult = await result.current.review("ann-1", "approve", "comment");
        });

        expect(reviewResult.committed).toBe(true);
        expect(reviewResult.refreshFailed).toBe(true);
        expect(result.current.status).toContain("refresh failed");
    });

    it("returns committed: false on mutation failure to preserve comment (PQ-20)", async () => {
        const tasksInitial = [{ id: "task-1", image_id: "img-1", status: "in_review" }];
        listTasks.mockResolvedValueOnce(tasksInitial);
        getAnnotations.mockResolvedValue({
            image_id: "img-1",
            annotations: [{ id: "ann-1", status: "draft" }],
        });

        const { result } = renderHook(() => useReviewQueue("proj-1"));

        await act(async () => {
            await Promise.resolve();
        });

        // API mutation fails (e.g. 500 error)
        reviewAnnotation.mockRejectedValueOnce(new Error("500 internal server error"));

        let reviewResult;
        await act(async () => {
            reviewResult = await result.current.review(
                "ann-1",
                "approve",
                "comment that must be saved"
            );
        });

        expect(reviewResult.committed).toBe(false);
        expect(reviewResult.ok).toBe(false);
        expect(result.current.status).toContain("500 internal server error");
    });

    it("refreshes expired presigned URL when selecting task or calling refreshTaskImage", async () => {
        const expiredUrl =
            "http://localhost:9000/bucket/test.jpg?X-Amz-Date=20200101T000000Z&X-Amz-Expires=900";
        const freshImage = {
            id: "img-1",
            download_url: "http://localhost:9000/bucket/test.jpg?token=fresh",
        };
        const tasksInitial = [
            {
                id: "task-1",
                image_id: "img-1",
                status: "in_review",
                image: { download_url: expiredUrl },
            },
        ];
        listTasks.mockResolvedValueOnce(tasksInitial);
        getAnnotations.mockResolvedValueOnce({
            image_id: "img-1",
            annotations: [{ id: "ann-1", status: "draft" }],
        });
        getImage.mockResolvedValueOnce(freshImage);

        const { result } = renderHook(() => useReviewQueue("proj-1"));

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(getImage).toHaveBeenCalledWith("proj-1", "img-1");
        expect(result.current.tasks[0].image.download_url).toBe(freshImage.download_url);
        expect(result.current.bundle?.image?.download_url).toBe(freshImage.download_url);
    });
});
