import {
  EMPTY_LAB_INTERVENTIONS,
  applyLabInterventions,
  type ChaosActionType,
  type ChaosEvent,
  type LabInterventionSet,
  type ParameterOverride,
} from "@/engine/simulation/labInterventions";
import { SimulationEngine } from "@/engine/simulation/simulationEngine";
import { computeTelemetrySeries, type TelemetrySample } from "@/engine/simulation/telemetrySeries";
import type {
  SimulationConfig,
  SimulationConnection,
  SimulationFrameState,
  SimulationHealth,
  SimulationNode,
  SimulationNodeRole,
  SimulationScenario,
} from "@/engine/simulation/simulationTypes";
import { getComponentEntry, resolveConfigValue } from "../componentCatalog";
import { validateArchitecture } from "../validation";
import type { ArchitectureDocument, WorkbenchComponentKind } from "../workbenchTypes";

/**
 * Phase 12: adapts an ArchitectureDocument onto the EXISTING deterministic
 * SimulationEngine (generic chain) + Phase 11 interventions. No new engine.
 * Pure TypeScript: no React, DOM, Three.js, timers or randomness.
 */

export const WORKBENCH_SIM_DURATION_MS = 60_000;
export const WORKBENCH_DEFAULT_CLIENT_RPS = 20;
/** Cache kinds have no queue field in the catalog; the engine needs one. */
export const WORKBENCH_CACHE_QUEUE_CAPACITY = 64;
const BASE_CACHE_HIT_RATE = 0.8;
const BOTTLENECK_UTILIZATION = 0.85;
const BOTTLENECK_QUEUE_FILL = 0.8;
export const OFF_PATH_NOTE =
  "Off the primary request path: the deterministic engine follows one path per request.";

export interface WorkbenchPathNode {
  readonly id: string;
  readonly label: string;
  readonly kind: WorkbenchComponentKind;
  readonly role: SimulationNodeRole;
  /** Effective total concurrency (concurrency x instances). */
  readonly concurrency: number;
  readonly modelingNote?: string;
}

export interface WorkbenchCoverage {
  /** Document ids in request order, starting with the traffic source. */
  readonly pathNodeIds: readonly string[];
  readonly simulatedNodeIds: readonly string[];
  readonly unsimulatedNodeIds: readonly string[];
  readonly unsimulatedEdgeIds: readonly string[];
  readonly notes: readonly string[];
}

export interface WorkbenchSimulationReady {
  readonly status: "ready";
  readonly config: SimulationConfig;
  readonly scenario: SimulationScenario;
  readonly baselineInterventions: LabInterventionSet;
  readonly coverage: WorkbenchCoverage;
  readonly clientRps: number;
  readonly pathNodes: readonly WorkbenchPathNode[];
  /** Simulated connection ids (== document edge ids) in request order. */
  readonly pathEdgeIds: readonly string[];
  readonly labels: Readonly<Record<string, string>>;
}

export interface WorkbenchSimulationBlocked {
  readonly status: "blocked";
  readonly reasons: readonly string[];
}

export type WorkbenchSimulationPlan = WorkbenchSimulationReady | WorkbenchSimulationBlocked;

function blocked(...reasons: string[]): WorkbenchSimulationBlocked {
  return { status: "blocked", reasons };
}

