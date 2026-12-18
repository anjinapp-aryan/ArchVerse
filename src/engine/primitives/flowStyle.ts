/**
 * Flow-readability visual grammar shared by conduits, packets and chevrons.
 *
 * Proportions follow the "Designed to Scale" reference (captured with REA):
 * links are an ink stroke about 1.7% of a node's width, packets are about
 * 4.5x the link width with an ink outline about 35% of their radius, and the
 * active path is drawn in ink while inactive paths are muted. ArchVerse nodes
 * are rendered further from the camera than the reference's 2D stage, so the
 * world-space sizes below are scaled up to keep the same on-screen weight.
 */

/** Drafting ink used for conduit hulls, packet outlines and chevrons. */
export const FLOW_INK = "#050912";

/**
 * Chevron fill: drafting ink, like the reference arrowheads. The wings are
 * wider than the tube so they read against both the colored core and paper.
 */
export const FLOW_CHEVRON_COLOR = "#e8f4ff";

/** Paper color used to mute idle conduit cores. */
export const FLOW_PAPER = "#0a1222";

/** How far idle conduit cores are blended toward paper (0..1). */
export const FLOW_IDLE_CORE_PAPER_BLEND = 0.22;

export const FLOW_CONDUIT = {
  /**
   * Conduit tube radius (world units). The outer ~30% of each side is drawn
   * as an ink rim by `applyInkRim`, the center keeps the semantic color.
   * The previous rail radius was 0.022, which rendered as a 1-2px hairline.
   */
  coreRadius: 0.09,
  radialSegments: 8,
  /** Chevron spacing along an active conduit (world units). */
  chevronSpacing: 0.72,
  chevronLength: 0.3,
  chevronWidth: 0.3,
  chevronThickness: 0.05,
  /** Lift chevrons so they ride on top of the hull. */
  chevronLift: 0.1,
  /** Upper bound of chevrons per conduit (keeps instance buffers small). */
  maxChevronsPerConduit: 48,
} as const;

export const FLOW_PACKET = {
  radius: 0.22,
  /** Ink outline scale relative to the packet body (inverted hull). */
  outlineScale: 1.3,
  /** Trail ghosts drawn behind each packet: offset along travel, scale, alpha. */
  trail: [
    { offset: 0.34, scale: 0.72 },
    { offset: 0.6, scale: 0.52 },
    { offset: 0.82, scale: 0.36 },
  ],
  trailOpacity: 0.42,
  haloInner: 0.27,
  haloOuter: 0.38,
  haloOpacity: 0.3,
} as const;

/** Semantic packet colors (match the viewport legend: request/response/async). */
export const FLOW_SEMANTIC_COLORS = {
  request: "#38bdf8",
  response: "#34d399",
  async: "#a78bfa",
  slow: "#fbbf24",
  error: "#ff5d6c",
} as const;

/** Chevrons drawn by the simulation overlay along active HLD hops. */
export const FLOW_ACTIVE_CHEVRONS = {
  maxInstances: 256,
  /** Scroll speed along the travel direction (world units per second). */
  scrollSpeed: 1.1,
} as const;

/**
 * Builds a flat, slightly thick chevron (">" pointing along +Z) centered at
 * the origin. Returned as raw positions/indices so callers can wrap it in a
 * tracked `BufferGeometry`.
 */
export function buildChevronShapePoints(
  length: number,
  width: number
): readonly (readonly [number, number])[] {
  const halfW = width / 2;
  const arm = length * 0.55;
  // Outline in the XZ plane (x = across, y = along travel), counter-clockwise.
  return [
    [0, length / 2],
    [halfW, -length / 2 + arm * 0.1],
    [halfW, -length / 2 - arm * 0.35],
    [0, length / 2 - arm],
    [-halfW, -length / 2 - arm * 0.35],
    [-halfW, -length / 2 + arm * 0.1],
  ];
}

/** Total length of a 3D polyline. */
export function polylineLength(
  points: readonly (readonly [number, number, number])[]
): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return total;
}

/**
 * Samples a point and unit tangent at an absolute distance along a polyline.
 * Distances are clamped to `[0, length]`.
 */
export function samplePolylineAtDistance(
  points: readonly (readonly [number, number, number])[],
  distance: number
): {
  readonly position: [number, number, number];
  readonly tangent: [number, number, number];
} {
  if (points.length === 0) {
    return { position: [0, 0, 0], tangent: [0, 0, 1] };
  }
  if (points.length === 1) {
    const p = points[0]!;
    return { position: [p[0], p[1], p[2]], tangent: [0, 0, 1] };
  }
  let remaining = Math.max(0, distance);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const segLen = Math.hypot(dx, dy, dz);
    if (segLen <= 1e-6) {
      continue;
    }
    const isLast = i === points.length - 2;
    if (remaining <= segLen || isLast) {
      const t = Math.min(1, remaining / segLen);
      return {
        position: [a[0] + dx * t, a[1] + dy * t, a[2] + dz * t],
        tangent: [dx / segLen, dy / segLen, dz / segLen],
      };
    }
    remaining -= segLen;
  }
  const last = points[points.length - 1]!;
  return { position: [last[0], last[1], last[2]], tangent: [0, 0, 1] };
}
