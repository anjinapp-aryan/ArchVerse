import { z } from "zod";
import { ScenarioPresetIdSchema } from "@/engines/content/shellSchema";
import type {
  CacheFlushRule,
  FaultScheduleRule,
  LinkFaultRule,
  TrafficWindowRule,
  SimulationConfig,
  SimulationConnection,
  SimulationNode,
  SimulationScenario,
} from "./simulationTypes";

export const SimulationHealthSchema = z.enum([
  "healthy",
  "degraded",
  "offline",
]);

export const SimulationNodeRoleSchema = z.enum([
  "gateway",
  "compute",
  "cache",
  "database",
]);

export const SimulationNodeSchema: z.ZodType<SimulationNode> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  role: SimulationNodeRoleSchema,
  baseProcessingMs: z.number().finite().nonnegative(),
  maxConcurrency: z.number().int().positive(),
  maxQueueCapacity: z.number().int().nonnegative(),
});

export const SimulationConnectionSchema: z.ZodType<SimulationConnection> = z
  .object({
    id: z.string().min(1),
    sourceNodeId: z.string().min(1),
    targetNodeId: z.string().min(1),
    transitMs: z.number().finite().positive(),
  })
  .refine((conn) => conn.sourceNodeId !== conn.targetNodeId, {
    message: "Connection sourceNodeId and targetNodeId must be distinct",
    path: ["targetNodeId"],
  });

export const FaultScheduleRuleSchema: z.ZodType<FaultScheduleRule> = z
  .object({
    id: z.string().min(1),
    targetNodeId: z.string().min(1),
    kind: z.enum(["slowdown", "offline"]),
    startMs: z.number().finite().nonnegative(),
    endMs: z.number().finite().positive(),
    latencyMultiplier: z.number().finite().positive().optional(),
  })
  .refine((rule) => rule.endMs > rule.startMs, {
    message: "Fault rule endMs must be strictly greater than startMs",
    path: ["endMs"],
  });

export const SimulationConfigSchema: z.ZodType<SimulationConfig> = z
  .object({
    id: z.string().min(1),
    durationMs: z.number().finite().positive(),
    tickResolutionMs: z.number().finite().positive(),
    seed: z.number().int(),
    arrivalIntervalMs: z.number().finite().positive(),
    arrivalJitterMs: z.number().finite().nonnegative(),
    cacheHitRate: z.number().finite().min(0).max(1),
    metricsWindowMs: z.number().finite().positive(),
    snapshotIntervalMs: z.number().finite().positive(),
    maxCachedSnapshots: z.number().int().positive(),
    requestTimeoutMs: z.number().finite().positive().optional(),
    nodes: z.array(SimulationNodeSchema).min(1),
    connections: z.array(SimulationConnectionSchema),
  })
  .superRefine((config, ctx) => {
    const nodeIds = new Set<string>();
    config.nodes.forEach((node, index) => {
      if (nodeIds.has(node.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate node id "${node.id}"`,
          path: ["nodes", index, "id"],
        });
      }
      nodeIds.add(node.id);
    });

    const connectionIds = new Set<string>();
    config.connections.forEach((conn, index) => {
      if (connectionIds.has(conn.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate connection id "${conn.id}"`,
          path: ["connections", index, "id"],
        });
      }
      connectionIds.add(conn.id);

      if (!nodeIds.has(conn.sourceNodeId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown sourceNodeId "${conn.sourceNodeId}"`,
          path: ["connections", index, "sourceNodeId"],
        });
      }

      if (!nodeIds.has(conn.targetNodeId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown targetNodeId "${conn.targetNodeId}"`,
          path: ["connections", index, "targetNodeId"],
        });
      }
    });
  });

export const TrafficWindowRuleSchema: z.ZodType<TrafficWindowRule> = z
  .object({
    id: z.string().min(1),
    startMs: z.number().finite().nonnegative(),
    endMs: z.number().finite().positive(),
    multiplier: z.number().finite().positive().max(50),
  })
  .refine((rule) => rule.endMs > rule.startMs, {
    message: "Traffic span endMs must be strictly greater than startMs",
    path: ["endMs"],
  });

