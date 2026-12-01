import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { CameraManager } from "@/engine/camera/cameraManager";
import {
  DEFAULT_CAMERA_PRESETS,
  computeFitDistance,
  computePortraitAdjustedFov,
} from "@/engine/camera/cameraPresets";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { createDraftingEnvironment } from "@/engine/geometry/draftingGrid";
import {
  createDashedConduit,
  createGroundedPad,
  createOutlinedBox,
  createOutlinedCylinder,
} from "@/engine/geometry/engineeringHelpers";
import { InkMaterialLibrary } from "@/engine/materials/inkMaterials";
import {
  createEdgeLineMaterial,
  createOutlineMaterial,
} from "@/engine/materials/outlineMaterials";
import { DEMONSTRATION_SCENE } from "@/engine/scenes/demonstrationScene";
import { createDraftingSceneScaffold } from "@/engine/scenes/draftingScene";

function countRenderableObjects(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if (
      obj.visible &&
      (obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.LineSegments ||
        obj instanceof THREE.Points)
    ) {
      count += 1;
    }
  });
  return count;
}

describe("CameraPresets & CameraManager", () => {
  it("provides all 4 blueprint presets and computes portrait FOV & fit distance", () => {
    expect(Object.keys(DEFAULT_CAMERA_PRESETS).sort()).toEqual([
      "front-elevation",
      "isometric",
      "side-elevation",
      "top-blueprint",
    ]);

    expect(computePortraitAdjustedFov(38, 1.5)).toBe(38);
    expect(computePortraitAdjustedFov(38, 0.5)).toBeGreaterThan(38);
    expect(computePortraitAdjustedFov(38, 0.1)).toBeLessThanOrEqual(82);

    expect(computeFitDistance(5, 90, 1)).toBeCloseTo(5, 5);
    expect(computeFitDistance(5, 60, 0.5)).toBeGreaterThan(
      computeFitDistance(5, 60, 1.5)
    );
  });

  it("supports smooth cubic preset transitions, idle skipping, resize, and StrictMode-safe connect/disconnect", () => {
    const manager = new CameraManager();

    expect(manager.getControls().enableDamping).toBe(true);
    expect(manager.getControls().dampingFactor).toBeCloseTo(0.08, 6);
    expect(manager.getControls().minDistance).toBe(3);
    expect(manager.getControls().maxDistance).toBe(32);
    expect(manager.getControls().maxPolarAngle).toBeCloseTo(Math.PI * 0.485, 6);

    // First update flushes initial dirty state, subsequent idle update returns false
    expect(manager.update(0.016)).toBe(true);
    expect(manager.update(0.016)).toBe(false);

    // Resize widens FOV on portrait aspect and marks dirty
    manager.resize({ width: 400, height: 800, devicePixelRatio: 2 });
    expect(manager.getCamera().aspect).toBeCloseTo(0.5, 5);
    expect(manager.getCamera().fov).toBeGreaterThan(38);
    expect(manager.update(0.016)).toBe(true);
    expect(manager.update(0.016)).toBe(false);

    // Non-immediate preset flight animates over duration and then settles to idle
    manager.applyPreset("front-elevation", false);
    expect(manager.isTransitioning()).toBe(true);
    expect(manager.update(0.2)).toBe(true);
    expect(manager.isTransitioning()).toBe(true);
    expect(manager.update(0.5)).toBe(true);
    expect(manager.isTransitioning()).toBe(false);
    expect(manager.update(0.016)).toBe(false);

    // Immediate reset & outline pixel scale
    manager.reset(true);
    expect(manager.getOutlinePixelScale(800, 1.5)).toBeGreaterThan(0);

    // StrictMode-safe connect / disconnect / dispose idempotency with mocked DOM element
    const listeners = new Map<string, number>();
    const mockEl = {
      style: { touchAction: "" },
      addEventListener: vi.fn((name: string) => {
        listeners.set(name, (listeners.get(name) ?? 0) + 1);
      }),
      removeEventListener: vi.fn((name: string) => {
        listeners.set(name, (listeners.get(name) ?? 0) - 1);
      }),
      ownerDocument: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    } as unknown as HTMLElement;

    manager.connect(mockEl);
    manager.connect(mockEl); // idempotent second call
    expect(mockEl.addEventListener).toHaveBeenCalledTimes(4);
    expect(manager.isConnected()).toBe(true);

    manager.disconnect();
    manager.disconnect(); // idempotent second call
    expect(manager.isConnected()).toBe(false);

    manager.dispose();
    manager.dispose();
  });

  it("respects prefers-reduced-motion by snapping preset transitions immediately", () => {
    const originalWindow = globalThis.window;
    try {
      (globalThis as unknown as { window: unknown }).window = {
        matchMedia: vi.fn(() => ({ matches: true })),
      };

      const manager = new CameraManager();
      manager.applyPreset("side-elevation", false);
      expect(manager.isTransitioning()).toBe(false);
      expect(manager.getCamera().position.x).toBeCloseTo(
        DEFAULT_CAMERA_PRESETS["side-elevation"].position[0],
        5
      );
      manager.dispose();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: unknown }).window = originalWindow;
      }
    }
  });
});

