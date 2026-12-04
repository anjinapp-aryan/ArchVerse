import * as THREE from "three";
import type { CameraPresetMap, CameraVantage } from "@/engine/core/engineTypes";
import type { LLDBlueprint } from "@/engine/lld/lldTypes";

const DEFAULT_COMPONENT_DIMENSIONS = {
  width: 1.8,
  height: 1.2,
  depth: 1.8,
} as const;

interface BlueprintBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly maxHeight: number;
  readonly centerX: number;
  readonly centerZ: number;
  readonly spanX: number;
  readonly spanZ: number;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function computeBlueprintBounds(blueprint: LLDBlueprint): BlueprintBounds {
  if (blueprint.internalComponents.length === 0) {
    return {
      minX: -1,
      maxX: 1,
      minZ: -1,
      maxZ: 1,
      maxHeight: DEFAULT_COMPONENT_DIMENSIONS.height,
      centerX: 0,
      centerZ: 0,
      spanX: 2,
      spanZ: 2,
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let maxHeight = 0;

  for (const component of blueprint.internalComponents) {
    const width = component.dimensions?.width ?? DEFAULT_COMPONENT_DIMENSIONS.width;
    const height = component.dimensions?.height ?? DEFAULT_COMPONENT_DIMENSIONS.height;
    const depth = component.dimensions?.depth ?? DEFAULT_COMPONENT_DIMENSIONS.depth;
    const [x, , z] = component.position;

    minX = Math.min(minX, x - width / 2);
    maxX = Math.max(maxX, x + width / 2);
    minZ = Math.min(minZ, z - depth / 2);
    maxZ = Math.max(maxZ, z + depth / 2);
    maxHeight = Math.max(maxHeight, height);
  }

  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    maxHeight,
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    spanX,
    spanZ,
  };
}

const LLD_FOV = 44;
const LLD_FRAME_MARGIN = 1.2;
const LLD_SHEET_FLOOR_RATIO = 0.3;
/** Fraction of the viewport (wider axis) the component cluster should span. */
export const LLD_TARGET_FILL = 0.7;
/** Farthest NDC extent allowed for any cluster corner (keeps a 10% margin). */
const LLD_MAX_EDGE = 0.9;
/** Reference desktop drafting-canvas aspect ratio (1160 x 628 viewport). */
const LLD_REFERENCE_ASPECT = 1160 / 628;
/** Isometric elevation: camera height relative to its horizontal offset. */
const ISO_HEIGHT_RATIO = 0.9;
const MIN_ISO_DISTANCE = 4;

function isometricPosition(
  bounds: BlueprintBounds,
  isoDistance: number
): readonly [number, number, number] {
  return [
    bounds.centerX + isoDistance,
    isoDistance * ISO_HEIGHT_RATIO,
    bounds.centerZ + isoDistance,
  ];
}

/**
 * Projects the blueprint's component box through an isometric camera and
 * returns the fraction of the viewport spanned on its tightest axis
 * (1 = edge to edge). Pure math, no renderer.
 */
function measureFill(
  bounds: BlueprintBounds,
  target: readonly [number, number, number],
  isoDistance: number
): number {
  const camera = new THREE.PerspectiveCamera(LLD_FOV, LLD_REFERENCE_ASPECT, 0.1, 1000);
  camera.position.set(...isometricPosition(bounds, isoDistance));
  camera.lookAt(target[0], target[1], target[2]);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  const corner = new THREE.Vector3();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const x of [bounds.minX, bounds.maxX]) {
    for (const z of [bounds.minZ, bounds.maxZ]) {
      for (const y of [0, bounds.maxHeight]) {
        corner.set(x, y, z).project(camera);
        minX = Math.min(minX, corner.x);
        maxX = Math.max(maxX, corner.x);
        minY = Math.min(minY, corner.y);
        maxY = Math.max(maxY, corner.y);
      }
    }
  }
  // Ratio > 1 means "move further out": the cluster span exceeds the target
  // fill, or an off-center edge comes closer than the safe margin to the
  // viewport border (callout leader lines need that margin).
  const spanFill = Math.max(maxX - minX, maxY - minY) / 2;
  const edge = Math.max(
    Math.abs(minX),
    Math.abs(maxX),
    Math.abs(minY),
    Math.abs(maxY)
  );
  return Math.max(spanFill / LLD_TARGET_FILL, edge / LLD_MAX_EDGE);
}

