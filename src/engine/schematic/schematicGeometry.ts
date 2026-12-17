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

/* ------------------------------------------------------------------------ *
 * Responsive presentation helpers (Phase 11.4). Pure functions only: the
 * renderer measures its container and asks these helpers for a layout in
 * CSS-pixel space (1 view-box unit = 1 rendered px), so text sizes are real
 * pixel sizes and never shrink below the legibility floor via view-box scaling.
 * ------------------------------------------------------------------------ */

/** Type floor for any text rendered in the schematic (CSS px). */
export const SCHEMATIC_MIN_FONT_PX = 11;
/** Containers narrower than this (CSS px) always use the compact layout. */
export const SCHEMATIC_COMPACT_MAX_WIDTH = 520;
/** Regular layouts whose cards would be narrower than this fall back to compact. */
export const SCHEMATIC_REGULAR_MIN_CARD_W = 88;
/** Touch target floors (CSS px). WCAG 2.5.8 minimum / mobile primary target. */
export const SCHEMATIC_MIN_HIT_PX = 24;
export const SCHEMATIC_MOBILE_HIT_PX = 36;
/** Upper bound for the drawing height so a dense layout cannot grow unbounded. */
export const SCHEMATIC_MAX_HEIGHT_PX = 1400;
/** Average glyph advance of the mono label font, relative to font size. */
export const SCHEMATIC_MONO_ADVANCE = 0.6;

export type SchematicLayoutMode = "regular" | "compact";

export interface SchematicPxNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface SchematicPxLayout {
  readonly mode: SchematicLayoutMode;
  /** Drawing size in CSS px; equals the view-box size (no scaling). */
  readonly width: number;
  readonly height: number;
  readonly cardW: number;
  readonly cardH: number;
  readonly centers: ReadonlyMap<string, SchematicPoint>;
}

interface ModeMetrics {
  readonly cardH: number;
  readonly maxCardW: number;
  readonly minCardW: number;
  readonly padX: number;
  readonly padY: number;
  /** Extra vertical clearance between stacked cards (room for arrows). */
  readonly gapY: number;
}

const METRICS: Record<SchematicLayoutMode, ModeMetrics> = {
  regular: { cardH: 96, maxCardW: 176, minCardW: 88, padX: 64, padY: 56, gapY: 28 },
  compact: { cardH: 64, maxCardW: 96, minCardW: 56, padX: 34, padY: 44, gapY: 34 },
};

/**
 * Regular-mode card heights, tallest first. When the container is too short
 * for the tallest card the layout steps down (fewer badge lines) so every
 * node stays fully visible while text stays >= 11px.
 */
export const SCHEMATIC_REGULAR_CARD_TIERS: readonly number[] = [96, 84, 72, 60];

/** First badge baseline and line pitch inside a regular card (px). */
const BADGE_FIRST_Y = 60;
const BADGE_PITCH = 14;

/** Badge lines that fit inside a regular card of the given height. */
export function schematicBadgeCapacity(cardH: number): number {
  return Math.max(0, Math.floor((cardH - 5 - BADGE_FIRST_Y) / BADGE_PITCH) + 1);
}

function regularMetrics(cardH: number): ModeMetrics {
  const base = METRICS.regular;
  return {
    ...base,
    cardH,
    padY: Math.ceil(cardH / 2) + (cardH >= 72 ? 8 : 5),
    gapY: cardH >= 84 ? 28 : cardH >= 72 ? 20 : 12,
  };
}

export function schematicCardHeight(mode: SchematicLayoutMode): number {
  return METRICS[mode].cardH;
}

/** Effective rendered font size for a design size at a given render scale. */
export function schematicEffectiveFontPx(designPx: number, renderScale: number): number {
  return designPx * renderScale;
}

/**
 * Font size to put in a view-box so the rendered size never drops below
 * `minPx`, whatever the view-box -> CSS scale is. At scale 1 (our px-space
 * layouts) this is simply max(designPx, minPx).
 */
export function schematicFontSize(
  designPx: number,
  renderScale = 1,
  minPx = SCHEMATIC_MIN_FONT_PX
): number {
  const scale = renderScale > 0 ? renderScale : 1;
  return Math.max(designPx, minPx / scale);
}

