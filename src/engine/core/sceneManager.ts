import * as THREE from "three";
import type {
  BlueprintSceneDefinition,
  BlueprintSceneInstance,
  EngineQualityTier,
  IResourceManager,
} from "./engineTypes";
import { ResourceManager } from "./resourceManager";

/**
 * Owns the single persistent `THREE.Scene` and engine-level lighting `THREE.Group`,
 * coordinating hot-swappable `BlueprintSceneInstance` lifecycles and full
 * `"scene"` scope GPU disposal between blueprint transitions.
 */
export class SceneManager {
  private readonly threeScene: THREE.Scene;
  private readonly lightingGroup: THREE.Group;
  private readonly resources: IResourceManager;
  private activeScene: BlueprintSceneInstance | null = null;
  private disposed = false;

  constructor(resources: IResourceManager = new ResourceManager()) {
    this.resources = resources;
    this.threeScene = new THREE.Scene();
    this.threeScene.name = "archverse-persistent-scene";

    this.lightingGroup = new THREE.Group();
    this.lightingGroup.name = "archverse-engine-lighting";
    this.threeScene.add(this.lightingGroup);
  }

  /**
   * Unloads any active scene, builds the next `BlueprintSceneInstance`, tracks
   * its `root` in the `"scene"` resource scope, and mounts it into the
   * persistent `THREE.Scene`.
   */
  public loadScene(
    def: BlueprintSceneDefinition,
    qualityTier: EngineQualityTier
  ): BlueprintSceneInstance {
    if (this.disposed) {
      throw new Error("Cannot load a scene on a disposed SceneManager.");
    }

    this.unloadScene();

    let instance: BlueprintSceneInstance;
    try {
      instance = def.build({
        resources: this.resources,
        qualityTier,
      });
    } catch (error) {
      this.resources.disposeScope("scene");
      throw error;
    }

    this.resources.trackObject3D(instance.root, "scene");
    this.threeScene.add(instance.root);
    this.activeScene = instance;

    return instance;
  }

  /**
   * Detaches the active scene root, disposes `"scene"` scope GPU resources,
   * and invokes the scene's optional `dispose()` hook.
   */
  public unloadScene(): void {
    const previous = this.activeScene;
    this.activeScene = null;

    if (previous) {
      this.threeScene.remove(previous.root);
    }

    this.resources.disposeScope("scene");

    if (previous?.dispose) {
      try {
        previous.dispose();
      } catch {
        // Keep unload resilient even if scene-specific cleanup throws.
      }
    }
  }

  /**
   * Returns the currently active blueprint scene instance, if any.
   */
  public getActiveScene(): BlueprintSceneInstance | null {
    return this.activeScene;
  }

  /**
   * Returns the single persistent `THREE.Scene`.
   */
  public getThreeScene(): THREE.Scene {
    return this.threeScene;
  }

  /**
   * Returns the persistent engine-level lighting `THREE.Group`.
   */
  public getLightingGroup(): THREE.Group {
    return this.lightingGroup;
  }

  /**
   * Unloads any active scene, detaches persistent lighting, and disposes all
   * tracked engine and scene GPU resources.
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.unloadScene();
    this.threeScene.remove(this.lightingGroup);
    this.resources.disposeAll();
  }
}
