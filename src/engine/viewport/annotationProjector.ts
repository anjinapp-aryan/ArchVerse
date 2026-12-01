import * as THREE from "three";
import type {
  ProjectedAnnotation,
  SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";

export interface AnnotationProjectionOptions {
  readonly minGap?: number;
  readonly marginX?: number;
  readonly marginTop?: number;
  readonly marginBottom?: number;
  readonly frustumMarginNdc?: number;
}

const DEFAULT_MIN_GAP = 28;
const DEFAULT_MARGIN_X = 28;
const DEFAULT_MARGIN_TOP = 56;
const DEFAULT_MARGIN_BOTTOM = 56;
const DEFAULT_FRUSTUM_MARGIN_NDC = 1.25;

interface WorkingProjection {
  readonly index: number;
  readonly anchor: SceneAnnotationAnchor;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly side: "left" | "right";
  labelX: number;
  labelY: number;
}

function clamp(value: number, min: number, max: number): number {
  if (min > max) {
    return (min + max) * 0.5;
  }
  return Math.min(Math.max(value, min), max);
}

function resolveVerticalColumn(
  items: WorkingProjection[],
  minY: number,
  maxY: number,
  minGap: number
): void {
  if (items.length === 0) {
    return;
  }

  items.sort((a, b) => {
    if (a.anchorY !== b.anchorY) {
      return a.anchorY - b.anchorY;
    }
    return a.anchor.number - b.anchor.number;
  });

  for (const item of items) {
    item.labelY = clamp(item.anchorY, minY, maxY);
  }

  // Forward pass: enforce minimum vertical separation top-to-bottom.
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    const curr = items[i];
    if (!prev || !curr) continue;
    if (curr.labelY < prev.labelY + minGap) {
      curr.labelY = prev.labelY + minGap;
    }
  }

  // Backward pass: pull items back inside bottom sheet margin if pushed past maxY.
  const last = items[items.length - 1];
  if (last && last.labelY > maxY) {
    last.labelY = maxY;
    for (let i = items.length - 2; i >= 0; i--) {
      const next = items[i + 1];
      const curr = items[i];
      if (!next || !curr) continue;
      if (curr.labelY > next.labelY - minGap) {
        curr.labelY = next.labelY - minGap;
      }
    }
  }

  // Final safety clamp within sheet bounds.
  for (let i = 0; i < items.length; i++) {
    const curr = items[i];
    if (!curr) continue;
    curr.labelY = clamp(curr.labelY, minY, maxY);
    if (i > 0) {
      const prev = items[i - 1];
      if (prev && curr.labelY < prev.labelY + minGap && prev.labelY + minGap <= maxY) {
        curr.labelY = prev.labelY + minGap;
      }
    }
  }
}

/**
 * Pure Three.js math projection helper that maps 3D `SceneAnnotationAnchor`
 * positions into de-overlapped 2D drafting-sheet callout coordinates.
 *
 * Intentionally free of DOM APIs so it can run directly in Node/Vitest.
 */
export function projectAnnotations(
  anchors: readonly SceneAnnotationAnchor[],
  camera: THREE.Camera,
  width: number,
  height: number,
  options: AnnotationProjectionOptions = {}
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

  if (typeof camera.updateMatrixWorld === "function") {
    camera.updateMatrixWorld();
  }

  const minGap = options.minGap ?? DEFAULT_MIN_GAP;
  const marginX = Math.min(options.marginX ?? DEFAULT_MARGIN_X, width * 0.25);
  const marginTop = Math.min(
    options.marginTop ?? DEFAULT_MARGIN_TOP,
    height * 0.35
  );
  const marginBottom = Math.min(
    options.marginBottom ?? DEFAULT_MARGIN_BOTTOM,
    height * 0.35
  );
  const frustumLimit = options.frustumMarginNdc ?? DEFAULT_FRUSTUM_MARGIN_NDC;

  const midX = width * 0.5;
  const leftLabelX = clamp(Math.max(marginX, width * 0.08), marginX, midX - 24);
  const rightLabelX = clamp(
    Math.min(width - marginX, width * 0.92),
    midX + 24,
    width - marginX
  );

  const minY = marginTop;
  const maxY = Math.max(minY, height - marginBottom);

  const leftColumn: WorkingProjection[] = [];
  const rightColumn: WorkingProjection[] = [];
  const projected = new THREE.Vector3();

  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    if (!anchor) continue;

    projected.set(
      anchor.worldPosition[0],
      anchor.worldPosition[1],
      anchor.worldPosition[2]
    );
    projected.project(camera);

    if (
      !Number.isFinite(projected.x) ||
      !Number.isFinite(projected.y) ||
      !Number.isFinite(projected.z)
    ) {
      continue;
    }

    // Skip anchors behind the camera / beyond far plane or outside frustum margin.
    if (
      projected.z >= 1 ||
      projected.z < -1 ||
      Math.abs(projected.x) > frustumLimit ||
      Math.abs(projected.y) > frustumLimit
    ) {
      continue;
    }

    const anchorX = clamp((projected.x * 0.5 + 0.5) * width, 0, width);
    const anchorY = clamp((-projected.y * 0.5 + 0.5) * height, 0, height);
    const side: "left" | "right" = anchorX < midX ? "left" : "right";

    const item: WorkingProjection = {
      index: i,
      anchor,
      anchorX,
      anchorY,
      side,
      labelX: side === "left" ? leftLabelX : rightLabelX,
      labelY: clamp(anchorY, minY, maxY),
    };

    if (side === "left") {
      leftColumn.push(item);
    } else {
      rightColumn.push(item);
    }
  }

  resolveVerticalColumn(leftColumn, minY, maxY, minGap);
  resolveVerticalColumn(rightColumn, minY, maxY, minGap);

  const combined = [...leftColumn, ...rightColumn].sort(
    (a, b) => a.index - b.index
  );

  return combined.map((item) => ({
    id: item.anchor.id,
    number: item.anchor.number,
    label: item.anchor.label,
    category: item.anchor.category,
    anchorX: item.anchorX,
    anchorY: item.anchorY,
    labelX: item.labelX,
    labelY: item.labelY,
    side: item.side,
    visible: true,
  }));
}
