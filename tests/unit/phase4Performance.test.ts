import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { ConnectionManager } from "@/engine/primitives/connectivity";
import { ExplodeController } from "@/engine/primitives/explodeController";
import { PrimitiveAssetCache } from "@/engine/primitives/geometryFactory";
import { createPrimitive } from "@/engine/primitives/primitiveRegistry";
import type {
  ConnectionDefinition,
  PrimitiveConfig,
  PrimitiveInstance,
} from "@/engine/primitives/primitiveTypes";
import { XrayController } from "@/engine/primitives/xrayController";
import { DISTRIBUTED_WEB_PLATFORM_SCENE } from "@/engine/scenes/distributedWebPlatformScene";

const STRESS_PRIMITIVES: readonly PrimitiveConfig[] = [
  // Row 0: Entry & Edge (4)
  { id: "stress-client-1", type: "ClientCluster", displayName: "Client 1", position: [-12, 0, -4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-client-2", type: "ClientCluster", displayName: "Client 2", position: [-12, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-dns-1", type: "DNSResolver", displayName: "DNS 1", position: [-8, 0, -6], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-cdn-1", type: "CDNEdge", displayName: "CDN 1", position: [-8, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },

  // Row 1: Ingress & Traffic (5)
  { id: "stress-gw-1", type: "APIGateway", displayName: "Gateway 1", position: [-4, 0, -4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-gw-2", type: "APIGateway", displayName: "Gateway 2", position: [-4, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-disc-1", type: "ServiceDiscovery", displayName: "Discovery 1", position: [0, 0, -8], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-lb-1", type: "LoadBalancer", displayName: "LB 1", position: [0, 0, -4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-lb-2", type: "LoadBalancer", displayName: "LB 2", position: [0, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },

  // Row 2: Compute Pool (4)
  { id: "stress-svc-1", type: "ServiceNode", displayName: "Service 1", position: [4, 0, -6], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-svc-2", type: "ServiceNode", displayName: "Service 2", position: [4, 0, -2], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-svc-3", type: "ServiceNode", displayName: "Service 3", position: [4, 0, 2], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-svc-4", type: "ServiceNode", displayName: "Service 4", position: [4, 0, 6], rotation: [0, 0, 0], scale: [1, 1, 1] },

  // Row 3: Cache & Messaging (7)
  { id: "stress-cache-cluster-1", type: "CacheCluster", displayName: "Cache Cluster", position: [8, 0, -8], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-cache-1", type: "CacheNode", displayName: "Cache 1", position: [8, 0, -4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-cache-2", type: "CacheNode", displayName: "Cache 2", position: [8, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-broker-1", type: "MessageBroker", displayName: "Broker 1", position: [8, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-broker-2", type: "MessageBroker", displayName: "Broker 2", position: [8, 0, 8], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-queue-1", type: "QueueNode", displayName: "Queue 1", position: [12, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-queue-2", type: "QueueNode", displayName: "Queue 2", position: [12, 0, 8], rotation: [0, 0, 0], scale: [1, 1, 1] },

  // Row 4: Workers & Persistence (6)
  { id: "stress-worker-1", type: "WorkerPool", displayName: "Worker 1", position: [16, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-worker-2", type: "WorkerPool", displayName: "Worker 2", position: [16, 0, 8], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-db-1", type: "DatabaseNode", displayName: "DB 1", position: [12, 0, -6], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-db-2", type: "DatabaseNode", displayName: "DB 2", position: [12, 0, -2], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-shard-1", type: "ShardRing", displayName: "Shard Ring", position: [12, 0, 0.5], rotation: [0, 0, 0], scale: [1, 1, 1] },
  { id: "stress-replica-1", type: "ReplicaSet", displayName: "Replica Set", position: [16, 0, -3], rotation: [0, 0, 0], scale: [1, 1, 1] },
];

const STRESS_CONNECTIONS: readonly ConnectionDefinition[] = [
  { id: "sc-01", sourcePrimitiveId: "stress-client-1", sourcePortId: "out-http", targetPrimitiveId: "stress-dns-1", targetPortId: "in-net", routingStyle: "elbow" },
  { id: "sc-02", sourcePrimitiveId: "stress-client-1", sourcePortId: "out-http", targetPrimitiveId: "stress-cdn-1", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-03", sourcePrimitiveId: "stress-client-2", sourcePortId: "out-http", targetPrimitiveId: "stress-cdn-1", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-04", sourcePrimitiveId: "stress-client-2", sourcePortId: "out-http", targetPrimitiveId: "stress-gw-2", targetPortId: "in-http", routingStyle: "straight" },
  { id: "sc-05", sourcePrimitiveId: "stress-dns-1", sourcePortId: "out-net", targetPrimitiveId: "stress-gw-1", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-06", sourcePrimitiveId: "stress-dns-1", sourcePortId: "out-net", targetPrimitiveId: "stress-gw-2", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-07", sourcePrimitiveId: "stress-cdn-1", sourcePortId: "out-http", targetPrimitiveId: "stress-gw-1", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-08", sourcePrimitiveId: "stress-cdn-1", sourcePortId: "out-cache", targetPrimitiveId: "stress-cache-1", targetPortId: "in-cache", routingStyle: "routed", waypoints: [[-6, 0.5, 0], [6, 0.5, -4]] },
  { id: "sc-09", sourcePrimitiveId: "stress-gw-1", sourcePortId: "out-http", targetPrimitiveId: "stress-lb-1", targetPortId: "in-http", routingStyle: "straight" },
  { id: "sc-10", sourcePrimitiveId: "stress-gw-2", sourcePortId: "out-http", targetPrimitiveId: "stress-lb-2", targetPortId: "in-http", routingStyle: "straight" },
  { id: "sc-11", sourcePrimitiveId: "stress-gw-1", sourcePortId: "out-net", targetPrimitiveId: "stress-disc-1", targetPortId: "in-net", routingStyle: "elbow" },
  { id: "sc-12", sourcePrimitiveId: "stress-gw-2", sourcePortId: "out-net", targetPrimitiveId: "stress-disc-1", targetPortId: "in-net", routingStyle: "elbow" },
  { id: "sc-13", sourcePrimitiveId: "stress-disc-1", sourcePortId: "out-net", targetPrimitiveId: "stress-svc-1", targetPortId: "out-net", routingStyle: "elbow" },
  { id: "sc-14", sourcePrimitiveId: "stress-disc-1", sourcePortId: "out-net", targetPrimitiveId: "stress-svc-2", targetPortId: "out-net", routingStyle: "elbow" },
  { id: "sc-15", sourcePrimitiveId: "stress-lb-1", sourcePortId: "out-a", targetPrimitiveId: "stress-svc-1", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-16", sourcePrimitiveId: "stress-lb-1", sourcePortId: "out-b", targetPrimitiveId: "stress-svc-2", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-17", sourcePrimitiveId: "stress-lb-2", sourcePortId: "out-a", targetPrimitiveId: "stress-svc-3", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-18", sourcePrimitiveId: "stress-lb-2", sourcePortId: "out-b", targetPrimitiveId: "stress-svc-4", targetPortId: "in-http", routingStyle: "elbow" },
  { id: "sc-19", sourcePrimitiveId: "stress-svc-1", sourcePortId: "out-cache", targetPrimitiveId: "stress-cache-cluster-1", targetPortId: "in-cache", routingStyle: "elbow" },
  { id: "sc-20", sourcePrimitiveId: "stress-svc-2", sourcePortId: "out-cache", targetPrimitiveId: "stress-cache-1", targetPortId: "in-cache", routingStyle: "elbow" },
  { id: "sc-21", sourcePrimitiveId: "stress-svc-3", sourcePortId: "out-cache", targetPrimitiveId: "stress-cache-2", targetPortId: "in-cache", routingStyle: "elbow" },
  { id: "sc-22", sourcePrimitiveId: "stress-svc-4", sourcePortId: "out-cache", targetPrimitiveId: "stress-cache-cluster-1", targetPortId: "in-cache", routingStyle: "elbow" },
  { id: "sc-23", sourcePrimitiveId: "stress-svc-1", sourcePortId: "out-db", targetPrimitiveId: "stress-db-1", targetPortId: "in-db", routingStyle: "elbow" },
  { id: "sc-24", sourcePrimitiveId: "stress-svc-2", sourcePortId: "out-db", targetPrimitiveId: "stress-db-2", targetPortId: "in-db", routingStyle: "elbow" },
  { id: "sc-25", sourcePrimitiveId: "stress-svc-3", sourcePortId: "out-db", targetPrimitiveId: "stress-shard-1", targetPortId: "in-db", routingStyle: "elbow" },
  { id: "sc-26", sourcePrimitiveId: "stress-svc-4", sourcePortId: "out-db", targetPrimitiveId: "stress-shard-1", targetPortId: "in-db", routingStyle: "elbow" },
  { id: "sc-27", sourcePrimitiveId: "stress-svc-1", sourcePortId: "out-msg", targetPrimitiveId: "stress-broker-1", targetPortId: "in-msg", routingStyle: "elbow" },
  { id: "sc-28", sourcePrimitiveId: "stress-svc-2", sourcePortId: "out-msg", targetPrimitiveId: "stress-broker-1", targetPortId: "in-msg", routingStyle: "elbow" },
  { id: "sc-29", sourcePrimitiveId: "stress-svc-3", sourcePortId: "out-msg", targetPrimitiveId: "stress-broker-2", targetPortId: "in-msg", routingStyle: "elbow" },
  { id: "sc-30", sourcePrimitiveId: "stress-svc-4", sourcePortId: "out-msg", targetPrimitiveId: "stress-broker-2", targetPortId: "in-msg", routingStyle: "elbow" },
  { id: "sc-31", sourcePrimitiveId: "stress-broker-1", sourcePortId: "out-msg", targetPrimitiveId: "stress-queue-1", targetPortId: "in-msg", routingStyle: "straight" },
  { id: "sc-32", sourcePrimitiveId: "stress-broker-2", sourcePortId: "out-msg", targetPrimitiveId: "stress-queue-2", targetPortId: "in-msg", routingStyle: "straight" },
  { id: "sc-33", sourcePrimitiveId: "stress-queue-1", sourcePortId: "out-msg", targetPrimitiveId: "stress-worker-1", targetPortId: "in-msg", routingStyle: "straight" },
  { id: "sc-34", sourcePrimitiveId: "stress-queue-2", sourcePortId: "out-msg", targetPrimitiveId: "stress-worker-2", targetPortId: "in-msg", routingStyle: "straight" },
  { id: "sc-35", sourcePrimitiveId: "stress-worker-1", sourcePortId: "out-db", targetPrimitiveId: "stress-db-1", targetPortId: "in-db", routingStyle: "elbow" },
  { id: "sc-36", sourcePrimitiveId: "stress-worker-2", sourcePortId: "out-db", targetPrimitiveId: "stress-db-2", targetPortId: "in-db", routingStyle: "elbow" },
  { id: "sc-37", sourcePrimitiveId: "stress-worker-1", sourcePortId: "out-cache", targetPrimitiveId: "stress-cache-2", targetPortId: "in-cache", routingStyle: "elbow" },
  { id: "sc-38", sourcePrimitiveId: "stress-cache-cluster-1", sourcePortId: "out-db", targetPrimitiveId: "stress-db-1", targetPortId: "in-db", routingStyle: "straight" },
  { id: "sc-39", sourcePrimitiveId: "stress-cache-1", sourcePortId: "out-db", targetPrimitiveId: "stress-db-2", targetPortId: "in-db", routingStyle: "straight" },
  { id: "sc-40", sourcePrimitiveId: "stress-cache-2", sourcePortId: "out-db", targetPrimitiveId: "stress-shard-1", targetPortId: "in-db", routingStyle: "straight" },
  { id: "sc-41", sourcePrimitiveId: "stress-db-1", sourcePortId: "out-repl", targetPrimitiveId: "stress-replica-1", targetPortId: "in-repl", routingStyle: "elbow" },
  { id: "sc-42", sourcePrimitiveId: "stress-db-2", sourcePortId: "out-repl", targetPrimitiveId: "stress-replica-1", targetPortId: "in-repl", routingStyle: "elbow" },
  { id: "sc-43", sourcePrimitiveId: "stress-shard-1", sourcePortId: "out-repl", targetPrimitiveId: "stress-replica-1", targetPortId: "in-repl", routingStyle: "elbow" },
];

describe("Phase 4 Stress Benchmark (20+ Primitives, 30+ Connections & Scene Reload)", () => {
  it("builds 26 primitives & 43 connections with shared geometryFactory cache, runs 50x selection/explode/X-Ray cycles, and reloads 10x with zero leaks", () => {
    expect(STRESS_PRIMITIVES.length).toBeGreaterThanOrEqual(20);
    expect(STRESS_CONNECTIONS.length).toBeGreaterThanOrEqual(30);

    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);
    const sceneGroup = new THREE.Group();

    const buildStart = performance.now();

    const primitives: PrimitiveInstance[] = [];
    for (const cfg of STRESS_PRIMITIVES) {
      const instance = createPrimitive(cfg, assets, resources);
      primitives.push(instance);
      sceneGroup.add(instance.root);
    }

    const connectionManager = new ConnectionManager({
      resources,
      primitives,
      parent: sceneGroup,
    });
    for (const connDef of STRESS_CONNECTIONS) {
      connectionManager.createConnection(connDef);
    }

    const explodeController = new ExplodeController(primitives);
    const xrayController = new XrayController(primitives);

    const buildMs = Number((performance.now() - buildStart).toFixed(2));

    expect(primitives).toHaveLength(STRESS_PRIMITIVES.length);
    expect(connectionManager.listConnections()).toHaveLength(
      STRESS_CONNECTIONS.length
    );

    // Measure shared geometryFactory cache efficiency across all primitives
    const uniquePrimitiveGeometries = new Set<THREE.BufferGeometry>();
    let totalPrimitiveRenderables = 0;
    for (const primitive of primitives) {
      primitive.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          totalPrimitiveRenderables += 1;
          if (obj.geometry instanceof THREE.BufferGeometry) {
            uniquePrimitiveGeometries.add(obj.geometry);
          }
        }
      });
    }

    const geometriesTracked = uniquePrimitiveGeometries.size;
    const geometryCacheKeys = assets.getGeometryCacheKeyCount();
    expect(totalPrimitiveRenderables).toBeGreaterThan(geometriesTracked);
    expect(geometryCacheKeys).toBeGreaterThan(0);

    // 50x repeated selection / deselection across primitives and connections
    const selectionStart = performance.now();
    for (let i = 0; i < 50; i++) {
      const prim = primitives[i % primitives.length]!;
      const conn = STRESS_CONNECTIONS[i % STRESS_CONNECTIONS.length]!;
      prim.setSelected?.(true);
      connectionManager.setSelectedConnection(conn.id);
      prim.setSelected?.(false);
      connectionManager.setSelectedConnection(null);
    }
    const selectionCycleMs = Number(
      (performance.now() - selectionStart).toFixed(2)
    );
    expect(connectionManager.getSelectedConnectionId()).toBeNull();

    // Capture rest positions before 50x explode/collapse cycles
    const restSnapshot = primitives.map((p) =>
      p.internalParts.map((part) => part.object.position.clone())
    );

    // 50x repeated explode / collapse (0 -> 0.5 -> 1 -> 0)
    const explodeStart = performance.now();
    for (let i = 0; i < 50; i++) {
      explodeController.setExplodeProgress(0);
      explodeController.setExplodeProgress(0.5);
      explodeController.setExplodeProgress(1);
      explodeController.setExplodeProgress(0);
    }
    const explodeCycleMs = Number((performance.now() - explodeStart).toFixed(2));

    // Confirm exact rest restoration after 50 cycles
    for (let pIdx = 0; pIdx < primitives.length; pIdx++) {
      const p = primitives[pIdx]!;
      for (let partIdx = 0; partIdx < p.internalParts.length; partIdx++) {
        const part = p.internalParts[partIdx]!;
        const rest = restSnapshot[pIdx]![partIdx]!;
        expect(part.object.position.distanceTo(rest)).toBeLessThan(1e-6);
      }
    }

    // 50x repeated X-Ray toggle (global & scoped)
    const xrayStart = performance.now();
    for (let i = 0; i < 50; i++) {
      const scopedId = primitives[i % primitives.length]!.id;
      xrayController.setXrayEnabled(true);
      xrayController.setXrayEnabled(true, scopedId);
      xrayController.setXrayEnabled(false);
    }
    const xrayCycleMs = Number((performance.now() - xrayStart).toFixed(2));
    expect(xrayController.isXrayEnabled()).toBe(false);
    expect(xrayController.getScopedPrimitiveId()).toBeNull();

    // Dispose stress scene resources cleanly
    connectionManager.disposeAll();
    explodeController.dispose();
    xrayController.dispose();
    for (const primitive of primitives) {
      primitive.dispose();
    }
    assets.dispose();
    resources.disposeAll();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });

    // 10x repeated SceneManager loadScene(DISTRIBUTED_WEB_PLATFORM_SCENE) / unloadScene()
    const reloadResources = new ResourceManager();
    const sceneManager = new SceneManager(reloadResources);

    // Prime engine-scope count check from first load/unload
    sceneManager.loadScene(DISTRIBUTED_WEB_PLATFORM_SCENE, "desktop");
    sceneManager.unloadScene();
    const baselineEngineCount = reloadResources.getTrackedCounts().engine;
    expect(reloadResources.getTrackedCounts().scene).toBe(0);

    const reloadStart = performance.now();
    for (let i = 0; i < 10; i++) {
      const instance = sceneManager.loadScene(
        DISTRIBUTED_WEB_PLATFORM_SCENE,
        "desktop"
      );
      expect(instance.primitives).toHaveLength(16);
      expect(instance.connections).toHaveLength(21);
      sceneManager.unloadScene();
      const counts = reloadResources.getTrackedCounts();
      expect(counts.scene).toBe(0);
      expect(counts.engine).toBe(baselineEngineCount);
    }
    const reloadCycleMs = Number((performance.now() - reloadStart).toFixed(2));

    sceneManager.dispose();
    expect(reloadResources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });

    const metrics = {
      primitivesCount: primitives.length,
      connectionsCount: STRESS_CONNECTIONS.length,
      totalPrimitiveRenderables,
      geometriesTracked,
      geometryCacheKeys,
      buildMs,
      selectionCycleMs,
      explodeCycleMs,
      xrayCycleMs,
      reloadCycleMs,
    };

    console.log("[ArchVerse Phase 4 Performance Benchmark]", metrics);

    expect(buildMs).toBeLessThan(5000);
    expect(explodeCycleMs).toBeLessThan(2000);
    expect(xrayCycleMs).toBeLessThan(2000);
    expect(reloadCycleMs).toBeLessThan(5000);
  });
});
