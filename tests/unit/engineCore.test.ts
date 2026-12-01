import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  type BlueprintSceneDefinition,
  type DisposableResource,
  type SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";
import { isWebGLAvailable } from "@/engine/core/renderer";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import {
  INK_HEX,
  INK_PALETTE,
  InkMaterialLibrary,
  createInkMaterial,
} from "@/engine/materials/inkMaterials";
import { createDraftingLighting } from "@/engine/materials/lighting";
import {
  createOutlineMaterial,
  updateOutlinePixelScale,
} from "@/engine/materials/outlineMaterials";
import { projectAnnotations } from "@/engine/viewport/annotationProjector";
import { ViewportController } from "@/engine/viewport/viewportController";
import {
  acquireViewportController,
  detectQualityTier,
  peekViewportController,
  releaseViewportController,
} from "@/engine/viewport/viewportLifecycle";
import type { PersistentViewportHandle } from "@/engines/visual/viewportContract";

function makeDisposableSpy(): DisposableResource & {
  dispose: ReturnType<typeof vi.fn<() => void>>;
} {
  return {
    dispose: vi.fn<() => void>(),
  };
}

describe("ResourceManager scope isolation & GPU tracking", () => {
  it("tracks engine vs scene scopes independently and deduplicates repeated entries", () => {
    const resources = new ResourceManager();
    const engineRes = makeDisposableSpy();
    const sceneResA = makeDisposableSpy();
    const sceneResB = makeDisposableSpy();

    resources.track(engineRes, "engine");
    resources.track(engineRes, "engine");
    resources.track(sceneResA, "scene");
    resources.track(sceneResA, "scene");
    resources.track(sceneResB); // defaults to "scene"

    expect(resources.getTrackedCounts()).toEqual({ engine: 1, scene: 2 });

    resources.disposeScope("scene");
    expect(sceneResA.dispose).toHaveBeenCalledTimes(1);
    expect(sceneResB.dispose).toHaveBeenCalledTimes(1);
    expect(engineRes.dispose).not.toHaveBeenCalled();
    expect(resources.getTrackedCounts()).toEqual({ engine: 1, scene: 0 });

    resources.disposeAll();
    expect(engineRes.dispose).toHaveBeenCalledTimes(1);
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });

  it("preserves shared resources retained in engine scope when disposing scene scope", () => {
    const resources = new ResourceManager();
    const shared = makeDisposableSpy();
    const sceneOnly = makeDisposableSpy();

    resources.track(shared, "engine");
    resources.track(shared, "scene");
    resources.track(sceneOnly, "scene");

    resources.disposeScope("scene");
    expect(sceneOnly.dispose).toHaveBeenCalledTimes(1);
    expect(shared.dispose).not.toHaveBeenCalled();
    expect(resources.getTrackedCounts()).toEqual({ engine: 1, scene: 0 });

    resources.disposeAll();
    expect(shared.dispose).toHaveBeenCalledTimes(1);
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });

  it("tracks BufferGeometry, single/array Materials, and Material texture slots via trackObject3D", () => {
    const resources = new ResourceManager();
    const root = new THREE.Group();

    const mapTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const alphaTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    const normalTex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    const roughnessTex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    const metalnessTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    const emissiveTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
    const gradientTex = new THREE.DataTexture(new Uint8Array([150, 205, 255, 255]), 1, 1);

    const stdMat = new THREE.MeshStandardMaterial({
      map: mapTex,
      alphaMap: alphaTex,
      normalMap: normalTex,
      roughnessMap: roughnessTex,
      metalnessMap: metalnessTex,
      emissiveMap: emissiveTex,
    });
    const toonMat = new THREE.MeshToonMaterial({
      gradientMap: gradientTex,
    });

    const geoA = new THREE.BoxGeometry(1, 1, 1);
    const geoB = new THREE.BoxGeometry(2, 1, 1);

    const meshA = new THREE.Mesh(geoA, stdMat);
    const meshB = new THREE.Mesh(geoB, [stdMat, toonMat]);
    root.add(meshA, meshB);

    const disposeSpies = [
      vi.spyOn(geoA, "dispose"),
      vi.spyOn(geoB, "dispose"),
      vi.spyOn(stdMat, "dispose"),
      vi.spyOn(toonMat, "dispose"),
      vi.spyOn(mapTex, "dispose"),
      vi.spyOn(alphaTex, "dispose"),
      vi.spyOn(normalTex, "dispose"),
      vi.spyOn(roughnessTex, "dispose"),
      vi.spyOn(metalnessTex, "dispose"),
      vi.spyOn(emissiveTex, "dispose"),
      vi.spyOn(gradientTex, "dispose"),
    ];

    resources.trackObject3D(root, "scene");

    // 2 geometries + 2 materials + 7 textures = 11 unique tracked resources
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 11 });

    resources.disposeScope("scene");
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });

  it("isolates faulty dispose() calls so remaining resources still clean up", () => {
    const resources = new ResourceManager();
    const throwingRes: DisposableResource = {
      dispose: vi.fn(() => {
        throw new Error("Simulated GPU driver dispose error");
      }),
    };
    const healthyRes = makeDisposableSpy();

    resources.track(throwingRes, "scene");
    resources.track(healthyRes, "engine");

    expect(() => resources.disposeAll()).not.toThrow();
    expect(healthyRes.dispose).toHaveBeenCalledTimes(1);
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });
});

