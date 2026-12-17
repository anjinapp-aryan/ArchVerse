import * as THREE from "three";
import type {
  ProjectedAnnotation,
  SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";

/**
 * On-node pill badge layout: projects each annotation anchor to screen space,
 * places a compact pill just above the node, and nudges overlapping pills
 * apart in 2D. Pure math (no DOM) so it runs in Node/Vitest and adds zero
 * WebGL draw calls — the pills are rendered by the HTML overlay.
 */

export interface NodeBadgeLayoutOptions {
  /** Approximate glyph advance for the badge font, in CSS px. */
  readonly charWidth?: number;
  /** Horizontal chrome around the text (padding + role dot + gaps). */
  readonly horizontalChrome?: number;
  readonly badgeHeight?: number;
  /** Vertical gap between the anchor point and the badge's bottom edge. */
  readonly anchorGap?: number;
  /** Minimum clearance kept between neighbouring badges. */
  readonly padding?: number;
  readonly marginX?: number;
  readonly marginTop?: number;
  readonly marginBottom?: number;
  readonly maxIterations?: number;
  /** Annotation ids currently on the active request path. */
  readonly activeIds?: ReadonlySet<string>;
  /**
   * Screen rectangles (CSS px, top-left origin) badges must stay out of,
   * e.g. the live metrics strip. A badge that lands in one is pushed below it.
   */
  readonly reservedRects?: readonly BadgeReservedRect[];
}

export interface BadgeReservedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Footprint of the live canvas metrics strip (top-left DOM overlay). Shared by
 * the overlay component and the badge layout so pills never collide with it.
 */
export const CANVAS_METRICS_STRIP = {
  /** The strip is shown only on canvases at least this wide (CSS px). */
  minCanvasWidth: 640,
  /** Reserved area measured from the canvas's top-left corner. */
  reserve: { x: 0, y: 0, width: 452, height: 112 },
} as const;

/**
 * Distance from the strip's top edge to the bottom of its reserved footprint
 * (tile height plus clearance). The default reserve (112) assumes the strip's
 * default lg top of 58px.
 */
export const CANVAS_METRICS_STRIP_FOOTPRINT_HEIGHT = 54;

/**
 * Reserved rect for a strip whose top edge sits at `stripTopPx` (measured below
 * a possibly wrapped toolbar). `null`/invalid keeps the static default reserve.
 * Never shrinks below the default so the baseline layout is unchanged.
 */
export function resolveMetricsStripReserve(
  stripTopPx: number | null | undefined
): BadgeReservedRect {
  const base = CANVAS_METRICS_STRIP.reserve;
  if (
    stripTopPx === null ||
    stripTopPx === undefined ||
    !Number.isFinite(stripTopPx) ||
    stripTopPx < 0
  ) {
    return base;
  }
  return {
    ...base,
    height: Math.max(
      base.height,
      Math.ceil(stripTopPx) + CANVAS_METRICS_STRIP_FOOTPRINT_HEIGHT
    ),
  };
}

// Measured strip top, pushed imperatively by the viewport host (a DOM
// measurement, not store state) and read by the badge layout each frame.
let measuredStripTopPx: number | null = null;

/** Sets (or clears with `null`) the measured top edge of the metrics strip. */
export function setMeasuredMetricsStripTop(topPx: number | null): void {
  measuredStripTopPx =
    topPx !== null && Number.isFinite(topPx) && topPx >= 0 ? topPx : null;
}

export function getMeasuredMetricsStripTop(): number | null {
  return measuredStripTopPx;
}

/** Reserved rects for a canvas of the given width (empty when the strip is hidden). */
export function canvasMetricsReservedRects(
  canvasWidth: number,
  stripTopPx: number | null | undefined = measuredStripTopPx
): readonly BadgeReservedRect[] {
  return canvasWidth >= CANVAS_METRICS_STRIP.minCanvasWidth
    ? [resolveMetricsStripReserve(stripTopPx)]
    : [];
}

export const BADGE_DEFAULTS = {
  charWidth: 6.9,
  horizontalChrome: 30,
  badgeHeight: 24,
  anchorGap: 12,
  padding: 6,
  marginX: 28,
  marginTop: 64,
  marginBottom: 54,
  maxIterations: 60,
} as const;

interface WorkingBadge {
  readonly index: number;
  readonly anchor: SceneAnnotationAnchor;
  readonly text: string;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly width: number;
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  if (min > max) return (min + max) / 2;
  return Math.min(Math.max(value, min), max);
}

export function estimateBadgeWidth(
  text: string,
  charWidth: number = BADGE_DEFAULTS.charWidth,
  horizontalChrome: number = BADGE_DEFAULTS.horizontalChrome
): number {
  return Math.round(text.length * charWidth + horizontalChrome);
}

export function layoutNodeBadges(
  anchors: readonly SceneAnnotationAnchor[],
  camera: THREE.Camera,
  width: number,
  height: number,
  options: NodeBadgeLayoutOptions = {}
): ProjectedAnnotation[] {
  if (
    anchors.length === 0 ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return [];
  }

  const charWidth = options.charWidth ?? BADGE_DEFAULTS.charWidth;
  const chrome = options.horizontalChrome ?? BADGE_DEFAULTS.horizontalChrome;
  const badgeHeight = options.badgeHeight ?? BADGE_DEFAULTS.badgeHeight;
  const anchorGap = options.anchorGap ?? BADGE_DEFAULTS.anchorGap;
  const padding = options.padding ?? BADGE_DEFAULTS.padding;
  const marginX = Math.min(options.marginX ?? BADGE_DEFAULTS.marginX, width * 0.2);
  const marginTop = Math.min(
    options.marginTop ?? BADGE_DEFAULTS.marginTop,
    height * 0.3
  );
  const marginBottom = Math.min(
    options.marginBottom ?? BADGE_DEFAULTS.marginBottom,
    height * 0.3
  );
  const maxIterations = options.maxIterations ?? BADGE_DEFAULTS.maxIterations;
  const halfH = badgeHeight / 2;

  if (typeof camera.updateMatrixWorld === "function") {
    camera.updateMatrixWorld();
  }

  const badges: WorkingBadge[] = [];
  const projected = new THREE.Vector3();
  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    if (!anchor) continue;
    projected
      .set(anchor.worldPosition[0], anchor.worldPosition[1], anchor.worldPosition[2])
      .project(camera);
    if (
      !Number.isFinite(projected.x) ||
      !Number.isFinite(projected.y) ||
      projected.z >= 1 ||
      projected.z < -1 ||
      Math.abs(projected.x) > 1.05 ||
      Math.abs(projected.y) > 1.05
    ) {
      continue;
    }
    const anchorX = (projected.x * 0.5 + 0.5) * width;
    const anchorY = (-projected.y * 0.5 + 0.5) * height;
    const text = anchor.shortLabel ?? anchor.label;
    const badgeWidth = estimateBadgeWidth(text, charWidth, chrome);
    badges.push({
      index: i,
      anchor,
      text,
      anchorX,
      anchorY,
      width: badgeWidth,
      x: anchorX,
      y: anchorY - anchorGap - halfH,
    });
  }

  const reservedRects = options.reservedRects ?? [];
  const clampBadge = (badge: WorkingBadge): void => {
    const halfW = badge.width / 2;
    badge.x = clamp(badge.x, marginX + halfW, width - marginX - halfW);
    badge.y = clamp(badge.y, marginTop + halfH, height - marginBottom - halfH);
    for (const rect of reservedRects) {
      const intersects =
        badge.x + halfW > rect.x &&
        badge.x - halfW < rect.x + rect.width &&
        badge.y + halfH > rect.y &&
        badge.y - halfH < rect.y + rect.height;
      if (intersects) {
        badge.y = clamp(
          rect.y + rect.height + padding + halfH,
          marginTop + halfH,
          height - marginBottom - halfH
        );
      }
    }
  };
  badges.forEach(clampBadge);

  // Deterministic order: stable across frames for the same camera.
  const ordered = [...badges].sort(
    (a, b) => a.anchor.number - b.anchor.number || a.index - b.index
  );

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let moved = false;
    for (let i = 0; i < ordered.length; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        const a = ordered[i]!;
        const b = ordered[j]!;
        const overlapX = (a.width + b.width) / 2 + padding - Math.abs(a.x - b.x);
        const overlapY = badgeHeight + padding - Math.abs(a.y - b.y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;
        // Resolve along the cheaper axis; vertical is preferred (pills are
        // wide and short) unless the horizontal fix is much smaller.
        if (overlapY <= overlapX * 1.6) {
          const dir = a.y < b.y || (a.y === b.y && a.anchorY <= b.anchorY) ? -1 : 1;
          a.y += (dir * overlapY) / 2;
          b.y -= (dir * overlapY) / 2;
        } else {
          const dir = a.x < b.x || (a.x === b.x && a.anchorX <= b.anchorX) ? -1 : 1;
          a.x += (dir * overlapX) / 2;
          b.x -= (dir * overlapX) / 2;
        }
        clampBadge(a);
        clampBadge(b);
      }
    }
    if (!moved) break;
  }

  const midX = width / 2;
  const activeIds = options.activeIds;
  return badges
    .sort((a, b) => a.index - b.index)
    .map((badge) => ({
      id: badge.anchor.id,
      number: badge.anchor.number,
      label: badge.anchor.label,
      ...(badge.anchor.category !== undefined
        ? { category: badge.anchor.category }
        : {}),
      ...(badge.anchor.accentColor !== undefined
        ? { accentColor: badge.anchor.accentColor }
        : {}),
      anchorX: badge.anchorX,
      anchorY: badge.anchorY,
      labelX: badge.x,
      labelY: badge.y,
      side: badge.x < midX ? ("left" as const) : ("right" as const),
      visible: true,
      badgeLabel: badge.text,
      badgeWidth: badge.width,
      active: activeIds?.has(badge.anchor.id) ?? false,
    }));
}

