import { describe, expect, it } from "vitest";
import { flowWindowAt, runFlowSimulation, type FlowRunResult } from "@/engine/simulation/flow";
import {
  addNode,
  connect,
  createEmptyDocument,
  instantiateTemplate,
  listTemplates,
  updateNode,
  type ArchitectureDocument,
} from "@/engine/workbench";
import { compileFlowGraph, deriveWorkload } from "@/engine/workbench/flow";
import { analyzeArchitecture, compareRuns } from "@/engine/workbench/intelligence";

/** Lead integration test: Workbench document -> flow graph -> engine -> intelligence -> comparison. */

function compile(doc: ArchitectureDocument) {
  const compiled = compileFlowGraph(doc);
  if (!compiled.ok) throw new Error(compiled.reasons.join(" "));
  return compiled.graph;
}

function tpl(id: string): ArchitectureDocument {
  const doc = instantiateTemplate(id, { id: `arch-${id}`, nowIso: "2026-12-17T00:00:00.000Z" });
  if (!doc) throw new Error(`unknown template ${id}`);
  return doc;
}

function build(steps: (doc: ArchitectureDocument) => ArchitectureDocument): ArchitectureDocument {
  return steps(createEmptyDocument({ id: "arch-int", name: "Integration", seed: 4242, nowIso: "2026-12-17T00:00:00.000Z" }));
}

function add(doc: ArchitectureDocument, kind: Parameters<typeof addNode>[1]): { doc: ArchitectureDocument; id: string } {
  const r = addNode(doc, kind, { x: doc.nodes.length * 200, y: 0 });
  if (!r.nodeId) throw new Error("node limit");
  return { doc: r.doc, id: r.nodeId };
}

function link(doc: ArchitectureDocument, a: string, b: string): ArchitectureDocument {
  const r = connect(doc, a, b);
  if (!r.result.ok) throw new Error(r.result.reason);
  return r.doc;
}

/** Client -> Gateway -> LB -> Service -> Database (journey 4 baseline). */
function baselineDoc(rps: number): { doc: ArchitectureDocument; ids: Record<string, string> } {
  let doc = build((d) => d);
  const ids: Record<string, string> = {};
  for (const [name, kind] of [
    ["client", "ClientCluster"],
    ["gw", "APIGateway"],
    ["lb", "LoadBalancer"],
    ["svc", "ServiceNode"],
    ["db", "DatabaseNode"],
  ] as const) {
    const r = add(doc, kind);
    doc = r.doc;
    ids[name] = r.id;
  }
  doc = link(doc, ids.client!, ids.gw!);
  doc = link(doc, ids.gw!, ids.lb!);
  doc = link(doc, ids.lb!, ids.svc!);
  doc = link(doc, ids.svc!, ids.db!);
  doc = updateNode(doc, ids.client!, { config: { rps, readRatioPct: 90 } });
  doc = updateNode(doc, ids.svc!, { config: { instances: 1, concurrency: 4, processingMs: 30 } });
  doc = updateNode(doc, ids.db!, { config: { concurrency: 8, processingMs: 25 } });
  return { doc, ids };
}

describe("Phase 13 integration: templates through the full pipeline", () => {
  for (const template of listTemplates()) {
    it(`template ${template.id} compiles, runs deterministically and analyzes`, () => {
      const doc = tpl(template.id);
      const graph = compile(doc);
      const workload = deriveWorkload(doc, { durationMs: 10_000 });
      const a = runFlowSimulation(graph, workload);
      const b = runFlowSimulation(graph, workload);
      expect(a.fingerprint).toBe(b.fingerprint);
      expect(a.status).toBe("complete");
      expect(a.total.architecture.completedRequests).toBeGreaterThan(0);
      const report = analyzeArchitecture(graph, a);
      expect(report).toEqual(analyzeArchitecture(graph, b));
      for (const f of report.findings) {
        expect(f.evidence.length).toBeGreaterThan(0);
        for (const id of f.componentIds) expect(graph.nodes.some((n) => n.id === id)).toBe(true);
      }
      expect(report.unsupported.length).toBeGreaterThan(0);
    });
  }
});

