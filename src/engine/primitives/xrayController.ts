/**
 * Safe X-Ray Casing & Internal Visualization Controller for ArchVerse Phase 4.
 *
 * Adapted from:
 * - `Moh4696/open-3d-skills` (`skills/exploded-view/assets/explode.js` `Xray` &
 *   `Picker` opacity-threshold picking hook, MIT License).
 * - `lhlGitHub/threejs-architecture-effects` (MIT License): deterministic state
 *   restoration and clean multi-pass rendering discipline.
 *
 * Hardened for `three@0.187.0` ink-drafted assemblies:
 * - Isolates shell materials via per-primitive cloned material instances so shared
 *   non-shell materials are never mutated.
 * - Preserves `LineSegments` ink outlines and sets explicit renderOrder separation
 *   (internal opaque parts `renderOrder = 1`, translucent shells `renderOrder = 2`,
 *   shell outlines `renderOrder = 3`) to eliminate depth-sorting artifacts.
 */

import * as THREE from "three";
import type { PrimitiveInstance } from "./primitiveTypes";

const XRAY_PICK_OPACITY_THRESHOLD = 0.3;
const INTERNAL_RENDER_ORDER = 1;
const SHELL_RENDER_ORDER = 2;
const SHELL_EDGE_RENDER_ORDER = 3;

interface CachedMaterialState {
  readonly material: THREE.Material;
  readonly opacity: number;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly polygonOffset: boolean;
}

interface ManagedShellMesh {
  readonly mesh: THREE.Mesh;
  readonly originalMaterial: THREE.Material | THREE.Material[];
  readonly originalRenderOrder: number;
  readonly hadXrayTransparentFlag: boolean;
  readonly originalXrayTransparentFlag: unknown;
  readonly clonedMaterials: readonly CachedMaterialState[];
}

interface ManagedRenderOrderObject {
  readonly object: THREE.Object3D;
  readonly originalRenderOrder: number;
}

interface RegisteredXrayEntry {
  readonly primitive: PrimitiveInstance;
  readonly shellMeshes: readonly ManagedShellMesh[];
  readonly internalMeshes: readonly ManagedRenderOrderObject[];
  readonly internalLineSegments: readonly ManagedRenderOrderObject[];
  readonly shellLineSegments: readonly ManagedRenderOrderObject[];
  readonly ownedClones: readonly THREE.Material[];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function cloneAndCacheMaterial(
  source: THREE.Material,
  cloneCache: Map<THREE.Material, THREE.Material>,
  ownedClones: THREE.Material[]
): CachedMaterialState {
  let cloned = cloneCache.get(source);
  if (!cloned) {
    cloned = source.clone();
    cloneCache.set(source, cloned);
    ownedClones.push(cloned);
  }

  return {
    material: cloned,
    opacity: source.opacity,
    transparent: source.transparent,
    depthWrite: source.depthWrite,
    polygonOffset: source.polygonOffset,
  };
}

/**
 * Controls global and primitive-scoped X-Ray visualization across registered
 * `PrimitiveInstance` objects without depth-sorting artifacts or material leaks.
 */
export class XrayController {
  private readonly entries = new Map<string, RegisteredXrayEntry>();
  private enabled = false;
  private scopedPrimitiveId: string | null = null;

  constructor(primitives: readonly PrimitiveInstance[] = []) {
    if (primitives.length > 0) {
      this.register(primitives);
    }
  }

  /**
   * Registers one or more `PrimitiveInstance` objects, caching original shell
   * material properties and isolating shell meshes with per-primitive clones.
   */
  public register(
    primitives: PrimitiveInstance | readonly PrimitiveInstance[]
  ): void {
    const list = Array.isArray(primitives) ? primitives : [primitives];

    for (const primitive of list) {
      if (this.entries.has(primitive.id)) {
        this.unregister(primitive.id);
      }

      const entry = this.buildEntry(primitive);
      this.entries.set(primitive.id, entry);

      const shouldApply =
        this.enabled &&
        (this.scopedPrimitiveId === null ||
          this.scopedPrimitiveId === primitive.id);

      if (shouldApply) {
        this.applyXrayToEntry(entry);
      }
    }
  }

