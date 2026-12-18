import { describe, expect, it } from "vitest";
import {
  DEFAULT_FLOW_WORKLOAD,
  FLOW_ENGINE_VERSION,
  type ComponentTelemetry,
  type EdgeTelemetry,
  type ExecutionGraph,
  type FlowEdgeSpec,
  type FlowFault,
  type FlowNodeSpec,
  type FlowRunResult,
  type FlowSpan,
  type LatencySummary,
  type RequestTrace,
} from "@/engine/simulation/flow/flowTypes";
import { analyzeArchitecture, compareRuns } from "@/engine/workbench/intelligence";
import type { AnalysisReport } from "@/engine/workbench/intelligence";

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

const lat = (p95: number | null, mean: number | null = p95): LatencySummary => ({
  count: p95 === null ? 0 : 100,
  meanMs: mean,
  p50Ms: p95 === null ? null : p95 / 2,
  p95Ms: p95,
  p99Ms: p95 === null ? null : p95 * 1.2,
  maxMs: p95 === null ? null : p95 * 1.5,
});

function node(id: string, over: Partial<FlowNodeSpec> = {}): FlowNodeSpec {
  return {
    id,
    label: id,
    kind: "ServiceNode",
    behavior: "server",
    serviceMs: 10,
    concurrency: 10,
    queueCapacity: 100,
    instances: 2,
    errorRate: 0,
    routing: "sequential",
    ...over,
  };
}

function edge(id: string, source: string, target: string, over: Partial<FlowEdgeSpec> = {}): FlowEdgeSpec {
  return { id, source, target, mode: "sync", latencyMs: 1, weight: 1, condition: "always", optional: false, ...over };
}

function comp(id: string, over: Partial<ComponentTelemetry> = {}): ComponentTelemetry {
  return {
    nodeId: id,
    kind: "ServiceNode",
    behavior: "server",
    arrivals: 600,
    completed: 600,
    failed: 0,
    failuresByReason: {},
    utilization: 0.2,
    queueDepth: 0,
    maxQueueDepth: 2,
    queueCapacity: 100,
    meanWaitMs: 0,
    latency: lat(20),
    meanServiceMs: 10,
    capacitySlots: 10,
    cache: null,
    database: null,
    messaging: null,
    down: false,
    ...over,
  };
}

function etel(id: string, over: Partial<EdgeTelemetry> = {}): EdgeTelemetry {
  return {
    edgeId: id,
    mode: "sync",
    sent: 600,
    succeeded: 600,
    failed: 0,
    timeouts: 0,
    skippedByCondition: 0,
    latency: lat(10),
    throughputPerSec: 20,
    ...over,
  };
}

interface RunOpts {
  comps?: Record<string, ComponentTelemetry>;
  edges?: Record<string, EdgeTelemetry>;
  arch?: Partial<FlowRunResult["total"]["architecture"]>;
  workload?: Partial<FlowRunResult["workload"]>;
  faults?: FlowFault[];
  traces?: RequestTrace[];
  series?: Partial<FlowRunResult["series"]>;
  status?: FlowRunResult["status"];
  engineVersion?: string;
}

function run(o: RunOpts = {}): FlowRunResult {
  const components = o.comps ?? {};
  return {
    engineVersion: (o.engineVersion ?? FLOW_ENGINE_VERSION) as typeof FLOW_ENGINE_VERSION,
    graphId: "g",
    workload: { ...DEFAULT_FLOW_WORKLOAD, ...o.workload },
    faults: o.faults ?? [],
    status: o.status ?? "complete",
    simulatedMs: 30_000,
    eventCount: 1,
    total: {
      fromMs: 0,
      toMs: 30_000,
      architecture: {
        offeredRequests: 600,
        completedRequests: 600,
        failedRequests: 0,
        inFlight: 0,
        offeredRps: 20,
        throughputRps: 20,
        errorPct: 0,
        latency: lat(40),
        failuresByReason: {},
        peakUtilization: { nodeId: "svc", value: 0.2 },
        ...o.arch,
      },
      components,
      edges: o.edges ?? {},
    },
    series: {
      bucketMs: 500,
      throughputRps: [],
      offeredRps: [],
      p95Ms: [],
      errorPct: [],
      utilization: {},
      queueDepth: {},
      consumerLag: {},
      cacheHitPct: {},
      ...o.series,
    },
    traces: o.traces ?? [],
    fingerprint: "fp",
    buckets: { bucketMs: 500, count: 0, data: null },
  };
}