describe("Phase 13 integration: every simulated edge carries traffic in branching templates", () => {
  it("fanout-aggregator executes every branch (no first-edge-only behaviour)", () => {
    const doc = tpl("fanout-aggregator");
    const graph = compile(doc);
    const run = runFlowSimulation(graph, deriveWorkload(doc, { durationMs: 10_000 }));
    const syncEdges = graph.edges.filter((e) => e.mode === "sync");
    for (const e of syncEdges) {
      const t = run.total.edges[e.id]!;
      expect(t.sent + t.skippedByCondition, `edge ${e.id}`).toBeGreaterThan(0);
    }
  });

  it("kafka-pipeline delivers to every consumer group asynchronously", () => {
    const doc = tpl("kafka-pipeline");
    const graph = compile(doc);
    const run = runFlowSimulation(graph, deriveWorkload(doc, { durationMs: 10_000 }));
    const consume = graph.edges.filter((e) => e.mode === "consume");
    expect(consume.length).toBeGreaterThanOrEqual(2);
    for (const e of consume) expect(run.total.edges[e.id]!.succeeded).toBeGreaterThan(0);
    const broker = graph.nodes.find((n) => n.behavior === "broker")!;
    const messaging = run.total.components[broker.id]!.messaging!;
    expect(messaging.published).toBeGreaterThan(0);
    expect(messaging.groups.length).toBe(consume.length);
  });
});

describe("Phase 13 integration: journey 4 — optimization comparison with same workload and seed", () => {
  it("adding a cache, workers and a read replica measurably improves an overloaded baseline", () => {
    const { doc: base, ids } = baselineDoc(160);
    // Variant: more service workers, read-through cache, DB replicates to a replica set (reads -> cache -> replicas).
    let variant = updateNode(base, ids.svc!, { config: { instances: 3, concurrency: 8, processingMs: 30 } });
    const cache = add(variant, "CacheNode");
    variant = cache.doc;
    const replicas = add(variant, "ReplicaSet");
    variant = replicas.doc;
    // service: reads -> cache -> replica set; writes -> primary db -> (replication) -> replica set
    variant = link(variant, ids.svc!, cache.id);
    variant = link(variant, cache.id, replicas.id);
    variant = link(variant, ids.db!, replicas.id);
    variant = {
      ...variant,
      edges: variant.edges.map((e) =>
        e.source === ids.svc && e.target === ids.db
          ? { ...e, condition: "write" as const }
          : e.source === ids.svc && e.target === cache.id
            ? { ...e, condition: "read" as const }
            : e
      ),
    };

    const workload = deriveWorkload(base, { durationMs: 20_000 });
    const bGraph = compile(base);
    const vGraph = compile(variant);
    const bRun = runFlowSimulation(bGraph, workload);
    const vRun = runFlowSimulation(vGraph, workload);
    const result = compareRuns({
      baseline: { graph: bGraph, run: bRun, report: analyzeArchitecture(bGraph, bRun) },
      variant: { graph: vGraph, run: vRun, report: analyzeArchitecture(vGraph, vRun) },
    });
    expect(result.fairness.fair).toBe(true);
    const p95 = result.architecture.find((m) => m.key.includes("p95"))!;
    expect(p95.verdict).toBe("improved");
    const errors = result.architecture.find((m) => m.key.toLowerCase().includes("error"))!;
    expect(["improved", "unchanged"]).toContain(errors.verdict);
    expect(result.findings.resolved.length).toBeGreaterThan(0);
    expect(result.headline.length).toBeGreaterThan(0);

    // The replica set is modeled honestly: replica reads happen and replication is reported.
    const rs = vRun.total.components[replicas.id]!.database!;
    expect(rs.replication).not.toBeNull();
    expect(rs.replication!.replicaReads).toBeGreaterThan(0);
    // Cache is independent and measured.
    expect(vRun.total.components[cache.id]!.cache!.lookups).toBeGreaterThan(0);
  });

  it("identical configurations compare as unchanged and fair", () => {
    const { doc } = baselineDoc(40);
    const graph = compile(doc);
    const workload = deriveWorkload(doc, { durationMs: 10_000 });
    const run = runFlowSimulation(graph, workload);
    const report = analyzeArchitecture(graph, run);
    const result = compareRuns({ baseline: { graph, run, report }, variant: { graph, run: runFlowSimulation(graph, workload), report } });
    expect(result.fairness.fair).toBe(true);
    expect(result.overall).toBe("unchanged");
    for (const m of result.architecture) expect(["unchanged", "not-comparable"]).toContain(m.verdict);
  });

  it("different seeds are flagged as an unfair comparison", () => {
    const { doc } = baselineDoc(40);
    const graph = compile(doc);
    const a = runFlowSimulation(graph, deriveWorkload(doc, { durationMs: 5_000, seed: 1 }));
    const b = runFlowSimulation(graph, deriveWorkload(doc, { durationMs: 5_000, seed: 2 }));
    const result = compareRuns({
      baseline: { graph, run: a, report: analyzeArchitecture(graph, a) },
      variant: { graph, run: b, report: analyzeArchitecture(graph, b) },
    });
    expect(result.fairness.fair).toBe(false);
    expect(result.headline.toLowerCase()).toContain("not a fair comparison");
  });
});

