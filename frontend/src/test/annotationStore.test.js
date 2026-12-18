import { beforeEach, describe, expect, it } from "vitest";
import { useAnnotationStore } from "../store/annotationStore";

describe("annotationStore confidence filtering and undo/redo", () => {
    beforeEach(() => {
        useAnnotationStore.getState().reset();
    });

    it("initializes with confidenceThreshold at 0", () => {
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0);
    });

    it("sets confidence threshold with float and percentage values", () => {
        const { setConfidenceThreshold } = useAnnotationStore.getState();

        setConfidenceThreshold(0.65);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0.65);

        // Percentage > 1 should be normalized to 0..1
        setConfidenceThreshold(80);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0.8);

        // Clamping bounds
        setConfidenceThreshold(150);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(1.0);

        setConfidenceThreshold(-0.5);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0);

        setConfidenceThreshold(null);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0);
    });

    it("removes annotations below confidence threshold while preserving manual and high-confidence annotations", () => {
        const store = useAnnotationStore.getState();

        store.addAnnotation({
            id: "ann-auto-low",
            label: "car",
            confidence: 0.45,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-auto-mid",
            label: "truck",
            confidence: 0.65,
            source: "model",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-auto-high",
            label: "person",
            confidence: 0.92,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-manual-no-conf",
            label: "sign",
            confidence: null,
            source: "manual",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-manual-low-conf",
            label: "traffic_light",
            confidence: 0.3,
            source: "manual",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });

        expect(useAnnotationStore.getState().annotations.length).toBe(5);

        // Purge below 70% (0.7)
        const removedCount = useAnnotationStore.getState().removeAnnotationsBelowConfidence(0.7);
        expect(removedCount).toBe(2); // ann-auto-low (0.45) and ann-auto-mid (0.65)

        const remaining = useAnnotationStore.getState().annotations;
        expect(remaining.map((a) => a.id)).toEqual([
            "ann-auto-high",
            "ann-manual-no-conf",
            "ann-manual-low-conf",
        ]);
    });

    it("supports percentage format in removeAnnotationsBelowConfidence(70)", () => {
        const store = useAnnotationStore.getState();
        store.addAnnotation({
            id: "ann-1",
            label: "car",
            confidence: 0.55,
            source: "model",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-2",
            label: "car",
            confidence: 0.75,
            source: "model",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });

        const removedCount = useAnnotationStore.getState().removeAnnotationsBelowConfidence(70);
        expect(removedCount).toBe(1);
        expect(useAnnotationStore.getState().annotations.map((a) => a.id)).toEqual(["ann-2"]);
    });

    it("pushes to undo stack so undo and redo work cleanly", () => {
        const store = useAnnotationStore.getState();
        store.addAnnotation({
            id: "ann-1",
            label: "car",
            confidence: 0.4,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-2",
            label: "bus",
            confidence: 0.85,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });

        expect(useAnnotationStore.getState()._past.length).toBe(2);

        // Purge
        useAnnotationStore.getState().removeAnnotationsBelowConfidence(0.5);
        expect(useAnnotationStore.getState().annotations.length).toBe(1);
        expect(useAnnotationStore.getState().annotations[0].id).toBe("ann-2");
        expect(useAnnotationStore.getState()._past.length).toBe(3);

        // Undo
        useAnnotationStore.getState().undo();
        expect(useAnnotationStore.getState().annotations.length).toBe(2);
        expect(useAnnotationStore.getState().annotations.map((a) => a.id)).toEqual([
            "ann-1",
            "ann-2",
        ]);

        // Redo
        useAnnotationStore.getState().redo();
        expect(useAnnotationStore.getState().annotations.length).toBe(1);
        expect(useAnnotationStore.getState().annotations[0].id).toBe("ann-2");
    });

    it("clears selectedId if selected annotation was removed", () => {
        const store = useAnnotationStore.getState();
        store.addAnnotation({
            id: "ann-1",
            label: "car",
            confidence: 0.4,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.selectAnnotation("ann-1");
        expect(useAnnotationStore.getState().selectedId).toBe("ann-1");

        store.removeAnnotationsBelowConfidence(0.5);
        expect(useAnnotationStore.getState().selectedId).toBeNull();
    });

    it("preserves selectedId if selected annotation was not removed", () => {
        const store = useAnnotationStore.getState();
        store.addAnnotation({
            id: "ann-1",
            label: "car",
            confidence: 0.4,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-2",
            label: "bus",
            confidence: 0.9,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.selectAnnotation("ann-2");

        store.removeAnnotationsBelowConfidence(0.5);
        expect(useAnnotationStore.getState().selectedId).toBe("ann-2");
    });

    it("does nothing and returns 0 when no annotations are below threshold", () => {
        const store = useAnnotationStore.getState();
        store.addAnnotation({
            id: "ann-1",
            label: "car",
            confidence: 0.95,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        const pastLengthBefore = useAnnotationStore.getState()._past.length;

        const count = store.removeAnnotationsBelowConfidence(0.5);
        expect(count).toBe(0);
        expect(useAnnotationStore.getState()._past.length).toBe(pastLengthBefore);
    });

    it("purges using store confidenceThreshold when called with no arguments", () => {
        const store = useAnnotationStore.getState();
        store.setConfidenceThreshold(0.7);

        store.addAnnotation({
            id: "ann-low",
            label: "car",
            confidence: 0.5,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });
        store.addAnnotation({
            id: "ann-high",
            label: "bus",
            confidence: 0.9,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });

        const removedCount = store.removeAnnotationsBelowConfidence();
        expect(removedCount).toBe(1);
        expect(useAnnotationStore.getState().annotations.map((a) => a.id)).toEqual(["ann-high"]);
    });

    it("safely handles invalid inputs and numeric strings without crashing or corrupting state", () => {
        const store = useAnnotationStore.getState();
        store.setConfidenceThreshold(0.7);

        store.addAnnotation({
            id: "ann-low",
            label: "car",
            confidence: 0.5,
            source: "auto",
            geometry: { type: "bbox", x: 0, y: 0, w: 10, h: 10 },
        });

        // Calling with null or NaN should safely return 0 without deleting or corrupting
        expect(store.removeAnnotationsBelowConfidence(null)).toBe(0);
        expect(store.removeAnnotationsBelowConfidence(NaN)).toBe(0);
        expect(useAnnotationStore.getState().annotations.length).toBe(1);

        // Calling with valid string threshold "0.8" or "80" should work
        expect(store.removeAnnotationsBelowConfidence("80")).toBe(1);
        expect(useAnnotationStore.getState().annotations.length).toBe(0);

        // setConfidenceThreshold with NaN or string
        store.setConfidenceThreshold(NaN);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0);

        store.setConfidenceThreshold("75");
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0.75);
    });

    it("resets confidenceThreshold on store reset and setAnnotationsFromServer", () => {
        useAnnotationStore.getState().setConfidenceThreshold(0.75);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0.75);

        useAnnotationStore.getState().reset();
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0);

        useAnnotationStore.getState().setConfidenceThreshold(0.75);
        useAnnotationStore.getState().setAnnotationsFromServer([
            {
                id: "1",
                label: "test",
                geometry: { type: "bbox" },
                source: "manual",
                status: "draft",
            },
        ]);
        expect(useAnnotationStore.getState().confidenceThreshold).toBe(0);
    });
});
