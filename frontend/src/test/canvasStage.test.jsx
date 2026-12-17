import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";

vi.mock("react-konva", () => ({
    Stage: ({ children }) => <div data-testid="stage">{children}</div>,
    Layer: ({ children }) => <div data-testid="layer">{children}</div>,
    Group: ({ children, onClick, opacity }) => (
        <div
            data-testid="group"
            onClick={onClick}
            style={{ opacity }}
            data-opacity={opacity != null ? String(opacity) : undefined}
        >
            {children}
        </div>
    ),
    Rect: ({ dash }) => <div data-testid="rect" data-dash={dash ? "dashed" : undefined} />,
    Line: ({ dash }) => <div data-testid="line" data-dash={dash ? "dashed" : undefined} />,
    Text: ({ text }) => <div data-testid="text">{text}</div>,
    Image: () => <div data-testid="image" />,
}));

vi.mock("use-image", () => ({
    default: () => [null, "loaded"],
}));

import { CanvasStage } from "../components/CanvasStage";
import { useAnnotationStore } from "../store/annotationStore";

afterEach(cleanup);

describe("CanvasStage controls and interaction", () => {
    it("renders zoom controls and handles zoom in/out/reset", () => {
        render(
            <CanvasStage
                imageUrl="http://example.com/test.jpg"
                imageWidth={800}
                imageHeight={600}
            />
        );

        const zoomInBtn = screen.getByTitle("Zoom in (Ctrl++)");
        const zoomOutBtn = screen.getByTitle("Zoom out (Ctrl+-)");
        const resetBtn = screen.getByTitle("Reset zoom (Ctrl+0)");

        expect(resetBtn).toHaveTextContent("100%");

        fireEvent.click(zoomInBtn);
        expect(resetBtn).toHaveTextContent("115%");

        fireEvent.click(zoomOutBtn);
        expect(resetBtn).toHaveTextContent("100%");

        fireEvent.click(zoomOutBtn);
        expect(resetBtn).toHaveTextContent("85%");

        fireEvent.click(resetBtn);
        expect(resetBtn).toHaveTextContent("100%");
    });

    it("renders annotations with confidence badge and calls onSelectAnnotation on click", () => {
        const onSelect = vi.fn();
        const testAnnotations = [
            {
                id: "ann-bbox-1",
                label: "car",
                confidence: 0.92,
                geometry: { type: "bbox", x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
                source: "auto",
                status: "draft",
            },
            {
                id: "ann-poly-2",
                label: "person",
                confidence: 0.85,
                geometry: {
                    type: "polygon",
                    points: [
                        { x: 0.5, y: 0.5 },
                        { x: 0.6, y: 0.5 },
                        { x: 0.6, y: 0.7 },
                        { x: 0.5, y: 0.7 },
                    ],
                },
                source: "auto",
                status: "draft",
            },
        ];

        render(
            <CanvasStage
                imageUrl="http://example.com/test.jpg"
                imageWidth={800}
                imageHeight={600}
                readOnly={true}
                annotations={testAnnotations}
                highlightedId="ann-bbox-1"
                onSelectAnnotation={onSelect}
            />
        );

        expect(screen.getByText("car · 92%")).toBeInTheDocument();
        expect(screen.getByText("person · 85%")).toBeInTheDocument();

        fireEvent.click(screen.getByText("car · 92%"));
        expect(onSelect).toHaveBeenCalledWith("ann-bbox-1");
    });

    it("dims and dashes annotations below confidence threshold on Konva stage", () => {
        const testAnnotations = [
            {
                id: "ann-low-bbox",
                label: "car",
                confidence: 0.45,
                geometry: { type: "bbox", x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
                source: "auto",
                status: "draft",
            },
            {
                id: "ann-high-poly",
                label: "person",
                confidence: 0.9,
                geometry: {
                    type: "polygon",
                    points: [
                        { x: 0.5, y: 0.5 },
                        { x: 0.6, y: 0.5 },
                        { x: 0.6, y: 0.7 },
                    ],
                },
                source: "auto",
                status: "draft",
            },
            {
                id: "ann-manual",
                label: "bicycle",
                confidence: 0.3,
                geometry: { type: "bbox", x: 0.2, y: 0.3, w: 0.1, h: 0.1 },
                source: "manual",
                status: "draft",
            },
        ];

        render(
            <CanvasStage
                imageUrl="http://example.com/test.jpg"
                imageWidth={800}
                imageHeight={600}
                readOnly={true}
                annotations={testAnnotations}
                confidenceThreshold={0.7}
            />
        );

        const groups = screen.getAllByTestId("group");
        const groupsWithOpacity = groups.filter((g) => g.getAttribute("data-opacity") != null);

        expect(groupsWithOpacity.length).toBeGreaterThanOrEqual(3);
        const lowGroup = groupsWithOpacity.find((g) => g.getAttribute("data-opacity") === "0.3");
        expect(lowGroup).toBeDefined();

        const highGroup = groupsWithOpacity.find((g) => g.getAttribute("data-opacity") === "1");
        expect(highGroup).toBeDefined();

        // Manual annotations should have opacity 1 even if confidence is low
        const manualGroup = groupsWithOpacity.find(
            (g) => g.getAttribute("data-opacity") === "1" && g.textContent?.includes("bicycle")
        );
        expect(manualGroup).toBeDefined();

        // Check dashed rects
        const rects = screen.getAllByTestId("rect");
        const dashedRect = rects.find((r) => r.getAttribute("data-dash") === "dashed");
        expect(dashedRect).toBeDefined();
    });

    it("does not leak store confidenceThreshold when annotations prop is provided without threshold (e.g. ReviewPage)", () => {
        // Set a high confidence threshold in the store
        useAnnotationStore.setState({ confidenceThreshold: 0.85 });

        const testAnnotations = [
            {
                id: "ann-review-1",
                label: "car",
                confidence: 0.45,
                geometry: { type: "bbox", x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
                source: "auto",
                status: "draft",
            },
        ];

        render(
            <CanvasStage
                imageUrl="http://example.com/test.jpg"
                imageWidth={800}
                imageHeight={600}
                readOnly={true}
                annotations={testAnnotations}
            />
        );

        const groups = screen.getAllByTestId("group");
        const groupsWithOpacity = groups.filter((g) => g.getAttribute("data-opacity") != null);

        // Opacity should be 1 (NOT dimmed to 0.3)
        expect(groupsWithOpacity.length).toBeGreaterThanOrEqual(1);
        const lowGroup = groupsWithOpacity.find((g) => g.getAttribute("data-opacity") === "0.3");
        expect(lowGroup).toBeUndefined();

        // No dashed rects
        const rects = screen.getAllByTestId("rect");
        const dashedRect = rects.find((r) => r.getAttribute("data-dash") === "dashed");
        expect(dashedRect).toBeUndefined();

        // Clean up store
        useAnnotationStore.getState().reset();
    });
});
