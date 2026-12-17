import { describe, expect, it } from "vitest";

import {
  FLOW_LIMITS,
  FlowGraphError,
  checkExecutionGraph,
  flowWindowAt,
  runFlowSimulation,
  type ComponentTelemetry,
  type EdgeTelemetry,
  type ExecutionGraph,
  type FlowEdgeSpec,
  type FlowFault,
  type FlowNodeSpec,
  type FlowRunResult,
  type FlowWorkload,
} from "@/engine/simulation/flow";

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

function node(id: string, behavior: FlowNodeSpec["behavior"], over: Partial<FlowNodeSpec> = {}): FlowNodeSpec {
  return {
    id,
    label: id,
    kind: "Test",
    behavior,
    serviceMs: 5,
    concurrency: 8,
    queueCapacity: 100,
    instances: 1,
    errorRate: 0,
    routing: "fanout",
    ...over,
  };
}

function edge(id: string, source: string, target: string, over: Partial<FlowEdgeSpec> = {}): FlowEdgeSpec {
  return {
    id,
    source,
    target,
    mode: "sync",
    latencyMs: 1,
    weight: 1,
    condition: "always",
    optional: false,
    ...over,
  };
}

function graph(nodes: FlowNodeSpec[], edges: FlowEdgeSpec[], id = "g"): ExecutionGraph {
  return { id, nodes, edges };
}

function wl(over: Partial<FlowWorkload> = {}): FlowWorkload {
  return {
    rps: 20,
    durationMs: 10_000,
    seed: 7,
    readRatio: 1,
    keySpace: 100,
    zipfSkew: 0,
    arrival: "poisson",
    ...over,
  };
}

function comp(r: FlowRunResult, id: string): ComponentTelemetry {
  const c = r.total.components[id];
  if (!c) throw new Error(`missing component ${id}`);
  return c;
}
function edgeT(r: FlowRunResult, id: string): EdgeTelemetry {
  const e = r.total.edges[id];
  if (!e) throw new Error(`missing edge ${id}`);
  return e;
}

const client = node("client", "client", { serviceMs: 0, concurrency: 1, queueCapacity: 0, routing: "weighted" });

function simpleChain(svcMs = 10, lat = 2): ExecutionGraph {
  return graph([client, node("a", "server", { serviceMs: svcMs })], [edge("c-a", "client", "a", { latencyMs: lat })]);
}

// ---------------------------------------------------------------------------
// Graph checks
// ---------------------------------------------------------------------------

