import * as THREE from "three";
import type { IResourceManager } from "@/engine/core/engineTypes";
import { createOutlinedMeshGroup } from "@/engine/materials/outlineMaterials";

const DEFAULT_PAD_HEIGHT = 0.04;
const DEFAULT_EDGE_THRESHOLD_DEG = 30;

/**
 * Builds an ink-drafted box group (`Mesh` + `EdgesGeometry` + optional inverted-hull
 * silhouette when `outlineMat` is supplied) and tracks its geometry in `resources`.
 */
export function createOutlinedBox(
  size: readonly [number, number, number],
  material: THREE.Material,
  resources: IResourceManager,
  edgeMat: THREE.LineBasicMaterial,
  outlineMat?: THREE.ShaderMaterial,
  name?: string
): THREE.Group {
  const [width, height, depth] = size;
  const geometry = resources.track(
    new THREE.BoxGeometry(width, height, depth),
    "scene"
  );

  return createOutlinedMeshGroup(geometry, material, resources, {
    edgeMaterial: edgeMat,
    outlineMaterial: outlineMat,
    silhouette: Boolean(outlineMat),
    edgeThresholdDeg: DEFAULT_EDGE_THRESHOLD_DEG,
    name,
  });
}

/**
 * Builds an ink-drafted cylinder group (`Mesh` + `EdgesGeometry` at 30° threshold
 * to keep rim creases clean without longitudinal tessellation lines + optional
 * inverted-hull silhouette when `outlineMat` is supplied).
 */
export function createOutlinedCylinder(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  radialSegments: number,
  material: THREE.Material,
  resources: IResourceManager,
  edgeMat: THREE.LineBasicMaterial,
  outlineMat?: THREE.ShaderMaterial,
  name?: string
): THREE.Group {
  const geometry = resources.track(
    new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments),
    "scene"
  );

  return createOutlinedMeshGroup(geometry, material, resources, {
    edgeMaterial: edgeMat,
    outlineMaterial: outlineMat,
    silhouette: Boolean(outlineMat),
    edgeThresholdDeg: DEFAULT_EDGE_THRESHOLD_DEG,
    name,
  });
}

/**
 * Creates a dashed architectural conduit `THREE.Line` from 3D waypoints and
 * computes cumulative line distances required by `LineDashedMaterial`.
 */
export function createDashedConduit(
  points: readonly (readonly [number, number, number])[],
  material: THREE.LineDashedMaterial,
  resources: IResourceManager,
  name = "dashed-conduit"
): THREE.Line<THREE.BufferGeometry, THREE.LineDashedMaterial> {
  const vectors = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const geometry = resources.track(
    new THREE.BufferGeometry().setFromPoints(vectors),
    "scene"
  );

  const line = new THREE.Line(geometry, material);
  line.name = name;
  line.computeLineDistances();
  line.castShadow = false;
  line.receiveShadow = false;

  return line;
}

/**
 * Creates a thin grounded footprint pad resting flush at `y = 0` (`y ∈ [0, 0.04]`)
 * for anchoring architectural equipment modules onto the drafting sheet.
 */
export function createGroundedPad(
  width: number,
  depth: number,
  material: THREE.Material,
  resources: IResourceManager,
  edgeMat: THREE.LineBasicMaterial,
  name = "grounded-pad"
): THREE.Group {
  const geometry = resources.track(
    new THREE.BoxGeometry(width, DEFAULT_PAD_HEIGHT, depth),
    "scene"
  );

  const pad = createOutlinedMeshGroup(geometry, material, resources, {
    edgeMaterial: edgeMat,
    silhouette: false,
    edgeThresholdDeg: DEFAULT_EDGE_THRESHOLD_DEG,
    castShadow: false,
    receiveShadow: !material.transparent,
    name,
  });

  pad.position.y = DEFAULT_PAD_HEIGHT * 0.5;
  return pad;
}
