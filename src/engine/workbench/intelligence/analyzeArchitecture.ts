/**
 * Phase 13 — deterministic architecture analysis. Pure TypeScript, rule-based.
 * Inputs: ExecutionGraph + FlowRunResult (whole-run telemetry, series, traces).
 * Every finding traces to measured telemetry, topology or configuration.
 */

import type {
  ComponentTelemetry,
  EdgeTelemetry,
  ExecutionGraph,
  FlowFailureReason,
  FlowNodeSpec,
  FlowRunResult,
  FlowSpan,
  RequestTrace,
} from "../../simulation/flow/flowTypes";
import {
  INTELLIGENCE_VERSION,
  type AnalysisReport,
  type CapacityRow,
  type CriticalPath,
  type Evidence,
  type Finding,
  type FindingCategory,
  type FindingSeverity,
  type Recommendation,
  type TradeOff,
} from "./intelligenceTypes";
import { THRESHOLDS as T } from "./thresholds";

const SEVERITY_ORDER: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 };

function r1(n: number): number {
  return Math.round(n * 10) / 10;
}
function r2(n: number): number {
  return Math.round(n * 100) / 100;
}
function pct(n: number): string {
  return `${r1(n * 100)}%`;
}

export function compareFindings(a: Finding, b: Finding): number {
  const s = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
  if (s !== 0) return s;
  if (a.category !== b.category) return a.category < b.category ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface FindingInput {
  readonly rule: string;
  readonly id: string;
  readonly category: FindingCategory;
  readonly severity: FindingSeverity;
  readonly basis: Finding["basis"];
  readonly title: string;
  readonly why: string;
  readonly evidence: readonly Evidence[];
  readonly componentIds?: readonly string[];
  readonly edgeIds?: readonly string[];
  readonly recommendation?: Recommendation;
  readonly limitations?: readonly string[];
}

function makeFinding(i: FindingInput): Finding {
  return {
    id: `${i.rule}:${i.id}`,
    rule: i.rule,
    category: i.category,
    severity: i.severity,
    basis: i.basis,
    title: i.title,
    why: i.why,
    evidence: i.evidence,
    componentIds: i.componentIds ?? [],
    edgeIds: i.edgeIds ?? [],
    recommendation: i.recommendation,
    limitations: i.limitations ?? [],
  };
}

const UNSUPPORTED: readonly { analysis: string; reason: string }[] = [
  {
    analysis: "Monetary cost",
    reason: "No grounded pricing inputs; relative resource cost (none/low/medium/high) is shown instead.",
  },
  {
    analysis: "Network bandwidth saturation",
    reason: "Edges model one-way latency only; throughput limits and packet loss are not modeled.",
  },
  {
    analysis: "Cross-region failover",
    reason: "The model is a single region; regional outages and DNS failover are not simulated.",
  },
  {
    analysis: "Memory and CPU saturation",
    reason: "Components expose parallel service slots and queues; memory pressure, GC and CPU contention are not modeled.",
  },
  {
    analysis: "Consistency beyond replica staleness",
    reason: "Only replication-lag staleness is modeled; quorum protocols, conflicts and split-brain are not.",
  },
];

function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}

// ---------------------------------------------------------------------------
// Critical path
// ---------------------------------------------------------------------------

interface SpanTree {
  readonly byId: Map<number, FlowSpan>;
  readonly children: Map<number, FlowSpan[]>;
}

function buildTree(trace: RequestTrace): SpanTree {
  const byId = new Map<number, FlowSpan>();
  const children = new Map<number, FlowSpan[]>();
  for (const s of trace.spans) byId.set(s.spanId, s);
  for (const s of trace.spans) {
    if (s.parentSpanId === null) continue;
    if (s.mode !== "sync" && s.mode !== "publish") continue;
    const list = children.get(s.parentSpanId) ?? [];
    list.push(s);
    children.set(s.parentSpanId, list);
  }
  return { byId, children };
}

function spanDuration(s: FlowSpan): number {
  return s.settledMs !== null ? s.settledMs - s.sentMs : -1;
}

function ownTime(s: FlowSpan): number {
  // wait + service at the node, excluding downstream calls.
  if (s.arrivedMs === null || s.serviceEndMs === null) return 0;
  return Math.max(0, s.serviceEndMs - s.arrivedMs);
}

function computeCriticalPath(trace: readonly RequestTrace[]): CriticalPath | null {
  const paths = new Map<string, { nodeIds: string[]; edgeIds: string[]; own: number[][] }>();
  for (const trace_ of trace) {
    if (trace_.outcome !== "ok" || trace_.spans.length === 0) continue;
    const tree = buildTree(trace_);
    const root = trace_.spans.find((s) => s.parentSpanId === null);
    if (!root) continue;
    const nodeIds: string[] = [];
    const edgeIds: string[] = [];
    const own: number[] = [];
    let cur: FlowSpan | undefined = root;
    while (cur) {
      nodeIds.push(cur.nodeId);
      if (cur.edgeId) edgeIds.push(cur.edgeId);
      own.push(ownTime(cur));
      const kids = (tree.children.get(cur.spanId) ?? []).filter((k) => k.outcome === "ok");
      let best: FlowSpan | undefined;
      for (const k of kids) {
        if (!best || spanDuration(k) > spanDuration(best)) best = k;
      }
      cur = best;
    }
    const key = nodeIds.join(">");
    const entry = paths.get(key) ?? { nodeIds, edgeIds, own: [] };
    entry.own.push(own);
    paths.set(key, entry);
  }
  if (paths.size === 0) return null;
  let bestKey: string | null = null;
  for (const [k, v] of paths) {
    if (bestKey === null) bestKey = k;
    else {
      const cur = paths.get(bestKey)!;
      if (v.own.length > cur.own.length || (v.own.length === cur.own.length && k < bestKey)) bestKey = k;
    }
  }
  const chosen = paths.get(bestKey!)!;
  const contributionsMs: Record<string, number> = {};
  chosen.nodeIds.forEach((id, idx) => {
    const sum = chosen.own.reduce((acc, row) => acc + (row[idx] ?? 0), 0);
    contributionsMs[id] = r2(sum / chosen.own.length);
  });
  return { nodeIds: chosen.nodeIds, edgeIds: chosen.edgeIds, contributionsMs };
}

// ---------------------------------------------------------------------------
// Topology helpers
// ---------------------------------------------------------------------------

/**
 * Components whose loss fails every client request, honoring routing policy:
 * under fanout/sequential every non-optional child is required; under
 * weighted/first the children are alternatives, so one surviving child is
 * enough. Optional edges never propagate failure. Conditional edges are
 * treated as required (their loss fails the matching subset of requests).
 */
