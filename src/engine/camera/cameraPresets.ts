// Adapted from open-3d-skills (https://github.com/Moh4696/open-3d-skills), MIT License, Copyright (c) 2026 exploraX.

import type { CameraPresetId, CameraPresetMap } from "@/engine/core/engineTypes";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MIN_PORTRAIT_ASPECT = 0.35;
const MAX_PORTRAIT_FOV_DEG = 82;

/**
 * Default drafting-sheet camera presets framed around the origin assembly.
 * Elevation polar angles stay strictly inside `OrbitControls.maxPolarAngle`
 * (`Math.PI * 0.485`) and `"top-blueprint"` uses a slight +Z offset to avoid
 * OrbitControls spherical pole singularity.
 */
export const DEFAULT_CAMERA_PRESETS: CameraPresetMap = {
  isometric: {
    position: [9.5, 7.2, 9.5],
    target: [0, 1.35, 0],
    fov: 38,
  },
  "top-blueprint": {
    position: [0, 16.0, 0.02],
    target: [0, 0.8, 0],
    fov: 36,
  },
  "front-elevation": {
    position: [0, 2.3, 13.5],
    target: [0, 1.4, 0],
    fov: 38,
  },
  "side-elevation": {
    position: [13.5, 2.3, 0],
    target: [0, 1.4, 0],
    fov: 38,
  },
};

/**
 * Widens vertical FOV on narrow / portrait viewports (`aspect < 1`) so
 * horizontal subject framing matches a square/landscape viewport without
 * clipping side components. Adapted from `open-3d-skills` `fitFov`.
 */
export function computePortraitAdjustedFov(
  baseFovDeg: number,
  aspect: number
): number {
  if (!Number.isFinite(baseFovDeg) || baseFovDeg <= 0) {
    return 38;
  }
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 1) {
    return baseFovDeg;
  }

  const clampedAspect = Math.max(aspect, MIN_PORTRAIT_ASPECT);
  const halfRad = (baseFovDeg * 0.5) * DEG_TO_RAD;
  const widenedDeg =
    2 * Math.atan(Math.tan(halfRad) / clampedAspect) * RAD_TO_DEG;

  return Math.min(MAX_PORTRAIT_FOV_DEG, Math.max(baseFovDeg, widenedDeg));
}

/**
 * Computes the camera-to-target distance required to fit a bounding sphere of
 * `radius` within both the vertical and horizontal perspective frustum planes.
 */
export function computeFitDistance(
  radius: number,
  vFovDeg: number,
  aspect: number
): number {
  if (!Number.isFinite(radius) || radius <= 0) {
    return 1;
  }

  const safeFov = Number.isFinite(vFovDeg)
    ? Math.min(170, Math.max(5, vFovDeg))
    : 38;
  const safeAspect = Number.isFinite(aspect) ? Math.max(aspect, 0.05) : 1;

  const tanV = Math.tan(safeFov * 0.5 * DEG_TO_RAD);
  const tanH = tanV * safeAspect;
  const limitingTan = Math.min(tanV, tanH);

  return radius / Math.max(limitingTan, 1e-4);
}

/**
 * Computes a clamped camera focus distance using the portrait-adjusted
 * vertical FOV so component & LLD framing stays consistent across desktop and
 * narrow mobile viewports without double-zooming out.
 */
export function computeFocusDistance(
  radius: number,
  baseFovDeg: number,
  aspect: number,
  paddingScale = 1.45,
  minDistance = 2.4,
  maxDistance = 32
): number {
  const effectiveFov = computePortraitAdjustedFov(baseFovDeg, aspect);
  const rawDistance = computeFitDistance(radius, effectiveFov, aspect) * paddingScale;
  const safeMin = Number.isFinite(minDistance) ? Math.max(0.5, minDistance) : 2.4;
  const safeMax = Number.isFinite(maxDistance)
    ? Math.max(safeMin, maxDistance)
    : 32;
  return Math.min(safeMax, Math.max(safeMin, rawDistance));
}

export function cloneCameraPresets(presets: CameraPresetMap): CameraPresetMap {
  const keys: CameraPresetId[] = [
    "isometric",
    "top-blueprint",
    "front-elevation",
    "side-elevation",
  ];
  const copy = {} as CameraPresetMap;
  for (const key of keys) {
    const vantage = presets[key];
    copy[key] = {
      position: [...vantage.position] as [number, number, number],
      target: [...vantage.target] as [number, number, number],
      fov: vantage.fov,
    };
  }
  return copy;
}
