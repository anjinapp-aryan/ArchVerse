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
  const frameX = Math.max(bounds.spanX + 2.5, sheetSize * 0.62);
  const frameZ = Math.max(bounds.spanZ + 2.5, sheetSize * 0.62);
  const frame = Math.max(frameX, frameZ);
  const targetY = Math.max(0.45, Math.min(1.2, bounds.maxHeight * 0.35));
  const target: readonly [number, number, number] = [bounds.centerX, targetY, bounds.centerZ];

  const isoDistance = frame * 0.95;
  const topHeight = Math.max(frame * 1.45, bounds.maxHeight + 8);
  const frontDistance = Math.max(frame * 1.1, bounds.maxHeight * 3 + 6);
  const sideDistance = Math.max(frame * 1.1, bounds.maxHeight * 3 + 6);
  const elevationY = Math.max(2.4, bounds.maxHeight * 1.05 + 1.2);

  return {
    isometric: asVantage(
      [bounds.centerX + isoDistance, Math.max(8, frame * 0.85), bounds.centerZ + isoDistance],
      target,
      44
    ),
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
