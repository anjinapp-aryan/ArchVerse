import { describe, expect, it } from "vitest";
import { DEFAULT_FLOW_WORKLOAD, type ExecutionGraph } from "@/engine/simulation/flow/flowTypes";
import {
  addNode,
  connect,
  createEmptyDocument,
  defaultConfigFor,
  instantiateTemplate,
  listTemplates,
  parseArchitectureDocument,
  parseArchitectureJson,
  serializeArchitecture,
  setNodeRouting,
  updateEdge,
  validateArchitecture,
  type ArchitectureDocument,
} from "@/engine/workbench";
import { applyNodeOverrides, compileFlowGraph, deriveWorkload, edgeModeFor } from "@/engine/workbench/flow";

const NOW = "2026-01-01T00:00:00.000Z";
const tpl = (id: string): ArchitectureDocument =>
  instantiateTemplate(id, { id: `doc-${id}`, nowIso: NOW }) as ArchitectureDocument;

function compile(doc: ArchitectureDocument): { graph: ExecutionGraph; notes: string[] } {
  const r = compileFlowGraph(doc);
  if (!r.ok) throw new Error(r.reasons.join("; "));
  return { graph: r.graph, notes: r.notes };
}
const node = (g: ExecutionGraph, id: string) => g.nodes.find((n) => n.id === id)!;
const edge = (g: ExecutionGraph, id: string) => g.edges.find((e) => e.id === id)!;

