import { z } from "zod";

/**
 * Phase 11 renderer-neutral schematic contract. Both the 2D schematic viewport
 * and (Phase 3) the 3D overlay consume the same `SchematicFrame`, which is a
 * pure projection of a deterministic simulation snapshot. No DOM / Three.js.
 *
 * Layout coordinates are normalized to [0, 1] on both axes (x right, y down).
 */

export const SCHEMATIC_HEALTH = ["healthy", "degraded", "offline"] as const;
export type SchematicHealth = (typeof SCHEMATIC_HEALTH)[number];

export const SCHEMATIC_EDGE_STATES = [
  "idle",
  "active",
  "severed",
  "waiting",
  "cycle",
] as const;
export type SchematicEdgeState = (typeof SCHEMATIC_EDGE_STATES)[number];

export const SCHEMATIC_PACKET_STATUS = [
  "healthy",
  "cache-hit",
  "dropped",
  "retrying",
  "delayed",
] as const;
export type SchematicPacketStatus = (typeof SCHEMATIC_PACKET_STATUS)[number];

export interface SchematicBadge {
  readonly label: string;
  readonly value: string;
  readonly tone?: "neutral" | "good" | "warn" | "bad";
}

export interface SchematicNode {
  readonly id: string;
  readonly label: string;
  /** Free-form role used for iconography: gateway, compute, cache, database, transaction, row, ... */
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly health: SchematicHealth;
  /** 0..1 load indicator. */
  readonly utilization: number;
  readonly badges: readonly SchematicBadge[];
}

export interface SchematicEdge {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly label?: string;
  readonly state: SchematicEdgeState;
}

export interface SchematicPacket {
  readonly id: string;
  readonly edgeId: string;
  /** 0..1 along the edge in its direction of travel. */
  readonly progress: number;
  readonly direction: "forward" | "return";
  readonly status: SchematicPacketStatus;
}

export interface SchematicFrame {
  readonly timeMs: number;
  readonly nodes: readonly SchematicNode[];
  readonly edges: readonly SchematicEdge[];
  readonly packets: readonly SchematicPacket[];
}

const unit = z.number().finite().min(0).max(1);

export const SchematicNodeSchema: z.ZodType<SchematicNode> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.string().min(1),
  x: unit,
  y: unit,
  health: z.enum(SCHEMATIC_HEALTH),
  utilization: unit,
  badges: z.array(
    z.object({
      label: z.string().min(1),
      value: z.string(),
      tone: z.enum(["neutral", "good", "warn", "bad"]).optional(),
    })
  ),
});

export const SchematicEdgeSchema: z.ZodType<SchematicEdge> = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  targetId: z.string().min(1),
  label: z.string().optional(),
  state: z.enum(SCHEMATIC_EDGE_STATES),
});

export const SchematicPacketSchema: z.ZodType<SchematicPacket> = z.object({
  id: z.string().min(1),
  edgeId: z.string().min(1),
  progress: unit,
  direction: z.enum(["forward", "return"]),
  status: z.enum(SCHEMATIC_PACKET_STATUS),
});

export const SchematicFrameSchema: z.ZodType<SchematicFrame> = z
  .object({
    timeMs: z.number().finite().nonnegative(),
    nodes: z.array(SchematicNodeSchema),
    edges: z.array(SchematicEdgeSchema),
    packets: z.array(SchematicPacketSchema),
  })
  .superRefine((frame, ctx) => {
    const nodeIds = new Set(frame.nodes.map((n) => n.id));
    const edgeIds = new Set<string>();
    frame.edges.forEach((edge, i) => {
      edgeIds.add(edge.id);
      if (!nodeIds.has(edge.sourceId) || !nodeIds.has(edge.targetId)) {
        ctx.addIssue({
          code: "custom",
          message: `Edge "${edge.id}" references an unknown node`,
          path: ["edges", i],
        });
      }
    });
    frame.packets.forEach((packet, i) => {
      if (!edgeIds.has(packet.edgeId)) {
        ctx.addIssue({
          code: "custom",
          message: `Packet "${packet.id}" references unknown edge "${packet.edgeId}"`,
          path: ["packets", i, "edgeId"],
        });
      }
    });
  });

export function validateSchematicFrame(input: unknown): SchematicFrame {
  return SchematicFrameSchema.parse(input);
}
