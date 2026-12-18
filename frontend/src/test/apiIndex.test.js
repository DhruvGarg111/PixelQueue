import { beforeEach, describe, expect, it, vi } from "vitest";
import { listTasks } from "../api";
import { apiRequest } from "../api/client";

vi.mock("../api/client", () => ({ apiRequest: vi.fn() }));

describe("task API", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        apiRequest.mockResolvedValue([]);
    });

    it("requests only the image previews a consumer will render", async () => {
        await listTasks("project-1", "in_review", 24, 50);

        expect(apiRequest).toHaveBeenCalledWith(
            "/api/v1/projects/project-1/tasks?status=in_review&include_images=24&limit=50"
        );
    });

    it("keeps the task-list request backward compatible by default", async () => {
        await listTasks("project-1");

        expect(apiRequest).toHaveBeenCalledWith("/api/v1/projects/project-1/tasks");
    });
});
