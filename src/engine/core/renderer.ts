import * as THREE from "three";
import type { ViewportDimensions } from "@/engines/visual/viewportContract";
import type { EngineRenderStats, RendererConfig } from "./engineTypes";

const MAX_SUPPORTED_DPR = 2;

/**
 * Typed error raised when WebGL context or renderer creation fails so the
 * host viewport can transition cleanly into fallback UI.
 */
export class WebGLInitializationError extends Error {
  public override readonly cause?: unknown;

  constructor(
    message = "Unable to initialize WebGL rendering context.",
    cause?: unknown
  ) {
    super(message);
    this.name = "WebGLInitializationError";
    this.cause = cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Checks WebGL2/WebGL1 availability with full SSR and headless environment guards.
 */
export function isWebGLAvailable(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  try {
    const canvas = document.createElement("canvas");
    if (typeof canvas.getContext !== "function") {
      return false;
    }

    const hasWebGL2 =
      typeof window.WebGL2RenderingContext !== "undefined" &&
      canvas.getContext("webgl2") !== null;
    if (hasWebGL2) {
      return true;
    }

    const hasWebGL1 =
      typeof window.WebGLRenderingContext !== "undefined" &&
      (canvas.getContext("webgl") !== null ||
        canvas.getContext("experimental-webgl") !== null);
    return hasWebGL1;
  } catch {
    return false;
  }
}

/**
 * Manages a single persistent `THREE.WebGLRenderer` instance across route swaps,
 * React StrictMode remounts, DPR updates, and WebGL context loss/restoration.
 */
export class PersistentRenderer {
  /**
   * Total number of `PersistentRenderer` instances ever constructed in this
   * JS realm. Used by viewport diagnostics to prove the single-renderer rule
   * (it must stay at 1 across 2D/3D switches and route changes).
   */
  private static constructedCount = 0;

  /** Returns the total number of `PersistentRenderer` instances constructed. */
  public static getConstructedCount(): number {
    return PersistentRenderer.constructedCount;
  }

  /** Stable identity, assigned once at construction. */
  public readonly rendererId: number;
  private readonly config: RendererConfig;
  private paused = false;
  private framesRendered = 0;
  private renderer: THREE.WebGLRenderer | null = null;
  private container: HTMLElement | null = null;
  private contextLost = false;
  private disposed = false;
  private onContextLost?: () => void;
  private onContextRestored?: () => void;

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.onContextLost?.();
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.onContextRestored?.();
  };

  constructor(config: RendererConfig = {}) {
    this.config = config;
    PersistentRenderer.constructedCount += 1;
    this.rendererId = PersistentRenderer.constructedCount;
  }

  /**
   * Pauses or resumes WebGL draws. Pausing never disposes the renderer, its
   * context, or any GPU resources; `render()` simply becomes a no-op.
   * Returns `true` when the paused state actually changed.
   */
  public setPaused(paused: boolean): boolean {
    if (this.paused === paused) {
      return false;
    }
    this.paused = paused;
    return true;
  }

  /** Whether draws are currently paused. */
  public isPaused(): boolean {
    return this.paused;
  }

  /** Number of frames actually drawn by this renderer instance. */
  public getFramesRendered(): number {
    return this.framesRendered;
  }

  /** Whether this renderer has been disposed. */
  public isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Lazily creates the single `THREE.WebGLRenderer` (if needed) and mounts its
   * canvas inside `container`. Safe across StrictMode double-mounts.
   */
  public attachToContainer(container: HTMLElement): void {
    if (this.disposed) {
      throw new WebGLInitializationError(
        "Cannot attach a disposed PersistentRenderer."
      );
    }

    const renderer = this.ensureRenderer();
    const canvas = renderer.domElement;

    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";

    if (this.container === container && canvas.parentElement === container) {
      return;
    }

    if (canvas.parentElement && canvas.parentElement !== container) {
      canvas.parentElement.removeChild(canvas);
    }

    if (canvas.parentElement !== container) {
      container.appendChild(canvas);
    }

    this.container = container;
  }

  /**
   * Detaches the canvas element from its current DOM container without
   * disposing the underlying WebGL context.
   */
  public detachFromContainer(): void {
    const canvas = this.renderer?.domElement;
    if (canvas?.parentElement) {
      canvas.parentElement.removeChild(canvas);
    }
    this.container = null;
  }

  /**
   * Updates drawing buffer dimensions and caps device pixel ratio (`<= 2`).
   */
  public resize(dims: ViewportDimensions): void {
    if (!this.renderer || this.disposed) {
      return;
    }

    const cappedDpr = this.resolveCappedDpr(dims.devicePixelRatio);
    this.renderer.setPixelRatio(cappedDpr);

    const width = Math.round(dims.width);
    const height = Math.round(dims.height);
    if (width > 0 && height > 0) {
      this.renderer.setSize(width, height, false);
    }
  }

  /**
   * Renders a frame unless the renderer is uninitialized, disposed, paused,
   * or currently in a lost-context state.
   */
  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (!this.renderer || this.disposed || this.contextLost || this.paused) {
      return;
    }

    this.renderer.render(scene, camera);
    this.framesRendered += 1;
  }

