import type { EngineQualityTier } from "@/engine/core/engineTypes";
import { ViewportController } from "./viewportController";

const MOBILE_WIDTH_BREAKPOINT_PX = 768;

let sharedController: ViewportController | null = null;
let activeOwnerCount = 0;

/**
 * Determines the rendering quality tier (`"desktop"` vs `"mobile"`) from viewport
 * width and pointer coarseness, with full SSR safety.
 */
export function detectQualityTier(viewportWidth: number): EngineQualityTier {
  const safeWidth =
    Number.isFinite(viewportWidth) && viewportWidth > 0
      ? viewportWidth
      : typeof window !== "undefined"
        ? window.innerWidth
        : 1024;

  if (safeWidth < MOBILE_WIDTH_BREAKPOINT_PX) {
    return "mobile";
  }

  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  ) {
    return "mobile";
  }

  return "desktop";
}

/**
 * Acquires the single persistent `ViewportController` instance.
 *
 * Designed for React 19 StrictMode double-mount resilience: when a component
 * unmounts and immediately remounts in development, the same controller and its
 * underlying `PersistentRenderer` are retained and reused without leaking
 * WebGL contexts.
 */
export function acquireViewportController(): ViewportController {
  if (!sharedController || sharedController.isDisposed()) {
    const initialWidth =
      typeof window !== "undefined" ? window.innerWidth : 1024;
    sharedController = new ViewportController({
      initialQualityTier: detectQualityTier(initialWidth),
      resolveQualityTier: detectQualityTier,
    });
    activeOwnerCount = 0;
  }

  activeOwnerCount += 1;
  return sharedController;
}

/**
 * Releases an ownership reference to the persistent `ViewportController`.
 *
 * By default (`destroyOnRelease = false`), detaches DOM/event bindings while
 * preserving the WebGLRenderer and active scene across StrictMode remounts.
 * Pass `destroyOnRelease = true` to fully dispose GPU resources when no owners
 * remain.
 */
export function releaseViewportController(destroyOnRelease = false): void {
  if (activeOwnerCount > 0) {
    activeOwnerCount -= 1;
  }

  if (!sharedController) {
    return;
  }

  if (activeOwnerCount === 0) {
    sharedController.detach();
    if (destroyOnRelease) {
      sharedController.destroy();
      sharedController = null;
    }
  }
}

/**
 * Returns the currently retained singleton controller without modifying
 * ownership reference counts.
 */
export function peekViewportController(): ViewportController | null {
  return sharedController;
}