function computeDominators(graph: ExecutionGraph): Set<string> {
  const client = graph.nodes.find((n) => n.behavior === "client");
  const result = new Set<string>();
  if (!client) return result;
  const routingOf = new Map(graph.nodes.map((n) => [n.id, n.routing] as const));
  const children = new Map<string, { readonly target: string; readonly condition: string }[]>();
  for (const e of graph.edges) {
    if (e.mode !== "sync" && e.mode !== "publish") continue;
    if (e.optional) continue;
    const l = children.get(e.source) ?? [];
    l.push({ target: e.target, condition: e.condition });
    children.set(e.source, l);
  }
  // Evaluated per operation: a read-only and a write-only child are not alternatives to each other.
  const failsFor = (removed: string, op: "read" | "write"): boolean => {
    const memo = new Map<string, boolean>();
    const onStack = new Set<string>();
    let cycleCut = false;
    const visit = (id: string): boolean => {
      if (id === removed) return true;
      const known = memo.get(id);
      if (known !== undefined) return known;
      if (onStack.has(id)) {
        cycleCut = true; // cycle: do not assume failure
        return false;
      }
      onStack.add(id);
      const cutBefore = cycleCut;
      cycleCut = false;
      const kids = (children.get(id) ?? []).filter((k) => k.condition === "always" || k.condition === op).map((k) => k.target);
      let out = false;
      if (kids.length > 0) {
        const policy = routingOf.get(id) ?? "fanout";
        out = policy === "weighted" || policy === "first" ? kids.every(visit) : kids.some(visit);
      }
      onStack.delete(id);
      // Results that depended on a cycle cut are order-dependent: do not cache them.
      if (!cycleCut) memo.set(id, out);
      cycleCut = cutBefore || cycleCut;
      return out;
    };
    return visit(client.id);
  };
  const fails = (removed: string): boolean => failsFor(removed, "read") || failsFor(removed, "write");
  for (const n of graph.nodes) {
    if (n.id === client.id) continue;
    if (fails(n.id)) result.add(n.id);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Main analysis
// ---------------------------------------------------------------------------

export function analyzeArchitecture(graph: ExecutionGraph, run: FlowRunResult): AnalysisReport {
  const findings: Finding[] = [];
  const tradeOffs: TradeOff[] = [];
  const comps = run.total.components;
  const edgeTel = run.total.edges;
  const nodes = graph.nodes.filter((n) => n.behavior !== "client");
  const nodeById = new Map<string, FlowNodeSpec>(graph.nodes.map((n) => [n.id, n]));
  const label = (id: string): string => nodeById.get(id)?.label ?? id;
  const durationSec = run.simulatedMs / 1000;

  const criticalPath = computeCriticalPath(run.traces);

  // ---- Capacity rows --------------------------------------------------------
  const capacity: CapacityRow[] = [];
  for (const n of nodes) {
    const c = comps[n.id];
    if (!c) continue;
    const offeredRps = durationSec > 0 ? c.arrivals / durationSec : 0;
    const cap =
      c.meanServiceMs !== null && c.meanServiceMs > 0 ? (c.capacitySlots * 1000) / c.meanServiceMs : null;
    const headroomPct = cap !== null && cap > 0 ? ((cap - offeredRps) / cap) * 100 : null;
    const satMult = cap !== null && offeredRps > 0 ? cap / offeredRps : null;
    const rejections = c.failuresByReason.queue_full ?? 0;
    const u = c.utilization;
    let risk: CapacityRow["queueGrowthRisk"] = "none";
    if ((u !== null && u >= T.queueRiskSaturated) || rejections > 0) risk = "saturated";
    else if (u !== null && u >= T.queueRiskHigh) risk = "high";
    else if (u !== null && u >= T.queueRiskLow) risk = "low";
    capacity.push({
      componentId: n.id,
      label: n.label,
      offeredRps: r2(offeredRps),
      utilization: u,
      estimatedCapacityRps: cap === null ? null : r2(cap),
      headroomPct: headroomPct === null ? null : r1(headroomPct),
      saturationMultiplier: satMult === null ? null : r2(satMult),
      queueGrowthRisk: risk,
      basis: "projected",
    });
  }

  // ---- 1. Bottlenecks -------------------------------------------------------
  const bottleneckComponents: string[] = [];
  for (const n of nodes) {
    const c = comps[n.id];
    if (!c) continue;
    const u = c.utilization;
    const rejections = c.failuresByReason.queue_full ?? 0;
    const storage = n.behavior === "database" || n.behavior === "replica-set" || n.behavior === "shard-ring";

    if (!storage && u !== null && (u >= T.saturationWarning || rejections > 0)) {
      const critical = u >= T.saturationCritical || rejections > 0;
      const slots = c.capacitySlots;
      const target = Math.max(slots + 1, Math.ceil((slots * Math.max(u, 0.01)) / T.targetUtilization));
      bottleneckComponents.push(n.id);
      findings.push(
        makeFinding({
          rule: "saturation",
          id: n.id,
          category: "bottleneck",
          severity: critical ? "critical" : "warning",
          basis: "measured",
          title: `${n.label} is ${critical ? "saturated" : "near saturation"}`,
          why: `${n.label} spent ${pct(u)} of its capacity busy${rejections > 0 ? ` and rejected ${rejections} requests because its queue was full` : ""}, so queueing delay grows quickly and requests are at risk of failing.`,
          evidence: [
            { label: "Utilization", metric: "component.utilization", value: r2(u), threshold: critical ? T.saturationCritical : T.saturationWarning, source: "telemetry", componentId: n.id },
            { label: "Queue-full rejections", metric: "component.failures.queue_full", value: rejections, threshold: 0, source: "telemetry", componentId: n.id },
            { label: "Service slots", metric: "component.capacitySlots", value: slots, source: "telemetry", componentId: n.id },
          ],
          componentIds: [n.id],
          recommendation: {
            action: `Increase total service slots (concurrency x instances) on ${n.label} from ${slots} to about ${target}, or lower its service time`,
            expectedEffect: "Lower utilization, queue depth and p95 latency; fewer queue-full rejections",
            assumptions: [
              `Load stays at the current ${r1(durationSec > 0 ? c.arrivals / durationSec : 0)} req/s`,
              `Target utilization of about ${pct(T.targetUtilization)}`,
              "Downstream components can absorb the extra concurrency",
            ],
            relativeCost: "medium",
          },
          limitations: ["Utilization is a time average over the whole run; short bursts can be hidden."],
        }),
      );
    }

    if (c.queueCapacity > 0 && c.maxQueueDepth >= T.queueFillRatio * c.queueCapacity) {
      if (!bottleneckComponents.includes(n.id)) bottleneckComponents.push(n.id);
      findings.push(
        makeFinding({
          rule: "queue-overload",
          id: n.id,
          category: "bottleneck",
          severity: "warning",
          basis: "measured",
          title: `${n.label} queue nearly filled`,
          why: `The waiting room of ${n.label} reached ${c.maxQueueDepth} of ${c.queueCapacity} slots, so further bursts will be rejected.`,
          evidence: [
            { label: "Max queue depth", metric: "component.maxQueueDepth", value: c.maxQueueDepth, threshold: T.queueFillRatio * c.queueCapacity, source: "telemetry", componentId: n.id },
            { label: "Queue capacity", metric: "component.queueCapacity", value: c.queueCapacity, source: "configuration", componentId: n.id },
          ],
          componentIds: [n.id],
          recommendation: {
            action: `Add service slots to ${n.label} so the queue drains faster; enlarging queueCapacity from ${c.queueCapacity} only delays rejections and adds latency`,
            expectedEffect: "Lower peak queue depth and fewer rejections under bursts",
            assumptions: ["Arrival pattern resembles this run"],
            relativeCost: "low",
          },
          limitations: [],
        }),
      );
    }
  }

  // Highest-latency component on the critical path.
  const p95 = run.total.architecture.latency.p95Ms;
  if (criticalPath && p95 !== null && p95 > 0) {
    let top: string | null = null;
    for (const id of criticalPath.nodeIds) {
      const v = criticalPath.contributionsMs[id] ?? 0;
      if (top === null || v > (criticalPath.contributionsMs[top] ?? 0)) top = id;
    }
    if (top !== null && nodeById.has(top)) {
      const contrib = criticalPath.contributionsMs[top] ?? 0;
      const share = contrib / p95;
      if (contrib > 0) {
        findings.push(
          makeFinding({
            rule: "critical-path-hotspot",
            id: top,
            category: "latency",
            severity: share >= T.hotspotWarningShare ? "warning" : "info",
            basis: "measured",
            title: `${label(top)} contributes the most latency on the critical path`,
            why: `${label(top)} adds a mean ${r1(contrib)} ms on the slowest request chain, about ${pct(share)} of the end-to-end p95.`,
            evidence: [
              { label: "Mean contribution", metric: "criticalPath.contributionMs", value: r1(contrib), unit: "ms", source: "telemetry", componentId: top },
              { label: "End-to-end p95", metric: "architecture.latency.p95Ms", value: r1(p95), unit: "ms", source: "telemetry" },
              { label: "Share of p95", metric: "criticalPath.shareOfP95", value: r2(share), threshold: T.hotspotWarningShare, source: "telemetry", componentId: top },
            ],
            componentIds: [top],
            edgeIds: criticalPath.edgeIds,
            recommendation: {
              action: `Reduce time spent in ${label(top)} (lower its service time, add service slots, or serve the request from a cache in front of it)`,
              expectedEffect: "Lower end-to-end latency in proportion to its share",
              assumptions: ["Contribution is measured over retained sample traces only", "Mean contribution is compared against the p95 total"],
              relativeCost: "medium",
            },
            limitations: ["Based on a bounded sample of traces; contribution is wait plus service time and excludes network transit."],
          }),
        );
      }
    }
  }

  // Slow downstream branch of fanout parents.
  for (const n of nodes) {
    if (n.routing !== "fanout") continue;
    const outs = graph.edges.filter((e) => e.source === n.id && e.mode === "sync");
    if (outs.length < 2) continue;
    const vals = outs.map((e) => ({ e, p: edgeTel[e.id]?.latency.p95Ms ?? null }));
    for (const { e, p } of vals) {
      if (p === null) continue;
      const sibs = vals.filter((v) => v.e.id !== e.id && v.p !== null).map((v) => v.p as number);
      if (sibs.length === 0) continue;
      const med = median(sibs);
      if (med > 0 && p >= T.slowBranchMultiple * med) {
        const child = label(e.target);
        findings.push(
          makeFinding({
            rule: "slow-branch",
            id: e.id,
            category: "bottleneck",
            severity: "warning",
            basis: "measured",
            title: `${child} is the slow branch of ${n.label}`,
            why: `${n.label} fans out in parallel, so its response waits for the slowest required branch. ${child} has p95 ${r1(p)} ms against a sibling median of ${r1(med)} ms.`,
            evidence: [
              { label: "Branch p95", metric: "edge.latency.p95Ms", value: r1(p), unit: "ms", threshold: T.slowBranchMultiple * med, source: "telemetry", edgeId: e.id },
              { label: "Sibling median p95", metric: "edge.siblingMedianP95Ms", value: r1(med), unit: "ms", source: "telemetry" },
            ],
            componentIds: [n.id, e.target],
            edgeIds: [e.id],
            recommendation: {
              action: `Speed up ${child} (add slots or cache it), or mark the ${n.label} -> ${child} edge optional if the response can degrade without it`,
              expectedEffect: `Lower ${n.label} latency toward the sibling branches`,
              assumptions: ["The branch is required by the join policy"],
              relativeCost: "medium",
            },
            limitations: [],
          }),
        );
      }
    }
  }

  // Constrained connections.
  for (const e of graph.edges) {
    const t: EdgeTelemetry | undefined = edgeTel[e.id];
    if (!t || t.sent <= 0) continue;
    const ratio = t.failed / t.sent;
    if (t.timeouts > 0 || ratio > T.edgeFailureRatio) {
      findings.push(
        makeFinding({
          rule: "constrained-edge",
          id: e.id,
          category: "bottleneck",
          severity: t.timeouts > 0 && ratio > 0.05 ? "critical" : "warning",
          basis: "measured",
          title: `Connection ${label(e.source)} -> ${label(e.target)} is failing or timing out`,
          why: `${t.failed} of ${t.sent} calls failed and ${t.timeouts} timed out on this connection.`,
          evidence: [
            { label: "Failed ratio", metric: "edge.failedRatio", value: r2(ratio), threshold: T.edgeFailureRatio, source: "telemetry", edgeId: e.id },
            { label: "Timeouts", metric: "edge.timeouts", value: t.timeouts, threshold: 0, source: "telemetry", edgeId: e.id },
            { label: "Edge timeout", metric: "edge.timeoutMs", value: e.timeoutMs ?? null, unit: "ms", source: "configuration", edgeId: e.id },
          ],
          componentIds: [e.source, e.target],
          edgeIds: [e.id],
          recommendation: {
            action: `Relieve ${label(e.target)} (the callee) before raising the timeout on ${label(e.source)} -> ${label(e.target)}${e.timeoutMs ? ` from ${e.timeoutMs} ms` : ""}`,
            expectedEffect: "Fewer timeouts and failed calls on this connection",
            assumptions: ["Timeouts are caused by callee queueing rather than the edge itself"],
            relativeCost: "low",
          },
          limitations: ["Edges model latency only, not bandwidth."],
        }),
      );
    }
  }

  // ---- 2. Capacity findings -------------------------------------------------
  for (const row of capacity) {
    if (row.saturationMultiplier !== null && row.saturationMultiplier < T.capacitySaturationMultiple) {
      const n = nodeById.get(row.componentId)!;
      findings.push(
        makeFinding({
          rule: "capacity-headroom",
          id: row.componentId,
          category: "capacity",
          severity: "warning",
          basis: "projected",
          title: `${row.label} would saturate under ${row.saturationMultiplier}x the current load`,
          why: `Estimated capacity is ${row.estimatedCapacityRps} req/s against ${row.offeredRps} req/s offered, leaving little room for growth or spikes.`,
          evidence: [
            { label: "Offered load", metric: "capacity.offeredRps", value: row.offeredRps, unit: "req/s", source: "telemetry", componentId: row.componentId },
            { label: "Estimated capacity", metric: "capacity.estimatedCapacityRps", value: row.estimatedCapacityRps, unit: "req/s", source: "telemetry", componentId: row.componentId },
            { label: "Saturation multiplier", metric: "capacity.saturationMultiplier", value: row.saturationMultiplier, unit: "x", threshold: T.capacitySaturationMultiple, source: "telemetry", componentId: row.componentId },
          ],
          componentIds: [row.componentId],
          recommendation: {
            action: `Add capacity to ${row.label} so it can absorb at least ${T.capacitySaturationMultiple}x the current load (more service slots or instances, or lower service time)`,
            expectedEffect: "Higher saturation multiplier and more headroom for spikes",
            assumptions: ["Capacity = service slots x 1000 / mean service ms", `Service time stays near ${n.serviceMs} ms`],
            relativeCost: "medium",
          },
          limitations: ["Projection assumes service time does not change with load."],
        }),
      );
    }
  }

  // ---- 3. Single points of failure -----------------------------------------
  const dominators = computeDominators(graph);
  for (const n of nodes) {
    if (n.behavior === "database" && n.instances <= 1) {
      const hasReplication = graph.edges.some((e) => e.mode === "replication" && (e.source === n.id || e.target === n.id));
      if (!hasReplication) {
        findings.push(
          makeFinding({
            rule: "spof-database",
            id: n.id,
            category: "single-point-of-failure",
            severity: "warning",
            basis: "inferred",
            title: `${n.label} is a single stateful instance without replicas`,
            why: `Losing ${n.label} loses data access, and nothing replicates its writes.`,
            evidence: [
              { label: "Instances", metric: "node.instances", value: n.instances, threshold: 2, source: "configuration", componentId: n.id },
              { label: "Replication edges", metric: "topology.replicationEdges", value: 0, source: "topology", componentId: n.id },
            ],
            componentIds: [n.id],
            recommendation: {
              action: `Add a read replica for ${n.label} (a replication edge to a second database or a replica-set)`,
              expectedEffect: "Survive loss of the primary and offload reads, at the price of replication lag",
              assumptions: ["Reads tolerate bounded staleness"],
              relativeCost: "high",
            },
            limitations: ["Failover and promotion are not modeled."],
          }),
        );
      }
    } else if (n.instances <= 1 && dominators.has(n.id)) {
      findings.push(
        makeFinding({
          rule: "spof-path",
          id: n.id,
          category: "single-point-of-failure",
          severity: "warning",
          basis: "inferred",
          title: `${n.label} is a single point of failure`,
          why: `Given the routing policies, no alternative route avoids ${n.label}, and it runs as a single instance.`,
          evidence: [
            { label: "Instances", metric: "node.instances", value: n.instances, threshold: 2, source: "configuration", componentId: n.id },
            { label: "No alternative route", metric: "topology.dominator", value: "yes", source: "topology", componentId: n.id },
          ],
          componentIds: [n.id],
          recommendation: {
            action: `Run ${n.label} with at least 2 instances (set instances from ${n.instances} to 2)`,
            expectedEffect: "Requests survive the loss of one instance of this component",
            assumptions: ["Instances are independent and share load"],
            relativeCost: "medium",
          },
          limitations: ["Derived from topology and configuration, not from a failure run."],
        }),
      );
    }
    if (n.behavior === "broker" && (n.messaging?.partitions ?? 0) === 1) {
      const consumers = n.messaging?.consumersPerGroup ?? 1;
      findings.push(
        makeFinding({
          rule: "single-partition",
          id: n.id,
          category: "single-point-of-failure",
          severity: consumers > 1 ? "warning" : "info",
          basis: "inferred",
          title: `${n.label} has a single partition`,
          why: `With one partition only one consumer per group can make progress, so consumer parallelism and ordering scale are capped.`,
          evidence: [
            { label: "Partitions", metric: "node.messaging.partitions", value: 1, threshold: 2, source: "configuration", componentId: n.id },
            { label: "Consumers per group", metric: "node.messaging.consumersPerGroup", value: consumers, source: "configuration", componentId: n.id },
          ],
          componentIds: [n.id],
          recommendation: {
            action: `Increase partitions on ${n.label} from 1 to ${Math.max(2, consumers)}`,
            expectedEffect: "Allows parallel consumption and spreads load across partitions",
            assumptions: ["Messages do not require strict global ordering"],
            relativeCost: "low",
          },
          limitations: [],
        }),
      );
    }
  }

  // Observed fault impact (kill-node).
  for (const f of run.faults) {
    if (f.kind !== "kill-node" || !nodeById.has(f.targetId)) continue;
    const bm = run.series.bucketMs;
    if (bm <= 0) continue;
    const from = Math.floor(f.startMs / bm);
    const to = Math.ceil((f.startMs + f.durationMs) / bm);
    const window = run.series.errorPct.slice(from, to).filter((v): v is number => v !== null);
    if (window.length === 0) continue;
    const maxErr = Math.max(...window);
    const meanErr = window.reduce((a, b) => a + b, 0) / window.length;
    findings.push(
      makeFinding({
        rule: "fault-impact",
        id: f.id,
        category: "reliability",
        severity: maxErr >= T.errorPctCritical ? "critical" : maxErr > 0 ? "warning" : "info",
        basis: "measured",
        title: maxErr > 0 ? `Killing ${label(f.targetId)} caused user-visible errors` : `Killing ${label(f.targetId)} caused no observed errors`,
        why:
          maxErr > 0
            ? `During the ${f.durationMs} ms outage of ${label(f.targetId)}, error rate peaked at ${r1(maxErr)}%.`
            : `Requests kept succeeding while ${label(f.targetId)} was down, which suggests redundancy or optional dependencies absorbed the failure.`,
        evidence: [
          { label: "Peak error rate during fault", metric: "series.errorPct.max", value: r1(maxErr), unit: "%", source: "telemetry", componentId: f.targetId },
          { label: "Mean error rate during fault", metric: "series.errorPct.mean", value: r1(meanErr), unit: "%", source: "telemetry", componentId: f.targetId },
          { label: "Fault duration", metric: "fault.durationMs", value: f.durationMs, unit: "ms", source: "configuration", componentId: f.targetId },
        ],
        componentIds: [f.targetId],
        recommendation:
          maxErr > 0
            ? {
                action: `Add redundancy for ${label(f.targetId)} (a second instance) or make its calls optional with a fallback`,
                expectedEffect: "Lower error rate during an outage of this component",
                assumptions: ["The same fault is injected again"],
                relativeCost: "medium",
              }
            : undefined,
        limitations: ["Measured for this fault schedule and seed only."],
      }),
    );
  }

  // ---- 4. Cache / database / messaging -------------------------------------
  for (const n of nodes) {
    const c: ComponentTelemetry | undefined = comps[n.id];
    if (!c) continue;

    const ca = c.cache;
    const cacheHasBackend = graph.edges.some((e) => e.source === n.id && e.mode !== "replication");
    if (ca && !cacheHasBackend && ca.lookups > 0) {
      findings.push(
        makeFinding({
          rule: "cache-no-backend",
          id: n.id,
          category: "cache",
          severity: "warning",
          basis: "inferred",
          title: `${n.label} has no backend to fill from`,
          why: `${n.label} has no outgoing connection, so misses are never fetched and stored; it cannot warm up.`,
          evidence: [
            { label: "Outgoing connections", metric: "topology.outgoingEdges", value: 0, source: "topology", componentId: n.id },
            { label: "Lookups", metric: "cache.lookups", value: ca.lookups, source: "telemetry", componentId: n.id },
            { label: "Hit rate", metric: "cache.hitRatePct", value: ca.hitRatePct === null ? null : r1(ca.hitRatePct), unit: "%", source: "telemetry", componentId: n.id },
          ],
          componentIds: [n.id],
          recommendation: {
            action: `Connect ${n.label} to the service or database it caches (an on-miss connection)`,
            expectedEffect: "Misses are filled from the backend and later lookups hit",
            assumptions: ["The cache is meant to front a backend (cache-aside)"],
            relativeCost: "low",
          },
          limitations: [],
        }),
      );
    }
    if (ca && cacheHasBackend) {
      if (ca.lookups >= T.cacheMinLookups && ca.hitRatePct !== null && ca.hitRatePct < T.cacheLowHitRatePct) {
        findings.push(
          makeFinding({
            rule: "cache-low-hit-rate",
            id: n.id,
            category: "cache",
            severity: "warning",
            basis: "measured",
            title: `${n.label} hit rate is low`,
            why: `Only ${r1(ca.hitRatePct)}% of ${ca.lookups} lookups were served from ${n.label}, so most traffic still reaches the backend.`,
            evidence: [
              { label: "Hit rate", metric: "cache.hitRatePct", value: r1(ca.hitRatePct), unit: "%", threshold: T.cacheLowHitRatePct, source: "telemetry", componentId: n.id },
              { label: "Lookups", metric: "cache.lookups", value: ca.lookups, threshold: T.cacheMinLookups, source: "telemetry", componentId: n.id },
              { label: "Fill", metric: "cache.fillPct", value: ca.fillPct === null ? null : r1(ca.fillPct), unit: "%", source: "telemetry", componentId: n.id },
              { label: "Evictions", metric: "cache.evictions", value: ca.evictions, source: "telemetry", componentId: n.id },
              { label: "Expirations", metric: "cache.expirations", value: ca.expirations, source: "telemetry", componentId: n.id },
            ],
            componentIds: [n.id],
            recommendation: {
              action: `Increase cache capacity on ${n.label} from ${n.cache?.capacity ?? ca.capacity} entries${ca.evictions > 0 ? " (evictions are occurring)" : ""} or lengthen its TTL${n.cache && n.cache.ttlMs > 0 ? ` from ${n.cache.ttlMs} ms` : ""}`,
              expectedEffect: "Higher hit rate and fewer calls to the backend; lower p95 latency",
              assumptions: ["Working set is larger than the cache or expires too quickly", "A longer TTL accepts staler data"],
              relativeCost: "low",
            },
            limitations: ["Hit rate depends on the key distribution (zipf skew, key space) of this workload."],
          }),
        );
      }
      if (ca.lookups > 0 && ca.evictions > T.cacheEvictionRatio * ca.lookups) {
        findings.push(
          makeFinding({
            rule: "cache-eviction-pressure",
            id: n.id,
            category: "cache",
            severity: "warning",
            basis: "measured",
            title: `${n.label} is under capacity pressure`,
            why: `${ca.evictions} evictions against ${ca.lookups} lookups means entries are pushed out before they are reused.`,
            evidence: [
              { label: "Evictions", metric: "cache.evictions", value: ca.evictions, threshold: r2(T.cacheEvictionRatio * ca.lookups), source: "telemetry", componentId: n.id },
              { label: "Lookups", metric: "cache.lookups", value: ca.lookups, source: "telemetry", componentId: n.id },
              { label: "Capacity", metric: "cache.capacity", value: ca.capacity, unit: "entries", source: "configuration", componentId: n.id },
            ],
            componentIds: [n.id],
            recommendation: {
              action: `Raise cache capacity on ${n.label} from ${ca.capacity} to about ${Math.max(ca.capacity + 1, Math.ceil(ca.capacity * 1.5))} entries`,
              expectedEffect: "Fewer evictions and a higher hit rate",
              assumptions: ["Memory for a larger cache is available"],
              relativeCost: "low",
            },
            limitations: [],
          }),
        );
      }
    }

    const db = c.database;
    if (db) {
      const critical = db.poolRejections > 0 || db.poolUtilization >= T.dbPoolCritical;
      if (critical || db.poolUtilization >= T.dbPoolWarning) {
        findings.push(
          makeFinding({
            rule: "db-pool",
            id: n.id,
            category: "database",
            severity: critical ? "critical" : "warning",
            basis: "measured",
            title: `${n.label} connection pool is ${critical ? "exhausted" : "nearly exhausted"}`,
            why: `Pool utilization is ${pct(db.poolUtilization)}${db.poolRejections > 0 ? ` and ${db.poolRejections} requests were rejected because the pool and its queue were full` : ""}.`,
            evidence: [
              { label: "Pool utilization", metric: "database.poolUtilization", value: r2(db.poolUtilization), threshold: critical ? T.dbPoolCritical : T.dbPoolWarning, source: "telemetry", componentId: n.id },
              { label: "Pool rejections", metric: "database.poolRejections", value: db.poolRejections, threshold: 0, source: "telemetry", componentId: n.id },
            ],
            componentIds: [n.id],
            recommendation: {
              action: `Add connection slots or a read replica to ${n.label}, or put a cache in front of it to cut read load`,
              expectedEffect: "Lower pool utilization and no rejected requests",
              assumptions: ["Most load is reads that can be cached or served by replicas"],
              relativeCost: "high",
            },
            limitations: [],
          }),
        );
      }
      const rep = db.replication;
      if (rep) {
        if (rep.staleReadPct !== null && rep.staleReadPct > T.staleReadPct) {
          findings.push(
            makeFinding({
              rule: "stale-reads",
              id: n.id,
              category: "database",
              severity: "warning",
              basis: "measured",
              title: `${n.label} replicas serve stale reads`,
              why: `${r1(rep.staleReadPct)}% of ${rep.replicaReads} replica reads returned data older than the primary.`,
              evidence: [
                { label: "Stale read rate", metric: "database.replication.staleReadPct", value: r1(rep.staleReadPct), unit: "%", threshold: T.staleReadPct, source: "telemetry", componentId: n.id },
                { label: "Configured replication lag", metric: "database.replication.configuredLagMs", value: rep.configuredLagMs, unit: "ms", source: "configuration", componentId: n.id },
              ],
              componentIds: [n.id],
              recommendation: {
                action: `Read recently written keys from the primary of ${n.label}, or lower its replication lag from ${rep.configuredLagMs} ms`,
                expectedEffect: "Fewer stale reads; reading from the primary reduces replica offload (trade-off)",
                assumptions: ["Read-your-writes consistency matters for these requests"],
                relativeCost: "low",
              },
              limitations: ["Staleness is derived from the configured lag, not from per-key versions."],
            }),
          );
        }
        const lagP95 = rep.observedLag.p95Ms;
        if (rep.backlog > 0 && lagP95 !== null && rep.configuredLagMs > 0 && lagP95 > T.replicationLagMultiple * rep.configuredLagMs) {
          findings.push(
            makeFinding({
              rule: "replication-lag",
              id: n.id,
              category: "database",
              severity: "warning",
              basis: "measured",
              title: `${n.label} replication is falling behind`,
              why: `${rep.backlog} writes are not yet applied everywhere and the observed lag p95 is ${r1(lagP95)} ms against ${rep.configuredLagMs} ms configured.`,
              evidence: [
                { label: "Replication backlog", metric: "database.replication.backlog", value: rep.backlog, threshold: 0, source: "telemetry", componentId: n.id },
                { label: "Observed lag p95", metric: "database.replication.observedLag.p95Ms", value: r1(lagP95), unit: "ms", threshold: T.replicationLagMultiple * rep.configuredLagMs, source: "telemetry", componentId: n.id },
              ],
              componentIds: [n.id],
              recommendation: {
                action: `Reduce write load on ${n.label} or add replication capacity; more replicas increase replication work`,
                expectedEffect: "Smaller replication backlog and lag",
                assumptions: ["Write volume is the driver of lag"],
                relativeCost: "medium",
              },
              limitations: [],
            }),
          );
        }
      }
    }

    const ms = c.messaging;
    if (ms) {
      if (ms.rejected > 0) {
        findings.push(
          makeFinding({
            rule: "backpressure",
            id: n.id,
            category: "messaging",
            severity: "critical",
            basis: "measured",
            title: `${n.label} rejected publishes (backpressure)`,
            why: `${ms.rejected} publishes were rejected, so producers are losing or failing messages.`,
            evidence: [
              { label: "Rejected publishes", metric: "messaging.rejected", value: ms.rejected, threshold: 0, source: "telemetry", componentId: n.id },
              { label: "Backlog", metric: "messaging.backlog", value: ms.backlog, source: "telemetry", componentId: n.id },
              { label: "Backlog capacity", metric: "messaging.backlogCapacity", value: ms.backlogCapacity, source: "configuration", componentId: n.id },
            ],
            componentIds: [n.id],
            recommendation: {
              action: `Scale consumers or partitions on ${n.label} so the backlog drains; raising backlogCapacity from ${ms.backlogCapacity} alone only delays rejections`,
              expectedEffect: "No rejected publishes and a smaller backlog",
              assumptions: ["Consumers, not producers, are the bottleneck"],
              relativeCost: "medium",
            },
            limitations: [],
          }),
        );
      }
      for (const g of ms.groups) {
        const lagSeries = run.series.consumerLag[g.edgeId];
        if (lagSeries && lagSeries.length >= 2) {
          const end = lagSeries[lagSeries.length - 1] ?? 0;
          const mid = lagSeries[Math.floor(lagSeries.length / 2)] ?? 0;
          if (end > mid && end > T.consumerLagMin) {
            findings.push(
              makeFinding({
                rule: "consumer-lag",
                id: g.edgeId,
                category: "messaging",
                severity: "warning",
                basis: "measured",
                title: `Consumer lag is growing on ${label(g.consumerNodeId)}`,
                why: `Lag grew from ${mid} to ${end} messages over the second half of the run, so consumers are not keeping up with ${n.label}.`,
                evidence: [
                  { label: "Lag at end", metric: "messaging.group.lag", value: end, threshold: T.consumerLagMin, source: "telemetry", componentId: n.id, edgeId: g.edgeId },
                  { label: "Lag at midpoint", metric: "messaging.group.lagMid", value: mid, source: "telemetry", componentId: n.id, edgeId: g.edgeId },
                  { label: "Consumers", metric: "messaging.group.consumers", value: g.consumers, source: "telemetry", edgeId: g.edgeId },
                  { label: "Partitions", metric: "messaging.partitions", value: ms.partitions.length, source: "configuration", componentId: n.id },
                ],
                componentIds: [n.id, g.consumerNodeId],
                edgeIds: [g.edgeId],
                recommendation: {
                  action:
                    n.behavior === "queue"
                      ? `Increase consumersPerGroup on ${n.label} from ${g.consumers} to ${g.consumers * 2} (work queues have no partition ceiling), or speed up ${label(g.consumerNodeId)}`
                      : g.consumers < ms.partitions.length
                      ? `Increase consumersPerGroup on ${n.label} from ${g.consumers} to ${Math.min(ms.partitions.length, g.consumers * 2)}`
                      : `Increase partitions on ${n.label} from ${ms.partitions.length} to ${ms.partitions.length * 2} and consumers to match, or speed up ${label(g.consumerNodeId)}`,
                  expectedEffect: "Lag stops growing and end-to-end delivery latency falls",
                  assumptions: ["Consumers are the limiting stage", "Message ordering across partitions is not required"],
                  relativeCost: "medium",
                },
                limitations: [],
              }),
            );
          }
        }
        // Work queues use competing consumers with no partition ceiling.
        if (n.behavior !== "queue" && g.consumers > ms.partitions.length) {
          findings.push(
            makeFinding({
              rule: "idle-consumers",
              id: g.edgeId,
              category: "messaging",
              severity: "info",
              basis: "inferred",
              title: `${g.consumers - ms.partitions.length} consumers on ${label(g.consumerNodeId)} are idle`,
              why: `A partition is read by only one consumer in a group, so consumers beyond the partition count do no work.`,
              evidence: [
                { label: "Consumers", metric: "messaging.group.consumers", value: g.consumers, source: "configuration", edgeId: g.edgeId },
                { label: "Partitions", metric: "messaging.partitions", value: ms.partitions.length, threshold: g.consumers, source: "configuration", componentId: n.id },
                { label: "Active consumers", metric: "messaging.group.activeConsumers", value: g.activeConsumers, source: "telemetry", edgeId: g.edgeId },
              ],
              componentIds: [n.id, g.consumerNodeId],
              edgeIds: [g.edgeId],
              recommendation: {
                action: `Increase partitions on ${n.label} from ${ms.partitions.length} to ${g.consumers} (adding more consumers will not help)`,
                expectedEffect: "All consumers become active and consumption parallelism rises",
                assumptions: ["Per-key ordering is preserved within a partition only"],
                relativeCost: "low",
              },
              limitations: [],
            }),
          );
        }
        if (g.deadLettered > 0) {
          findings.push(
            makeFinding({
              rule: "dead-letter",
              id: g.edgeId,
              category: "messaging",
              severity: "warning",
              basis: "measured",
              title: `${label(g.consumerNodeId)} dead-lettered ${g.deadLettered} messages`,
              why: `Messages exhausted their retries and were moved to the dead-letter queue, so work was not completed.`,
              evidence: [
                { label: "Dead-lettered", metric: "messaging.group.deadLettered", value: g.deadLettered, threshold: 0, source: "telemetry", componentId: n.id, edgeId: g.edgeId },
                { label: "Retries", metric: "messaging.group.retries", value: g.retries, source: "telemetry", edgeId: g.edgeId },
                { label: "Max retries", metric: "node.messaging.maxRetries", value: n.messaging?.maxRetries ?? null, source: "configuration", componentId: n.id },
              ],
              componentIds: [n.id, g.consumerNodeId],
              edgeIds: [g.edgeId],
              recommendation: {
                action: `Fix the failures in ${label(g.consumerNodeId)} (check its error rate and capacity) before raising maxRetries on ${n.label}`,
                expectedEffect: "Fewer dead-lettered messages",
                assumptions: ["Failures are transient or caused by overload"],
                relativeCost: "low",
              },
              limitations: [],
            }),
          );
        }
        if (g.delivered > 0 && g.retries > T.retryRatio * g.delivered) {
          findings.push(
            makeFinding({
              rule: "retry-rate",
              id: g.edgeId,
              category: "messaging",
              severity: "warning",
              basis: "measured",
              title: `High retry rate delivering to ${label(g.consumerNodeId)}`,
              why: `${g.retries} retries over ${g.delivered} deliveries add load and delay processing.`,
              evidence: [
                { label: "Retries", metric: "messaging.group.retries", value: g.retries, threshold: r2(T.retryRatio * g.delivered), source: "telemetry", edgeId: g.edgeId },
                { label: "Delivered", metric: "messaging.group.delivered", value: g.delivered, source: "telemetry", edgeId: g.edgeId },
              ],
              componentIds: [n.id, g.consumerNodeId],
              edgeIds: [g.edgeId],
              recommendation: {
                action: `Reduce failures in ${label(g.consumerNodeId)} or increase retryBackoffMs on ${n.label} to avoid retry storms`,
                expectedEffect: "Fewer redundant deliveries",
                assumptions: ["Failures are caused by consumer overload or errors"],
                relativeCost: "low",
              },
              limitations: [],
            }),
          );
        }
      }
    }
  }

  // Cache flush impact (measured from the hit-rate series).
  for (const f of run.faults) {
    if (f.kind !== "cache-flush" || !nodeById.has(f.targetId)) continue;
    const series = run.series.cacheHitPct[f.targetId];
    const bm = run.series.bucketMs;
    if (!series || bm <= 0) continue;
    const at = Math.floor(f.startMs / bm);
    let before: number | null = null;
    for (let i = at - 1; i >= 0; i--) {
      if (series[i] !== null && series[i] !== undefined) {
        before = series[i] ?? null;
        break;
      }
    }
    const after = series.slice(at, at + 6).filter((v): v is number => v !== null && v !== undefined);
    if (before === null || after.length === 0) continue;
    const low = Math.min(...after);
    const drop = before - low;
    findings.push(
      makeFinding({
        rule: "cache-flush-impact",
        id: f.id,
        category: "cache",
        severity: drop >= T.cacheFlushDropWarningPts ? "warning" : "info",
        basis: "measured",
        title: `Flushing ${label(f.targetId)} dropped its hit rate by ${r1(Math.max(0, drop))} points`,
        why: `Hit rate fell from ${r1(before)}% before the flush to ${r1(low)}% within the next ${Math.min(6, series.length - at)} buckets, sending the difference to the backend.`,
        evidence: [
          { label: "Hit rate before flush", metric: "series.cacheHitPct.before", value: r1(before), unit: "%", source: "telemetry", componentId: f.targetId },
          { label: "Lowest hit rate after flush", metric: "series.cacheHitPct.min", value: r1(low), unit: "%", threshold: T.cacheFlushDropWarningPts, source: "telemetry", componentId: f.targetId },
        ],
        componentIds: [f.targetId],
        recommendation:
          drop >= T.cacheFlushDropWarningPts
            ? {
                action: `Protect the backend behind ${label(f.targetId)} against a cold cache (more backend slots or a warm-up strategy)`,
                expectedEffect: "Smaller latency and load spike after a flush",
                assumptions: ["Flushes of this kind can recur"],
                relativeCost: "medium",
              }
            : undefined,
        limitations: ["Measured for this fault schedule and seed only."],
      }),
    );
  }

  // ---- 5. Reliability -------------------------------------------------------
  const arch = run.total.architecture;
  if (arch.errorPct !== null && arch.errorPct >= T.errorPctWarning) {
    const critical = arch.errorPct >= T.errorPctCritical;
    const reasons = (Object.entries(arch.failuresByReason) as [FlowFailureReason, number][])
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const failing = Object.values(comps)
      .filter((c) => c.failed > 0 && c.behavior !== "client")
      .sort((a, b) => b.failed - a.failed || (a.nodeId < b.nodeId ? -1 : 1))
      .slice(0, 3)
      .map((c) => c.nodeId);
    findings.push(
      makeFinding({
        rule: "error-rate",
        id: "architecture",
        category: "reliability",
        severity: critical ? "critical" : "warning",
        basis: "measured",
        title: `Request error rate is ${r1(arch.errorPct)}%`,
        why: `${arch.failedRequests} of ${arch.completedRequests + arch.failedRequests} settled requests failed${reasons.length ? `, mostly ${reasons[0]?.[0]}` : ""}.`,
        evidence: [
          { label: "Error rate", metric: "architecture.errorPct", value: r2(arch.errorPct), unit: "%", threshold: critical ? T.errorPctCritical : T.errorPctWarning, source: "telemetry" },
          ...reasons.map(
            ([reason, count]): Evidence => ({ label: `Failures: ${reason}`, metric: `architecture.failuresByReason.${reason}`, value: count, source: "telemetry" }),
          ),
        ],
        componentIds: failing,
        recommendation: {
          action: failing.length
            ? `Address the failure reasons above, starting with ${label(failing[0] ?? "")}`
            : "Address the failure reasons above",
          expectedEffect: "Lower error rate",
          assumptions: ["Failure reasons are listed by count; the largest is the first target"],
          relativeCost: "medium",
        },
        limitations: [],
      }),
    );
  }

  // ---- 6. Trade-offs --------------------------------------------------------
  for (const n of nodes) {
    const c = comps[n.id];
    if (!c) continue;
    const saturatedServer =
      n.behavior === "server" &&
      c.utilization !== null &&
      (c.utilization >= T.saturationWarning || (c.failuresByReason.queue_full ?? 0) > 0);
    if (saturatedServer) {
      tradeOffs.push({
        id: `workers-vs-queue:${n.id}`,
        title: `More workers vs a larger queue on ${n.label}`,
        options: [
          { label: "Add workers (service slots)", effect: "Lowers utilization, queueing delay and rejections; consumes more resources", relativeCost: "medium" },
          { label: "Enlarge the queue", effect: "Absorbs bursts and avoids rejections but raises waiting time and p95 latency", relativeCost: "low" },
        ],
        basis: "inferred",
        componentIds: [n.id],
      });
    }
    if (n.behavior === "broker" && n.messaging) {
      tradeOffs.push({
        id: `consumers-vs-partitions:${n.id}`,
        title: `More consumers vs more partitions on ${n.label}`,
        options: [
          { label: "Add consumers", effect: `Helps only up to the partition count (${n.messaging.partitions}); extra consumers stay idle`, relativeCost: "medium" },
          { label: "Add partitions", effect: "Raises the parallelism ceiling but weakens ordering across partitions", relativeCost: "low" },
        ],
        basis: "inferred",
        componentIds: [n.id],
      });
    }
    if (n.behavior === "cache" && c.cache) {
      tradeOffs.push({
        id: `cache-capacity:${n.id}`,
        title: `Cache capacity vs hit rate on ${n.label}`,
        options: [
          { label: "Increase capacity", effect: "Higher hit rate and less backend load; more memory", relativeCost: "low" },
          { label: "Increase TTL", effect: "Higher hit rate; data may be staler", relativeCost: "none" },
        ],
        basis: "projected",
        componentIds: [n.id],
      });
    }
    if (n.behavior === "replica-set") {
      tradeOffs.push({
        id: `replicas-vs-replication:${n.id}`,
        title: `More replicas vs write and replication load on ${n.label}`,
        options: [
          { label: "Add replicas", effect: "More read capacity and availability; every write is replicated more times and lag may grow", relativeCost: "high" },
          { label: "Keep replica count", effect: "Lower replication work; reads stay limited by existing replicas", relativeCost: "none" },
        ],
        basis: "inferred",
        componentIds: [n.id],
      });
    }
  }
  const topBottleneck = [...findings]
    .filter((f) => f.category === "bottleneck")
    .sort(compareFindings)[0];
  if (topBottleneck && topBottleneck.componentIds.length > 0) {
    const id = topBottleneck.componentIds[0] as string;
    tradeOffs.push({
      id: `latency-vs-resources:${id}`,
      title: `Latency vs resources for ${label(id)}`,
      options: [
        { label: "Spend more resources", effect: "Lower latency at the bottleneck through more slots or instances", relativeCost: "medium" },
        { label: "Accept current latency", effect: "No added resources; latency stays near the measured value", relativeCost: "none" },
      ],
      basis: "inferred",
      componentIds: [id],
    });
  }
  tradeOffs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // ---- 7. Unsupported -------------------------------------------------------
  const unsupported = [...UNSUPPORTED];
  if (run.status === "truncated") {
    unsupported.push({
      analysis: "Complete-run results",
      reason: `Truncated run: the simulation stopped at ${run.truncation?.atMs ?? run.simulatedMs} ms${run.truncation ? ` (${run.truncation.limit})` : ""}, so totals cover only the simulated prefix.`,
    });
  }

  findings.sort(compareFindings);
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity] += 1;

  return {
    version: INTELLIGENCE_VERSION,
    findings,
    capacity,
    criticalPath,
    tradeOffs,
    unsupported,
    counts,
  };
}
