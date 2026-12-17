/**
 * Tiny module-level registry so palette/toolbar can talk to the mounted
 * React Flow instance without owning it. Presentation-only; no document state.
 */
export interface WorkbenchCanvasApi {
  /** Flow-space center of the visible viewport, or null when not ready. */
  readonly getViewportCenter: () => { x: number; y: number } | null;
  readonly fit: () => void;
  /** Centers the viewport on a node (no animation). */
  readonly centerOn?: (nodeId: string) => void;
}

let canvasApi: WorkbenchCanvasApi | null = null;

export function registerWorkbenchCanvas(api: WorkbenchCanvasApi | null): void {
  canvasApi = api;
}

export function getWorkbenchCanvas(): WorkbenchCanvasApi | null {
  return canvasApi;
}

export const WORKBENCH_DRAG_TYPE = "application/archverse-component";