/**
 * Finds the isometric distance at which the component cluster fills about
 * `LLD_TARGET_FILL` of the viewport. Perspective fill scales roughly with
 * 1 / distance, so a few proportional refinements converge.
 */
function fitIsometricDistance(
  bounds: BlueprintBounds,
  target: readonly [number, number, number],
  initialDistance: number
): number {
  let distance = Math.max(MIN_ISO_DISTANCE, initialDistance);
  for (let i = 0; i < 6; i++) {
    const ratio = measureFill(bounds, target, distance);
    if (!Number.isFinite(ratio) || ratio <= 0) {
      break;
    }
    const next = Math.max(MIN_ISO_DISTANCE, distance * ratio);
    if (Math.abs(next - distance) < 1e-3) {
      distance = next;
      break;
    }
    distance = next;
  }
  return distance;
}

function asVantage(position: readonly [number, number, number], target: readonly [number, number, number], fov: number): CameraVantage {
  return {
    position: [round(position[0]), round(position[1]), round(position[2])],
    target: [round(target[0]), round(target[1]), round(target[2])],
    fov,
  };
}

/**
 * Computes deterministic camera presets for an LLD blueprint.
 *
 * Framing is derived from component bounds plus a margin, so presets remain
 * readable across small and large blueprints and at desktop/mobile aspect
 * ratios without blueprint-specific hardcoded coordinates. The blueprint sheet
 * size acts as a lower bound to keep the drafting sheet in view.
 */
export function getLldCameraPresets(blueprint: LLDBlueprint): CameraPresetMap {
  const bounds = computeBlueprintBounds(blueprint);
  const sheetSize = Math.max(1, blueprint.visualLayout.sheetSize);
  // The sheet size only acts as a floor for very small blueprints; using it
  // for every blueprint pushed the camera far out and shrank the cluster.
  const frameX = Math.max(bounds.spanX + LLD_FRAME_MARGIN, sheetSize * LLD_SHEET_FLOOR_RATIO);
  const frameZ = Math.max(bounds.spanZ + LLD_FRAME_MARGIN, sheetSize * LLD_SHEET_FLOOR_RATIO);
  const frame = Math.max(frameX, frameZ);
  const targetY = Math.max(0.45, Math.min(1.2, bounds.maxHeight * 0.35));
  const target: readonly [number, number, number] = [bounds.centerX, targetY, bounds.centerZ];

  const isoDistance = fitIsometricDistance(bounds, target, frame * 0.95);
  const topHeight = Math.max(frame * 1.45, bounds.maxHeight + 8);
  const frontDistance = Math.max(frame * 1.1, bounds.maxHeight * 3 + 6);
  const sideDistance = Math.max(frame * 1.1, bounds.maxHeight * 3 + 6);
  const elevationY = Math.max(2.4, bounds.maxHeight * 1.05 + 1.2);

  return {
    isometric: asVantage(isometricPosition(bounds, isoDistance), target, LLD_FOV),
    "top-blueprint": asVantage(
      [bounds.centerX, topHeight, bounds.centerZ + 0.001],
      [bounds.centerX, 0, bounds.centerZ],
      44
    ),
    "front-elevation": asVantage(
      [bounds.centerX, elevationY, bounds.centerZ + frontDistance],
      target,
      44
    ),
    "side-elevation": asVantage(
      [bounds.centerX + sideDistance, elevationY, bounds.centerZ],
      target,
      44
    ),
  };
}
