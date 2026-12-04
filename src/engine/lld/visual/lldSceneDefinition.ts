import * as THREE from "three";
import type {
  BlueprintSceneDefinition,
  CameraPresetMap,
  SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";
import type { LLDBlueprint } from "@/engine/lld/lldTypes";
import { buildLldVisualConnections } from "./lldVisualPorts";
import { getLldCameraPresets } from "./lldCameraPresets";
import { resolveLldAccentHex, resolveLldAccentPalette } from "./lldRoleAccents";
import { OVERLAY_SAFE_FIT } from "@/engine/camera/fitPresetToBounds";
import { ConnectionManager } from "@/engine/primitives/connectivity";
import { ExplodeController } from "@/engine/primitives/explodeController";
import { PrimitiveAssetCache } from "@/engine/primitives/geometryFactory";
import { createInstancedPortMarkers } from "@/engine/primitives/primitiveBuilder";
import { createPrimitive } from "@/engine/primitives/primitiveRegistry";
import type {
  ConnectionInstance,
  PortDefinition,
  PortType,
  PrimitiveConfig,
  PrimitiveInstance,
} from "@/engine/primitives/primitiveTypes";
import { XrayController } from "@/engine/primitives/xrayController";
import { buildConduitRoutesMap } from "@/engine/viewport/simulationAdapter";
import { defineDraftingScene } from "@/engine/scenes/draftingScene";

const DEFAULT_COMPONENT_DIMENSIONS = {
  width: 1.8,
  height: 1.2,
  depth: 1.8,
} as const;

/**
 * Stable scene id for an LLD blueprint. Kept deterministic so navigation,
 * caching, and tests can resolve the same blueprint to the same scene.
 */
export function getLldSceneId(blueprintId: string): string {
  return `lld-scene-${blueprintId}`;
}

export { getLldCameraPresets };

const ALL_PORT_TYPES: readonly PortType[] = [
  "http",
  "network",
  "database",
  "messaging",
  "cache",
  "replication",
  "generic",
];

function buildComponentPortDefs(
  component: LLDBlueprint["internalComponents"][number]
): readonly PortDefinition[] {
  const dims = component.dimensions ?? DEFAULT_COMPONENT_DIMENSIONS;
  const halfW = dims.width * 0.5;
  const halfD = dims.depth * 0.5;
  const portY = Math.max(0.28, dims.height * 0.42);

  const inputs = component.ports.filter((p) => p.direction === "input");
  const outputs = component.ports.filter((p) => p.direction === "output");
  const bidirs = component.ports.filter((p) => p.direction === "bidirectional");

  const defs: PortDefinition[] = [];

  inputs.forEach((p, idx) => {
    const zOffset =
      inputs.length <= 1 ? 0 : (idx - (inputs.length - 1) * 0.5) * 0.34;
    defs.push({
      id: p.id,
      label: p.label,
      portType: p.portType,
      direction: p.direction,
      localPosition: [-halfW, portY, zOffset],
      normal: [-1, 0, 0],
      capacity: 16,
      compatibleWith: ALL_PORT_TYPES,
    });
  });

  outputs.forEach((p, idx) => {
    const zOffset =
      outputs.length <= 1 ? 0 : (idx - (outputs.length - 1) * 0.5) * 0.34;
    defs.push({
      id: p.id,
      label: p.label,
      portType: p.portType,
      direction: p.direction,
      localPosition: [halfW, portY, zOffset],
      normal: [1, 0, 0],
      capacity: 16,
      compatibleWith: ALL_PORT_TYPES,
    });
  });

  bidirs.forEach((p, idx) => {
    const xOffset =
      bidirs.length <= 1 ? 0 : (idx - (bidirs.length - 1) * 0.5) * 0.34;
    defs.push({
      id: p.id,
      label: p.label,
      portType: p.portType,
      direction: p.direction,
      localPosition: [xOffset, portY, halfD],
      normal: [0, 0, 1],
      capacity: 16,
      compatibleWith: ALL_PORT_TYPES,
    });
  });

  return defs;
}

function toPrimitiveConfig(
  blueprintId: string,
  component: LLDBlueprint["internalComponents"][number]
): PrimitiveConfig {
  const [x, , z] = component.position;
  const dims = component.dimensions ?? DEFAULT_COMPONENT_DIMENSIONS;

  return {
    id: component.id,
    type: component.visualPrimitiveType,
    displayName: component.name,
    position: [x, 0, z],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    dimensions: {
      width: dims.width,
      height: dims.height,
      depth: dims.depth,
    },
    // Role accent: swaps the shared accent toon material only (draw-call neutral).
    materialConfig: {
      accentPalette: resolveLldAccentPalette(component),
    },
    metadata: {
      architecturalPurpose: component.responsibility,
      domainTags: [...component.relatedConcepts],
      scalingNotes: component.whyItExists,
      internalSummary: component.whyItExists,
    },
  };
}

function buildAnnotations(blueprint: LLDBlueprint): readonly SceneAnnotationAnchor[] {
  return blueprint.internalComponents.map((component, index) => {
    const [x, , z] = component.position;
    const height = component.dimensions?.height ?? DEFAULT_COMPONENT_DIMENSIONS.height;
    return {
      id: `ann-${blueprint.id}-${component.id}`,
      number: index + 1,
      label: component.shortLabel ?? component.name,
      category: component.role,
      accentColor: resolveLldAccentHex(component),
      worldPosition: [x, height + 0.7, z] as const,
    };
  });
}

function computeNodePositions(
  blueprint: LLDBlueprint
): Record<string, readonly [number, number, number]> {
  const positions: Record<string, readonly [number, number, number]> = {};
  for (const component of blueprint.internalComponents) {
    const [x, , z] = component.position;
    positions[component.id] = [x, 0.04, z];
  }
  return positions;
}

/**
 * Builds a declarative LLD blueprint into a lazy Three.js scene definition
 * using the existing drafting scaffold and Phase 4 primitive system.
 *
 * Scene construction happens only in `build()`; module import has no Three.js
 * side effects. Invalid visual port mappings are skipped per connection so a
 * valid blueprint still renders inspectable components and annotations.
 */
export function createLldSceneDefinition(blueprint: LLDBlueprint): BlueprintSceneDefinition {
  const cameraPresets: CameraPresetMap = getLldCameraPresets(blueprint);
  const sceneId = getLldSceneId(blueprint.id);

  return defineDraftingScene(
    {
      id: sceneId,
      title: blueprint.title,
      cameraPresets,
      // Same overlay-safe framing as the HLD Request Journey: fills the
      // canvas while keeping the metrics strip and legend clear.
      fitIsometricToContent: { ...OVERLAY_SAFE_FIT, maxEdgeX: 0.8 },
      gridOptions: {
        sheetSize: blueprint.visualLayout.sheetSize,
        minorStep: 1,
        majorStep: 4,
      },
    },
    (scaffold, ctx) => {
      const { resources } = ctx;
      const { contentGroup, root, materials, edgeMaterial, outlineMaterial } = scaffold;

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
      for (const component of blueprint.internalComponents) {
        const config = toPrimitiveConfig(blueprint.id, component);
        const portOverrides = buildComponentPortDefs(component);
        const instance = createPrimitive(config, assets, resources, {
          omitPortMeshes: true,
          portOverrides,
        });
        primitives.push(instance);
        primitivesGroup.add(instance.root);
      }

      const portMarkersGroup = createInstancedPortMarkers(primitives, assets, resources);
      contentGroup.add(portMarkersGroup);

      const connectionManager = new ConnectionManager({
        resources,
        primitives,
        parent: conduitsGroup,
      });

      const { connectionDefinitions } = buildLldVisualConnections(blueprint, primitives);
      const connections: ConnectionInstance[] = [];
      for (const connectionDef of connectionDefinitions) {
        try {
          connections.push(connectionManager.createConnection(connectionDef));
        } catch {
          // Keep scene resilient: a bad visual mapping should not crash rendering.
        }
      }

      const explodeController = new ExplodeController(primitives);
      const xrayController = new XrayController(primitives);

      root.userData.explodeController = explodeController;
      root.userData.xrayController = xrayController;
      root.userData.connectionManager = connectionManager;
      root.userData.conduitRoutes = buildConduitRoutesMap(connections);
      root.userData.nodePositions = computeNodePositions(blueprint);

      let disposed = false;

      return {
        annotations: buildAnnotations(blueprint),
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