  /**
   * Restores original materials/render orders for `primitiveId`, disposes any
   * controller-owned shell material clones, and removes the registration.
   */
  public unregister(primitiveId: string): void {
    const entry = this.entries.get(primitiveId);
    if (!entry) {
      return;
    }

    this.teardownEntry(entry);
    this.entries.delete(primitiveId);
  }

  /**
   * Enables or disables X-Ray mode globally (`scopePrimitiveId == null`) or
   * scoped to a single primitive id.
   */
  public setXrayEnabled(
    enabled: boolean,
    scopePrimitiveId?: string | null
  ): void {
    if (!enabled) {
      this.enabled = false;
      this.scopedPrimitiveId = null;

      for (const entry of this.entries.values()) {
        this.restoreEntry(entry);
      }
      return;
    }

    const normalizedScope =
      scopePrimitiveId !== undefined &&
      scopePrimitiveId !== null &&
      scopePrimitiveId.length > 0
        ? scopePrimitiveId
        : null;

    this.enabled = true;
    this.scopedPrimitiveId = normalizedScope;

    for (const entry of this.entries.values()) {
      const activeForEntry =
        normalizedScope === null || normalizedScope === entry.primitive.id;
      if (activeForEntry) {
        this.applyXrayToEntry(entry);
      } else {
        this.restoreEntry(entry);
      }
    }
  }

  /**
   * Returns `true` if X-Ray mode is currently enabled.
   */
  public isXrayEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Returns the active primitive scope id when X-Ray is scoped to one primitive,
   * or `null` when global or disabled.
   */
  public getScopedPrimitiveId(): string | null {
    return this.scopedPrimitiveId;
  }

  /**
   * Returns the ids of all currently registered primitives.
   */
  public getRegisteredPrimitiveIds(): string[] {
    return Array.from(this.entries.keys());
  }

  /**
   * Restores all registered primitives to their original materials and render
   * orders, disposes all cloned shell materials, and resets X-Ray state.
   */
  public clear(): void {
    for (const entry of this.entries.values()) {
      this.teardownEntry(entry);
    }

    this.entries.clear();
    this.enabled = false;
    this.scopedPrimitiveId = null;
  }

  /**
   * Alias for `clear()` to satisfy lifecycle disposal contracts.
   */
  public dispose(): void {
    this.clear();
  }

