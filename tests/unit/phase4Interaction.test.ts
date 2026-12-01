import { beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { InteractionPicker } from "@/engine/viewport/interactionPicker";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";
import {
  type SelectionTarget,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";

function createMockCanvas() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    style: { cursor: "auto" },
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 200,
      height: 200,
      right: 200,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
    addEventListener(type: string, cb: (event: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener(type: string, cb: (event: unknown) => void) {
      listeners.get(type)?.delete(cb);
    },
    emit(type: string, event: Record<string, unknown>) {
      for (const cb of listeners.get(type) ?? []) {
        cb(event);
      }
    },
    listenerCount(type: string): number {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

describe("ArchVerse Phase 4 InteractionPicker & Workspace Store", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeSceneId: "demo-server-rack",
      currentTimeMs: 0,
      durationMs: SHELL_BLUEPRINT_PLACEHOLDER.durationMs,
      explodedView: false,
      explodeProgress: 0,
      xrayMode: false,
      scopedXrayPrimitiveId: null,
      primitiveExplodeOverrides: {},
      selectedTarget: null,
      inspectionCatalog: null,
    });
  });

  it("picks primitives, internal parts through X-Ray shells, and connection hit proxies while ignoring silhouettes/invisible/drag gestures", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    // Primitive at origin with X-Ray shell + internal core + silhouette
    const primGroup = new THREE.Group();
    primGroup.userData.primitiveId = "database-node";

    const shellMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    const shellMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), shellMat);
    shellMesh.position.set(0, 0, 1);
    shellMesh.userData.primitiveId = "database-node";
    shellMesh.userData.isXrayTransparent = true;
    primGroup.add(shellMesh);

    const silhouetteMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 2.1, 2.1),
      new THREE.MeshBasicMaterial({ side: THREE.BackSide })
    );
    silhouetteMesh.position.set(0, 0, 1);
    silhouetteMesh.userData.primitiveId = "database-node";
    silhouetteMesh.userData.inkRole = "silhouette";
    primGroup.add(silhouetteMesh);

    const coreMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 0.8, 0.8),
      new THREE.MeshBasicMaterial()
    );
    coreMesh.position.set(0, 0, 0);
    coreMesh.userData.primitiveId = "database-node";
    coreMesh.userData.internalPartId = "storage-engine-core";
    primGroup.add(coreMesh);

    // Invisible mesh in front should be ignored
    const invisibleMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial()
    );
    invisibleMesh.position.set(0, 0, 3);
    invisibleMesh.visible = false;
    invisibleMesh.userData.primitiveId = "hidden-node";
    scene.add(invisibleMesh);

    // Translucent mesh (<0.3 opacity without isXrayTransparent flag) should also be skipped
    const translucentMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.2 })
    );
    translucentMesh.position.set(0, 0, 2.5);
    translucentMesh.userData.primitiveId = "translucent-shell";
    scene.add(translucentMesh);

    // Connection hit proxy at x = 3
    const connGroup = new THREE.Group();
    connGroup.userData.connectionId = "dwp-db-replica";
    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        colorWrite: false,
      })
    );
    hitMesh.position.set(3, 0, 0);
    hitMesh.userData.connectionId = "dwp-db-replica";
    connGroup.add(hitMesh);

    scene.add(primGroup);
    scene.add(connGroup);
    scene.updateMatrixWorld(true);

    const canvas = createMockCanvas();
    const selections: SelectionTarget[] = [];
    const picker = new InteractionPicker();
    picker.connect(
      canvas as unknown as HTMLElement,
      camera,
      scene,
      (target) => selections.push(target)
    );

    // Raycast directly at center (0, 0 NDC -> client (100, 100)) skips invisible/X-Ray shell/silhouette and hits coreMesh
    expect(picker.pickAtNdc(0, 0)).toEqual({
      kind: "primitive",
      id: "database-node",
      internalPartId: "storage-engine-core",
    });

    // Click (<= 5px drag) triggers selection
    canvas.emit("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, clientX: 100, clientY: 100 });
    canvas.emit("pointerup", { pointerId: 1, pointerType: "mouse", button: 0, clientX: 103, clientY: 102 });
    expect(selections).toEqual([
      {
        kind: "primitive",
        id: "database-node",
        internalPartId: "storage-engine-core",
      },
    ]);

    // Drag (> 5px) does NOT trigger selection
    canvas.emit("pointerdown", { pointerId: 2, pointerType: "mouse", button: 0, clientX: 100, clientY: 100 });
    canvas.emit("pointerup", { pointerId: 2, pointerType: "mouse", button: 0, clientX: 112, clientY: 100 });
    expect(selections).toHaveLength(1);

    // Raycast at connection hit proxy (project (3,0,0) into NDC)
    const connProj = new THREE.Vector3(3, 0, 0).project(camera);
    expect(picker.pickAtNdc(connProj.x, connProj.y)).toEqual({
      kind: "connection",
      id: "dwp-db-replica",
    });

    // Hover sets cursor to "pointer" over target and restores "auto" on background / leave / disconnect
    canvas.emit("pointermove", { pointerId: 1, clientX: 100, clientY: 100 });
    expect(canvas.style.cursor).toBe("pointer");

    canvas.emit("pointerleave", {});
    expect(canvas.style.cursor).toBe("auto");

    picker.dispose();
    expect(canvas.listenerCount("pointerdown")).toBe(0);
    expect(canvas.listenerCount("pointerup")).toBe(0);
    expect(canvas.listenerCount("pointermove")).toBe(0);
  });

  it("manages Phase 4 explodeProgress, per-primitive overrides, scoped X-Ray, selection, and scene switching in useWorkspaceStore", () => {
    const store = useWorkspaceStore.getState();

    store.setExplodeProgress(0.45);
    expect(useWorkspaceStore.getState().explodeProgress).toBeCloseTo(0.45);
    expect(useWorkspaceStore.getState().explodedView).toBe(true);

    store.setPrimitiveExplodeProgress("database-node", 1.5);
    expect(
      useWorkspaceStore.getState().primitiveExplodeOverrides["database-node"]
    ).toBe(1);

    store.toggleExplodedView();
    expect(useWorkspaceStore.getState().explodedView).toBe(false);
    expect(useWorkspaceStore.getState().explodeProgress).toBe(0);
    expect(useWorkspaceStore.getState().primitiveExplodeOverrides).toEqual({});

    store.toggleExplodedView();
    expect(useWorkspaceStore.getState().explodedView).toBe(true);
    expect(useWorkspaceStore.getState().explodeProgress).toBe(1);

    store.setSelectedTarget({
      kind: "primitive",
      id: "database-node",
      internalPartId: "core",
    });
    store.setScopedXrayPrimitiveId("database-node");
    store.setPrimitiveExplodeProgress("database-node", 0.8);
    store.scrubTo(12_000);

    // Scene switch resets selection, scoped X-Ray, and overrides while preserving clamped currentTimeMs
    store.setActiveSceneId("demo-distributed-web-platform");
    const next = useWorkspaceStore.getState();
    expect(next.activeSceneId).toBe("demo-distributed-web-platform");
    expect(next.selectedTarget).toBeNull();
    expect(next.scopedXrayPrimitiveId).toBeNull();
    expect(next.primitiveExplodeOverrides).toEqual({});
    expect(next.currentTimeMs).toBe(12_000);
  });
});