describe("compileFlowGraph", () => {
  for (const { id } of listTemplates()) {
    it(`template ${id} compiles with one client and valid references`, () => {
      const { graph } = compile(tpl(id));
      expect(graph.nodes.filter((n) => n.behavior === "client")).toHaveLength(1);
      const ids = new Set(graph.nodes.map((n) => n.id));
      for (const e of graph.edges) {
        expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
        expect(e.weight).toBeGreaterThanOrEqual(1);
      }
      expect(compile(tpl(id)).graph).toEqual(graph);
    });
  }

  it("maps behaviours and edge modes for the kafka pipeline", () => {
    const { graph } = compile(tpl("kafka-pipeline"));
    expect(node(graph, "client").behavior).toBe("client");
    expect(node(graph, "gateway").behavior).toBe("server");
    expect(node(graph, "broker").behavior).toBe("broker");
    expect(node(graph, "index-db").behavior).toBe("database");
    expect(edge(graph, "e-ingest-broker").mode).toBe("publish");
    expect(edge(graph, "e-broker-indexer").mode).toBe("consume");
    expect(edge(graph, "e-broker-analytics").mode).toBe("consume");
    expect(edge(graph, "e-indexer-index-db").mode).toBe("sync");
    const broker = node(graph, "broker");
    expect(broker.concurrency).toBe(64);
    expect(broker.queueCapacity).toBe(256);
    expect(broker.instances).toBe(4);
    expect(broker.messaging).toEqual({
      partitions: 4,
      consumersPerGroup: 2,
      backlogCapacity: 1_000,
      maxRetries: 3,
      retryBackoffMs: 200,
      deadLetter: true,
    });
    expect(node(graph, "indexer").errorRate).toBeCloseTo(0.03, 10);
  });

  it("queue node is a single partition", () => {
    let doc = tpl("three-tier");
    const q = addNode(doc, "QueueNode", { x: 0, y: 400 });
    doc = q.doc;
    doc = connect(doc, "service", q.nodeId as string).doc;
    doc = connect(doc, q.nodeId as string, "db").doc;
    const { graph } = compile(doc);
    const spec = node(graph, q.nodeId as string);
    expect(spec.behavior).toBe("queue");
    expect(spec.messaging?.partitions).toBe(1);
    expect(spec.messaging?.consumersPerGroup).toBe(8);
    expect(spec.messaging?.backlogCapacity).toBe(2_000);
  });

  it("server concurrency is concurrency x instances; gateway carries the timeout", () => {
    const { graph } = compile(tpl("scalable-web"));
    const svc = node(graph, "service");
    expect(svc.concurrency).toBe(8 * 4);
    expect(svc.instances).toBe(4);
    expect(svc.serviceMs).toBe(18);
    expect(node(graph, "gateway").callTimeoutMs).toBe(2_000);
    expect(node(graph, "lb").callTimeoutMs).toBeUndefined();
  });

  it("applies kind-default routing and explicit overrides", () => {
    const { graph } = compile(tpl("fanout-aggregator"));
    expect(node(graph, "gateway").routing).toBe("weighted");
    expect(node(graph, "client").routing).toBe("weighted");
    expect(node(graph, "bff").routing).toBe("fanout");
    expect(node(graph, "orders").routing).toBe("fanout");
    expect(node(graph, "orders-cache").routing).toBe("fanout");
    const doc = setNodeRouting(tpl("fanout-aggregator"), "bff", "first");
    expect(node(compile(doc).graph, "bff").routing).toBe("first");
    expect(setNodeRouting(doc, "bff", undefined).nodes.find((n) => n.id === "bff")).not.toHaveProperty("routing");
  });

  it("carries optional, timeout, condition and weight on edges", () => {
    const { graph } = compile(tpl("fanout-aggregator"));
    const recs = edge(graph, "e-bff-recs");
    expect(recs.optional).toBe(true);
    expect(recs.timeoutMs).toBe(150);
    expect(edge(graph, "e-bff-orders").optional).toBe(false);
    expect(edge(graph, "e-bff-orders").timeoutMs).toBeUndefined();
    expect(edge(graph, "e-bff-orders").condition).toBe("always");

    let doc = tpl("three-tier");
    doc = updateEdge(doc, "e-lb-service", { weight: 7, condition: "read" });
    const e = edge(compile(doc).graph, "e-lb-service");
    expect(e.weight).toBe(7);
    expect(e.condition).toBe("read");
  });

  it("read-replica-cqrs: conditional routes, cache, replica-set and replication mode", () => {
    const { graph } = compile(tpl("read-replica-cqrs"));
    expect(edge(graph, "e-service-read-cache").condition).toBe("read");
    expect(edge(graph, "e-service-primary").condition).toBe("write");
    expect(edge(graph, "e-read-cache-replicas").mode).toBe("sync");
    expect(edge(graph, "e-primary-replicas").mode).toBe("replication");
    expect(node(graph, "read-cache").behavior).toBe("cache");
    expect(node(graph, "read-cache").cache).toEqual({ capacity: 10_000, ttlMs: 10_000 });
    const rs = node(graph, "replicas");
    expect(rs.behavior).toBe("replica-set");
    expect(rs.storage).toEqual({ partitions: 3, replicationLagMs: 200 });
    expect(rs.instances).toBe(3);
    expect(rs.concurrency).toBe(8);
    expect(node(graph, "primary").storage).toEqual({ partitions: 1, replicationLagMs: 0 });
  });

  it("CDN becomes a cache only when cacheCapacity > 0", () => {
    const doc = tpl("scalable-web");
    expect(node(compile(doc).graph, "cdn").behavior).toBe("server");
    const cached = applyNodeOverrides(doc, [{ nodeId: "cdn", key: "cacheCapacity", value: 5_000 }]);
    const cdn = node(compile(cached).graph, "cdn");
    expect(cdn.behavior).toBe("cache");
    expect(cdn.cache).toEqual({ capacity: 5_000, ttlMs: 60_000 });
    expect(cdn.routing).toBe("weighted");
  });

  it("cache cluster and shard ring use shard counts", () => {
    const { graph } = compile(tpl("cache-aside"));
    const cc = node(graph, "cache");
    expect(cc.instances).toBe(3);
    expect(cc.concurrency).toBe(64 * 3);
    let doc = tpl("three-tier");
    const ring = addNode(doc, "ShardRing", { x: 0, y: 400 });
    doc = connect(ring.doc, "service", ring.nodeId as string).doc;
    const spec = node(compile(doc).graph, ring.nodeId as string);
    expect(spec.behavior).toBe("shard-ring");
    expect(spec.storage?.partitions).toBe(4);
    expect(spec.concurrency).toBe(8);
  });

  it("ShardRing -> DatabaseNode is a replication edge using the edge latency as lag", () => {
    let doc = tpl("three-tier");
    const ring = addNode(doc, "ShardRing", { x: 0, y: 400 });
    doc = connect(ring.doc, "service", ring.nodeId as string).doc;
    doc = connect(doc, ring.nodeId as string, "db", 30).doc;
    const { graph } = compile(doc);
    const e = graph.edges.find((x) => x.source === ring.nodeId && x.target === "db")!;
    expect(e.mode).toBe("replication");
    expect(node(graph, "db").storage?.replicationLagMs).toBe(30);
  });

  it("never leaks canvas positions into the graph", () => {
    const doc = tpl("three-tier");
    const moved = { ...doc, nodes: doc.nodes.map((n) => ({ ...n, position: { x: 999, y: -5 } })) };
    expect(compile(moved).graph).toEqual(compile(doc).graph);
    expect(JSON.stringify(compile(doc).graph)).not.toContain("position");
  });

  it("blocks documents with validation errors", () => {
    const empty = compileFlowGraph(createEmptyDocument({ id: "e", nowIso: NOW }));
    expect(empty.ok).toBe(false);
    const cyc = tpl("three-tier");
    const bad = { ...cyc, edges: [...cyc.edges, { id: "back", source: "db", target: "service", latencyMs: 4 }] };
    const r = compileFlowGraph(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.length).toBeGreaterThan(0);
  });

  it("drops extra client clusters with a note", () => {
    const base = tpl("three-tier");
    const extra = addNode(base, "ClientCluster", { x: 0, y: 500 });
    const doc = connect(extra.doc, extra.nodeId as string, "lb").doc;
    const { graph, notes } = compile(doc);
    expect(graph.nodes.filter((n) => n.behavior === "client")).toHaveLength(1);
    expect(graph.edges.some((e) => e.source === extra.nodeId)).toBe(false);
    expect(notes.join(" ")).toContain("Only the first Client Cluster");
  });

  it("compiles Phase 12 v1 documents that have none of the Phase 13 fields", () => {
    const legacy = JSON.parse(
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy",
        name: "Legacy",
        description: "",
        seed: 42,
        nodes: [
          { id: "c", kind: "ClientCluster", label: "C", position: { x: 0, y: 0 }, config: { rps: 30 } },
          { id: "s", kind: "ServiceNode", label: "S", position: { x: 1, y: 0 }, config: { instances: 2, concurrency: 8, processingMs: 18, queueCapacity: 64 } },
          { id: "d", kind: "DatabaseNode", label: "D", position: { x: 2, y: 0 }, config: { concurrency: 16, processingMs: 25, queueCapacity: 128 } },
        ],
        edges: [
          { id: "e1", source: "c", target: "s", latencyMs: 4 },
          { id: "e2", source: "s", target: "d", latencyMs: 4 },
        ],
        createdAt: NOW,
        updatedAt: NOW,
      })
    );
    const parsed = parseArchitectureDocument(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const { graph } = compile(parsed.doc);
    expect(graph.edges.map((e) => [e.mode, e.weight, e.condition, e.optional])).toEqual([
      ["sync", 1, "always", false],
      ["sync", 1, "always", false],
    ]);
    expect(node(graph, "s").errorRate).toBe(0);
    expect(deriveWorkload(parsed.doc).rps).toBe(30);
    expect(deriveWorkload(parsed.doc).readRatio).toBe(DEFAULT_FLOW_WORKLOAD.readRatio);
  });
});

