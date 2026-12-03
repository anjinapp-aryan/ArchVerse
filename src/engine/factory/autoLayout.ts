import {
  LLD_FOOTPRINT_MIN_CLEARANCE,
  LLD_FOOTPRINT_PAD,
} from "@/engine/lld/lldSchema";
import type { PrimitiveType } from "@/engine/primitives/primitiveTypes";
import { PRIMITIVE_PORT_CATALOG } from "./primitivePortCatalog";

export interface PlacedRect2D {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
}

export interface FootprintCollisionIssue {
  readonly aId: string;
  readonly bId: string;
  readonly dx: number;
  readonly dz: number;
  readonly requiredDx: number;
  readonly requiredDz: number;
}

const DEFAULT_TIER_BY_TYPE: Readonly<Record<PrimitiveType, number>> = {
  ClientCluster: 0,
  DNSResolver: 1,
  CDNEdge: 1,
  APIGateway: 2,
  LoadBalancer: 3,
  ServiceDiscovery: 3,
  ServiceNode: 4,
  CacheNode: 5,
  CacheCluster: 5,
  MessageBroker: 5,
  QueueNode: 5,
  WorkerPool: 6,
  DatabaseNode: 7,
  ShardRing: 7,
  ReplicaSet: 7,
};

/**
 * Computes deterministic non-overlapping XZ positions grouped by architectural
 * tier so HLD primitives always respect Phase 4/6 footprint clearance rules.
 */
export function computeTieredHldPositions<
  T extends { readonly id: string; readonly type: PrimitiveType },
>(primitives: readonly T[]): readonly (readonly [number, number, number])[] {
  const byTier = new Map<number, number[]>();
  primitives.forEach((p, idx) => {
    const tier = DEFAULT_TIER_BY_TYPE[p.type] ?? 4;
    const list = byTier.get(tier) ?? [];
    list.push(idx);
    byTier.set(tier, list);
  });

  const sortedTiers = [...byTier.keys()].sort((a, b) => a - b);
  const tierSpacingX = 4.6;
  const laneSpacingZ = 4.0;
  const totalWidthX = Math.max(0, (sortedTiers.length - 1) * tierSpacingX);
  const startX = -totalWidthX * 0.5;

  const positions: Array<readonly [number, number, number]> = new Array(
    primitives.length
  );

  sortedTiers.forEach((tier, tierIdx) => {
    const indices = byTier.get(tier) ?? [];
    const x = Math.round((startX + tierIdx * tierSpacingX) * 100) / 100;
    const startZ = -((indices.length - 1) * laneSpacingZ) * 0.5;
    indices.forEach((itemIndex, laneIdx) => {
      const z = Math.round((startZ + laneIdx * laneSpacingZ) * 100) / 100;
      positions[itemIndex] = [x, 0, z];
    });
  });

  return positions;
}

/**
 * Checks placed primitives against Phase 4/6 plinth pad + minimum clearance
 * rules in the XZ ground plane.
 */
export function detectFootprintCollisions(
  items: readonly PlacedRect2D[],
  minClearance = LLD_FOOTPRINT_MIN_CLEARANCE
): readonly FootprintCollisionIssue[] {
  const issues: FootprintCollisionIssue[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      const halfAx = a.width * 0.5 + LLD_FOOTPRINT_PAD * 0.5;
      const halfBx = b.width * 0.5 + LLD_FOOTPRINT_PAD * 0.5;
      const halfAz = a.depth * 0.5 + LLD_FOOTPRINT_PAD * 0.5;
      const halfBz = b.depth * 0.5 + LLD_FOOTPRINT_PAD * 0.5;

      const requiredDx = halfAx + halfBx + minClearance;
      const requiredDz = halfAz + halfBz + minClearance;
      const dx = Math.abs(a.x - b.x);
      const dz = Math.abs(a.z - b.z);

      if (dx < requiredDx && dz < requiredDz) {
        issues.push({
          aId: a.id,
          bId: b.id,
          dx: Math.round(dx * 100) / 100,
          dz: Math.round(dz * 100) / 100,
          requiredDx: Math.round(requiredDx * 100) / 100,
          requiredDz: Math.round(requiredDz * 100) / 100,
        });
      }
    }
  }
  return issues;
}

export function getPrimitiveFootprint(type: PrimitiveType): {
  readonly width: number;
  readonly depth: number;
} {
  const spec = PRIMITIVE_PORT_CATALOG[type];
  return {
    width: spec.dimensions.width,
    depth: spec.dimensions.depth,
  };
}
