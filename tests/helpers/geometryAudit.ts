/**
 * Geometry Quality & Spatial Footprint Audit Helpers for ArchVerse Phase 4.
 *
 * Adapted from `Threejs-Awesome-Graphics-Agent-Skills`
 * (`skills/threejs-procedural-geometry/references/geometry-quality-kit/geometry-audit.js`,
 * MIT License):
 * - Validates non-empty position attributes and finite vertex coordinates (no NaN/Infinity).
 * - Counts degenerate triangles (zero/near-zero cross-product area) and zero-length normals.
 * - Verifies world-space grounding (`minY >= -0.01`).
 * - Detects pairwise XZ footprint overlaps across instantiated `PrimitiveInstance` nodes.
 */

import * as THREE from "three";
import type { PrimitiveInstance } from "@/engine/primitives/primitiveTypes";

export const DEFAULT_GROUNDING_TOLERANCE = -0.01;
export const DEFAULT_DEGENERATE_CROSS_EPSILON = 1e-9;
export const DEFAULT_ZERO_NORMAL_EPSILON = 1e-6;
export const DEFAULT_FOOTPRINT_EPSILON = 1e-4;

export interface GeometryAuditOptions {
  readonly groundingMinY?: number;
  readonly degenerateCrossEpsilon?: number;
  readonly zeroNormalEpsilon?: number;
}

export interface MeshGeometryAuditEntry {
  readonly name: string;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly nonFinitePositions: number;
  readonly nonFiniteNormals: number;
  readonly degenerateTriangles: number;
  readonly zeroLengthNormals: number;
  readonly minY: number;
  readonly maxY: number;
  readonly issues: readonly string[];
}

export interface GeometryAuditResult {
  readonly passed: boolean;
  readonly meshCount: number;
  readonly totalVertices: number;
  readonly totalTriangles: number;
  readonly emptyPositionMeshes: number;
  readonly nonFiniteVertices: number;
  readonly nonFiniteNormals: number;
  readonly degenerateTriangles: number;
  readonly zeroLengthNormals: number;
  readonly minY: number;
  readonly maxY: number;
  readonly grounded: boolean;
  readonly meshes: readonly MeshGeometryAuditEntry[];
  readonly issues: readonly string[];
}

export interface FootprintBounds {
  readonly primitiveId: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface FootprintOverlap {
  readonly primitiveAId: string;
  readonly primitiveBId: string;
  readonly overlapX: number;
  readonly overlapZ: number;
}

export interface FootprintAuditResult {
  readonly ok: boolean;
  readonly footprints: readonly FootprintBounds[];
  readonly overlaps: readonly FootprintOverlap[];
}

function readVec3(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  index: number,
  out: THREE.Vector3
): void {
  out.set(attr.getX(index), attr.getY(index), attr.getZ(index));
}

function isFiniteVec3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/**
 * Audits every `THREE.Mesh` within `root` for finite position/normal buffers,
 * non-empty triangle topology, degenerate triangles, zero-length normals, and
 * clean world-space grounding (`minY >= -0.01`).
 */
export function auditMeshGeometry(
  root: THREE.Object3D,
  options: GeometryAuditOptions = {}
): GeometryAuditResult {
  const groundingMinY = options.groundingMinY ?? DEFAULT_GROUNDING_TOLERANCE;
  const degenerateEps =
    options.degenerateCrossEpsilon ?? DEFAULT_DEGENERATE_CROSS_EPSILON;
  const zeroNormalEps =
    options.zeroNormalEpsilon ?? DEFAULT_ZERO_NORMAL_EPSILON;

  root.updateMatrixWorld(true);

  const meshEntries: MeshGeometryAuditEntry[] = [];
  const issues: string[] = [];

  let totalVertices = 0;
  let totalTriangles = 0;
  let emptyPositionMeshes = 0;
  let nonFiniteVertices = 0;
  let nonFiniteNormalsTotal = 0;
  let degenerateTrianglesTotal = 0;
  let zeroLengthNormalsTotal = 0;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();
  const normalVec = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) {
      return;
    }

