// Adapted from open-3d-skills (https://github.com/Moh4696/open-3d-skills), MIT License, Copyright (c) 2026 exploraX.

import * as THREE from "three";
import {
  mergeGeometries,
  toCreasedNormals,
} from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { IResourceManager } from "@/engine/core/engineTypes";
import type { BuiltInfraDetail } from "@/engine/geometry/infrastructureKit";
import {
  INK_HEX,
  type InkPaletteColor,
  InkMaterialLibrary,
} from "@/engine/materials/inkMaterials";
import {
  createEdgeLineMaterial,
  createOutlineMaterial,
} from "@/engine/materials/outlineMaterials";
import type {
  PortDirection,
  PrimitiveHealthState,
} from "./primitiveTypes";

export const PRIMITIVE_PAD_HEIGHT = 0.04;
export const COPLANAR_SEPARATION_EPSILON = 0.002;
const DEFAULT_EDGE_THRESHOLD_DEG = 30;
const SELECTION_HIGHLIGHT_HEX = "#2563eb";

export interface PrimitiveAssetCacheOptions {
  readonly materials?: InkMaterialLibrary;
  readonly edgeMaterial?: THREE.LineBasicMaterial;
  readonly outlineMaterial?: THREE.ShaderMaterial;
  readonly outlineStrokePx?: number;
}

export interface GeometryJoinPart {
  readonly geometry: THREE.BufferGeometry;
  readonly position?: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number];
  readonly scale?: readonly [number, number, number];
}

export interface JoinGeometriesOptions {
  readonly groundToZero?: boolean;
  readonly minY?: number;
  readonly layerSeparation?: number;
}

export interface SweepProfileOptions {
  readonly y?: number;
  readonly side?: 1 | -1;
  readonly uvScale?: number;
}

function quantize(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return (Math.round(safe * 1000) / 1000).toFixed(3);
}

function quantizeInt(value: number, fallback: number, min = 3): number {
  if (!Number.isFinite(value) || value < min) {
    return fallback;
  }
  return Math.round(value);
}

function norm2(x: number, z: number): [number, number] {
  const len = Math.hypot(x, z);
  if (!Number.isFinite(len) || len < 1e-8) {
    return [1, 0];
  }
  return [x / len, z / len];
}

function createRoundedRectShape(
  halfW: number,
  halfH: number,
  radius: number
): THREE.Shape {
  const r = Math.min(Math.max(0.001, radius), halfW * 0.45, halfH * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-halfW + r, -halfH);
  shape.lineTo(halfW - r, -halfH);
  shape.quadraticCurveTo(halfW, -halfH, halfW, -halfH + r);
  shape.lineTo(halfW, halfH - r);
  shape.quadraticCurveTo(halfW, halfH, halfW - r, halfH);
  shape.lineTo(-halfW + r, halfH);
  shape.quadraticCurveTo(-halfW, halfH, -halfW, halfH - r);
  shape.lineTo(-halfW, -halfH + r);
  shape.quadraticCurveTo(-halfW, -halfH, -halfW + r, -halfH);
  return shape;
}

function createRoundedRectHoleCW(
  halfW: number,
  halfH: number,
  radius: number
): THREE.Path {
  const r = Math.min(Math.max(0.001, radius), halfW * 0.45, halfH * 0.45);
  const path = new THREE.Path();
  path.moveTo(-halfW + r, -halfH);
  path.quadraticCurveTo(-halfW, -halfH, -halfW, -halfH + r);
  path.lineTo(-halfW, halfH - r);
  path.quadraticCurveTo(-halfW, halfH, -halfW + r, halfH);
  path.lineTo(halfW - r, halfH);
  path.quadraticCurveTo(halfW, halfH, halfW, halfH - r);
  path.lineTo(halfW, -halfH + r);
  path.quadraticCurveTo(halfW, -halfH, halfW - r, -halfH);
  path.lineTo(-halfW + r, -halfH);
  return path;
}

