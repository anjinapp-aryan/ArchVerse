/**
 * Contract defining the persistent WebGL viewport mount slot.
 *
 * Phase 1.1 establishes the DOM mount, sizing observer, and lifecycle boundary
 * without instantiating a Three.js scene or WebGLRenderer yet. Phase 2 attaches
 * a single persistent VisualEngine instance to this handle across route swaps.
 */
export interface ViewportDimensions {
  width: number;
  height: number;
  devicePixelRatio: number;
}

export interface PersistentViewportHandle {
  readonly container: HTMLDivElement;
  readonly rendererSlotId: string;
  getDimensions: () => ViewportDimensions;
}

export type ViewportMountStatus = "mount-ready" | "renderer-attached";