// client -> gw (1 instance) -> svc (3 instances) -> db (2 instances)
function chainGraph(over: { gw?: Partial<FlowNodeSpec>; svc?: Partial<FlowNodeSpec>; db?: Partial<FlowNodeSpec> } = {}): ExecutionGraph {
  return {
    id: "g",
    nodes: [
      node("client", { behavior: "client", instances: 1 }),
      node("gw", { instances: 1, ...over.gw }),
      node("svc", { instances: 3, ...over.svc }),
      node("db", { behavior: "database", kind: "DatabaseNode", instances: 2, ...over.db }),
    ],
    edges: [edge("e1", "client", "gw"), edge("e2", "gw", "svc"), edge("e3", "svc", "db")],
  };
}

function idleComps(): Record<string, ComponentTelemetry> {
  return {
    gw: comp("gw"),
    svc: comp("svc"),
    db: comp("db", { behavior: "database", kind: "DatabaseNode" }),
  };
}

const ids = (r: AnalysisReport) => r.findings.map((f) => f.id);

// ---------------------------------------------------------------------------
// analyzeArchitecture
// ---------------------------------------------------------------------------

describe("analyzeArchitecture", () => {
  it("detects a saturated service as critical with evidence and component ids", () => {
    const g = chainGraph();
    const r = analyzeArchitecture(
      g,
      run({
        comps: {
          ...idleComps(),
          svc: comp("svc", { utilization: 0.98, failuresByReason: { queue_full: 7 }, failed: 7, maxQueueDepth: 100 }),
        },
      }),
    );
    const f = r.findings.find((x) => x.id === "saturation:svc");
    expect(f).toBeDefined();
    expect(f!.severity).toBe("critical");
    expect(f!.basis).toBe("measured");
    expect(f!.componentIds).toEqual(["svc"]);
    expect(f!.evidence.length).toBeGreaterThan(0);
    expect(f!.evidence.some((e) => e.metric === "component.utilization" && e.value === 0.98 && e.threshold !== undefined)).toBe(true);
    expect(f!.recommendation?.action).toContain("svc");
    expect(["none", "low", "medium", "high"]).toContain(f!.recommendation!.relativeCost);
    expect(f!.recommendation!.assumptions.length).toBeGreaterThan(0);
    expect(ids(r)).toContain("queue-overload:svc");
    expect(r.counts.critical).toBeGreaterThan(0);
  });

  it("marks 0.85 <= utilization < 0.95 without rejections as warning", () => {
    const r = analyzeArchitecture(chainGraph(), run({ comps: { ...idleComps(), svc: comp("svc", { utilization: 0.9 }) } }));
    expect(r.findings.find((x) => x.id === "saturation:svc")!.severity).toBe("warning");
  });

  it("reports no bottleneck or capacity findings for an idle architecture", () => {
    const r = analyzeArchitecture(chainGraph(), run({ comps: idleComps(), edges: { e2: etel("e2"), e3: etel("e3") } }));
    expect(r.findings.filter((f) => f.category === "bottleneck" || f.category === "capacity")).toEqual([]);
    expect(r.findings.some((f) => f.category === "reliability")).toBe(false);
  });

  it("does not emit cache findings without a cache", () => {
    const r = analyzeArchitecture(chainGraph(), run({ comps: { ...idleComps(), svc: comp("svc", { utilization: 0.99 }) } }));
    expect(r.findings.some((f) => f.category === "cache")).toBe(false);
    expect(r.tradeOffs.some((t) => t.id.startsWith("cache-capacity"))).toBe(false);
  });

  it("reports a low cache hit rate with fill and eviction evidence", () => {
    const g: ExecutionGraph = {
      id: "g",
      nodes: [
        node("client", { behavior: "client" }),
        node("cache", { behavior: "cache", cache: { capacity: 100, ttlMs: 1000 } }),
        node("db", { behavior: "database", instances: 2 }),
      ],
      edges: [edge("e1", "client", "cache"), edge("e2", "cache", "db")],
    };
    const r = analyzeArchitecture(
      g,
      run({
        comps: {
          cache: comp("cache", {
            behavior: "cache",
            cache: {
              lookups: 500, hits: 100, misses: 400, hitRatePct: 20, evictions: 80, expirations: 0, invalidations: 0,
              flushes: 0, entries: 100, capacity: 100, fillPct: 100, backendRequestsAvoided: 100,
            },
          }),
        },
      }),
    );
    const f = r.findings.find((x) => x.id === "cache-low-hit-rate:cache")!;
    expect(f.category).toBe("cache");
    expect(f.evidence.map((e) => e.metric)).toEqual(expect.arrayContaining(["cache.hitRatePct", "cache.fillPct", "cache.evictions"]));
    expect(f.recommendation!.action).toContain("cache");
    expect(ids(r)).toContain("cache-eviction-pressure:cache");
    expect(r.tradeOffs.some((t) => t.id === "cache-capacity:cache")).toBe(true);
  });

  it("computes capacity rows from arrivals, slots and mean service time", () => {
    const r = analyzeArchitecture(
      chainGraph(),
      run({
        comps: {
          ...idleComps(),
          // 600 arrivals / 30 s = 20 rps; 4 slots * 1000 / 100 ms = 40 rps capacity
          svc: comp("svc", { arrivals: 600, capacitySlots: 4, meanServiceMs: 100, utilization: 0.5 }),
        },
      }),
    );
    const row = r.capacity.find((c) => c.componentId === "svc")!;
    expect(row.offeredRps).toBe(20);
    expect(row.estimatedCapacityRps).toBe(40);
    expect(row.headroomPct).toBe(50);
    expect(row.saturationMultiplier).toBe(2);
    expect(row.queueGrowthRisk).toBe("none");
    expect(row.basis).toBe("projected");
    expect(r.capacity.some((c) => c.componentId === "client")).toBe(false);
    expect(ids(r)).not.toContain("capacity-headroom:svc");
  });

  it("emits a projected capacity finding when saturation multiplier < 1.5 and handles null service time", () => {
    const r = analyzeArchitecture(
      chainGraph(),
      run({
        comps: {
          ...idleComps(),
          svc: comp("svc", { arrivals: 600, capacitySlots: 3, meanServiceMs: 100, utilization: 0.7 }), // cap 30, offered 20 -> 1.5? (not <)
          gw: comp("gw", { arrivals: 600, capacitySlots: 2, meanServiceMs: 100, utilization: 0.65 }), // cap 20 -> 1.0
          db: comp("db", { behavior: "database", meanServiceMs: null }),
        },
      }),
    );
    const f = r.findings.find((x) => x.id === "capacity-headroom:gw")!;
    expect(f.basis).toBe("projected");
    expect(f.severity).toBe("warning");
    expect(ids(r)).not.toContain("capacity-headroom:svc");
    const dbRow = r.capacity.find((c) => c.componentId === "db")!;
    expect(dbRow.estimatedCapacityRps).toBeNull();
    expect(dbRow.headroomPct).toBeNull();
    expect(dbRow.saturationMultiplier).toBeNull();
    expect(r.capacity.find((c) => c.componentId === "gw")!.queueGrowthRisk).toBe("low");
  });

  it("flags SPOF on a single-instance path node but not on redundant nodes", () => {
    const r = analyzeArchitecture(chainGraph(), run({ comps: idleComps() }));
    const spofs = r.findings.filter((f) => f.category === "single-point-of-failure").map((f) => f.id);
    expect(spofs).toContain("spof-path:gw");
    expect(spofs).not.toContain("spof-path:svc");
    expect(spofs).not.toContain("spof-path:db");
    expect(r.findings.find((f) => f.id === "spof-path:gw")!.basis).toBe("inferred");
  });

  const branchGraph = (routing: "fanout" | "weighted", optional = false): ExecutionGraph => ({
    id: "g",
    nodes: [
      node("client", { behavior: "client" }),
      node("gw", { instances: 2, routing }),
      node("a", { instances: 1 }),
      node("b", { instances: 1 }),
    ],
    edges: [edge("e1", "client", "gw"), { ...edge("e2", "gw", "a"), optional }, edge("e3", "gw", "b")],
  });
  const spofIds = (g: ExecutionGraph) =>
    analyzeArchitecture(g, run({ comps: { gw: comp("gw"), a: comp("a"), b: comp("b") } }))
      .findings.filter((f) => f.rule === "spof-path")
      .map((f) => f.id)
      .sort();

  it("does not flag single-instance nodes on alternative (weighted) branches", () => {
    expect(spofIds(branchGraph("weighted"))).toEqual([]);
  });

  it("flags every required single-instance child of a fanout join, but not optional ones", () => {
    expect(spofIds(branchGraph("fanout"))).toEqual(["spof-path:a", "spof-path:b"]);
    expect(spofIds(branchGraph("fanout", true))).toEqual(["spof-path:b"]);
  });

  it("does not treat read-only and write-only children of weighted routing as alternatives", () => {
    const g: ExecutionGraph = {
      id: "g",
      nodes: [
        node("client", { behavior: "client" }),
        node("gw", { instances: 2, routing: "weighted" }),
        node("a", { instances: 1 }),
        node("b", { instances: 1 }),
      ],
      edges: [edge("e1", "client", "gw"), edge("e2", "gw", "a", { condition: "read" }), edge("e3", "gw", "b", { condition: "write" })],
    };
    expect(spofIds(g)).toEqual(["spof-path:a", "spof-path:b"]);
  });

  it("flags a leaf cache that has no backend to fill from", () => {
    const g: ExecutionGraph = {
      id: "g",
      nodes: [node("client", { behavior: "client" }), node("cache", { behavior: "cache", instances: 2, cache: { capacity: 100, ttlMs: 1000 } })],
      edges: [edge("e1", "client", "cache")],
    };
    const r = analyzeArchitecture(
      g,
      run({
        comps: {
          cache: comp("cache", {
            behavior: "cache",
            cache: {
              lookups: 500, hits: 0, misses: 500, hitRatePct: 0, evictions: 0, expirations: 0, invalidations: 0,
              flushes: 0, entries: 0, capacity: 100, fillPct: 0, backendRequestsAvoided: 0,
            },
          }),
        },
      }),
    );
    expect(ids(r)).toContain("cache-no-backend:cache");
    expect(ids(r)).not.toContain("cache-low-hit-rate:cache");
  });

  it("flags a single stateful database without replication, and single-partition brokers", () => {
    const g: ExecutionGraph = {
      id: "g",
      nodes: [
        node("client", { behavior: "client" }),
        node("db", { behavior: "database", instances: 1 }),
        node("k", { behavior: "broker", instances: 1, messaging: { partitions: 1, consumersPerGroup: 3, backlogCapacity: 100, maxRetries: 1, retryBackoffMs: 10, deadLetter: true } }),
      ],
      edges: [edge("e1", "client", "db"), edge("e2", "client", "k", { mode: "publish" })],
    };
    const r = analyzeArchitecture(g, run({ comps: { db: comp("db", { behavior: "database" }), k: comp("k", { behavior: "broker" }) } }));
    expect(ids(r)).toContain("spof-database:db");
    const sp = r.findings.find((f) => f.id === "single-partition:k")!;
    expect(sp.severity).toBe("warning");
    expect(sp.recommendation!.action).toContain("partitions");
  });

  it("reports observed impact of a kill-node fault as measured", () => {
    const errs = Array.from({ length: 20 }, (_, i) => (i >= 4 && i < 8 ? 40 : 0));
    const r = analyzeArchitecture(
      chainGraph(),
      run({
        comps: idleComps(),
        faults: [{ id: "f1", kind: "kill-node", targetId: "svc", startMs: 2000, durationMs: 2000 }],
        series: { errorPct: errs },
      }),
    );
    const f = r.findings.find((x) => x.id === "fault-impact:f1")!;
    expect(f.basis).toBe("measured");
    expect(f.severity).toBe("critical");
    expect(f.evidence[0]?.value).toBe(40);
  });

  it("reports messaging and database findings", () => {
    const g: ExecutionGraph = {
      id: "g",
      nodes: [
        node("client", { behavior: "client" }),
        node("k", { behavior: "broker", messaging: { partitions: 2, consumersPerGroup: 4, backlogCapacity: 1000, maxRetries: 3, retryBackoffMs: 10, deadLetter: true } }),
        node("w", {}),
        node("db", { behavior: "replica-set" }),
      ],
      edges: [edge("e1", "client", "k", { mode: "publish" }), edge("e2", "k", "w", { mode: "consume" }), edge("e3", "client", "db")],
    };
    const lag = [0, 10, 50, 120, 200, 400];
    const r = analyzeArchitecture(
      g,
      run({
        series: { consumerLag: { e2: lag } },
        comps: {
          k: comp("k", {
            behavior: "broker",
            messaging: {
              published: 1000, rejected: 5, backlog: 400, backlogCapacity: 1000, partitions: [], deadLetterDepth: 2,
              groups: [{ edgeId: "e2", consumerNodeId: "w", consumers: 4, activeConsumers: 2, assignment: [0, 1], committedOffsets: [0, 0], lag: 400, delivered: 100, acked: 80, retries: 10, deadLettered: 2, dropped: 0, utilization: 0.9, endToEnd: lat(50) }],
            },
          }),
          w: comp("w"),
          db: comp("db", {
            behavior: "replica-set",
            database: {
              reads: 100, writes: 20, readLatency: lat(5), writeLatency: lat(8), poolUtilization: 0.97, poolRejections: 3, pools: [],
              replication: { configuredLagMs: 50, backlog: 4, observedLag: lat(200), replicaReads: 100, staleReads: 12, staleReadPct: 12 },
            },
          }),
        },
      }),
    );
    // messaging.partitions telemetry is [] so partition count is 0 -> consumers > partitions
    expect(ids(r)).toEqual(
      expect.arrayContaining([
        "backpressure:k",
        "consumer-lag:e2",
        "idle-consumers:e2",
        "dead-letter:e2",
        "retry-rate:e2",
        "db-pool:db",
        "stale-reads:db",
        "replication-lag:db",
      ]),
    );
    expect(r.findings.find((f) => f.id === "backpressure:k")!.severity).toBe("critical");
    expect(r.findings.find((f) => f.id === "db-pool:db")!.severity).toBe("critical");
    expect(r.tradeOffs.map((t) => t.id)).toEqual(expect.arrayContaining(["consumers-vs-partitions:k", "replicas-vs-replication:db"]));
  });

  it("flags reliability with failure reason evidence", () => {
    const r = analyzeArchitecture(
      chainGraph(),
      run({
        comps: idleComps(),
        arch: { errorPct: 6, failedRequests: 36, completedRequests: 564, failuresByReason: { timeout: 30, app_error: 6 } },
      }),
    );
    const f = r.findings.find((x) => x.id === "error-rate:architecture")!;
    expect(f.severity).toBe("critical");
    expect(f.evidence.some((e) => e.metric === "architecture.failuresByReason.timeout" && e.value === 30)).toBe(true);
  });

  it("flags constrained edges and slow fanout branches", () => {
    const g: ExecutionGraph = {
      id: "g",
      nodes: [
        node("client", { behavior: "client" }),
        node("gw", { routing: "fanout" }),
        node("a"),
        node("b"),
        node("c"),
      ],
      edges: [edge("e1", "client", "gw"), edge("e2", "gw", "a"), edge("e3", "gw", "b"), edge("e4", "gw", "c")],
    };
    const r = analyzeArchitecture(
      g,
      run({
        comps: { gw: comp("gw"), a: comp("a"), b: comp("b"), c: comp("c") },
        edges: {
          e2: etel("e2", { latency: lat(10) }),
          e3: etel("e3", { latency: lat(12) }),
          e4: etel("e4", { latency: lat(80), sent: 100, failed: 5, timeouts: 5 }),
        },
      }),
    );
    expect(ids(r)).toContain("slow-branch:e4");
    expect(ids(r)).toContain("constrained-edge:e4");
    expect(ids(r)).not.toContain("slow-branch:e2");
  });

  it("derives the critical path and latency hotspot from traces", () => {
    const span = (spanId: number, parent: number | null, nodeId: string, sent: number, arrived: number, end: number, settled: number, mode: FlowSpan["mode"] = "sync"): FlowSpan => ({
      spanId, parentSpanId: parent, nodeId, edgeId: parent === null ? null : `e-${nodeId}`, mode: parent === null ? "root" : mode,
      depth: 0, sentMs: sent, arrivedMs: arrived, serviceStartMs: arrived, serviceEndMs: end, settledMs: settled, outcome: "ok",
    });
    const trace: RequestTrace = {
      requestId: 1, operation: "read", key: 1, startMs: 0, endMs: 60, outcome: "ok", messages: [], truncatedSpans: false,
      spans: [
        span(1, null, "client", 0, 0, 0, 60),
        span(2, 1, "gw", 0, 1, 6, 58),
        span(3, 2, "svc", 6, 7, 57, 57),
        span(4, 2, "fast", 6, 7, 9, 12),
      ],
    };
    const g: ExecutionGraph = {
      id: "g",
      nodes: [node("client", { behavior: "client" }), node("gw"), node("svc"), node("fast")],
      edges: [edge("e-gw", "client", "gw"), edge("e-svc", "gw", "svc"), edge("e-fast", "gw", "fast")],
    };
    const r = analyzeArchitecture(g, run({ comps: { gw: comp("gw"), svc: comp("svc"), fast: comp("fast") }, traces: [trace], arch: { latency: lat(60) } }));
    expect(r.criticalPath!.nodeIds).toEqual(["client", "gw", "svc"]);
    expect(r.criticalPath!.contributionsMs.svc).toBe(50);
    const hot = r.findings.find((f) => f.id === "critical-path-hotspot:svc")!;
    expect(hot.severity).toBe("warning");
    expect(hot.componentIds).toEqual(["svc"]);
  });

  it("returns a null critical path without traces", () => {
    expect(analyzeArchitecture(chainGraph(), run({ comps: idleComps() })).criticalPath).toBeNull();
  });

  it("always lists unsupported analyses and notes truncated runs", () => {
    const r = analyzeArchitecture(chainGraph(), run({ comps: idleComps() }));
    const names = r.unsupported.map((u) => u.analysis);
    expect(names).toEqual(expect.arrayContaining(["Monetary cost", "Network bandwidth saturation", "Cross-region failover"]));
    expect(r.unsupported.every((u) => u.reason.length > 0)).toBe(true);
    expect(names).not.toContain("Complete-run results");
    const t = analyzeArchitecture(chainGraph(), run({ comps: idleComps(), status: "truncated" }));
    expect(t.unsupported.some((u) => /truncated/i.test(u.reason))).toBe(true);
  });

  it("is deterministic and sorted by severity, category, id", () => {
    const mk = () =>
      analyzeArchitecture(
        chainGraph(),
        run({
          comps: {
            ...idleComps(),
            gw: comp("gw", { utilization: 0.9 }),
            svc: comp("svc", { utilization: 0.99, failuresByReason: { queue_full: 3 }, failed: 3, maxQueueDepth: 95 }),
          },
          arch: { errorPct: 2, failedRequests: 12, failuresByReason: { queue_full: 12 } },
        }),
      );
    const a = mk();
    const b = mk();
    expect(a).toEqual(b);
    const order = { critical: 0, warning: 1, info: 2 } as const;
    for (let i = 1; i < a.findings.length; i++) {
      const p = a.findings[i - 1]!;
      const c = a.findings[i]!;
      const key = (f: typeof p) => [order[f.severity], f.category, f.id] as const;
      const [ps, pc, pi] = key(p);
      const [cs, cc, ci] = key(c);
      expect(ps < cs || (ps === cs && (pc < cc || (pc === cc && pi <= ci)))).toBe(true);
    }
    expect(new Set(ids(a)).size).toBe(ids(a).length);
    expect(a.counts.critical + a.counts.warning + a.counts.info).toBe(a.findings.length);
  });
});

