import { z } from "zod";
import { ArchitectureDocumentSchema } from "../workbenchTypes";

/**
 * Phase 13 — reproducible experiment records (versioned, Zod-validated at
 * every untrusted boundary). An experiment stores the INPUTS needed to
 * replay deterministically (architecture snapshots, workload, seed, faults,
 * engine version) plus a small result summary for listing. Full telemetry is
 * never persisted: it is reconstructed by replay.
 */

export const EXPERIMENT_SCHEMA_VERSION = 1 as const;

export const EXPERIMENT_LIMITS = Object.freeze({
  maxNameLength: 80,
  maxNotesLength: 1_000,
  maxFaults: 20,
  /** Serialized record cap (two documents of up to 256 KiB + metadata). */
  maxRecordBytes: 600 * 1024,
  maxPerLearner: 50,
});

export const FlowWorkloadSchema = z
  .object({
    rps: z.number().finite().min(1).max(2_000),
    durationMs: z.number().int().min(1_000).max(120_000),
    seed: z.number().int().min(0).max(2_147_483_647),
    readRatio: z.number().finite().min(0).max(1),
    keySpace: z.number().int().min(1).max(1_000_000),
    zipfSkew: z.number().finite().min(0).max(3),
    arrival: z.enum(["poisson", "uniform"]),
  })
  .strict();

const FaultBase = {
  id: z.string().min(1).max(80),
  startMs: z.number().finite().min(0).max(120_000),
};
const Windowed = { durationMs: z.number().finite().min(1).max(120_000) };
const Target = { targetId: z.string().min(1).max(64) };

export const FlowFaultSchema = z.discriminatedUnion("kind", [
  z.object({ ...FaultBase, ...Windowed, ...Target, kind: z.literal("kill-node") }).strict(),
  z
    .object({ ...FaultBase, ...Windowed, ...Target, kind: z.literal("latency"), multiplier: z.number().finite().min(1).max(100) })
    .strict(),
  z.object({ ...FaultBase, ...Windowed, ...Target, kind: z.literal("sever-edge") }).strict(),
  z
    .object({ ...FaultBase, ...Windowed, kind: z.literal("traffic-spike"), multiplier: z.number().finite().min(1).max(20) })
    .strict(),
  z.object({ ...FaultBase, ...Target, kind: z.literal("cache-flush") }).strict(),
]);

/** Small, listing-friendly summary of a run (recomputed on replay and compared). */
export const ExperimentRunSummarySchema = z
  .object({
    fingerprint: z.string().min(1).max(128),
    throughputRps: z.number().finite(),
    p95Ms: z.number().finite().nullable(),
    errorPct: z.number().finite().nullable(),
    findings: z.number().int().min(0),
    criticalFindings: z.number().int().min(0),
  })
  .strict();

export const ExperimentRecordSchema = z
  .object({
    schemaVersion: z.literal(EXPERIMENT_SCHEMA_VERSION),
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    name: z.string().trim().min(1).max(EXPERIMENT_LIMITS.maxNameLength),
    notes: z.string().max(EXPERIMENT_LIMITS.maxNotesLength),
    /** Flow engine version the summaries were produced with. */
    engineVersion: z.string().min(1).max(40),
    workload: FlowWorkloadSchema,
    faults: z.array(FlowFaultSchema).max(EXPERIMENT_LIMITS.maxFaults),
    baseline: ArchitectureDocumentSchema,
    /** Optional modified architecture compared against the baseline with the same workload/seed/faults. */
    variant: ArchitectureDocumentSchema.optional(),
    baselineSummary: ExperimentRunSummarySchema,
    variantSummary: ExperimentRunSummarySchema.optional(),
    createdAt: z.string().min(1).max(40),
    updatedAt: z.string().min(1).max(40),
  })
  .strict();

export type ExperimentRecord = z.infer<typeof ExperimentRecordSchema>;
export type ExperimentRunSummary = z.infer<typeof ExperimentRunSummarySchema>;

export interface ExperimentListItem {
  readonly id: string;
  readonly name: string;
  readonly baselineName: string;
  readonly hasVariant: boolean;
  readonly engineVersion: string;
  readonly seed: number;
  readonly updatedAt: string;
  readonly baselineSummary: ExperimentRunSummary;
  readonly variantSummary?: ExperimentRunSummary;
}

/**
 * Replay verdict when reopening: "reproduced" when the replayed fingerprint
 * equals the stored one; "engine-changed" when engineVersion differs (results
 * may legitimately differ); "diverged" otherwise (a bug).
 */
export type ReplayVerdict = "reproduced" | "engine-changed" | "diverged";
