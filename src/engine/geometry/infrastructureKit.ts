import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { IResourceManager } from "@/engine/core/engineTypes";
import { INK_PALETTE } from "@/engine/materials/inkMaterials";
import type { PrimitiveHealthState } from "@/engine/primitives/primitiveTypes";

/**
 * Infrastructure detail kit (Phase 16).
 *
 * Recognizable hardware (server faceplates, vents, drive bays, LEDs, port
 * rows, platters, memory sticks...) is made of many small static pieces. Drawing
 * each piece as its own mesh would blow the 415 draw-call budget, so the kit
 * bakes every piece of one assembly into ONE merged, vertex-coloured
 * `BufferGeometry` (plus, optionally, one merged ink-edge geometry for the
 * pieces flagged `edges`). One assembly therefore costs one draw call (two with
 * ink edges), however many pieces it has.
 *
 * Per-vertex attributes:
 * - `color` (vec3): the piece's base colour (toon-lit through `vertexColors`).
 * - `aFx` (vec2): x = emissive glow strength, y = 1 for a status-driven LED
 *   whose colour and brightness follow the owning primitive's live health and
 *   utilization (see `createInfraDetailMaterial`). Static glow keeps its own
 *   colour.
 *
 * Merged geometries are cached on the `PrimitiveAssetCache` by a caller key, so
 * N instances of the same primitive at the same size share one GPU buffer.
 * They are tracked in the `"scene"` scope and disposed with the scene.
 */

export interface InfraPieceOptions {
  readonly rotation?: readonly [number, number, number];
  /** Emissive strength (0 = matte). */
  readonly glow?: number;
  /** Status LED: colour/brightness follow live health and utilization. */
  readonly status?: boolean;
  /** Include this piece in the merged ink-edge geometry. */
  readonly edges?: boolean;
}

interface InfraPiece {
  readonly geometry: THREE.BufferGeometry;
  readonly matrix: THREE.Matrix4;
  readonly color: THREE.Color;
  readonly glow: number;
  readonly status: boolean;
  readonly edges: boolean;
}

export interface BuiltInfraDetail {
  readonly geometry: THREE.BufferGeometry;
  readonly edges: THREE.BufferGeometry | null;
  readonly pieceCount: number;
}

/** Shapes the kit can bake. Geometry sources are cached by the caller's asset cache. */
export interface InfraGeometrySource {
  getBoxGeometry(width: number, height: number, depth: number): THREE.BufferGeometry;
  getBeveledBoxGeometry(
    width: number,
    height: number,
    depth: number,
    bevelSize?: number,
    bevelSegments?: number
  ): THREE.BufferGeometry;
  getCylinderGeometry(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    radialSegments?: number
  ): THREE.BufferGeometry;
  getTorusGeometry?(...args: number[]): THREE.BufferGeometry;
}

const EULER = new THREE.Euler();
const QUAT = new THREE.Quaternion();
const POS = new THREE.Vector3();
const SCALE = new THREE.Vector3(1, 1, 1);

export class InfraKit {
  private readonly pieces: InfraPiece[] = [];

  constructor(private readonly source: InfraGeometrySource) {}

  get size(): number {
    return this.pieces.length;
  }

  /** Adds any geometry (centered at its own origin) at `position`. */
  add(
    geometry: THREE.BufferGeometry,
    position: readonly [number, number, number],
    color: THREE.ColorRepresentation,
    options: InfraPieceOptions = {},
    scale?: readonly [number, number, number]
  ): this {
    const r = options.rotation ?? [0, 0, 0];
    EULER.set(r[0], r[1], r[2]);
    QUAT.setFromEuler(EULER);
    POS.set(position[0], position[1], position[2]);
    if (scale) SCALE.set(scale[0], scale[1], scale[2]);
    else SCALE.set(1, 1, 1);
    this.pieces.push({
      geometry,
      matrix: new THREE.Matrix4().compose(POS, QUAT, SCALE),
      color: new THREE.Color(color),
      glow: options.glow ?? 0,
      status: options.status ?? false,
      edges: options.edges ?? false,
    });
    return this;
  }

  box(
    w: number,
    h: number,
    d: number,
    position: readonly [number, number, number],
    color: THREE.ColorRepresentation,
    options: InfraPieceOptions = {}
  ): this {
    return this.add(this.source.getBoxGeometry(w, h, d), position, color, options);
  }

  /** Softly bevelled box: reads as machined hardware at close range. */
  bevelBox(
    w: number,
    h: number,
    d: number,
    position: readonly [number, number, number],
    color: THREE.ColorRepresentation,
    options: InfraPieceOptions & { readonly bevel?: number } = {}
  ): this {
    return this.add(
      this.source.getBeveledBoxGeometry(w, h, d, options.bevel ?? 0.012, 1),
      position,
      color,
      options
    );
  }

  cylinder(
    radiusTop: number,
    radiusBottom: number,
    h: number,
    position: readonly [number, number, number],
    color: THREE.ColorRepresentation,
    options: InfraPieceOptions & { readonly segments?: number } = {}
  ): this {
    return this.add(
      this.source.getCylinderGeometry(radiusTop, radiusBottom, h, options.segments ?? 20),
      position,
      color,
      options
    );
  }

  /** `count` boxes evenly spaced along `axis` starting at `start` with `step`. */
  row(
    count: number,
    w: number,
    h: number,
    d: number,
    start: readonly [number, number, number],
    step: readonly [number, number, number],
    color: THREE.ColorRepresentation,
    options: InfraPieceOptions = {}
  ): this {
    for (let i = 0; i < count; i++) {
      this.box(
        w,
        h,
        d,
        [start[0] + step[0] * i, start[1] + step[1] * i, start[2] + step[2] * i],
        color,
        options
      );
    }
    return this;
  }

