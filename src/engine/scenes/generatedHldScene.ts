import * as THREE from "three";
import type {
  BlueprintSceneDefinition,
  CameraPresetMap,
  SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";
import type { HldTopologySpec } from "@/engine/factory/factoryTypes";
import { PRIMITIVE_PORT_CATALOG } from "@/engine/factory/primitivePortCatalog";
import {
  type ArchitecturalZonePlateOptions,
  type ArchitecturalZoneTier,
  createArchitecturalZonePlate,
} from "@/engine/geometry/draftingGrid";
import { ConnectionManager } from "@/engine/primitives/connectivity";
import { ExplodeController } from "@/engine/primitives/explodeController";
import { PrimitiveAssetCache } from "@/engine/primitives/geometryFactory";
import { createInstancedPortMarkers } from "@/engine/primitives/primitiveBuilder";
import { createPrimitive } from "@/engine/primitives/primitiveRegistry";
import type {
  ConnectionDefinition,
  ConnectionInstance,
  PrimitiveConfig,
  PrimitiveInstance,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import { XrayController } from "@/engine/primitives/xrayController";
import { buildConduitRoutesMap } from "@/engine/viewport/simulationAdapter";
import { defineDraftingScene } from "./draftingScene";

const ZONE_TIER_BY_PRIMITIVE_TYPE: Readonly<
  Record<PrimitiveType, ArchitecturalZoneTier>
> = {
  ClientCluster: "edge",
  DNSResolver: "edge",
  CDNEdge: "edge",
  APIGateway: "gateway",
  LoadBalancer: "gateway",
  ServiceDiscovery: "gateway",
  ServiceNode: "compute",
  CacheNode: "data",
  CacheCluster: "data",
  DatabaseNode: "data",
  ShardRing: "data",
  ReplicaSet: "data",
  MessageBroker: "async",
  QueueNode: "async",
  WorkerPool: "async",
};

const ZONE_TIER_TITLES: Readonly<Record<ArchitecturalZoneTier, string>> = {
  edge: "Edge & Ingress",
  gateway: "Gateway & Routing",
  compute: "Compute Pool",
  data: "Cache & Data",
  async: "Async & Workers",
};

interface ZoneBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly tier: ArchitecturalZoneTier;
}

function computePrimitivePadBounds(prim: {
  readonly type: PrimitiveType;
  readonly position: readonly [number, number, number];
}) {
  const dims = PRIMITIVE_PORT_CATALOG[prim.type].dimensions;
  const halfW = (dims.width + 0.24) * 0.5;
  const halfD = (dims.depth + 0.24) * 0.5;
  return {
    minX: prim.position[0] - halfW,
    maxX: prim.position[0] + halfW,
    minZ: prim.position[2] - halfD,
    maxZ: prim.position[2] + halfD,
  };
}

function buildGeneratedZonePlateOptions(
  primitives: HldTopologySpec["primitives"]
): readonly ArchitecturalZonePlateOptions[] {
  if (primitives.length === 0) {
    return [];
  }

  // Cluster nodes into X-axis tier columns so plates stay aligned with computeTieredHldPositions.
  const sorted = [...primitives].sort((a, b) => a.position[0] - b.position[0]);
  const xBands: Array<{
    anchorX: number;
    items: Array<(typeof sorted)[number]>;
  }> = [];

  for (const prim of sorted) {
    const lastBand = xBands[xBands.length - 1];
    if (lastBand && Math.abs(prim.position[0] - lastBand.anchorX) <= 2.4) {
      lastBand.items.push(prim);
    } else {
      xBands.push({ anchorX: prim.position[0], items: [prim] });
    }
  }

  const candidateZones: ZoneBounds[] = [];
  for (const band of xBands) {
    const byTier = new Map<ArchitecturalZoneTier, typeof band.items>();
    for (const item of band.items) {
      const tier = ZONE_TIER_BY_PRIMITIVE_TYPE[item.type] ?? "compute";
      const list = byTier.get(tier) ?? [];
      list.push(item);
      byTier.set(tier, list);
    }

    // Split a column by tier only when sub-tier Z spans remain clearly separated.
    const tierEntries = [...byTier.entries()];
    let canSplitByTier = tierEntries.length > 1;
    if (canSplitByTier) {
      const zSpans = tierEntries.map(([tier, items]) => {
        let minZ = Number.POSITIVE_INFINITY;
        let maxZ = Number.NEGATIVE_INFINITY;
        for (const it of items) {
          const b = computePrimitivePadBounds(it);
          minZ = Math.min(minZ, b.minZ);
          maxZ = Math.max(maxZ, b.maxZ);
        }
        return { tier, minZ, maxZ };
      });
      zSpans.sort((a, b) => a.minZ - b.minZ);
      for (let i = 0; i < zSpans.length - 1; i++) {
        if (zSpans[i]!.maxZ + 0.6 > zSpans[i + 1]!.minZ) {
          canSplitByTier = false;
          break;
        }
      }
    }

    const groups = canSplitByTier
      ? tierEntries.map(([tier, items]) => ({ tier, items }))
      : [
          {
            tier: tierEntries.sort((a, b) => b[1].length - a[1].length)[0]![0],
            items: band.items,
          },
        ];

    for (const group of groups) {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY;
      let maxZ = Number.NEGATIVE_INFINITY;
      for (const item of group.items) {
        const b = computePrimitivePadBounds(item);
        minX = Math.min(minX, b.minX);
        maxX = Math.max(maxX, b.maxX);
        minZ = Math.min(minZ, b.minZ);
        maxZ = Math.max(maxZ, b.maxZ);
      }
      candidateZones.push({
        minX: minX - 0.42,
        maxX: maxX + 0.42,
        minZ: minZ - 0.56,
        maxZ: maxZ + 0.36,
        tier: group.tier,
      });
    }
  }

  // Filter out any plate that would overlap an earlier plate on irregular custom coordinates.
  const accepted: ZoneBounds[] = [];
  for (const zone of candidateZones) {
    const overlaps = accepted.some(
      (other) =>
        zone.maxX > other.minX &&
        zone.minX < other.maxX &&
        zone.maxZ > other.minZ &&
        zone.minZ < other.maxZ
    );
    if (!overlaps) {
      accepted.push(zone);
    }
  }

  return accepted.map((zone, idx) => ({
    name: `zone-plate-gen-${idx + 1}-${zone.tier}`,
    tier: zone.tier,
    label: `Zone 0${idx + 1} · ${ZONE_TIER_TITLES[zone.tier]}`,
    x: (zone.minX + zone.maxX) * 0.5,
    z: (zone.minZ + zone.maxZ) * 0.5,
    y: 0.002,
    width: zone.maxX - zone.minX,
    depth: zone.maxZ - zone.minZ,
  }));
}

function computeCameraPresets(
  topology: HldTopologySpec
): CameraPresetMap {
  let minX = -6;
  let maxX = 6;
  let minZ = -4;
  let maxZ = 4;

  if (topology.primitives.length > 0) {
    minX = Math.min(...topology.primitives.map((p) => p.position[0]));
    maxX = Math.max(...topology.primitives.map((p) => p.position[0]));
    minZ = Math.min(...topology.primitives.map((p) => p.position[2]));
    maxZ = Math.max(...topology.primitives.map((p) => p.position[2]));
  }

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const span = Math.max(12, maxX - minX + 8, maxZ - minZ + 8);

  return {
    isometric: {
      position: [cx + span * 0.68, span * 0.65, cz + span * 0.96],
      target: [cx, 0.7, cz],
      fov: 44,
    },
    "top-blueprint": {
      position: [cx, span * 1.2, cz - 0.06],
      target: [cx, 0.4, cz],
      fov: 44,
    },
    "front-elevation": {
      position: [cx, 5.2, cz + span * 1.0],
      target: [cx, 1.0, cz],
      fov: 44,
    },
    "side-elevation": {
      position: [cx + span * 0.98, 5.4, cz],
      target: [cx, 1.0, cz],
      fov: 44,
    },
  };
}

/**
 * Compiles a validated declarative `HldTopologySpec` into a resource-tracked
 * ArchVerse `BlueprintSceneDefinition` for the single persistent `WebGLRenderer`.
 * Zero arbitrary or generated Three.js code is ever executed.
 */
export function buildGeneratedHldSceneDefinition(
  topology: HldTopologySpec,
  sceneIdOverride?: string
): BlueprintSceneDefinition {
  const sceneId = sceneIdOverride ?? `ai-hld-${topology.id}`;
  const primitiveMap = new Map(topology.primitives.map((p) => [p.id, p]));

  const maxExtent = topology.primitives.reduce(
    (max, p) => Math.max(max, Math.abs(p.position[0]), Math.abs(p.position[2])),
    12
  );
  const sheetSize = Math.max(24, Math.ceil((maxExtent * 2 + 8) / 4) * 4);

  const primitiveConfigs: readonly PrimitiveConfig[] = topology.primitives.map(
    (prim) => ({
      id: prim.id,
      type: prim.type,
      displayName: prim.displayName,
      position: prim.position,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      simulationNodeId: prim.simulationNodeId,
      metadata: {
        architecturalPurpose: prim.responsibility,
        scalingNotes: prim.failureBehavior,
      },
    })
  );

  const connectionDefs: readonly ConnectionDefinition[] =
    topology.connections.map((conn) => ({
      id: conn.id,
      sourcePrimitiveId: conn.sourcePrimitiveId,
      sourcePortId: conn.sourcePortId,
      targetPrimitiveId: conn.targetPrimitiveId,
      targetPortId: conn.targetPortId,
      routingStyle: conn.routingStyle,
      label: conn.label,
      simulationConnectionId: conn.simulationConnectionId,
    }));

  const annotations: readonly SceneAnnotationAnchor[] = topology.annotations.map(
    (ann) => {
      const anchor = primitiveMap.get(ann.anchorPrimitiveId);
      const dims = anchor
        ? PRIMITIVE_PORT_CATALOG[anchor.type].dimensions
        : { width: 2, height: 1.8, depth: 2 };
      const pos: readonly [number, number, number] = anchor
        ? [
            anchor.position[0],
            anchor.position[1] + dims.height + 0.55,
            anchor.position[2],
          ]
        : [0, 2.2, 0];
      return {
        id: `ann-${topology.id}-${ann.number}`,
        number: ann.number,
        label: ann.label,
        category: anchor?.type ?? "System",
        worldPosition: pos,
      };
    }
  );

  const zonePlateOptions = buildGeneratedZonePlateOptions(topology.primitives);

  return defineDraftingScene(
    {
      id: sceneId,
      title: topology.title,
      cameraPresets: computeCameraPresets(topology),
      fitIsometricToContent: true,
      gridOptions: {
        sheetSize,
        minorStep: 1,
        majorStep: 4,
      },
    },
    (scaffold, ctx) => {
      const { resources } = ctx;
      const { contentGroup, root, materials, edgeMaterial, outlineMaterial } =
        scaffold;

      const assets = new PrimitiveAssetCache(resources, {
        materials,
        edgeMaterial,
        outlineMaterial,
      });

      const zonePlatesGroup = new THREE.Group();
      zonePlatesGroup.name = `${sceneId}-zone-plates`;
      zonePlatesGroup.userData.nonPickable = true;
      for (const zoneOpts of zonePlateOptions) {
        const plate = createArchitecturalZonePlate(resources, zoneOpts);
        plate.userData.nonPickable = true;
        plate.traverse((obj) => {
          obj.userData.nonPickable = true;
        });
        zonePlatesGroup.add(plate);
      }
      contentGroup.add(zonePlatesGroup);

      const primitivesGroup = new THREE.Group();
      primitivesGroup.name = `${sceneId}-primitives`;
      contentGroup.add(primitivesGroup);

      const conduitsGroup = new THREE.Group();
      conduitsGroup.name = `${sceneId}-conduits`;
      contentGroup.add(conduitsGroup);

      const primitives: PrimitiveInstance[] = [];
      const nodePositions: Record<string, readonly [number, number, number]> =
        {};

      for (const config of primitiveConfigs) {
        const instance = createPrimitive(config, assets, resources, {
          omitPortMeshes: true,
        });
        primitives.push(instance);
        primitivesGroup.add(instance.root);

        const simId = instance.simulationNodeId ?? instance.id;
        nodePositions[simId] = [
          config.position[0],
          config.position[1] + 0.04,
          config.position[2],
        ];
      }

      const portMarkersGroup = createInstancedPortMarkers(
        primitives,
        assets,
        resources
      );
      contentGroup.add(portMarkersGroup);

      const connectionManager = new ConnectionManager({
        resources,
        primitives,
        parent: conduitsGroup,
      });

      const connections: ConnectionInstance[] = [];
      for (const connDef of connectionDefs) {
        connections.push(connectionManager.createConnection(connDef));
      }

      const explodeController = new ExplodeController(primitives);
      const xrayController = new XrayController(primitives);

      root.userData.explodeController = explodeController;
      root.userData.xrayController = xrayController;
      root.userData.connectionManager = connectionManager;
      root.userData.conduitRoutes = buildConduitRoutesMap(connections);
      root.userData.nodePositions = nodePositions;

      let disposed = false;

      return {
        annotations,
        primitives,
        connections,
        setExplodeProgress(progress: number) {
          if (!disposed) {
            explodeController.setExplodeProgress(progress);
          }
        },
        setXrayEnabled(enabled: boolean, scopeId?: string | null) {
          if (!disposed) {
            xrayController.setXrayEnabled(enabled, scopeId);
          }
        },
        onDispose() {
          if (disposed) {
            return;
          }
          disposed = true;
          connectionManager.disposeAll();
          explodeController.dispose();
          xrayController.dispose();
          portMarkersGroup.traverse((obj) => {
            if (obj instanceof THREE.InstancedMesh) {
              obj.dispose();
            }
          });
          portMarkersGroup.removeFromParent();
          portMarkersGroup.clear();
          for (const primitive of primitives) {
            primitive.dispose();
          }
          assets.dispose();
        },
      };
    }
  );
}