// ---------------------------------------------------------------------------
// compareRuns
// ---------------------------------------------------------------------------

function side(o: RunOpts, g: ExecutionGraph = chainGraph()) {
  const r = run({ comps: idleComps(), ...o });
  return { graph: g, run: r, report: analyzeArchitecture(g, r) };
}

describe("compareRuns", () => {
  it("reports improvement with an evidence-based headline and resolved findings", () => {
    const baseline = side({
      comps: { ...idleComps(), svc: comp("svc", { utilization: 0.97, failuresByReason: { queue_full: 4 }, failed: 4 }) },
      arch: { latency: lat(120), throughputRps: 20 },
    });
    const variant = side({ arch: { latency: lat(45), throughputRps: 20 } });
    const cmp = compareRuns({ baseline, variant });
    expect(cmp.fairness.fair).toBe(true);
    expect(cmp.overall).toBe("improved");
    const p95 = cmp.architecture.find((m) => m.key === "p95Ms")!;
    expect(p95.verdict).toBe("improved");
    expect(p95.delta).toBe(-75);
    expect(cmp.architecture.find((m) => m.key === "throughputRps")!.verdict).toBe("unchanged");
    expect(cmp.findings.resolved.map((f) => f.id)).toContain("saturation:svc");
    expect(cmp.findings.introduced).toEqual([]);
    expect(cmp.headline).toContain("p95 latency 120 → 45 ms (−62.5%)");
    expect(cmp.headline).toContain("throughput unchanged");
    expect(cmp.headline).toMatch(/bottleneck/);
    const util = cmp.components.find((m) => m.key === "utilization" && m.componentId === "svc")!;
    expect(util.verdict).toBe("improved");
  });

  it("reports regression and introduced findings", () => {
    const baseline = side({ arch: { latency: lat(40) } });
    const variant = side({
      comps: { ...idleComps(), svc: comp("svc", { utilization: 0.99 }) },
      arch: { latency: lat(90), errorPct: 8 },
    });
    const cmp = compareRuns({ baseline, variant });
    expect(cmp.overall).toBe("regressed");
    expect(cmp.findings.introduced.map((f) => f.id)).toContain("saturation:svc");
    expect(cmp.headline).toMatch(/introduced/);
  });

  it("returns mixed when key metrics move in opposite directions", () => {
    const baseline = side({ arch: { latency: lat(100), throughputRps: 20 } });
    const variant = side({ arch: { latency: lat(50), throughputRps: 10 } });
    expect(compareRuns({ baseline, variant }).overall).toBe("mixed");
  });

  it("treats changes within tolerance as unchanged and never claims improvement", () => {
    const baseline = side({ arch: { latency: lat(100), throughputRps: 20, errorPct: 0 } });
    const variant = side({ arch: { latency: lat(104), throughputRps: 20.3, errorPct: 0.4 } });
    const cmp = compareRuns({ baseline, variant });
    expect(cmp.architecture.find((m) => m.key === "p95Ms")!.verdict).toBe("unchanged");
    expect(cmp.architecture.find((m) => m.key === "errorPct")!.verdict).toBe("unchanged");
    expect(cmp.overall).toBe("unchanged");
    expect(cmp.headline).not.toMatch(/→/);
  });

  it("flags unfair comparisons first in the headline", () => {
    const baseline = side({ workload: { seed: 1 } });
    const variant = side({ workload: { seed: 2 }, faults: [{ id: "x", kind: "traffic-spike", startMs: 0, durationMs: 10, multiplier: 2 }] });
    const cmp = compareRuns({ baseline, variant });
    expect(cmp.fairness.sameSeed).toBe(false);
    expect(cmp.fairness.sameWorkload).toBe(false);
    expect(cmp.fairness.sameFaults).toBe(false);
    expect(cmp.fairness.fair).toBe(false);
    expect(cmp.headline.startsWith("Not a fair comparison: different seeds")).toBe(true);
    const diffEngine = compareRuns({ baseline, variant: side({ workload: { seed: 1 }, engineVersion: "flow-0.9.0" }) });
    expect(diffEngine.fairness.sameEngineVersion).toBe(false);
    const truncated = compareRuns({ baseline, variant: side({ workload: { seed: 1 }, status: "truncated" }) });
    expect(truncated.fairness.sameCoverage).toBe(false);
    expect(truncated.fairness.notes).toContain("a run was truncated by a safety limit");
  });

  it("marks null metrics as not-comparable and omits absent optional metrics", () => {
    const baseline = side({ arch: { latency: lat(null), errorPct: null } });
    const variant = side({ arch: { latency: lat(50) } });
    const cmp = compareRuns({ baseline, variant });
    const p95 = cmp.architecture.find((m) => m.key === "p95Ms")!;
    expect(p95.verdict).toBe("not-comparable");
    expect(p95.delta).toBeNull();
    expect(cmp.architecture.find((m) => m.key === "errorPct")!.verdict).toBe("not-comparable");
    expect(cmp.architecture.some((m) => m.key === "cacheHitPct" || m.key === "consumerLagSum")).toBe(false);
    expect(cmp.headline).toContain("p95 latency not comparable");
  });

  it("includes optional aggregates when present on one side and tracks added/removed components", () => {
    const cacheTel = {
      lookups: 100, hits: 40, misses: 60, hitRatePct: 40, evictions: 0, expirations: 0, invalidations: 0, flushes: 0,
      entries: 10, capacity: 100, fillPct: 10, backendRequestsAvoided: 40,
    };
    const gv: ExecutionGraph = {
      id: "g",
      nodes: [...chainGraph().nodes, node("cache", { behavior: "cache" })],
      edges: chainGraph().edges,
    };
    const baseline = side({});
    const variant = side({ comps: { ...idleComps(), cache: comp("cache", { behavior: "cache", cache: cacheTel }) } }, gv);
    const cmp = compareRuns({ baseline, variant });
    const hit = cmp.architecture.find((m) => m.key === "cacheHitPct")!;
    expect(hit.baseline).toBeNull();
    expect(hit.variant).toBe(40);
    expect(hit.verdict).toBe("not-comparable");
    expect(cmp.addedComponentIds).toEqual(["cache"]);
    expect(cmp.removedComponentIds).toEqual([]);
    const back = compareRuns({ baseline: variant, variant: baseline });
    expect(back.removedComponentIds).toEqual(["cache"]);
  });

  it("lists persisting findings and is deterministic", () => {
    const sat = { ...idleComps(), svc: comp("svc", { utilization: 0.99 }) };
    const a = side({ comps: sat });
    const b = side({ comps: sat });
    const c1 = compareRuns({ baseline: a, variant: b });
    expect(c1.findings.persisting.map((f) => f.id)).toContain("saturation:svc");
    expect(c1.findings.resolved).toEqual([]);
    expect(c1).toEqual(compareRuns({ baseline: a, variant: b }));
  });
});
