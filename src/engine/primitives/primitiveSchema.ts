import { z } from "zod";
import type {
  AssemblyDefinition,
  ConnectionDefinition,
  PrimitiveConfig,
} from "./primitiveTypes";

export const PrimitiveTypeSchema = z.enum([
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
]);

export const PrimitiveCategorySchema = z.enum([
  "entry",
  "traffic",
  "compute",
  "cache",
  "messaging",
  "storage",
]);

export const PortTypeSchema = z.enum([
  "http",
  "network",
  "database",
  "messaging",
  "cache",
  "replication",
  "generic",
]);

export const PortDirectionSchema = z.enum([
  "input",
  "output",
  "bidirectional",
]);

export const ConnectionRoutingStyleSchema = z.enum([
  "straight",
  "elbow",
  "routed",
]);

export const InkPaletteColorSchema = z.enum([
  "chassis",
  "alloy",
  "slate",
  "darkTrim",
  "ceramic",
  "copper",
  "accentBlue",
  "accentEmerald",
  "accentAmber",
  "accentRed",
  "glass",
  "accentCyan",
  "accentIndigo",
  "accentViolet",
  "accentMagenta",
  "accentLime",
]);

const Vec3TupleSchema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);

const PositiveVec3TupleSchema = z.tuple([
  z.number().finite().positive(),
  z.number().finite().positive(),
  z.number().finite().positive(),
]);

export const PrimitiveConfigSchema: z.ZodType<PrimitiveConfig> = z.object({
  id: z.string().min(1),
  type: PrimitiveTypeSchema,
  displayName: z.string().min(1),
  position: Vec3TupleSchema,
  rotation: Vec3TupleSchema,
  scale: PositiveVec3TupleSchema,
  dimensions: z
    .object({
      width: z.number().finite().positive().optional(),
      height: z.number().finite().positive().optional(),
      depth: z.number().finite().positive().optional(),
    })
    .optional(),
  materialConfig: z
    .object({
      primaryPalette: InkPaletteColorSchema.optional(),
      accentPalette: InkPaletteColorSchema.optional(),
      shellOpacity: z.number().finite().min(0).max(1).optional(),
    })
    .optional(),
  simulationNodeId: z.string().min(1).optional(),
  metadata: z
    .object({
      architecturalPurpose: z.string().min(1).optional(),
      domainTags: z.array(z.string().min(1)).optional(),
      scalingNotes: z.string().min(1).optional(),
      internalSummary: z.string().min(1).optional(),
    })
    .optional(),
});

export const ConnectionDefinitionSchema: z.ZodType<ConnectionDefinition> = z
  .object({
    id: z.string().min(1),
    sourcePrimitiveId: z.string().min(1),
    sourcePortId: z.string().min(1),
    targetPrimitiveId: z.string().min(1),
    targetPortId: z.string().min(1),
    routingStyle: ConnectionRoutingStyleSchema.optional(),
    waypoints: z.array(Vec3TupleSchema).optional(),
    label: z.string().min(1).optional(),
    simulationConnectionId: z.string().min(1).optional(),
  })
  .refine(
    (conn) =>
      !(
        conn.sourcePrimitiveId === conn.targetPrimitiveId &&
        conn.sourcePortId === conn.targetPortId
      ),
    {
      message: "Connection cannot link a primitive port to itself",
      path: ["targetPortId"],
    }
  );

export const AssemblyDefinitionSchema: z.ZodType<AssemblyDefinition> = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    primitives: z.array(PrimitiveConfigSchema),
    connections: z.array(ConnectionDefinitionSchema),
    explodedLayout: z
      .object({
        defaultProgress: z.number().finite().min(0).max(1).optional(),
      })
      .optional(),
  })
  .superRefine((assembly, ctx) => {
    const primitiveIds = new Set<string>();
    assembly.primitives.forEach((primitive, index) => {
      if (primitiveIds.has(primitive.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate primitive id "${primitive.id}"`,
          path: ["primitives", index, "id"],
        });
      }
      primitiveIds.add(primitive.id);
    });

    const connectionIds = new Set<string>();
    assembly.connections.forEach((conn, index) => {
      if (connectionIds.has(conn.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate connection id "${conn.id}"`,
          path: ["connections", index, "id"],
        });
      }
      connectionIds.add(conn.id);

      if (!primitiveIds.has(conn.sourcePrimitiveId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown sourcePrimitiveId "${conn.sourcePrimitiveId}"`,
          path: ["connections", index, "sourcePrimitiveId"],
        });
      }

      if (!primitiveIds.has(conn.targetPrimitiveId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown targetPrimitiveId "${conn.targetPrimitiveId}"`,
          path: ["connections", index, "targetPrimitiveId"],
        });
      }
    });
  });

export function validatePrimitiveConfig(input: unknown): PrimitiveConfig {
  return PrimitiveConfigSchema.parse(input);
}

export function validateConnectionDefinition(
  input: unknown
): ConnectionDefinition {
  return ConnectionDefinitionSchema.parse(input);
}

export function validateAssemblyDefinition(input: unknown): AssemblyDefinition {
  return AssemblyDefinitionSchema.parse(input);
}
