/**
 * Phase 13 — Architecture Intelligence contracts (deterministic, rule-based;
 * no LLM). Every finding traces to measured telemetry, topology or explicit
 * configuration. Pure TypeScript.
 */

export const INTELLIGENCE_VERSION = "intel-1.0.0" as const;

/**
 * - measured: read directly from simulation telemetry.
 * - inferred: rule applied to measured values / topology.
 * - projected: estimate extrapolated from measured values (e.g. capacity at 2x load).
 * - unsupported: the model cannot answer this; shown so the learner knows.
 */
export type EvidenceBasis = "measured" | "inferred" | "projected" | "unsupported";

export type FindingSeverity = "critical" | "warning" | "info";

export type FindingCategory =
  | "bottleneck"
  | "capacity"
  | "single-point-of-failure"
  | "cache"
  | "database"
  | "messaging"
  | "latency"
  | "reliability";

export interface Evidence {
  /** Human label, e.g. "Utilization". */
  readonly label: string;
  /** Stable metric key, e.g. "component.utilization". */
  readonly metric: string;
  readonly value: number | string | null;
  readonly unit?: string;
  /** Threshold the rule compared against, when applicable. */
  readonly threshold?: number;
  readonly source: "telemetry" | "topology" | "configuration";
  readonly componentId?: string;
  readonly edgeId?: string;
}

export interface Recommendation {
  /** Imperative action, e.g. "Increase Workers per instance on Orders from 8 to 16". */
  readonly action: string;
  /** Expected direction of improvement, e.g. "Lower p95 latency and queue depth". */
  readonly expectedEffect: string;
  readonly assumptions: readonly string[];
  /** Relative resource cost (never currency). */
  readonly relativeCost: "none" | "low" | "medium" | "high";
}

export interface Finding {
  /** Deterministic id: `${rule}:${primary component or edge id}`. */
  readonly id: string;
  readonly rule: string;
  readonly category: FindingCategory;
  readonly severity: FindingSeverity;
  readonly basis: EvidenceBasis;
  readonly title: string;
  /** Why it matters, one or two sentences. */
  readonly why: string;
  readonly evidence: readonly Evidence[];
  readonly componentIds: readonly string[];
  readonly edgeIds: readonly string[];
  readonly recommendation?: Recommendation;
  readonly limitations: readonly string[];
}

export interface CapacityRow {
  readonly componentId: string;
  readonly label: string;
  /** Measured arrivals per second over the run. */
  readonly offeredRps: number;
  /** Measured mean utilization (0..1). */
  readonly utilization: number | null;
  /** slots * 1000 / measured mean service ms; null when not measurable. */
  readonly estimatedCapacityRps: number | null;
  /** (capacity - offered) / capacity * 100; null when capacity unknown. */
  readonly headroomPct: number | null;
  /** capacity / offered: load multiplier at which the component saturates. */
  readonly saturationMultiplier: number | null;
  readonly queueGrowthRisk: "none" | "low" | "high" | "saturated";
  readonly basis: EvidenceBasis;
}

export interface CriticalPath {
  /** Node ids from client to the slowest leaf along successful sync spans. */
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
  /** Mean latency contribution per node along the path (ms). */
  readonly contributionsMs: Readonly<Record<string, number>>;
}

export interface TradeOff {
  readonly id: string;
  readonly title: string;
  /** Option A vs B description with the measured/projected direction for each. */
  readonly options: readonly { readonly label: string; readonly effect: string; readonly relativeCost: Recommendation["relativeCost"] }[];
  readonly basis: EvidenceBasis;
  readonly componentIds: readonly string[];
}

export interface AnalysisReport {
  readonly version: typeof INTELLIGENCE_VERSION;
  /** Sorted: severity (critical first), then category, then id. */
  readonly findings: readonly Finding[];
  readonly capacity: readonly CapacityRow[];
  readonly criticalPath: CriticalPath | null;
  readonly tradeOffs: readonly TradeOff[];
  /** Analyses the model cannot perform for this architecture, with reasons. */
  readonly unsupported: readonly { readonly analysis: string; readonly reason: string }[];
  readonly counts: Readonly<Record<FindingSeverity, number>>;
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

export type ComparisonVerdict = "improved" | "regressed" | "unchanged" | "not-comparable";

export interface MetricComparison {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly baseline: number | null;
  readonly variant: number | null;
  /** variant - baseline; null when either side is null. */
  readonly delta: number | null;
  /** delta / |baseline| * 100; null when baseline is 0/null. */
  readonly deltaPct: number | null;
  readonly betterIsLower: boolean;
  /** Changes within the noise tolerance are "unchanged". */
  readonly verdict: ComparisonVerdict;
  readonly componentId?: string;
}

export interface ComparisonFairness {
  readonly sameSeed: boolean;
  readonly sameWorkload: boolean;
  readonly sameFaults: boolean;
  readonly sameEngineVersion: boolean;
  /** Both runs completed (neither hit a safety limit) and simulated the same span. */
  readonly sameCoverage: boolean;
  /** True only when all of the above hold. */
  readonly fair: boolean;
  readonly notes: readonly string[];
}

export interface ComparisonResult {
  readonly fairness: ComparisonFairness;
  readonly architecture: readonly MetricComparison[];
  /** Components present in both (matched by id). */
  readonly components: readonly MetricComparison[];
  readonly addedComponentIds: readonly string[];
  readonly removedComponentIds: readonly string[];
  readonly findings: {
    readonly resolved: readonly Finding[];
    readonly introduced: readonly Finding[];
    readonly persisting: readonly Finding[];
  };
  /** One-line, evidence-based verdict; never claims an improvement the numbers do not show. */
  readonly headline: string;
  readonly overall: ComparisonVerdict | "mixed";
}

/**
 * Signatures (implemented in analyzeArchitecture.ts / compareRuns.ts):
 *   analyzeArchitecture(graph: ExecutionGraph, run: FlowRunResult): AnalysisReport
 *   compareRuns(input: {
 *     baseline: { graph: ExecutionGraph; run: FlowRunResult; report: AnalysisReport };
 *     variant:  { graph: ExecutionGraph; run: FlowRunResult; report: AnalysisReport };
 *   }): ComparisonResult
 */