export function buildWorkbenchSimulation(doc: ArchitectureDocument): WorkbenchSimulationPlan {
  const report = validateArchitecture(doc);
  if (!report.canSimulate) {
    const reasons = report.issues.filter((i) => i.severity === "error").map((i) => i.message);
    return blocked(...(reasons.length > 0 ? reasons : ["The architecture has validation errors."]));
  }

  const nodeById = new Map(doc.nodes.map((n) => [n.id, n]));
  const client = doc.nodes.find((n) => n.kind === "ClientCluster");
  if (!client) {
    return blocked("Add a Client Cluster: it is the traffic source for the simulation.");
  }

  // Follow the first outgoing edge (document order) to an unvisited node.
  const visited = new Set<string>([client.id]);
  const pathIds: string[] = [client.id];
  const pathEdges: string[] = [];
  let current = client.id;
  for (;;) {
    const edge = doc.edges.find(
      (e) =>
        e.source === current &&
        !visited.has(e.target) &&
        nodeById.has(e.target) &&
        nodeById.get(e.target)?.kind !== "ClientCluster"
    );
    if (!edge) break;
    visited.add(edge.target);
    pathIds.push(edge.target);
    pathEdges.push(edge.id);
    current = edge.target;
  }

  if (pathIds.length < 2) {
    return blocked("Connect the Client Cluster to at least one component so a request path exists.");
  }

  const notes: string[] = [];
  const pathNodes: WorkbenchPathNode[] = [];
  const simNodes: SimulationNode[] = [];
  const timeouts: number[] = [];
  const cacheNode = pathIds
    .map((id) => nodeById.get(id))
    .find((n) => n && getComponentEntry(n.kind).simulationRole === "cache");

  for (let i = 1; i < pathIds.length; i++) {
    const node = nodeById.get(pathIds[i] as string);
    if (!node) continue;
    const entry = getComponentEntry(node.kind);
    let role = entry.simulationRole;
    if (role === null) continue;
    if (i === 1) {
      if (role === "cache" || role === "database") {
        return blocked(
          `The first component after the client (${node.label}) is a ${role}; the engine needs an ingress gateway or service there. Put a gateway, load balancer or service first.`
        );
      }
      if (role !== "gateway") {
        role = "gateway";
        notes.push(`${node.label} is the entry point, so it is simulated as an ingress hop.`);
      }
    }
    const rawConcurrency = resolveConfigValue(node.kind, node.config, "concurrency") ?? 1;
    const instances = resolveConfigValue(node.kind, node.config, "instances") ?? 1;
    const concurrency = Math.max(1, Math.round(rawConcurrency * instances));
    const queue =
      resolveConfigValue(node.kind, node.config, "queueCapacity") ??
      (entry.simulationRole === "cache" ? WORKBENCH_CACHE_QUEUE_CAPACITY : 0);
    const timeout = node.kind === "APIGateway" ? resolveConfigValue(node.kind, node.config, "timeoutMs") : undefined;
    if (timeout !== undefined) timeouts.push(timeout);
    simNodes.push({
      id: node.id,
      label: node.label,
      role,
      baseProcessingMs: Math.max(0, resolveConfigValue(node.kind, node.config, "processingMs") ?? 1),
      maxConcurrency: concurrency,
      maxQueueCapacity: Math.max(0, Math.round(queue)),
    });
    pathNodes.push({
      id: node.id,
      label: node.label,
      kind: node.kind,
      role,
      concurrency,
      ...(entry.modelingNote ? { modelingNote: entry.modelingNote } : {}),
    });
  }

  if (simNodes.length === 0) {
    return blocked("No simulatable component is on the request path.");
  }

  const simNodeIds = new Set(simNodes.map((n) => n.id));
  const connections: SimulationConnection[] = [];
  for (const edgeId of pathEdges) {
    const edge = doc.edges.find((e) => e.id === edgeId);
    if (!edge || !simNodeIds.has(edge.source) || !simNodeIds.has(edge.target)) continue;
    connections.push({
      id: edge.id,
      sourceNodeId: edge.source,
      targetNodeId: edge.target,
      transitMs: Math.max(0.1, edge.latencyMs),
    });
  }

  const clientRps = Math.max(
    1,
    resolveConfigValue("ClientCluster", client.config, "rps") ?? WORKBENCH_DEFAULT_CLIENT_RPS
  );
  const interval = Math.max(1, Math.round(1_000 / clientRps));
  const requestTimeoutMs = timeouts.length > 0 ? Math.min(...timeouts) : undefined;

  const config: SimulationConfig = {
    id: `workbench-${doc.id}`,
    durationMs: WORKBENCH_SIM_DURATION_MS,
    tickResolutionMs: 10,
    seed: doc.seed,
    arrivalIntervalMs: interval,
    arrivalJitterMs: Math.min(75, Math.floor(interval / 4)),
    cacheHitRate: BASE_CACHE_HIT_RATE,
    metricsWindowMs: 3_000,
    snapshotIntervalMs: 500,
    maxCachedSnapshots: 256,
    ...(requestTimeoutMs !== undefined ? { requestTimeoutMs } : {}),
    nodes: simNodes,
    connections,
  };

  const scenario: SimulationScenario = {
    id: "nominal",
    name: "Workbench baseline",
    description: `Deterministic baseline for "${doc.name}".`,
    faults: [],
  };

  // Baseline expressed as Phase 11 overrides so experiment overrides (appended later) win.
  const overrides: ParameterOverride[] = [{ parameterKey: "rps", value: clientRps }];
  if (cacheNode) {
    const capacity = resolveConfigValue(cacheNode.kind, cacheNode.config, "cacheCapacity");
    const ttl = resolveConfigValue(cacheNode.kind, cacheNode.config, "cacheTtlMs");
    if (capacity !== undefined) overrides.push({ parameterKey: "cacheCapacity", value: capacity });
    if (ttl !== undefined) overrides.push({ parameterKey: "cacheTtlMs", value: ttl });
    notes.push(
      "Cache hit rate is derived from capacity and TTL (saturating model, 80% at 10,000 entries / 60 s); one global rate applies to the first cache on the path."
    );
  }
  if (timeouts.length > 1) notes.push("Several API gateways set timeouts; the lowest applies end to end.");

  const unsimNodes = doc.nodes
    .filter((n) => n.kind !== "ClientCluster" && !simNodeIds.has(n.id))
    .map((n) => n.id);
  const simEdgeIds = new Set(connections.map((c) => c.id));
  const clientEdgeId = pathEdges[0];
  const unsimEdges = doc.edges
    .filter((e) => !simEdgeIds.has(e.id) && e.id !== clientEdgeId)
    .map((e) => e.id);
  if (unsimNodes.length > 0 || unsimEdges.length > 0) notes.push(OFF_PATH_NOTE);
  if (doc.nodes.filter((n) => n.kind === "ClientCluster").length > 1) {
    notes.push("Only the first Client Cluster generates traffic.");
  }

  return {
    status: "ready",
    config,
    scenario,
    baselineInterventions: { overrides, chaosEvents: [] },
    coverage: {
      pathNodeIds: pathIds,
      simulatedNodeIds: simNodes.map((n) => n.id),
      unsimulatedNodeIds: unsimNodes,
      unsimulatedEdgeIds: unsimEdges,
      notes,
    },
    clientRps,
    pathNodes,
    pathEdgeIds: connections.map((c) => c.id),
    labels: Object.fromEntries(doc.nodes.map((n) => [n.id, n.label])),
  };
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

const workbenchEngine = new SimulationEngine();

export function mergeInterventions(
  baseline: LabInterventionSet,
  experiment: LabInterventionSet
): LabInterventionSet {
  return {
    overrides: [...baseline.overrides, ...experiment.overrides],
    chaosEvents: [...baseline.chaosEvents, ...experiment.chaosEvents],
  };
}

export function evaluateWorkbenchFrame(
  plan: WorkbenchSimulationReady,
  timeMs: number,
  experiment: LabInterventionSet = EMPTY_LAB_INTERVENTIONS
): SimulationFrameState {
  const merged = mergeInterventions(plan.baselineInterventions, experiment);
  const { scenario, config } = applyLabInterventions(plan.scenario, plan.config, merged);
  return workbenchEngine.evaluateAt(timeMs, scenario, config);
}

export interface WorkbenchNodeRow {
  readonly nodeId: string;
  readonly label: string;
  readonly health: SimulationHealth;
  readonly utilization: number;
  readonly queueDepth: number;
  readonly errorCount: number;
  readonly processingLatencyMs: number;
  readonly bottleneck: boolean;
}

export interface WorkbenchSeries {
  readonly rps: readonly number[];
  readonly p95: readonly number[];
  readonly errorPct: readonly number[];
  readonly hitPct: readonly number[];
  readonly queue: readonly number[];
}

export interface WorkbenchSummary {
  readonly timeMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly throughputRps: number;
  readonly errorPct: number;
  readonly hitPct: number;
  readonly queueDepth: number;
  readonly nodes: readonly WorkbenchNodeRow[];
  readonly series: WorkbenchSeries;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function summarizeFrame(
  frame: SimulationFrameState,
  plan: WorkbenchSimulationReady
): WorkbenchSummary {
  const series = computeTelemetrySeries(frame, { bucketMs: 500, bucketCount: 24, windowMs: 2_000 });
  const last: TelemetrySample | undefined = series.samples[series.samples.length - 1];

  const rows: WorkbenchNodeRow[] = [];
  let maxUtil = 0;
  for (const id of plan.coverage.simulatedNodeIds) {
    const m = frame.nodes[id]?.metrics;
    if (m && m.utilization > maxUtil) maxUtil = m.utilization;
  }
  for (const id of plan.coverage.simulatedNodeIds) {
    const state = frame.nodes[id];
    if (!state) continue;
    const m = state.metrics;
    const queueSaturated =
      m.maxQueueCapacity > 0 && m.queueDepth >= BOTTLENECK_QUEUE_FILL * m.maxQueueCapacity;
    const hottest = m.utilization >= BOTTLENECK_UTILIZATION && m.utilization >= maxUtil;
    rows.push({
      nodeId: id,
      label: plan.labels[id] ?? state.label,
      health: m.health,
      utilization: round1(m.utilization * 1000) / 1000,
      queueDepth: m.queueDepth,
      errorCount: m.errorCount,
      processingLatencyMs: round1(m.processingLatencyMs),
      bottleneck: queueSaturated || hottest,
    });
  }

  return {
    timeMs: frame.time.currentMs,
    p50Ms: last?.p50Ms ?? 0,
    p95Ms: last?.p95Ms ?? 0,
    throughputRps: last?.rps ?? 0,
    errorPct: last?.errorRatePct ?? 0,
    hitPct: last?.cacheHitRatePct ?? 0,
    queueDepth: last?.queueDepth ?? 0,
    nodes: rows,
    series: {
      rps: series.samples.map((s) => s.rps),
      p95: series.samples.map((s) => s.p95Ms),
      errorPct: series.samples.map((s) => s.errorRatePct),
      hitPct: series.samples.map((s) => s.cacheHitRatePct),
      queue: series.samples.map((s) => s.queueDepth),
    },
  };
}

export interface ComparisonRow {
  readonly metric: string;
  readonly baseline: number;
  readonly experiment: number;
  readonly delta: number;
  readonly betterIsLower: boolean;
  readonly unit: string;
}

export function compareSummaries(
  baseline: WorkbenchSummary,
  experiment: WorkbenchSummary
): readonly ComparisonRow[] {
  const row = (
    metric: string,
    unit: string,
    key: "p50Ms" | "p95Ms" | "throughputRps" | "errorPct" | "hitPct" | "queueDepth",
    betterIsLower: boolean
  ): ComparisonRow => ({
    metric,
    unit,
    baseline: baseline[key],
    experiment: experiment[key],
    delta: round1(experiment[key] - baseline[key]),
    betterIsLower,
  });
  return [
    row("p50 latency", "ms", "p50Ms", true),
    row("p95 latency", "ms", "p95Ms", true),
    row("Throughput", "req/s", "throughputRps", false),
    row("Error rate", "%", "errorPct", true),
    row("Cache hit rate", "%", "hitPct", false),
    row("Queue depth", "", "queueDepth", true),
  ];
}

// ---------------------------------------------------------------------------
// Experiment helpers
// ---------------------------------------------------------------------------

export const CHAOS_DEFAULT_DURATION_MS = 20_000;
export const CHAOS_DEFAULT_START_MS = 10_000;

export function buildChaosEvent(
  actionType: ChaosActionType,
  targetId: string | undefined,
  playheadMs: number
): ChaosEvent {
  const startMs = playheadMs > 0 ? Math.round(playheadMs / 100) * 100 : CHAOS_DEFAULT_START_MS;
  const id = `exp-${actionType.toLowerCase()}-${targetId ?? "all"}-${startMs}`;
  return {
    id,
    actionType,
    ...(targetId ? { targetId } : {}),
    startMs,
    durationMs: CHAOS_DEFAULT_DURATION_MS,
    ...(actionType === "SPIKE_TRAFFIC" ? { payload: { multiplier: 3 } } : {}),
    ...(actionType === "INJECT_LATENCY" ? { payload: { latencyMultiplier: 5 } } : {}),
  };
}

/** Replaces any override with the same (key, target) and appends the new one. */
export function withOverride(set: LabInterventionSet, override: ParameterOverride): LabInterventionSet {
  return {
    ...set,
    overrides: [
      ...set.overrides.filter(
        (o) => !(o.parameterKey === override.parameterKey && o.targetNodeId === override.targetNodeId)
      ),
      override,
    ],
  };
}

export function isEmptyExperiment(set: LabInterventionSet): boolean {
  return set.overrides.length === 0 && set.chaosEvents.length === 0;
}
