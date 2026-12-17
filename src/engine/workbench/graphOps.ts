import { COMPONENT_CATALOG, defaultConfigFor, getFieldSpec } from "./componentCatalog";
import type {
  ArchitectureDocument,
  ConnectResult,
  WorkbenchComponentKind,
  WorkbenchConfigKey,
  WorkbenchEdge,
  WorkbenchEdgeCondition,
  WorkbenchNode,
  WorkbenchNodeConfig,
  WorkbenchPosition,
  WorkbenchRoutingPolicy,
} from "./workbenchTypes";
import { WORKBENCH_EDGE_CONDITIONS, WORKBENCH_LIMITS, WORKBENCH_ROUTING_POLICIES } from "./workbenchTypes";

/**
 * Pure, immutable topology transformations on the canonical ArchitectureDocument.
 * Every function returns a new document (or the same reference when nothing
 * changed). Timestamps are the caller's responsibility (`touchDocument`).
 */

export const DEFAULT_EDGE_LATENCY_MS = 4;

function kindSlug(kind: WorkbenchComponentKind): string {
  return kind
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

/** Stable, deterministic id: `${prefix}-${n}` with the smallest unused n >= 1. */
export function nextElementId(taken: ReadonlySet<string>, prefix: string): string {
  let n = 1;
  while (taken.has(`${prefix}-${n}`)) n += 1;
  return `${prefix}-${n}`;
}

function allIds(doc: ArchitectureDocument): Set<string> {
  const ids = new Set<string>();
  for (const node of doc.nodes) ids.add(node.id);
  for (const edge of doc.edges) ids.add(edge.id);
  return ids;
}

export function touchDocument(doc: ArchitectureDocument, nowIso: string): ArchitectureDocument {
  return { ...doc, updatedAt: nowIso };
}

function clampToSpec(kind: WorkbenchComponentKind, key: WorkbenchConfigKey, value: number): number | undefined {
  const spec = getFieldSpec(kind, key);
  if (!spec || !Number.isFinite(value)) return undefined;
  const clamped = Math.min(spec.max, Math.max(spec.min, value));
  const steps = Math.round((clamped - spec.min) / spec.step);
  return Number((spec.min + steps * spec.step).toFixed(6));
}

const NODE_FOOTPRINT = { w: 200, h: 110 } as const;

/**
 * Nearest free slot to `desired` (searching rings of 220x140 grid offsets) so
 * newly placed components never stack on top of existing ones. Deterministic.
 */
export function findFreePosition(doc: ArchitectureDocument, desired: WorkbenchPosition): WorkbenchPosition {
  const free = (p: WorkbenchPosition) =>
    doc.nodes.every(
      (node) =>
        Math.abs(node.position.x - p.x) >= NODE_FOOTPRINT.w || Math.abs(node.position.y - p.y) >= NODE_FOOTPRINT.h
    );
  if (free(desired)) return desired;
  for (let ring = 1; ring <= 12; ring += 1) {
    for (let dy = -ring; dy <= ring; dy += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const candidate = { x: desired.x + dx * 220, y: desired.y + dy * 140 };
        if (free(candidate)) return candidate;
      }
    }
  }
  return desired;
}

export function addNode(
  doc: ArchitectureDocument,
  kind: WorkbenchComponentKind,
  position: WorkbenchPosition,
  label?: string
): { readonly doc: ArchitectureDocument; readonly nodeId: string | null } {
  if (doc.nodes.length >= WORKBENCH_LIMITS.maxNodes) return { doc, nodeId: null };
  const nodeId = nextElementId(allIds(doc), kindSlug(kind));
  const sameKind = doc.nodes.filter((node) => node.kind === kind).length;
  const baseLabel = COMPONENT_CATALOG[kind].label;
  const node: WorkbenchNode = {
    id: nodeId,
    kind,
    label: (label ?? (sameKind === 0 ? baseLabel : `${baseLabel} ${sameKind + 1}`)).slice(
      0,
      WORKBENCH_LIMITS.maxLabelLength
    ),
    position: { x: Math.round(position.x), y: Math.round(position.y) },
    config: defaultConfigFor(kind),
  };
  return { doc: { ...doc, nodes: [...doc.nodes, node] }, nodeId };
}

