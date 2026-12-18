import {
  DEFAULT_FLOW_WORKLOAD,
  FLOW_ENGINE_VERSION,
  flowWindowAt,
  runFlowSimulation,
  type ExecutionGraph,
  type FlowFault,
  type FlowNodeSpec,
  type FlowRunResult,
  type FlowWorkload,
} from "@/engine/simulation/flow";
import { resolveConfigValue } from "@/engine/workbench/componentCatalog";
import { compileFlowGraph } from "@/engine/workbench/flow/compileFlowGraph";
import {
  INTELLIGENCE_VERSION,
  analyzeArchitecture,
  type AnalysisReport,
  type Evidence,
  type Finding,
} from "@/engine/workbench/intelligence";
import { parseArchitectureDocument } from "@/engine/workbench/serialization";
import { validateArchitecture } from "@/engine/workbench/validation";
import type {
  ArchitectureDocument,
  ValidationIssue,
  WorkbenchComponentKind,
} from "@/engine/workbench/workbenchTypes";
import {
  ASSESSMENT_ENGINE_VERSION,
  CHALLENGE_LIMITS,
  type AssessmentBasis,
  type AssessmentDimension,
  type AssessmentResult,
  type ChallengeCriterion,
  type ChallengeDefinition,
  type ChallengeMetric,
  type ChallengeScenario,
  type CriterionResult,
  type DimensionScore,
  type ScenarioRunSummary,
} from "./challengeTypes";

/**
 * Phase 14 — deterministic challenge assessment. Pure: no wall clock, no
 * Math.random, no DOM. Same (challenge, document) always yields a deep-equal
 * result. Scoring is evidence based: points are earned only for measured
 * behaviour, never for the mere presence of a component.
 *
 * Documented decisions:
 * - The challenge workload is fixed. The learner's ClientCluster rps / read
 *   ratio and the document seed are ignored (a warning is added when they differ).
 * - A "kill-each" scenario has a no-fault baseline run (used by arch.*, storage.*,
 *   cache.*, messaging.* metrics and "no-finding" checks) plus one fault run per
 *   matching, client-reachable node (document order, capped). fault.errorPct takes
 *   the worst sub-run. Zero matching nodes yields a null reading (so a design
 *   that has nothing to kill cannot pass resilience for free, under onNull "fail").
 * - A truncated run (safety limit) fails the metric and no-finding criteria that
 *   depend on it instead of being scored on partial data.
 */

const round2 = (n: number): number => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Canonical fingerprint
// ---------------------------------------------------------------------------

