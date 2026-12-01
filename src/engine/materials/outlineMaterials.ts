import * as THREE from "three";
import type { IResourceManager } from "@/engine/core/engineTypes";
import { INK_HEX } from "@/engine/materials/inkMaterials";

export interface OutlineConfig {
  inkColor?: string;
  edgeThresholdDeg?: number | false;
  silhouette?: boolean;
  strokePx?: number;
}

export interface OutlinedMeshGroupOptions extends OutlineConfig {
  edgeOpacity?: number;
  edgeMaterial?: THREE.LineBasicMaterial;
  outlineMaterial?: THREE.ShaderMaterial;
  castShadow?: boolean;
  receiveShadow?: boolean;
  name?: string;
}

const OUTLINE_VERTEX_SHADER = /* glsl */ `
uniform float uPx;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 rawNormal = normalMatrix * normal;
  float normalLen = length(rawNormal);
  vec3 viewNormal = normalLen > 1e-6 ? rawNormal / normalLen : vec3(0.0);
  mv.xyz += viewNormal * uPx * max(-mv.z, 0.1);
  gl_Position = projectionMatrix * mv;
}
`;

const OUTLINE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;

void main() {
  gl_FragColor = vec4(uColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Creates a back-face inverted-hull silhouette shader material that extrudes
 * view-space vertices by a constant screen-space pixel width (`uPx`).
 * Includes Three.js `0.187.0` tone-mapping and colorspace output chunks so
 * linear `THREE.Color` values such as `#161b26` render accurately.
 */
export function createOutlineMaterial(
  resources: IResourceManager,
  config: OutlineConfig = {}
): THREE.ShaderMaterial {
  const inkColor = config.inkColor ?? INK_HEX;
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(inkColor) },
      uPx: { value: 0.002 },
    },
    vertexShader: OUTLINE_VERTEX_SHADER,
    fragmentShader: OUTLINE_FRAGMENT_SHADER,
    side: THREE.BackSide,
  });

  if (config.strokePx !== undefined) {
    material.userData.strokePx = config.strokePx;
  }

  return resources.track(material, "scene");
}

/**
 * Creates the ink crease/feature line material for `EdgesGeometry` line segments.
 */
export function createEdgeLineMaterial(
  resources: IResourceManager,
  inkColor = INK_HEX,
  opacity = 0.85
): THREE.LineBasicMaterial {
  const material = new THREE.LineBasicMaterial({
    color: new THREE.Color(inkColor),
    transparent: opacity < 1,
    opacity,
  });

  return resources.track(material, "scene");
}

/**
 * Updates `uPx` on an outline `ShaderMaterial` so the silhouette hull remains a
 * constant `strokePx` CSS pixels wide across camera FOV and viewport resizes.
 */
export function updateOutlinePixelScale(
  material: THREE.ShaderMaterial,
  vFovDeg: number,
  viewportHeight: number,
  strokePx = 1.35
): void {
  if (
    !Number.isFinite(vFovDeg) ||
    vFovDeg <= 0 ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0 ||
    !Number.isFinite(strokePx) ||
    strokePx < 0
  ) {
    return;
  }

  const uPxUniform = material.uniforms?.uPx;
  if (!uPxUniform) {
    return;
  }

  const vFovRad = THREE.MathUtils.degToRad(vFovDeg);
  uPxUniform.value =
    ((2 * Math.tan(vFovRad / 2)) / viewportHeight) * strokePx;
}

/**
 * Builds an ink-drafted part group consisting of:
 * 1. Primary shaded mesh (`geometry`, `material`)
 * 2. Optional crisp feature edges (`EdgesGeometry` + `LineBasicMaterial`)
 * 3. Optional inverted-hull silhouette mesh (`ShaderMaterial`)
 *
 * All newly created geometries and materials are registered in `resources`
 * under the `"scene"` scope.
 */
export function createOutlinedMeshGroup(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  resources: IResourceManager,
  options: OutlinedMeshGroupOptions = {}
): THREE.Group {
  const group = new THREE.Group();
  if (options.name) {
    group.name = options.name;
  }

  const primaryMesh = new THREE.Mesh(geometry, material);
  primaryMesh.castShadow = options.castShadow ?? !material.transparent;
  primaryMesh.receiveShadow = options.receiveShadow ?? !material.transparent;
  primaryMesh.userData.inkRole = "solid";
  group.add(primaryMesh);

  const inkColor = options.inkColor ?? INK_HEX;
  const edgeThresholdDeg = options.edgeThresholdDeg ?? 30;

  if (edgeThresholdDeg !== false) {
    const edgesGeometry = resources.track(
      new THREE.EdgesGeometry(geometry, edgeThresholdDeg),
      "scene"
    );
    const edgeMaterial =
      options.edgeMaterial ??
      createEdgeLineMaterial(resources, inkColor, options.edgeOpacity ?? 0.85);
    const edgeSegments = new THREE.LineSegments(edgesGeometry, edgeMaterial);
    edgeSegments.castShadow = false;
    edgeSegments.receiveShadow = false;
    edgeSegments.userData.inkRole = "edges";
    group.add(edgeSegments);
  }

  const includeSilhouette = options.silhouette ?? true;
  if (includeSilhouette) {
    const outlineMaterial =
      options.outlineMaterial ??
      createOutlineMaterial(resources, {
        inkColor,
        strokePx: options.strokePx,
      });
    const silhouetteMesh = new THREE.Mesh(geometry, outlineMaterial);
    silhouetteMesh.castShadow = false;
    silhouetteMesh.receiveShadow = false;
    silhouetteMesh.userData.inkRole = "silhouette";
    group.add(silhouetteMesh);
  }

  return group;
}
