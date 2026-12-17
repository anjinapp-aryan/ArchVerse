import {
  FLOW_ENGINE_VERSION,
  type ComponentTelemetry,
  type ExecutionGraph,
  type FlowEdgeMode,
  type FlowFault,
  type FlowFaultKind,
  type FlowRunResult,
  type FlowSpan,
  type FlowWorkload,
  type RequestTrace,
} from "@/engine/simulation/flow/flowTypes";
import type { ExperimentRunSummary, ReplayVerdict } from "@/engine/workbench/experiments/experimentTypes";
import type { AnalysisReport, ComparisonVerdict, EvidenceBasis, FindingSeverity } from "@/engine/workbench/intelligence";
import type { WorkbenchEdgeCondition } from "@/engine/workbench/workbenchTypes";

/**
 * Pure view helpers for the Phase 13 simulation dock. No React, no DOM, no
 * engine execution: formatting, fault construction, trace layout, summaries.
 */

/** Playhead resolution: telemetry is read once per 100 ms of simulated time. */
export const QUANTUM_MS = 100;
/** Live readout window (ms) behind the playhead. */
export const LIVE_WINDOW_MS = 2_000;
export const DEFAULT_FAULT_DURATION_MS = 10_000;
export const DEFAULT_FAULT_START_MS = 10_000;
export const DURATION_CHOICES_MS = [10_000, 30_000, 60_000] as const;

export const NA = "n/a";

export function fmtNum(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NA;
  const rounded = Number(value.toFixed(digits));
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(digits);
}

export function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NA;
  if (value >= 100) return `${Math.round(value)} ms`;
  return `${fmtNum(value, 1)} ms`;
}

export function fmtPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NA;
  return `${fmtNum(value, digits)}%`;
}

/** 0..1 utilization as a whole percent. */
export function fmtUtil(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NA;
  return `${Math.round(value * 100)}%`;
}

export function fmtSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

export function fmtInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NA;
  return String(Math.round(value));
}

export function quantize(ms: number, maxMs: number): number {
  return Math.min(maxMs, Math.max(0, Math.floor(ms / QUANTUM_MS) * QUANTUM_MS));
}

// ---------------------------------------------------------------------------
// Stable keys (a run is re-executed only when these change)
// ---------------------------------------------------------------------------

export function workloadKey(workload: FlowWorkload): string {
  return JSON.stringify([
    workload.rps,
    workload.durationMs,
    workload.seed,
    workload.readRatio,
    workload.keySpace,
    workload.zipfSkew,
    workload.arrival,
  ]);
}

export function faultsKey(faults: readonly FlowFault[]): string {
  return JSON.stringify(faults);
}

// ---------------------------------------------------------------------------
// Faults
// ---------------------------------------------------------------------------

export type FaultAction = "kill" | "latency" | "sever" | "spike" | "flush";

export interface FaultTarget {
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
  readonly cacheNodeIds: readonly string[];
}

export function faultTargets(graph: ExecutionGraph): FaultTarget {
  return {
    nodeIds: graph.nodes.filter((n) => n.behavior !== "client").map((n) => n.id),
    edgeIds: graph.edges.filter((e) => e.mode === "sync" || e.mode === "publish").map((e) => e.id),
    cacheNodeIds: graph.nodes.filter((n) => n.behavior === "cache").map((n) => n.id),
  };
}

/** Start of a new fault: the playhead (100 ms grid), or 10 s when the playhead is at 0. */
export function faultStartMs(playheadMs: number, workloadDurationMs: number): number {
  const start = playheadMs > 0 ? Math.round(playheadMs / QUANTUM_MS) * QUANTUM_MS : DEFAULT_FAULT_START_MS;
  return Math.max(0, Math.min(start, Math.max(0, workloadDurationMs - QUANTUM_MS)));
}

