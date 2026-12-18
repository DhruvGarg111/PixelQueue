import { create } from "zustand";

const MAX_HISTORY = 50;

/**
 * Push the current annotations snapshot into the undo stack.
 * Clears the redo stack (new edits invalidate forward history).
 */
function pushHistory(state) {
    const snapshot = state.annotations;
    const past = state._past.length >= MAX_HISTORY ? state._past.slice(1) : state._past;
    return { _past: [...past, snapshot], _future: [] };
}

export const useAnnotationStore = create((set, get) => ({
    tool: "select",
    annotations: [],
    selectedId: null,

    confidenceThreshold: 0,

    // --- Undo/Redo History ---
    _past: [],
    _future: [],

    undo: () => {
        const { _past, annotations, _future } = get();
        if (_past.length === 0) return;
        const previous = _past[_past.length - 1];
        set({
            _past: _past.slice(0, -1),
            _future: [annotations, ..._future],
            annotations: previous,
            selectedId: null,
        });
    },

    redo: () => {
        const { _past, annotations, _future } = get();
        if (_future.length === 0) return;
        const next = _future[0];
        set({
            _past: [..._past, annotations],
            _future: _future.slice(1),
            annotations: next,
            selectedId: null,
        });
    },

    // --- Tool ---
    setTool: (tool) => set({ tool }),

    // --- Confidence Threshold ---
    setConfidenceThreshold: (threshold) => {
        const num =
            typeof threshold === "number"
                ? threshold
                : typeof threshold === "string" && threshold.trim() !== ""
                  ? Number(threshold)
                  : 0;
        const val = Number.isFinite(num) ? Math.max(0, Math.min(1, num > 1 ? num / 100 : num)) : 0;
        set({ confidenceThreshold: val });
    },

    // --- Server Data (no history — external source of truth) ---
    setAnnotationsFromServer: (items) =>
        set({
            annotations: items.map((it) => ({
                id: it.id,
                label: it.label,
                geometry: it.geometry,
                source: it.source,
                status: it.status,
                confidence: it.confidence,
            })),
            selectedId: null,
            confidenceThreshold: 0,
            _past: [],
            _future: [],
        }),

    // --- Mutations (each pushes undo history) ---
    addAnnotation: (item) =>
        set((state) => ({
            ...pushHistory(state),
            annotations: [...state.annotations, item],
            selectedId: item.id,
        })),

    updateAnnotation: (id, patch) =>
        set((state) => ({
            ...pushHistory(state),
            annotations: state.annotations.map((it) => (it.id === id ? { ...it, ...patch } : it)),
        })),

    removeAnnotation: (id) =>
        set((state) => ({
            ...pushHistory(state),
            annotations: state.annotations.filter((it) => it.id !== id),
            selectedId: state.selectedId === id ? null : state.selectedId,
        })),

    removeAnnotationsBelowConfidence: (minConfidence) => {
        const raw =
            typeof minConfidence === "number" && Number.isFinite(minConfidence)
                ? minConfidence
                : typeof minConfidence === "string" &&
                    minConfidence.trim() !== "" &&
                    !Number.isNaN(Number(minConfidence))
                  ? Number(minConfidence)
                  : minConfidence === undefined
                    ? get().confidenceThreshold
                    : 0;
        const threshold =
            typeof raw === "number" && Number.isFinite(raw)
                ? Math.max(0, Math.min(1, raw > 1 ? raw / 100 : raw))
                : 0;
        if (threshold <= 0) return 0;

        const { annotations } = get();
        const toRemove = annotations.filter(
            (it) => it.confidence != null && it.source !== "manual" && it.confidence < threshold
        );
        if (toRemove.length === 0) return 0;

        const removedIds = new Set(toRemove.map((it) => it.id));
        const remaining = annotations.filter((it) => !removedIds.has(it.id));

        set((state) => ({
            ...pushHistory(state),
            annotations: remaining,
            selectedId: removedIds.has(state.selectedId) ? null : state.selectedId,
        }));

        return toRemove.length;
    },

    selectAnnotation: (id) => set({ selectedId: id }),

    reset: () =>
        set({
            tool: "select",
            annotations: [],
            selectedId: null,
            confidenceThreshold: 0,
            _past: [],
            _future: [],
        }),
}));