describe("deriveWorkload / applyNodeOverrides", () => {
  it("derives rps, read ratio and seed from the document", () => {
    const doc = applyNodeOverrides(tpl("three-tier"), [
      { nodeId: "client", key: "rps", value: 55 },
      { nodeId: "client", key: "readRatioPct", value: 60 },
    ]);
    const w = deriveWorkload(doc);
    expect(w).toEqual({ ...DEFAULT_FLOW_WORKLOAD, rps: 55, readRatio: 0.6, seed: doc.seed });
    expect(deriveWorkload(doc, { durationMs: 5_000, seed: 9 })).toMatchObject({ durationMs: 5_000, seed: 9, rps: 55 });
  });

  it("applyNodeOverrides is pure, clamps to the field spec and ignores unknowns", () => {
    const doc = tpl("three-tier");
    const snapshot = JSON.stringify(doc);
    const out = applyNodeOverrides(doc, [
      { nodeId: "service", key: "instances", value: 9_999 },
      { nodeId: "service", key: "processingMs", value: 0.01 },
      { nodeId: "service", key: "replicationLagMs", value: 5 }, // not a ServiceNode field
      { nodeId: "ghost", key: "instances", value: 3 },
      { nodeId: "db", key: "concurrency", value: Number.NaN },
    ]);
    expect(JSON.stringify(doc)).toBe(snapshot);
    const svc = out.nodes.find((n) => n.id === "service")!;
    expect(svc.config.instances).toBe(64);
    expect(svc.config.processingMs).toBe(0.5);
    expect(svc.config).not.toHaveProperty("replicationLagMs");
    expect(out.nodes.find((n) => n.id === "db")!.config.concurrency).toBe(16);
  });
});