  private buildEntry(primitive: PrimitiveInstance): RegisteredXrayEntry {
    const shellMeshSet = new Set<THREE.Mesh>(primitive.xrayShellMeshes);
    const cloneCache = new Map<THREE.Material, THREE.Material>();
    const ownedClones: THREE.Material[] = [];
    const shellMeshes: ManagedShellMesh[] = [];

    for (const mesh of shellMeshSet) {
      const originalMaterial = mesh.material;
      const isMaterialArray = Array.isArray(originalMaterial);
      const sourceMaterials = isMaterialArray
        ? originalMaterial
        : [originalMaterial];

      const clonedMaterials = sourceMaterials.map((mat) =>
        cloneAndCacheMaterial(mat, cloneCache, ownedClones)
      );

      if (isMaterialArray) {
        mesh.material = clonedMaterials.map((state) => state.material);
      } else {
        const first = clonedMaterials[0];
        if (first) {
          mesh.material = first.material;
        }
      }

      const hadXrayTransparentFlag = Object.prototype.hasOwnProperty.call(
        mesh.userData,
        "isXrayTransparent"
      );

      shellMeshes.push({
        mesh,
        originalMaterial,
        originalRenderOrder: mesh.renderOrder,
        hadXrayTransparentFlag,
        originalXrayTransparentFlag: mesh.userData.isXrayTransparent,
        clonedMaterials,
      });
    }

    const internalMeshSet = new Set<THREE.Mesh>();
    const internalLineSet = new Set<THREE.LineSegments>();

    for (const part of primitive.internalParts) {
      if (part.role === "casing") {
        continue;
      }

      part.object.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (
            !shellMeshSet.has(obj) &&
            obj.userData.inkRole !== "silhouette"
          ) {
            internalMeshSet.add(obj);
          }
        } else if (obj instanceof THREE.LineSegments) {
          internalLineSet.add(obj);
        }
      });
    }

    const shellLineSet = new Set<THREE.LineSegments>();
    primitive.root.traverse((obj) => {
      if (obj instanceof THREE.LineSegments && !internalLineSet.has(obj)) {
        shellLineSet.add(obj);
      }
    });

    const internalMeshes: ManagedRenderOrderObject[] = Array.from(
      internalMeshSet
    ).map((mesh) => ({
      object: mesh,
      originalRenderOrder: mesh.renderOrder,
    }));

    const internalLineSegments: ManagedRenderOrderObject[] = Array.from(
      internalLineSet
    ).map((lines) => ({
      object: lines,
      originalRenderOrder: lines.renderOrder,
    }));

    const shellLineSegments: ManagedRenderOrderObject[] = Array.from(
      shellLineSet
    ).map((lines) => ({
      object: lines,
      originalRenderOrder: lines.renderOrder,
    }));

    return {
      primitive,
      shellMeshes,
      internalMeshes,
      internalLineSegments,
      shellLineSegments,
      ownedClones,
    };
  }

  private applyXrayToEntry(entry: RegisteredXrayEntry): void {
    const targetOpacity = clamp01(entry.primitive.xrayConfig.shellOpacity);

    for (const item of entry.internalMeshes) {
      item.object.renderOrder = INTERNAL_RENDER_ORDER;
    }

    for (const item of entry.internalLineSegments) {
      item.object.renderOrder = INTERNAL_RENDER_ORDER;
    }

    for (const item of entry.shellLineSegments) {
      item.object.renderOrder = SHELL_EDGE_RENDER_ORDER;
    }

    for (const shell of entry.shellMeshes) {
      shell.mesh.renderOrder = SHELL_RENDER_ORDER;

      for (const state of shell.clonedMaterials) {
        state.material.transparent = true;
        state.material.opacity = targetOpacity;
        state.material.depthWrite = false;
        state.material.polygonOffset = false;
        state.material.needsUpdate = true;
      }

      if (targetOpacity < XRAY_PICK_OPACITY_THRESHOLD) {
        shell.mesh.userData.isXrayTransparent = true;
      } else {
        delete shell.mesh.userData.isXrayTransparent;
      }
    }
  }

  private restoreEntry(entry: RegisteredXrayEntry): void {
    for (const item of entry.internalMeshes) {
      item.object.renderOrder = item.originalRenderOrder;
    }

    for (const item of entry.internalLineSegments) {
      item.object.renderOrder = item.originalRenderOrder;
    }

    for (const item of entry.shellLineSegments) {
      item.object.renderOrder = item.originalRenderOrder;
    }

    for (const shell of entry.shellMeshes) {
      shell.mesh.renderOrder = shell.originalRenderOrder;

      for (const state of shell.clonedMaterials) {
        state.material.opacity = state.opacity;
        state.material.transparent = state.transparent;
        state.material.depthWrite = state.depthWrite;
        state.material.polygonOffset = state.polygonOffset;
        state.material.needsUpdate = true;
      }

      if (shell.hadXrayTransparentFlag) {
        shell.mesh.userData.isXrayTransparent =
          shell.originalXrayTransparentFlag;
      } else {
        delete shell.mesh.userData.isXrayTransparent;
      }
    }
  }

  private teardownEntry(entry: RegisteredXrayEntry): void {
    this.restoreEntry(entry);

    for (const shell of entry.shellMeshes) {
      shell.mesh.material = shell.originalMaterial;
    }

    for (const clone of entry.ownedClones) {
      clone.dispose();
    }
  }
}