  /**
   * Dynamically enables or disables shadow map rendering across quality tier switches.
   */
  public setShadowsEnabled(enabled: boolean): void {
    if (!this.renderer || this.disposed) {
      return;
    }
    if (this.renderer.shadowMap.enabled !== enabled) {
      this.renderer.shadowMap.enabled = enabled;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  /**
   * Collects WebGL draw call, geometry, texture, and shader program telemetry.
   */
  public getStats(frameTimeMs: number, fps: number): EngineRenderStats {
    if (!this.renderer) {
      return {
        calls: 0,
        triangles: 0,
        geometries: 0,
        textures: 0,
        programs: 0,
        frameTimeMs,
        fps,
      };
    }

    const { render, memory, programs } = this.renderer.info;
    return {
      calls: render.calls,
      triangles: render.triangles,
      geometries: memory.geometries,
      textures: memory.textures,
      programs: programs?.length ?? 0,
      frameTimeMs,
      fps,
    };
  }

  /**
   * Registers callbacks for `webglcontextlost` and `webglcontextrestored`.
   */
  public setContextListeners(
    onLost?: () => void,
    onRestored?: () => void
  ): void {
    this.onContextLost = onLost;
    this.onContextRestored = onRestored;
  }

  /**
   * Returns the underlying canvas element once initialized, or `null`.
   */
  public getDomElement(): HTMLCanvasElement | null {
    return this.renderer?.domElement ?? null;
  }

  /**
   * Returns whether the WebGL context is currently lost.
   */
  public isContextLost(): boolean {
    return this.contextLost;
  }

  /**
   * Detaches listeners, removes the canvas from the DOM, and disposes the
   * WebGLRenderer.
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.onContextLost = undefined;
    this.onContextRestored = undefined;

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener("webglcontextlost", this.handleContextLost);
      canvas.removeEventListener(
        "webglcontextrestored",
        this.handleContextRestored
      );
      this.detachFromContainer();
      this.renderer.dispose();
      this.renderer = null;
    } else {
      this.container = null;
    }
  }

  private ensureRenderer(): THREE.WebGLRenderer {
    if (this.renderer) {
      return this.renderer;
    }

    if (typeof document === "undefined") {
      throw new WebGLInitializationError(
        "WebGLRenderer cannot be initialized outside a browser DOM environment."
      );
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: this.config.antialias ?? true,
        alpha: this.config.alpha ?? true,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      });
    } catch (error) {
      throw new WebGLInitializationError(
        "Failed to create Three.js WebGLRenderer.",
        error
      );
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0x000000, 0);

    const initialDpr =
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    renderer.setPixelRatio(this.resolveCappedDpr(initialDpr));

    const qualityTier = this.config.qualityTier ?? "desktop";
    const enableShadows =
      qualityTier === "desktop" && this.config.enableShadows !== false;
    renderer.shadowMap.enabled = enableShadows;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    renderer.domElement.dataset.rendererId = String(this.rendererId);
    renderer.domElement.addEventListener(
      "webglcontextlost",
      this.handleContextLost
    );
    renderer.domElement.addEventListener(
      "webglcontextrestored",
      this.handleContextRestored
    );

    this.renderer = renderer;
    return renderer;
  }

  private resolveCappedDpr(dpr: number): number {
    const configuredMax = this.config.maxPixelRatio ?? MAX_SUPPORTED_DPR;
    const cap = Math.min(
      Number.isFinite(configuredMax) && configuredMax > 0
        ? configuredMax
        : MAX_SUPPORTED_DPR,
      MAX_SUPPORTED_DPR
    );
    const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    return Math.min(safeDpr, cap);
  }
}
