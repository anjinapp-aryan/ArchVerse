import { z } from "zod";
import type { Evidence, Finding } from "@/engine/workbench/intelligence/intelligenceTypes";
import type { ValidationIssue, WorkbenchComponentKind, WorkbenchConfigKey } from "@/engine/workbench/workbenchTypes";
import { WORKBENCH_COMPONENT_KINDS, WORKBENCH_CONFIG_KEYS, WORKBENCH_ID_PATTERN } from "@/engine/workbench/workbenchTypes";

/**
 * Phase 14 — Architecture challenges and deterministic assessment contracts.
 *
 * A challenge is declarative data. The assessment is a pure function of
 * (challenge definition, submitted ArchitectureDocument): it validates and
 * compiles the document with the Workbench pipeline, runs the Phase 13 flow
 * engine under the challenge's own fixed workload (never the learner's client
 * settings), runs the Phase 13 intelligence rules, and scores declarative,
 * versioned criteria. No LLM, no wall clock, no Math.random.
 *
 * Pure TypeScript + Zod; no React, DOM or Three.js.
 */

/** Bump when criterion evaluation semantics change (attempts record it). */
export const ASSESSMENT_ENGINE_VERSION = "assess-1.0.0" as const;

/** Server-side cost guard for one assessment. */
export const CHALLENGE_LIMITS = Object.freeze({
  maxScenarios: 3,
  /**
   * Max fault sub-runs a "kill-each" scenario may expand to. A design with more
   * matching components cannot be credited for resilience (fail-closed), so the
   * cap can never be used to hide an untested single point of failure.
   */
  maxFaultTargets: 12,
  maxScenarioDurationMs: 30_000,
  maxScenarioRps: 400,
  maxCriteria: 12,
  maxHints: 6,
  /** Stored attempt history per learner and challenge; the oldest are pruned. */
  maxAttemptsPerChallenge: 50,
});

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

export const CHALLENGE_DIFFICULTIES = ["foundation", "intermediate", "advanced"] as const;
export type ChallengeDifficulty = (typeof CHALLENGE_DIFFICULTIES)[number];

/** Only dimensions a criterion can actually evidence. */
export const ASSESSMENT_DIMENSIONS = [
  "correctness",
  "performance",
  "scalability",
  "availability",
  "efficiency",
  "async-design",
] as const;
export type AssessmentDimension = (typeof ASSESSMENT_DIMENSIONS)[number];

/**
 * Closed metric vocabulary. Each id has exactly one documented derivation in
 * the evaluator (see assessChallenge.ts `METRIC_DERIVATIONS`).
 *
 * - arch.errorPct            whole-run failed / settled * 100 (measured)
 * - arch.p95Ms / arch.p99Ms  whole-run end-to-end latency of successful requests (measured)
 * - arch.successRatio        completed / offered (measured, 0..1)
 * - arch.peakUtilization     highest component utilization 0..1 (measured)
 * - storage.readRps          reads served by all storage nodes (database / replica-set / shard-ring) per simulated second (measured)
 * - storage.primaryReadRps   reads served by primary pools only (replica and shard pools excluded) per second (measured)
 * - storage.writeCoverage    writes applied at storage primaries / client write requests offered (measured, 0..1)
 * - cache.hitRatePct         hits / lookups over all caches * 100; null when no lookups (measured)
 * - messaging.ackRatio       acked / published over all brokers & queues (measured, 0..1); null when nothing published
 * - messaging.endLag         consumer-group lag summed at run end (measured)
 * - messaging.deadLettered   dead-lettered messages over all groups (measured)
 * - fault.errorPct           failed / settled * 100 inside the fault window, worst sub-run (measured)
 * - topology.capacitySlots   sum over non-client nodes of instances x concurrency (structural)
 */
export const CHALLENGE_METRICS = [
  "arch.errorPct",
  "arch.p95Ms",
  "arch.p99Ms",
  "arch.successRatio",
  "arch.peakUtilization",
  "storage.readRps",
  "storage.primaryReadRps",
  "storage.writeCoverage",
  "cache.hitRatePct",
  "messaging.ackRatio",
  "messaging.endLag",
  "messaging.deadLettered",
  "fault.errorPct",
  "topology.capacitySlots",
] as const;
export type ChallengeMetric = (typeof CHALLENGE_METRICS)[number];

