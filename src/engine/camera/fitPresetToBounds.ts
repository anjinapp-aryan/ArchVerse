import * as THREE from "three";
import type { CameraVantage } from "@/engine/core/engineTypes";

/**
 * Reference desktop HLD drafting-canvas aspect ratio (1224 x 802 at a
 * 1600 x 900 window). Narrower canvases are the binding case for the
 * horizontal callout margin, so fitting here keeps wider ones safe too.
 */
export const REFERENCE_VIEWPORT_ASPECT = 1224 / 802;

export interface FitVantageOptions {
  /** Fraction of the viewport (on the wider projected axis) to fill. */
  readonly targetFill?: number;
  /**
   * Farthest NDC x any content corner may reach. HLD callout columns sit on
   * the left and right ~13% of the canvas, so content stays inside them.
   */
  readonly maxEdgeX?: number;
  /** Farthest NDC y any content corner may reach. */
  readonly maxEdgeY?: number;
  readonly aspect?: number;
  readonly minDistance?: number;
}

const DEFAULT_TARGET_FILL = 0.7;
const DEFAULT_MAX_EDGE_X = 0.76;
const DEFAULT_MAX_EDGE_Y = 0.88;
const DEFAULT_MIN_DISTANCE = 4;
const MAX_ITERATIONS = 24;

function boxCorners(box: THREE.Box3): THREE.Vector3[] {
  const corners: THREE.Vector3[] = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        corners.push(new THREE.Vector3(x, y, z));
      }
    }
  }
  return corners;
}

/**
 * Projects `corners` through a camera at `position` looking at `target` and
 * returns how much further out (ratio > 1) or closer (ratio < 1) the camera
 * should move to hit the target fill without breaching the edge margins.
 */
interface FrameMeasure {
  /** Distance multiplier: > 1 move out, < 1 move in. */
  readonly ratio: number;
  /** NDC center of the projected content rectangle. */
  readonly centerX: number;
  readonly centerY: number;
  readonly camera: THREE.PerspectiveCamera;
}

function measureFrame(
  corners: readonly THREE.Vector3[],
  position: THREE.Vector3,
  target: THREE.Vector3,
  fov: number,
  aspect: number,
  targetFill: number,
  maxEdgeX: number,
  maxEdgeY: number
): FrameMeasure {
  const camera = new THREE.PerspectiveCamera(fov, aspect, 0.05, 5000);
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const projected = new THREE.Vector3();
  for (const corner of corners) {
    projected.copy(corner).project(camera);
    if (projected.z > 1 || projected.z < -1) {
      // Behind or beyond the camera: move out.
      return { ratio: 1.5, centerX: 0, centerY: 0, camera };
    }
    minX = Math.min(minX, projected.x);
    maxX = Math.max(maxX, projected.x);
    minY = Math.min(minY, projected.y);
    maxY = Math.max(maxY, projected.y);
  }
  const spanFill = Math.max(maxX - minX, maxY - minY) / 2;
  const edgeX = Math.max(Math.abs(minX), Math.abs(maxX));
  const edgeY = Math.max(Math.abs(minY), Math.abs(maxY));
  return {
    ratio: Math.max(spanFill / targetFill, edgeX / maxEdgeX, edgeY / maxEdgeY),
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    camera,
  };
}

/**
 * Re-frames a vantage so `box` fills about `targetFill` of the viewport.
 * Keeps the preset's viewing direction and FOV, pans the target so the
 * projected box is centered on screen, and moves the camera along the view
 * ray. Pure math.
 */
export function fitVantageToBox(
  vantage: CameraVantage,
  box: THREE.Box3,
  options: FitVantageOptions = {}
): CameraVantage {
  if (box.isEmpty()) {
    return vantage;
  }
  const targetFill = options.targetFill ?? DEFAULT_TARGET_FILL;
  const maxEdgeX = options.maxEdgeX ?? DEFAULT_MAX_EDGE_X;
  const maxEdgeY = options.maxEdgeY ?? DEFAULT_MAX_EDGE_Y;
  const aspect = options.aspect ?? REFERENCE_VIEWPORT_ASPECT;
  const minDistance = options.minDistance ?? DEFAULT_MIN_DISTANCE;
  const fov = vantage.fov ?? 42;

  const center = box.getCenter(new THREE.Vector3());
  const target = new THREE.Vector3(center.x, vantage.target[1], center.z);
  const direction = new THREE.Vector3(...vantage.position)
    .sub(new THREE.Vector3(...vantage.target))
    .normalize();
  if (direction.lengthSq() < 1e-8) {
    return vantage;
  }

  const corners = boxCorners(box);
  let distance = Math.max(
    minDistance,
    new THREE.Vector3(...vantage.position).distanceTo(
      new THREE.Vector3(...vantage.target)
    )
  );
  const position = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    position.copy(target).addScaledVector(direction, distance);
    const frame = measureFrame(
      corners,
      position,
      target,
      fov,
      aspect,
      targetFill,
      maxEdgeX,
      maxEdgeY
    );
    if (!Number.isFinite(frame.ratio) || frame.ratio <= 0) {
      break;
    }
    // Pan the target in the camera plane so the projected content rectangle
    // is centered; otherwise one edge margin binds long before the fill.
    const halfHeight = distance * tanHalfFov;
    right.setFromMatrixColumn(frame.camera.matrixWorld, 0);
    up.setFromMatrixColumn(frame.camera.matrixWorld, 1);
    target
      .addScaledVector(right, frame.centerX * halfHeight * aspect)
      .addScaledVector(up, frame.centerY * halfHeight);

    const next = Math.max(minDistance, distance * frame.ratio);
    const settled =
      Math.abs(next - distance) < 1e-3 &&
      Math.abs(frame.centerX) < 1e-3 &&
      Math.abs(frame.centerY) < 1e-3;
    distance = next;
    if (settled) {
      break;
    }
  }
  position.copy(target).addScaledVector(direction, distance);

  const round = (v: number): number => Math.round(v * 1000) / 1000;
  return {
    position: [round(position.x), round(position.y), round(position.z)],
    target: [round(target.x), round(target.y), round(target.z)],
    ...(vantage.fov !== undefined ? { fov: vantage.fov } : {}),
  };
}

/** Union of world-space bounds of the given objects (ignores empty ones). */
export function computeContentBounds(
  objects: readonly THREE.Object3D[]
): THREE.Box3 {
  const box = new THREE.Box3();
  const scratch = new THREE.Box3();
  for (const object of objects) {
    object.updateMatrixWorld(true);
    scratch.setFromObject(object);
    if (!scratch.isEmpty()) {
      box.union(scratch);
    }
  }
  return box;
}
