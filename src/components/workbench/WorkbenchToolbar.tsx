"use client";

import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { getWorkbenchCanvas } from "./workbenchCanvasBridge";

export function WorkbenchToolbar() {
  const canUndo = useWorkbenchStore((s) => s.past.length > 0);
  const canRedo = useWorkbenchStore((s) => s.future.length > 0);
  const selection = useWorkbenchStore((s) => s.selection);
  const undo = useWorkbenchStore((s) => s.undo);
  const redo = useWorkbenchStore((s) => s.redo);
  const duplicateNode = useWorkbenchStore((s) => s.duplicateNode);
  const removeSelection = useWorkbenchStore((s) => s.removeSelection);

  return (
    <div role="toolbar" aria-label="Workbench tools" className="wb-toolbar">
      <button type="button" data-testid="wb-undo" className="wb-btn" disabled={!canUndo} onClick={undo} title="Undo (Ctrl/Cmd+Z)">
        <span aria-hidden="true">↶</span> Undo
      </button>
      <button type="button" data-testid="wb-redo" className="wb-btn" disabled={!canRedo} onClick={redo} title="Redo (Ctrl/Cmd+Shift+Z or Ctrl+Y)">
        <span aria-hidden="true">↷</span> Redo
      </button>
      <button
        type="button"
        data-testid="wb-duplicate"
        className="wb-btn"
        disabled={selection?.type !== "node"}
        onClick={() => selection?.type === "node" && duplicateNode(selection.id)}
        title="Duplicate selected component (Ctrl/Cmd+D)"
      >
        <span aria-hidden="true">⧉</span> Duplicate
      </button>
      <button type="button" data-testid="wb-delete" className="wb-btn" disabled={!selection} onClick={removeSelection} title="Delete selection (Delete / Backspace)">
        <span aria-hidden="true">✕</span> Delete
      </button>
      <button type="button" data-testid="wb-fit" className="wb-btn" onClick={() => getWorkbenchCanvas()?.fit()} title="Fit architecture to view">
        <span aria-hidden="true">⤢</span> Fit
      </button>
    </div>
  );
}