    const meshName = obj.name || obj.uuid;
    const meshIssues: string[] = [];
    const geometry = obj.geometry;

    if (!(geometry instanceof THREE.BufferGeometry)) {
      emptyPositionMeshes += 1;
      const msg = `Mesh "${meshName}" has no BufferGeometry.`;
      meshIssues.push(msg);
      issues.push(msg);
      meshEntries.push({
        name: meshName,
        vertexCount: 0,
        triangleCount: 0,
        nonFinitePositions: 0,
        nonFiniteNormals: 0,
        degenerateTriangles: 0,
        zeroLengthNormals: 0,
        minY: Number.NaN,
        maxY: Number.NaN,
        issues: meshIssues,
      });
      return;
    }

    const posAttr = geometry.getAttribute("position");
    if (!posAttr || posAttr.count === 0) {
      emptyPositionMeshes += 1;
      const msg = `Mesh "${meshName}" has an empty or missing position attribute.`;
      meshIssues.push(msg);
      issues.push(msg);
      meshEntries.push({
        name: meshName,
        vertexCount: 0,
        triangleCount: 0,
        nonFinitePositions: 0,
        nonFiniteNormals: 0,
        degenerateTriangles: 0,
        zeroLengthNormals: 0,
        minY: Number.NaN,
        maxY: Number.NaN,
        issues: meshIssues,
      });
      return;
    }

    totalVertices += posAttr.count;
    let meshNonFinitePositions = 0;

    for (let i = 0; i < posAttr.count; i++) {
      readVec3(posAttr, i, vA);
      if (!isFiniteVec3(vA)) {
        meshNonFinitePositions += 1;
      }
    }
    if (meshNonFinitePositions > 0) {
      nonFiniteVertices += meshNonFinitePositions;
      const msg = `Mesh "${meshName}" has ${meshNonFinitePositions} non-finite vertex position(s).`;
      meshIssues.push(msg);
      issues.push(msg);
    }

    let meshNonFiniteNormals = 0;
    let meshZeroNormals = 0;
    const normalAttr = geometry.getAttribute("normal");
    if (normalAttr) {
      for (let i = 0; i < normalAttr.count; i++) {
        readVec3(normalAttr, i, normalVec);
        if (!isFiniteVec3(normalVec)) {
          meshNonFiniteNormals += 1;
        } else if (normalVec.length() <= zeroNormalEps) {
          meshZeroNormals += 1;
        }
      }
    }

    if (meshNonFiniteNormals > 0) {
      nonFiniteNormalsTotal += meshNonFiniteNormals;
      const msg = `Mesh "${meshName}" has ${meshNonFiniteNormals} non-finite normal(s).`;
      meshIssues.push(msg);
      issues.push(msg);
    }

    if (meshZeroNormals > 0) {
      zeroLengthNormalsTotal += meshZeroNormals;
      const msg = `Mesh "${meshName}" has ${meshZeroNormals} zero-length normal(s).`;
      meshIssues.push(msg);
      issues.push(msg);
    }

    const indexAttr = geometry.getIndex();
    const triangleCount = indexAttr
      ? Math.floor(indexAttr.count / 3)
      : Math.floor(posAttr.count / 3);
    totalTriangles += triangleCount;

    let meshDegenerate = 0;
    if (triangleCount === 0) {
      const msg = `Mesh "${meshName}" has zero triangles.`;
      meshIssues.push(msg);
      issues.push(msg);
    } else {
      for (let t = 0; t < triangleCount; t++) {
        const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
        const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

        readVec3(posAttr, i0, vA);
        readVec3(posAttr, i1, vB);
        readVec3(posAttr, i2, vC);

        if (!isFiniteVec3(vA) || !isFiniteVec3(vB) || !isFiniteVec3(vC)) {
          meshDegenerate += 1;
          continue;
        }

        ab.subVectors(vB, vA);
        ac.subVectors(vC, vA);
        cross.crossVectors(ab, ac);
        if (cross.length() <= degenerateEps) {
          meshDegenerate += 1;
        }
      }
    }