describe("DraftingEnvironment, EngineeringHelpers, and DemonstrationScene", () => {
  it("builds drafting environment with mobile shadow hiding and grid toggling", () => {
    const resources = new ResourceManager();
    const desktopEnv = createDraftingEnvironment(resources, {
      qualityTier: "desktop",
    });
    expect(desktopEnv.shadowPlane.visible).toBe(true);
    expect(desktopEnv.shadowPlane.receiveShadow).toBe(true);
    expect(desktopEnv.gridGroup.visible).toBe(true);

    desktopEnv.setGridVisible(false);
    expect(desktopEnv.gridGroup.visible).toBe(false);

    const mobileEnv = createDraftingEnvironment(resources, {
      qualityTier: "mobile",
    });
    expect(mobileEnv.shadowPlane.visible).toBe(false);
    expect(mobileEnv.shadowPlane.receiveShadow).toBe(false);

    resources.disposeScope("scene");
    expect(resources.getTrackedCounts().scene).toBe(0);
  });

  it("builds outlined primitives, dashed conduits, and grounded pads", () => {
    const resources = new ResourceManager();
    const mats = new InkMaterialLibrary(resources, "scene");
    const edgeMat = createEdgeLineMaterial(resources);
    const outlineMat = createOutlineMaterial(resources);
    const dashedMat = mats.createGhostLineMaterial();

    const box = createOutlinedBox(
      [1, 2, 1],
      mats.getToonMaterial("chassis"),
      resources,
      edgeMat,
      outlineMat,
      "test-box"
    );
    expect(box.children).toHaveLength(3);

    const cyl = createOutlinedCylinder(
      0.4,
      0.4,
      1,
      16,
      mats.getToonMaterial("accentBlue"),
      resources,
      edgeMat,
      undefined,
      "test-cyl"
    );
    expect(cyl.children).toHaveLength(2);

    const conduit = createDashedConduit(
      [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 2],
      ],
      dashedMat,
      resources
    );
    expect(conduit.geometry.attributes.lineDistance).toBeDefined();

    const pad = createGroundedPad(
      2,
      2,
      mats.getToonMaterial("alloy"),
      resources,
      edgeMat
    );
    expect(pad.position.y).toBeCloseTo(0.02, 5);

    resources.disposeAll();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });

  it("loads DEMONSTRATION_SCENE with < 80 draw calls, 4 annotations, and clean SceneManager disposal", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);

    const instance = sceneManager.loadScene(DEMONSTRATION_SCENE, "desktop");
    expect(instance.id).toBe("demo-server-rack");
    expect(instance.title).toBe("Compute Rack & Edge Assembly");
    expect(instance.annotations).toHaveLength(4);
    expect(instance.annotations.map((a) => a.label)).toEqual([
      "Ingress Gateway",
      "Compute Rack",
      "Cache Node",
      "Storage Stack",
    ]);
    expect(instance.explodableExtensionPoints).toEqual([]);
    expect(instance.xrayExtensionTargets).toEqual([]);

    const renderables = countRenderableObjects(instance.root);
    expect(renderables).toBeGreaterThan(20);
    expect(renderables).toBeLessThan(80);

    // Resize updates outline shader uPx cleanly
    instance.onResize?.({ width: 1280, height: 720, devicePixelRatio: 2 });
    const outlineMat = instance.root.userData
      .outlineMaterial as THREE.ShaderMaterial;
    expect(outlineMat.uniforms.uPx?.value).toBeGreaterThan(0);

    sceneManager.unloadScene();
    expect(resources.getTrackedCounts().scene).toBe(0);
    expect(resources.getTrackedCounts().engine).toBe(1);

    // Reloading the scene multiple times must reuse the shared engine toon ramp without leaking
    sceneManager.loadScene(DEMONSTRATION_SCENE, "desktop");
    sceneManager.unloadScene();
    sceneManager.loadScene(DEMONSTRATION_SCENE, "desktop");
    sceneManager.unloadScene();
    expect(resources.getTrackedCounts()).toEqual({ engine: 1, scene: 0 });

    sceneManager.dispose();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });

  it("supports custom presets and optional scene lighting in createDraftingSceneScaffold", () => {
    const resources = new ResourceManager();
    const scaffold = createDraftingSceneScaffold({
      id: "custom-scaffold",
      title: "Custom Scaffold",
      resources,
      qualityTier: "desktop",
      includeLighting: true,
      cameraPresets: {
        isometric: { position: [8, 6, 8], target: [0, 1, 0], fov: 42 },
      },
    });

    expect(scaffold.lighting).not.toBeNull();
    expect(scaffold.cameraPresets.isometric.fov).toBe(42);

    const instance = scaffold.toSceneInstance();
    expect(instance.id).toBe("custom-scaffold");
    resources.disposeAll();
  });
});