/**
 * Strips any degenerate triangles (cross-product <= 1e-9) and repairs any
 * zero-length or non-finite vertex normals so every generated procedural
 * geometry passes `auditMeshGeometry` cleanly.
 */
function sanitizeProceduralGeometry(
  source: THREE.BufferGeometry
): THREE.BufferGeometry {
  const posAttr = source.getAttribute("position");
  if (!posAttr || posAttr.count === 0) {
    return source;
  }

  const indexAttr = source.getIndex();
  const triCount = indexAttr
    ? Math.floor(indexAttr.count / 3)
    : Math.floor(posAttr.count / 3);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  let hasDegenerate = false;
  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    vA.fromBufferAttribute(posAttr, i0);
    vB.fromBufferAttribute(posAttr, i1);
    vC.fromBufferAttribute(posAttr, i2);
    ab.subVectors(vB, vA);
    ac.subVectors(vC, vA);
    cross.crossVectors(ab, ac);
    if (
      !Number.isFinite(cross.x) ||
      !Number.isFinite(cross.y) ||
      !Number.isFinite(cross.z) ||
      cross.length() <= 1e-9
    ) {
      hasDegenerate = true;
      break;
    }
  }

  let geo = source;
  if (hasDegenerate) {
    const nonIdx = source.index ? source.toNonIndexed() : source.clone();
    const p = nonIdx.getAttribute("position");
    const n = nonIdx.getAttribute("normal");
    const u = nonIdx.getAttribute("uv");

    const cleanPos: number[] = [];
    const cleanNorm: number[] = [];
    const cleanUv: number[] = [];

    const count = Math.floor(p.count / 3);
    for (let t = 0; t < count; t++) {
      const i0 = t * 3;
      const i1 = t * 3 + 1;
      const i2 = t * 3 + 2;
      vA.fromBufferAttribute(p, i0);
      vB.fromBufferAttribute(p, i1);
      vC.fromBufferAttribute(p, i2);
      ab.subVectors(vB, vA);
      ac.subVectors(vC, vA);
      cross.crossVectors(ab, ac);
      const areaLen = cross.length();
      if (!Number.isFinite(areaLen) || areaLen <= 1e-9) {
        continue;
      }

      for (const idx of [i0, i1, i2]) {
        cleanPos.push(p.getX(idx), p.getY(idx), p.getZ(idx));
        if (n) {
          cleanNorm.push(n.getX(idx), n.getY(idx), n.getZ(idx));
        }
        if (u) {
          cleanUv.push(u.getX(idx), u.getY(idx));
        }
      }
    }

    const rebuilt = new THREE.BufferGeometry();
    rebuilt.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(cleanPos, 3)
    );
    if (n && cleanNorm.length === cleanPos.length) {
      rebuilt.setAttribute(
        "normal",
        new THREE.Float32BufferAttribute(cleanNorm, 3)
      );
    }
    if (u && cleanUv.length > 0) {
      rebuilt.setAttribute("uv", new THREE.Float32BufferAttribute(cleanUv, 2));
    }
    nonIdx.dispose();
    source.dispose();
    geo = rebuilt;
  }

  if (!geo.getAttribute("normal")) {
    geo.computeVertexNormals();
  }

  const normAttr = geo.getAttribute("normal");
  if (normAttr) {
    let needsRepair = false;
    for (let i = 0; i < normAttr.count; i++) {
      vA.fromBufferAttribute(normAttr, i);
      const len = vA.length();
      if (!Number.isFinite(len) || len <= 1e-6) {
        needsRepair = true;
        break;
      }
    }
    if (needsRepair) {
      geo.computeVertexNormals();
      const refreshed = geo.getAttribute("normal");
      if (refreshed) {
        for (let i = 0; i < refreshed.count; i++) {
          vA.fromBufferAttribute(refreshed, i);
          const len = vA.length();
          if (!Number.isFinite(len) || len <= 1e-6) {
            refreshed.setXYZ(i, 0, 1, 0);
          }
        }
        refreshed.needsUpdate = true;
      }
    }
  }

  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates points along an XZ circular arc (`angle = 0` at `+Z`, turning
 * toward `+X`). Adapted from `open-3d-skills` (`arc`).
 */