/** Builds the engine fault for a dock button, or null when the target does not fit the action. */
export function buildFault(
  action: FaultAction,
  targetId: string,
  startMs: number,
  targets: FaultTarget
): FlowFault | null {
  const durationMs = DEFAULT_FAULT_DURATION_MS;
  switch (action) {
    case "kill":
      return targets.nodeIds.includes(targetId)
        ? { id: `kill-node-${targetId}-${startMs}`, kind: "kill-node", targetId, startMs, durationMs }
        : null;
    case "latency":
      return targets.nodeIds.includes(targetId)
        ? { id: `latency-${targetId}-${startMs}`, kind: "latency", targetId, startMs, durationMs, multiplier: 5 }
        : null;
    case "sever":
      return targets.edgeIds.includes(targetId)
        ? { id: `sever-edge-${targetId}-${startMs}`, kind: "sever-edge", targetId, startMs, durationMs }
        : null;
    case "spike":
      return { id: `traffic-spike-${startMs}`, kind: "traffic-spike", startMs, durationMs, multiplier: 3 };
    case "flush": {
      const cache = targets.cacheNodeIds.includes(targetId) ? targetId : targets.cacheNodeIds[0];
      return cache ? { id: `cache-flush-${cache}-${startMs}`, kind: "cache-flush", targetId: cache, startMs } : null;
    }
  }
}

const FAULT_NAME: Record<FlowFaultKind, string> = {
  "kill-node": "Kill",
  latency: "Latency",
  "sever-edge": "Sever link",
  "traffic-spike": "Traffic spike",
  "cache-flush": "Flush cache",
};

export function faultLabel(
  fault: FlowFault,
  nodeLabels: Readonly<Record<string, string>>,
  edgeLabels: Readonly<Record<string, string>>
): string {
  const target =
    "targetId" in fault ? (fault.kind === "sever-edge" ? edgeLabels[fault.targetId] : nodeLabels[fault.targetId]) ?? fault.targetId : "";
  const mult = "multiplier" in fault ? ` x${fault.multiplier}` : "";
  const span = "durationMs" in fault ? ` for ${fmtSeconds(fault.durationMs)}` : "";
  return `${FAULT_NAME[fault.kind]}${target ? ` ${target}` : ""}${mult} @ ${fmtSeconds(fault.startMs)}${span}`;
}

export function faultTargetsExist(fault: FlowFault, graph: ExecutionGraph): boolean {
  if (!("targetId" in fault)) return true;
  return fault.kind === "sever-edge"
    ? graph.edges.some((e) => e.id === fault.targetId)
    : graph.nodes.some((n) => n.id === fault.targetId);
}

// ---------------------------------------------------------------------------
// Health / series
// ---------------------------------------------------------------------------

export type ComponentHealth = "healthy" | "degraded" | "offline";

export function componentHealth(c: ComponentTelemetry): ComponentHealth {
  if (c.down) return "offline";
  const queueRatio = c.queueCapacity > 0 ? c.queueDepth / c.queueCapacity : 0;
  if ((c.utilization ?? 0) >= 0.9 || queueRatio >= 0.8) return "degraded";
  if (c.arrivals > 0 && c.failed / c.arrivals >= 0.05) return "degraded";
  return "healthy";
}

/** Series up to (and including) the bucket holding the playhead. */
export function seriesUpTo<T>(series: readonly T[], bucketMs: number, timeMs: number): T[] {
  const end = Math.min(series.length, Math.floor(timeMs / bucketMs) + 1);
  return series.slice(0, Math.max(1, end));
}

export function numbersOnly(values: readonly (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null && Number.isFinite(v));
}

export function sumSeries(map: Readonly<Record<string, readonly number[]>>): number[] {
  const keys = Object.keys(map);
  const length = keys.reduce((m, k) => Math.max(m, map[k]?.length ?? 0), 0);
  const out = new Array<number>(length).fill(0);
  for (const k of keys) (map[k] ?? []).forEach((v, i) => (out[i] = (out[i] ?? 0) + v));
  return out;
}

export function nodeLabelMap(graph: ExecutionGraph): Record<string, string> {
  return Object.fromEntries(graph.nodes.map((n) => [n.id, n.label]));
}

export function edgeLabelMap(graph: ExecutionGraph): Record<string, string> {
  const labels = nodeLabelMap(graph);
  return Object.fromEntries(
    graph.edges.map((e) => [e.id, `${labels[e.source] ?? e.source} → ${labels[e.target] ?? e.target}`])
  );
}

