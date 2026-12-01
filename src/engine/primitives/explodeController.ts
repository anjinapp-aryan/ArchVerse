/**
 * Deterministic Exploded View Controller for ArchVerse Phase 4 architectural primitives.
 *
 * Adapted from:
 * - `Moh4696/open-3d-skills` (`skills/exploded-view/assets/explode.js`, MIT License):
 *   overlapping staged window calculation (`w = 2 / (n + 1)`) and smoothstep easing.
 * - `lhlGitHub/threejs-architecture-effects` (MIT License):
 *   deterministic `0..1` normalized progress timeline with reversible scrubbing and
 *   exact boundary rest/target guarantees.
 */

import * as THREE from "three";
import type {
  PrimitiveInstance,
  PrimitiveInternalPart,
} from "./primitiveTypes";

export interface ActivePartLabel {
  readonly id: string;
  readonly primitiveId: string;
  readonly label: string;
  readonly role: PrimitiveInternalPart["role"];
  readonly worldPosition: THREE.Vector3;
}

interface RegisteredExplodeEntry {
  readonly primitive: PrimitiveInstance;
  readonly sortedStages: readonly number[];
  readonly stageIndexByValue: ReadonlyMap<number, number>;
  progress: number;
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

function smoothstep01(t: number): number {
  return t * t * (3 - 2 * t);
}

function isObjectTreeVisible(object: THREE.Object3D, stopAt: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object;
  while (current !== null) {
    if (!current.visible) {
      return false;
    }
    if (current === stopAt) {
      break;
    }
    current = current.parent;
  }
  return true;
}

/**
 * Computes a deterministic, smoothstep-eased local progress `[0, 1]` for a single
 * explosion stage given an assembly/primitive normalized `globalProgress` in `[0, 1]`.
 *
 * Uses overlapping stage windows of width `w = 2 / (n + 1)` (half-window overlap)
 * adapted from `Moh4696/open-3d-skills` (MIT) and deterministic boundary clamping
 * from `lhlGitHub/threejs-architecture-effects` (MIT):
 * - Always returns exact `0` when `globalProgress <= 0` (or non-finite).
 * - Always returns exact `1` when `globalProgress >= 1`.
 */
export function computeStagedProgress(
  globalProgress: number,
  stage: number,
  totalStages: number
): number {
  if (!Number.isFinite(globalProgress) || globalProgress <= 0) {
    return 0;
  }
  if (globalProgress >= 1) {
    return 1;
  }

  const stageCount =
    Number.isFinite(totalStages) && totalStages > 1
      ? Math.floor(totalStages)
      : 1;

  if (stageCount <= 1) {
    return smoothstep01(globalProgress);
  }

  const normalizedStage = Number.isFinite(stage)
    ? Math.min(Math.max(stage, 0), stageCount - 1)
    : 0;
  const windowWidth = 2 / (stageCount + 1);
  const start = (normalizedStage * windowWidth) / 2;
  const localT = clamp01((globalProgress - start) / windowWidth);

  return smoothstep01(localT);
}

/**
 * Manages deterministic assembly-level and per-primitive exploded view transitions
 * across registered `PrimitiveInstance` objects without mutating rest/offset vectors.
 */
export class ExplodeController {
  private readonly entries = new Map<string, RegisteredExplodeEntry>();
  private assemblyProgress = 0;

  constructor(primitives: readonly PrimitiveInstance[] = []) {
    if (primitives.length > 0) {
      this.register(primitives);
    }
  }

  /**
   * Registers one or more `PrimitiveInstance` objects for exploded-view control.
   * Re-registering an existing primitive id replaces its registration cleanly.
   */
  public register(
    primitives: PrimitiveInstance | readonly PrimitiveInstance[]
  ): void {
    const list = Array.isArray(primitives) ? primitives : [primitives];

    for (const primitive of list) {
      const stageSet = new Set<number>();
      for (const part of primitive.internalParts) {
        stageSet.add(part.stage);
      }

      const sortedStages = Array.from(stageSet).sort((a, b) => a - b);
      const stageIndexByValue = new Map<number, number>();
      sortedStages.forEach((stageValue, index) => {
        stageIndexByValue.set(stageValue, index);
      });

      const entry: RegisteredExplodeEntry = {
        primitive,
        sortedStages,
        stageIndexByValue,
        progress: this.assemblyProgress,
      };

      this.entries.set(primitive.id, entry);
      this.applyEntryProgress(entry);
    }
  }