describe("Phase 13 catalog, validation and serialization", () => {
  it("exposes the new config fields with defaults", () => {
    expect(defaultConfigFor("ClientCluster")).toEqual({ rps: 20, readRatioPct: 80 });
    expect(defaultConfigFor("ServiceNode")).toMatchObject({ errorRatePct: 0 });
    expect(defaultConfigFor("CDNEdge")).toMatchObject({ cacheCapacity: 0 });
    expect(defaultConfigFor("ReplicaSet")).toMatchObject({ replicationLagMs: 50 });
    expect(defaultConfigFor("MessageBroker")).toMatchObject({ maxRetries: 3, retryBackoffMs: 200, deadLetter: 1 });
    expect(defaultConfigFor("QueueNode")).toMatchObject({ maxRetries: 3, retryBackoffMs: 200, deadLetter: 1 });
  });

  it("BRANCHING is now informational", () => {
    const issue = validateArchitecture(tpl("fanout-aggregator")).issues.find((i) => i.code === "BRANCHING");
    expect(issue?.severity).toBe("info");
    expect(validateArchitecture(tpl("fanout-aggregator")).warningCount).toBe(0);
  });

  it("warns when a broker or queue has no consumer", () => {
    const base = tpl("kafka-pipeline");
    const doc = {
      ...base,
      edges: base.edges.filter((e) => e.source !== "broker"),
      nodes: base.nodes.filter((n) => !["indexer", "analytics", "index-db", "analytics-db"].includes(n.id)),
    };
    const issue = validateArchitecture(doc).issues.find((i) => i.code === "MESSAGING_NO_CONSUMER");
    expect(issue?.severity).toBe("warning");
    expect(issue?.nodeIds).toEqual(["broker"]);
    expect(validateArchitecture(tpl("kafka-pipeline")).issues.map((i) => i.code)).not.toContain("MESSAGING_NO_CONSUMER");
  });

  it("reports routing that cannot take effect as info", () => {
    const withBroker = setNodeRouting(tpl("kafka-pipeline"), "broker", "first");
    expect(validateArchitecture(withBroker).issues.find((i) => i.code === "ROUTING_IGNORED")?.severity).toBe("info");
    const single = setNodeRouting(tpl("three-tier"), "lb", "first");
    expect(validateArchitecture(single).issues.some((i) => i.code === "ROUTING_IGNORED")).toBe(true);
    expect(validateArchitecture(tpl("fanout-aggregator")).issues.some((i) => i.code === "ROUTING_IGNORED")).toBe(false);
  });

  it("sync cycles are still errors", () => {
    const base = tpl("fanout-aggregator");
    const bad = { ...base, edges: [...base.edges, { id: "back", source: "orders", target: "bff", latencyMs: 4 }] };
    expect(validateArchitecture(bad).issues.find((i) => i.code === "CYCLE")?.severity).toBe("error");
  });

  it("round-trips routing, edge fields and new config keys byte-for-byte", () => {
    for (const id of ["fanout-aggregator", "kafka-pipeline", "read-replica-cqrs"]) {
      let doc = tpl(id);
      if (id === "read-replica-cqrs") doc = updateEdge(doc, "e-gateway-service", { weight: 3 });
      const text = serializeArchitecture(doc);
      const parsed = parseArchitectureJson(text);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.doc).toEqual(doc);
        expect(serializeArchitecture(parsed.doc)).toBe(text);
      }
    }
    const doc = tpl("fanout-aggregator");
    const raw = JSON.parse(serializeArchitecture(doc));
    expect(raw.nodes.find((n: { id: string }) => n.id === "bff").routing).toBe("fanout");
    expect(raw.edges.find((e: { id: string }) => e.id === "e-bff-recs")).toMatchObject({ optional: true, timeoutMs: 150 });
    expect(raw.nodes.find((n: { id: string }) => n.id === "recs").config.errorRatePct).toBe(3);
  });

  it("rejects out-of-range Phase 13 values on import", () => {
    const raw = JSON.parse(serializeArchitecture(tpl("fanout-aggregator")));
    const bad = (mutate: (d: any) => void) => {
      const d = structuredClone(raw);
      mutate(d);
      return parseArchitectureDocument(d).ok;
    };
    expect(bad((d) => (d.edges[3].timeoutMs = 5))).toBe(false);
    expect(bad((d) => (d.edges[3].weight = 0))).toBe(false);
    expect(bad((d) => (d.edges[3].condition = "sometimes"))).toBe(false);
    expect(bad((d) => (d.nodes[2].routing = "random"))).toBe(false);
    expect(bad((d) => (d.nodes[5].config.errorRatePct = 80))).toBe(false);
    expect(bad((d) => (d.nodes[0].config.readRatioPct = 101))).toBe(false);
  });

  it("updateEdge sets and clears Phase 13 fields", () => {
    const doc = tpl("three-tier");
    const set = updateEdge(doc, "e-lb-service", { weight: 5, condition: "write", optional: true, timeoutMs: 100 });
    expect(set.edges.find((e) => e.id === "e-lb-service")).toMatchObject({
      weight: 5,
      condition: "write",
      optional: true,
      timeoutMs: 100,
    });
    const cleared = updateEdge(set, "e-lb-service", { weight: null, condition: null, optional: null, timeoutMs: null });
    expect(cleared.edges.find((e) => e.id === "e-lb-service")).toEqual(doc.edges.find((e) => e.id === "e-lb-service"));
    expect(updateEdge(doc, "e-lb-service", {})).toBe(doc);
    expect(updateEdge(doc, "e-lb-service", { weight: 500, timeoutMs: 1 }).edges[1]).toMatchObject({
      weight: 100,
      timeoutMs: 10,
    });
  });
});

describe("edge modes (review fixes)", () => {
  it("treats broker -> queue as consume so the queue republishes", () => {
    expect(edgeModeFor("MessageBroker", "QueueNode")).toBe("consume");
    expect(edgeModeFor("ServiceNode", "MessageBroker")).toBe("publish");
    expect(edgeModeFor("MessageBroker", "ServiceNode")).toBe("consume");
  });
});