const IdSchema = z.string().regex(WORKBENCH_ID_PATTERN);
const ComponentKindSchema = z.enum(WORKBENCH_COMPONENT_KINDS);

export const LessonRefSchema = z
  .object({
    pathId: z.string().min(1).max(80),
    courseId: z.string().min(1).max(80),
    lessonId: z.string().min(1).max(80),
    /** Why this lesson prepares for / explains this challenge (shown to the learner). */
    why: z.string().min(1).max(240),
  })
  .strict();
export type LessonRef = z.infer<typeof LessonRefSchema>;

/**
 * Fault injected in a scenario. Targets are selected by component kind, not by
 * id, because the learner may rename or add nodes. "kill-each" expands to one
 * sub-run per matching client-reachable node; the worst sub-run is the
 * scenario's fault result. More matches than maxFaultTargets fails the check.
 */
export const ScenarioFaultSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("kill-each"),
      targetKinds: z.array(ComponentKindSchema).min(1),
      startMs: z.number().int().min(0),
      durationMs: z.number().int().min(500),
    })
    .strict(),
  z
    .object({
      kind: z.literal("traffic-spike"),
      startMs: z.number().int().min(0),
      durationMs: z.number().int().min(500),
      multiplier: z.number().min(1).max(10),
    })
    .strict(),
]);
export type ScenarioFault = z.infer<typeof ScenarioFaultSchema>;

/** Fixed workload; the learner's ClientCluster rps / read ratio are ignored for assessment. */
export const ChallengeScenarioSchema = z
  .object({
    id: IdSchema,
    label: z.string().min(1).max(80),
    rps: z.number().min(1).max(CHALLENGE_LIMITS.maxScenarioRps),
    durationMs: z.number().int().min(2_000).max(CHALLENGE_LIMITS.maxScenarioDurationMs),
    readRatio: z.number().min(0).max(1),
    seed: z.number().int().min(0).max(2_147_483_647),
    keySpace: z.number().int().min(1).optional(),
    zipfSkew: z.number().min(0).max(3).optional(),
    fault: ScenarioFaultSchema.optional(),
  })
  .strict();
export type ChallengeScenario = z.infer<typeof ChallengeScenarioSchema>;

/**
 * Declarative criterion checks. Points are never awarded for a component's
 * presence: "metric" checks measured behaviour, "no-finding" requires that an
 * intelligence rule does not fire, "requires-kinds" is a structural gate that
 * can only fail (weight must be 0 and required=true), "validation" requires a
 * clean Workbench validation.
 */
export const CriterionCheckSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("validation") }).strict(),
  z
    .object({
      type: z.literal("metric"),
      scenario: IdSchema,
      metric: z.enum(CHALLENGE_METRICS),
      op: z.enum(["<=", ">="]),
      value: z.number().finite(),
      /** What a null metric means: the design lacks the measured behaviour (fail) or the model cannot say (unsupported). */
      onNull: z.enum(["fail", "unsupported"]).default("fail"),
    })
    .strict(),
  z
    .object({
      type: z.literal("no-finding"),
      scenario: IdSchema,
      /** Intelligence rule ids (Finding.rule), e.g. "spof-database", "saturation". */
      rules: z.array(z.string().min(1).max(60)).min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("requires-kinds"),
      /** At least one node of any of these kinds must be reachable from the client. */
      anyOf: z.array(ComponentKindSchema).min(1),
    })
    .strict(),
  /**
   * Structural integrity gate (weight 0, required): no connection into a
   * storage or messaging component is marked optional. An optional edge turns
   * a failed or skipped write/read into a "degraded success", which the flow
   * telemetry cannot distinguish from a correct answer.
   */
  z.object({ type: z.literal("integrity") }).strict(),
]);
export type CriterionCheck = z.infer<typeof CriterionCheckSchema>;

export const ChallengeCriterionSchema = z
  .object({
    id: IdSchema,
    title: z.string().min(1).max(120),
    dimension: z.enum(ASSESSMENT_DIMENSIONS),
    /** Points when passed. 0 for pure gates. */
    weight: z.number().int().min(0).max(40),
    /** A failed required criterion fails the challenge regardless of score. */
    required: z.boolean().default(false),
    check: CriterionCheckSchema,
    /** Shown on failure: concrete, design-specific direction. */
    suggestion: z.string().min(1).max(300),
    /** Index into the challenge's lessonRefs for "next step" links. */
    lessonRefIndex: z.number().int().min(0).optional(),
  })
  .strict();
