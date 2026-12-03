// Adapted from open-3d-skills (https://github.com/Moh4696/open-3d-skills), MIT License, Copyright (c) 2026 exploraX.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  CameraPresetId,
  CameraPresetMap,
  CameraVantage,
} from "@/engine/core/engineTypes";
import type { ViewportDimensions } from "@/engines/visual/viewportContract";
import {
  DEFAULT_CAMERA_PRESETS,
  cloneCameraPresets,
  computePortraitAdjustedFov,
} from "./cameraPresets";

export interface CameraManagerOptions {
  readonly presets?: CameraPresetMap;
  readonly initialPreset?: CameraPresetId;
  readonly defaultFovDeg?: number;
  readonly near?: number;
  readonly far?: number;
  readonly transitionDurationSec?: number;
}

interface ActiveCameraFlight {
  elapsedSec: number;
  readonly durationSec: number;
  readonly startPos: THREE.Vector3;
  readonly endPos: THREE.Vector3;
  readonly startTarget: THREE.Vector3;
  readonly endTarget: THREE.Vector3;
  readonly startFov: number;
  readonly targetBaseFov: number;
  endFov: number;
}

const DEFAULT_BASE_FOV_DEG = 38;
const DEFAULT_TRANSITION_DURATION_SEC = 0.55;
const DEFAULT_OUTLINE_STROKE_PX = 1.5;