  /** Bakes every piece into one merged geometry (+ merged ink edges). */
  build(
    resources: IResourceManager,
    edgesFor: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry
  ): BuiltInfraDetail {
    const prepared: THREE.BufferGeometry[] = [];
    const edgeParts: THREE.BufferGeometry[] = [];

    for (const piece of this.pieces) {
      const src = piece.geometry.index
        ? piece.geometry.toNonIndexed()
        : piece.geometry.clone();
      const pos = src.getAttribute("position");
      if (!pos || pos.count === 0) {
        src.dispose();
        continue;
      }
      if (!src.getAttribute("normal")) src.computeVertexNormals();
      for (const name of Object.keys(src.attributes)) {
        if (name !== "position" && name !== "normal") src.deleteAttribute(name);
      }
      src.clearGroups();
      src.applyMatrix4(piece.matrix);

      const n = pos.count;
      const color = new Float32Array(n * 3);
      const fx = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        color[i * 3] = piece.color.r;
        color[i * 3 + 1] = piece.color.g;
        color[i * 3 + 2] = piece.color.b;
        fx[i * 2] = piece.glow;
        fx[i * 2 + 1] = piece.status ? 1 : 0;
      }
      src.setAttribute("color", new THREE.BufferAttribute(color, 3));
      src.setAttribute("aFx", new THREE.BufferAttribute(fx, 2));
      prepared.push(src);

      if (piece.edges) {
        const e = edgesFor(piece.geometry).clone();
        e.applyMatrix4(piece.matrix);
        edgeParts.push(e);
      }
    }

    const merged =
      prepared.length > 0 ? mergeGeometries(prepared, false) : null;
    for (const g of prepared) g.dispose();
    const geometry = merged ?? new THREE.BufferGeometry();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    let edges: THREE.BufferGeometry | null = null;
    if (edgeParts.length > 0) {
      edges = mergeGeometries(edgeParts, false);
      for (const g of edgeParts) g.dispose();
      if (edges) {
        edges.computeBoundingSphere();
        resources.track(edges, "scene");
      }
    }

    return {
      geometry: resources.track(geometry, "scene"),
      edges,
      pieceCount: prepared.length,
    };
  }
}

/* ------------------------------------------------------------------ */
/* Detail material: toon + vertex colours + emissive + live status LEDs */
/* ------------------------------------------------------------------ */

export const INFRA_STATUS_HEX: Readonly<Record<PrimitiveHealthState, string>> = {
  healthy: INK_PALETTE.ledActive,
  degraded: INK_PALETTE.accentAmber,
  offline: INK_PALETTE.accentRed,
  recovering: INK_PALETTE.accentBlue,
};

export interface InfraStatusUniforms {
  readonly uStatusColor: { value: THREE.Color };
  readonly uActivity: { value: number };
  readonly uRim: { value: number };
}

const VERTEX_DECL = /* glsl */ `
attribute vec2 aFx;
varying vec2 vFx;
`;
const VERTEX_BODY = /* glsl */ `
vFx = aFx;
`;
const FRAGMENT_DECL = /* glsl */ `
uniform vec3 uStatusColor;
uniform float uActivity;
uniform float uRim;
varying vec2 vFx;
`;
const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, uStatusColor, vFx.y);
`;
const FRAGMENT_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
{
  float ledBoost = mix(1.0, 0.55 + 0.9 * uActivity, vFx.y);
  totalEmissiveRadiance += diffuseColor.rgb * vFx.x * ledBoost;
  // Cool fresnel rim: separates dark hardware from the navy sheet.
  float rim = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  totalEmissiveRadiance += vec3(0.32, 0.52, 0.85) * pow(rim, 3.0) * uRim * max(0.0, 1.0 - vFx.x);
}
`;

/**
 * Per-primitive clone of the toon detail material. All clones share one shader
 * program (identical source + cache key); only the status uniforms differ, so a
 * primitive's LEDs can follow its own live health without extra draw calls.
 */
export function createInfraDetailMaterial(
  base: THREE.MeshToonMaterial
): { material: THREE.MeshToonMaterial; uniforms: InfraStatusUniforms } {
  const material = base;
  material.color.set("#ffffff");
  material.vertexColors = true;
  const uniforms: InfraStatusUniforms = {
    uStatusColor: { value: new THREE.Color(INFRA_STATUS_HEX.healthy) },
    uActivity: { value: 0.35 },
    uRim: { value: 0.55 },
  };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStatusColor = uniforms.uStatusColor;
    shader.uniforms.uActivity = uniforms.uActivity;
    shader.uniforms.uRim = uniforms.uRim;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_DECL}`)
      .replace(
        "#include <fog_vertex>",
        `#include <fog_vertex>\n${VERTEX_BODY}`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FRAGMENT_DECL}`)
      .replace("#include <color_fragment>", FRAGMENT_COLOR)
      .replace("#include <emissivemap_fragment>", FRAGMENT_EMISSIVE);
  };
  material.customProgramCacheKey = () => "archverse-infra-detail-v1";
  material.userData.inkRole = "infra-detail";
  return { material, uniforms };
}

export function applyInfraStatus(
  uniforms: InfraStatusUniforms,
  health: PrimitiveHealthState,
  utilization: number,
  active: boolean
): void {
  uniforms.uStatusColor.value.set(INFRA_STATUS_HEX[health]);
  const u = Number.isFinite(utilization) ? Math.min(1, Math.max(0, utilization)) : 0;
  uniforms.uActivity.value =
    health === "offline" ? 0.15 : active ? Math.max(0.35, u) : 0.2;
}
