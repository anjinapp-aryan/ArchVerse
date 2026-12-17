import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { getWorkbenchCanvas } from "./workbenchCanvasBridge";

/** Selects a component and centers the canvas on it (no-op when it does not exist in the current document). */
export function focusNode(nodeId: string): boolean {
  const state = useWorkbenchStore.getState();
  if (!state.document.nodes.some((n) => n.id === nodeId)) return false;
  state.select({ type: "node", id: nodeId });
  getWorkbenchCanvas()?.centerOn?.(nodeId);
  return true;
}

export function focusEdge(edgeId: string): boolean {
  const state = useWorkbenchStore.getState();
  const edge = state.document.edges.find((e) => e.id === edgeId);
  if (!edge) return false;
  state.select({ type: "edge", id: edgeId });
  getWorkbenchCanvas()?.centerOn?.(edge.source);
  return true;
}
