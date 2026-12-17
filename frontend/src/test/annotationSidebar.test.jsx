import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { AnnotationSidebar } from "../components/AnnotationSidebar";
import { useAnnotationStore } from "../store/annotationStore";

const mockToast = vi.fn();
vi.mock("../components/ui/Toaster", () => ({
    useToast: () => ({ toast: mockToast }),
}));

describe("AnnotationSidebar confidence controls", () => {
    beforeEach(() => {
        useAnnotationStore.getState().reset();
        mockToast.mockClear();
    });

    afterEach(() => {
        cleanup();
    });

    it("does not render confidence filter card when annotations have no confidence scores", () => {
        useAnnotationStore.setState({
            annotations: [
                {
                    id: "ann-manual",
                    label: "box",
                    confidence: null,
                    source: "manual",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
            ],
        });

        render(<AnnotationSidebar />);
        expect(screen.queryByTestId("confidence-filter-card")).not.toBeInTheDocument();
        expect(screen.queryByTestId("purge-button")).not.toBeInTheDocument();
    });

    it("renders confidence filter card and preset chips when annotations have confidence", () => {
        useAnnotationStore.setState({
            annotations: [
                {
                    id: "ann-auto-1",
                    label: "car",
                    confidence: 0.65,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
                {
                    id: "ann-auto-2",
                    label: "bus",
                    confidence: 0.85,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
            ],
            confidenceThreshold: 0,
        });

        render(<AnnotationSidebar />);
        expect(screen.getByTestId("confidence-filter-card")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "50%" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "70%" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "80%" })).toBeInTheDocument();

        const purgeButton = screen.getByTestId("purge-button");
        expect(purgeButton).toBeDisabled();
        expect(purgeButton).toHaveTextContent("Purge 0 below 0%");
    });

    it("updates threshold when slider changes and displays dynamic purge count", () => {
        useAnnotationStore.setState({
            annotations: [
                {
                    id: "ann-auto-1",
                    label: "car",
                    confidence: 0.45,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
                {
                    id: "ann-auto-2",
                    label: "truck",
                    confidence: 0.65,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
                {
                    id: "ann-auto-3",
                    label: "pedestrian",
                    confidence: 0.88,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
            ],
            confidenceThreshold: 0,
        });

        const { rerender } = render(<AnnotationSidebar />);

        const slider = screen.getByLabelText("Confidence threshold");
        fireEvent.change(slider, { target: { value: "70" } });

        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0.7);

        rerender(<AnnotationSidebar />);

        const purgeBtn = screen.getByTestId("purge-button");
        expect(purgeBtn).not.toBeDisabled();
        expect(purgeBtn).toHaveTextContent("Purge 2 below 70%");
    });

    it("sets threshold when preset chips are clicked", () => {
        useAnnotationStore.setState({
            annotations: [
                {
                    id: "ann-auto-1",
                    label: "car",
                    confidence: 0.72,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
            ],
            confidenceThreshold: 0,
        });

        const { rerender } = render(<AnnotationSidebar />);

        fireEvent.click(screen.getByRole("button", { name: "80%" }));
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0.8);

        rerender(<AnnotationSidebar />);
        expect(screen.getByTestId("purge-button")).toHaveTextContent("Purge 1 below 80%");
    });

    it("purges below-threshold annotations on click and shows toast confirmation", () => {
        useAnnotationStore.setState({
            annotations: [
                {
                    id: "ann-auto-low",
                    label: "dog",
                    confidence: 0.42,
                    source: "model",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
                {
                    id: "ann-auto-high",
                    label: "cat",
                    confidence: 0.91,
                    source: "model",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
            ],
            confidenceThreshold: 0.5,
        });

        render(<AnnotationSidebar />);

        const purgeBtn = screen.getByTestId("purge-button");
        expect(purgeBtn).toHaveTextContent("Purge 1 below 50%");

        fireEvent.click(purgeBtn);

        expect(useAnnotationStore.getState().annotations.length).toBe(1);
        expect(useAnnotationStore.getState().annotations[0].id).toBe("ann-auto-high");

        expect(mockToast).toHaveBeenCalledWith(
            expect.objectContaining({
                title: "Annotations purged",
                tone: "success",
            })
        );
    });

    it("visually dims annotations below threshold in AnnotationItem and tags them with Below threshold badge", () => {
        useAnnotationStore.setState({
            annotations: [
                {
                    id: "ann-low",
                    label: "car",
                    confidence: 0.35,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
                {
                    id: "ann-high",
                    label: "bus",
                    confidence: 0.82,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
                {
                    id: "ann-manual",
                    label: "person",
                    confidence: 0.2,
                    source: "manual",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
            ],
            confidenceThreshold: 0.5,
        });

        render(<AnnotationSidebar />);

        const lowItem = screen.getByTestId("annotation-item-ann-low");
        const highItem = screen.getByTestId("annotation-item-ann-high");
        const manualItem = screen.getByTestId("annotation-item-ann-manual");

        expect(lowItem).toHaveAttribute("data-below-threshold", "true");
        expect(lowItem).toHaveClass("opacity-40");

        expect(highItem).toHaveAttribute("data-below-threshold", "false");
        expect(highItem).not.toHaveClass("opacity-40");

        // Manual annotations are never flagged as below threshold
        expect(manualItem).toHaveAttribute("data-below-threshold", "false");
        expect(manualItem).not.toHaveClass("opacity-40");

        expect(screen.getByText("Below threshold")).toBeInTheDocument();
    });

    it("retains selection styling and dashed border when a below-threshold annotation is selected", () => {
        useAnnotationStore.setState({
            annotations: [
                {
                    id: "ann-low",
                    label: "car",
                    confidence: 0.35,
                    source: "auto",
                    geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
                    status: "draft",
                },
            ],
            confidenceThreshold: 0.5,
            selectedId: "ann-low",
        });

        render(<AnnotationSidebar />);

        const lowItem = screen.getByTestId("annotation-item-ann-low");
        expect(lowItem).toHaveAttribute("data-below-threshold", "true");
        expect(lowItem).toHaveClass("border-primary");
        expect(lowItem).toHaveClass("border-dashed");
        expect(lowItem).toHaveClass("ring-primary/30");
        expect(lowItem).toHaveClass("opacity-40");
    });
});
