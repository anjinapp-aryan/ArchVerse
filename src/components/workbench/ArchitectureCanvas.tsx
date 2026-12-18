"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type OnConnectEnd,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import { edgeModeFor } from "@/engine/workbench/flow";
import { validateArchitecture } from "@/engine/workbench/validation";
import { WORKBENCH_COMPONENT_KINDS, type WorkbenchComponentKind } from "@/engine/workbench/workbenchTypes";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { WorkbenchNodeComponent, type WorkbenchFlowNode } from "./WorkbenchNode";
import { registerWorkbenchCanvas, WORKBENCH_DRAG_TYPE } from "./workbenchCanvasBridge";

const NODE_TYPES = { workbench: WorkbenchNodeComponent };
const EDGE_TYPES = {};
const SNAP_GRID: [number, number] = [20, 20];
const DELETE_KEYS = ["Backspace", "Delete"];
const FIT_OPTIONS = { padding: 0.15, maxZoom: 1.1, minZoom: 0.15 };
const EDGE_COLOR = "#4a5263";
const EDGE_SELECTED = "#2563eb";
const ERROR_TOAST_MS = 6000;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function isComponentKind(value: string): value is WorkbenchComponentKind {
  return (WORKBENCH_COMPONENT_KINDS as readonly string[]).includes(value);
}

function EdgeLegend() {
  const line = (dash: string | undefined, marker?: boolean) => (
    <svg viewBox="0 0 26 8" aria-hidden="true">
      <line x1={marker ? 5 : 1} y1={4} x2={25} y2={4} stroke="#4a5263" strokeWidth={1.5} strokeDasharray={dash} />
      {marker ? <rect x={1} y={1.5} width={5} height={5} fill="#4a5263" /> : null}
    </svg>
  );
  return (
    <div className="wb-edge-legend" data-testid="wb-edge-legend" aria-label="Connection types">
      <span>{line(undefined)} sync</span>
      <span>{line(undefined, true)} publish</span>
      <span>{line("6 3")} consume</span>
      <span>{line("1.5 2.5")} replication</span>
    </div>
  );
}