describe("InkMaterialLibrary, OutlineMaterials, and DraftingLighting", () => {
  it("caches InkMaterialLibrary toon materials, uses engine-scoped ramp, and configures glass/ghost materials", () => {
    const resources = new ResourceManager();
    const lib = new InkMaterialLibrary(resources, "scene");

    const chassisA = lib.getToonMaterial("chassis");
    const chassisB = lib.getToonMaterial("chassis");
    expect(chassisA).toBe(chassisB);
    expect(chassisA.color.getHexString()).toBe(INK_PALETTE.chassis.slice(1));
    expect(chassisA.polygonOffset).toBe(true);
    expect(chassisA.polygonOffsetFactor).toBe(1);
    expect(chassisA.polygonOffsetUnits).toBe(1);

    const ramp = chassisA.gradientMap;
    expect(ramp).toBeInstanceOf(THREE.DataTexture);
    expect(ramp?.minFilter).toBe(THREE.NearestFilter);
    expect(ramp?.magFilter).toBe(THREE.NearestFilter);
    expect(ramp?.colorSpace).toBe(THREE.NoColorSpace);

    const glass = lib.getToonMaterial("glass");
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeCloseTo(0.26, 5);
    expect(glass.depthWrite).toBe(false);
    expect(glass.polygonOffset).toBe(false);

    const ghostFill = lib.createGhostFillMaterial({ opacity: 0.08 });
    expect(ghostFill.transparent).toBe(true);
    expect(ghostFill.opacity).toBeCloseTo(0.08, 5);
    expect(ghostFill.depthWrite).toBe(false);

    const ghostLine = lib.createGhostLineMaterial({ dashSize: 0.2, gapSize: 0.1 });
    expect(ghostLine.dashSize).toBeCloseTo(0.2, 5);
    expect(ghostLine.gapSize).toBeCloseTo(0.1, 5);

    // 1 engine-scoped toon ramp + 4 scene-scoped materials (chassis, glass, ghostFill, ghostLine)
    expect(resources.getTrackedCounts()).toEqual({ engine: 1, scene: 4 });

    // Direct createInkMaterial helper respects scope parameter
    if (!(ramp instanceof THREE.DataTexture)) {
      throw new Error("Expected toon ramp to be a THREE.DataTexture");
    }
    const directMat = createInkMaterial(resources, ramp, { palette: "copper" }, "engine");
    expect(directMat.color.getHexString()).toBe(INK_PALETTE.copper.slice(1));
    expect(resources.getTrackedCounts()).toEqual({ engine: 2, scene: 4 });

    lib.dispose();
    resources.disposeAll();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });

  it("creates outline ShaderMaterial with colorspace output chunk and updates uPx accurately", () => {
    const resources = new ResourceManager();
    const outlineMat = createOutlineMaterial(resources, { strokePx: 1.5 });

    expect(outlineMat.side).toBe(THREE.BackSide);
    expect(outlineMat.fragmentShader).toContain("#include <tonemapping_fragment>");
    expect(outlineMat.fragmentShader).toContain("#include <colorspace_fragment>");
    expect(outlineMat.uniforms.uColor?.value.getHexString()).toBe(
      INK_HEX.slice(1)
    );
    expect(outlineMat.userData.strokePx).toBe(1.5);

    updateOutlinePixelScale(outlineMat, 38, 800, 1.5);
    const expectedUpx =
      ((2 * Math.tan(THREE.MathUtils.degToRad(38) / 2)) / 800) * 1.5;
    expect(outlineMat.uniforms.uPx?.value).toBeCloseTo(expectedUpx, 8);

    // Invalid dimensions must leave uPx untouched
    updateOutlinePixelScale(outlineMat, 38, 0, 1.5);
    updateOutlinePixelScale(outlineMat, -10, 800, 1.5);
    expect(outlineMat.uniforms.uPx?.value).toBeCloseTo(expectedUpx, 8);

    resources.disposeAll();
  });

  it("configures createDraftingLighting shadows on desktop and disables them on mobile", () => {
    const resources = new ResourceManager();
    const desktopRig = createDraftingLighting(resources, "desktop", "engine");

    expect(desktopRig.keyLight.castShadow).toBe(true);
    expect(desktopRig.keyLight.shadow.mapSize.width).toBe(1024);
    expect(desktopRig.keyLight.shadow.mapSize.height).toBe(1024);
    expect(desktopRig.keyLight.shadow.bias).toBeCloseTo(-0.0005, 6);
    expect(desktopRig.keyLight.shadow.radius).toBe(3);

    desktopRig.setQualityTier("mobile");
    expect(desktopRig.keyLight.castShadow).toBe(false);

    desktopRig.setQualityTier("desktop");
    expect(desktopRig.keyLight.castShadow).toBe(true);

    const mobileRig = createDraftingLighting(resources, "mobile", "scene");
    expect(mobileRig.keyLight.castShadow).toBe(false);

    // 3 lights per rig: hemi + key + fill
    expect(resources.getTrackedCounts()).toEqual({ engine: 3, scene: 3 });

    resources.disposeAll();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });
});

