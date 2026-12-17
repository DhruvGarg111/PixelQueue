import { describe, expect, it } from "vitest";
import {
    denormalizeBBox,
    denormalizePolygon,
    normalizePoint,
    translatePolygonPoints,
} from "../components/geometry";

describe("geometry transforms", () => {
    it("normalizes and clamps points", () => {
        const point = normalizePoint(200, -50, 1000, 500);
        expect(point.x).toBe(0.2);
        expect(point.y).toBe(0);
    });

    it("denormalizes bbox correctly", () => {
        const b = denormalizeBBox({ type: "bbox", x: 0.1, y: 0.1, w: 0.2, h: 0.3 }, 1000, 500);
        expect(b).toEqual({ x: 100, y: 50, w: 200, h: 150 });
    });

    it("denormalizes polygon points", () => {
        const points = denormalizePolygon(
            {
                type: "polygon",
                points: [
                    { x: 0.1, y: 0.2 },
                    { x: 0.2, y: 0.3 },
                    { x: 0.3, y: 0.4 },
                ],
            },
            1000,
            500
        );
        expect(points).toEqual([100, 100, 200, 150, 300, 200]);
    });

    // PQ-31: Polygon translation tests
    it("translates polygon without distorting shapes at canvas boundaries", () => {
        const triangle = [
            { x: 0.2, y: 0.2 },
            { x: 0.4, y: 0.2 },
            { x: 0.3, y: 0.4 },
        ];

        const origDist01 = Math.hypot(triangle[0].x - triangle[1].x, triangle[0].y - triangle[1].y);
        const origDist12 = Math.hypot(triangle[1].x - triangle[2].x, triangle[1].y - triangle[2].y);
        const origDist20 = Math.hypot(triangle[2].x - triangle[0].x, triangle[2].y - triangle[0].y);

        const checkDistances = (translated) => {
            const d01 = Math.hypot(
                translated[0].x - translated[1].x,
                translated[0].y - translated[1].y
            );
            const d12 = Math.hypot(
                translated[1].x - translated[2].x,
                translated[1].y - translated[2].y
            );
            const d20 = Math.hypot(
                translated[2].x - translated[0].x,
                translated[2].y - translated[0].y
            );
            expect(d01).toBeCloseTo(origDist01, 5);
            expect(d12).toBeCloseTo(origDist12, 5);
            expect(d20).toBeCloseTo(origDist20, 5);
            for (const pt of translated) {
                expect(pt.x).toBeGreaterThanOrEqual(0);
                expect(pt.x).toBeLessThanOrEqual(1);
                expect(pt.y).toBeGreaterThanOrEqual(0);
                expect(pt.y).toBeLessThanOrEqual(1);
            }
        };

        // Drag past left edge
        checkDistances(translatePolygonPoints(triangle, -0.5, 0));
        // Drag past right edge
        checkDistances(translatePolygonPoints(triangle, 0.9, 0));
        // Drag past top edge
        checkDistances(translatePolygonPoints(triangle, 0, -0.5));
        // Drag past bottom edge
        checkDistances(translatePolygonPoints(triangle, 0, 0.9));
        // Drag past top-left corner
        checkDistances(translatePolygonPoints(triangle, -0.8, -0.8));
        // Drag past bottom-right corner
        checkDistances(translatePolygonPoints(triangle, 0.9, 0.9));
    });
});
