import {
  addNode,
  connect,
  removeElements,
  setNodeRouting,
  updateEdge,
  updateNode,
} from "@/engine/workbench/graphOps";
import type {
  ArchitectureDocument,
  WorkbenchComponentKind,
} from "@/engine/workbench/workbenchTypes";

function must<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`reference builder: ${what}`);
  return value;
}

function add(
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

function link(doc: ArchitectureDocument, from: string, to: string): ArchitectureDocument {
  const r = connect(doc, from, to);
  if (!r.result.ok) throw new Error(`reference builder: connect ${from}->${to}: ${r.result.reason}`);
  return r.doc;
}

function unlink(doc: ArchitectureDocument, from: string, to: string): ArchitectureDocument {
  const edge = doc.edges.find((e) => e.source === from && e.target === to);
  if (!edge) throw new Error(`reference builder: no edge ${from}->${to}`);
  return removeElements(doc, { edgeIds: [edge.id] });
}

export interface ReferenceDesignSummary {
  readonly summary: string;
  readonly keyPatterns: readonly string[];
  readonly tradeOffs: readonly string[];
  readonly validAlternatives: readonly string[];
}

export const REFERENCE_SOLUTIONS: Readonly<
  Record<
    string,
    {
      readonly build: (starter: ArchitectureDocument) => ArchitectureDocument;
      readonly notes: ReferenceDesignSummary;
    }
  >
> = {
  "api-caching": {
    build: (starter) => {
      let d = unlink(starter, "service", "db");
      const c = add(d, "CacheNode", "Item cache", { cacheCapacity: 1_000, cacheTtlMs: 60_000 });
      d = link(c.doc, "service", c.id);
      return link(d, c.id, "db");
    },
    notes: {
      summary:
        "Places a read-through/cache-aside CacheNode between ServiceNode and DatabaseNode sized to hold hot keys for the full run.",
      keyPatterns: [
        "CacheNode sits inline on the read path so repeated reads resolve in memory (<2 ms).",
        "Writes still pass through to DatabaseNode so storage.writeCoverage stays >= 90%.",
      ],
      tradeOffs: [
        "Trades brief cache staleness (governed by TTL) and RAM cost for dramatic p95 latency reduction and DB offload.",
      ],
      validAlternatives: [
        "Using CacheCluster instead of CacheNode (higher memory ceiling and resilience at slightly higher provisioned slots).",
        "Adding a ReplicaSet for SQL read offload alongside or instead of caching if queries were uncacheable.",
      ],
    },
  },
  "url-shortener": {
    build: (starter) => {
      let d = updateNode(starter, "service", { config: { instances: 3, concurrency: 8 } });
      d = unlink(d, "service", "db");
      const c = add(d, "CacheNode", "Link cache", { cacheCapacity: 2_000, cacheTtlMs: 60_000 });
      d = link(c.doc, "service", c.id);
      return link(d, c.id, "db");
    },
    notes: {
      summary:
        "Scales ServiceNode instances horizontally and inserts a high-capacity CacheNode ahead of the database to absorb Zipfian redirect spikes.",
      keyPatterns: [
        "Horizontal ServiceNode scaling prevents compute queue saturation during traffic bursts.",
        "CacheNode absorbs hot short-code lookups before they hit the database.",
      ],
      tradeOffs: [
        "Higher instance count consumes capacity budget; keeping cache capacity right-sized avoids over-provisioning compute.",
      ],
      validAlternatives: [
        "Using CacheCluster + ReplicaSet or ShardRing for multi-terabyte write growth.",
      ],
    },
  },
  "async-orders": {
    build: (starter) => {
      let d = unlink(starter, "service", "db");
      const b = add(d, "QueueNode", "Order queue", { concurrency: 16 });
      d = link(b.doc, "service", b.id);
      const w = add(d, "WorkerPool", "Order workers", { concurrency: 16, processingMs: 20 });
      d = link(w.doc, b.id, w.id);
      return link(d, w.id, "db");
    },
    notes: {
      summary:
        "Decouples synchronous HTTP order acceptance from slow downstream persistence using QueueNode + WorkerPool.",
      keyPatterns: [
        "ServiceNode publishes to QueueNode and returns fast HTTP response (~5–15 ms).",
        "WorkerPool drains QueueNode asynchronously at steady concurrency into DatabaseNode.",
      ],
      tradeOffs: [
        "Trades immediate synchronous write confirmation for eventual completion and burst resilience.",
      ],
      validAlternatives: [
        "Using MessageBroker (Kafka) instead of QueueNode when multiple independent consumer groups need event replay.",
      ],
    },
  },
  "read-replicas": {
    build: (starter) => {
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
    notes: {
      summary:
        "Adds a ReplicaSet fed by WAL replication from DatabaseNode, routing reads conditionally to replicas and writes to the primary.",
      keyPatterns: [
        "Conditional edge routing (`read` -> ReplicaSet, `write` -> DatabaseNode).",
        "Replication edge (`db -> replica-set`) models WAL propagation and observable replication lag.",
      ],
      tradeOffs: [
        "Trades slight replica read staleness during replication lag for linear SQL read throughput scaling.",
      ],
      validAlternatives: [
        "Combining CacheNode in front of ReplicaSet for ultra-hot reads while routing uncached SQL reads to replicas.",
      ],
    },
  },
  "resilient-service": {
    build: (starter) => {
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
    notes: {
      summary:
        "Eliminates single points of failure at both compute and storage tiers using redundant nodes and `first` (failover) routing.",
      keyPatterns: [
        "Two independent ServiceNodes behind LoadBalancer with `first` routing survive single-node kill tests.",
        "Redundant storage targets cross-connected so neither service loses all DB paths when one DB fails.",
      ],
      tradeOffs: [
        "Doubles compute and storage footprint and requires data synchronization across active storage nodes.",
      ],
      validAlternatives: [
        "Using `weighted` routing across redundant nodes or pairing DatabaseNode + ReplicaSet / ShardRing.",
      ],
    },
  },
};