describe("projectAnnotations 3D-to-2D callout layout", () => {
  function makeTestCamera(): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(45, 1280 / 800, 0.1, 100);
    cam.position.set(0, 0, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    return cam;
  }

  it("returns empty array for empty anchors or invalid viewport dimensions", () => {
    const cam = makeTestCamera();
    const anchors: SceneAnnotationAnchor[] = [
      { id: "a", number: 1, label: "A", worldPosition: [0, 0, 0] },
    ];

    expect(projectAnnotations([], cam, 1280, 800)).toEqual([]);
    expect(projectAnnotations(anchors, cam, 0, 800)).toEqual([]);
    expect(projectAnnotations(anchors, cam, 1280, -10)).toEqual([]);
    expect(projectAnnotations(anchors, cam, Number.NaN, 800)).toEqual([]);
  });

  it("filters behind-camera anchors (z >= 1) and splits visible anchors left/right", () => {
    const cam = makeTestCamera();
    const anchors: SceneAnnotationAnchor[] = [
      { id: "left-node", number: 1, label: "Ingress", worldPosition: [-2, 0.5, 0] },
      { id: "right-node", number: 2, label: "Storage", worldPosition: [2, -0.5, 0] },
      { id: "behind-cam", number: 3, label: "Behind", worldPosition: [0, 0, 15] },
      { id: "beyond-far", number: 4, label: "Far", worldPosition: [0, 0, -200] },
    ];

    const projected = projectAnnotations(anchors, cam, 1280, 800);
    expect(projected.map((p) => p.id)).toEqual(["left-node", "right-node"]);

    const [left, right] = projected;
    expect(left?.side).toBe("left");
    expect(left?.anchorX).toBeLessThan(640);
    expect(left?.labelX).toBeLessThan(left?.anchorX ?? 0);
    expect(left?.visible).toBe(true);

    expect(right?.side).toBe("right");
    expect(right?.anchorX).toBeGreaterThan(640);
    expect(right?.labelX).toBeGreaterThan(right?.anchorX ?? 0);
  });

  it("enforces vertical minGap push-apart and clamps callouts inside sheet margins", () => {
    const cam = makeTestCamera();
    const anchors: SceneAnnotationAnchor[] = [
      { id: "cluster-1", number: 1, label: "Node 1", worldPosition: [2, 0.02, 0] },
      { id: "cluster-2", number: 2, label: "Node 2", worldPosition: [2, 0.01, 0] },
      { id: "cluster-3", number: 3, label: "Node 3", worldPosition: [2, 0.0, 0] },
      { id: "top-edge", number: 4, label: "Top", worldPosition: [-2, 3.8, 0] },
      { id: "bottom-edge", number: 5, label: "Bottom", worldPosition: [-2, -3.8, 0] },
    ];

    const minGap = 32;
    const marginTop = 56;
    const marginBottom = 56;
    const height = 600;
    const projected = projectAnnotations(anchors, cam, 1000, height, {
      minGap,
      marginTop,
      marginBottom,
    });

    expect(projected).toHaveLength(5);

    const rightItems = projected
      .filter((p) => p.side === "right")
      .sort((a, b) => a.labelY - b.labelY);
    expect(rightItems).toHaveLength(3);
    expect(rightItems[1]!.labelY - rightItems[0]!.labelY).toBeGreaterThanOrEqual(
      minGap - 0.001
    );
    expect(rightItems[2]!.labelY - rightItems[1]!.labelY).toBeGreaterThanOrEqual(
      minGap - 0.001
    );

    for (const item of projected) {
      expect(item.labelY).toBeGreaterThanOrEqual(marginTop);
      expect(item.labelY).toBeLessThanOrEqual(height - marginBottom);
      expect(item.anchorX).toBeGreaterThanOrEqual(0);
      expect(item.anchorX).toBeLessThanOrEqual(1000);
    }
  });
});