/** Returns true when two laid-out badges overlap (used by tests/QA). */
export function badgesOverlap(
  a: ProjectedAnnotation,
  b: ProjectedAnnotation,
  badgeHeight: number = BADGE_DEFAULTS.badgeHeight
): boolean {
  const aw = a.badgeWidth ?? 0;
  const bw = b.badgeWidth ?? 0;
  return (
    Math.abs(a.labelX - b.labelX) < (aw + bw) / 2 - 0.5 &&
    Math.abs(a.labelY - b.labelY) < badgeHeight - 0.5
  );
}

export type BadgeRole =
  | "edge"
  | "traffic"
  | "compute"
  | "cache"
  | "storage"
  | "messaging"
  | "other";

/** Role colours for the badge dot (never the error red). */
export const BADGE_ROLE_COLORS: Readonly<Record<BadgeRole, string>> = {
  edge: "#2563eb",
  traffic: "#0891b2",
  compute: "#4f46e5",
  cache: "#d97706",
  storage: "#059669",
  messaging: "#7c3aed",
  other: "#4a5263",
};

const ROLE_KEYWORDS: ReadonlyArray<readonly [BadgeRole, readonly string[]]> = [
  ["cache", ["cache"]],
  [
    "messaging",
    ["messag", "queue", "async", "broker", "publish", "event", "worker", "stream"],
  ],
  [
    "storage",
    ["storage", "database", "db", "replica", "repository", "persist", "shard", "store", "mapper"],
  ],
  [
    "traffic",
    ["traffic", "balanc", "router", "routing", "limiter", "breaker", "pool", "validat", "strategy"],
  ],
  [
    "edge",
    ["entry", "edge", "ingress", "client", "dns", "cdn", "gateway", "listener", "controller", "parser", "auth"],
  ],
  ["compute", ["compute", "service", "domain", "app", "logic", "handler", "rack", "exception"]],
];

/** Maps a free-form annotation category / label to a badge role. */
export function resolveBadgeRole(category?: string, label?: string): BadgeRole {
  const haystacks = [category, label]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLowerCase());
  for (const text of haystacks) {
    for (const [role, keywords] of ROLE_KEYWORDS) {
      if (keywords.some((keyword) => text.includes(keyword))) {
        return role;
      }
    }
  }
  return "other";
}
