import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { IResourceManager } from "@/engine/core/engineTypes";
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

function quantize(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return (Math.round(safe * 1000) / 1000).toFixed(3);
}

function quantizeInt(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value < 3) {
    return fallback;
  }
  return Math.round(value);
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

  public getGeometryCacheKeyCount(): number {
    return this.geometryCache.size;
  }

  public dispose(): void {
    this.geometryCache.clear();
    this.unitBox = null;
    this.unitCylinder = null;
    this.unitRing = null;
    this.unitSphere = null;
    if (this.ownsMaterialLibrary) {
      this.materials.dispose();
    }
  }
}
