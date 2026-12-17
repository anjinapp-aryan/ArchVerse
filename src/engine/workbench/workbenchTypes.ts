import { z } from "zod";
import type { PrimitiveType } from "@/engine/primitives/primitiveTypes";

/**
 * Phase 12 Architecture Workbench: the one canonical, versioned architecture
 * definition. Pure TypeScript + Zod; no React, DOM or Three.js.
 *
 * Canvas positions are presentation-only and never influence simulation.
 * Derived metrics are never stored here.
 */

export const WORKBENCH_SCHEMA_VERSION = 1 as const;

/** Hard limits applied at every untrusted boundary (import, API, persistence). */
export const WORKBENCH_LIMITS = Object.freeze({
  maxNodes: 60,
  maxEdges: 120,
  maxNameLength: 80,
  maxDescriptionLength: 500,
  maxLabelLength: 60,
  /** Raw import / request body size cap in bytes. */
  maxDocumentBytes: 256 * 1024,
  maxCoordinate: 100_000,
});

/** Reuses the Phase 4 infrastructure primitive identifiers verbatim. */
export const WORKBENCH_COMPONENT_KINDS = [
  "ClientCluster",
  "DNSResolver",
  "CDNEdge",
  "APIGateway",
  "LoadBalancer",
  "ServiceDiscovery",
  "ServiceNode",
  "WorkerPool",
  "CacheNode",
  "CacheCluster",
  "MessageBroker",
  "QueueNode",
  "DatabaseNode",
  "ShardRing",
  "ReplicaSet",
] as const satisfies readonly PrimitiveType[];

export type WorkbenchComponentKind = (typeof WORKBENCH_COMPONENT_KINDS)[number];

/** Config keys shared across component kinds; each kind exposes a subset (see componentCatalog). */
export const WORKBENCH_CONFIG_KEYS = [
  "rps",
  "processingMs",
  "concurrency",
  "instances",
  "queueCapacity",
  "timeoutMs",
  "cacheCapacity",
  "cacheTtlMs",
  // Phase 13 (additive, optional):
  "readRatioPct",
  "errorRatePct",
  "replicationLagMs",
  "maxRetries",
  "retryBackoffMs",
  "deadLetter",
] as const;
export type WorkbenchConfigKey = (typeof WORKBENCH_CONFIG_KEYS)[number];

export type WorkbenchNodeConfig = Partial<Record<WorkbenchConfigKey, number>>;

export interface WorkbenchPosition {
  readonly x: number;
  readonly y: number;
}

/** Phase 13: how a node dispatches to several downstream calls. Absent = kind default. */
export const WORKBENCH_ROUTING_POLICIES = ["fanout", "sequential", "weighted", "first"] as const;
export type WorkbenchRoutingPolicy = (typeof WORKBENCH_ROUTING_POLICIES)[number];

/** Phase 13: which request operations travel over an edge. Absent = "always". */
export const WORKBENCH_EDGE_CONDITIONS = ["always", "read", "write"] as const;
export type WorkbenchEdgeCondition = (typeof WORKBENCH_EDGE_CONDITIONS)[number];

export interface WorkbenchNode {
  readonly id: string;
  readonly kind: WorkbenchComponentKind;
  readonly label: string;
  /** Presentation only. */
  readonly position: WorkbenchPosition;
  readonly config: WorkbenchNodeConfig;
  /** Phase 13 (optional): routing policy for multiple outgoing calls. */
  readonly routing?: WorkbenchRoutingPolicy;
}

export interface WorkbenchEdge {
  readonly id: string;
  /** Request direction: source calls target. */
  readonly source: string;
  readonly target: string;
  /** One-way network transit latency in ms. */
  readonly latencyMs: number;
  /** Phase 13 (optional): weighted-routing weight 1..100 (default 1). */
  readonly weight?: number;
  /** Phase 13 (optional): conditional routing (default "always"). */
  readonly condition?: WorkbenchEdgeCondition;
  /** Phase 13 (optional): a failing optional branch degrades but does not fail the join. */
  readonly optional?: boolean;
  /** Phase 13 (optional): per-call timeout in ms (10..60000). */
  readonly timeoutMs?: number;
}

