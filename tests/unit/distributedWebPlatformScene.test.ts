import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import type { ExplodeController } from "@/engine/primitives/explodeController";
import { PRIMITIVE_DEFINITIONS } from "@/engine/primitives/primitiveRegistry";
import type {
  PrimitiveInstance,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import type { XrayController } from "@/engine/primitives/xrayController";
import {
  DISTRIBUTED_WEB_PLATFORM_CONNECTIONS,
  DISTRIBUTED_WEB_PLATFORM_PRIMITIVES,
  DISTRIBUTED_WEB_PLATFORM_SCENARIOS,
  DISTRIBUTED_WEB_PLATFORM_SCENE,
  DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  getDistributedWebPlatformScenario,
} from "@/engine/scenes/distributedWebPlatformScene";
import {
  DEFAULT_DEMO_TOPOLOGY_CONFIG,
  getSceneSimulationProfile,
  selectSceneSimulationFrame,
  selectSimulationFrame,
  validateSimulationConfig,
} from "@/engine/simulation";
import {
  SimulationVisualOverlay,
  bindSimulationToPrimitives,
  buildConduitRoutesMap,
  mapSimulationToPrimitiveBindings,
  mapSimulationToVisualPackets,
} from "@/engine/viewport/simulationAdapter";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

const ALL_PRIMITIVE_TYPES = Object.keys(
  PRIMITIVE_DEFINITIONS
) as PrimitiveType[];

const ALL_PRESETS: readonly ScenarioPresetId[] = [
  "nominal",
  "slow-database",
  "node-crash",
  "traffic-spike",
  "cache-failure",
];

describe("Distributed Web Platform Scene & Simulation Integration", () => {
  it("validates DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG and all 5 scenario presets", () => {
    const validated = validateSimulationConfig(
      DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG
    );
    expect(validated.id).toBe("demo-distributed-web-platform");
    expect(validated.nodes).toHaveLength(16);
    expect(validated.connections).toHaveLength(21);

    for (const presetId of ALL_PRESETS) {
      const scenario = getDistributedWebPlatformScenario(presetId);
      expect(scenario).toBe(DISTRIBUTED_WEB_PLATFORM_SCENARIOS[presetId]);
      expect(scenario.id).toBe(presetId);
    }

    expect(
      DISTRIBUTED_WEB_PLATFORM_SCENARIOS["slow-database"].faults[0]?.targetNodeId
    ).toBe("database-node");
    expect(
      DISTRIBUTED_WEB_PLATFORM_SCENARIOS["node-crash"].faults[0]?.targetNodeId
    ).toBe("service-api-1");
    expect(
      DISTRIBUTED_WEB_PLATFORM_SCENARIOS["cache-failure"].faults[0]?.targetNodeId
    ).toBe("cache-cluster");
  });

  it("resolves scene-aware simulation profiles while keeping selectSimulationFrame backward-compatible", () => {
    const rackProfile = getSceneSimulationProfile("demo-server-rack", "nominal");
    expect(rackProfile.config.id).toBe(DEFAULT_DEMO_TOPOLOGY_CONFIG.id);

    const defaultProfile = getSceneSimulationProfile(null, "slow-database");
    expect(defaultProfile.config.id).toBe(DEFAULT_DEMO_TOPOLOGY_CONFIG.id);

    const dwpProfile = getSceneSimulationProfile(
      "demo-distributed-web-platform",
      "node-crash"
    );
    expect(dwpProfile.config.id).toBe("demo-distributed-web-platform");
    expect(dwpProfile.scenario.faults[0]?.targetNodeId).toBe("service-api-1");

    const legacyFrame = selectSimulationFrame(2_500, "nominal");
    expect(Object.keys(legacyFrame.nodes)).toHaveLength(4);

    const dwpCrashFrame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      10_000,
      "node-crash"
    );
    expect(Object.keys(dwpCrashFrame.nodes)).toHaveLength(16);
    expect(dwpCrashFrame.nodes["service-api-1"]?.metrics.health).toBe(
      "offline"
    );
    expect(dwpCrashFrame.packets.length).toBeGreaterThan(0);

    const dwpSlowDbFrame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      10_000,
      "slow-database"
    );
    expect(dwpSlowDbFrame.nodes["database-node"]?.metrics.health).toBe(
      "degraded"
    );

    const dwpCacheFailFrame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      10_000,
      "cache-failure"
    );
    expect(dwpCacheFailFrame.nodes["cache-cluster"]?.metrics.health).toBe(
      "offline"
    );
  });

  it("builds DISTRIBUTED_WEB_PLATFORM_SCENE with all 15 primitive types, non-overlapping footprints, conduits, controllers, and clean disposal", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);

    const instance = sceneManager.loadScene(
      DISTRIBUTED_WEB_PLATFORM_SCENE,
      "desktop"
    );

    expect(instance.id).toBe("demo-distributed-web-platform");
    expect(instance.title).toBe("Distributed Web Platform");
    expect(instance.primitives).toHaveLength(
      DISTRIBUTED_WEB_PLATFORM_PRIMITIVES.length
    );
    expect(instance.connections).toHaveLength(
      DISTRIBUTED_WEB_PLATFORM_CONNECTIONS.length
    );
    expect(instance.annotations.length).toBeGreaterThanOrEqual(6);

    // Every canonical primitive type (all 15) is instantiated
    const presentTypes = new Set(instance.primitives!.map((p) => p.type));
    for (const type of ALL_PRIMITIVE_TYPES) {
      expect(presentTypes.has(type)).toBe(true);
    }

    // All primitives are grounded (y >= 0) and have non-overlapping XZ footprint pads
    const padBoxes = instance.primitives!.map((p) => {
      p.root.updateMatrixWorld(true);
      const pad = p.root.getObjectByName("footprint-pad")!;
      expect(pad).toBeDefined();
      const fullBox = new THREE.Box3().setFromObject(p.root);
      expect(fullBox.min.y).toBeGreaterThanOrEqual(-1e-5);
      return { id: p.id, box: new THREE.Box3().setFromObject(pad) };
    });

    for (let i = 0; i < padBoxes.length; i++) {
      for (let j = i + 1; j < padBoxes.length; j++) {
        const a = padBoxes[i]!;
        const b = padBoxes[j]!;
        const overlapsX = a.box.max.x > b.box.min.x && a.box.min.x < b.box.max.x;
        const overlapsZ = a.box.max.z > b.box.min.z && a.box.min.z < b.box.max.z;
        expect(
          overlapsX && overlapsZ,
          `Footprint overlap between ${a.id} and ${b.id}`
        ).toBe(false);
      }
    }

    // conduitRoutes exposes both connection.id and simulationConnectionId
    const conduitRoutes = instance.root.userData.conduitRoutes as Record<
      string,
      readonly (readonly [number, number, number])[]
    >;
    expect(conduitRoutes).toBeDefined();
    for (const conn of instance.connections!) {
      expect(conduitRoutes[conn.id]).toEqual(conn.points);
      if (conn.definition.simulationConnectionId) {
        expect(conduitRoutes[conn.definition.simulationConnectionId]).toEqual(
          conn.points
        );
      }
    }

    // ExplodeController integration (assembly + scoped primitive)
    const explodeCtrl = instance.root.userData
      .explodeController as ExplodeController;
    expect(explodeCtrl).toBeDefined();
    instance.setExplodeProgress?.(0.6);
    expect(explodeCtrl.getExplodeProgress()).toBeCloseTo(0.6, 5);
    explodeCtrl.setPrimitiveExplodeProgress("database-node", 1);
    expect(explodeCtrl.getExplodeProgress("database-node")).toBe(1);
    instance.setExplodeProgress?.(0);
    expect(explodeCtrl.getExplodeProgress("database-node")).toBe(0);

    // XrayController integration (global + scoped)
    const xrayCtrl = instance.root.userData.xrayController as XrayController;
    expect(xrayCtrl).toBeDefined();
    instance.setXrayEnabled?.(true, "database-node");
    expect(xrayCtrl.isXrayEnabled()).toBe(true);
    expect(xrayCtrl.getScopedPrimitiveId()).toBe("database-node");
    instance.setXrayEnabled?.(false);
    expect(xrayCtrl.isXrayEnabled()).toBe(false);

    // Resize updates outline scale cleanly
    instance.onResize?.({ width: 1280, height: 720, devicePixelRatio: 2 });

    // Clean disposal and reload cycle without GPU leaks
    sceneManager.unloadScene();
    expect(resources.getTrackedCounts().scene).toBe(0);
    expect(resources.getTrackedCounts().engine).toBe(1);

    sceneManager.loadScene(DISTRIBUTED_WEB_PLATFORM_SCENE, "desktop");
    sceneManager.unloadScene();
    expect(resources.getTrackedCounts()).toEqual({ engine: 1, scene: 0 });

    sceneManager.dispose();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
  });

  it("binds simulation frames to primitives with recovering window detection and safe missing-node fallbacks", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);
    const instance = sceneManager.loadScene(
      DISTRIBUTED_WEB_PLATFORM_SCENE,
      "desktop"
    );
    const primitives = instance.primitives!;

    // During node-crash (7s..15s), service-api-1 is offline
    const offlineFrame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      10_000,
      "node-crash"
    );
    bindSimulationToPrimitives(offlineFrame, primitives);
    const svc1 = primitives.find((p) => p.id === "service-api-1")!;
    const svc1Binding = svc1.root.userData.lastSimulationBinding;
    expect(svc1Binding.health).toBe("offline");

    // Immediately after recovery at 15s (within 1500ms window), health is "recovering"
    const recoveringFrame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      15_500,
      "node-crash"
    );
    const recoveringBindings = mapSimulationToPrimitiveBindings(
      recoveringFrame,
      primitives
    );
    const svc1Recovering = recoveringBindings.find(
      (b) => b.primitiveId === "service-api-1"
    );
    expect(svc1Recovering?.health).toBe("recovering");

    // After the 1500ms recovery window expires, health returns to "healthy"
    const recoveredHealthyFrame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      17_000,
      "node-crash"
    );
    const recoveredBindings = mapSimulationToPrimitiveBindings(
      recoveredHealthyFrame,
      primitives
    );
    const svc1Healthy = recoveredBindings.find(
      (b) => b.primitiveId === "service-api-1"
    );
    expect(svc1Healthy?.health).toBe("healthy");

    // Missing simulationNodeId is skipped; unknown simulationNodeId returns healthy zeroed default
    const spyApply = vi.fn();
    const unmappedPrim: PrimitiveInstance = {
      ...svc1,
      id: "unmapped-prim",
      simulationNodeId: undefined,
      applySimulationBinding: spyApply,
    };
    const unknownPrim: PrimitiveInstance = {
      ...svc1,
      id: "unknown-prim",
      simulationNodeId: "non-existent-sim-node",
      applySimulationBinding: spyApply,
    };
    const safeBindings = mapSimulationToPrimitiveBindings(offlineFrame, [
      unmappedPrim,
      unknownPrim,
    ]);
    expect(safeBindings).toHaveLength(1);
    expect(safeBindings[0]).toEqual({
      primitiveId: "unknown-prim",
      simulationNodeId: "non-existent-sim-node",
      health: "healthy",
      activeCount: 0,
      queueDepth: 0,
      maxQueueCapacity: 0,
      utilization: 0,
      processingLatencyMs: 0,
      requestCount: 0,
      errorCount: 0,
    });

    bindSimulationToPrimitives(offlineFrame, [unmappedPrim, unknownPrim]);
    expect(spyApply).toHaveBeenCalledTimes(1);

    sceneManager.dispose();
  });

  it("resolves packets via connection.id or simulationConnectionId and disables duplicate beacons when primitives are bound", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);
    const instance = sceneManager.loadScene(
      DISTRIBUTED_WEB_PLATFORM_SCENE,
      "desktop"
    );

    const routesMap = buildConduitRoutesMap(instance.connections!);
    const nodePositions = instance.root.userData.nodePositions as Record<
      string,
      readonly [number, number, number]
    >;

    const frame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      1_200,
      "nominal"
    );
    expect(frame.packets.length).toBeGreaterThan(0);

    // Every active packet maps via simulationConnectionId in routesMap
    const visualPackets = mapSimulationToVisualPackets(frame, routesMap, {
      nodePositions,
    });
    expect(visualPackets).toHaveLength(frame.packets.length);

    // Also resolves via connections list directly without prebuilt routesMap
    const viaConnections = mapSimulationToVisualPackets(frame, {}, {
      connections: instance.connections!,
      nodePositions,
    });
    expect(viaConnections).toHaveLength(frame.packets.length);

    // Overlay with primitives disables duplicate ground beacons and binds primitive health
    const overlay = new SimulationVisualOverlay(resources, routesMap, {
      nodePositions,
      connections: instance.connections!,
      primitives: instance.primitives!,
    });
    expect(
      overlay.group.getObjectByName("simulation-node-beacons-instanced")
    ).toBeUndefined();

    const crashFrame = selectSceneSimulationFrame(
      "demo-distributed-web-platform",
      10_000,
      "node-crash"
    );
    const changed = overlay.applySimulationFrame(crashFrame);
    expect(changed).toBe(true);
    expect(overlay.getActivePacketCount()).toBeGreaterThan(0);

    const svc1 = instance.primitives!.find((p) => p.id === "service-api-1")!;
    expect(svc1.root.userData.lastSimulationBinding.health).toBe("offline");

    overlay.dispose();
    sceneManager.dispose();
  });
});
