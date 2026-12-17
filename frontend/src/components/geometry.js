export function normalizePoint(x, y, width, height) {
    return {
        x: Math.max(0, Math.min(1, x / width)),
        y: Math.max(0, Math.min(1, y / height)),
    };
}

export function denormalizeBBox(geometry, width, height) {
    return {
        x: geometry.x * width,
        y: geometry.y * height,
        w: geometry.w * width,
        h: geometry.h * height,
    };
}

export function denormalizePolygon(geometry, width, height) {
    return geometry.points.flatMap((p) => [p.x * width, p.y * height]);
}

/**
 * PQ-31: Clamps one shared translation delta across all polygon vertices so
 * relative geometry and pairwise vertex distances remain preserved at canvas boundaries.
 */
export function translatePolygonPoints(points, deltaNormX, deltaNormY) {
    if (!points || points.length === 0) return [];

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
    }

    const polyW = maxX - minX;
    const polyH = maxY - minY;

    let clampedDx = deltaNormX;
    let clampedDy = deltaNormY;

    if (polyW <= 1) {
        clampedDx = Math.max(-minX, Math.min(1 - maxX, deltaNormX));
    } else {
        if (minX + deltaNormX > 0) clampedDx = -minX;
        else if (maxX + deltaNormX < 1) clampedDx = 1 - maxX;
    }

    if (polyH <= 1) {
        clampedDy = Math.max(-minY, Math.min(1 - maxY, deltaNormY));
    } else {
        if (minY + deltaNormY > 0) clampedDy = -minY;
        else if (maxY + deltaNormY < 1) clampedDy = 1 - maxY;
    }

    return points.map((p) => ({
        x: p.x + clampedDx,
        y: p.y + clampedDy,
    }));
}