export interface ArchitectureDocument {
  readonly schemaVersion: typeof WORKBENCH_SCHEMA_VERSION;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly templateId?: string;
  /** Deterministic simulation seed. */
  readonly seed: number;
  readonly nodes: readonly WorkbenchNode[];
  readonly edges: readonly WorkbenchEdge[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Ids the simulation engine treats specially (its built-in 4-node demo rack).
 * Rejected on import so a learner topology can never switch engine modes.
 * graphOps never generates them (it always appends "-n").
 */
export const WORKBENCH_RESERVED_NODE_IDS: readonly string[] = [
  "ingress-gateway",
  "compute-rack",
  "cache-node",
  "storage-stack",
];

/** Element ids: lowercase slug, safe as simulation ids and DOM test ids. */
export const WORKBENCH_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

const IdSchema = z.string().regex(WORKBENCH_ID_PATTERN, "Invalid id");
const FiniteCoord = z
  .number()
  .finite()
  .min(-WORKBENCH_LIMITS.maxCoordinate)
  .max(WORKBENCH_LIMITS.maxCoordinate);
const IsoTimestamp = z.string().min(1).max(40);

export const WorkbenchComponentKindSchema = z.enum(WORKBENCH_COMPONENT_KINDS);

export const WorkbenchNodeConfigSchema = z
  .object({
    rps: z.number().finite().optional(),
    processingMs: z.number().finite().optional(),
    concurrency: z.number().finite().optional(),
    instances: z.number().finite().optional(),
    queueCapacity: z.number().finite().optional(),
    timeoutMs: z.number().finite().optional(),
    cacheCapacity: z.number().finite().optional(),
    cacheTtlMs: z.number().finite().optional(),
    readRatioPct: z.number().finite().optional(),
    errorRatePct: z.number().finite().optional(),
    replicationLagMs: z.number().finite().optional(),
    maxRetries: z.number().finite().optional(),
    retryBackoffMs: z.number().finite().optional(),
    deadLetter: z.number().finite().optional(),
  })
  .strict();

export const WorkbenchNodeSchema = z
  .object({
    id: IdSchema,
    kind: WorkbenchComponentKindSchema,
    label: z.string().trim().min(1).max(WORKBENCH_LIMITS.maxLabelLength),
    position: z.object({ x: FiniteCoord, y: FiniteCoord }).strict(),
    config: WorkbenchNodeConfigSchema,
    routing: z.enum(WORKBENCH_ROUTING_POLICIES).optional(),
  })
  .strict();

export const WorkbenchEdgeSchema = z
  .object({
    id: IdSchema,
    source: IdSchema,
    target: IdSchema,
    latencyMs: z.number().finite().min(0.1).max(5_000),
    weight: z.number().int().min(1).max(100).optional(),
    condition: z.enum(WORKBENCH_EDGE_CONDITIONS).optional(),
    optional: z.boolean().optional(),
    timeoutMs: z.number().finite().min(10).max(60_000).optional(),
  })
  .strict();

/**
 * Structural schema only. Per-kind config ranges and graph rules are enforced
 * by `parseArchitectureDocument` / `validateArchitecture`.
 */
export const ArchitectureDocumentSchema = z
  .object({
    schemaVersion: z.literal(WORKBENCH_SCHEMA_VERSION),
    id: IdSchema,
    name: z.string().trim().min(1).max(WORKBENCH_LIMITS.maxNameLength),
    description: z.string().max(WORKBENCH_LIMITS.maxDescriptionLength),
    templateId: IdSchema.optional(),
    seed: z.number().int().min(0).max(2_147_483_647),
    nodes: z.array(WorkbenchNodeSchema).max(WORKBENCH_LIMITS.maxNodes),
    edges: z.array(WorkbenchEdgeSchema).max(WORKBENCH_LIMITS.maxEdges),
    createdAt: IsoTimestamp,
    updatedAt: IsoTimestamp,
  })
  .strict();

export type WorkbenchSelection =
  | { readonly type: "node"; readonly id: string }
  | { readonly type: "edge"; readonly id: string };

export type ValidationSeverity = "error" | "warning" | "info";

export interface ValidationIssue {
  /** Stable machine code, e.g. "NO_INGRESS", "CYCLE", "DISCONNECTED". */
  readonly code: string;
  readonly severity: ValidationSeverity;
  readonly message: string;
  readonly nodeIds?: readonly string[];
  readonly edgeIds?: readonly string[];
}

export interface ValidationReport {
  readonly issues: readonly ValidationIssue[];
  readonly errorCount: number;
  readonly warningCount: number;
  readonly infoCount: number;
  /** True when there are no errors (warnings allowed). */
  readonly canSimulate: boolean;
}

export type ConnectResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };
