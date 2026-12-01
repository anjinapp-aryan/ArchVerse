import * as THREE from "three";
import type {
  DisposableResource,
  IResourceManager,
  ResourceCounts,
  ResourceScope,
} from "./engineTypes";

const MATERIAL_TEXTURE_SLOTS = [
  "map",
  "gradientMap",
  "alphaMap",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "emissiveMap",
] as const;

type MaterialTextureSlot = (typeof MATERIAL_TEXTURE_SLOTS)[number];

type MaterialWithTextureSlots = THREE.Material &
  Partial<Record<MaterialTextureSlot, unknown>>;

interface ObjectWithGeometry {
  geometry?: unknown;
}

interface ObjectWithMaterial {
  material?: unknown;
}

/**
 * Scope-aware Three.js GPU resource lifecycle tracker.
 *
 * Tracks `BufferGeometry`, `Material`, `Texture`, and arbitrary `DisposableResource`
 * instances under `"engine"` or `"scene"` scopes, deduplicating shared references
 * so `.dispose()` is invoked safely without redundant or premature disposal.
 */
export class ResourceManager implements IResourceManager {
  private readonly scopes: Record<ResourceScope, Set<DisposableResource>> = {
    engine: new Set<DisposableResource>(),
    scene: new Set<DisposableResource>(),
  };

  /**
   * Registers a disposable resource under the given lifecycle scope.
   */
  public track<T extends DisposableResource>(
    resource: T,
    scope: ResourceScope = "scene"
  ): T {
    this.scopes[scope].add(resource);
    return resource;
  }

  /**
   * Recursively walks an `Object3D` subtree and tracks all geometries,
   * materials, and standard material texture map slots under the given scope.
   */
  public trackObject3D(
    root: THREE.Object3D,
    scope: ResourceScope = "scene"
  ): void {
    root.traverse((object) => {
      const geometry = (object as ObjectWithGeometry).geometry;
      if (geometry instanceof THREE.BufferGeometry) {
        this.track(geometry, scope);
      }

      const material = (object as ObjectWithMaterial).material;
      if (Array.isArray(material)) {
        for (const entry of material) {
          if (entry instanceof THREE.Material) {
            this.trackMaterial(entry, scope);
          }
        }
      } else if (material instanceof THREE.Material) {
        this.trackMaterial(material, scope);
      }
    });
  }

  /**
   * Disposes all resources tracked in `scope` that are not still retained by
   * the other scope, then clears `scope`.
   */
  public disposeScope(scope: ResourceScope): void {
    const targetSet = this.scopes[scope];
    if (targetSet.size === 0) {
      return;
    }

    const otherScope: ResourceScope = scope === "engine" ? "scene" : "engine";
    const otherSet = this.scopes[otherScope];
    const snapshot = Array.from(targetSet);

    // Clear before disposing so counts reset even if a resource throws,
    // and re-entrant checks see the updated ownership state.
    targetSet.clear();

    for (const resource of snapshot) {
      if (otherSet.has(resource)) {
        continue;
      }

      try {
        resource.dispose();
      } catch {
        // Isolate faulty disposals so remaining GPU resources are still freed.
      }
    }
  }

  /**
   * Disposes scene-scoped resources first, then engine-scoped resources.
   */
  public disposeAll(): void {
    this.disposeScope("scene");
    this.disposeScope("engine");
  }

  /**
   * Returns current unique tracked resource counts per scope.
   */
  public getTrackedCounts(): ResourceCounts {
    return {
      engine: this.scopes.engine.size,
      scene: this.scopes.scene.size,
    };
  }

  private trackMaterial(
    material: THREE.Material,
    scope: ResourceScope
  ): void {
    this.track(material, scope);

    const slotted = material as MaterialWithTextureSlots;
    for (const slot of MATERIAL_TEXTURE_SLOTS) {
      const texture = slotted[slot];
      if (texture instanceof THREE.Texture) {
        this.track(texture, scope);
      }
    }
  }
}
