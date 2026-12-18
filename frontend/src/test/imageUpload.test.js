import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitUpload, presignUpload } from "../api";
import { useImageUpload } from "../hooks/useImageUpload";

vi.mock("../api", () => ({
    commitUpload: vi.fn(),
    presignUpload: vi.fn(),
}));

describe("useImageUpload", () => {
    beforeEach(() => {
        let id = 0;
        vi.clearAllMocks();
        vi.stubGlobal("crypto", { randomUUID: () => `upload-${++id}` });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("uploads multiple photos with bounded concurrency and refreshes once", async () => {
        let activeUploads = 0;
        let maxActiveUploads = 0;
        const onComplete = vi.fn();

        presignUpload.mockImplementation(async (_projectId, fileName) => ({
            object_key: `projects/project-1/images/${fileName}`,
            upload_url: `https://uploads.test/${fileName}`,
        }));
        commitUpload.mockResolvedValue({});
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => {
                activeUploads += 1;
                maxActiveUploads = Math.max(maxActiveUploads, activeUploads);
                await new Promise((resolve) => setTimeout(resolve, 5));
                activeUploads -= 1;
                return { ok: true };
            })
        );

        const files = Array.from(
            { length: 5 },
            (_, index) => new File([`photo-${index}`], `photo-${index}.png`, { type: "image/png" })
        );
        const input = { files, value: "selected" };
        const { result } = renderHook(() => useImageUpload("project-1", { onComplete }));

        await act(async () => {
            await result.current.onUpload({ target: input });
        });

        expect(maxActiveUploads).toBe(3);
        expect(presignUpload).toHaveBeenCalledTimes(5);
        expect(commitUpload).toHaveBeenCalledTimes(5);
        expect(result.current.summary).toEqual({ total: 5, ok: 5, failed: 0 });
        expect(result.current.uploads.every((upload) => upload.state === "completed")).toBe(true);
        expect(onComplete).toHaveBeenCalledTimes(1);
        expect(input.value).toBe("");
    });
});
