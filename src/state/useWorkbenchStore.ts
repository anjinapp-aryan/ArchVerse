"use client";

import { create } from "zustand";
import type { FlowFault, FlowWindowTelemetry, FlowWorkload } from "@/engine/simulation/flow/flowTypes";
import type { SimulationHealth } from "@/engine/simulation/simulationTypes";
import {
  addNode as addNodeOp,
  canConnect,
  connect as connectOp,
  createEmptyDocument,
  duplicateNode as duplicateNodeOp,
  findFreePosition,
  moveNodes as moveNodesOp,
  removeElements as removeElementsOp,
  renameDocument,
  touchDocument,
  setNodeRouting as setNodeRoutingOp,
  updateEdge as updateEdgeOp,
  updateNode as updateNodeOp,
  type EdgePatch,
} from "@/engine/workbench/graphOps";
import type { NodeOverride } from "@/engine/workbench/flow";
import { instantiateTemplate } from "@/engine/workbench/templates";
import type {
  ArchitectureDocument,
  ConnectResult,
  WorkbenchComponentKind,
  WorkbenchNodeConfig,
  WorkbenchPosition,
  WorkbenchRoutingPolicy,
  WorkbenchSelection,
} from "@/engine/workbench/workbenchTypes";

/**
 * Phase 12 Architecture Workbench store. The `document` is the single
 * canonical topology; React Flow nodes/edges are derived from it. Undo/redo
 * keeps bounded immutable snapshots (cheap: documents are structurally shared).
 */

export const WORKBENCH_HISTORY_LIMIT = 100;

/** Transient, derived per-node simulation status for canvas overlays (never persisted). */
export interface WorkbenchNodeStatus {
  readonly simulated: boolean;
  readonly health?: SimulationHealth;
  readonly utilization?: number;
  readonly bottleneck?: boolean;
  /** Killed (fault active) at the playhead. */
  readonly down?: boolean;
}

export type WorkbenchSessionContext =
  | { readonly kind: "freeform"; readonly architectureId: string | null }
  | { readonly kind: "challenge"; readonly challengeId: string; readonly attemptId: string | null };

export interface WorkbenchState {
  readonly document: ArchitectureDocument;
  /** True once this document id exists in server persistence. */
  readonly isPersisted: boolean;
  /** Unsaved changes since last load/save. */
  readonly dirty: boolean;
  readonly lastSavedAt: string | null;
  /** Route/challenge context owning the current in-memory document so remounts preserve unsaved edits. */
  readonly sessionContext: WorkbenchSessionContext | null;
  readonly selection: WorkbenchSelection | null;
  readonly past: readonly ArchitectureDocument[];
  readonly future: readonly ArchitectureDocument[];
  /** Base document captured at the start of a transient edit (drag). */
  readonly transientBase: ArchitectureDocument | null;
  /** Last rejected connection explanation, shown to the learner. */
  readonly connectionError: string | null;
  readonly nodeStatus: Readonly<Record<string, WorkbenchNodeStatus>> | null;
  /** Edges that carry no simulated traffic (off the primary path); null when not simulating. */
  readonly unsimulatedEdgeIds: readonly string[] | null;

  /** Phase 13: snapshot the learner compares the current (variant) document against. */
  readonly comparisonBaseline: ArchitectureDocument | null;
  /** Phase 13: workload overrides on top of deriveWorkload(document). Cleared when another document is loaded. */
  readonly flowWorkload: Partial<FlowWorkload>;
  /** Phase 13: injected faults (part of the experiment). */
  readonly flowFaults: readonly FlowFault[];
  /** Phase 13: what-if config overrides applied to the simulated copy of the document. */
  readonly flowOverrides: readonly NodeOverride[];
  /** Phase 13: telemetry window at the playhead (transient, for the inspector). */
  readonly liveWindow: FlowWindowTelemetry | null;

  setComparisonBaseline: (doc: ArchitectureDocument | null) => void;
  clearComparisonBaseline: () => void;
  setFlowWorkload: (patch: Partial<FlowWorkload>, options?: { readonly replace?: boolean }) => void;
  setFlowFaults: (faults: readonly FlowFault[]) => void;
  setFlowOverrides: (overrides: readonly NodeOverride[]) => void;
  setLiveWindow: (window: FlowWindowTelemetry | null) => void;
  setNodeRouting: (nodeId: string, routing: WorkbenchRoutingPolicy | undefined) => void;

  setSessionContext: (context: WorkbenchSessionContext | null) => void;
  newDocument: (name?: string, options?: { readonly context?: WorkbenchSessionContext | null }) => void;
  loadTemplate: (templateId: string) => boolean;
  loadDocument: (
    doc: ArchitectureDocument,
    options: { readonly persisted: boolean; readonly context?: WorkbenchSessionContext | null }
  ) => void;
  /** `sentDoc` = the exact document object that was sent; edits made since are kept. */
  markSaved: (savedDoc: ArchitectureDocument, sentDoc?: ArchitectureDocument) => void;
  rename: (name: string) => void;
  setDescription: (description: string) => void;

  addNode: (kind: WorkbenchComponentKind, position?: WorkbenchPosition) => string | null;
  updateNode: (nodeId: string, patch: { readonly label?: string; readonly config?: WorkbenchNodeConfig }) => void;
  /** transient=true while dragging (no history entry); call again with transient=false to commit. */
  moveNodes: (positions: Readonly<Record<string, WorkbenchPosition>>, transient: boolean) => void;
  removeElements: (ids: { readonly nodeIds?: readonly string[]; readonly edgeIds?: readonly string[] }) => void;
  removeSelection: () => void;
  duplicateNode: (nodeId: string) => string | null;
  connect: (source: string, target: string) => ConnectResult;
  checkConnection: (source: string, target: string) => ConnectResult;
  updateEdge: (edgeId: string, patch: EdgePatch) => void;
  clearConnectionError: () => void;

  select: (selection: WorkbenchSelection | null) => void;
  undo: () => void;
  redo: () => void;
  setNodeStatus: (
    status: Readonly<Record<string, WorkbenchNodeStatus>> | null,
    unsimulatedEdgeIds?: readonly string[] | null
  ) => void;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createWorkbenchId(): string {
  // getRandomValues works in non-secure contexts too (unlike randomUUID).
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `arch-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function pushHistory(past: readonly ArchitectureDocument[], doc: ArchitectureDocument): readonly ArchitectureDocument[] {
  const next = [...past, doc];
  return next.length > WORKBENCH_HISTORY_LIMIT ? next.slice(next.length - WORKBENCH_HISTORY_LIMIT) : next;
}

function selectionExists(doc: ArchitectureDocument, selection: WorkbenchSelection | null): WorkbenchSelection | null {
  if (!selection) return null;
  const exists =
    selection.type === "node"
      ? doc.nodes.some((node) => node.id === selection.id)
      : doc.edges.some((edge) => edge.id === selection.id);
  return exists ? selection : null;
}

const freshState = (
  doc: ArchitectureDocument,
  persisted: boolean,
  sessionContext: WorkbenchSessionContext | null = null
) => ({
  document: doc,
  isPersisted: persisted,
  dirty: false,
  lastSavedAt: persisted ? doc.updatedAt : null,
  sessionContext,
  selection: null,
  past: [] as readonly ArchitectureDocument[],
  future: [] as readonly ArchitectureDocument[],
  transientBase: null,
  connectionError: null,
  nodeStatus: null,
  unsimulatedEdgeIds: null,
  comparisonBaseline: null as ArchitectureDocument | null,
  flowWorkload: {} as Partial<FlowWorkload>,
  flowFaults: [] as readonly FlowFault[],
  flowOverrides: [] as readonly NodeOverride[],
  liveWindow: null as FlowWindowTelemetry | null,
});

export const useWorkbenchStore = create<WorkbenchState>((set, get) => {
  /** Applies a committed edit: history push, dirty flag, timestamp. */
  const commit = (next: ArchitectureDocument, extra: Partial<WorkbenchState> = {}) => {
    const state = get();
    if (next === state.document && state.transientBase === null) {
      if (Object.keys(extra).length > 0) set(extra);
      return;
    }
    const base = state.transientBase ?? state.document;
    const touched = touchDocument(next, nowIso());
    const desired = "selection" in extra ? (extra.selection ?? null) : state.selection;
    set({
      ...extra,
      document: touched,
      past: pushHistory(state.past, base),
      future: [],
      transientBase: null,
      dirty: true,
      selection: selectionExists(touched, desired),
    });
  };

  return {
    ...freshState(createEmptyDocument({ id: createWorkbenchId(), nowIso: "1970-01-01T00:00:00.000Z" }), false),

    setSessionContext: (sessionContext) => set({ sessionContext }),
    newDocument: (name, options) => {
      const iso = nowIso();
      const currentContext = get().sessionContext;
      const nextContext: WorkbenchSessionContext | null =
        options?.context !== undefined
          ? options.context
          : currentContext?.kind === "challenge"
            ? currentContext
            : { kind: "freeform", architectureId: null };
      set(freshState(createEmptyDocument({ id: createWorkbenchId(), name, nowIso: iso }), false, nextContext));
    },
    loadTemplate: (templateId) => {
      const doc = instantiateTemplate(templateId, { id: createWorkbenchId(), nowIso: nowIso() });
      if (!doc) return false;
      const currentContext = get().sessionContext;
      const nextContext: WorkbenchSessionContext =
        currentContext?.kind === "challenge" ? currentContext : { kind: "freeform", architectureId: null };
      set({ ...freshState(doc, false, nextContext), dirty: true });
      return true;
    },
    loadDocument: (doc, options) => {
      const currentContext = get().sessionContext;
      const nextContext: WorkbenchSessionContext | null =
        options.context !== undefined
          ? options.context
          : currentContext?.kind === "challenge"
            ? currentContext
            : { kind: "freeform", architectureId: options.persisted ? doc.id : null };
      set(freshState(doc, options.persisted, nextContext));
    },
    markSaved: (savedDoc, sentDoc) => {
      const state = get();
      // Keep edits made while the save request was in flight (identity, not timestamps).
      const stillCurrent =
        sentDoc !== undefined ? state.document === sentDoc || state.document === savedDoc : state.document === savedDoc;
      set({
        isPersisted: true,
        lastSavedAt: savedDoc.updatedAt,
        dirty: stillCurrent ? false : state.dirty,
        document: stillCurrent ? savedDoc : state.document,
        sessionContext:
          state.sessionContext?.kind === "challenge"
            ? state.sessionContext
            : { kind: "freeform", architectureId: savedDoc.id },
      });
    },
    rename: (name) => commit(renameDocument(get().document, name)),
    setDescription: (description) => {
      const doc = get().document;
      const trimmed = description.slice(0, 500);
      if (trimmed !== doc.description) commit({ ...doc, description: trimmed });
    },

    addNode: (kind, position) => {
      const doc = get().document;
      const fallback = { x: 80 + (doc.nodes.length % 6) * 200, y: 80 + Math.floor(doc.nodes.length / 6) * 140 };
      const result = addNodeOp(doc, kind, findFreePosition(doc, position ?? fallback));
      if (!result.nodeId) return null;
      commit(result.doc, { selection: { type: "node", id: result.nodeId } });
      return result.nodeId;
    },
    updateNode: (nodeId, patch) => commit(updateNodeOp(get().document, nodeId, patch)),
    moveNodes: (positions, transient) => {
      const state = get();
      const next = moveNodesOp(state.document, positions);
      if (transient) {
        if (next !== state.document) {
          set({ document: next, transientBase: state.transientBase ?? state.document });
        }
        return;
      }
      if (next === state.document && state.transientBase === null) return;
      commit(next);
    },
    removeElements: (ids) => commit(removeElementsOp(get().document, ids)),
    removeSelection: () => {
      const selection = get().selection;
      if (!selection) return;
      commit(
        removeElementsOp(
          get().document,
          selection.type === "node" ? { nodeIds: [selection.id] } : { edgeIds: [selection.id] }
        ),
        { selection: null }
      );
    },
    duplicateNode: (nodeId) => {
      const result = duplicateNodeOp(get().document, nodeId);
      if (!result.nodeId) return null;
      commit(result.doc, { selection: { type: "node", id: result.nodeId } });
      return result.nodeId;
    },
    connect: (source, target) => {
      const result = connectOp(get().document, source, target);
      if (!result.result.ok) {
        set({ connectionError: result.result.reason });
        return result.result;
      }
      commit(result.doc, {
        connectionError: null,
        selection: result.edgeId ? { type: "edge", id: result.edgeId } : get().selection,
      });
      return result.result;
    },
    checkConnection: (source, target) => canConnect(get().document, source, target),
    updateEdge: (edgeId, patch) => commit(updateEdgeOp(get().document, edgeId, patch)),
    setNodeRouting: (nodeId, routing) => commit(setNodeRoutingOp(get().document, nodeId, routing)),
    setComparisonBaseline: (doc) => set({ comparisonBaseline: doc }),
    clearComparisonBaseline: () => set({ comparisonBaseline: null }),
    setFlowWorkload: (patch, options) =>
      set((state) => ({ flowWorkload: options?.replace ? { ...patch } : { ...state.flowWorkload, ...patch } })),
    setFlowFaults: (faults) => set({ flowFaults: faults }),
    setFlowOverrides: (overrides) => set({ flowOverrides: overrides }),
    setLiveWindow: (window) => set({ liveWindow: window }),
    clearConnectionError: () => set({ connectionError: null }),

    select: (selection) => set({ selection: selectionExists(get().document, selection) }),
    undo: () => {
      const state = get();
      const previous = state.past[state.past.length - 1];
      if (!previous) return;
      set({
        document: previous,
        past: state.past.slice(0, -1),
        future: [state.document, ...state.future].slice(0, WORKBENCH_HISTORY_LIMIT),
        transientBase: null,
        dirty: true,
        selection: selectionExists(previous, state.selection),
      });
    },
    redo: () => {
      const state = get();
      const next = state.future[0];
      if (!next) return;
      set({
        document: next,
        past: pushHistory(state.past, state.document),
        future: state.future.slice(1),
        transientBase: null,
        dirty: true,
        selection: selectionExists(next, state.selection),
      });
    },
    setNodeStatus: (status, unsimulatedEdgeIds = null) =>
      set({ nodeStatus: status, unsimulatedEdgeIds: status === null ? null : unsimulatedEdgeIds }),
  };
});
