import * as THREE from "three";
import { FLOW_INK } from "./flowStyle";

/**
 * Silhouette threshold: fragments whose normal is within this cosine of
 * perpendicular to the view are inked. 0.5 inks roughly the outer 13% of a
 * tube on each side, leaving a colored band in the middle.
 */
const INK_RIM_THRESHOLD = 0.5;

const inkColor = new THREE.Color(FLOW_INK);
const INK_RIM_GLSL_COLOR = `vec3(${inkColor.r.toFixed(4)}, ${inkColor.g.toFixed(4)}, ${inkColor.b.toFixed(4)})`;

/**
 * Shared `onBeforeCompile` hook (one function instance, so every conduit
 * material reuses the same compiled program).
 */
function inkRimOnBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vInkRimNormal;\nvarying vec3 vInkRimView;"
    )
    .replace(
      "#include <project_vertex>",
      "#include <project_vertex>\nvInkRimNormal = normalize( normalMatrix * normal );\nvInkRimView = normalize( -mvPosition.xyz );"
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vInkRimNormal;\nvarying vec3 vInkRimView;"
    )
    .replace(
      "#include <opaque_fragment>",
      `float inkRimFacing = abs( dot( normalize( vInkRimNormal ), normalize( vInkRimView ) ) );
float inkRimEdge = 1.0 - smoothstep( ${INK_RIM_THRESHOLD.toFixed(3)}, ${(INK_RIM_THRESHOLD + 0.06).toFixed(3)}, inkRimFacing );
outgoingLight = mix( outgoingLight, ${INK_RIM_GLSL_COLOR}, inkRimEdge );
#include <opaque_fragment>`
    );
}

/**
 * Turns a `MeshBasicMaterial` into an inked conduit material: the tube's
 * silhouette is drawn in drafting ink and the center keeps the semantic
 * color. This gives a thick outlined stroke in a single draw call (an extra
 * inverted-hull mesh per conduit would add one draw call per connection).
 *
 * `Material.clone()` does not copy `onBeforeCompile`, so dimmed clones made
 * by the selection-focus controller fall back to a flat, muted tube.
 */
export function applyInkRim<T extends THREE.MeshBasicMaterial>(material: T): T {
  material.onBeforeCompile = inkRimOnBeforeCompile;
  material.customProgramCacheKey = () => "archverse-flow-ink-rim-v1";
  material.userData.flowInkRim = true;
  return material;
}