export const MODE_LABEL: Record<FlowEdgeMode, string> = {
  sync: "sync",
  publish: "publish",
  consume: "consume",
  replication: "replication",
};

export function edgeConditionLabel(condition: WorkbenchEdgeCondition | undefined): string {
  return condition === "read" ? "reads only" : condition === "write" ? "writes only" : "always";
}

// ---------------------------------------------------------------------------
// Traces
// ---------------------------------------------------------------------------

export interface TraceRow {
  readonly span: FlowSpan;
  readonly depth: number;
}

/** Spans in depth-first order (parents before children, siblings in creation order). */
export function spanTree(trace: RequestTrace): TraceRow[] {
  const children = new Map<number | null, FlowSpan[]>();
  const ids = new Set(trace.spans.map((s) => s.spanId));
  for (const span of trace.spans) {
    const parent = span.parentSpanId !== null && ids.has(span.parentSpanId) ? span.parentSpanId : null;
    const list = children.get(parent) ?? [];
    list.push(span);
    children.set(parent, list);
  }
  const out: TraceRow[] = [];
  const visit = (parent: number | null, depth: number) => {
    for (const span of children.get(parent) ?? []) {
      out.push({ span, depth });
      visit(span.spanId, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

export function traceLatencyMs(trace: RequestTrace): number | null {
  return trace.endMs === null ? null : trace.endMs - trace.startMs;
}

// ---------------------------------------------------------------------------
// Intelligence labels
// ---------------------------------------------------------------------------

export const BASIS_LABEL: Record<EvidenceBasis, string> = {
  measured: "Measured",
  inferred: "Inferred",
  projected: "Projected",
  unsupported: "Unsupported",
};

export const SEVERITY_ORDER: readonly FindingSeverity[] = ["critical", "warning", "info"];
export const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  critical: "Critical",
  warning: "Warning",
  info: "Info",
};
export const SEVERITY_COLOR: Record<FindingSeverity, string> = {
  critical: "var(--flow-critical)",
  warning: "var(--flow-alert)",
  info: "var(--flow-sync)",
};
export const SEVERITY_GLYPH: Record<FindingSeverity, string> = { critical: "▲", warning: "◆", info: "●" };

export const VERDICT_GLYPH: Record<ComparisonVerdict, string> = {
  improved: "▲ improved",
  regressed: "▼ regressed",
  unchanged: "● unchanged",
  "not-comparable": "– not comparable",
};
export const VERDICT_COLOR: Record<ComparisonVerdict, string> = {
  improved: "var(--flow-response)",
  regressed: "var(--flow-critical)",
  unchanged: "var(--ink-2)",
  "not-comparable": "var(--ink-3)",
};

export function bottleneckComponentIds(report: AnalysisReport | null): Set<string> {
  const ids = new Set<string>();
  for (const f of report?.findings ?? []) {
    if (f.category === "bottleneck") for (const id of f.componentIds) ids.add(id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Experiment summaries / replay
// ---------------------------------------------------------------------------

export function summarizeRun(run: FlowRunResult, report: AnalysisReport): ExperimentRunSummary {
  const arch = run.total.architecture;
  return {
    fingerprint: run.fingerprint,
    throughputRps: arch.throughputRps,
    p95Ms: arch.latency.p95Ms,
    errorPct: arch.errorPct,
    findings: report.findings.length,
    criticalFindings: report.counts.critical,
  };
}

/** reproduced: same fingerprint. engine-changed: different engine version. diverged: same version, different result. */
export function replayVerdict(
  stored: ExperimentRunSummary,
  replayedFingerprint: string,
  storedEngineVersion: string
): ReplayVerdict {
  if (stored.fingerprint === replayedFingerprint) return "reproduced";
  return storedEngineVersion !== FLOW_ENGINE_VERSION ? "engine-changed" : "diverged";
}

export function combineVerdicts(verdicts: readonly ReplayVerdict[]): ReplayVerdict {
  if (verdicts.includes("diverged")) return "diverged";
  if (verdicts.includes("engine-changed")) return "engine-changed";
  return "reproduced";
}

export const REPLAY_LABEL: Record<ReplayVerdict, string> = {
  reproduced: "Reproduced",
  "engine-changed": "Engine changed",
  diverged: "Diverged",
};
