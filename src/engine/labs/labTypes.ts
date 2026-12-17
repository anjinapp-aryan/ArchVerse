import type { LessonKnowledgeCheck } from "@/engine/lessons/lessonTypes";
import type { SchematicFrame } from "@/engine/schematic/schematicTypes";

/**
 * Phase 11 declarative Interactive Simulation Lab framework.
 *
 * A `LabDefinition` is pure data (validated by Zod). It names a deterministic
 * `LabKernel` by id; the kernel owns the simulation model. The runtime replays
 * the kernel tick-by-tick from a fixed seed, so the same (definition, input,
 * time) always yields the same snapshot, metrics and event order.
 *
 * Control/trigger shapes are structural supersets of the Phase 1
 * `LessonLiveControl` / `LessonChaosTrigger`, so one control deck renders both.
 */

export type LabParameterKind = "range" | "toggle" | "select";

export interface LabSelectOption {
  readonly value: number;
  readonly label: string;
}

export interface LabParameterDef {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly defaultValue: number;
  /** Default "range". Toggle = 0/1. Select = one of `options[].value`. */
  readonly kind?: LabParameterKind;
  readonly options?: readonly LabSelectOption[];
  readonly description?: string;
}

export interface LabChaosDef {
  readonly id: string;
  readonly label: string;
  readonly severity: "warning" | "critical";
  /** Kernel-specific action id (validated against kernel.chaosActions). */
  readonly actionId: string;
  readonly durationMs: number;
  /** UI cooldown before the trigger can fire again (default = durationMs). */
  readonly cooldownMs?: number;
  readonly targetId?: string;
  readonly magnitude?: number;
  readonly description?: string;
}

export interface LabMetricDef {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly betterWhen: "lower" | "higher";
  /** Show as sparkline in telemetry. */
  readonly sparkline?: boolean;
}

export interface LabExperimentSetup {
  readonly parameters?: Readonly<Record<string, number>>;
  readonly chaos?: readonly { readonly chaosId: string; readonly atMs: number }[];
}

export interface LabGuidedExperiment {
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly expectedOutcome: string;
  readonly highlightControlId?: string;
  /** Optional preset applied by "Run this experiment"; compared against baseline. */
  readonly setup?: LabExperimentSetup;
  /** Metric ids the learner should compare. */
  readonly watchMetricIds?: readonly string[];
}

export interface LabExplanation {
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

export interface LabSweepDef {
  readonly parameterId: string;
  readonly values: readonly number[];
  readonly metricIds: readonly string[];
}

export interface LabDefinition {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly summary: string;
  readonly kernelId: string;
  readonly seed: number;
  readonly durationMs: number;
  readonly tickMs: number;
  /** Max retained telemetry samples (bounded history). Default 240. */
  readonly historyLimit: number;
  readonly parameters: readonly LabParameterDef[];
  readonly chaosTriggers: readonly LabChaosDef[];
  readonly metrics: readonly LabMetricDef[];
  readonly guidedExperiments: readonly LabGuidedExperiment[];
  readonly explanations: readonly LabExplanation[];
  readonly knowledgeChecks: readonly LessonKnowledgeCheck[];
  readonly sweeps: readonly LabSweepDef[];
  readonly learningObjectives: readonly string[];
}

/** A chaos trigger instance placed on the timeline. */
export interface LabChaosInjection {
  /** Unique per run, e.g. `flush#1`. */
  readonly id: string;
  readonly actionId: string;
  readonly atMs: number;
  readonly durationMs: number;
  readonly targetId?: string;
  readonly magnitude?: number;
}

export interface LabRunInput {
  readonly seed: number;
  readonly durationMs: number;
  readonly tickMs: number;
  /** Fully-resolved parameter values (defaults merged). */
  readonly parameters: Readonly<Record<string, number>>;
  readonly chaos: readonly LabChaosInjection[];
}

export interface LabEvent {
  readonly seq: number;
  readonly timeMs: number;
  readonly type: string;
  readonly message: string;
  readonly severity: "info" | "warning" | "critical";
}

export interface LabSnapshot<TDetail = unknown> {
  readonly timeMs: number;
  readonly tickIndex: number;
  /** Keyed by LabMetricDef.id. Must be finite numbers. */
  readonly metrics: Readonly<Record<string, number>>;
  readonly schematic: SchematicFrame;
  /** Most recent events (kernel-bounded), chronological. */
  readonly recentEvents: readonly LabEvent[];
  /** Kernel-specific structured detail (cache contents, wait-for graph...). */
  readonly detail: TDetail;
}

/**
 * Deterministic simulation kernel. `step` MUST be pure: it returns a new
 * state and never mutates its input (structural sharing is fine), never reads
 * time/randomness except through the seeded PRNG carried in state.
 */
export interface LabKernel<TState = unknown, TDetail = unknown> {
  readonly id: string;
  readonly parameterIds: readonly string[];
  readonly chaosActions: readonly string[];
  readonly metricIds: readonly string[];
  init(input: LabRunInput): TState;
  step(state: TState, tickIndex: number, timeMs: number, input: LabRunInput): TState;
  snapshot(state: TState, tickIndex: number, timeMs: number, input: LabRunInput): LabSnapshot<TDetail>;
}

export interface LabTelemetryPoint {
  readonly timeMs: number;
  readonly metrics: Readonly<Record<string, number>>;
}

export interface LabMetricComparison {
  readonly metricId: string;
  readonly baseline: number;
  readonly experiment: number;
  readonly delta: number;
  /** "improved" respects LabMetricDef.betterWhen. */
  readonly verdict: "improved" | "regressed" | "unchanged";
}

export interface LabSweepPoint {
  readonly value: number;
  readonly metrics: Readonly<Record<string, number>>;
}
