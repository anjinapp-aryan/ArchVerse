import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ResourceManager } from "@/engine/core/resourceManager";
import {
  PrimitiveAssetCache,
  joinGeometries,
} from "@/engine/primitives/geometryFactory";
import {
  PRIMITIVE_DEFINITIONS,
  createPrimitive,
  getPrimitiveDefinition,
  listPrimitiveDefinitions,
} from "@/engine/primitives/primitiveRegistry";
import type {
  PrimitiveHealthState,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";

const ALL_PRIMITIVE_TYPES: readonly PrimitiveType[] = [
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
];

const EXPECTED_PORTS: Record<PrimitiveType, readonly string[]> = {
  ClientCluster: ["out-http"],
  DNSResolver: ["in-net", "out-net"],
  CDNEdge: ["in-http", "out-http", "out-cache"],
  APIGateway: ["in-http", "out-http", "out-net"],
  LoadBalancer: ["in-http", "out-a", "out-b", "out-net"],
  ServiceDiscovery: ["in-net", "out-net", "ctrl-sync"],
  ServiceNode: ["in-http", "out-cache", "out-db", "out-msg", "out-net"],
  WorkerPool: ["in-msg", "out-db", "out-cache", "out-net"],
  CacheNode: ["in-cache", "out-db"],
  CacheCluster: ["in-cache", "out-db", "repl-sync"],
  MessageBroker: ["in-msg", "out-msg", "out-sub"],
  QueueNode: ["in-msg", "out-msg"],
  DatabaseNode: ["in-db", "out-repl"],
  ShardRing: ["in-db", "out-repl"],
  ReplicaSet: ["in-repl", "in-db", "out-db"],
};

describe("Phase 4 Infrastructure Primitives & Geometry Factory", () => {
  it("registers all 15 canonical primitive definitions", () => {
    const defs = listPrimitiveDefinitions();
    expect(defs).toHaveLength(15);

    for (const type of ALL_PRIMITIVE_TYPES) {
      expect(PRIMITIVE_DEFINITIONS[type]).toBeDefined();
      expect(getPrimitiveDefinition(type).type).toBe(type);
    }
  });

  it("builds all 15 primitives grounded (y >= 0) with expected ports, internal parts, and userData tags", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);

    for (const type of ALL_PRIMITIVE_TYPES) {
      const instance = createPrimitive(
        {
          id: `node-${type}`,
          type,
          displayName: `${type} Instance`,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        assets,
        resources
      );

      expect(instance.ports.map((p) => p.id)).toEqual(EXPECTED_PORTS[type]);
      expect(instance.internalParts.length).toBeGreaterThan(0);

      if (instance.hasInternalAssembly) {
        expect(instance.xrayShellMeshes.length).toBeGreaterThan(0);
      }

      // Check grounding
      instance.root.updateMatrixWorld(true);
      const bbox = new THREE.Box3().setFromObject(instance.root);
      expect(bbox.min.y).toBeGreaterThanOrEqual(-1e-5);

      // Check mesh tagging for Picker
      let taggedMeshCount = 0;
      instance.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          expect(obj.userData.primitiveId).toBe(`node-${type}`);
          taggedMeshCount++;
        }
      });
      expect(taggedMeshCount).toBeGreaterThan(0);

      for (const part of instance.internalParts) {
        part.object.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            expect(obj.userData.internalPartId).toBe(part.partId);
          }
        });
      }
    }

    resources.disposeScope("scene");
    expect(resources.getTrackedCounts().scene).toBe(0);
    resources.disposeAll();
  });

  it("isolates per-primitive X-Ray shell materials while sharing cached geometries", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);

    const svcA = createPrimitive(
      {
        id: "svc-a",
        type: "ServiceNode",
        displayName: "Service A",
        position: [-3, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    const cacheCountAfterFirst = assets.getGeometryCacheKeyCount();

    const svcB = createPrimitive(
      {
        id: "svc-b",
        type: "ServiceNode",
        displayName: "Service B",
        position: [3, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    // Second identical ServiceNode must reuse cached geometries (no new geometry keys)
    expect(assets.getGeometryCacheKeyCount()).toBe(cacheCountAfterFirst);

    const shellMatA = svcA.xrayShellMeshes[0]?.material as THREE.MeshToonMaterial;
    const shellMatB = svcB.xrayShellMeshes[0]?.material as THREE.MeshToonMaterial;
    expect(shellMatA).toBeInstanceOf(THREE.MeshToonMaterial);
    expect(shellMatB).toBeInstanceOf(THREE.MeshToonMaterial);
    expect(shellMatA).not.toBe(shellMatB);

    // Toggling X-Ray on svcA must not affect svcB
    shellMatA.transparent = true;
    shellMatA.opacity = 0.24;
    shellMatA.depthWrite = false;

    expect(shellMatB.opacity).toBe(1);
    expect(shellMatB.transparent).toBe(false);
    expect(shellMatB.depthWrite).toBe(true);

    svcA.dispose();
    // Disposing svcA must not break svcB's shared geometries
    expect(svcB.root.children.length).toBeGreaterThan(0);

    resources.disposeAll();
  });

  it("computes world port positions, normals, anchor, selection, and health binding without allocations", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);

    const gw = createPrimitive(
      {
        id: "gw-1",
        type: "APIGateway",
        displayName: "Gateway",
        position: [4, 0, -2],
        rotation: [0, Math.PI * 0.5, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );

    const portPos = gw.getWorldPortPosition("in-http");
    const portNormal = gw.getWorldPortNormal("in-http");
    const anchor = gw.getWorldAnchor();

    expect(portPos).not.toBeNull();
    expect(portNormal).not.toBeNull();
    expect(gw.getWorldPortPosition("missing")).toBeNull();
    expect(gw.getWorldPortNormal("missing")).toBeNull();

    // Local in-http is at (-width/2, 0.48, 0) with normal (-1, 0, 0).
    // Rotated +90 deg around Y maps (-1, 0, 0) -> (0, 0, 1).
    expect(portNormal!.x).toBeCloseTo(0, 4);
    expect(portNormal!.y).toBeCloseTo(0, 4);
    expect(portNormal!.z).toBeCloseTo(1, 4);
    expect(portPos!.x).toBeCloseTo(4, 4);
    expect(portPos!.z).toBeGreaterThan(-2);
    expect(anchor.x).toBeCloseTo(4, 4);
    expect(anchor.z).toBeCloseTo(-2, 4);

    const selectionFrame = gw.root.getObjectByName("selection-frame");
    expect(selectionFrame?.visible).toBe(false);
    gw.setSelected?.(true);
    expect(selectionFrame?.visible).toBe(true);
    gw.setSelected?.(false);
    expect(selectionFrame?.visible).toBe(false);

    const beacon = gw.root.getObjectByName(
      "health-indicator-beacon"
    ) as THREE.Mesh;
    expect(beacon).toBeInstanceOf(THREE.Mesh);
    const states: readonly PrimitiveHealthState[] = [
      "healthy",
      "degraded",
      "offline",
      "recovering",
    ];
    for (const health of states) {
      gw.applySimulationBinding?.({
        primitiveId: "gw-1",
        simulationNodeId: "sim-gw-1",
        health,
        activeCount: 4,
        queueDepth: 1,
        maxQueueCapacity: 20,
        utilization: 0.4,
        processingLatencyMs: 12,
        requestCount: 100,
        errorCount: 0,
      });
      expect(beacon.material).toBe(assets.getHealthMaterial(health));
    }

    resources.disposeAll();
  });

  it("joins geometries with clean y >= 0 grounding", () => {
    const resources = new ResourceManager();
    const boxA = new THREE.BoxGeometry(1, 0.5, 1);
    const boxB = new THREE.BoxGeometry(0.5, 0.5, 0.5);

    const merged = joinGeometries(
      [
        { geometry: boxA, position: [0, -0.2, 0] },
        { geometry: boxB, position: [0, 0.5, 0] },
      ],
      resources,
      { groundToZero: true, layerSeparation: 0.002 }
    );

    merged.computeBoundingBox();
    expect(merged.boundingBox).not.toBeNull();
    expect(merged.boundingBox!.min.y).toBeGreaterThanOrEqual(0);

    boxA.dispose();
    boxB.dispose();
    resources.disposeAll();
  });
});