describe("Quality tier detection, SSR WebGL guard, and mocked/Node lifecycle invariants", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    releaseViewportController(true);
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window: unknown }).window = originalWindow;
    }
  });

  it("detectQualityTier classifies mobile (<768 or coarse pointer) vs desktop cleanly in Node", () => {
    expect(detectQualityTier(390)).toBe("mobile");
    expect(detectQualityTier(767)).toBe("mobile");
    expect(detectQualityTier(768)).toBe("desktop");
    expect(detectQualityTier(1280)).toBe("desktop");
    expect(detectQualityTier(Number.NaN)).toBe("desktop");

    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      matchMedia: vi.fn((query: string) => ({
        matches: query === "(pointer: coarse)",
      })),
    };
    expect(detectQualityTier(1280)).toBe("mobile");
  });

  it("isWebGLAvailable returns false cleanly in Node SSR without window/document", () => {
    expect(typeof window).toBe("undefined");
    expect(typeof document).toBe("undefined");
    expect(isWebGLAvailable()).toBe(false);
  });

  it("SceneManager lifecycle (Node/mocked): hot-swaps scenes, disposes scene scope only, and handles build failures", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);
    const engineLight = new THREE.DirectionalLight();
    resources.track(engineLight, "engine");
    sceneManager.getLightingGroup().add(engineLight);

    const disposeSpyA = vi.fn();
    const sceneDefA: BlueprintSceneDefinition = {
      id: "mock-scene-a",
      title: "Mock A",
      build: ({ resources: res }) => {
        const root = new THREE.Group();
        const geo = new THREE.BoxGeometry(1, 1, 1);
        const mat = new THREE.MeshBasicMaterial();
        root.add(new THREE.Mesh(geo, mat));
        res.track(geo, "scene");
        res.track(mat, "scene");
        return {
          id: "mock-scene-a",
          title: "Mock A",
          root,
          cameraPresets: {
            isometric: { position: [5, 5, 5], target: [0, 0, 0] },
            "top-blueprint": { position: [0, 10, 0], target: [0, 0, 0] },
            "front-elevation": { position: [0, 2, 10], target: [0, 0, 0] },
            "side-elevation": { position: [10, 2, 0], target: [0, 0, 0] },
          },
          annotations: [],
          dispose: disposeSpyA,
        };
      },
    };

    const failingSceneDef: BlueprintSceneDefinition = {
      id: "mock-scene-fail",
      title: "Mock Fail",
      build: ({ resources: res }) => {
        res.track(new THREE.BoxGeometry(1, 1, 1), "scene");
        throw new Error("Scene build failed");
      },
    };

    sceneManager.loadScene(sceneDefA, "desktop");
    expect(sceneManager.getActiveScene()?.id).toBe("mock-scene-a");
    expect(resources.getTrackedCounts().engine).toBe(1);
    expect(resources.getTrackedCounts().scene).toBe(2);

    // Build failure on hot-swap must unload previous scene and leave zero leaked scene resources
    expect(() => sceneManager.loadScene(failingSceneDef, "desktop")).toThrow(
      "Scene build failed"
    );
    expect(disposeSpyA).toHaveBeenCalledTimes(1);
    expect(sceneManager.getActiveScene()).toBeNull();
    expect(resources.getTrackedCounts()).toEqual({ engine: 1, scene: 0 });

    sceneManager.dispose();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
    expect(() => sceneManager.loadScene(sceneDefA, "desktop")).toThrow(
      "Cannot load a scene on a disposed SceneManager."
    );
  });

  it("ViewportController & StrictMode lifecycle (mocked Node env): transitions to fallback when WebGL is unavailable and preserves singleton across soft release", () => {
    const controllerA = acquireViewportController();
    const controllerB = acquireViewportController();
    expect(controllerA).toBe(controllerB);
    expect(peekViewportController()).toBe(controllerA);

    const statuses: string[] = [];
    const unsubStatus = controllerA.subscribeStatus((status) => {
      statuses.push(status);
    });

    const mockHandle: PersistentViewportHandle = {
      container: {} as HTMLDivElement,
      rendererSlotId: "archverse-persistent-webgl-slot",
      getDimensions: () => ({
        width: 1024,
        height: 640,
        devicePixelRatio: 2,
      }),
    };

    controllerA.attach(mockHandle);
    expect(controllerA.getStatus()).toBe("fallback");
    expect(statuses).toEqual(["initializing", "fallback"]);
    expect(controllerA.getQualityTier()).toBe("desktop");

    controllerA.resize({ width: 390, height: 844, devicePixelRatio: 2 });
    expect(controllerA.getQualityTier()).toBe("mobile");

    // Soft release (simulating React 19 StrictMode unmount -> remount) keeps singleton alive
    releaseViewportController();
    expect(controllerA.isDisposed()).toBe(false);
    releaseViewportController(false);
    expect(controllerA.isDisposed()).toBe(false);
    expect(peekViewportController()).toBe(controllerA);

    // Explicit destroyOnRelease disposes the controller cleanly
    const controllerC = acquireViewportController();
    expect(controllerC).toBe(controllerA);
    unsubStatus();
    releaseViewportController(true);
    expect(controllerA.isDisposed()).toBe(true);
    expect(peekViewportController()).toBeNull();

    // Direct ViewportController instance rejects post-destroy scene loads
    const standalone = new ViewportController({ initialQualityTier: "desktop" });
    standalone.destroy();
    expect(standalone.isDisposed()).toBe(true);
    expect(() =>
      standalone.loadScene({
        id: "post-destroy",
        title: "Post Destroy",
        build: () => {
          throw new Error("Should not run");
        },
      })
    ).toThrow("Cannot load scene on a disposed ViewportController.");
  });
});
