/**
 * Phase 13 — deterministic baseline-vs-variant comparison. Pure TypeScript.
 * Never claims an improvement the numbers do not show: changes within the noise
 * tolerance are "unchanged", and missing data is "not-comparable".
 */

import type { ComponentTelemetry, ExecutionGraph, FlowRunResult } from "../../simulation/flow/flowTypes";
import type {
  AnalysisReport,
  ComparisonFairness,
  ComparisonResult,
  ComparisonVerdict,
  Finding,
  MetricComparison,
} from "./intelligenceTypes";
import { COMPARE_TOLERANCE as C } from "./thresholds";

export interface ComparisonSide {
  readonly graph: ExecutionGraph;
  readonly run: FlowRunResult;
  readonly report: AnalysisReport;
}

export interface CompareRunsInput {
  readonly baseline: ComparisonSide;
  readonly variant: ComparisonSide;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(",")}}`;
}

function metric(
  key: string,
  label: string,
  unit: string,
  baseline: number | null,
  variant: number | null,
  betterIsLower: boolean,
  floor: number,
  componentId?: string,
): MetricComparison {
  const delta = baseline === null || variant === null ? null : variant - baseline;
  const deltaPct = delta === null || baseline === null || baseline === 0 ? null : (delta / Math.abs(baseline)) * 100;
  let verdict: ComparisonVerdict = "not-comparable";
  if (delta !== null && baseline !== null) {
    const tol = Math.max(C.relative * Math.abs(baseline), floor);
    if (Math.abs(delta) <= tol + 1e-9) verdict = "unchanged";
    else verdict = delta < 0 === betterIsLower ? "improved" : "regressed";
  }
  return { key, label, unit, baseline, variant, delta, deltaPct, betterIsLower, verdict, ...(componentId ? { componentId } : {}) };
}

function comps(side: ComparisonSide): ComponentTelemetry[] {
  return Object.keys(side.run.total.components)
    .sort()
    .map((k) => side.run.total.components[k])
    .filter((c): c is ComponentTelemetry => c !== undefined);
}

interface Aggregates {
  readonly cacheHit: number | null;
  readonly hasCache: boolean;
  readonly lagSum: number | null;
  readonly staleReadPct: number | null;
  readonly hasReplication: boolean;
  readonly dbPool: number | null;
}

function aggregates(side: ComparisonSide): Aggregates {
  const cs = comps(side);
  const caches = cs.filter((c) => c.cache);
  const lookups = caches.reduce((a, c) => a + (c.cache?.lookups ?? 0), 0);
  const hits = caches.reduce((a, c) => a + (c.cache?.hits ?? 0), 0);
  const msg = cs.filter((c) => c.messaging);
  const lag = msg.reduce((a, c) => a + (c.messaging?.groups.reduce((x, g) => x + g.lag, 0) ?? 0), 0);
  const dbs = cs.filter((c) => c.database);
  const reps = dbs.map((c) => c.database?.replication).filter((r): r is NonNullable<typeof r> => !!r);
  const replicaReads = reps.reduce((a, r) => a + r.replicaReads, 0);
  const stale = reps.reduce((a, r) => a + r.staleReads, 0);
  return {
    hasCache: caches.length > 0,
    cacheHit: lookups > 0 ? (hits / lookups) * 100 : null,
    lagSum: msg.length > 0 ? lag : null,
    hasReplication: reps.length > 0,
    staleReadPct: replicaReads > 0 ? (stale / replicaReads) * 100 : null,
    dbPool: dbs.length > 0 ? Math.max(...dbs.map((c) => c.database!.poolUtilization)) : null,
  };
}

function fmt(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

function describe(m: MetricComparison, name: string, unit: string): string {
  if (m.verdict === "not-comparable") return `${name} not comparable`;
  if (m.verdict === "unchanged") return `${name} unchanged`;
  const pct = m.deltaPct === null ? "" : ` (${m.deltaPct < 0 ? "−" : "+"}${fmt(Math.abs(m.deltaPct))}%)`;
  return `${name} ${fmt(m.baseline!)} → ${fmt(m.variant!)}${unit ? ` ${unit}` : ""}${pct}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function compareRuns(input: CompareRunsInput): ComparisonResult {
  const { baseline: b, variant: v } = input;

  // ---- Fairness -------------------------------------------------------------
  const sameSeed = b.run.workload.seed === v.run.workload.seed;
  const sameWorkload = canonical(b.run.workload) === canonical(v.run.workload);
  const sameFaults = canonical(b.run.faults) === canonical(v.run.faults);
  const sameEngineVersion = b.run.engineVersion === v.run.engineVersion;
  const notes: string[] = [];
  if (!sameSeed) notes.push("different seeds");
  if (!sameWorkload) {
    const { seed: _s1, ...wb } = b.run.workload;
    const { seed: _s2, ...wv } = v.run.workload;
    if (canonical(wb) !== canonical(wv)) notes.push("different workloads");
  }
  if (!sameFaults) notes.push("different fault schedules");
  if (!sameEngineVersion) notes.push("different engine versions");
  const bothComplete = b.run.status === "complete" && v.run.status === "complete";
  const sameCoverage = bothComplete && b.run.simulatedMs === v.run.simulatedMs;
  if (!bothComplete) notes.push("a run was truncated by a safety limit");
  else if (!sameCoverage) notes.push("different simulated durations");
  const fairness: ComparisonFairness = {
    sameSeed,
    sameWorkload,
    sameFaults,
    sameEngineVersion,
    sameCoverage,
    fair: sameSeed && sameWorkload && sameFaults && sameEngineVersion && sameCoverage,
    notes,
  };

  // ---- Architecture metrics -------------------------------------------------
  const ba = b.run.total.architecture;
  const va = v.run.total.architecture;
  const architecture: MetricComparison[] = [
    metric("throughputRps", "Throughput", "req/s", ba.throughputRps, va.throughputRps, false, C.rpsFloor),
    metric("p50Ms", "p50 latency", "ms", ba.latency.p50Ms, va.latency.p50Ms, true, C.msFloor),
    metric("p95Ms", "p95 latency", "ms", ba.latency.p95Ms, va.latency.p95Ms, true, C.msFloor),
    metric("p99Ms", "p99 latency", "ms", ba.latency.p99Ms, va.latency.p99Ms, true, C.msFloor),
    metric("errorPct", "Error rate", "%", ba.errorPct, va.errorPct, true, C.pctPointsFloor),
    metric("peakUtilization", "Peak utilization", "", ba.peakUtilization?.value ?? null, va.peakUtilization?.value ?? null, true, C.utilizationFloor),
  ];
  const ag = aggregates(b);
  const av = aggregates(v);
  if (ag.hasCache || av.hasCache) {
    architecture.push(metric("cacheHitPct", "Cache hit rate", "%", ag.cacheHit, av.cacheHit, false, C.pctPointsFloor));
  }
  if (ag.lagSum !== null || av.lagSum !== null) {
    architecture.push(metric("consumerLagSum", "Consumer lag (sum)", "messages", ag.lagSum, av.lagSum, true, C.lagFloor));
  }
  if (ag.hasReplication || av.hasReplication) {
    architecture.push(metric("staleReadPct", "Stale reads", "%", ag.staleReadPct, av.staleReadPct, true, C.pctPointsFloor));
  }
  if (ag.dbPool !== null || av.dbPool !== null) {
    architecture.push(metric("dbPoolUtilization", "DB pool utilization", "", ag.dbPool, av.dbPool, true, C.utilizationFloor));
  }

  // ---- Components -----------------------------------------------------------
  const bIds = new Set(b.graph.nodes.map((n) => n.id));
  const vIds = new Set(v.graph.nodes.map((n) => n.id));
  const addedComponentIds = [...vIds].filter((id) => !bIds.has(id)).sort();
  const removedComponentIds = [...bIds].filter((id) => !vIds.has(id)).sort();
  const shared = [...bIds].filter((id) => vIds.has(id)).sort();
  const components: MetricComparison[] = [];
  for (const id of shared) {
    const bc = b.run.total.components[id];
    const vc = v.run.total.components[id];
    if (!bc || !vc) continue;
    const name = b.graph.nodes.find((n) => n.id === id)?.label ?? id;
    if (bc.utilization !== null || vc.utilization !== null) {
      components.push(metric("utilization", `${name} utilization`, "", bc.utilization, vc.utilization, true, C.utilizationFloor, id));
    }
    if (bc.latency.p95Ms !== null || vc.latency.p95Ms !== null) {
      components.push(metric("p95Ms", `${name} p95 latency`, "ms", bc.latency.p95Ms, vc.latency.p95Ms, true, C.msFloor, id));
    }
    if (bc.behavior !== "client") {
      components.push(metric("maxQueueDepth", `${name} peak queue depth`, "requests", bc.maxQueueDepth, vc.maxQueueDepth, true, C.lagFloor, id));
    }
    if (bc.cache && vc.cache) {
      components.push(metric("hitRatePct", `${name} hit rate`, "%", bc.cache.hitRatePct, vc.cache.hitRatePct, false, C.pctPointsFloor, id));
    }
  }

  // ---- Findings -------------------------------------------------------------
  const bf = new Map<string, Finding>(b.report.findings.map((f) => [f.id, f]));
  const vf = new Map<string, Finding>(v.report.findings.map((f) => [f.id, f]));
  const resolved = b.report.findings.filter((f) => !vf.has(f.id));
  const introduced = v.report.findings.filter((f) => !bf.has(f.id));
  const persisting = v.report.findings.filter((f) => bf.has(f.id));

  // ---- Overall --------------------------------------------------------------
  const keys = architecture.filter((m) => m.key === "throughputRps" || m.key === "p95Ms" || m.key === "errorPct");
  const improved = keys.filter((m) => m.verdict === "improved").length;
  const regressed = keys.filter((m) => m.verdict === "regressed").length;
  let overall: ComparisonResult["overall"];
  if (improved > 0 && regressed > 0) overall = "mixed";
  else if (improved > 0) overall = "improved";
  else if (regressed > 0) overall = "regressed";
  else if (keys.every((m) => m.verdict === "not-comparable")) overall = "not-comparable";
  else overall = "unchanged";

  // ---- Headline -------------------------------------------------------------
  const get = (k: string): MetricComparison => architecture.find((m) => m.key === k)!;
  const parts = [
    describe(get("p95Ms"), "p95 latency", "ms"),
    describe(get("throughputRps"), "throughput", "req/s"),
    describe(get("errorPct"), "error rate", "%"),
  ];
  const isBottleneck = (f: Finding) => f.category === "bottleneck" || f.category === "capacity";
  const resolvedBn = resolved.filter(isBottleneck).length;
  const resolvedOther = resolved.length - resolvedBn;
  if (resolvedBn > 0) parts.push(`${plural(resolvedBn, "bottleneck", "bottlenecks")} resolved`);
  if (resolvedOther > 0) parts.push(`${plural(resolvedOther, "other finding", "other findings")} resolved`);
  if (introduced.length > 0) parts.push(`${plural(introduced.length, "new finding", "new findings")} introduced`);
  let headline = parts.join(", ");
  if (!fairness.fair) {
    headline = `Not a fair comparison: ${notes.length ? notes.join(", ") : "runs differ"}. ${headline}`;
  }

  return {
    fairness,
    architecture,
    components,
    addedComponentIds,
    removedComponentIds,
    findings: { resolved, introduced, persisting },
    headline,
    overall,
  };
}
