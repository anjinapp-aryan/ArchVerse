import {
  addNode,
  connect,
  removeElements,
  setNodeRouting,
  updateNode,
  updateEdge,
} from "@/engine/workbench/graphOps";
import type { ArchitectureDocument, WorkbenchComponentKind } from "@/engine/workbench/workbenchTypes";

function must<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`reference builder: ${what}`);
  return value;
}

export function add(
  doc: ArchitectureDocument,
  kind: WorkbenchComponentKind,
  label: string,
  config: Record<string, number> = {},
  pos = { x: 100, y: 100 }
): { doc: ArchitectureDocument; id: string } {
  const r = addNode(doc, kind, pos, label);
  const id = must(r.nodeId, `add ${kind}`);
  return { doc: updateNode(r.doc, id, { config }), id };
}

export function link(doc: ArchitectureDocument, from: string, to: string): ArchitectureDocument {
  const r = connect(doc, from, to);
  if (!r.result.ok) throw new Error(`reference builder: connect ${from}->${to}: ${r.result.reason}`);
  return r.doc;
}

export function unlink(doc: ArchitectureDocument, from: string, to: string): ArchitectureDocument {
  const edge = doc.edges.find((e) => e.source === from && e.target === to);
  if (!edge) throw new Error(`reference builder: no edge ${from}->${to}`);
  return removeElements(doc, { edgeIds: [edge.id] });
}

/** Reference solutions: documents a strong learner could build from each starter. */
export const REFERENCE_BUILDERS: Readonly<Record<string, (starter: ArchitectureDocument) => ArchitectureDocument>> = {
  "api-caching": (starter) => {
    let d = unlink(starter, "service", "db");
    const c = add(d, "CacheNode", "Item cache", { cacheCapacity: 1_000, cacheTtlMs: 60_000 });
    d = link(c.doc, "service", c.id);
    return link(d, c.id, "db");
  },
  "url-shortener": (starter) => {
    let d = updateNode(starter, "service", { config: { instances: 3, concurrency: 8 } });
    d = unlink(d, "service", "db");
    const c = add(d, "CacheNode", "Link cache", { cacheCapacity: 2_000, cacheTtlMs: 60_000 });
    d = link(c.doc, "service", c.id);
    return link(d, c.id, "db");
  },
  "async-orders": (starter) => {
    let d = unlink(starter, "service", "db");
    const b = add(d, "QueueNode", "Order queue", { concurrency: 16 });
    d = link(b.doc, "service", b.id);
    const w = add(d, "WorkerPool", "Order workers", { concurrency: 16, processingMs: 20 });
    d = link(w.doc, b.id, w.id);
    return link(d, w.id, "db");
  },
  "read-replicas": (starter) => {
    let d = unlink(starter, "service", "db");
    const r = add(d, "ReplicaSet", "Read replicas", { instances: 3, concurrency: 8 });
    d = link(r.doc, "service", "db");
    d = link(d, "service", r.id);
    d = link(d, "db", r.id);
    const edges = d.edges;
    const toDb = edges.find((e) => e.source === "service" && e.target === "db")!;
    const toRs = edges.find((e) => e.source === "service" && e.target === r.id)!;
    d = updateEdge(d, toDb.id, { condition: "write" });
    return updateEdge(d, toRs.id, { condition: "read" });
  },
  "resilient-service": (starter) => {
    let d = updateNode(starter, "service", { label: "Service A", config: { instances: 1, concurrency: 8 } });
    const s2 = add(d, "ServiceNode", "Service B", { instances: 1, concurrency: 8 });
    d = s2.doc;
    d = updateNode(d, "db", { label: "Database A", config: { concurrency: 8 } });
    const db2 = add(d, "DatabaseNode", "Database B", { concurrency: 8 });
    d = db2.doc;
    d = unlink(d, "lb", "service");
    d = setNodeRouting(d, "lb", "first");
    d = link(d, "lb", "service");
    d = link(d, "lb", s2.id);
    d = setNodeRouting(d, "service", "first");
    d = setNodeRouting(d, s2.id, "first");
    d = link(d, "service", db2.id);
    d = link(d, s2.id, "db");
    d = link(d, s2.id, db2.id);
    return d;
  },
};

export { updateEdge };