export function createArcPath(
  cx: number,
  cz: number,
  radius: number,
  startAngleRad: number,
  endAngleRad: number,
  segments = 24
): [number, number][] {
  const seg = quantizeInt(segments, 24, 2);
  const r = Math.max(0.005, radius);
  const pts: [number, number][] = [];
  for (let i = 0; i <= seg; i++) {
    const a = startAngleRad + ((endAngleRad - startAngleRad) * i) / seg;
    pts.push([cx + Math.sin(a) * r, cz + Math.cos(a) * r]);
  }
  return pts;
}

/**
 * Joins multiple positioned/rotated/scaled `BufferGeometry` parts into one
 * merged `BufferGeometry` tracked under `"scene"` scope in `resources`.
 *
 * Enforces clean grounding (`y >= minY`, default `0`) and optionally applies a
 * tiny micro-separation per stacked part to avoid coplanar z-fighting.
 */
export function joinGeometries(
  parts: readonly GeometryJoinPart[],
  resources: IResourceManager,
  options: JoinGeometriesOptions = {}
): THREE.BufferGeometry {
  if (parts.length === 0) {
    return resources.track(new THREE.BufferGeometry(), "scene");
  }

  const groundToZero = options.groundToZero ?? true;
  const minY = options.minY ?? 0;
  const layerSeparation = options.layerSeparation ?? 0;

  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  const prepared: THREE.BufferGeometry[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;

    const baseClone = part.geometry.index
      ? part.geometry.toNonIndexed()
      : part.geometry.clone();

    const p = part.position ?? [0, 0, 0];
    const r = part.rotation ?? [0, 0, 0];
    const s = part.scale ?? [1, 1, 1];

    pos.set(p[0], p[1] + i * layerSeparation, p[2]);
    euler.set(r[0], r[1], r[2]);
    quat.setFromEuler(euler);
    scale.set(s[0], s[1], s[2]);
    matrix.compose(pos, quat, scale);

    baseClone.applyMatrix4(matrix);
    prepared.push(baseClone);
  }

  const merged = mergeGeometries(prepared, false);
  for (const temp of prepared) {
    temp.dispose();
  }

  if (!merged) {
    return resources.track(new THREE.BufferGeometry(), "scene");
  }

  if (groundToZero) {
    merged.computeBoundingBox();
    const bbox = merged.boundingBox;
    if (bbox && bbox.min.y < minY) {
      merged.translate(0, minY - bbox.min.y, 0);
      merged.computeBoundingBox();
    }
  }

  merged.computeBoundingSphere();
  return resources.track(merged, "scene");
}

/**
 * Scene-scoped cache of normalized unit geometries, quantized parameterized
 * geometries, deduplicated `EdgesGeometry` crease lines, and `InkMaterialLibrary`
 * materials.
 *
 * Non-shell internal parts and shared edges reuse cached instances cleanly.
 * Outer casings that participate in per-primitive X-Ray obtain isolated cloned
 * shell materials via `createShellMaterial(...)`.
 */
export class PrimitiveAssetCache {
  public readonly resources: IResourceManager;
  public readonly materials: InkMaterialLibrary;
  public readonly edgeMaterial: THREE.LineBasicMaterial;
  public readonly outlineMaterial: THREE.ShaderMaterial;
  public readonly selectionEdgeMaterial: THREE.LineBasicMaterial;
  public readonly healthMaterials: Readonly<
    Record<PrimitiveHealthState, THREE.MeshToonMaterial>
  >;

  private readonly ownsMaterialLibrary: boolean;
  private readonly geometryCache = new Map<string, THREE.BufferGeometry>();
  private readonly infraDetailCache = new Map<string, BuiltInfraDetail>();
  private readonly edgeCache = new WeakMap<
    THREE.BufferGeometry,
    Map<number, THREE.EdgesGeometry>
  >();
  private readonly portMaterials: Record<PortDirection, THREE.MeshToonMaterial>;

