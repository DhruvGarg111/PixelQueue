import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text } from "react-konva";
import useImage from "use-image";
import { useAnnotationStore } from "../store/annotationStore";
import {
    denormalizeBBox,
    denormalizePolygon,
    normalizePoint,
    translatePolygonPoints,
} from "./geometry";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";

const ACTIVE_STROKE = "#6366F1";
const IDLE_STROKE = "rgba(99,102,241,0.72)";
const DIM_STROKE = "rgba(99,102,241,0.25)";
const DRAFT_STROKE = "#8B5CF6";
const ZOOM_STEP = 0.15;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;

function uid() {
    return crypto.randomUUID();
}

function distance(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Canvas + Konva annotation stage.
 *
 * In review (readOnly) mode the stage renders a provided annotation set
 * with no drawing or dragging: the highlighted annotation is drawn at
 * full emphasis and the rest are dimmed when `dimNonSelected` is set.
 * `onSelectAnnotation` is invoked instead of the store selection.
 */
export function CanvasStage({
    imageUrl,
    imageWidth,
    imageHeight,
    readOnly = false,
    annotations: annotationsOverride = null,
    highlightedId = null,
    dimNonSelected = false,
    onSelectAnnotation = null,
    confidenceThreshold: confidenceThresholdOverride = null,
}) {
    const [image] = useImage(imageUrl, "anonymous");
    const tool = useAnnotationStore((s) => s.tool);
    const storeAnnotations = useAnnotationStore((s) => s.annotations);
    const storeSelectedId = useAnnotationStore((s) => s.selectedId);
    const storeConfidenceThreshold = useAnnotationStore((s) => s.confidenceThreshold);
    const addAnnotation = useAnnotationStore((s) => s.addAnnotation);
    const updateAnnotation = useAnnotationStore((s) => s.updateAnnotation);
    const selectAnnotation = useAnnotationStore((s) => s.selectAnnotation);

    const annotations = annotationsOverride ?? storeAnnotations;
    const selectedId = highlightedId ?? storeSelectedId;
    const rawThreshold =
        confidenceThresholdOverride !== undefined && confidenceThresholdOverride !== null
            ? confidenceThresholdOverride
            : annotationsOverride
              ? 0
              : (storeConfidenceThreshold ?? 0);
    const normalizedThreshold =
        typeof rawThreshold === "number" && Number.isFinite(rawThreshold)
            ? Math.max(0, Math.min(1, rawThreshold > 1 ? rawThreshold / 100 : rawThreshold))
            : 0;

    const [draftBox, setDraftBox] = useState(null);
    const [draftPolygon, setDraftPolygon] = useState([]);
    const containerRef = useRef(null);
    const [availableWidth, setAvailableWidth] = useState(980);
    const [availableHeight, setAvailableHeight] = useState(800);

    // --- Zoom & Pan state ---
    const [zoom, setZoom] = useState(1);
    const [stagePos, setStagePos] = useState({ x: 0, y: 0 });
    const [panMode, setPanMode] = useState(false);

    const zoomIn = useCallback(() => setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP)), []);
    const zoomOut = useCallback(() => setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP)), []);
    const zoomReset = useCallback(() => {
        setZoom(1);
        setStagePos({ x: 0, y: 0 });
    }, []);

    // Wire keyboard shortcuts
    useKeyboardShortcuts({ onZoomIn: zoomIn, onZoomOut: zoomOut, onZoomReset: zoomReset });

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (readOnly || event.code !== "Space" || event.repeat) return;
            const target = event.target;
            if (
                target?.isContentEditable ||
                ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName)
            ) {
                return;
            }
            event.preventDefault();
            setPanMode(true);
        };
        const handleKeyUp = (event) => {
            if (event.code === "Space") setPanMode(false);
        };
        const handleBlur = () => setPanMode(false);
        window.addEventListener("keydown", handleKeyDown);
        window.addEventListener("keyup", handleKeyUp);
        window.addEventListener("blur", handleBlur);
        return () => {
            window.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("keyup", handleKeyUp);
            window.removeEventListener("blur", handleBlur);
        };
    }, [readOnly]);

    useEffect(() => {
        if (!containerRef.current || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver((entries) => {
            const width = Math.floor(entries[0]?.contentRect?.width ?? 980);
            const height = Math.floor(entries[0]?.contentRect?.height ?? 800);
            setAvailableWidth(Math.max(320, width - 16));
            setAvailableHeight(Math.max(320, height - 16));
        });
        observer.observe(containerRef.current);
        return () => observer.disconnect();
    }, []);

    const { displayWidth, displayHeight } = useMemo(() => {
        if (!imageWidth || !imageHeight) return { displayWidth: 800, displayHeight: 600 };
        const ratio = Math.min(availableWidth / imageWidth, availableHeight / imageHeight);
        return {
            displayWidth: Math.round(imageWidth * ratio),
            displayHeight: Math.round(imageHeight * ratio),
        };
    }, [availableWidth, availableHeight, imageHeight, imageWidth]);

    function stagePoint(evt) {
        const stage = evt.target.getStage();
        const p = stage.getPointerPosition();
        if (!p) return null;
        // Correct for zoom & pan
        return { x: (p.x - stagePos.x) / zoom, y: (p.y - stagePos.y) / zoom };
    }

    function finalizePolygon(points) {
        if (points.length < 3) return;
        const geometry = {
            type: "polygon",
            points: points.map((p) => normalizePoint(p.x, p.y, displayWidth, displayHeight)),
        };
        addAnnotation({
            id: uid(),
            label: "object",
            geometry,
            source: "manual",
            status: "draft",
            confidence: null,
        });
        setDraftPolygon([]);
    }

    function onMouseDown(evt) {
        if (readOnly || panMode) return;
        const p = stagePoint(evt);
        if (!p) return;
        if (tool === "bbox") {
            setDraftBox({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
            return;
        }
        if (tool === "polygon") {
            if (draftPolygon.length >= 3) {
                const first = draftPolygon[0];
                if (distance(first, { x: p.x, y: p.y }) < 10 / zoom) {
                    finalizePolygon(draftPolygon);
                    return;
                }
            }
            setDraftPolygon((prev) => [...prev, { x: p.x, y: p.y }]);
        }
    }

    function onMouseMove(evt) {
        if (readOnly || panMode) return;
        if (!draftBox || tool !== "bbox") return;
        const p = stagePoint(evt);
        if (!p) return;
        setDraftBox((prev) => (prev ? { ...prev, x2: p.x, y2: p.y } : null));
    }

    function onMouseUp() {
        if (readOnly || panMode) return;
        if (!draftBox || tool !== "bbox") return;
        const x = Math.min(draftBox.x1, draftBox.x2);
        const y = Math.min(draftBox.y1, draftBox.y2);
        const w = Math.abs(draftBox.x2 - draftBox.x1);
        const h = Math.abs(draftBox.y2 - draftBox.y1);
        setDraftBox(null);
        if (w < 5 / zoom || h < 5 / zoom) return;
        const geometry = {
            type: "bbox",
            x: x / displayWidth,
            y: y / displayHeight,
            w: w / displayWidth,
            h: h / displayHeight,
        };
        addAnnotation({
            id: uid(),
            label: "object",
            geometry,
            source: "manual",
            status: "draft",
            confidence: null,
        });
    }

    function onWheel(evt) {
        evt.evt.preventDefault();
        const delta = evt.evt.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
        const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom + delta));
        // Zoom towards pointer
        const pointer = evt.target.getStage().getPointerPosition();
        if (pointer) {
            const mouseX = (pointer.x - stagePos.x) / zoom;
            const mouseY = (pointer.y - stagePos.y) / zoom;
            setStagePos({
                x: pointer.x - mouseX * newZoom,
                y: pointer.y - mouseY * newZoom,
            });
        }
        setZoom(newZoom);
    }

    const draftPolygonPoints = draftPolygon.flatMap((p) => [p.x, p.y]);

    const highlightStroke = useCallback(
        (ann) => {
            if (selectedId === ann.id) return ACTIVE_STROKE;
            if (dimNonSelected && selectedId) return DIM_STROKE;
            return IDLE_STROKE;
        },
        [dimNonSelected, selectedId]
    );

    // Memoize the annotations mapping so Konva reconciliation does not run on
    // every frame while drafting (e.g. draftBox updates on mouse move).
    const renderedAnnotations = useMemo(
        () =>
            annotations.map((ann) => {
                const isInteractive = !readOnly;
                if (ann.geometry.type === "bbox") {
                    const g = ann.geometry;
                    const bbox = denormalizeBBox(g, displayWidth, displayHeight);
                    const isSelected = selectedId === ann.id;
                    const confText =
                        ann.confidence != null ? ` · ${Math.round(ann.confidence * 100)}%` : "";
                    const labelText = `${ann.label || "object"}${confText}`;
                    const badgeWidth = Math.max(
                        36 / zoom,
                        labelText.length * (6.2 / zoom) + 10 / zoom
                    );
                    const badgeHeight = 15 / zoom;
                    const handleSize = 6 / zoom;

                    const badgeX = Math.max(0, Math.min(displayWidth - badgeWidth, bbox.x));
                    const badgeY = Math.max(0, bbox.y - 17 / zoom);

                    const isBelowThreshold = Boolean(
                        normalizedThreshold > 0 &&
                        ann.confidence != null &&
                        ann.source !== "manual" &&
                        ann.confidence < normalizedThreshold
                    );

                    return (
                        <Group
                            key={ann.id}
                            opacity={isBelowThreshold ? 0.3 : 1}
                            draggable={isInteractive && tool === "select" && !panMode}
                            onClick={() =>
                                readOnly ? onSelectAnnotation?.(ann.id) : selectAnnotation(ann.id)
                            }
                            onDragEnd={(evt) => {
                                const dx = evt.target.x();
                                const dy = evt.target.y();
                                evt.target.x(0);
                                evt.target.y(0);
                                updateAnnotation(ann.id, {
                                    geometry: {
                                        ...g,
                                        x: Math.max(0, Math.min(1 - g.w, g.x + dx / displayWidth)),
                                        y: Math.max(0, Math.min(1 - g.h, g.y + dy / displayHeight)),
                                    },
                                });
                            }}
                        >
                            <Rect
                                x={bbox.x}
                                y={bbox.y}
                                width={bbox.w}
                                height={bbox.h}
                                stroke={highlightStroke(ann)}
                                strokeWidth={2 / zoom}
                                dash={isBelowThreshold ? [4 / zoom, 3 / zoom] : undefined}
                                fill={
                                    isSelected ? "rgba(99,102,241,0.15)" : "rgba(99,102,241,0.04)"
                                }
                            />
                            {isSelected && (
                                <Group listening={false}>
                                    <Rect
                                        x={bbox.x - handleSize / 2}
                                        y={bbox.y - handleSize / 2}
                                        width={handleSize}
                                        height={handleSize}
                                        fill="#FFFFFF"
                                        stroke={ACTIVE_STROKE}
                                        strokeWidth={1.5 / zoom}
                                    />
                                    <Rect
                                        x={bbox.x + bbox.w - handleSize / 2}
                                        y={bbox.y - handleSize / 2}
                                        width={handleSize}
                                        height={handleSize}
                                        fill="#FFFFFF"
                                        stroke={ACTIVE_STROKE}
                                        strokeWidth={1.5 / zoom}
                                    />
                                    <Rect
                                        x={bbox.x - handleSize / 2}
                                        y={bbox.y + bbox.h - handleSize / 2}
                                        width={handleSize}
                                        height={handleSize}
                                        fill="#FFFFFF"
                                        stroke={ACTIVE_STROKE}
                                        strokeWidth={1.5 / zoom}
                                    />
                                    <Rect
                                        x={bbox.x + bbox.w - handleSize / 2}
                                        y={bbox.y + bbox.h - handleSize / 2}
                                        width={handleSize}
                                        height={handleSize}
                                        fill="#FFFFFF"
                                        stroke={ACTIVE_STROKE}
                                        strokeWidth={1.5 / zoom}
                                    />
                                </Group>
                            )}
                            {(ann.confidence != null || isSelected) && (
                                <Group x={badgeX} y={badgeY} listening={false}>
                                    <Rect
                                        width={badgeWidth}
                                        height={badgeHeight}
                                        fill={isSelected ? ACTIVE_STROKE : "rgba(15,23,42,0.88)"}
                                        cornerRadius={2 / zoom}
                                    />
                                    <Text
                                        text={labelText}
                                        fontSize={10 / zoom}
                                        fontFamily="monospace"
                                        fill="#FFFFFF"
                                        x={4 / zoom}
                                        y={2.5 / zoom}
                                    />
                                </Group>
                            )}
                        </Group>
                    );
                }

                const g = ann.geometry;
                const points = denormalizePolygon(g, displayWidth, displayHeight);
                const isSelected = selectedId === ann.id;
                const isBelowThreshold = Boolean(
                    normalizedThreshold > 0 &&
                    ann.confidence != null &&
                    ann.source !== "manual" &&
                    ann.confidence < normalizedThreshold
                );
                const confText =
                    ann.confidence != null ? ` · ${Math.round(ann.confidence * 100)}%` : "";
                const labelText = `${ann.label || "object"}${confText}`;
                const badgeWidth = Math.max(36 / zoom, labelText.length * (6.2 / zoom) + 10 / zoom);
                const badgeHeight = 15 / zoom;
                const handleSize = 5 / zoom;

                return (
                    <Group
                        key={ann.id}
                        opacity={isBelowThreshold ? 0.3 : 1}
                        draggable={isInteractive && tool === "select" && !panMode}
                        onClick={() =>
                            readOnly ? onSelectAnnotation?.(ann.id) : selectAnnotation(ann.id)
                        }
                        onDragEnd={(evt) => {
                            const dx = evt.target.x();
                            const dy = evt.target.y();
                            evt.target.x(0);
                            evt.target.y(0);
                            updateAnnotation(ann.id, {
                                geometry: {
                                    ...g,
                                    points: translatePolygonPoints(
                                        g.points,
                                        dx / displayWidth,
                                        dy / displayHeight
                                    ),
                                },
                            });
                        }}
                    >
                        <Line
                            points={points}
                            closed
                            stroke={highlightStroke(ann)}
                            strokeWidth={2 / zoom}
                            dash={isBelowThreshold ? [4 / zoom, 3 / zoom] : undefined}
                            fill={isSelected ? "rgba(99,102,241,0.18)" : "rgba(99,102,241,0.06)"}
                        />
                        {isSelected && points.length >= 2 && (
                            <Group listening={false}>
                                {Array.from({ length: Math.floor(points.length / 2) }).map(
                                    (_, i) => (
                                        <Rect
                                            key={i}
                                            x={points[i * 2] - handleSize / 2}
                                            y={points[i * 2 + 1] - handleSize / 2}
                                            width={handleSize}
                                            height={handleSize}
                                            fill="#FFFFFF"
                                            stroke={ACTIVE_STROKE}
                                            strokeWidth={1.2 / zoom}
                                        />
                                    )
                                )}
                            </Group>
                        )}
                        {(ann.confidence != null || isSelected) && points.length >= 2 && (
                            <Group
                                x={Math.max(0, Math.min(displayWidth - badgeWidth, points[0]))}
                                y={Math.max(0, points[1] - 17 / zoom)}
                                listening={false}
                            >
                                <Rect
                                    width={badgeWidth}
                                    height={badgeHeight}
                                    fill={isSelected ? ACTIVE_STROKE : "rgba(15,23,42,0.88)"}
                                    cornerRadius={2 / zoom}
                                />
                                <Text
                                    text={labelText}
                                    fontSize={10 / zoom}
                                    fontFamily="monospace"
                                    fill="#FFFFFF"
                                    x={4 / zoom}
                                    y={2.5 / zoom}
                                />
                            </Group>
                        )}
                    </Group>
                );
            }),
        [
            annotations,
            zoom,
            selectedId,
            tool,
            displayWidth,
            displayHeight,
            readOnly,
            panMode,
            selectAnnotation,
            updateAnnotation,
            onSelectAnnotation,
            highlightStroke,
            normalizedThreshold,
        ]
    );

    return (
        <div className="relative flex h-full w-full items-center justify-center" ref={containerRef}>
            <div className="canvas-container-shadow relative overflow-hidden rounded-2xl border border-line bg-surface">
                {/* Floating zoom controls stay attached to the canvas, out of the workspace chrome. */}
                <div className="absolute bottom-3.5 right-3.5 z-10 flex items-center gap-1 rounded-full border border-line/80 bg-surface/90 p-1 shadow-md backdrop-blur-md">
                    <button
                        type="button"
                        onClick={zoomOut}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-muted/80 hover:text-ink"
                        title="Zoom out (Ctrl+-)"
                        aria-label="Zoom out"
                    >
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                            remove
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={zoomReset}
                        className="flex h-7 min-w-12 items-center justify-center rounded-full px-2 font-mono text-[10px] font-medium text-secondary transition-colors hover:bg-muted/80 hover:text-ink"
                        title="Reset zoom (Ctrl+0)"
                    >
                        {Math.round(zoom * 100)}%
                    </button>
                    <button
                        type="button"
                        onClick={zoomIn}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-muted/80 hover:text-ink"
                        title="Zoom in (Ctrl++)"
                        aria-label="Zoom in"
                    >
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                            add
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={zoomReset}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-muted/80 hover:text-ink"
                        title="Fit to image"
                        aria-label="Fit to image"
                    >
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                            fit_screen
                        </span>
                    </button>
                </div>

                <Stage
                    width={displayWidth}
                    height={displayHeight}
                    scaleX={zoom}
                    scaleY={zoom}
                    x={stagePos.x}
                    y={stagePos.y}
                    draggable={panMode && !readOnly}
                    onDragMove={(event) => {
                        const stage = event.target.getStage();
                        if (event.target === stage) {
                            setStagePos({ x: stage.x(), y: stage.y() });
                        }
                    }}
                    onDragEnd={(event) => {
                        const stage = event.target.getStage();
                        if (event.target === stage) {
                            setStagePos({ x: stage.x(), y: stage.y() });
                        }
                    }}
                    onMouseDown={onMouseDown}
                    onMouseMove={onMouseMove}
                    onMouseUp={onMouseUp}
                    onDblClick={() => finalizePolygon(draftPolygon)}
                    onWheel={onWheel}
                >
                    <Layer>
                        {image && (
                            <KonvaImage image={image} width={displayWidth} height={displayHeight} />
                        )}
                        {renderedAnnotations}
                        {draftBox && (
                            <Rect
                                x={Math.min(draftBox.x1, draftBox.x2)}
                                y={Math.min(draftBox.y1, draftBox.y2)}
                                width={Math.abs(draftBox.x2 - draftBox.x1)}
                                height={Math.abs(draftBox.y2 - draftBox.y1)}
                                stroke={DRAFT_STROKE}
                                dash={[4 / zoom, 4 / zoom]}
                                strokeWidth={2 / zoom}
                            />
                        )}
                        {draftPolygon.length > 1 && (
                            <Line
                                points={draftPolygonPoints}
                                stroke={DRAFT_STROKE}
                                strokeWidth={2 / zoom}
                            />
                        )}
                    </Layer>
                </Stage>
            </div>
            {!readOnly && tool === "polygon" && draftPolygon.length > 0 && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-primary/25 bg-surface/95 px-4 py-2 text-xs font-semibold text-primary shadow-lg shadow-primary/10 backdrop-blur-md">
                    Click to add points. Double-click or click near first point to finish polygon.
                </div>
            )}
            {!readOnly && tool === "bbox" && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-primary/25 bg-surface/95 px-4 py-2 text-xs font-semibold text-primary shadow-lg shadow-primary/10 backdrop-blur-md">
                    Drag to create a bounding box. Switch to select tool to reposition.
                </div>
            )}
        </div>
    );
}