export function updateNode(
  doc: ArchitectureDocument,
  nodeId: string,
  patch: { readonly label?: string; readonly config?: WorkbenchNodeConfig }
): ArchitectureDocument {
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    if (node.id !== nodeId) return node;
    let next = node;
    if (patch.label !== undefined) {
      const label = patch.label.trim().slice(0, WORKBENCH_LIMITS.maxLabelLength);
      if (label.length > 0 && label !== node.label) next = { ...next, label };
    }
    if (patch.config) {
      const config: Partial<Record<WorkbenchConfigKey, number>> = { ...next.config };
      for (const [key, raw] of Object.entries(patch.config) as [WorkbenchConfigKey, number][]) {
        const value = clampToSpec(node.kind, key, raw);
        if (value !== undefined) config[key] = value;
      }
      next = { ...next, config };
    }
    if (next !== node) changed = true;
    return next;
  });
  return changed ? { ...doc, nodes } : doc;
}

export function moveNodes(
  doc: ArchitectureDocument,
  positions: Readonly<Record<string, WorkbenchPosition>>
): ArchitectureDocument {
  let changed = false;
  const limit = WORKBENCH_LIMITS.maxCoordinate;
  const nodes = doc.nodes.map((node) => {
    const pos = positions[node.id];
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return node;
    const x = Math.round(Math.max(-limit, Math.min(limit, pos.x)));
    const y = Math.round(Math.max(-limit, Math.min(limit, pos.y)));
    if (x === node.position.x && y === node.position.y) return node;
    changed = true;
    return { ...node, position: { x, y } };
  });
  return changed ? { ...doc, nodes } : doc;
}

/** Removes nodes (and their incident edges) and edges. */
export function removeElements(
  doc: ArchitectureDocument,
  ids: { readonly nodeIds?: readonly string[]; readonly edgeIds?: readonly string[] }
): ArchitectureDocument {
  const nodeIds = new Set(ids.nodeIds ?? []);
  const edgeIds = new Set(ids.edgeIds ?? []);
  if (nodeIds.size === 0 && edgeIds.size === 0) return doc;
  const nodes = doc.nodes.filter((node) => !nodeIds.has(node.id));
  const edges = doc.edges.filter(
    (edge) => !edgeIds.has(edge.id) && !nodeIds.has(edge.source) && !nodeIds.has(edge.target)
  );
  if (nodes.length === doc.nodes.length && edges.length === doc.edges.length) return doc;
  return { ...doc, nodes, edges };
}

export function duplicateNode(
  doc: ArchitectureDocument,
  nodeId: string,
  offset: WorkbenchPosition = { x: 40, y: 40 }
): { readonly doc: ArchitectureDocument; readonly nodeId: string | null } {
  const source = doc.nodes.find((node) => node.id === nodeId);
  if (!source) return { doc, nodeId: null };
  const added = addNode(
    doc,
    source.kind,
    { x: source.position.x + offset.x, y: source.position.y + offset.y },
    `${source.label} copy`
  );
  if (!added.nodeId) return added;
  const newId = added.nodeId;
  return {
    doc: {
      ...added.doc,
      nodes: added.doc.nodes.map((node) =>
        node.id === newId ? { ...node, config: { ...source.config } } : node
      ),
    },
    nodeId: newId,
  };
}

/** True when `target` can reach `source` through existing edges (adding source->target would close a cycle). */
export function wouldCreateCycle(doc: ArchitectureDocument, source: string, target: string): boolean {
  const adjacency = new Map<string, string[]>();
  for (const edge of doc.edges) {
    const list = adjacency.get(edge.source) ?? [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (current === source) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const next of adjacency.get(current) ?? []) stack.push(next);
  }
  return false;
}

/** Explains why `source -> target` is or is not a permitted connection. */
export function canConnect(doc: ArchitectureDocument, source: string, target: string): ConnectResult {
  if (source === target) return { ok: false, reason: "A component cannot connect to itself." };
  const from = doc.nodes.find((node) => node.id === source);
  const to = doc.nodes.find((node) => node.id === target);
  if (!from || !to) return { ok: false, reason: "Both endpoints must exist." };
  if (doc.edges.some((edge) => edge.source === source && edge.target === target)) {
    return { ok: false, reason: `${from.label} is already connected to ${to.label}.` };
  }
  if (doc.edges.length >= WORKBENCH_LIMITS.maxEdges) {
    return { ok: false, reason: `Limit of ${WORKBENCH_LIMITS.maxEdges} connections reached.` };
  }
  const entry = COMPONENT_CATALOG[from.kind];
  if (!entry.allowedTargets.includes(to.kind)) {
    const allowed = entry.allowedTargets.map((kind) => COMPONENT_CATALOG[kind].label);
    return {
      ok: false,
      reason:
        allowed.length === 0
          ? `${entry.label} does not call other components.`
          : `${entry.label} cannot call ${COMPONENT_CATALOG[to.kind].label}. Allowed: ${allowed.join(", ")}.`,
    };
  }
  if (wouldCreateCycle(doc, source, target)) {
    return { ok: false, reason: "This connection would create a request cycle." };
  }
  return { ok: true };
}