function cubicEaseInOut(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Owns the persistent `THREE.PerspectiveCamera` and `OrbitControls` instance,
 * supporting StrictMode-safe DOM attach/detach, portrait FOV adaptation,
 * cubic preset flights, and idle-frame detection.
 */
export class CameraManager {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private presets: CameraPresetMap;
  private activePreset: CameraPresetId;
  private readonly defaultFovDeg: number;
  private readonly transitionDurationSec: number;

  private baseFovDeg: number;
  private aspect = 1;
  private connectedElement: HTMLElement | null = null;
  private flight: ActiveCameraFlight | null = null;
  private dirty = true;
  private isUpdatingControls = false;
  private disposed = false;

  private readonly onControlsStart = (): void => {
    // Cancel programmatic flight immediately when the user grabs the viewport.
    this.flight = null;
  };

  private readonly onControlsChange = (): void => {
    if (!this.isUpdatingControls) {
      this.dirty = true;
    }
  };

  constructor(options: CameraManagerOptions = {}) {
    this.presets = cloneCameraPresets(
      options.presets ?? DEFAULT_CAMERA_PRESETS
    );
    this.activePreset = options.initialPreset ?? "isometric";
    this.defaultFovDeg = options.defaultFovDeg ?? DEFAULT_BASE_FOV_DEG;
    this.transitionDurationSec =
      options.transitionDurationSec ?? DEFAULT_TRANSITION_DURATION_SEC;

    const initialVantage = this.getVantage(this.activePreset);
    this.baseFovDeg = initialVantage.fov ?? this.defaultFovDeg;

    this.camera = new THREE.PerspectiveCamera(
      this.baseFovDeg,
      this.aspect,
      options.near ?? 0.1,
      options.far ?? 120
    );

    this.controls = new OrbitControls(this.camera);
    this.controls.enableRotate = true;
    this.controls.enablePan = true;
    this.controls.enableZoom = true;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 32;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.screenSpacePanning = false;

    this.controls.addEventListener("start", this.onControlsStart);
    this.controls.addEventListener("change", this.onControlsChange);

    this.applyPreset(this.activePreset, true);
  }

  /**
   * Idempotently connects `OrbitControls` listeners to the host DOM element.
   */
  public connect(el: HTMLElement): void {
    if (this.disposed) {
      return;
    }
    if (this.connectedElement === el) {
      return;
    }
    if (this.connectedElement !== null) {
      this.disconnect();
    }

    this.controls.connect(el);
    this.connectedElement = el;
    if (el.style) {
      el.style.touchAction = "none";
    }
    this.dirty = true;
  }

  /**
   * Idempotently disconnects `OrbitControls` listeners without destroying camera state.
   */
  public disconnect(): void {
    if (this.connectedElement === null) {
      return;
    }

    this.controls.disconnect();
    this.connectedElement = null;
  }

  /**
   * Fully tears down listeners and control bindings. Safe to call multiple times.
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.flight = null;
    if (this.connectedElement !== null) {
      this.connectedElement = null;
      // In three@0.187.0, OrbitControls.dispose() delegates directly to disconnect()
      // and throws if domElement is null; only invoke when currently connected.
      this.controls.dispose();
    }
    this.controls.removeEventListener("start", this.onControlsStart);
    this.controls.removeEventListener("change", this.onControlsChange);
  }

  /**
   * Replaces the active preset map (e.g. when loading a scene with custom framing)
   * and calibrates `OrbitControls` distance bounds for close-up inspection and
   * full-sheet overview without clipping.
   */
  public setPresets(presets: CameraPresetMap): void {
    this.presets = cloneCameraPresets(presets);
    let maxPresetDist = 32;
    let minPresetDist = Number.POSITIVE_INFINITY;
    for (const vantage of Object.values(this.presets)) {
      if (!vantage) continue;
      const dx = vantage.position[0] - vantage.target[0];
      const dy = vantage.position[1] - vantage.target[1];
      const dz = vantage.position[2] - vantage.target[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist * 1.25 > maxPresetDist) {
        maxPresetDist = Math.ceil(dist * 1.25);
      }
      if (dist > 0) {
        minPresetDist = Math.min(minPresetDist, dist);
      }
    }
    this.controls.maxDistance = maxPresetDist;
    if (Number.isFinite(minPresetDist)) {
      this.controls.minDistance = Math.min(
        3,
        Math.max(1.25, Number((minPresetDist * 0.18).toFixed(2)))
      );
    }
  }

  /**
   * Transitions (or snaps when `immediate` or `prefers-reduced-motion` is true)
   * to the specified blueprint camera preset.
   */
  public applyPreset(preset: CameraPresetId, immediate = false): void {
    if (this.disposed) {
      return;
    }

    const vantage = this.getVantage(preset);
    this.activePreset = preset;
    this.flyToVantage(vantage, immediate);
  }

  /**
   * Smoothly transitions (or snaps when `immediate` or `prefers-reduced-motion`
   * is true) to an arbitrary target `CameraVantage`, cancelling automatically if
   * the user grabs `OrbitControls`. Never mutates simulation state.
   */
  public flyToVantage(vantage: CameraVantage, immediate = false): void {
    if (this.disposed) {
      return;
    }

    const targetBaseFov = vantage.fov ?? this.defaultFovDeg;
    this.baseFovDeg = targetBaseFov;
    const targetFov = computePortraitAdjustedFov(targetBaseFov, this.aspect);

    const targetDist = Math.hypot(
      vantage.position[0] - vantage.target[0],
      vantage.position[1] - vantage.target[1],
      vantage.position[2] - vantage.target[2]
    );
    if (targetDist > 0) {
      this.controls.minDistance = Math.min(
        this.controls.minDistance,
        Math.max(1.1, targetDist * 0.45)
      );
      this.controls.maxDistance = Math.max(
        this.controls.maxDistance,
        Math.ceil(targetDist * 1.25)
      );
    }

    const alreadyAtTarget =
      Math.abs(this.camera.position.x - vantage.position[0]) < 1e-4 &&
      Math.abs(this.camera.position.y - vantage.position[1]) < 1e-4 &&
      Math.abs(this.camera.position.z - vantage.position[2]) < 1e-4 &&
      Math.abs(this.controls.target.x - vantage.target[0]) < 1e-4 &&
      Math.abs(this.controls.target.y - vantage.target[1]) < 1e-4 &&
      Math.abs(this.controls.target.z - vantage.target[2]) < 1e-4 &&
      Math.abs(this.camera.fov - targetFov) < 1e-3;

    const shouldSnap =
      immediate ||
      alreadyAtTarget ||
      this.transitionDurationSec <= 0 ||
      prefersReducedMotion();

    if (shouldSnap) {
      this.flight = null;
      this.camera.position.set(
        vantage.position[0],
        vantage.position[1],
        vantage.position[2]
      );
      this.controls.target.set(
        vantage.target[0],
        vantage.target[1],
        vantage.target[2]
      );
      if (this.camera.fov !== targetFov) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
      this.syncControlsImmediate();
      this.dirty = true;
      return;
    }

    // Clear any residual damping inertia before launching the vantage flight.
    this.syncControlsImmediate();

    this.flight = {
      elapsedSec: 0,
      durationSec: this.transitionDurationSec,
      startPos: this.camera.position.clone(),
      endPos: new THREE.Vector3(
        vantage.position[0],
        vantage.position[1],
        vantage.position[2]
      ),
      startTarget: this.controls.target.clone(),
      endTarget: new THREE.Vector3(
        vantage.target[0],
        vantage.target[1],
        vantage.target[2]
      ),
      startFov: this.camera.fov,
      targetBaseFov,
      endFov: targetFov,
    };
    this.dirty = true;
  }

  /**
   * Returns the current camera position, orbit target, and base vertical FOV.
   */
  public getCurrentVantage(): CameraVantage {
    return {
      position: [
        this.camera.position.x,
        this.camera.position.y,
        this.camera.position.z,
      ],
      target: [
        this.controls.target.x,
        this.controls.target.y,
        this.controls.target.z,
      ],
      fov: this.baseFovDeg,
    };
  }

  /**
   * Restores the currently selected camera preset vantage after manual orbit/pan.
   */
  public reset(immediate = false): void {
    this.applyPreset(this.activePreset, immediate);
  }

  /**
   * Updates camera aspect ratio and portrait-adjusted FOV for the given viewport.
   */
  public resize(dims: ViewportDimensions): void {
    const safeWidth = Number.isFinite(dims.width) ? Math.max(dims.width, 1) : 1;
    const safeHeight = Number.isFinite(dims.height)
      ? Math.max(dims.height, 1)
      : 1;
    const nextAspect = safeWidth / safeHeight;

    this.aspect = nextAspect;
    this.camera.aspect = nextAspect;

    const nextFov = computePortraitAdjustedFov(this.baseFovDeg, nextAspect);
    if (this.flight !== null) {
      this.flight.endFov = computePortraitAdjustedFov(
        this.flight.targetBaseFov,
        nextAspect
      );
    } else if (this.camera.fov !== nextFov) {
      this.camera.fov = nextFov;
    }

    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /**
   * Advances preset flights and OrbitControls damping.
   * Returns `true` when the camera or target changed so idle frames can be skipped.
   */
  public update(dtSec: number): boolean {
    if (this.disposed) {
      return false;
    }

    const safeDt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    let flightMoved = false;

    if (this.flight !== null) {
      this.flight.elapsedSec += safeDt;
      const rawT =
        this.flight.durationSec > 0
          ? Math.min(1, this.flight.elapsedSec / this.flight.durationSec)
          : 1;
      const eased = cubicEaseInOut(rawT);

      this.camera.position.lerpVectors(
        this.flight.startPos,
        this.flight.endPos,
        eased
      );
      this.controls.target.lerpVectors(
        this.flight.startTarget,
        this.flight.endTarget,
        eased
      );

      const nextFov = THREE.MathUtils.lerp(
        this.flight.startFov,
        this.flight.endFov,
        eased
      );
      if (Math.abs(this.camera.fov - nextFov) > 1e-4) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }

      if (rawT >= 1) {
        this.flight = null;
      }
      flightMoved = true;
    }

    this.isUpdatingControls = true;
    let controlsMoved = false;
    try {
      controlsMoved = this.controls.update(safeDt);
    } finally {
      this.isUpdatingControls = false;
    }

    const wasDirty = this.dirty;
    this.dirty = false;

    return flightMoved || controlsMoved || wasDirty;
  }

  /**
   * Computes view-space pixel scale (`uPx`) for inverted-hull outline shaders
   * so silhouette stroke width remains consistent in screen pixels across depths.
   */
  public getOutlinePixelScale(
    viewportHeight: number,
    strokePx = DEFAULT_OUTLINE_STROKE_PX
  ): number {
    const safeHeight =
      Number.isFinite(viewportHeight) && viewportHeight > 0
        ? viewportHeight
        : 1;
    const safeStroke =
      Number.isFinite(strokePx) && strokePx >= 0 ? strokePx : 0;
    const halfFovRad = THREE.MathUtils.degToRad(this.camera.fov * 0.5);

    return (safeStroke * 2 * Math.tan(halfFovRad)) / safeHeight;
  }

  public getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  public getControls(): OrbitControls {
    return this.controls;
  }

  public getActivePreset(): CameraPresetId {
    return this.activePreset;
  }

  public getPresets(): CameraPresetMap {
    return cloneCameraPresets(this.presets);
  }

  public isTransitioning(): boolean {
    return this.flight !== null;
  }

  public isConnected(): boolean {
    return this.connectedElement !== null;
  }

  private getVantage(preset: CameraPresetId): CameraVantage {
    return this.presets[preset] ?? DEFAULT_CAMERA_PRESETS[preset];
  }

  private syncControlsImmediate(): void {
    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.isUpdatingControls = true;
    try {
      this.controls.update();
    } finally {
      this.isUpdatingControls = false;
      this.controls.enableDamping = prevDamping;
    }
  }
}