describe("Phase 13 integration: seek / replay", () => {
  it("seeking backward and forward is order-independent and matches a prefix run", () => {
    const { doc } = baselineDoc(60);
    const graph = compile(doc);
    const workload = deriveWorkload(doc, { durationMs: 10_000 });
    const full: FlowRunResult = runFlowSimulation(graph, workload);
    const forward = [1_000, 4_000, 8_000].map((t) => flowWindowAt(full, t));
    const backward = [8_000, 4_000, 1_000].map((t) => flowWindowAt(full, t)).reverse();
    expect(forward).toEqual(backward);
    const prefix = runFlowSimulation(graph, workload, [], { untilMs: 4_000 });
    expect(prefix.total.architecture).toEqual(flowWindowAt(full, 4_000, Infinity).architecture);
  });
});

describe("Phase 13 integration: broker -> queue pipeline (review fix)", () => {
  it("delivers messages through a broker feeding a work queue to a worker", () => {
    let doc = build((d) => d);
    const ids: Record<string, string> = {};
    for (const [name, kind] of [
      ["client", "ClientCluster"],
      ["svc", "ServiceNode"],
      ["broker", "MessageBroker"],
      ["queue", "QueueNode"],
      ["worker", "ServiceNode"],
    ] as const) {
      const r = add(doc, kind);
      doc = r.doc;
      ids[name] = r.id;
    }
    doc = link(doc, ids.client!, ids.svc!);
    doc = link(doc, ids.svc!, ids.broker!);
    doc = link(doc, ids.broker!, ids.queue!);
    doc = link(doc, ids.queue!, ids.worker!);
    const graph = compile(doc);
    expect(graph.edges.find((e) => e.source === ids.broker && e.target === ids.queue)!.mode).toBe("consume");
    const run = runFlowSimulation(graph, { ...deriveWorkload(doc), durationMs: 10_000 }, []);
    const queueAcked = run.total.components[ids.queue!]!.messaging!.groups.reduce((n, g) => n + g.acked, 0);
    const brokerAcked = run.total.components[ids.broker!]!.messaging!.groups.reduce((n, g) => n + g.acked, 0);
    expect(brokerAcked).toBeGreaterThan(0);
    expect(queueAcked).toBeGreaterThan(0);
    expect(run.total.components[ids.worker!]!.arrivals).toBeGreaterThan(0);
  });
});