describe("checkExecutionGraph", () => {
  it("accepts a valid graph and reports reachable order and depth", () => {
    const g = graph(
      [client, node("a", "server"), node("b", "server"), node("c", "server")],
      [edge("e1", "client", "a"), edge("e2", "a", "b"), edge("e3", "b", "c")],
    );
    const check = checkExecutionGraph(g);
    expect(check.ok).toBe(true);
    expect(check.reachable).toEqual(["client", "a", "b", "c"]);
    expect(check.maxSyncDepth).toBe(3);
  });

  it("detects missing and multiple clients", () => {
    expect(checkExecutionGraph(graph([node("a", "server")], [])).issues.map((i) => i.code)).toContain("NO_CLIENT");
    const two = checkExecutionGraph(graph([client, { ...client, id: "c2" }], []));
    expect(two.ok).toBe(false);
    expect(two.issues.map((i) => i.code)).toContain("MULTIPLE_CLIENTS");
  });

  it("detects unknown endpoints", () => {
    const check = checkExecutionGraph(graph([client], [edge("e", "client", "ghost")]));
    expect(check.ok).toBe(false);
    expect(check.issues.some((i) => i.code === "UNKNOWN_ENDPOINT" && i.edgeIds?.[0] === "e")).toBe(true);
  });

  it("detects synchronous cycles as errors", () => {
    const g = graph(
      [client, node("a", "server"), node("b", "server")],
      [edge("e1", "client", "a"), edge("e2", "a", "b"), edge("e3", "b", "a")],
    );
    const check = checkExecutionGraph(g);
    expect(check.ok).toBe(false);
    expect(check.issues.some((i) => i.code === "SYNC_CYCLE" && i.severity === "error")).toBe(true);
    expect(() => runFlowSimulation(g, wl())).toThrow(FlowGraphError);
  });

  it("flags async cycles as warnings only", () => {
    const g = graph(
      [client, node("q", "queue"), node("w", "server")],
      [
        edge("e1", "client", "q", { mode: "publish" }),
        edge("e2", "q", "w", { mode: "consume" }),
        edge("e3", "w", "q", { mode: "publish" }),
      ],
    );
    const check = checkExecutionGraph(g);
    expect(check.ok).toBe(true);
    expect(check.issues.some((i) => i.code === "ASYNC_CYCLE" && i.severity === "warning")).toBe(true);
  });

  it("warns about unreachable nodes", () => {
    const check = checkExecutionGraph(graph([client, node("a", "server"), node("lonely", "server")], [edge("e", "client", "a")]));
    expect(check.ok).toBe(true);
    const issue = check.issues.find((i) => i.code === "UNREACHABLE");
    expect(issue?.nodeIds).toEqual(["lonely"]);
  });

  it("rejects oversized graphs and invalid numbers", () => {
    const nodes = [client];
    for (let i = 0; i < FLOW_LIMITS.maxNodes; i++) nodes.push(node(`n${i}`, "server"));
    expect(checkExecutionGraph(graph(nodes, [])).issues.map((i) => i.code)).toContain("TOO_LARGE");

    const bad = checkExecutionGraph(
      graph([client, node("a", "server", { concurrency: 0, serviceMs: Number.NaN })], [edge("e", "client", "a", { latencyMs: -1 })]),
    );
    expect(bad.ok).toBe(false);
    expect(bad.issues.filter((i) => i.code === "INVALID_SPEC").length).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Request flow
// ---------------------------------------------------------------------------

describe("single path", () => {
  it("latency is about 2 x transit + service", () => {
    const r = runFlowSimulation(simpleChain(10, 2), wl({ rps: 10, arrival: "uniform" }));
    const arch = r.total.architecture;
    expect(r.status).toBe("complete");
    expect(arch.failedRequests).toBe(0);
    expect(arch.completedRequests).toBeGreaterThan(90);
    expect(arch.latency.meanMs).toBeGreaterThan(12);
    expect(arch.latency.meanMs).toBeLessThan(16);
    expect(arch.errorPct).toBe(0);
    expect(comp(r, "client").utilization).toBeNull();
  });

  it("completed + failed + in-flight equals offered (no duplicate completion)", () => {
    const r = runFlowSimulation(simpleChain(20, 3), wl({ rps: 60 }));
    const a = r.total.architecture;
    expect(a.completedRequests + a.failedRequests + a.inFlight).toBe(a.offeredRequests);
  });
});

describe("multi-edge routing", () => {
  const fan = (routing: FlowNodeSpec["routing"], bSvc = 5, over: Partial<FlowEdgeSpec> = {}) =>
    graph(
      [
        client,
        node("gw", "server", { serviceMs: 1, routing }),
        node("a", "server", { serviceMs: 5 }),
        node("b", "server", { serviceMs: bSvc }),
      ],
      [edge("c-gw", "client", "gw"), edge("gw-a", "gw", "a"), edge("gw-b", "gw", "b", over)],
    );

  it("fanout executes every branch (equal per-edge sent counts)", () => {
    const r = runFlowSimulation(fan("fanout"), wl({ rps: 30 }));
    expect(edgeT(r, "gw-a").sent).toBe(edgeT(r, "gw-b").sent);
    expect(edgeT(r, "gw-a").sent).toBe(comp(r, "gw").arrivals);
    expect(comp(r, "a").arrivals).toBe(comp(r, "b").arrivals);
  });

  it("fanout join waits for the slowest branch", () => {
    const slow = runFlowSimulation(fan("fanout", 100), wl({ rps: 10 }));
    // slowest branch alone takes >= 50 ms of service
    expect(slow.total.architecture.latency.p50Ms).toBeGreaterThan(50);
    const fast = runFlowSimulation(fan("fanout", 5), wl({ rps: 10 }));
    expect(fast.total.architecture.latency.meanMs).toBeLessThan(slow.total.architecture.latency.meanMs!);
  });

  it("fanout fails fast on a required failure and keeps orphans running", () => {
    const g = graph(
      [
        client,
        node("gw", "server", { serviceMs: 1 }),
        node("slow", "server", { serviceMs: 300 }),
        node("bad", "server", { serviceMs: 2, errorRate: 1 }),
      ],
      [edge("c-gw", "client", "gw"), edge("gw-slow", "gw", "slow"), edge("gw-bad", "gw", "bad")],
    );
    const r = runFlowSimulation(g, wl({ rps: 10 }));
    const arch = r.total.architecture;
    expect(arch.completedRequests).toBe(0);
    expect(arch.failedRequests).toBeGreaterThan(50);
    // root cause is reported at architecture level; the gateway reports the propagated reason
    expect(arch.failuresByReason.app_error).toBe(arch.failedRequests);
    expect(arch.failuresByReason.downstream_failure).toBeUndefined();
    expect(comp(r, "gw").failuresByReason.downstream_failure).toBeGreaterThan(0);
    const failed = r.traces.find((t) => t.outcome === "failed");
    expect(failed?.failure).toBe("app_error");
    expect((failed!.endMs ?? 0) - failed!.startMs).toBeLessThan(100);
    // orphan keeps consuming capacity on the slow branch
    expect(comp(r, "slow").arrivals).toBeGreaterThan(50);
    expect(comp(r, "slow").utilization).toBeGreaterThan(0);
  });

  it("an optional branch failure only degrades the request", () => {
    const g = graph(
      [
        client,
        node("gw", "server", { serviceMs: 1 }),
        node("ok", "server"),
        node("flaky", "server", { serviceMs: 2, errorRate: 1 }),
      ],
      [edge("c-gw", "client", "gw"), edge("gw-ok", "gw", "ok"), edge("gw-flaky", "gw", "flaky", { optional: true })],
    );
    const r = runFlowSimulation(g, wl({ rps: 10 }));
    expect(r.total.architecture.failedRequests).toBe(0);
    expect(r.total.architecture.completedRequests).toBeGreaterThan(50);
    expect(edgeT(r, "gw-flaky").failed).toBeGreaterThan(0);
    const gwSpan = r.traces[0]!.spans.find((s) => s.nodeId === "gw");
    expect(gwSpan?.degraded).toBe(true);
    expect(gwSpan?.outcome).toBe("ok");
  });

  it("sequential routing calls branches one after another", () => {
    const g = fan("sequential", 20);
    const r = runFlowSimulation(g, wl({ rps: 10 }));
    const trace = r.traces[0]!;
    const a = trace.spans.find((s) => s.nodeId === "a")!;
    const b = trace.spans.find((s) => s.nodeId === "b")!;
    expect(b.sentMs).toBeGreaterThanOrEqual(a.settledMs!);
    const parallel = runFlowSimulation(fan("fanout", 20), wl({ rps: 10 }));
    expect(r.total.architecture.latency.meanMs!).toBeGreaterThan(parallel.total.architecture.latency.meanMs!);
  });

  it("sequential stops at a required failure but continues past an optional one", () => {
    const mk = (optional: boolean) =>
      graph(
        [
          client,
          node("gw", "server", { serviceMs: 1, routing: "sequential" }),
          node("bad", "server", { errorRate: 1 }),
          node("after", "server"),
        ],
        [edge("c", "client", "gw"), edge("gw-bad", "gw", "bad", { optional }), edge("gw-after", "gw", "after")],
      );
    const strict = runFlowSimulation(mk(false), wl({ rps: 10 }));
    expect(edgeT(strict, "gw-after").sent).toBe(0);
    expect(strict.total.architecture.completedRequests).toBe(0);
    const lenient = runFlowSimulation(mk(true), wl({ rps: 10 }));
    expect(edgeT(lenient, "gw-after").sent).toBeGreaterThan(50);
    expect(lenient.total.architecture.failedRequests).toBe(0);
  });

  it("weighted routing splits traffic by weight, deterministically", () => {
    const g = graph(
      [client, node("lb", "server", { serviceMs: 1, routing: "weighted" }), node("a", "server"), node("b", "server")],
      [edge("c", "client", "lb"), edge("lb-a", "lb", "a", { weight: 3 }), edge("lb-b", "lb", "b", { weight: 1 })],
    );
    const r1 = runFlowSimulation(g, wl({ rps: 40 }));
    const sa = edgeT(r1, "lb-a").sent;
    const sb = edgeT(r1, "lb-b").sent;
    expect(sa + sb).toBe(comp(r1, "lb").arrivals);
    expect(Math.abs(sa - 3 * sb)).toBeLessThanOrEqual(3);
    const r2 = runFlowSimulation(g, wl({ rps: 40 }));
    expect(edgeT(r2, "lb-a").sent).toBe(sa);
  });

  it("first policy returns on the first success and survives a failing branch", () => {
    const g = graph(
      [
        client,
        node("gw", "server", { serviceMs: 1, routing: "first" }),
        node("fast", "server", { serviceMs: 5 }),
        node("slow", "server", { serviceMs: 200 }),
      ],
      [edge("c", "client", "gw"), edge("gw-fast", "gw", "fast"), edge("gw-slow", "gw", "slow")],
    );
    const r = runFlowSimulation(g, wl({ rps: 10 }));
    expect(r.total.architecture.latency.p95Ms).toBeLessThan(60);
    // the slow branch still ran (orphan)
    expect(comp(r, "slow").arrivals).toBeGreaterThan(50);

    const flaky = graph(
      [
        client,
        node("gw", "server", { serviceMs: 1, routing: "first" }),
        node("fast", "server", { serviceMs: 2, errorRate: 1 }),
        node("slow", "server", { serviceMs: 100 }),
      ],
      [edge("c", "client", "gw"), edge("gw-fast", "gw", "fast"), edge("gw-slow", "gw", "slow")],
    );
    const r2 = runFlowSimulation(flaky, wl({ rps: 10 }));
    expect(r2.total.architecture.failedRequests).toBe(0);
    expect(r2.total.architecture.latency.p50Ms).toBeGreaterThan(50);
  });

  it("conditional edges route reads and writes separately", () => {
    const g = graph(
      [client, node("gw", "server", { serviceMs: 1 }), node("rd", "server"), node("wr", "server")],
      [
        edge("c", "client", "gw"),
        edge("gw-rd", "gw", "rd", { condition: "read" }),
        edge("gw-wr", "gw", "wr", { condition: "write" }),
      ],
    );
    const r = runFlowSimulation(g, wl({ rps: 50, readRatio: 0.7 }));
    const rd = edgeT(r, "gw-rd");
    const wr = edgeT(r, "gw-wr");
    expect(rd.sent + wr.sent).toBe(comp(r, "gw").arrivals);
    expect(rd.skippedByCondition).toBe(wr.sent);
    expect(wr.skippedByCondition).toBe(rd.sent);
    expect(rd.sent).toBeGreaterThan(wr.sent);
  });
});

describe("timeouts", () => {
  it("settles once as timeout while orphan work continues", () => {
    const g = graph(
      [client, node("gw", "server", { serviceMs: 1 }), node("slow", "server", { serviceMs: 400, concurrency: 64 })],
      [edge("c", "client", "gw"), edge("gw-slow", "gw", "slow", { timeoutMs: 50 })],
    );
    const r = runFlowSimulation(g, wl({ rps: 20 }));
    const a = r.total.architecture;
    expect(a.completedRequests).toBe(0);
    expect(a.failuresByReason.timeout).toBe(a.failedRequests);
    expect(a.completedRequests + a.failedRequests + a.inFlight).toBe(a.offeredRequests);
    const e = edgeT(r, "gw-slow");
    expect(e.timeouts).toBeGreaterThan(100);
    expect(e.succeeded).toBe(0);
    // each call settles exactly once: succeeded + failed never exceeds sent
    expect(e.succeeded + e.failed).toBeLessThanOrEqual(e.sent);
    // orphan work completed on the slow node after the timeouts
    expect(comp(r, "slow").completed).toBeGreaterThan(20);
    expect(comp(r, "slow").utilization).toBeGreaterThan(0.1);
  });

  it("node callTimeoutMs applies when an edge has none", () => {
    const g = graph(
      [client, node("gw", "server", { serviceMs: 1, callTimeoutMs: 30 }), node("slow", "server", { serviceMs: 300 })],
      [edge("c", "client", "gw"), edge("gw-slow", "gw", "slow")],
    );
    const r = runFlowSimulation(g, wl({ rps: 10 }));
    expect(edgeT(r, "gw-slow").timeouts).toBeGreaterThan(30);
  });
});

describe("faults", () => {
  const chain = () =>
    graph(
      [client, node("gw", "server", { serviceMs: 2 }), node("svc", "server", { serviceMs: 5 })],
      [edge("c", "client", "gw"), edge("gw-svc", "gw", "svc")],
    );

  it("kill-node fails calls with node_down only during the window", () => {
    const f: FlowFault[] = [{ id: "k", kind: "kill-node", targetId: "svc", startMs: 2000, durationMs: 3000 }];
    const r = runFlowSimulation(chain(), wl({ rps: 40 }), f);
    expect(r.total.architecture.failuresByReason.node_down).toBeGreaterThan(50);
    expect(r.series.errorPct[1]).toBe(0);
    expect(r.series.errorPct[6]).toBe(100);
    expect(r.series.errorPct[12]).toBe(0);
    expect(flowWindowAt(r, 3500, 500).components["svc"]!.down).toBe(true);
    expect(flowWindowAt(r, 8000, 500).components["svc"]!.down).toBe(false);
  });

  it("sever-edge fails calls with edge_severed at send", () => {
    const f: FlowFault[] = [{ id: "s", kind: "sever-edge", targetId: "gw-svc", startMs: 4000, durationMs: 2000 }];
    const r = runFlowSimulation(chain(), wl({ rps: 40 }), f);
    expect(r.total.architecture.failuresByReason.edge_severed).toBeGreaterThan(30);
    expect(r.series.errorPct[7]).toBe(0);
    expect(r.series.errorPct[9]).toBe(100);
    expect(r.series.errorPct[13]).toBe(0);
    // severed calls never reach the target
    expect(comp(r, "svc").arrivals).toBeLessThan(comp(r, "gw").arrivals);
  });

  it("latency fault multiplies service time inside the window", () => {
    const f: FlowFault[] = [{ id: "l", kind: "latency", targetId: "svc", startMs: 4000, durationMs: 2000, multiplier: 8 }];
    const r = runFlowSimulation(chain(), wl({ rps: 30 }), f);
    const during = flowWindowAt(r, 5000, 1000).architecture.latency.meanMs!;
    const before = flowWindowAt(r, 3000, 1000).architecture.latency.meanMs!;
    expect(during).toBeGreaterThan(before * 2);
  });

  it("traffic-spike multiplies the arrival rate", () => {
    const f: FlowFault[] = [{ id: "t", kind: "traffic-spike", startMs: 4000, durationMs: 2000, multiplier: 4 }];
    const r = runFlowSimulation(chain(), wl({ rps: 50 }), f);
    const spike = flowWindowAt(r, 5000, 1000).architecture.offeredRps;
    const calm = flowWindowAt(r, 3000, 1000).architecture.offeredRps;
    expect(spike).toBeGreaterThan(calm * 2.5);
  });

  it("a zero-rate traffic window pauses arrivals and they resume afterwards", () => {
    const f: FlowFault[] = [{ id: "z", kind: "traffic-spike", startMs: 4000, durationMs: 2000, multiplier: 0 }];
    const r = runFlowSimulation(chain(), wl({ rps: 50 }), f);
    expect(flowWindowAt(r, 6000, 2000).architecture.offeredRps).toBe(0);
    expect(flowWindowAt(r, 9000, 2000).architecture.offeredRps).toBeGreaterThan(20);
    expect(runFlowSimulation(chain(), wl({ rps: 50 }), f).fingerprint).toBe(r.fingerprint);
  });

  it("cache-flush empties the cache at the requested time", () => {
    const g = graph(
      [client, node("cache", "cache", { serviceMs: 1, cache: { capacity: 1000, ttlMs: 0 } }), node("db", "database", { serviceMs: 5 })],
      [edge("c", "client", "cache"), edge("cache-db", "cache", "db")],
    );
    const f: FlowFault[] = [{ id: "f", kind: "cache-flush", targetId: "cache", startMs: 5000 }];
    const r = runFlowSimulation(g, wl({ rps: 100, keySpace: 10 }), f);
    expect(comp(r, "cache").cache!.flushes).toBe(1);
    const before = r.series.cacheHitPct["cache"]![8]!;
    const after = r.series.cacheHitPct["cache"]![10]!;
    expect(before).toBeGreaterThan(95);
    expect(after).toBeLessThan(before);
  });
});

describe("capacity", () => {
  it("rejects with queue_full when a small server is overloaded", () => {
    const g = graph(
      [client, node("svc", "server", { serviceMs: 100, concurrency: 1, queueCapacity: 2 })],
      [edge("c", "client", "svc")],
    );
    const r = runFlowSimulation(g, wl({ rps: 100 }));
    const svc = comp(r, "svc");
    expect(svc.failuresByReason.queue_full).toBeGreaterThan(100);
    expect(r.total.architecture.failuresByReason.queue_full).toBeGreaterThan(100);
    expect(svc.utilization).toBeGreaterThan(0.9);
    expect(svc.maxQueueDepth).toBe(2);
  });

  it("fails calls deeper than the max call depth", () => {
    const nodes: FlowNodeSpec[] = [client];
    const edges: FlowEdgeSpec[] = [];
    let prev = "client";
    for (let i = 1; i <= FLOW_LIMITS.maxCallDepth + 1; i++) {
      nodes.push(node(`n${i}`, "server", { serviceMs: 0.1 }));
      edges.push(edge(`e${i}`, prev, `n${i}`, { latencyMs: 0.1 }));
      prev = `n${i}`;
    }
    const r = runFlowSimulation(graph(nodes, edges), wl({ rps: 5, durationMs: 4000 }));
    expect(r.total.architecture.failuresByReason.max_depth).toBe(r.total.architecture.failedRequests);
    expect(r.total.architecture.failedRequests).toBeGreaterThan(5);
  });
});

// ---------------------------------------------------------------------------
// Event-driven
// ---------------------------------------------------------------------------

describe("async messaging", () => {
  const brokerGraph = (consumer: Partial<FlowNodeSpec>, msg: Partial<NonNullable<FlowNodeSpec["messaging"]>> = {}) =>
    graph(
      [
        client,
        node("kafka", "broker", {
          serviceMs: 1,
          messaging: {
            partitions: 2,
            consumersPerGroup: 2,
            backlogCapacity: 5000,
            maxRetries: 2,
            retryBackoffMs: 10,
            deadLetter: true,
            ...msg,
          },
        }),
        node("worker", "server", consumer),
      ],
      [
        edge("c-k", "client", "kafka", { mode: "publish" }),
        edge("k-w", "kafka", "worker", { mode: "consume" }),
      ],
    );

  it("publish ack does not wait for the consumer", () => {
    const fast = runFlowSimulation(brokerGraph({ serviceMs: 5 }), wl({ rps: 20, readRatio: 0 }));
    const slow = runFlowSimulation(brokerGraph({ serviceMs: 400, concurrency: 64 }), wl({ rps: 20, readRatio: 0 }));
    const lf = fast.total.architecture.latency.meanMs!;
    const ls = slow.total.architecture.latency.meanMs!;
    expect(Math.abs(lf - ls)).toBeLessThan(2);
    expect(ls).toBeLessThan(10);
    expect(slow.total.architecture.failedRequests).toBe(0);
    // consumer work is reported on the consume edge and the group
    expect(edgeT(slow, "k-w").sent).toBeGreaterThan(20);
    const group = comp(slow, "kafka").messaging!.groups[0]!;
    expect(group.consumerNodeId).toBe("worker");
    expect(group.endToEnd.meanMs).toBeGreaterThan(300);
    // the trace lists spawned messages separately
    expect(slow.traces[0]!.messages.length).toBeGreaterThan(0);
    expect(slow.traces[0]!.messages[0]!.brokerId).toBe("kafka");
  });

  it("consumer lag grows when consumers are too slow", () => {
    const slow = runFlowSimulation(
      brokerGraph({ serviceMs: 100 }, { partitions: 1, consumersPerGroup: 1 }),
      wl({ rps: 50, readRatio: 0 }),
    );
    const lag = slow.series.consumerLag["k-w"]!;
    expect(lag[lag.length - 1]!).toBeGreaterThan(lag[4]!);
    expect(lag[lag.length - 1]!).toBeGreaterThan(100);
    expect(comp(slow, "kafka").messaging!.groups[0]!.lag).toBe(lag[lag.length - 1]);
    expect(comp(slow, "kafka").messaging!.groups[0]!.utilization).toBeGreaterThan(0.9);

    const fast = runFlowSimulation(brokerGraph({ serviceMs: 2 }), wl({ rps: 50, readRatio: 0 }));
    const fl = fast.series.consumerLag["k-w"]!;
    expect(fl[fl.length - 1]!).toBeLessThan(10);
  });

  it("retries failures with backoff and dead-letters after maxRetries", () => {
    const r = runFlowSimulation(
      brokerGraph({ serviceMs: 2, errorRate: 1 }),
      wl({ rps: 10, readRatio: 0, durationMs: 8000 }),
    );
    const m = comp(r, "kafka").messaging!;
    const g = m.groups[0]!;
    expect(g.acked).toBe(0);
    expect(g.retries).toBeGreaterThan(0);
    expect(g.deadLettered).toBeGreaterThan(0);
    expect(m.deadLetterDepth).toBeGreaterThan(0);
    // consumer failure never fails the producer
    expect(r.total.architecture.failedRequests).toBe(0);
    expect(edgeT(r, "k-w").failed).toBeGreaterThan(0);
    const msgs = r.traces.flatMap((t) => t.messages);
    expect(msgs.some((x) => x.outcome === "dead_letter" && x.attempts === 3)).toBe(true);
  });

  it("a killed broker fails publishes and stops consumers", () => {
    const f: FlowFault[] = [{ id: "k", kind: "kill-node", targetId: "kafka", startMs: 3000, durationMs: 2000 }];
    const r = runFlowSimulation(brokerGraph({ serviceMs: 3 }), wl({ rps: 30, readRatio: 0 }), f);
    expect(r.total.architecture.failuresByReason.node_down).toBeGreaterThan(30);
    expect(comp(r, "kafka").messaging!.rejected).toBeGreaterThan(30);
    expect(flowWindowAt(r, 4900, 1000).edges["k-w"]!.sent).toBe(0);
    expect(flowWindowAt(r, 8000, 2000).edges["k-w"]!.sent).toBeGreaterThan(20);
  });

  it("a queue with several consume edges splits deliveries by weight", () => {
    const g = graph(
      [
        client,
        node("q", "queue", {
          serviceMs: 1,
          messaging: { partitions: 1, consumersPerGroup: 4, backlogCapacity: 5000, maxRetries: 1, retryBackoffMs: 10, deadLetter: false },
        }),
        node("w1", "server"),
        node("w2", "server"),
      ],
      [
        edge("c-q", "client", "q", { mode: "publish" }),
        edge("q-w1", "q", "w1", { mode: "consume", weight: 3 }),
        edge("q-w2", "q", "w2", { mode: "consume", weight: 1 }),
      ],
    );
    const r = runFlowSimulation(g, wl({ rps: 40, readRatio: 0 }));
    const a = edgeT(r, "q-w1").sent;
    const b = edgeT(r, "q-w2").sent;
    expect(a + b).toBeGreaterThan(300);
    expect(Math.abs(a - 3 * b)).toBeLessThanOrEqual(4);
  });
});

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

describe("cache and storage models", () => {
  it("keeps caches independent (different capacities, different hit rates)", () => {
    const g = graph(
      [
        client,
        node("gw", "server", { serviceMs: 1 }),
        node("small", "cache", { serviceMs: 1, cache: { capacity: 5, ttlMs: 0 } }),
        node("big", "cache", { serviceMs: 1, cache: { capacity: 5000, ttlMs: 0 } }),
        node("db1", "database"),
        node("db2", "database"),
      ],
      [
        edge("c", "client", "gw"),
        edge("gw-s", "gw", "small"),
        edge("gw-b", "gw", "big"),
        edge("s-db", "small", "db1"),
        edge("b-db", "big", "db2"),
      ],
    );
    const r = runFlowSimulation(g, wl({ rps: 60, keySpace: 200, zipfSkew: 0.9, durationMs: 20_000 }));
    const small = comp(r, "small").cache!;
    const big = comp(r, "big").cache!;
    expect(small.lookups).toBe(big.lookups);
    expect(big.hitRatePct!).toBeGreaterThan(small.hitRatePct! + 15);
    expect(small.capacity).toBe(5);
    expect(big.capacity).toBe(5000);
    expect(comp(r, "db2").arrivals).toBeLessThan(comp(r, "db1").arrivals);
    expect(big.backendRequestsAvoided).toBe(big.hits);
  });

  it("detects stale replica reads with large lag and none with zero lag", () => {
    const mk = (lag: number, svc: number) =>
      graph(
        [client, node("rs", "replica-set", { serviceMs: svc, storage: { partitions: 2, replicationLagMs: lag } })],
        [edge("c", "client", "rs")],
      );
    const lagged = runFlowSimulation(mk(2000, 3), wl({ rps: 60, readRatio: 0.5, keySpace: 5, durationMs: 15_000 }));
    const rep = comp(lagged, "rs").database!.replication!;
    expect(rep.configuredLagMs).toBe(2000);
    expect(rep.replicaReads).toBeGreaterThan(100);
    expect(rep.staleReads).toBeGreaterThan(0);
    expect(rep.staleReadPct!).toBeGreaterThan(30);
    expect(rep.observedLag.meanMs!).toBeGreaterThanOrEqual(2000);

    const instant = runFlowSimulation(mk(0, 0), wl({ rps: 60, readRatio: 0.5, keySpace: 5, durationMs: 15_000 }));
    const rep0 = comp(instant, "rs").database!.replication!;
    expect(rep0.replicaReads).toBeGreaterThan(100);
    expect(rep0.staleReads).toBe(0);
    expect(rep0.staleReadPct).toBe(0);
  });

  it("replicates primary writes along replication edges", () => {
    const g = graph(
      [
        client,
        node("db", "database", { serviceMs: 4 }),
        node("rs", "replica-set", { serviceMs: 4, storage: { partitions: 2, replicationLagMs: 100 } }),
      ],
      [edge("c", "client", "db"), edge("repl", "db", "rs", { mode: "replication" })],
    );
    const r = runFlowSimulation(g, wl({ rps: 30, readRatio: 0.5 }));
    const writes = comp(r, "db").database!.writes;
    expect(writes).toBeGreaterThan(50);
    expect(edgeT(r, "repl").sent).toBe(writes);
    const rep = comp(r, "rs").database!.replication!;
    expect(rep.observedLag.meanMs!).toBeGreaterThanOrEqual(100);
    expect(edgeT(r, "repl").latency.meanMs!).toBeGreaterThanOrEqual(100);
    // replication never blocks the writer
    expect(r.total.architecture.failedRequests).toBe(0);
  });

  it("storage writes cost 1.5x reads", () => {
    const g = graph([client, node("db", "database", { serviceMs: 10 })], [edge("c", "client", "db")]);
    const reads = runFlowSimulation(g, wl({ rps: 40, readRatio: 1 }));
    const writes = runFlowSimulation(g, wl({ rps: 40, readRatio: 0 }));
    const ratio = comp(writes, "db").meanServiceMs! / comp(reads, "db").meanServiceMs!;
    expect(ratio).toBeGreaterThan(1.3);
    expect(ratio).toBeLessThan(1.7);
  });

  it("exposes per-shard pools on a shard ring", () => {
    const g = graph(
      [client, node("ring", "shard-ring", { serviceMs: 2, storage: { partitions: 4, replicationLagMs: 0 } })],
      [edge("c", "client", "ring")],
    );
    const r = runFlowSimulation(g, wl({ rps: 60, keySpace: 1000, zipfSkew: 1.1 }));
    const db = comp(r, "ring").database!;
    expect(db.pools).toHaveLength(4);
    expect(db.pools.every((p) => p.role === "shard")).toBe(true);
    expect(db.pools.reduce((a, p) => a + p.requests, 0)).toBe(comp(r, "ring").arrivals);
    const reqs = db.pools.map((p) => p.requests);
    expect(Math.max(...reqs)).toBeGreaterThan(Math.min(...reqs));
    expect(db.replication).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Telemetry, determinism, bounds
// ---------------------------------------------------------------------------

describe("telemetry honesty", () => {
  it("reports null instead of zero for unavailable values", () => {
    const g = graph(
      [
        client,
        node("cdn", "cache", { serviceMs: 1, cache: { capacity: 0, ttlMs: 0 } }),
        node("db", "database"),
        node("idle", "server"),
      ],
      [edge("c", "client", "cdn"), edge("cdn-db", "cdn", "db"), edge("c-idle", "client", "idle", { condition: "write" })],
    );
    const r = runFlowSimulation(g, wl({ rps: 20, readRatio: 1 }));
    expect(comp(r, "cdn").cache!.hitRatePct).toBeNull();
    expect(comp(r, "cdn").cache!.fillPct).toBeNull();
    expect(comp(r, "db").database!.replication).toBeNull();
    expect(comp(r, "idle").latency.p95Ms).toBeNull();
    expect(comp(r, "idle").meanWaitMs).toBeNull();
    expect(comp(r, "client").utilization).toBeNull();
    expect(comp(r, "db").cache).toBeNull();
    expect(comp(r, "db").messaging).toBeNull();
    const first = r.traces[0]!;
    expect(first.spans.find((s) => s.nodeId === "cdn")?.cache).toBe("bypass");
  });

  it("an empty workload yields null latency and error rate", () => {
    const r = runFlowSimulation(simpleChain(), wl({ rps: 0 }));
    expect(r.total.architecture.offeredRequests).toBe(0);
    expect(r.total.architecture.errorPct).toBeNull();
    expect(r.total.architecture.latency.p95Ms).toBeNull();
    expect(r.series.p95Ms.every((v) => v === null)).toBe(true);
    expect(r.series.errorPct.every((v) => v === null)).toBe(true);
  });
});

describe("determinism and replay", () => {
  const g = () =>
    graph(
      [
        client,
        node("gw", "server", { serviceMs: 2 }),
        node("cache", "cache", { serviceMs: 1, cache: { capacity: 50, ttlMs: 2000 } }),
        node("db", "database", { serviceMs: 6, errorRate: 0.02 }),
      ],
      [edge("c", "client", "gw"), edge("gw-cache", "gw", "cache"), edge("cache-db", "cache", "db")],
    );

  it("same inputs give deep-equal results; a different seed changes the fingerprint", () => {
    const w = wl({ rps: 50, readRatio: 0.8, keySpace: 300, zipfSkew: 0.9 });
    const a = runFlowSimulation(g(), w);
    const b = runFlowSimulation(g(), w);
    expect(b).toEqual(a);
    expect(a.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    const c = runFlowSimulation(g(), { ...w, seed: w.seed + 1 });
    expect(c.fingerprint).not.toBe(a.fingerprint);
  });

  it("a run with untilMs equals the prefix of the full run", () => {
    const w = wl({ rps: 60, readRatio: 0.7, keySpace: 300, durationMs: 12_000 });
    const full = runFlowSimulation(g(), w);
    const prefix = runFlowSimulation(g(), w, [], { untilMs: 5000 });
    expect(prefix.simulatedMs).toBe(5000);
    expect(prefix.series.bucketMs).toBe(full.series.bucketMs);
    const n = 10;
    expect(prefix.series.throughputRps).toEqual(full.series.throughputRps.slice(0, n));
    expect(prefix.series.offeredRps).toEqual(full.series.offeredRps.slice(0, n));
    expect(prefix.series.p95Ms).toEqual(full.series.p95Ms.slice(0, n));
    expect(prefix.series.utilization["db"]).toEqual(full.series.utilization["db"]!.slice(0, n));
    expect(prefix.series.cacheHitPct["cache"]).toEqual(full.series.cacheHitPct["cache"]!.slice(0, n));
    expect(prefix.total).toEqual(flowWindowAt(full, 5000, Infinity));
  });

  it("flowWindowAt is pure: seeking backward and forward returns identical objects", () => {
    const r = runFlowSimulation(g(), wl({ rps: 40 }));
    const first = flowWindowAt(r, 6000);
    const other = flowWindowAt(r, 2000);
    const again = flowWindowAt(r, 6000);
    expect(again).toEqual(first);
    expect(flowWindowAt(r, 2000)).toEqual(other);
    expect(first.fromMs).toBe(4000);
    expect(first.toMs).toBe(6000);
    expect(flowWindowAt(r, r.simulatedMs, Infinity)).toEqual(r.total);
    // windows clamp to the simulated range
    expect(flowWindowAt(r, 1e9).toMs).toBe(r.simulatedMs);
    expect(flowWindowAt(r, -5).fromMs).toBe(0);
  });

  it("truncates when the event budget is exhausted", () => {
    const r = runFlowSimulation(g(), wl({ rps: 200 }), [], { maxEvents: 500 });
    expect(r.status).toBe("truncated");
    expect(r.truncation?.limit).toBe("maxEvents");
    expect(r.eventCount).toBe(500);
    expect(r.simulatedMs).toBeLessThan(10_000);
    expect(r.truncation!.atMs).toBeCloseTo(r.simulatedMs, 6);
  });

  it("retains a bounded number of traces with a root span", () => {
    const r = runFlowSimulation(g(), wl({ rps: 100 }));
    expect(r.traces.length).toBeGreaterThan(0);
    expect(r.traces.length).toBeLessThanOrEqual(FLOW_LIMITS.maxTraces);
    const t = r.traces[0]!;
    expect(t.spans[0]!.mode).toBe("root");
    expect(t.spans[0]!.parentSpanId).toBeNull();
    expect(t.spans.every((s) => s.depth <= FLOW_LIMITS.maxCallDepth)).toBe(true);
  });
});

describe("performance", () => {
  it("runs a 20 rps x 30 s template quickly", () => {
    const g = graph(
      [
        client,
        node("gw", "server", { serviceMs: 2 }),
        node("svc", "server", { serviceMs: 8 }),
        node("cache", "cache", { serviceMs: 1, cache: { capacity: 500, ttlMs: 0 } }),
        node("db", "database", { serviceMs: 6 }),
      ],
      [edge("c", "client", "gw"), edge("gw-svc", "gw", "svc"), edge("svc-cache", "svc", "cache"), edge("cache-db", "cache", "db")],
    );
    const start = performance.now();
    const r = runFlowSimulation(g, wl({ rps: 20, durationMs: 30_000, keySpace: 2000, zipfSkew: 0.9 }));
    const ms = performance.now() - start;
    console.info(`[perf] 20rps x 30s template: ${ms.toFixed(1)} ms, ${r.eventCount} events`);
    expect(r.status).toBe("complete");
    expect(ms).toBeLessThan(2000);
  });

  it("runs 400 rps x 30 s on a 10-node fanout graph", () => {
    const nodes: FlowNodeSpec[] = [client, node("gw", "server", { serviceMs: 1, concurrency: 64 })];
    const edges: FlowEdgeSpec[] = [edge("c", "client", "gw")];
    for (let i = 0; i < 8; i++) {
      nodes.push(node(`s${i}`, "server", { serviceMs: 3, concurrency: 64 }));
      edges.push(edge(`gw-s${i}`, "gw", `s${i}`));
    }
    const start = performance.now();
    const r = runFlowSimulation(graph(nodes, edges), wl({ rps: 400, durationMs: 30_000 }));
    const ms = performance.now() - start;
    console.info(`[perf] 400rps x 30s 10-node fanout: ${ms.toFixed(1)} ms, ${r.eventCount} events`);
    expect(r.status).toBe("complete");
    expect(ms).toBeLessThan(15_000);
  });
});