/** Compact mode is chosen purely from the measured container width (and card fit). */
export function isCompactSchematicWidth(containerWidth: number): boolean {
  return containerWidth > 0 && containerWidth < SCHEMATIC_COMPACT_MAX_WIDTH;
}

/** Hit-area padding (each side) so a card of `size` reaches `minHit` px. */
export function schematicHitPadding(size: number, minHit: number, base = 4): number {
  return Math.max(base, Math.ceil((minHit - size) / 2));
}

/** Max characters of the mono label font that fit in `widthPx` at `fontPx`. */
export function schematicMaxChars(widthPx: number, fontPx: number): number {
  return Math.max(1, Math.floor(widthPx / (fontPx * SCHEMATIC_MONO_ADVANCE)));
}

/**
 * Largest font (from `maxPx` down to the 11px floor) at which the longest
 * word of `label` fits on one line of `widthPx`. Keeps words whole instead of
 * splitting them mid-word; falls back to the floor.
 */
export function schematicLabelFontPx(
  label: string,
  widthPx: number,
  maxPx: number
): number {
  const longest = label
    .trim()
    .split(/\s+/)
    .reduce((n, w) => Math.max(n, w.length), 0);
  for (let f = Math.floor(maxPx); f > SCHEMATIC_MIN_FONT_PX; f--) {
    if (longest <= schematicMaxChars(widthPx, f)) return f;
  }
  return SCHEMATIC_MIN_FONT_PX;
}

/**
 * Wrap a label into at most `maxLines` lines of `maxChars`, breaking on spaces
 * and hyphens; the last line is ellipsised if text remains. Pure + total.
 */
export function wrapSchematicLabel(
  label: string,
  maxChars: number,
  maxLines: number
): string[] {
  const limit = Math.max(1, Math.floor(maxChars));
  const lines = Math.max(1, Math.floor(maxLines));
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const out: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }
    if (current) {
      out.push(current);
      current = "";
    }
    // Words longer than a full line are truncated with an ellipsis rather than
    // split mid-word ("Browse / r" reads worse than "Brows…").
    if (word.length > limit) {
      out.push(limit > 1 ? `${word.slice(0, limit - 1)}\u2026` : "\u2026");
      current = "";
    } else {
      current = word;
    }
  }
  if (current) out.push(current);
  if (out.length <= lines) return out;
  // Overflow: keep whole lines, ellipsise the last kept line (never mid-word
  // splitting just to fit more text).
  const kept = out.slice(0, lines);
  const last = kept[lines - 1]!;
  kept[lines - 1] =
    last.length < limit ? `${last}\u2026` : `${last.slice(0, limit - 1)}\u2026`;
  return kept;
}

function pxPoints(
  nodes: readonly SchematicPxNode[],
  width: number,
  height: number,
  m: ModeMetrics,
  transpose: boolean
): Map<string, SchematicPoint> {
  const spanW = Math.max(1, width - 2 * m.padX);
  const spanH = Math.max(1, height - 2 * m.padY);
  const out = new Map<string, SchematicPoint>();
  for (const n of nodes) {
    const u = transpose ? n.y : n.x;
    const v = transpose ? n.x : n.y;
    out.set(n.id, { x: m.padX + u * spanW, y: m.padY + v * spanH });
  }
  return out;
}

function cardWidthFor(points: readonly SchematicPoint[], m: ModeMetrics): number {
  let minDx = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i]!;
      const b = points[j]!;
      if (Math.abs(a.y - b.y) < m.cardH + 6) {
        minDx = Math.min(minDx, Math.abs(a.x - b.x));
      }
    }
  }
  return Math.max(m.minCardW, Math.min(m.maxCardW, minDx - 10));
}

/** Smallest drawing height keeping same-column cards (+ arrow gap) apart. */
function requiredHeight(
  nodes: readonly SchematicPxNode[],
  m: ModeMetrics,
  transpose: boolean
): number {
  let minGap = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const du = Math.abs((transpose ? a.y : a.x) - (transpose ? b.y : b.x));
      const dv = Math.abs((transpose ? a.x : a.y) - (transpose ? b.x : b.y));
      if (du < 0.05 && dv > 0) minGap = Math.min(minGap, dv);
    }
  }
  if (!Number.isFinite(minGap)) return 2 * m.padY + m.cardH;
  return Math.ceil(2 * m.padY + (m.cardH + m.gapY) / minGap);
}

