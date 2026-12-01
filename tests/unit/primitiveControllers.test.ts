import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  ExplodeController,
  computeStagedProgress,
} from "@/engine/primitives/explodeController";
import { XrayController } from "@/engine/primitives/xrayController";
import type { PrimitiveInstance } from "@/engine/primitives/primitiveTypes";

function makeMockPrimitive(id: string): {
  primitive: PrimitiveInstance;
  sharedMat: THREE.MeshToonMaterial;
  shellMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  shellEdges: THREE.LineSegments;
  coreEdges: THREE.LineSegments;
  casingGroup: THREE.Group;
  coreGroup: THREE.Group;
} {
  const root = new THREE.Group();
  root.position.set(2, 0, -1);

  const sharedMat = new THREE.MeshToonMaterial({
    color: 0xc3ccd8,
    opacity: 1,
    transparent: false,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const edgeGeo = new THREE.EdgesGeometry(boxGeo, 30);
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x161b26,
    transparent: true,
    opacity: 0.85,
  });

  const casingGroup = new THREE.Group();
  casingGroup.position.set(0, 0.5, 0);
  const shellMesh = new THREE.Mesh(boxGeo, sharedMat);
  const shellEdges = new THREE.LineSegments(edgeGeo, edgeMat);
  casingGroup.add(shellMesh, shellEdges);

  const coreGroup = new THREE.Group();
  coreGroup.position.set(0, 0.25, 0);
  const coreMesh = new THREE.Mesh(boxGeo, sharedMat);
  const coreEdges = new THREE.LineSegments(edgeGeo, edgeMat);
  coreGroup.add(coreMesh, coreEdges);

  root.add(casingGroup, coreGroup);

  const primitive: PrimitiveInstance = {
    id,
    type: "ServiceNode",
    category: "compute",
    displayName: `Service ${id}`,
    config: {
      id,
      type: "ServiceNode",
      displayName: `Service ${id}`,
      position: [2, 0, -1],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
    dimensions: { width: 1, height: 1, depth: 1 },
    metadata: {
      architecturalPurpose: "Test",
      domainTags: ["compute"],
    },
    root,
    ports: [],
    internalParts: [
      {
        partId: "casing",
        label: "Outer Casing",
        role: "casing",
        object: casingGroup,
        restPosition: new THREE.Vector3(0, 0.5, 0),
        explodedOffset: new THREE.Vector3(0, 2, 0),
        stage: 0,
      },
      {
        partId: "core",
        label: "Runtime Core",
        role: "core",
        object: coreGroup,
        restPosition: new THREE.Vector3(0, 0.25, 0),
        explodedOffset: new THREE.Vector3(0, 0.75, 0),
        stage: 1,
      },
    ],
    xrayShellMeshes: [shellMesh],
    hasInternalAssembly: true,
    xrayConfig: {
      shellOpacity: 0.16,
      preserveOutlines: true,
    },
    getWorldPortPosition: () => null,
    getWorldPortNormal: () => null,
    getWorldAnchor: () => root.position.clone(),
    dispose: () => {},
  };

  return {
    primitive,
    sharedMat,
    shellMesh,
    coreMesh,
    shellEdges,
    coreEdges,
    casingGroup,
    coreGroup,
  };
}

describe("computeStagedProgress", () => {
  it("returns exact 0 at <=0 and exact 1 at >=1", () => {
    for (const total of [1, 2, 3, 5, 6]) {
      for (let s = 0; s < total; s++) {
        expect(computeStagedProgress(0, s, total)).toBe(0);
        expect(computeStagedProgress(-0.5, s, total)).toBe(0);
        expect(computeStagedProgress(Number.NaN, s, total)).toBe(0);
        expect(computeStagedProgress(1, s, total)).toBe(1);
        expect(computeStagedProgress(1.5, s, total)).toBe(1);
      }
    }
  });

  it("leads earlier stages before later stages with overlapping windows", () => {
    const p0 = computeStagedProgress(0.4, 0, 3);
    const p1 = computeStagedProgress(0.4, 1, 3);
    const p2 = computeStagedProgress(0.4, 2, 3);
    expect(p0).toBeGreaterThan(p1);
    expect(p1).toBeGreaterThan(p2);
    expect(p2).toBe(0);
  });
});

describe("ExplodeController", () => {
  it("deterministically handles assembly & per-primitive explosion and reset", () => {
    const a = makeMockPrimitive("a");
    const b = makeMockPrimitive("b");
    const ctrl = new ExplodeController([a.primitive, b.primitive]);

    ctrl.setExplodeProgress(0.45);
    const snapCasingY = a.casingGroup.position.y;
    const snapCoreY = a.coreGroup.position.y;

    ctrl.setExplodeProgress(1);
    expect(a.casingGroup.position.y).toBe(2.5);
    expect(a.coreGroup.position.y).toBe(1);

    ctrl.setExplodeProgress(0.45);
    expect(a.casingGroup.position.y).toBe(snapCasingY);
    expect(a.coreGroup.position.y).toBe(snapCoreY);

    ctrl.setPrimitiveExplodeProgress("b", 0);
    expect(ctrl.getExplodeProgress("b")).toBe(0);
    expect(ctrl.getExplodeProgress("a")).toBe(0.45);
    expect(ctrl.getExplodeProgress()).toBe(0.45);
    expect(b.casingGroup.position.y).toBe(0.5);

    const labelsA = ctrl.getActivePartLabels("a");
    expect(labelsA).toHaveLength(2);
    expect(labelsA[0]?.id).toBe("casing");
    expect(labelsA[0]?.worldPosition.x).toBe(2);

    ctrl.reset();
    expect(a.casingGroup.position.y).toBe(0.5);
    expect(a.coreGroup.position.y).toBe(0.25);
    expect(ctrl.getExplodeProgress()).toBe(0);

    ctrl.dispose();
    expect(ctrl.getRegisteredPrimitiveIds()).toEqual([]);
  });
});

describe("XrayController", () => {
  it("isolates shared materials, preserves renderOrder/outlines, and restores cleanly without leaks", () => {
    const a = makeMockPrimitive("a");
    const b = makeMockPrimitive("b");
    const ctrl = new XrayController([a.primitive, b.primitive]);

    const shellMatA = a.shellMesh.material as THREE.MeshToonMaterial;
    const disposeSpyA = vi.spyOn(shellMatA, "dispose");

    ctrl.setXrayEnabled(true);
    expect(ctrl.isXrayEnabled()).toBe(true);
    expect(ctrl.getScopedPrimitiveId()).toBeNull();

    expect(a.sharedMat.opacity).toBe(1);
    expect(a.sharedMat.transparent).toBe(false);
    expect(a.sharedMat.depthWrite).toBe(true);
    expect(a.sharedMat.polygonOffset).toBe(true);

    expect(shellMatA.transparent).toBe(true);
    expect(shellMatA.opacity).toBeCloseTo(0.16);
    expect(shellMatA.depthWrite).toBe(false);
    expect(shellMatA.polygonOffset).toBe(false);
    expect(a.shellMesh.renderOrder).toBe(2);
    expect(a.shellMesh.userData.isXrayTransparent).toBe(true);
    expect(a.coreMesh.renderOrder).toBe(1);
    expect(a.shellEdges.renderOrder).toBe(3);

    ctrl.setXrayEnabled(true, "b");
    expect(ctrl.getScopedPrimitiveId()).toBe("b");
    expect(shellMatA.opacity).toBe(1);
    expect(shellMatA.transparent).toBe(false);
    expect(shellMatA.depthWrite).toBe(true);
    expect(shellMatA.polygonOffset).toBe(true);
    expect(a.shellMesh.renderOrder).toBe(0);
    expect("isXrayTransparent" in a.shellMesh.userData).toBe(false);

    const shellMatB = b.shellMesh.material as THREE.MeshToonMaterial;
    expect(shellMatB.opacity).toBeCloseTo(0.16);
    expect(b.shellMesh.userData.isXrayTransparent).toBe(true);

    for (let i = 0; i < 10; i++) {
      ctrl.setXrayEnabled(false);
      ctrl.setXrayEnabled(true);
    }
    expect(a.shellMesh.material).toBe(shellMatA);

    ctrl.setXrayEnabled(false);
    expect(ctrl.isXrayEnabled()).toBe(false);
    expect(shellMatB.opacity).toBe(1);
    expect(shellMatB.polygonOffset).toBe(true);
    expect(b.coreMesh.renderOrder).toBe(0);

    ctrl.clear();
    expect(disposeSpyA).toHaveBeenCalledTimes(1);
    expect(a.shellMesh.material).toBe(a.sharedMat);
    expect(b.shellMesh.material).toBe(b.sharedMat);
  });
});