    if (meshDegenerate > 0) {
      degenerateTrianglesTotal += meshDegenerate;
      const msg = `Mesh "${meshName}" has ${meshDegenerate} degenerate triangle(s).`;
      meshIssues.push(msg);
      issues.push(msg);
    }

    const meshWorldBox = new THREE.Box3().setFromObject(obj);
    if (
      !Number.isFinite(meshWorldBox.min.y) ||
      meshWorldBox.min.y < groundingMinY
    ) {
      const msg = `Mesh "${meshName}" violates grounding minY=${meshWorldBox.min.y.toFixed(4)} (< ${groundingMinY}).`;
      meshIssues.push(msg);
      issues.push(msg);
    }

    meshEntries.push({
      name: meshName,
      vertexCount: posAttr.count,
      triangleCount,
      nonFinitePositions: meshNonFinitePositions,
      nonFiniteNormals: meshNonFiniteNormals,
      degenerateTriangles: meshDegenerate,
      zeroLengthNormals: meshZeroNormals,
      minY: meshWorldBox.min.y,
      maxY: meshWorldBox.max.y,
      issues: meshIssues,
    });
  });

  if (meshEntries.length === 0) {
    issues.push("No THREE.Mesh instances found in audited Object3D.");
  }

  const rootWorldBox = new THREE.Box3().setFromObject(root);
  const minY = rootWorldBox.min.y;
  const maxY = rootWorldBox.max.y;
  const grounded = Number.isFinite(minY) && minY >= groundingMinY;

  if (!grounded) {
    issues.push(
      `Root Object3D violates grounding minY=${String(minY)} (< ${groundingMinY}).`
    );
  }

  return {
    passed:
      meshEntries.length > 0 &&
      emptyPositionMeshes === 0 &&
      nonFiniteVertices === 0 &&
      nonFiniteNormalsTotal === 0 &&
      degenerateTrianglesTotal === 0 &&
      zeroLengthNormalsTotal === 0 &&
      grounded &&
      issues.length === 0,
    meshCount: meshEntries.length,
    totalVertices,
    totalTriangles,
    emptyPositionMeshes,
    nonFiniteVertices,
    nonFiniteNormals: nonFiniteNormalsTotal,
    degenerateTriangles: degenerateTrianglesTotal,
    zeroLengthNormals: zeroLengthNormalsTotal,
    minY,
    maxY,
    grounded,
    meshes: meshEntries,
    issues,
  };
}

/**
 * Checks pairwise XZ footprint overlap across an array of `PrimitiveInstance`
 * nodes using each primitive's `"footprint-pad"` object (or root fallback).
 */
export function auditPrimitiveFootprints(
  primitives: readonly PrimitiveInstance[],
  options: { readonly epsilon?: number } = {}
): FootprintAuditResult {
  const epsilon = options.epsilon ?? DEFAULT_FOOTPRINT_EPSILON;
  const footprints: FootprintBounds[] = [];

  for (const primitive of primitives) {
    primitive.root.updateMatrixWorld(true);
    const pad =
      primitive.root.getObjectByName("footprint-pad") ?? primitive.root;
    const box = new THREE.Box3().setFromObject(pad);
    footprints.push({
      primitiveId: primitive.id,
      minX: box.min.x,
      maxX: box.max.x,
      minZ: box.min.z,
      maxZ: box.max.z,
    });
  }

  const overlaps: FootprintOverlap[] = [];
  for (let i = 0; i < footprints.length; i++) {
    const a = footprints[i];
    if (!a) continue;

    for (let j = i + 1; j < footprints.length; j++) {
      const b = footprints[j];
      if (!b) continue;

      const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      const overlapZ = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
      if (overlapX > epsilon && overlapZ > epsilon) {
        overlaps.push({
          primitiveAId: a.primitiveId,
          primitiveBId: b.primitiveId,
          overlapX,
          overlapZ,
        });
      }
    }
  }

  return {
    ok: overlaps.length === 0,
    footprints,
    overlaps,
  };
}
