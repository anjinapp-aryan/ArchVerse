import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { IResourceManager } from "@/engine/core/engineTypes";
import type {
  PrimitiveInstance,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import {
  SEMANTIC_COLORS,
  type SemanticCategory,
} from "@/engine/theme/semanticColors";

/**
 * Per-component "display plinth": a thin dark slab with a semantic-colour
 * glowing rim and a soft ground halo. Gives every infrastructure primitive a
 * colour identity that is readable without its text label (see the
 * architecture-poster look of the reference direction). Every pad is merged into ONE draw call (tile, rim and halo in a single SDF
 * shader) so the scene stays inside the playback draw-call budget. Pure presentation:
 * derived only from primitive type and footprint, never from simulation data.
 */
const TYPE_CATEGORY: Readonly<Record<PrimitiveType, SemanticCategory>> = {
  ClientCluster: "client",
  DNSResolver: "network",
  CDNEdge: "network",
  APIGateway: "network",
  LoadBalancer: "network",
  ServiceDiscovery: "network",
  ServiceNode: "compute",
  WorkerPool: "worker",
  CacheNode: "cache",
  CacheCluster: "cache",
  MessageBroker: "messaging",
  QueueNode: "messaging",
  DatabaseNode: "database",
  ShardRing: "storage",
  ReplicaSet: "database",
};

const HALO_VERTEX = /* glsl */ `
attribute vec3 aColor;
attribute vec2 aHalf;   // half extents of the slab inside the quad
attribute vec2 aQuad;   // full quad size
varying vec2 vUv;
varying vec3 vColor;
varying vec2 vHalf;
varying vec2 vQuad;
void main() {
  vUv = uv;
  vColor = aColor;
  vHalf = aHalf;
  vQuad = aQuad;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * Rounded-rect SDF: dark tinted tile, bright semantic rim just inside the
 * edge, and a soft exterior halo, all in one fragment shader.
 */
const HALO_FRAGMENT = /* glsl */ `
uniform float uAlpha;
varying vec2 vUv;
varying vec3 vColor;
varying vec2 vHalf;
varying vec2 vQuad;
void main() {
  vec2 p = (vUv - 0.5) * vQuad;
  vec2 q = abs(p) - vHalf;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  float inside = 1.0 - smoothstep(-0.012, 0.012, d);
  float rim = 1.0 - smoothstep(0.0, 0.045, abs(d + 0.03));
  float glow = exp(-max(d, 0.0) * 2.4) * uAlpha * (1.0 - inside);
  vec3 tile = mix(vec3(0.035, 0.07, 0.14), vColor, 0.14);
  vec3 col = mix(tile, vColor * 1.15, rim);
  float a = max(max(glow, inside * 0.94), rim);
  gl_FragColor = vec4(mix(vColor, col, max(inside, rim)), a);
}`;

export function padCategoryFor(type: PrimitiveType): SemanticCategory {
  return TYPE_CATEGORY[type] ?? "compute";
}

const PAD = 0.75;
const HALO_PAD = 2.6;

export function createComponentPads(
  resources: IResourceManager,
  primitives: readonly PrimitiveInstance[],
  scope: "scene" | "engine" = "scene"
): THREE.Group {
  const group = new THREE.Group();
  group.name = "component-pads";
  if (primitives.length === 0) return group;

  const halos: THREE.BufferGeometry[] = [];

  for (const p of primitives) {
    const hex = SEMANTIC_COLORS[padCategoryFor(p.type)];
    const tint = new THREE.Color(hex);
    const w = Math.round((p.dimensions.width + PAD * 2) * 20) / 20;
    const d = Math.round((p.dimensions.depth + PAD * 2) * 20) / 20;
    const x = p.root.position.x;
    const z = p.root.position.z;

    const hw = w / 2;
    const hd = d / 2;

    // Soft ground halo.
    const qw = w + HALO_PAD * 2;
    const qd = d + HALO_PAD * 2;
    const halo = new THREE.PlaneGeometry(qw, qd);
    halo.rotateX(-Math.PI / 2);
    halo.translate(x, 0.008, z);
    const hn = halo.getAttribute("position").count;
    const aColor = new Float32Array(hn * 3);
    const aHalf = new Float32Array(hn * 2);
    const aQuad = new Float32Array(hn * 2);
    for (let i = 0; i < hn; i++) {
      aColor.set([tint.r, tint.g, tint.b], i * 3);
      aHalf.set([hw, hd], i * 2);
      aQuad.set([qw, qd], i * 2);
    }
    halo.setAttribute("aColor", new THREE.BufferAttribute(aColor, 3));
    halo.setAttribute("aHalf", new THREE.BufferAttribute(aHalf, 2));
    halo.setAttribute("aQuad", new THREE.BufferAttribute(aQuad, 2));
    halos.push(halo);
  }

  const haloGeo = resources.track(mergeGeometries(halos, false)!, scope);
  for (const g of halos) g.dispose();

  const haloMat = resources.track(
    new THREE.ShaderMaterial({
      vertexShader: HALO_VERTEX,
      fragmentShader: HALO_FRAGMENT,
      uniforms: { uAlpha: { value: 0.5 } },
      transparent: true,
      depthWrite: false,
    }),
    scope
  );

  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.name = "component-pad-tiles";
  haloMesh.renderOrder = -2;
  group.add(haloMesh);

  group.traverse((o) => {
    o.userData.nonPickable = true;
  });
  return group;
}
