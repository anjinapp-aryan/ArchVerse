import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  REFERENCE_VIEWPORT_ASPECT,
  computeContentBounds,
  fitVantageToBox,
} from "@/engine/camera/fitPresetToBounds";
import type { BlueprintSceneDefinition } from "@/engine/core/engineTypes";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { DEMONSTRATION_SCENE } from "@/engine/scenes/demonstrationScene";
import { DISTRIBUTED_WEB_PLATFORM_SCENE } from "@/engine/scenes/distributedWebPlatformScene";
import {
  REQUEST_JOURNEY_FIT,
  REQUEST_JOURNEY_SCENE,
} from "@/engine/scenes/requestJourneyScene";

interface Fill {
  readonly fill: number;
  readonly edgeX: number;
  readonly edgeY: number;
}

function measure(
  box: THREE.Box3,
  vantage: { position: readonly number[]; target: readonly number[]; fov?: number }
): Fill {
  const camera = new THREE.PerspectiveCamera(
    vantage.fov ?? 42,
    REFERENCE_VIEWPORT_ASPECT,
    0.05,
    5000
  );
  camera.position.set(vantage.position[0]!, vantage.position[1]!, vantage.position[2]!);
  camera.lookAt(vantage.target[0]!, vantage.target[1]!, vantage.target[2]!);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const p = new THREE.Vector3();
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        p.set(x, y, z).project(camera);
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
    }
  }
  return {
    fill: Math.max(maxX - minX, maxY - minY) / 2,
    edgeX: Math.max(Math.abs(minX), Math.abs(maxX)),
    edgeY: Math.max(Math.abs(minY), Math.abs(maxY)),
  };
}

const HLD_SCENES: readonly BlueprintSceneDefinition[] = [
  REQUEST_JOURNEY_SCENE,
  DISTRIBUTED_WEB_PLATFORM_SCENE,
  DEMONSTRATION_SCENE,
];

describe("HLD isometric framing", () => {
  it("fitVantageToBox hits the target fill and keeps the view direction", () => {
    const box = new THREE.Box3(
      new THREE.Vector3(-8, 0, -5),
      new THREE.Vector3(8, 3, 5)
    );
    const vantage = { position: [40, 36, 40] as [number, number, number], target: [0, 0, 0] as [number, number, number], fov: 40 };
    const fitted = fitVantageToBox(vantage, box);
    const m = measure(box, fitted);
    expect(m.fill).toBeGreaterThan(0.55);
    expect(m.fill).toBeLessThanOrEqual(0.72);
    expect(m.edgeX).toBeLessThanOrEqual(0.77);
    expect(m.edgeY).toBeLessThanOrEqual(0.89);

    const before = new THREE.Vector3(...vantage.position).normalize();
    const after = new THREE.Vector3(...fitted.position)
      .sub(new THREE.Vector3(...fitted.target))
      .normalize();
    expect(before.dot(after)).toBeGreaterThan(0.999);
  });

  it("lesson-request-journey fills the canvas inside its asymmetric band (metrics strip on top, legend below)", () => {
    const resources = new ResourceManager();
    const manager = new SceneManager(resources);
    const instance = manager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
    const boxes = (instance.primitives ?? []).map((primitive) =>
      computeContentBounds([primitive.root])
    );
    expect(boxes.length).toBeGreaterThan(0);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const camera = new THREE.PerspectiveCamera(
      instance.cameraPresets.isometric.fov ?? 42,
      REFERENCE_VIEWPORT_ASPECT,
      0.05,
      5000
    );
    const v = instance.cameraPresets.isometric;
    camera.position.set(...v.position);
    camera.lookAt(...v.target);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const p = new THREE.Vector3();
    for (const box of boxes) {
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            p.set(x, y, z).project(camera);
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
          }
        }
      }
    }
    const fit = REQUEST_JOURNEY_FIT;
    // Horizontal edges bind, so content spans almost the full allowed width.
    expect(Math.max(-minX, maxX)).toBeLessThanOrEqual(fit.maxEdgeX! + 0.01);
    expect(maxX - minX).toBeGreaterThan(fit.maxEdgeX! * 2 * 0.9);
    // Vertical: inside the band, keeping the top clear for the metrics strip.
    expect(maxY).toBeLessThanOrEqual(fit.maxEdgeYTop! + 0.01);
    expect(-minY).toBeLessThanOrEqual(fit.maxEdgeYBottom! + 0.01);
    // Vertical fill is far better than the old 0.6-0.75 union-box fit.
    expect((maxY - minY) / 2).toBeGreaterThan(0.45);
    manager.dispose?.();
    resources.disposeAll?.();
  });

  for (const definition of HLD_SCENES.filter(
    (scene) => scene.id !== REQUEST_JOURNEY_SCENE.id
  )) {
    it(`${definition.id} fills 60-75% of the viewport without clipping into callout columns`, () => {
      const resources = new ResourceManager();
      const manager = new SceneManager(resources);
      const instance = manager.loadScene(definition, "desktop");
      const roots =
        instance.primitives && instance.primitives.length > 0
          ? instance.primitives.map((primitive) => primitive.root)
          : [instance.root.getObjectByName("scene-content")!];
      const bounds = computeContentBounds(roots);
      const m = measure(bounds, instance.cameraPresets.isometric);
      expect(m.fill).toBeGreaterThanOrEqual(0.6);
      expect(m.fill).toBeLessThanOrEqual(0.75);
      expect(m.edgeX).toBeLessThanOrEqual(0.77);
      expect(m.edgeY).toBeLessThanOrEqual(0.89);
      manager.dispose?.();
      resources.disposeAll?.();
    });
  }
});
