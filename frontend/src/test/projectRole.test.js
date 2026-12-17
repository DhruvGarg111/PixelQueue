import { describe, expect, it } from "vitest";
import {
    canCreateExport,
    canSeeAnnotate,
    canSeeReview,
    resolveProjectRole,
    roleRank,
} from "../utils/projectRole";

describe("projectRole hierarchy (mirrors backend ROLE_ORDER)", () => {
    it("ranks annotator below reviewer below admin", () => {
        expect(roleRank("annotator")).toBe(1);
        expect(roleRank("reviewer")).toBe(2);
        expect(roleRank("admin")).toBe(3);
        expect(roleRank(null)).toBe(0);
        expect(roleRank("unknown")).toBe(0);
    });

    it("allows annotators, reviewers, and admins to annotate", () => {
        expect(canSeeAnnotate("annotator")).toBe(true);
        expect(canSeeAnnotate("reviewer")).toBe(true);
        expect(canSeeAnnotate("admin")).toBe(true);
        expect(canSeeAnnotate(null)).toBe(false);
    });

    it("allows only reviewers and admins to review", () => {
        expect(canSeeReview("annotator")).toBe(false);
        expect(canSeeReview("reviewer")).toBe(true);
        expect(canSeeReview("admin")).toBe(true);
        expect(canSeeReview(null)).toBe(false);
    });

    it("allows only reviewers and admins to create exports (PQ-35)", () => {
        expect(canCreateExport("annotator")).toBe(false);
        expect(canCreateExport("reviewer")).toBe(true);
        expect(canCreateExport("admin")).toBe(true);
        expect(canCreateExport(null)).toBe(false);
    });

    it("resolves the project role from memberships, with global admin winning", () => {
        const me = {
            global_role: "user",
            memberships: [{ project_id: "p1", role: "reviewer" }],
        };
        expect(resolveProjectRole(me, "p1")).toBe("reviewer");
        expect(resolveProjectRole(me, "p2")).toBeNull();

        const admin = { global_role: "admin", memberships: [] };
        expect(resolveProjectRole(admin, "p1")).toBe("admin");
    });
});
