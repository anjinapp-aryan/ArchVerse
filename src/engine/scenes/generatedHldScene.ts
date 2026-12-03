import * as THREE from "three";
import type {
  BlueprintSceneDefinition,
  CameraPresetMap,
  SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";
import type { HldTopologySpec } from "@/engine/factory/factoryTypes";
import { PRIMITIVE_PORT_CATALOG } from "@/engine/factory/primitivePortCatalog";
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
} from "@/engine/primitives/primitiveTypes";
import { XrayController } from "@/engine/primitives/xrayController";
import { buildConduitRoutesMap } from "@/engine/viewport/simulationAdapter";
import { defineDraftingScene } from "./draftingScene";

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
  const span = Math.max(10, maxX - minX + 6, maxZ - minZ + 6);

  return {
    isometric: {
      position: [cx + span * 0.65, span * 0.62, cz + span * 0.92],
      target: [cx, 0.7, cz],
      fov: 44,
    },
    "top-blueprint": {
      position: [cx, span * 1.15, cz - 0.1],
      target: [cx, 0.4, cz],
      fov: 44,
    },
    "front-elevation": {
      position: [cx, 4.8, cz + span * 0.95],
      target: [cx, 1.0, cz],
      fov: 44,
    },
    "side-elevation": {
      position: [cx + span * 0.95, 5.2, cz],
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

  return defineDraftingScene(
    {
      id: sceneId,
      title: topology.title,
      cameraPresets: computeCameraPresets(topology),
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
