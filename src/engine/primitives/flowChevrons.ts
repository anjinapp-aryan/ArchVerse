import * as THREE from "three";
import {
  FLOW_CONDUIT,
  buildChevronShapePoints,
  polylineLength,
  samplePolylineAtDistance,
} from "./flowStyle";

type Vec3Tuple = readonly [number, number, number];

const FORWARD_Z = new THREE.Vector3(0, 0, 1);

/**
 * Creates the flat chevron geometry (pointing along +Z, lying in the XZ
 * plane). Caller owns disposal (normally via `resources.track(..., "scene")`).
 */
export function createChevronGeometry(
  length: number = FLOW_CONDUIT.chevronLength,
  width: number = FLOW_CONDUIT.chevronWidth,
  thickness: number = FLOW_CONDUIT.chevronThickness
): THREE.BufferGeometry {
  const outline = buildChevronShapePoints(length, width);
  const shape = new THREE.Shape();
  shape.moveTo(outline[0]![0], outline[0]![1]);
  for (let i = 1; i < outline.length; i++) {
    shape.lineTo(outline[i]![0], outline[i]![1]);
  }
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    steps: 1,
  });
  // Shape +Y becomes travel direction +Z; extrusion depth points downward,
  // so lift it back to rest on y = 0.
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, thickness, 0);
  geometry.computeBoundingSphere();
  return geometry;
}

const scratchObject = new THREE.Object3D();
const scratchTangent = new THREE.Vector3();

/**
 * Writes chevron instance matrices evenly spaced along `points`, starting at
 * instance index `startIndex`. `phase` (world units) scrolls chevrons along
 * the travel direction; `reverse` flips travel to run from the last point to
 * the first. Returns the number of instances written.
 */
export function writeChevronsAlongPolyline(
  mesh: THREE.InstancedMesh,
  startIndex: number,
  points: readonly Vec3Tuple[],
  options: {
    readonly spacing?: number;
    readonly phase?: number;
    readonly reverse?: boolean;
    readonly lift?: number;
    readonly scale?: number;
    readonly maxCount?: number;
    readonly endMargin?: number;
  } = {}
): number {
  if (points.length < 2) {
    return 0;
  }
  const route = options.reverse ? [...points].reverse() : points;
  const total = polylineLength(route);
  const spacing = Math.max(0.1, options.spacing ?? FLOW_CONDUIT.chevronSpacing);
  const endMargin = options.endMargin ?? spacing * 0.35;
  const usable = total - endMargin * 2;
  if (usable <= 0) {
    return 0;
  }

  const capacity = mesh.instanceMatrix.count - startIndex;
  const maxCount = Math.min(
    capacity,
    options.maxCount ?? FLOW_CONDUIT.maxChevronsPerConduit
  );
  if (maxCount <= 0) {
    return 0;
  }

  const phase = ((options.phase ?? 0) % spacing + spacing) % spacing;
  const lift = options.lift ?? FLOW_CONDUIT.chevronLift;
  const scale = options.scale ?? 1;

  let written = 0;
  for (
    let d = endMargin + phase;
    d <= total - endMargin && written < maxCount;
    d += spacing
  ) {
    const sample = samplePolylineAtDistance(route, d);
    scratchTangent.set(sample.tangent[0], sample.tangent[1], sample.tangent[2]);
    if (scratchTangent.lengthSq() <= 1e-8) {
      continue;
    }
    scratchTangent.normalize();
    scratchObject.position.set(
      sample.position[0],
      sample.position[1] + lift,
      sample.position[2]
    );
    scratchObject.quaternion.setFromUnitVectors(FORWARD_Z, scratchTangent);
    scratchObject.scale.setScalar(scale);
    scratchObject.updateMatrix();
    mesh.setMatrixAt(startIndex + written, scratchObject.matrix);
    written += 1;
  }
  return written;
}