export const CacheFlushRuleSchema: z.ZodType<CacheFlushRule> = z.object({
  id: z.string().min(1),
  startMs: z.number().finite().nonnegative(),
  warmupMs: z.number().finite().positive(),
});

export const LinkFaultRuleSchema: z.ZodType<LinkFaultRule> = z
  .object({
    id: z.string().min(1),
    connectionId: z.string().min(1),
    startMs: z.number().finite().nonnegative(),
    endMs: z.number().finite().positive(),
  })
  .refine((rule) => rule.endMs > rule.startMs, {
    message: "Link fault endMs must be strictly greater than startMs",
    path: ["endMs"],
  });

export const SimulationScenarioSchema: z.ZodType<SimulationScenario> = z
  .object({
    id: ScenarioPresetIdSchema,
    name: z.string().min(1),
    description: z.string().min(1),
    configOverrides: z
      .object({
        arrivalIntervalMs: z.number().finite().positive().optional(),
        arrivalJitterMs: z.number().finite().nonnegative().optional(),
        cacheHitRate: z.number().finite().min(0).max(1).optional(),
        seed: z.number().int().optional(),
        durationMs: z.number().finite().positive().optional(),
      })
      .optional(),
    faults: z.array(FaultScheduleRuleSchema),
    trafficWindows: z.array(TrafficWindowRuleSchema).optional(),
    cacheFlushes: z.array(CacheFlushRuleSchema).optional(),
    linkFaults: z.array(LinkFaultRuleSchema).optional(),
  })
  .superRefine((scenario, ctx) => {
    const faultIds = new Set<string>();
    scenario.faults.forEach((fault, index) => {
      if (faultIds.has(fault.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate fault id "${fault.id}"`,
          path: ["faults", index, "id"],
        });
      }
      faultIds.add(fault.id);
    });
  });

export function validateSimulationConfig(input: unknown): SimulationConfig {
  return SimulationConfigSchema.parse(input);
}

export function validateSimulationScenario(
  input: unknown
): SimulationScenario {
  return SimulationScenarioSchema.parse(input);
}

export const DEFAULT_DEMO_TOPOLOGY_CONFIG: SimulationConfig =
  validateSimulationConfig({
    id: "demo-server-rack",
    durationMs: 24_000,
    tickResolutionMs: 50,
    seed: 42,
    arrivalIntervalMs: 350,
    arrivalJitterMs: 75,
    cacheHitRate: 0.72,
    metricsWindowMs: 3_000,
    snapshotIntervalMs: 500,
    maxCachedSnapshots: 256,
    nodes: [
      {
        id: "ingress-gateway",
        label: "Ingress Gateway",
        role: "gateway",
        baseProcessingMs: 40,
        maxConcurrency: 8,
        maxQueueCapacity: 24,
      },
      {
        id: "compute-rack",
        label: "Compute Rack",
        role: "compute",
        baseProcessingMs: 90,
        maxConcurrency: 4,
        maxQueueCapacity: 16,
      },
      {
        id: "cache-node",
        label: "Cache Node",
        role: "cache",
        baseProcessingMs: 25,
        maxConcurrency: 8,
        maxQueueCapacity: 20,
      },
      {
        id: "storage-stack",
        label: "Storage Stack",
        role: "database",
        baseProcessingMs: 140,
        maxConcurrency: 3,
        maxQueueCapacity: 12,
      },
    ],
    connections: [
      {
        id: "conduit-ingress-to-rack",
        sourceNodeId: "ingress-gateway",
        targetNodeId: "compute-rack",
        transitMs: 180,
      },
      {
        id: "conduit-rack-to-cache",
        sourceNodeId: "compute-rack",
        targetNodeId: "cache-node",
        transitMs: 150,
      },
      {
        id: "conduit-rack-to-storage",
        sourceNodeId: "compute-rack",
        targetNodeId: "storage-stack",
        transitMs: 220,
      },
      {
        id: "conduit-cache-to-storage",
        sourceNodeId: "cache-node",
        targetNodeId: "storage-stack",
        transitMs: 160,
      },
    ],
  });