export function connect(
  doc: ArchitectureDocument,
  source: string,
  target: string,
  latencyMs: number = DEFAULT_EDGE_LATENCY_MS
): { readonly doc: ArchitectureDocument; readonly result: ConnectResult; readonly edgeId: string | null } {
  const result = canConnect(doc, source, target);
  if (!result.ok) return { doc, result, edgeId: null };
  const edgeId = nextElementId(allIds(doc), `e-${source}-${target}`.slice(0, 56));
  const edge: WorkbenchEdge = { id: edgeId, source, target, latencyMs };
  return { doc: { ...doc, edges: [...doc.edges, edge] }, result, edgeId };
}

/**
 * Patch for an edge. Phase 13 fields accept `null` to clear back to the default
 * (weight 1, condition "always", not optional, no per-call timeout).
 */
export interface EdgePatch {
  readonly latencyMs?: number;
  readonly weight?: number | null;
  readonly condition?: WorkbenchEdgeCondition | null;
  readonly optional?: boolean | null;
  readonly timeoutMs?: number | null;
}

export function updateEdge(doc: ArchitectureDocument, edgeId: string, patch: EdgePatch): ArchitectureDocument {
  let changed = false;
  const edges = doc.edges.map((edge) => {
    if (edge.id !== edgeId) return edge;
    const next: { -readonly [K in keyof WorkbenchEdge]: WorkbenchEdge[K] } = { ...edge };
    if (patch.latencyMs !== undefined && Number.isFinite(patch.latencyMs)) {
      next.latencyMs = Math.min(5_000, Math.max(0.1, patch.latencyMs));
    }
    if (patch.weight !== undefined) {
      if (patch.weight === null) delete next.weight;
      else if (Number.isFinite(patch.weight)) next.weight = Math.min(100, Math.max(1, Math.round(patch.weight)));
    }
    if (patch.condition !== undefined) {
      if (patch.condition === null || patch.condition === "always") delete next.condition;
      else if (WORKBENCH_EDGE_CONDITIONS.includes(patch.condition)) next.condition = patch.condition;
    }
    if (patch.optional !== undefined) {
      if (patch.optional === null || patch.optional === false) delete next.optional;
      else next.optional = true;
    }
    if (patch.timeoutMs !== undefined) {
      if (patch.timeoutMs === null) delete next.timeoutMs;
      else if (Number.isFinite(patch.timeoutMs)) next.timeoutMs = Math.min(60_000, Math.max(10, patch.timeoutMs));
    }
    const same =
      next.latencyMs === edge.latencyMs &&
      next.weight === edge.weight &&
      next.condition === edge.condition &&
      next.optional === edge.optional &&
      next.timeoutMs === edge.timeoutMs;
    if (same) return edge;
    changed = true;
    return next;
  });
  return changed ? { ...doc, edges } : doc;
}

/** Sets (or clears with `undefined`) a node's routing policy. */
export function setNodeRouting(
  doc: ArchitectureDocument,
  nodeId: string,
  routing: WorkbenchRoutingPolicy | undefined
): ArchitectureDocument {
  if (routing !== undefined && !WORKBENCH_ROUTING_POLICIES.includes(routing)) return doc;
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    if (node.id !== nodeId || node.routing === routing) return node;
    changed = true;
    const { routing: _previous, ...rest } = node;
    void _previous;
    return routing === undefined ? rest : { ...rest, routing };
  });
  return changed ? { ...doc, nodes } : doc;
}

export function renameDocument(doc: ArchitectureDocument, name: string): ArchitectureDocument {
  const trimmed = name.trim().slice(0, WORKBENCH_LIMITS.maxNameLength);
  return trimmed.length === 0 || trimmed === doc.name ? doc : { ...doc, name: trimmed };
}

export function createEmptyDocument(input: {
  readonly id: string;
  readonly name?: string;
  readonly nowIso: string;
  readonly seed?: number;
}): ArchitectureDocument {
  return {
    schemaVersion: 1,
    id: input.id,
    name: input.name ?? "Untitled architecture",
    description: "",
    seed: input.seed ?? 1_212,
    nodes: [],
    edges: [],
    createdAt: input.nowIso,
    updatedAt: input.nowIso,
  };
}
