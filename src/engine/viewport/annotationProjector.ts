// Adapted from inkworks-skill (https://github.com/Moh4696/inkworks-skill), MIT License, Copyright (c) 2026 exploraX.
// Adapted from open-3d-skills (https://github.com/Moh4696/open-3d-skills), MIT License, Copyright (c) 2026 exploraX.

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
const COMPACT_MIN_GAP = 22;
const DEFAULT_MARGIN_X = 20;
const COMPACT_MARGIN_X = 16;
const DEFAULT_MARGIN_TOP = 64;
const COMPACT_MARGIN_TOP = 52;
const DEFAULT_MARGIN_BOTTOM = 58;
const COMPACT_MARGIN_BOTTOM = 46;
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

  const availableSpan = Math.max(0, maxY - minY);
  const safeRequestedGap = Number.isFinite(minGap) && minGap > 0 ? minGap : 0;
  const effectiveGap =
    items.length > 1
      ? Math.max(0, Math.min(safeRequestedGap, availableSpan / (items.length - 1)))
      : safeRequestedGap;

  for (const item of items) {
    item.labelY = clamp(item.anchorY, minY, maxY);
  }

  // Forward pass: enforce minimum vertical separation top-to-bottom.
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    const curr = items[i];
    if (!prev || !curr) continue;
    if (curr.labelY < prev.labelY + effectiveGap) {
      curr.labelY = prev.labelY + effectiveGap;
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
      if (curr.labelY > next.labelY - effectiveGap) {
        curr.labelY = next.labelY - effectiveGap;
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
      if (
        prev &&
        curr.labelY < prev.labelY + effectiveGap &&
        prev.labelY + effectiveGap <= maxY + 1e-6
      ) {
        curr.labelY = Math.min(maxY, prev.labelY + effectiveGap);
      }
    }
  }
}

/**
 * Pure Three.js math projection helper that maps 3D `SceneAnnotationAnchor`
 * positions into margin-pinned, de-overlapped 2D drafting-sheet callout columns.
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

  const isCompactWidth = width < 700;
  const isCompactHeight = height < 520;

  const minGap =
    options.minGap ?? (isCompactHeight ? COMPACT_MIN_GAP : DEFAULT_MIN_GAP);
  const minSafeX = Math.min(8, width * 0.25);
  const rawMarginX =
    options.marginX ?? (isCompactWidth ? COMPACT_MARGIN_X : DEFAULT_MARGIN_X);
  const marginX = Math.max(minSafeX, Math.min(rawMarginX, width * 0.25));
  const marginTop = Math.min(
    options.marginTop ??
      (isCompactHeight ? COMPACT_MARGIN_TOP : DEFAULT_MARGIN_TOP),
    height * 0.35
  );
  const marginBottom = Math.min(
    options.marginBottom ??
      (isCompactHeight ? COMPACT_MARGIN_BOTTOM : DEFAULT_MARGIN_BOTTOM),
    height * 0.35
  );
  const frustumLimit = options.frustumMarginNdc ?? DEFAULT_FRUSTUM_MARGIN_NDC;

  const midX = width * 0.5;
  // Pin labels strictly into the two outer side margins so leader lines route
  // outward from the 3D architecture without pills encroaching on the models.
  const leftLabelX = clamp(marginX, minSafeX, Math.max(minSafeX, midX - 24));
  const rightLabelX = clamp(
    width - marginX,
    Math.min(width - minSafeX, midX + 24),
    width - minSafeX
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