export type ChallengeCriterion = z.infer<typeof ChallengeCriterionSchema>;

export const StarterOverrideSchema = z
  .object({
    nodeId: IdSchema,
    key: z.enum(WORKBENCH_CONFIG_KEYS),
    value: z.number().finite(),
  })
  .strict();

export const ChallengeDefinitionSchema = z
  .object({
    id: IdSchema,
    /** Bump when criteria/scenarios change; attempts record the version they were scored against. */
    version: z.number().int().min(1),
    order: z.number().int().min(1),
    title: z.string().min(1).max(100),
    summary: z.string().min(1).max(240),
    objective: z.string().min(1).max(400),
    difficulty: z.enum(CHALLENGE_DIFFICULTIES),
    estimatedMinutes: z.number().int().min(5).max(120),
    scenario: z.string().min(1).max(1200),
    requirements: z.array(z.string().min(1).max(240)).min(1).max(8),
    constraints: z.array(z.string().min(1).max(240)).max(8),
    /** Expected design properties (what a good answer exhibits), not a solution. */
    expectedProperties: z.array(z.string().min(1).max(240)).min(1).max(8),
    hints: z.array(z.string().min(1).max(300)).max(CHALLENGE_LIMITS.maxHints),
    starter: z
      .object({
        templateId: z.string().min(1).max(64),
        name: z.string().min(1).max(80),
        overrides: z.array(StarterOverrideSchema).max(20).default([]),
      })
      .strict(),
    scenarios: z.array(ChallengeScenarioSchema).min(1).max(CHALLENGE_LIMITS.maxScenarios),
    criteria: z.array(ChallengeCriterionSchema).min(1).max(CHALLENGE_LIMITS.maxCriteria),
    /** Completed when passed: score >= passScore and every required criterion passed. */
    passScore: z.number().int().min(1).max(100),
    lessonRefs: z.array(LessonRefSchema).min(1).max(4),
    prerequisites: z.array(IdSchema).max(4).default([]),
  })
  .strict();
export type ChallengeDefinition = z.infer<typeof ChallengeDefinitionSchema>;
/** Authoring shape: defaults (criterion `required`, starter `overrides`, `prerequisites`) may be omitted. */
export type ChallengeDefinitionInput = z.input<typeof ChallengeDefinitionSchema>;

export interface ChallengeSummary {
  readonly id: string;
  readonly version: number;
  readonly order: number;
  readonly title: string;
  readonly summary: string;
  readonly difficulty: ChallengeDifficulty;
  readonly estimatedMinutes: number;
  readonly lessonRefs: readonly LessonRef[];
  readonly prerequisites: readonly string[];
}

// ---------------------------------------------------------------------------
// Assessment result
// ---------------------------------------------------------------------------

/**
 * - measured: read from flow-engine telemetry.
 * - structural: read from the document topology / configuration.
 * - inferred: an intelligence rule over measured values and topology.
 * - unsupported: the model cannot evaluate it for this design (excluded from the score).
 */
export type AssessmentBasis = "measured" | "structural" | "inferred" | "unsupported";

export type CriterionStatus = "passed" | "failed" | "unsupported";

export interface CriterionResult {
  readonly criterionId: string;
  readonly title: string;
  readonly dimension: AssessmentDimension;
  readonly weight: number;
  readonly required: boolean;
  readonly status: CriterionStatus;
  readonly basis: AssessmentBasis;
  /** Points earned (weight when passed, else 0). */
  readonly earned: number;
  /** The observed value the rule compared (null when not measurable). */
  readonly observed: number | string | null;
  /** Human-readable rule, e.g. "p95 latency <= 120 ms in scenario Peak". */
  readonly rule: string;
  /** One-sentence explanation of why it passed / failed, quoting the evidence. */
  readonly explanation: string;
  readonly evidence: readonly Evidence[];
  readonly componentIds: readonly string[];
  /** Present only when failed or unsupported. */
  readonly suggestion?: string;
  readonly lessonRef?: LessonRef;
}