function layoutFor(
  nodes: readonly SchematicPxNode[],
  width: number,
  height: number,
  mode: SchematicLayoutMode,
  m: ModeMetrics = METRICS[mode]
): SchematicPxLayout {
  const transpose = mode === "compact";
  const h = Math.min(
    SCHEMATIC_MAX_HEIGHT_PX,
    Math.max(Math.round(height), requiredHeight(nodes, m, transpose))
  );
  // Side padding grows until half a card (+ margin) fits inside the width.
  let metrics = m;
  let centers = pxPoints(nodes, width, h, metrics, transpose);
  let cardW = cardWidthFor([...centers.values()], metrics);
  for (let i = 0; i < 6; i++) {
    const need = Math.ceil(cardW / 2 + 6);
    if (need <= metrics.padX) break;
    metrics = { ...metrics, padX: need };
    centers = pxPoints(nodes, width, h, metrics, transpose);
    cardW = cardWidthFor([...centers.values()], metrics);
  }
  cardW = Math.min(cardW, 2 * (metrics.padX - 6));
  return { mode, width, height: h, cardW, cardH: m.cardH, centers };
}

/**
 * Fit the normalized 0..1 layout into `width` x `height` CSS px. Regular mode
 * keeps the authored orientation; compact mode transposes it (columns become
 * rows) so a left-to-right flow reads top-to-bottom on a phone, with smaller
 * cards and a taller drawing instead of horizontal scrolling. The returned
 * height may exceed `height` (the host then scrolls vertically).
 */
export function computeSchematicPxLayout(
  nodes: readonly SchematicPxNode[],
  containerWidth: number,
  containerHeight: number
): SchematicPxLayout {
  const width = Math.max(240, Math.floor(containerWidth));
  if (isCompactSchematicWidth(width)) {
    return layoutFor(nodes, width, containerHeight, "compact");
  }
  if (containerHeight <= 0) {
    // Intrinsic height (host does not bound us): tallest cards, 5:3 aspect or
    // whatever the densest column needs.
    const tall = layoutFor(
      nodes,
      width,
      Math.round(width * 0.6),
      "regular",
      regularMetrics(SCHEMATIC_REGULAR_CARD_TIERS[0]!)
    );
    if (tall.cardW >= SCHEMATIC_REGULAR_MIN_CARD_W) return tall;
    return layoutFor(nodes, width, 0, "compact");
  }
  // Regular: pick the tallest card tier whose required height fits the
  // container (fit-to-box). If none fits, use the smallest tier and let the
  // host scroll vertically.
  let last: SchematicPxLayout | null = null;
  for (const cardH of SCHEMATIC_REGULAR_CARD_TIERS) {
    const m = regularMetrics(cardH);
    const fits = requiredHeight(nodes, m, false) <= Math.floor(containerHeight);
    const l = layoutFor(nodes, width, containerHeight, "regular", m);
    last = l;
    if (fits) {
      if (l.cardW < SCHEMATIC_REGULAR_MIN_CARD_W) break;
      return l;
    }
  }
  if (last && last.cardW >= SCHEMATIC_REGULAR_MIN_CARD_W) return last;
  return layoutFor(nodes, width, containerHeight, "compact");
}

/** Point where the ray from `from` (card centre) toward `to` leaves a w x h card. */
export function clipToSchematicCardRect(
  from: SchematicPoint,
  to: SchematicPoint,
  cardW: number,
  cardH: number,
  margin = 3
): SchematicPoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return from;
  const hw = cardW / 2 + margin;
  const hh = cardH / 2 + margin;
  const t = Math.min(
    dx === 0 ? Infinity : hw / Math.abs(dx),
    dy === 0 ? Infinity : hh / Math.abs(dy)
  );
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/** Axis-aligned overlap check for px-layout cards (for tests and diagnostics). */
export function findPxLayoutOverlaps(
  layout: SchematicPxLayout
): Array<readonly [string, string]> {
  const ids = [...layout.centers.keys()];
  const out: Array<readonly [string, string]> = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = layout.centers.get(ids[i]!)!;
      const b = layout.centers.get(ids[j]!)!;
      if (
        Math.abs(a.x - b.x) < layout.cardW &&
        Math.abs(a.y - b.y) < layout.cardH
      ) {
        out.push([ids[i]!, ids[j]!]);
      }
    }
  }
  return out;
}