  /**
   * Unregisters a primitive by id, optionally restoring its parts to `restPosition`.
   */
  public unregister(primitiveId: string, restoreRestPosition = true): void {
    const entry = this.entries.get(primitiveId);
    if (!entry) {
      return;
    }

    if (restoreRestPosition) {
      entry.progress = 0;
      this.applyEntryProgress(entry);
    }

    this.entries.delete(primitiveId);
  }

  /**
   * Sets the assembly-level explosion progress in `[0, 1]` across all registered
   * primitives deterministically.
   */
  public setExplodeProgress(progress: number): void {
    const clamped = clamp01(progress);
    this.assemblyProgress = clamped;

    for (const entry of this.entries.values()) {
      entry.progress = clamped;
      this.applyEntryProgress(entry);
    }
  }

  /**
   * Sets the explosion progress in `[0, 1]` for a single registered primitive.
   */
  public setPrimitiveExplodeProgress(
    primitiveId: string,
    progress: number
  ): void {
    const entry = this.entries.get(primitiveId);
    if (!entry) {
      return;
    }

    entry.progress = clamp01(progress);
    this.applyEntryProgress(entry);
  }

  /**
   * Returns the current explosion progress `[0, 1]` for a specific primitive,
   * or the assembly-level progress when `primitiveId` is omitted.
   */
  public getExplodeProgress(primitiveId?: string): number {
    if (primitiveId !== undefined) {
      return this.entries.get(primitiveId)?.progress ?? 0;
    }
    return this.assemblyProgress;
  }

  /**
   * Collects world-space part metadata for leader-line annotations and internal
   * inspection, scoped to `primitiveId` when provided or across all primitives.
   */
  public getActivePartLabels(primitiveId?: string): ActivePartLabel[] {
    const labels: ActivePartLabel[] = [];

    if (primitiveId !== undefined) {
      const entry = this.entries.get(primitiveId);
      if (entry) {
        this.collectPrimitivePartLabels(entry.primitive, labels);
      }
      return labels;
    }

    for (const entry of this.entries.values()) {
      this.collectPrimitivePartLabels(entry.primitive, labels);
    }

    return labels;
  }

  /**
   * Returns the ids of all currently registered primitives.
   */
  public getRegisteredPrimitiveIds(): string[] {
    return Array.from(this.entries.keys());
  }

  /**
   * Restores all registered primitive parts to their exact `restPosition` and
   * resets assembly and per-primitive progress values to `0`.
   */
  public reset(): void {
    this.assemblyProgress = 0;

    for (const entry of this.entries.values()) {
      entry.progress = 0;
      this.applyEntryProgress(entry);
    }
  }

  /**
   * Clears all registered primitive references and resets controller progress.
   */
  public dispose(): void {
    this.entries.clear();
    this.assemblyProgress = 0;
  }

  private applyEntryProgress(entry: RegisteredExplodeEntry): void {
    const { primitive, sortedStages, stageIndexByValue, progress } = entry;
    const totalStages = sortedStages.length;

    if (primitive.internalParts.length === 0) {
      return;
    }

    if (progress <= 0) {
      for (const part of primitive.internalParts) {
        part.object.position.copy(part.restPosition);
      }
      primitive.root.updateMatrixWorld(true);
      return;
    }

    if (progress >= 1) {
      for (const part of primitive.internalParts) {
        part.object.position.copy(part.restPosition).add(part.explodedOffset);
      }
      primitive.root.updateMatrixWorld(true);
      return;
    }

    for (const part of primitive.internalParts) {
      const stageIndex = stageIndexByValue.get(part.stage) ?? 0;
      const stagedProgress = computeStagedProgress(
        progress,
        stageIndex,
        totalStages
      );

      if (stagedProgress <= 0) {
        part.object.position.copy(part.restPosition);
      } else if (stagedProgress >= 1) {
        part.object.position.copy(part.restPosition).add(part.explodedOffset);
      } else {
        part.object.position
          .copy(part.restPosition)
          .addScaledVector(part.explodedOffset, stagedProgress);
      }
    }

    primitive.root.updateMatrixWorld(true);
  }

  private collectPrimitivePartLabels(
    primitive: PrimitiveInstance,
    out: ActivePartLabel[]
  ): void {
    if (primitive.internalParts.length === 0 || !primitive.root.visible) {
      return;
    }

    primitive.root.updateMatrixWorld(true);

    for (const part of primitive.internalParts) {
      if (!isObjectTreeVisible(part.object, primitive.root)) {
        continue;
      }

      const worldPosition = part.object.getWorldPosition(new THREE.Vector3());
      out.push({
        id: part.partId,
        primitiveId: primitive.id,
        label: part.label,
        role: part.role,
        worldPosition,
      });
    }
  }
}