export interface DimensionScore {
  readonly dimension: AssessmentDimension;
  readonly earned: number;
  readonly possible: number;
  /** round(earned / possible * 100); null when every criterion in it is unsupported. */
  readonly score: number | null;
}

export interface ScenarioRunSummary {
  readonly scenarioId: string;
  /** Fault target node id for kill-each sub-runs. */
  readonly faultTargetId?: string;
  readonly fingerprint: string;
  readonly status: "complete" | "truncated";
  readonly simulatedMs: number;
}

export interface AssessmentResult {
  readonly assessmentVersion: typeof ASSESSMENT_ENGINE_VERSION;
  readonly challengeId: string;
  readonly challengeVersion: number;
  readonly engineVersion: string;
  readonly intelligenceVersion: string;
  /** Hash of the canonical document (timestamps and presentation excluded). */
  readonly documentFingerprint: string;
  /** "invalid": the document failed validation/compilation; no score is given. */
  readonly status: "assessed" | "invalid";
  /** 0..100 integer; null when invalid or nothing scorable. */
  readonly score: number | null;
  readonly passed: boolean;
  readonly passScore: number;
  readonly dimensions: readonly DimensionScore[];
  readonly criteria: readonly CriterionResult[];
  /** Validation errors when invalid (and warnings otherwise). */
  readonly validationIssues: readonly ValidationIssue[];
  /** Intelligence findings from the primary (first) scenario, for feedback. */
  readonly findings: readonly Finding[];
  /** Non-scoring warnings: truncated runs, capped fault targets, ignored learner workload, ... */
  readonly warnings: readonly string[];
  readonly unsupported: readonly { readonly criterionId: string; readonly reason: string }[];
  readonly runs: readonly ScenarioRunSummary[];
}

/** Pure entry point, implemented in assessChallenge.ts. */
export type AssessChallenge = (challenge: ChallengeDefinition, document: unknown) => AssessmentResult;

// ---------------------------------------------------------------------------
// Progress (persisted per learner; server-computed)
// ---------------------------------------------------------------------------

export type ChallengeStatus = "not-started" | "in-progress" | "completed";

export interface ChallengeAttemptSummary {
  readonly attemptId: string;
  readonly challengeId: string;
  readonly challengeVersion: number;
  readonly assessmentVersion: string;
  readonly score: number | null;
  readonly passed: boolean;
  readonly status: AssessmentResult["status"];
  readonly documentFingerprint: string;
  readonly createdAtIso: string;
}

export interface ChallengeAttemptDetail extends ChallengeAttemptSummary {
  readonly result: AssessmentResult;
  /** The submitted document, so the learner can reopen and retry from it. */
  readonly document: unknown;
}

export interface ChallengeProgress {
  readonly challengeId: string;
  readonly status: ChallengeStatus;
  readonly bestScore: number | null;
  readonly attemptCount: number;
  readonly startedAtIso: string | null;
  readonly completedAtIso: string | null;
  readonly lastAttemptAtIso: string | null;
}

export interface ChallengeProgressOverview {
  readonly challenges: readonly ChallengeProgress[];
  /** Lesson-path progress: challenges completed out of those linked to the path. */
  readonly byPath: readonly { readonly pathId: string; readonly completed: number; readonly total: number }[];
  readonly objectivesCompleted: readonly string[];
  readonly recommendedNextChallengeId: string | null;
}

/**
 * HTTP API (anonymous learners allowed, same cookie rules as Workbench):
 *   GET  /api/challenges/progress                          -> { progress: ChallengeProgressOverview }
 *   POST /api/challenges/:challengeId/start                -> { progress: ChallengeProgress }
 *   GET  /api/challenges/:challengeId/attempts             -> { attempts: ChallengeAttemptSummary[]; progress: ChallengeProgress }
 *   POST /api/challenges/:challengeId/attempts { document } -> { attempt: ChallengeAttemptDetail; progress: ChallengeProgress }
 *        (server recomputes the assessment; a client-sent score is never trusted)
 *   GET  /api/challenges/:challengeId/attempts/:attemptId  -> { attempt: ChallengeAttemptDetail }
 */
export type ChallengeApiContract = never;

export type { WorkbenchComponentKind, WorkbenchConfigKey };