  private unitBox: THREE.BufferGeometry | null = null;
  private unitCylinder: THREE.BufferGeometry | null = null;
  private unitRing: THREE.BufferGeometry | null = null;
  private unitSphere: THREE.BufferGeometry | null = null;

  constructor(
    resources: IResourceManager,
    options: PrimitiveAssetCacheOptions = {}
  ) {
    this.resources = resources;
    this.ownsMaterialLibrary = !options.materials;
    this.materials =
      options.materials ?? new InkMaterialLibrary(resources, "scene");

    this.edgeMaterial =
      options.edgeMaterial ?? createEdgeLineMaterial(resources, INK_HEX, 0.85);

    this.outlineMaterial =
      options.outlineMaterial ??
      createOutlineMaterial(resources, {
        inkColor: INK_HEX,
        strokePx: options.outlineStrokePx ?? 1.35,
      });

    this.selectionEdgeMaterial = resources.track(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(SELECTION_HIGHLIGHT_HEX),
        transparent: true,
        opacity: 0.95,
      }),
      "scene"
    );

    this.healthMaterials = {
      healthy: this.materials.createInkMaterial({ palette: "accentEmerald" }),
      degraded: this.materials.createInkMaterial({ palette: "accentAmber" }),
      offline: this.materials.createInkMaterial({ palette: "accentRed" }),
      recovering: this.materials.createInkMaterial({ palette: "accentBlue" }),
    };

    this.portMaterials = {
      input: this.materials.getToonMaterial("accentBlue"),
      output: this.materials.getToonMaterial("copper"),
      bidirectional: this.materials.getToonMaterial("accentEmerald"),
    };
  }

  public getUnitBox(): THREE.BufferGeometry {
    if (!this.unitBox) {
      this.unitBox = this.resources.track(
        new THREE.BoxGeometry(1, 1, 1),
        "scene"
      );
    }
    return this.unitBox;
  }

  public getUnitCylinder(): THREE.BufferGeometry {
    if (!this.unitCylinder) {
      this.unitCylinder = this.resources.track(
        new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
        "scene"
      );
    }
    return this.unitCylinder;
  }

  public getUnitRing(): THREE.BufferGeometry {
    if (!this.unitRing) {
      this.unitRing = this.resources.track(
        new THREE.TorusGeometry(0.5, 0.08, 10, 28),
        "scene"
      );
    }
    return this.unitRing;
  }

  public getUnitSphere(): THREE.BufferGeometry {
    if (!this.unitSphere) {
      this.unitSphere = this.resources.track(
        new THREE.SphereGeometry(0.5, 16, 12),
        "scene"
      );
    }
    return this.unitSphere;
  }

  public getBoxGeometry(
    width: number,
    height: number,
    depth: number
  ): THREE.BufferGeometry {
    const w = Math.max(0.01, width);
    const h = Math.max(0.01, height);
    const d = Math.max(0.01, depth);
    const key = `box:${quantize(w)}:${quantize(h)}:${quantize(d)}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const geometry = this.resources.track(
      new THREE.BoxGeometry(w, h, d),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  public getCylinderGeometry(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    radialSegments = 20
  ): THREE.BufferGeometry {
    const rt = Math.max(0.005, radiusTop);
    const rb = Math.max(0.005, radiusBottom);
    const h = Math.max(0.01, height);
    const seg = quantizeInt(radialSegments, 20);
    const key = `cyl:${quantize(rt)}:${quantize(rb)}:${quantize(h)}:${seg}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const geometry = this.resources.track(
      new THREE.CylinderGeometry(rt, rb, h, seg),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  public getTorusGeometry(
    radius: number,
    tube: number,
    tubularSegments = 28,
    radialSegments = 10
  ): THREE.BufferGeometry {
    const r = Math.max(0.02, radius);
    const t = Math.max(0.005, tube);
    const seg = quantizeInt(tubularSegments, 28);
    const radSeg = quantizeInt(radialSegments, 10);
    const key = `torus:${quantize(r)}:${quantize(t)}:${seg}:${radSeg}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const geometry = this.resources.track(
      new THREE.TorusGeometry(r, t, radSeg, seg),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  public getSphereGeometry(
    radius: number,
    widthSegments = 16,
    heightSegments = 12
  ): THREE.BufferGeometry {
    const r = Math.max(0.01, radius);
    const ws = quantizeInt(widthSegments, 16);
    const hs = quantizeInt(heightSegments, 12);
    const key = `sphere:${quantize(r)}:${ws}:${hs}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const geometry = this.resources.track(
      new THREE.SphereGeometry(r, ws, hs),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  /**
   * Rounded-rectangle extruded & beveled architectural chassis geometry centered
   * around the origin like `BoxGeometry`. Cached by quantized dimensions and
   * tracked in `"scene"` scope.
   */
  public getBeveledBoxGeometry(
    width: number,
    height: number,
    depth: number,
    bevelSize = 0.03,
    bevelSegments = 2
  ): THREE.BufferGeometry {
    const w = Math.max(0.02, width);
    const h = Math.max(0.02, height);
    const d = Math.max(0.02, depth);
    const bevel = Math.min(
      Math.max(0.002, bevelSize),
      w * 0.22,
      h * 0.22,
      d * 0.22
    );
    const segs = quantizeInt(bevelSegments, 2, 1);
    const key = `bevel-box:${quantize(w)}:${quantize(h)}:${quantize(d)}:${quantize(bevel)}:${segs}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const halfX = w * 0.5 - bevel;
    const halfZ = d * 0.5 - bevel;
    const shape = createRoundedRectShape(halfX, halfZ, bevel);
    const extrudeDepth = Math.max(0.002, h - 2 * bevel);

    const raw = new THREE.ExtrudeGeometry(shape, {
      depth: extrudeDepth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: segs,
      curveSegments: Math.max(2, segs + 1),
    });
    raw.rotateX(-Math.PI / 2);
    raw.center();
    raw.computeVertexNormals();

    const geometry = this.resources.track(
      sanitizeProceduralGeometry(raw),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  /**
   * Multi-ring lathed cylinder with crisp 45-degree chamfered top/bottom rims
   * centered around the origin, giving storage platters, databases, and caches
   * precision hardware silhouettes.
   */
  public getChamferedCylinderGeometry(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    radialSegments = 24,
    chamfer = 0.025
  ): THREE.BufferGeometry {
    const rt = Math.max(0.01, radiusTop);
    const rb = Math.max(0.01, radiusBottom);
    const h = Math.max(0.02, height);
    const seg = quantizeInt(radialSegments, 24, 6);
    const c = Math.min(
      Math.max(0.002, chamfer),
      rt * 0.35,
      rb * 0.35,
      h * 0.35
    );
    const key = `chamfer-cyl:${quantize(rt)}:${quantize(rb)}:${quantize(h)}:${seg}:${quantize(c)}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const halfH = h * 0.5;
    const lathePoints = [
      new THREE.Vector2(0.001, -halfH),
      new THREE.Vector2(rb - c, -halfH),
      new THREE.Vector2(rb, -halfH + c),
      new THREE.Vector2(rt, halfH - c),
      new THREE.Vector2(rt - c, halfH),
      new THREE.Vector2(0.001, halfH),
    ];

    const lathe = new THREE.LatheGeometry(lathePoints, seg);
    const creased = toCreasedNormals(lathe, THREE.MathUtils.degToRad(32));
    lathe.dispose();

    const geometry = this.resources.track(
      sanitizeProceduralGeometry(creased),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  /**
   * Procedural lathe geometry from `[radius, y]` profile pairs with pole clamping
   * (`r >= 0.001`) and consecutive-point deduplication so zero degenerate
   * triangles or zero-length normals are produced.
   * Adapted from `open-3d-skills` (`lathe`).
   */
  public getLatheGeometry(
    points: readonly (readonly [number, number])[],
    segments = 24,
    cacheKey?: string
  ): THREE.BufferGeometry {
    const seg = quantizeInt(segments, 24, 3);
    const clean: [number, number][] = [];
    for (const pt of points) {
      if (!pt) continue;
      const r = Math.max(0.001, Number.isFinite(pt[0]) ? pt[0] : 0.001);
      const y = Number.isFinite(pt[1]) ? pt[1] : 0;
      const prev = clean[clean.length - 1];
      if (!prev || Math.hypot(r - prev[0], y - prev[1]) >= 1e-5) {
        clean.push([r, y]);
      }
    }

    if (clean.length < 2) {
      clean.length = 0;
      clean.push([0.001, -0.5], [0.5, -0.5], [0.5, 0.5], [0.001, 0.5]);
    }

    const sig =
      cacheKey ??
      clean.map(([r, y]) => `${quantize(r)},${quantize(y)}`).join(";");
    const key = `lathe:${sig}:${seg}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const vec2 = clean.map(([r, y]) => new THREE.Vector2(r, y));
    const raw = new THREE.LatheGeometry(vec2, seg);
    raw.computeVertexNormals();

    const geometry = this.resources.track(
      sanitizeProceduralGeometry(raw),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  /**
   * Sweeps a 2D `[offset, height]` profile along an XZ polyline path with mitred
   * corners and planar UVs. Adapted from `open-3d-skills` (`sweep`).
   */
  public getSweptProfileGeometry(
    profile: readonly (readonly [number, number])[],
    path: readonly (readonly [number, number])[],
    closed = false,
    cacheKey?: string,
    options: SweepProfileOptions = {}
  ): THREE.BufferGeometry {
    const cleanProfile: [number, number][] = [];
    for (const pt of profile) {
      if (!pt) continue;
      const o = Number.isFinite(pt[0]) ? pt[0] : 0;
      const h = Number.isFinite(pt[1]) ? pt[1] : 0;
      const prev = cleanProfile[cleanProfile.length - 1];
      if (!prev || Math.hypot(o - prev[0], h - prev[1]) >= 1e-5) {
        cleanProfile.push([o, h]);
      }
    }

    const cleanPath: [number, number][] = [];
    for (const pt of path) {
      if (!pt) continue;
      const px = Number.isFinite(pt[0]) ? pt[0] : 0;
      const pz = Number.isFinite(pt[1]) ? pt[1] : 0;
      const prev = cleanPath[cleanPath.length - 1];
      if (!prev || Math.hypot(px - prev[0], pz - prev[1]) >= 1e-5) {
        cleanPath.push([px, pz]);
      }
    }
    if (closed && cleanPath.length > 2) {
      const first = cleanPath[0]!;
      const last = cleanPath[cleanPath.length - 1]!;
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-5) {
        cleanPath.pop();
      }
    }

    const yOffset = Number.isFinite(options.y) ? (options.y as number) : 0;
    const uvScale = Math.max(0.01, options.uvScale ?? 4);
    const requestedSide = options.side ?? 1;

    const minPathPts = closed ? 3 : 2;
    if (cleanProfile.length < 2 || cleanPath.length < minPathPts) {
      return this.getBoxGeometry(0.05, 0.05, 0.05);
    }

    const profileSig = cleanProfile
      .map(([o, h]) => `${quantize(o)},${quantize(h)}`)
      .join(";");
    const pathSig = cleanPath
      .map(([x, z]) => `${quantize(x)},${quantize(z)}`)
      .join(";");
    const key = cacheKey
      ? `sweep:${cacheKey}:${closed ? 1 : 0}:${quantize(yOffset)}:${requestedSide}`
      : `sweep:${profileSig}|${pathSig}|${closed ? 1 : 0}:${quantize(yOffset)}:${requestedSide}`;

    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const n = cleanPath.length;
    let s: number = requestedSide;
    if (closed) {
      let signedArea = 0;
      for (let i = 0; i < n; i++) {
        const [x0, z0] = cleanPath[i]!;
        const [x1, z1] = cleanPath[(i + 1) % n]!;
        signedArea += x0 * z1 - x1 * z0;
      }
      s = signedArea > 0 ? -1 : 1;
    }

    const dirs: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const prev = closed
        ? cleanPath[(i - 1 + n) % n]!
        : cleanPath[Math.max(i - 1, 0)]!;
      const next = closed
        ? cleanPath[(i + 1) % n]!
        : cleanPath[Math.min(i + 1, n - 1)]!;
      const cur = cleanPath[i]!;

      const d0 = norm2(cur[0] - prev[0], cur[1] - prev[1]);
      const d1 = norm2(next[0] - cur[0], next[1] - cur[1]);
      const a = i === 0 && !closed ? d1 : d0;
      const b = i === n - 1 && !closed ? d0 : d1;

      const n0: [number, number] = [-a[1] * s, a[0] * s];
      const n1: [number, number] = [-b[1] * s, b[0] * s];
      const m = norm2(n0[0] + n1[0], n0[1] + n1[1]);
      const k = 1 / Math.max(m[0] * n1[0] + m[1] * n1[1], 0.3);
      dirs.push([m[0] * k, m[1] * k]);
    }

    const pos: number[] = [];
    const idx: number[] = [];
    const rings = closed ? n + 1 : n;

    for (let k = 0; k < cleanProfile.length - 1; k++) {
      const base = pos.length / 3;
      const p0 = cleanProfile[k]!;
      const p1 = cleanProfile[k + 1]!;
      for (let r = 0; r < rings; r++) {
        const i = r % n;
        const [px, pz] = cleanPath[i]!;
        const [dx, dz] = dirs[i]!;
        pos.push(px + dx * p0[0], yOffset + p0[1], pz + dz * p0[0]);
        pos.push(px + dx * p1[0], yOffset + p1[1], pz + dz * p1[0]);
      }
      for (let r = 0; r < rings - 1; r++) {
        const a = base + r * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        if (s > 0) {
          idx.push(a, c, b, b, c, d);
        } else {
          idx.push(a, b, c, b, d, c);
        }
      }
    }

    const raw = new THREE.BufferGeometry();
    raw.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    raw.setIndex(idx);
    raw.computeVertexNormals();
    const uv: number[] = [];
    for (let i = 0; i < pos.length; i += 3) {
      uv.push(
        (pos[i]! + pos[i + 2]!) / uvScale,
        pos[i + 1]! / uvScale
      );
    }
    raw.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));

    const geometry = this.resources.track(
      sanitizeProceduralGeometry(raw),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  /**
   * Precision rounded rack frame / bezel geometry centered around the origin
   * with an inner cutout of wall `thickness`.
   */
  public getRoundedFrameGeometry(
    width: number,
    height: number,
    depth: number,
    thickness: number
  ): THREE.BufferGeometry {
    const w = Math.max(0.06, width);
    const h = Math.max(0.06, height);
    const d = Math.max(0.02, depth);
    const t = Math.min(Math.max(0.008, thickness), w * 0.35, h * 0.35);
    const key = `rounded-frame:${quantize(w)}:${quantize(h)}:${quantize(d)}:${quantize(t)}`;
    const existing = this.geometryCache.get(key);
    if (existing) {
      return existing;
    }

    const bevel = Math.min(t * 0.12, d * 0.18, 0.015);
    const ow = w * 0.5 - bevel;
    const oh = h * 0.5 - bevel;
    const iw = w * 0.5 - t + bevel;
    const ih = h * 0.5 - t + bevel;
    const rOut = Math.min(t * 0.45, ow * 0.35, oh * 0.35);
    const rIn = Math.min(t * 0.2, iw * 0.35, ih * 0.35);

    const shape = createRoundedRectShape(ow, oh, rOut);
    shape.holes.push(createRoundedRectHoleCW(iw, ih, rIn));

    const extrudeDepth = Math.max(0.004, d - 2 * bevel);
    const raw = new THREE.ExtrudeGeometry(shape, {
      depth: extrudeDepth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 4,
    });
    raw.center();
    raw.computeVertexNormals();

    const geometry = this.resources.track(
      sanitizeProceduralGeometry(raw),
      "scene"
    );
    this.geometryCache.set(key, geometry);
    return geometry;
  }

  public getEdgesGeometry(
    geometry: THREE.BufferGeometry,
    thresholdDeg = DEFAULT_EDGE_THRESHOLD_DEG
  ): THREE.EdgesGeometry {
    let byThreshold = this.edgeCache.get(geometry);
    if (!byThreshold) {
      byThreshold = new Map<number, THREE.EdgesGeometry>();
      this.edgeCache.set(geometry, byThreshold);
    }

    const existing = byThreshold.get(thresholdDeg);
    if (existing) {
      return existing;
    }

    const edges = this.resources.track(
      new THREE.EdgesGeometry(geometry, thresholdDeg),
      "scene"
    );
    byThreshold.set(thresholdDeg, edges);
    return edges;
  }

  /**
   * Builds a single merged `BufferGeometry` of crease edges across repeated
   * offsets so instanced parts draw all ink edges in one `LineSegments` call.
   */
  public createMergedEdgesForInstances(
    baseEdges: THREE.EdgesGeometry,
    transforms: readonly {
      readonly position: readonly [number, number, number];
      readonly rotation?: readonly [number, number, number];
      readonly scale?: readonly [number, number, number];
    }[]
  ): THREE.BufferGeometry {
    const parts: GeometryJoinPart[] = transforms.map((t) => ({
      geometry: baseEdges,
      position: t.position,
      rotation: t.rotation,
      scale: t.scale,
    }));
    return joinGeometries(parts, this.resources, {
      groundToZero: false,
      layerSeparation: 0,
    });
  }

  public getToonMaterial(palette: InkPaletteColor): THREE.MeshToonMaterial {
    return this.materials.getToonMaterial(palette);
  }

  /**
   * Creates an isolated per-primitive shell material clone tracked in `"scene"`
   * scope so X-Ray opacity/depthWrite toggles on one primitive never bleed onto
   * other primitives or shared non-shell components.
   */
  public createShellMaterial(
    palette: InkPaletteColor,
    opacity = 1
  ): THREE.MeshToonMaterial {
    const transparent = opacity < 1;
    const material = this.materials.createInkMaterial({
      palette,
      opacity,
      transparent,
    });
    material.userData.baseOpacity = opacity;
    material.userData.baseTransparent = transparent;
    material.userData.baseDepthWrite = !transparent;
    return material;
  }

  public getHealthMaterial(
    health: PrimitiveHealthState
  ): THREE.MeshToonMaterial {
    return this.healthMaterials[health];
  }

  public getPortMaterial(direction: PortDirection): THREE.MeshToonMaterial {
    return this.portMaterials[direction];
  }

  /**
   * Returns the cached merged infrastructure-detail geometry for `key`,
   * building it once with `factory`. Identical primitives (same type and
   * dimensions) share one GPU buffer.
   */
  public getInfraDetail(
    key: string,
    factory: () => BuiltInfraDetail
  ): BuiltInfraDetail {
    const existing = this.infraDetailCache.get(key);
    if (existing) {
      return existing;
    }
    const built = factory();
    this.infraDetailCache.set(key, built);
    return built;
  }

  public getGeometryCacheKeyCount(): number {
    return this.geometryCache.size;
  }

  public dispose(): void {
    this.geometryCache.clear();
    this.infraDetailCache.clear();
    this.unitBox = null;
    this.unitCylinder = null;
    this.unitRing = null;
    this.unitSphere = null;
    if (this.ownsMaterialLibrary) {
      this.materials.dispose();
    }
  }
}