function CanvasInner() {
  const rf = useReactFlow<WorkbenchFlowNode, Edge>();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dimensions = useRef(new Map<string, { width: number; height: number }>());

  const document = useWorkbenchStore((s) => s.document);
  const selection = useWorkbenchStore((s) => s.selection);
  const unsimulatedEdgeIds = useWorkbenchStore((s) => s.unsimulatedEdgeIds);
  const unsimulatedEdges = useMemo(() => new Set(unsimulatedEdgeIds ?? []), [unsimulatedEdgeIds]);
  const connectionError = useWorkbenchStore((s) => s.connectionError);

  // Validation severity per node (cheap: <= 60 nodes), recomputed on document change.
  const issueByNode = useMemo(() => {
    const map = new Map<string, "error" | "warning">();
    try {
      for (const issue of validateArchitecture(document).issues) {
        if (issue.severity === "info") continue;
        for (const id of issue.nodeIds ?? []) {
          if (issue.severity === "error" || !map.has(id)) map.set(id, issue.severity);
        }
      }
    } catch {
      // Validation is advisory on the canvas; never break rendering.
    }
    return map;
  }, [document]);

  const selectedNodeId = selection?.type === "node" ? selection.id : null;
  const selectedEdgeId = selection?.type === "edge" ? selection.id : null;

  const nodes = useMemo<WorkbenchFlowNode[]>(
    () =>
      document.nodes.map((node) => {
        const measured = dimensions.current.get(node.id);
        return {
          id: node.id,
          type: "workbench",
          position: node.position,
          data: { nodeId: node.id, issue: issueByNode.get(node.id) ?? null },
          selected: selectedNodeId === node.id,
          initialWidth: 176,
          initialHeight: 76,
          ...(measured ? { measured } : {}),
        };
      }),
    [document.nodes, issueByNode, selectedNodeId]
  );

  const edges = useMemo<Edge[]>(() => {
    const kindById = new Map(document.nodes.map((n) => [n.id, n.kind] as const));
    return document.edges.map((edge) => {
      const selected = selectedEdgeId === edge.id;
      const unsimulated = unsimulatedEdges.has(edge.id);
      const color = selected ? EDGE_SELECTED : EDGE_COLOR;
      const sourceKind = kindById.get(edge.source);
      const targetKind = kindById.get(edge.target);
      const mode = sourceKind && targetKind ? edgeModeFor(sourceKind, targetKind) : "sync";
      const labelParts = [`${edge.latencyMs} ms`];
      if (mode === "sync") {
        if (edge.condition && edge.condition !== "always") labelParts.push(edge.condition === "read" ? "reads" : "writes");
        if (edge.weight !== undefined && edge.weight !== 1) labelParts.push(`w${edge.weight}`);
        if (edge.optional) labelParts.push("optional");
      }
      if (edge.timeoutMs !== undefined) labelParts.push(`timeout ${edge.timeoutMs} ms`);
      const dash = unsimulated ? "5 4" : mode === "consume" ? "7 4" : mode === "replication" ? "2 3" : undefined;
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: "smoothstep",
        className: `wb-edge-${mode}`,
        interactionWidth: 12,
        selected,
        label: labelParts.join(" · "),
        labelStyle: { fontFamily: "var(--font-mono), monospace", fontSize: 10, fill: selected ? EDGE_SELECTED : "#4a5263" },
        labelBgStyle: { fill: "#f8f9fb", stroke: "#cfd6e0", strokeWidth: 1 },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 0,
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
        ...(mode === "publish" ? { markerStart: { type: MarkerType.ArrowClosed, color, width: 8, height: 8 } } : {}),
        style: {
          stroke: color,
          strokeWidth: selected ? 2.25 : 1.25,
          strokeDasharray: dash,
          opacity: unsimulated ? 0.55 : 1,
        },
      };
    });
  }, [document.edges, document.nodes, selectedEdgeId, unsimulatedEdges]);

  const onNodesChange = useCallback<OnNodesChange<WorkbenchFlowNode>>((changes) => {
    const store = useWorkbenchStore.getState();
    const moving: Record<string, { x: number; y: number }> = {};
    const committed: Record<string, { x: number; y: number }> = {};
    let dragEnded = false;
    let selectedId: string | null = null;
    const deselected: string[] = [];
    for (const change of changes.toArray()) {
      if (change.type === "dimensions" && change.dimensions) {
        dimensions.current.set(change.id, change.dimensions);
      } else if (change.type === "position") {
        if (change.dragging === false) {
          dragEnded = true;
          if (change.position) committed[change.id] = change.position;
        } else if (change.position) {
          moving[change.id] = change.position;
        }
      } else if (change.type === "select") {
        if (change.selected) selectedId = change.id;
        else deselected.push(change.id);
      }
    }
    if (Object.keys(moving).length > 0) store.moveNodes(moving, true);
    if (dragEnded) store.moveNodes(committed, false);
    if (selectedId) store.select({ type: "node", id: selectedId });
    else {
      const current = store.selection;
      if (current && current.type === "node" && deselected.includes(current.id)) store.select(null);
    }
  }, []);

  const onEdgesChange = useCallback<OnEdgesChange<Edge>>((changes) => {
    const store = useWorkbenchStore.getState();
    let selectedId: string | null = null;
    const deselected: string[] = [];
    for (const change of changes.toArray()) {
      if (change.type !== "select") continue;
      if (change.selected) selectedId = change.id;
      else deselected.push(change.id);
    }
    if (selectedId) store.select({ type: "edge", id: selectedId });
    else {
      const current = store.selection;
      if (current && current.type === "edge" && deselected.includes(current.id)) store.select(null);
    }
  }, []);

  const onDelete = useCallback(({ nodes: removedNodes, edges: removedEdges }: { nodes: { id: string }[]; edges: { id: string }[] }) => {
    useWorkbenchStore.getState().removeElements({
      nodeIds: removedNodes.map((n) => n.id),
      edgeIds: removedEdges.map((e) => e.id),
    });
  }, []);

  const isValidConnection = useCallback((conn: Connection | Edge) => {
    if (!conn.source || !conn.target) return false;
    return useWorkbenchStore.getState().checkConnection(conn.source, conn.target).ok;
  }, []);

  const onConnect = useCallback((conn: Connection) => {
    if (conn.source && conn.target) useWorkbenchStore.getState().connect(conn.source, conn.target);
  }, []);

  const onConnectEnd = useCallback<OnConnectEnd>((_event, state) => {
    // Dropped on a node whose handle rejected the link: explain why.
    if (state.isValid === false && state.fromNode && state.toNode) {
      useWorkbenchStore.getState().connect(state.fromNode.id, state.toNode.id);
    }
  }, []);

  const onPaneClick = useCallback(() => useWorkbenchStore.getState().select(null), []);
  // Explicit click selection (select changes alone are not always emitted for edges).
  const onEdgeClick = useCallback((_event: React.MouseEvent, edge: { id: string }) => {
    useWorkbenchStore.getState().select({ type: "edge", id: edge.id });
  }, []);

  // Register imperative API for palette/toolbar.
  useEffect(() => {
    registerWorkbenchCanvas({
      getViewportCenter: () => {
        const el = wrapperRef.current;
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return null;
        return rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      },
      fit: () => {
        void rf.fitView(FIT_OPTIONS);
      },
      centerOn: (nodeId) => {
        const node = useWorkbenchStore.getState().document.nodes.find((n) => n.id === nodeId);
        if (!node) return;
        void rf.setCenter(node.position.x + 88, node.position.y + 38, { zoom: Math.min(1.1, Math.max(rf.getZoom(), 0.7)), duration: 0 });
      },
    });
    return () => registerWorkbenchCanvas(null);
  }, [rf]);

  // Fit when a different document (template, open, new) is loaded.
  useEffect(() => {
    dimensions.current.clear();
    // Wait until React Flow has committed the new nodes before fitting.
    const handle = window.setTimeout(() => {
      if (useWorkbenchStore.getState().document.nodes.length > 0) void rf.fitView(FIT_OPTIONS);
    }, 80);
    return () => window.clearTimeout(handle);
  }, [document.id, rf]);

  // Auto-dismiss connection error toast.
  useEffect(() => {
    if (!connectionError) return;
    const timer = window.setTimeout(() => useWorkbenchStore.getState().clearConnectionError(), ERROR_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [connectionError]);

  // Keyboard shortcuts (ignored while typing).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || isTypingTarget(event.target)) return;
      // A modal dialog (library, confirm) owns the keyboard: never edit the canvas behind it.
      if (globalThis.document.querySelector('[aria-modal="true"]')) return;
      const key = event.key.toLowerCase();
      const store = useWorkbenchStore.getState();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
      } else if (key === "y") {
        event.preventDefault();
        store.redo();
      } else if (key === "d") {
        event.preventDefault();
        if (store.selection?.type === "node") store.duplicateNode(store.selection.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const onDragOver = useCallback((event: React.DragEvent) => {
    if (event.dataTransfer.types.includes(WORKBENCH_DRAG_TYPE)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      const kind = event.dataTransfer.getData(WORKBENCH_DRAG_TYPE);
      if (!kind || !isComponentKind(kind)) return;
      event.preventDefault();
      const point = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      useWorkbenchStore.getState().addNode(kind, { x: Math.round(point.x - 84), y: Math.round(point.y - 30) });
    },
    [rf]
  );

  const isEmpty = document.nodes.length === 0;

  return (
    <div
      ref={wrapperRef}
      data-testid="workbench-canvas"
      className="wb-canvas"
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <ReactFlow<WorkbenchFlowNode, Edge>
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onEdgeClick={onEdgeClick}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onDelete={onDelete}
        onPaneClick={onPaneClick}
        isValidConnection={isValidConnection}
        deleteKeyCode={DELETE_KEYS}
        multiSelectionKeyCode={null}
        snapToGrid
        snapGrid={SNAP_GRID}
        fitView
        fitViewOptions={FIT_OPTIONS}
        minZoom={0.15}
        maxZoom={1.6}
        connectionLineType={ConnectionLineType.SmoothStep}
        connectionLineStyle={{ stroke: EDGE_SELECTED, strokeWidth: 1.5 }}
        proOptions={{ hideAttribution: true }}
        aria-label="Architecture canvas"
      >
        <Background variant={BackgroundVariant.Lines} gap={20} lineWidth={1} color="rgba(70, 110, 160, 0.10)" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap className="wb-minimap" pannable zoomable nodeColor="#cfd6e0" nodeStrokeColor="#161b26" maskColor="rgba(238,242,246,0.7)" />
      </ReactFlow>

      {!isEmpty && <EdgeLegend />}

      {isEmpty && (
        <div data-testid="workbench-empty-state" className="wb-empty">
          <div className="wb-empty-card">
            <div className="wb-micro">FIG. 12 · BLANK SHEET</div>
            <h2 className="font-serif" style={{ margin: "4px 0 8px", fontSize: 22, fontWeight: 400 }}>
              Start an architecture
            </h2>
            <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.55, color: "var(--ink-2)" }}>
              <li>Add a Client Cluster from the palette to generate traffic.</li>
              <li>Drag from a node&apos;s right handle to another node to connect them.</li>
              <li>Configure the selected component in the inspector.</li>
              <li>Run the simulation and watch the metrics.</li>
            </ol>
            <button
              type="button"
              data-testid="empty-template-scalable-web"
              className="wb-btn"
              style={{ marginTop: 12 }}
              onClick={() => useWorkbenchStore.getState().loadTemplate("scalable-web")}
            >
              Load the Scalable web app template
            </button>
          </div>
        </div>
      )}

      {connectionError && (
        <div data-testid="wb-connection-error" role="alert" className="wb-toast">
          <span className="wb-micro" style={{ color: "var(--flow-critical)" }}>
            Connection rejected
          </span>
          <span style={{ flex: 1, fontSize: 12.5 }}>{connectionError}</span>
          <button
            type="button"
            aria-label="Dismiss connection error"
            className="wb-btn"
            onClick={() => useWorkbenchStore.getState().clearConnectionError()}
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}

export function ArchitectureCanvas() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
