/**
 * Pure view-box geometry for the 2D schematic renderer. Shared by
 * `Schematic2DViewport` (SVG) and unit tests so layout quality (card overlap,
 * edges crossing cards) can be asserted without a DOM.
 */

export const SCHEMATIC_VB_W = 1000;
export const SCHEMATIC_VB_H = 600;
export const SCHEMATIC_PAD_X = 90;
export const SCHEMATIC_PAD_Y = 50;
/** Max card size; cards shrink to fit dense rows (see computeSchematicCardWidth). */
export const SCHEMATIC_CARD_W = 176;
export const SCHEMATIC_CARD_H = 88;
export const SCHEMATIC_MIN_CARD_W = 92;

export interface SchematicPoint {
  readonly x: number;
  readonly y: number;
}

export interface SchematicCardRect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Normalized [0,1] layout coordinates -> view-box pixels. */
export function schematicToViewBox(n: { x: number; y: number }): SchematicPoint {
  return {
    x: SCHEMATIC_PAD_X + n.x * (SCHEMATIC_VB_W - 2 * SCHEMATIC_PAD_X),
    y: SCHEMATIC_PAD_Y + n.y * (SCHEMATIC_VB_H - 2 * SCHEMATIC_PAD_Y),
  };
}

/**
 * Widest card that keeps horizontally-adjacent cards (overlapping vertically)
 * from colliding. Deterministic for a given node set.
 */
export function computeSchematicCardWidth(
  points: readonly SchematicPoint[]
): number {
  let minDx = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i]!;
      const b = points[j]!;
      if (Math.abs(a.y - b.y) < SCHEMATIC_CARD_H + 6) {
        minDx = Math.min(minDx, Math.abs(a.x - b.x));
      }
    }
  }
  return Math.max(
    SCHEMATIC_MIN_CARD_W,
    Math.min(SCHEMATIC_CARD_W, minDx - 12)
  );
}

/** Point where the ray from `from` (card center) toward `to` leaves the card. */
export function clipToSchematicCard(
  from: SchematicPoint,
  to: SchematicPoint,
  cardW: number
): SchematicPoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return from;
  const hw = cardW / 2 + 3;
  const hh = SCHEMATIC_CARD_H / 2 + 3;
  const t = Math.min(
    dx === 0 ? Infinity : hw / Math.abs(dx),
    dy === 0 ? Infinity : hh / Math.abs(dy)
  );
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/** Card rectangles (top-left + size, view-box px) for a set of layout nodes. */
export function computeSchematicCardRects(
  nodes: readonly { readonly id: string; readonly x: number; readonly y: number }[]
): SchematicCardRect[] {
  const centers = nodes.map(schematicToViewBox);
  const width = computeSchematicCardWidth(centers);
  return nodes.map((n, i) => ({
    id: n.id,
    x: centers[i]!.x - width / 2,
    y: centers[i]!.y - SCHEMATIC_CARD_H / 2,
    width,
    height: SCHEMATIC_CARD_H,
  }));
}

function rectsOverlap(a: SchematicCardRect, b: SchematicCardRect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** Pairs of card ids whose rectangles intersect. Empty = no overlap. */
export function findSchematicCardOverlaps(
  rects: readonly SchematicCardRect[]
): Array<readonly [string, string]> {
  const out: Array<readonly [string, string]> = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rectsOverlap(rects[i]!, rects[j]!)) {
        out.push([rects[i]!.id, rects[j]!.id]);
      }
    }
  }
  return out;
}

function segmentHitsRect(
  a: SchematicPoint,
  b: SchematicPoint,
  r: SchematicCardRect
): boolean {
  // Liang-Barsky clip of segment against the rect.
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const checks: Array<[number, number]> = [
    [-dx, a.x - r.x],
    [dx, r.x + r.width - a.x],
    [-dy, a.y - r.y],
    [dy, r.y + r.height - a.y],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return t0 < t1;
}

/**
 * Edges whose straight line passes through a card other than their own
 * endpoints. Returns `[edgeId, cardId]` pairs; empty = clean routing.
 */
export function findSchematicEdgeCardCrossings(
  nodes: readonly { readonly id: string; readonly x: number; readonly y: number }[],
  edges: readonly {
    readonly id: string;
    readonly sourceId: string;
    readonly targetId: string;
  }[]
): Array<readonly [string, string]> {
  const rects = computeSchematicCardRects(nodes);
  const centers = new Map(
    nodes.map((n) => [n.id, schematicToViewBox(n)] as const)
  );
  const out: Array<readonly [string, string]> = [];
  for (const e of edges) {
    const a = centers.get(e.sourceId);
    const b = centers.get(e.targetId);
    if (!a || !b) continue;
    for (const r of rects) {
      if (r.id === e.sourceId || r.id === e.targetId) continue;
      if (segmentHitsRect(a, b, r)) out.push([e.id, r.id]);
    }
  }
  return out;
}