function canonicalJson(value: unknown, depth = 0): string {
  if (depth > 14) return '"[deep]"';
  if (value === null) return "null";
  switch (typeof value) {
    case "number":
      return Number.isFinite(value) ? String(value) : "null";
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "object": {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v, depth + 1)).join(",")}]`;
      const record = value as Record<string, unknown>;
      const parts: string[] = [];
      for (const key of Object.keys(record).sort()) {
        if (record[key] === undefined) continue;
        parts.push(`${JSON.stringify(key)}:${canonicalJson(record[key], depth + 1)}`);
      }
      return `{${parts.join(",")}}`;
    }
    default:
      return "null";
  }
}

function fnv1aHex(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Hash of nodes (id, kind, config, routing), edges (all fields) and seed. Excludes name, labels, positions, timestamps. */
export function fingerprintDocument(doc: ArchitectureDocument): string {
  return fnv1aHex(
    canonicalJson({
      seed: doc.seed,
      nodes: doc.nodes.map((n) => ({ id: n.id, kind: n.kind, config: n.config, routing: n.routing })),
      edges: doc.edges,
    })
  );
}

function fingerprintRaw(raw: unknown): string {
  try {
    const text = canonicalJson(raw);
    return fnv1aHex(text.length > 1_000_000 ? text.slice(0, 1_000_000) : text);
  } catch {
    return fnv1aHex("unserializable");
  }
}

// ---------------------------------------------------------------------------
// Workload
// ---------------------------------------------------------------------------

export function buildScenarioWorkload(scenario: ChallengeScenario): FlowWorkload {
  return {
    ...DEFAULT_FLOW_WORKLOAD,
    rps: scenario.rps,
    durationMs: scenario.durationMs,
    readRatio: scenario.readRatio,
    seed: scenario.seed,
    keySpace: scenario.keySpace ?? DEFAULT_FLOW_WORKLOAD.keySpace,
    zipfSkew: scenario.zipfSkew ?? DEFAULT_FLOW_WORKLOAD.zipfSkew,
  };
}

// ---------------------------------------------------------------------------
// Scenario execution
// ---------------------------------------------------------------------------

interface FaultRun {
  readonly targetId: string;
  readonly targetLabel: string;
  readonly run: FlowRunResult;
}

interface ScenarioData {
  readonly scenario: ChallengeScenario;
  readonly workload: FlowWorkload;
  readonly baseline: FlowRunResult;
  readonly report: AnalysisReport;
  readonly faultRuns: readonly FaultRun[];
  /** kill-each only: matching nodes found (before the cap). */
  readonly matchedTargets: number;
}

interface Context {
  readonly challenge: ChallengeDefinition;
  readonly doc: ArchitectureDocument;
  readonly graph: ExecutionGraph;
  readonly reachable: ReadonlySet<string>;
  readonly scenarios: ReadonlyMap<string, ScenarioData>;
}

function reachableFromClient(doc: ArchitectureDocument): Set<string> {
  const client = doc.nodes.find((n) => n.kind === "ClientCluster");
  const seen = new Set<string>();
  if (!client) return seen;
  const adjacency = new Map<string, string[]>();
  for (const edge of doc.edges) {
    const list = adjacency.get(edge.source) ?? [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }
  const stack = [client.id];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of adjacency.get(id) ?? []) stack.push(next);
  }
  return seen;
}

function runScenario(
  scenario: ChallengeScenario,
  graph: ExecutionGraph,
  reachable: ReadonlySet<string>,
  warnings: string[]
): ScenarioData {
  const workload = buildScenarioWorkload(scenario);
  const baseFaults: FlowFault[] = [];
  const fault = scenario.fault;
  if (fault && fault.kind === "traffic-spike") {
    baseFaults.push({
      id: `${scenario.id}-spike`,
      kind: "traffic-spike",
      startMs: fault.startMs,
      durationMs: fault.durationMs,
      multiplier: fault.multiplier,
    });
  }
  const baseline = runFlowSimulation(graph, workload, baseFaults);
  const report = analyzeArchitecture(graph, baseline);
  const faultRuns: FaultRun[] = [];
  let matched = 0;
  if (fault && fault.kind === "kill-each") {
    const kinds = new Set<string>(fault.targetKinds);
    const targets = graph.nodes.filter((n) => kinds.has(n.kind) && reachable.has(n.id));
    matched = targets.length;
    if (targets.length > CHALLENGE_LIMITS.maxFaultTargets) {
      // Fail closed: no sub-runs, so the fault metric reads null and its criterion fails.
      warnings.push(
        `Scenario "${scenario.label}": ${targets.length} components match the failure test, more than the ${CHALLENGE_LIMITS.maxFaultTargets} that can be failed one at a time, so resilience cannot be credited.`
      );
    }
    const tested = targets.length > CHALLENGE_LIMITS.maxFaultTargets ? [] : targets;
    for (const target of tested) {
      const run = runFlowSimulation(graph, workload, [
        {
          id: `${scenario.id}-kill-${target.id}`,
          kind: "kill-node",
          targetId: target.id,
          startMs: fault.startMs,
          durationMs: fault.durationMs,
        },
      ]);
      faultRuns.push({ targetId: target.id, targetLabel: target.label, run });
    }
  }
  return { scenario, workload, baseline, report, faultRuns, matchedTargets: matched };
}

// ---------------------------------------------------------------------------
// Metrics: one derivation each
// ---------------------------------------------------------------------------

interface Reading {
  readonly value: number | null;
  /** Supporting evidence (the headline evidence is added by the evaluator). */
  readonly evidence: readonly Evidence[];
  readonly componentIds: readonly string[];
  /** Why value is null. */
  readonly nullReason?: string;
}

interface MetricDerivation {
  readonly label: string;
  readonly unit: string;
  readonly basis: Exclude<AssessmentBasis, "unsupported" | "inferred">;
  /** Plain-language derivation, surfaced in evidence. */
  readonly derivation: string;
  readonly read: (ctx: Context, data: ScenarioData, criterion: ChallengeCriterion) => Reading;
}

/**
 * Write-coverage floor. The flow engine does not expose the exact number of
 * client writes offered (only the total), and adding a counter would change
 * Phase 13 fingerprints. Expected writes are therefore n*p with a 2-sigma
 * binomial tolerance. Guarantee (pinned by tests): with threshold 0.9, total
 * write loss and losses of 50% or more always fail; losses up to about 20%
 * (n=400, p=0.3) can pass. The required "requests-complete" and "integrity"
 * gates catch dropped and masked writes that surface as failures.
 */
export function writeFloor(offered: number, writeShare: number): number {
  const expected = offered * writeShare;
  return Math.max(1, expected - 2 * Math.sqrt(offered * writeShare * (1 - writeShare)));
}

export function writeCoverageValue(applied: number, offered: number, writeShare: number): number {
  return Math.min(1, applied / writeFloor(offered, writeShare));
}

/** Kinds whose inbound edges must not be optional (see the "integrity" check). */
const INTEGRITY_GUARDED_KINDS: readonly WorkbenchComponentKind[] = [
  "DatabaseNode",
  "ReplicaSet",
  "ShardRing",
  "MessageBroker",
  "QueueNode",
];

const isStorage = (n: FlowNodeSpec): boolean =>
  n.behavior === "database" || n.behavior === "replica-set" || n.behavior === "shard-ring";

function nodeLabel(graph: ExecutionGraph, id: string): string {
  return graph.nodes.find((n) => n.id === id)?.label ?? id;
}

function perSecond(count: number, run: FlowRunResult): number {
  return run.simulatedMs > 0 ? (count * 1000) / run.simulatedMs : 0;
}

function nullReading(reason: string, componentIds: readonly string[] = []): Reading {
  return { value: null, evidence: [], componentIds, nullReason: reason };
}

function ev(
  label: string,
  metric: string,
  value: number | string | null,
  unit: string | undefined,
  componentId?: string
): Evidence {
  return {
    label,
    metric,
    value: typeof value === "number" ? round2(value) : value,
    ...(unit !== undefined ? { unit } : {}),
    source: "telemetry",
    ...(componentId !== undefined ? { componentId } : {}),
  };
}

function storageNodes(ctx: Context): FlowNodeSpec[] {
  return ctx.graph.nodes.filter(isStorage);
}

export const METRIC_DERIVATIONS: Readonly<Record<ChallengeMetric, MetricDerivation>> = {
  "arch.errorPct": {
    label: "Request error rate",
    unit: "%",
    basis: "measured",
    derivation: "failed / (completed + failed) over the whole run, from flow telemetry.",
    read: (_c, d) => {
      const a = d.baseline.total.architecture;
      return a.errorPct === null
        ? nullReading("no request settled during the run")
        : {
            value: a.errorPct,
            evidence: [ev("Failed requests", "arch.failedRequests", a.failedRequests, "req"), ev("Completed requests", "arch.completedRequests", a.completedRequests, "req")],
            componentIds: [],
          };
    },
  },
  "arch.p95Ms": {
    label: "p95 latency",
    unit: "ms",
    basis: "measured",
    derivation: "95th percentile end-to-end latency of successful requests over the whole run.",
    read: (_c, d) => {
      const l = d.baseline.total.architecture.latency;
      return l.p95Ms === null
        ? nullReading("no request completed successfully, so there is no latency to measure")
        : { value: l.p95Ms, evidence: [ev("Successful requests", "arch.completedRequests", l.count, "req")], componentIds: [] };
    },
  },
  "arch.p99Ms": {
    label: "p99 latency",
    unit: "ms",
    basis: "measured",
    derivation: "99th percentile end-to-end latency of successful requests over the whole run.",
    read: (_c, d) => {
      const l = d.baseline.total.architecture.latency;
      return l.p99Ms === null
        ? nullReading("no request completed successfully, so there is no latency to measure")
        : { value: l.p99Ms, evidence: [ev("Successful requests", "arch.completedRequests", l.count, "req")], componentIds: [] };
    },
  },
  "arch.successRatio": {
    label: "Success ratio",
    unit: "",
    basis: "measured",
    derivation: "completed requests / offered requests over the whole run (0..1); in-flight requests count against it.",
    read: (_c, d) => {
      const a = d.baseline.total.architecture;
      return a.offeredRequests === 0
        ? nullReading("no requests were offered")
        : {
            value: a.completedRequests / a.offeredRequests,
            evidence: [ev("Completed requests", "arch.completedRequests", a.completedRequests, "req"), ev("Offered requests", "arch.offeredRequests", a.offeredRequests, "req")],
            componentIds: [],
          };
    },
  },
  "arch.peakUtilization": {
    label: "Peak component utilization",
    unit: "",
    basis: "measured",
    derivation: "Highest time-averaged utilization (0..1) of any component over the whole run.",
    read: (_c, d) => {
      const p = d.baseline.total.architecture.peakUtilization;
      return p === null
        ? nullReading("no component utilization is modeled")
        : { value: p.value, evidence: [], componentIds: [p.nodeId] };
    },
  },
  "storage.readRps": {
    label: "Reads reaching storage",
    unit: "req/s",
    basis: "measured",
    derivation: "Reads served by every storage node (database, replica set, shard ring) divided by simulated seconds.",
    read: (ctx, d) => {
      const nodes = storageNodes(ctx);
      if (nodes.length === 0) return nullReading("the design has no storage component");
      let total = 0;
      const evidence: Evidence[] = [];
      for (const n of nodes) {
        const reads = d.baseline.total.components[n.id]?.database?.reads ?? 0;
        total += reads;
        evidence.push(ev(`Reads at ${n.label}`, "storage.readRps", perSecond(reads, d.baseline), "req/s", n.id));
      }
      return { value: perSecond(total, d.baseline), evidence, componentIds: nodes.map((n) => n.id) };
    },
  },
  "storage.primaryReadRps": {
    label: "Reads reaching a primary database",
    unit: "req/s",
    basis: "measured",
    derivation: "Reads served by single-primary database nodes (replica-set replicas and shard pools excluded) per simulated second.",
    read: (ctx, d) => {
      const nodes = ctx.graph.nodes.filter((n) => n.behavior === "database");
      if (!storageNodes(ctx).length) return nullReading("the design has no storage component");
      let total = 0;
      const evidence: Evidence[] = [];
      for (const n of nodes) {
        const reads = d.baseline.total.components[n.id]?.database?.reads ?? 0;
        total += reads;
        evidence.push(ev(`Reads at ${n.label}`, "storage.primaryReadRps", perSecond(reads, d.baseline), "req/s", n.id));
      }
      return { value: perSecond(total, d.baseline), evidence, componentIds: nodes.map((n) => n.id) };
    },
  },
  "storage.writeCoverage": {
    label: "Write coverage",
    unit: "",
    basis: "measured",
    derivation:
      "Writes applied at storage primaries (replication targets excluded) / the 2-sigma lower bound of client writes (offered x write share, binomial), capped at 1. The tolerance exists because the engine's request mix is sampled per run.",
    read: (ctx, d) => {
      const n = d.baseline.total.architecture.offeredRequests;
      const p = 1 - d.workload.readRatio;
      const expected = n * p;
      if (expected <= 0) return nullReading("the scenario offers no writes");
      const floor = writeFloor(n, p);
      const replicationTargets = new Set(ctx.graph.edges.filter((e) => e.mode === "replication").map((e) => e.target));
      const nodes = storageNodes(ctx).filter((n) => !replicationTargets.has(n.id));
      if (nodes.length === 0) return nullReading("the design has no storage primary to apply writes");
      let applied = 0;
      for (const node of nodes) applied += d.baseline.total.components[node.id]?.database?.writes ?? 0;
      return {
        value: writeCoverageValue(applied, n, p),
        evidence: [
          ev("Writes applied at primaries", "storage.writesApplied", applied, "writes"),
          ev("Expected client writes", "storage.writesOffered", expected, "writes"),
          ev("Sampling-tolerant write floor", "storage.writesFloor", floor, "writes"),
        ],
        componentIds: nodes.map((node) => node.id),
      };
    },
  },
  "cache.hitRatePct": {
    label: "Cache hit rate",
    unit: "%",
    basis: "measured",
    derivation: "Sum of hits / sum of lookups over every cache (cache nodes and CDN edge caches) * 100; null when no lookups happened.",
    read: (ctx, d) => {
      let lookups = 0;
      let hits = 0;
      const ids: string[] = [];
      for (const n of ctx.graph.nodes) {
        const c = d.baseline.total.components[n.id]?.cache;
        if (!c) continue;
        ids.push(n.id);
        lookups += c.lookups;
        hits += c.hits;
      }
      if (ids.length === 0) return nullReading("the design has no cache that receives lookups");
      if (lookups === 0) return nullReading("no cache received a lookup, so no hit rate exists", ids);
      return {
        value: (hits / lookups) * 100,
        evidence: [ev("Cache hits", "cache.hits", hits, "lookups"), ev("Cache lookups", "cache.lookups", lookups, "lookups")],
        componentIds: ids,
      };
    },
  },
  "messaging.ackRatio": {
    label: "Message acknowledgement ratio",
    unit: "",
    basis: "measured",
    derivation:
      "Acked deliveries / expected deliveries over all brokers and queues (broker: published x consumer groups; queue: published); null when nothing was published.",
    read: (ctx, d) => {
      let published = 0;
      let expected = 0;
      let acked = 0;
      const ids: string[] = [];
      for (const n of ctx.graph.nodes) {
        if (n.behavior !== "broker" && n.behavior !== "queue") continue;
        const m = d.baseline.total.components[n.id]?.messaging;
        if (!m) continue;
        ids.push(n.id);
        published += m.published;
        expected += n.behavior === "broker" ? m.published * m.groups.length : m.published;
        for (const g of m.groups) acked += g.acked;
      }
      if (ids.length === 0) return nullReading("the design has no broker or queue");
      if (published === 0 || expected === 0) return nullReading("nothing was published to a broker or queue", ids);
      return {
        value: Math.min(1, acked / expected),
        evidence: [ev("Messages published", "messaging.published", published, "msgs"), ev("Deliveries acked", "messaging.acked", acked, "msgs")],
        componentIds: ids,
      };
    },
  },
  "messaging.endLag": {
    label: "Consumer lag at run end",
    unit: "msgs",
    basis: "measured",
    derivation: "Sum over all consumer groups of (log end offset - committed offset) at the end of the run.",
    read: (ctx, d) => {
      let lag = 0;
      const ids: string[] = [];
      for (const n of ctx.graph.nodes) {
        const m = d.baseline.total.components[n.id]?.messaging;
        if (!m) continue;
        ids.push(n.id);
        for (const g of m.groups) lag += g.lag;
      }
      if (ids.length === 0) return nullReading("the design has no broker or queue");
      return { value: lag, evidence: [], componentIds: ids };
    },
  },
  "messaging.deadLettered": {
    label: "Dead-lettered messages",
    unit: "msgs",
    basis: "measured",
    derivation: "Messages that exhausted their retries and were dead-lettered, summed over all consumer groups.",
    read: (ctx, d) => {
      let dead = 0;
      const ids: string[] = [];
      for (const n of ctx.graph.nodes) {
        const m = d.baseline.total.components[n.id]?.messaging;
        if (!m) continue;
        ids.push(n.id);
        for (const g of m.groups) dead += g.deadLettered;
      }
      if (ids.length === 0) return nullReading("the design has no broker or queue");
      return { value: dead, evidence: [], componentIds: ids };
    },
  },
  "fault.errorPct": {
    label: "Error rate during the failure",
    unit: "%",
    basis: "measured",
    derivation:
      "failed / (completed + failed) inside the fault window; for kill-each, one run per matching client-reachable component (worst run wins).",
    read: (ctx, d) => {
      const fault = d.scenario.fault;
      if (!fault) return nullReading("the scenario injects no fault");
      if (fault.kind === "traffic-spike") {
        const w = flowWindowAt(d.baseline, fault.startMs + fault.durationMs, fault.durationMs);
        const pct = w.architecture.errorPct;
        return pct === null
          ? nullReading("no request settled during the traffic spike")
          : { value: pct, evidence: [ev("Failed requests in the spike", "arch.failedRequests", w.architecture.failedRequests, "req")], componentIds: [] };
      }
      if (d.matchedTargets > CHALLENGE_LIMITS.maxFaultTargets) {
        return nullReading(
          `${d.matchedTargets} ${fault.targetKinds.join(" / ")} components are reachable, more than the ${CHALLENGE_LIMITS.maxFaultTargets} that can be failure-tested, so untested components cannot be credited`
        );
      }
      if (d.faultRuns.length === 0) {
        return nullReading(
          `no ${fault.targetKinds.join(" / ")} component is reachable from the client, so there is nothing to fail and no resilience can be shown`
        );
      }
      let worst: { value: number; target: FaultRun } | null = null;
      const evidence: Evidence[] = [];
      for (const fr of d.faultRuns) {
        const w = flowWindowAt(fr.run, fault.startMs + fault.durationMs, fault.durationMs);
        const pct = w.architecture.errorPct;
        evidence.push(ev(`Error rate while ${fr.targetLabel} is down`, "fault.errorPct", pct, "%", fr.targetId));
        if (pct !== null && (worst === null || pct > worst.value)) worst = { value: pct, target: fr };
      }
      if (worst === null) return nullReading("no request settled while the components were down");
      return { value: worst.value, evidence, componentIds: [worst.target.targetId] };
    },
  },
  "topology.capacitySlots": {
    label: "Provisioned capacity slots",
    unit: "slots",
    basis: "structural",
    derivation: "Sum over non-client components of instances x concurrency, read from the configuration (fields a kind lacks count as 1).",
    read: (ctx) => {
      let total = 0;
      for (const n of ctx.doc.nodes) {
        if (n.kind === "ClientCluster") continue;
        total += (resolveConfigValue(n.kind, n.config, "instances") ?? 1) * (resolveConfigValue(n.kind, n.config, "concurrency") ?? 1);
      }
      return { value: total, evidence: [], componentIds: ctx.doc.nodes.filter((n) => n.kind !== "ClientCluster").map((n) => n.id) };
    },
  },
};

// ---------------------------------------------------------------------------
// Criteria evaluation
// ---------------------------------------------------------------------------

function fmt(value: number, unit: string): string {
  const text = String(round2(value));
  return unit === "" ? text : unit === "%" ? `${text}%` : `${text} ${unit}`;
}

function compare(value: number, op: "<=" | ">=", threshold: number): boolean {
  return op === "<=" ? value <= threshold : value >= threshold;
}

function scenarioOf(ctx: Context, id: string): ScenarioData {
  const data = ctx.scenarios.get(id);
  if (!data) throw new Error(`Unknown scenario ${id}`);
  return data;
}

function finish(
  challenge: ChallengeDefinition,
  criterion: ChallengeCriterion,
  r: {
    status: CriterionResult["status"];
    basis: AssessmentBasis;
    observed: number | string | null;
    rule: string;
    explanation: string;
    evidence: readonly Evidence[];
    componentIds: readonly string[];
  }
): CriterionResult {
  const failedLike = r.status !== "passed";
  const lessonRef = criterion.lessonRefIndex !== undefined ? challenge.lessonRefs[criterion.lessonRefIndex] : undefined;
  return {
    criterionId: criterion.id,
    title: criterion.title,
    dimension: criterion.dimension,
    weight: criterion.weight,
    required: criterion.required,
    status: r.status,
    basis: r.basis,
    earned: r.status === "passed" ? criterion.weight : 0,
    observed: r.observed,
    rule: r.rule,
    explanation: r.explanation,
    evidence: r.evidence,
    componentIds: [...r.componentIds],
    ...(failedLike ? { suggestion: criterion.suggestion } : {}),
    ...(failedLike && lessonRef ? { lessonRef } : {}),
  };
}

function evaluateCriterion(ctx: Context, criterion: ChallengeCriterion): CriterionResult {
  const challenge = ctx.challenge;
  const check = criterion.check;

  if (check.type === "validation") {
    return finish(challenge, criterion, {
      status: "passed",
      basis: "structural",
      observed: 0,
      rule: "The design passes Workbench validation with no errors",
      explanation: "The design validated and compiled with no errors.",
      evidence: [{ label: "Validation errors", metric: "validation.errorCount", value: 0, threshold: 0, source: "topology" }],
      componentIds: [],
    });
  }

  if (check.type === "requires-kinds") {
    const wanted = new Set<WorkbenchComponentKind>(check.anyOf);
    const found = ctx.doc.nodes.filter((n) => wanted.has(n.kind) && ctx.reachable.has(n.id));
    const rule = `At least one ${check.anyOf.join(" or ")} component is reachable from the client`;
    const passed = found.length >= 1;
    return finish(challenge, criterion, {
      status: passed ? "passed" : "failed",
      basis: "structural",
      observed: found.length,
      rule,
      explanation: passed
        ? `Found ${found.map((n) => n.label).join(", ")} on the request path.`
        : `No ${check.anyOf.join(" or ")} component is connected into the request path from the client.`,
      evidence: [
        { label: "Reachable components of the required kinds", metric: "topology.requiredKinds", value: found.length, threshold: 1, source: "topology" },
      ],
      componentIds: found.map((n) => n.id),
    });
  }

  if (check.type === "integrity") {
    const guarded = new Set<WorkbenchComponentKind>(INTEGRITY_GUARDED_KINDS);
    const kindOf = new Map(ctx.doc.nodes.map((n) => [n.id, n.kind] as const));
    const masked = ctx.doc.edges.filter((e) => e.optional === true && guarded.has(kindOf.get(e.target) as WorkbenchComponentKind));
    // Branches that bypass storage: a node that sends each request down ONE
    // branch (weighted or first-success routing) must not offer a branch that
    // can never reach storage while another branch does; such a branch
    // "succeeds" without reading or writing any data.
    const storageIds = new Set(ctx.graph.nodes.filter(isStorage).map((n) => n.id));
    const out = new Map<string, string[]>();
    for (const e of ctx.graph.edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
    const reachMemo = new Map<string, boolean>();
    const reachesStorage = (id: string, seen: Set<string> = new Set()): boolean => {
      const memo = reachMemo.get(id);
      if (memo !== undefined) return memo;
      if (storageIds.has(id)) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      const result = (out.get(id) ?? []).some((t) => reachesStorage(t, seen));
      reachMemo.set(id, result);
      return result;
    };
    const bypass = ctx.graph.edges.filter((e) => {
      if (e.mode !== "sync") return false;
      const src = ctx.graph.nodes.find((n) => n.id === e.source);
      if (!src || (src.routing !== "weighted" && src.routing !== "first")) return false;
      return reachesStorage(e.source) && !reachesStorage(e.target);
    });
    const violations = masked.length + bypass.length;
    const passed = violations === 0;
    const describe = (es: readonly { source: string; target: string }[]) =>
      es.map((e) => `${nodeLabel(ctx.graph, e.source)} -> ${nodeLabel(ctx.graph, e.target)}`).join(", ");
    const problems = [
      ...(masked.length > 0 ? [`optional connection(s) ${describe(masked)} let lost writes or reads count as degraded successes`] : []),
      ...(bypass.length > 0 ? [`routing branch(es) ${describe(bypass)} answer requests without ever reaching storage`] : []),
    ];
    return finish(challenge, criterion, {
      status: passed ? "passed" : "failed",
      basis: "structural",
      observed: violations,
      rule: "No optional connection into storage or messaging, and no single-branch route that bypasses storage",
      explanation: passed
        ? "Every call into storage and messaging is mandatory and every routed branch reaches storage, so a lost write or read is reported as a failure."
        : `The simulation cannot tell these apart from correct answers: ${problems.join("; ")}.`,
      evidence: [
        { label: "Optional edges into storage or messaging", metric: "topology.optionalStorageEdges", value: masked.length, threshold: 0, source: "topology" },
        { label: "Routed branches that bypass storage", metric: "topology.storageBypassBranches", value: bypass.length, threshold: 0, source: "topology" },
      ],
      componentIds: [...new Set([...masked, ...bypass].flatMap((e) => [e.source, e.target]))],
    });
  }

  const data = scenarioOf(ctx, check.scenario);
  const scenarioName = `"${data.scenario.label}"`;

  if (data.baseline.status === "truncated" || data.faultRuns.some((f) => f.run.status === "truncated")) {
    const rule =
      check.type === "metric"
        ? `${METRIC_DERIVATIONS[check.metric].label} ${check.op} ${fmt(check.value, METRIC_DERIVATIONS[check.metric].unit)} in ${scenarioName}`
        : `No "${check.rules.join('" or "')}" finding in ${scenarioName}`;
    return finish(challenge, criterion, {
      status: "failed",
      basis: check.type === "metric" ? METRIC_DERIVATIONS[check.metric].basis : "inferred",
      observed: null,
      rule,
      explanation: `The simulation of ${scenarioName} stopped at its safety limit, so the results are incomplete and cannot be scored.`,
      evidence: [{ label: "Simulation status", metric: "run.status", value: "truncated", source: "telemetry" }],
      componentIds: [],
    });
  }

  if (check.type === "no-finding") {
    const rules = new Set(check.rules);
    const hits: Finding[] = data.report.findings.filter((f) => rules.has(f.rule));
    const rule = `No "${check.rules.join('" or "')}" finding in ${scenarioName}`;
    const evidence: Evidence[] = [
      { label: `Findings from ${check.rules.join(" / ")}`, metric: "finding.count", value: hits.length, threshold: 0, source: "telemetry" },
      ...hits.flatMap((f) => f.evidence).slice(0, 6),
    ];
    const ids = [...new Set(hits.flatMap((f) => f.componentIds))];
    return finish(challenge, criterion, {
      status: hits.length === 0 ? "passed" : "failed",
      basis: "inferred",
      observed: hits.length,
      rule,
      explanation:
        hits.length === 0
          ? `Architecture analysis raised no "${check.rules.join('" or "')}" finding.`
          : `Architecture analysis raised: ${hits.map((f) => f.title).join("; ")}.`,
      evidence,
      componentIds: ids,
    });
  }

  // metric
  const derivation = METRIC_DERIVATIONS[check.metric];
  const reading = derivation.read(ctx, data, criterion);
  const source: Evidence["source"] = derivation.basis === "structural" ? "configuration" : "telemetry";
  const scope =
    check.metric === "fault.errorPct" && data.scenario.fault?.kind === "kill-each"
      ? `${scenarioName}, failing each of ${data.scenario.fault.targetKinds.join(" / ")} in turn`
      : `${scenarioName}`;
  const rule = `${derivation.label} ${check.op} ${fmt(check.value, derivation.unit)} in ${scope}`;
  const headline = (value: number | null): Evidence => ({
    label: derivation.label,
    metric: check.metric,
    value,
    ...(derivation.unit ? { unit: derivation.unit } : {}),
    threshold: check.value,
    source,
    ...(reading.componentIds.length === 1 ? { componentId: reading.componentIds[0] as string } : {}),
  });

  if (reading.value === null) {
    const reason = reading.nullReason ?? "the model has no value for this metric";
    if (check.onNull === "unsupported") {
      return finish(challenge, criterion, {
        status: "unsupported",
        basis: "unsupported",
        observed: null,
        rule,
        explanation: `This could not be evaluated: ${reason}.`,
        evidence: [headline(null)],
        componentIds: reading.componentIds,
      });
    }
    return finish(challenge, criterion, {
      status: "failed",
      basis: derivation.basis,
      observed: null,
      rule,
      explanation: `No measurement: ${reason}. A design that lacks this behaviour does not meet "${rule}".`,
      evidence: [headline(null), ...reading.evidence],
      componentIds: reading.componentIds,
    });
  }

  const value = round2(reading.value);
  const passed = compare(value, check.op, check.value);
  return finish(challenge, criterion, {
    status: passed ? "passed" : "failed",
    basis: derivation.basis,
    observed: value,
    rule,
    explanation: passed
      ? `${derivation.label} was ${fmt(value, derivation.unit)}, which meets the limit of ${check.op} ${fmt(check.value, derivation.unit)}.`
      : `${derivation.label} was ${fmt(value, derivation.unit)}; it must be ${check.op} ${fmt(check.value, derivation.unit)}.`,
    evidence: [headline(value), ...reading.evidence],
    componentIds: reading.componentIds,
  });
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function scoreCriteria(results: readonly CriterionResult[]): {
  score: number | null;
  dimensions: DimensionScore[];
} {
  const scorable = results.filter((r) => r.status !== "unsupported");
  const possible = scorable.reduce((s, r) => s + r.weight, 0);
  const earned = scorable.reduce((s, r) => s + r.earned, 0);
  const score = possible > 0 ? Math.round((100 * earned) / possible) : null;
  const order: AssessmentDimension[] = [];
  for (const r of results) if (!order.includes(r.dimension)) order.push(r.dimension);
  const dimensions = order.map((dimension) => {
    const mine = scorable.filter((r) => r.dimension === dimension);
    const dp = mine.reduce((s, r) => s + r.weight, 0);
    const de = mine.reduce((s, r) => s + r.earned, 0);
    return { dimension, earned: de, possible: dp, score: dp > 0 ? Math.round((100 * de) / dp) : null };
  });
  return { score, dimensions };
}

function baseResult(challenge: ChallengeDefinition, fingerprint: string) {
  return {
    assessmentVersion: ASSESSMENT_ENGINE_VERSION,
    challengeId: challenge.id,
    challengeVersion: challenge.version,
    engineVersion: FLOW_ENGINE_VERSION as string,
    intelligenceVersion: INTELLIGENCE_VERSION as string,
    documentFingerprint: fingerprint,
    passScore: challenge.passScore,
  };
}

function invalidResult(
  challenge: ChallengeDefinition,
  fingerprint: string,
  issues: readonly ValidationIssue[]
): AssessmentResult {
  const reason = "design could not be simulated";
  const unsupported: { criterionId: string; reason: string }[] = [];
  const criteria: CriterionResult[] = challenge.criteria.map((criterion) => {
    if (criterion.check.type === "validation") {
      const errors = issues.filter((i) => i.severity === "error");
      return finish(challenge, criterion, {
        status: "failed",
        basis: "structural",
        observed: errors.length,
        rule: "The design passes Workbench validation with no errors",
        explanation: `The design has ${errors.length} validation error(s): ${errors.slice(0, 3).map((i) => i.message).join(" ")}`,
        evidence: [
          { label: "Validation errors", metric: "validation.errorCount", value: errors.length, threshold: 0, source: "topology" },
        ],
        componentIds: [...new Set(errors.flatMap((i) => i.nodeIds ?? []))],
      });
    }
    unsupported.push({ criterionId: criterion.id, reason });
    const lessonRef = criterion.lessonRefIndex !== undefined ? challenge.lessonRefs[criterion.lessonRefIndex] : undefined;
    return {
      criterionId: criterion.id,
      title: criterion.title,
      dimension: criterion.dimension,
      weight: criterion.weight,
      required: criterion.required,
      status: "unsupported" as const,
      basis: "unsupported" as const,
      earned: 0,
      observed: null,
      rule: describeRule(criterion, challenge),
      explanation: `Not evaluated: ${reason}. Fix the validation errors first.`,
      evidence: [],
      componentIds: [],
      suggestion: criterion.suggestion,
      ...(lessonRef ? { lessonRef } : {}),
    };
  });
  return {
    ...baseResult(challenge, fingerprint),
    status: "invalid",
    score: null,
    passed: false,
    dimensions: scoreCriteria(criteria).dimensions.map((d) => ({ ...d, score: null })),
    criteria,
    validationIssues: issues.filter((i) => i.severity !== "info"),
    findings: [],
    warnings: [],
    unsupported,
    runs: [],
  };
}

function describeRule(criterion: ChallengeCriterion, challenge: ChallengeDefinition): string {
  const check = criterion.check;
  if (check.type === "validation") return "The design passes Workbench validation with no errors";
  if (check.type === "requires-kinds") return `At least one ${check.anyOf.join(" or ")} component is reachable from the client`;
  if (check.type === "integrity") return "No optional connection into storage or messaging, and no single-branch route that bypasses storage";
  const name = challenge.scenarios.find((s) => s.id === check.scenario)?.label ?? check.scenario;
  if (check.type === "no-finding") return `No "${check.rules.join('" or "')}" finding in "${name}"`;
  const d = METRIC_DERIVATIONS[check.metric];
  return `${d.label} ${check.op} ${fmt(check.value, d.unit)} in "${name}"`;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function summarize(scenario: ChallengeScenario, run: FlowRunResult, faultTargetId?: string): ScenarioRunSummary {
  return {
    scenarioId: scenario.id,
    ...(faultTargetId !== undefined ? { faultTargetId } : {}),
    fingerprint: run.fingerprint,
    status: run.status,
    simulatedMs: run.simulatedMs,
  };
}

export function assessChallenge(challenge: ChallengeDefinition, document: unknown): AssessmentResult {
  try {
    return assessUnsafe(challenge, document);
  } catch (error) {
    return invalidResult(challenge, fingerprintRaw(document), [
      {
        code: "ASSESSMENT_ERROR",
        severity: "error",
        message: `The design could not be assessed: ${error instanceof Error ? error.message : "unexpected error"}.`,
      },
    ]);
  }
}

function assessUnsafe(challenge: ChallengeDefinition, document: unknown): AssessmentResult {
  const parsed = parseArchitectureDocument(document);
  if (!parsed.ok) {
    return invalidResult(
      challenge,
      fingerprintRaw(document),
      parsed.errors.map((message) => ({ code: "PARSE_ERROR", severity: "error" as const, message }))
    );
  }
  const doc = parsed.doc;
  const fingerprint = fingerprintDocument(doc);
  const report = validateArchitecture(doc);
  if (!report.canSimulate) return invalidResult(challenge, fingerprint, report.issues);
  const compiled = compileFlowGraph(doc);
  if (!compiled.ok) {
    return invalidResult(
      challenge,
      fingerprint,
      compiled.reasons.map((message) => ({ code: "COMPILE_ERROR", severity: "error" as const, message }))
    );
  }
  const graph = compiled.graph;
  const reachable = reachableFromClient(doc);

  const warnings: string[] = [];
  const primary = challenge.scenarios[0] as ChallengeScenario;
  const client = doc.nodes.find((n) => n.kind === "ClientCluster");
  if (client) {
    const rps = resolveConfigValue("ClientCluster", client.config, "rps");
    const readPct = resolveConfigValue("ClientCluster", client.config, "readRatioPct");
    if (rps !== undefined && rps !== primary.rps) {
      warnings.push(
        `The Client Cluster rate (${rps} req/s) differs from the challenge workload (${primary.rps} req/s). Assessment always uses the challenge workload.`
      );
    }
    if (readPct !== undefined && Math.round(readPct) !== Math.round(primary.readRatio * 100)) {
      warnings.push(
        `The Client Cluster read ratio (${readPct}%) differs from the challenge workload (${Math.round(primary.readRatio * 100)}%). Assessment always uses the challenge workload.`
      );
    }
  }
  for (const note of compiled.notes) if (note.includes("Only the first Client Cluster")) warnings.push(note);

  const scenarios = new Map<string, ScenarioData>();
  const runs: ScenarioRunSummary[] = [];
  for (const scenario of challenge.scenarios) {
    const data = runScenario(scenario, graph, reachable, warnings);
    scenarios.set(scenario.id, data);
    runs.push(summarize(scenario, data.baseline));
    for (const fr of data.faultRuns) runs.push(summarize(scenario, fr.run, fr.targetId));
    if (data.baseline.status === "truncated" || data.faultRuns.some((f) => f.run.status === "truncated")) {
      warnings.push(`Scenario "${scenario.label}" hit the simulation safety limit; criteria depending on it cannot be scored.`);
    }
  }

  const ctx: Context = { challenge, doc, graph, reachable, scenarios };
  const results = challenge.criteria.map((criterion) => evaluateCriterion(ctx, criterion));
  const { score, dimensions } = scoreCriteria(results);
  const allRequiredPassed = results.every((r) => !r.required || r.status === "passed");
  const passed = score !== null && score >= challenge.passScore && allRequiredPassed;
  const unsupported = results
    .filter((r) => r.status === "unsupported")
    .map((r) => ({ criterionId: r.criterionId, reason: r.explanation }));

  return {
    ...baseResult(challenge, fingerprint),
    status: "assessed",
    score,
    passed,
    dimensions,
    criteria: results,
    validationIssues: report.issues.filter((i) => i.severity !== "info"),
    findings: (scenarios.get(primary.id) as ScenarioData).report.findings,
    warnings,
    unsupported,
    runs,
  };
}
