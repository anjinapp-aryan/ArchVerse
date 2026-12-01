import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import {
  CONDUIT_SELECTED_COLOR,
  ConnectionManager,
  ConnectionValidationError,
  PORT_TYPE_COLORS,
  computeConduitRoute,
} from "@/engine/primitives/connectivity";
import { PrimitiveAssetCache } from "@/engine/primitives/geometryFactory";
import {
  PORT_COMPATIBILITY_MATRIX,
  arePortsCompatible,
  getCompatiblePortTypes,
} from "@/engine/primitives/ports";
import { createPrimitive } from "@/engine/primitives/primitiveRegistry";
import {
  validateAssemblyDefinition,
  validateConnectionDefinition,
  validatePrimitiveConfig,
} from "@/engine/primitives/primitiveSchema";
import type {
  PrimitiveInstance,
  PrimitivePort,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import { DISTRIBUTED_WEB_PLATFORM_SCENE } from "@/engine/scenes/distributedWebPlatformScene";
import {
  auditMeshGeometry,
  auditPrimitiveFootprints,
} from "../helpers/geometryAudit";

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

function makePort(overrides: Partial<PrimitivePort>): PrimitivePort {
  return {
    id: "port-1",
    parentPrimitiveId: "prim-a",
    portType: "http",
    direction: "output",
    localPosition: [0, 0.5, 0],
    normal: [1, 0, 0],
    capacity: 10,
    compatibleWith: ["http"],
    ...overrides,
  };
}

describe("Phase 4 Port Compatibility, Conduit Routing & ConnectionManager", () => {
  it("enforces port compatibility matrix, directionality, overrides, and self-port rejection", () => {
    // Matrix lookups
    expect(PORT_COMPATIBILITY_MATRIX.http).toEqual(["http", "network", "generic"]);
    expect(PORT_COMPATIBILITY_MATRIX.database).toEqual([
      "database",
      "replication",
      "generic",
    ]);
    expect(
      getCompatiblePortTypes(
        makePort({ portType: "messaging", compatibleWith: [] })
      )
    ).toEqual(["messaging", "generic"]);

    // Directionality: input cannot emit, output cannot receive, bidirectional works both ways
    const inputPort = makePort({
      id: "in-http",
      parentPrimitiveId: "prim-a",
      portType: "http",
      direction: "input",
      compatibleWith: ["http", "network", "generic"],
    });
    const outputPort = makePort({
      id: "out-http",
      parentPrimitiveId: "prim-b",
      portType: "http",
      direction: "output",
      compatibleWith: ["http", "network", "generic"],
    });
    const bidirNetPort = makePort({
      id: "bidir-net",
      parentPrimitiveId: "prim-c",
      portType: "network",
      direction: "bidirectional",
      compatibleWith: ["network", "http", "generic"],
    });

    expect(arePortsCompatible(inputPort, outputPort).compatible).toBe(false);
    expect(arePortsCompatible(outputPort, outputPort).compatible).toBe(false);
    expect(arePortsCompatible(outputPort, inputPort)).toEqual({
      compatible: true,
    });
    expect(arePortsCompatible(outputPort, bidirNetPort)).toEqual({
      compatible: true,
    });
    expect(arePortsCompatible(bidirNetPort, inputPort)).toEqual({
      compatible: true,
    });

    // Self-port rejection (same primitive AND same port id)
    const selfLoop = arePortsCompatible(bidirNetPort, bidirNetPort);
    expect(selfLoop.compatible).toBe(false);
    expect(selfLoop.reason).toMatch(/Self-port loop/i);

    // Protocol mismatch & explicit target compatibleWith narrowing
    const defaultDbInput = makePort({
      id: "in-db",
      parentPrimitiveId: "db-1",
      portType: "database",
      direction: "input",
      compatibleWith: [],
    });
    const strictDbInput = makePort({
      id: "in-db-strict",
      parentPrimitiveId: "db-2",
      portType: "database",
      direction: "input",
      compatibleWith: ["database"],
    });
    const httpToDb = arePortsCompatible(outputPort, strictDbInput);
    expect(httpToDb.compatible).toBe(false);
    expect(httpToDb.reason).toMatch(/incompatible/i);

    const genericOutput = makePort({
      id: "out-gen",
      parentPrimitiveId: "ctrl-1",
      portType: "generic",
      direction: "output",
      compatibleWith: ["database", "generic"],
    });
    const allowedByMatrix = arePortsCompatible(genericOutput, defaultDbInput);
    expect(allowedByMatrix.compatible).toBe(true);

    const genericToStrictDb = arePortsCompatible(genericOutput, strictDbInput);
    expect(genericToStrictDb.compatible).toBe(false);
    expect(genericToStrictDb.reason).toMatch(/restricts compatible types/i);

    const strictCacheInput = makePort({
      id: "in-cache",
      parentPrimitiveId: "cache-1",
      portType: "cache",
      direction: "input",
      compatibleWith: ["cache"],
    });
    const genericToStrictCache = arePortsCompatible(
      genericOutput,
      strictCacheInput
    );
    expect(genericToStrictCache.compatible).toBe(false);
    expect(genericToStrictCache.reason).toMatch(/incompatible/i);
  });

  it("throws typed ConnectionValidationError for self-port, incompatible port, missing primitive/port, duplicate, and port capacity exhaustion", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);
    const parent = new THREE.Group();

    const client = createPrimitive(
      {
        id: "client-1",
        type: "ClientCluster",
        displayName: "Client 1",
        position: [-6, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    const gw = createPrimitive(
      {
        id: "gw-1",
        type: "APIGateway",
        displayName: "Gateway 1",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    const db = createPrimitive(
      {
        id: "db-1",
        type: "DatabaseNode",
        displayName: "DB 1",
        position: [6, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );

    // Wrap gw with a capacity=2 input port to verify capacity exhaustion deterministically
    const limitedGw: PrimitiveInstance = {
      ...gw,
      ports: gw.ports.map((port) =>
        port.id === "in-http" ? { ...port, capacity: 2 } : port
      ),
    };

    const manager = new ConnectionManager({
      resources,
      primitives: [client, limitedGw, db],
      parent,
    });

    // Self-port rejection
    expect(() =>
      manager.createConnection({
        id: "self-conn",
        sourcePrimitiveId: "gw-1",
        sourcePortId: "out-net",
        targetPrimitiveId: "gw-1",
        targetPortId: "out-net",
      })
    ).toThrowError(ConnectionValidationError);

    try {
      manager.createConnection({
        id: "self-conn",
        sourcePrimitiveId: "gw-1",
        sourcePortId: "out-net",
        targetPrimitiveId: "gw-1",
        targetPortId: "out-net",
      });
    } catch (err) {
      expect(err).toBeInstanceOf(ConnectionValidationError);
      expect((err as ConnectionValidationError).code).toBe("INVALID_DEFINITION");
    }

    // Incompatible port error
    try {
      manager.createConnection({
        id: "bad-proto",
        sourcePrimitiveId: "client-1",
        sourcePortId: "out-http",
        targetPrimitiveId: "db-1",
        targetPortId: "in-db",
      });
      expect.unreachable("Expected INCOMPATIBLE_PORTS error");
    } catch (err) {
      expect(err).toBeInstanceOf(ConnectionValidationError);
      expect((err as ConnectionValidationError).code).toBe("INCOMPATIBLE_PORTS");
    }

    // Missing primitive & missing port
    try {
      manager.createConnection({
        id: "missing-prim",
        sourcePrimitiveId: "ghost-1",
        sourcePortId: "out-http",
        targetPrimitiveId: "gw-1",
        targetPortId: "in-http",
      });
      expect.unreachable("Expected MISSING_PRIMITIVE error");
    } catch (err) {
      expect(err).toBeInstanceOf(ConnectionValidationError);
      expect((err as ConnectionValidationError).code).toBe("MISSING_PRIMITIVE");
    }

    try {
      manager.createConnection({
        id: "missing-port",
        sourcePrimitiveId: "client-1",
        sourcePortId: "out-http",
        targetPrimitiveId: "gw-1",
        targetPortId: "does-not-exist",
      });
      expect.unreachable("Expected MISSING_PORT error");
    } catch (err) {
      expect(err).toBeInstanceOf(ConnectionValidationError);
      expect((err as ConnectionValidationError).code).toBe("MISSING_PORT");
    }

    // Disconnected port query before creation
    expect(manager.getConnectionsForPrimitive("gw-1")).toHaveLength(0);
    expect(manager.getPortUsage("gw-1", "in-http")).toBe(0);

    // Capacity = 2: first two succeed, duplicate id fails, third connection exceeds capacity
    manager.createConnection({
      id: "c-1",
      sourcePrimitiveId: "client-1",
      sourcePortId: "out-http",
      targetPrimitiveId: "gw-1",
      targetPortId: "in-http",
    });

    try {
      manager.createConnection({
        id: "c-1",
        sourcePrimitiveId: "client-1",
        sourcePortId: "out-http",
        targetPrimitiveId: "gw-1",
        targetPortId: "in-http",
      });
      expect.unreachable("Expected DUPLICATE_CONNECTION error");
    } catch (err) {
      expect(err).toBeInstanceOf(ConnectionValidationError);
      expect((err as ConnectionValidationError).code).toBe("DUPLICATE_CONNECTION");
    }

    manager.createConnection({
      id: "c-2",
      sourcePrimitiveId: "client-1",
      sourcePortId: "out-http",
      targetPrimitiveId: "gw-1",
      targetPortId: "in-http",
    });

    expect(manager.getPortUsage("gw-1", "in-http")).toBe(2);
    expect(manager.getConnectionsForPrimitive("gw-1")).toHaveLength(2);
    expect(manager.getConnectionsForPrimitive("db-1")).toHaveLength(0);

    try {
      manager.createConnection({
        id: "c-3-over-cap",
        sourcePrimitiveId: "client-1",
        sourcePortId: "out-http",
        targetPrimitiveId: "gw-1",
        targetPortId: "in-http",
      });
      expect.unreachable("Expected PORT_CAPACITY_EXCEEDED error");
    } catch (err) {
      expect(err).toBeInstanceOf(ConnectionValidationError);
      expect((err as ConnectionValidationError).code).toBe(
        "PORT_CAPACITY_EXCEEDED"
      );
    }

    expect(manager.removeConnection("c-2")).toBe(true);
    expect(manager.getPortUsage("gw-1", "in-http")).toBe(1);
    expect(manager.getConnectionsForPrimitive("gw-1")).toHaveLength(1);

    manager.disposeAll();
    expect(manager.listConnections()).toHaveLength(0);
    expect(parent.children).toHaveLength(0);

    resources.disposeScope("scene");
    expect(resources.getTrackedCounts().scene).toBe(0);
    resources.disposeAll();
  });

  it("computes deterministic straight/elbow/routed routes, builds chevron & hit meshes, supports setSelectedConnection, and disposes cleanly", () => {
    const straightA = computeConduitRoute(
      [0, 0.5, 0],
      [4, 0.5, 2],
      [1, 0, 0],
      [-1, 0, 0],
      "straight"
    );
    const straightB = computeConduitRoute(
      [0, 0.5, 0],
      [4, 0.5, 2],
      [1, 0, 0],
      [-1, 0, 0],
      "straight"
    );
    expect(straightA).toEqual([
      [0, 0.5, 0],
      [4, 0.5, 2],
    ]);
    expect(straightA).toEqual(straightB);

    const elbowA = computeConduitRoute(
      [0, 0.5, 0],
      [5, 0.5, 3],
      [1, 0, 0],
      [-1, 0, 0],
      "elbow"
    );
    const elbowB = computeConduitRoute(
      [0, 0.5, 0],
      [5, 0.5, 3],
      [1, 0, 0],
      [-1, 0, 0],
      "elbow"
    );
    expect(elbowA).toEqual(elbowB);
    expect(elbowA.length).toBeGreaterThanOrEqual(4);
    expect(elbowA[0]).toEqual([0, 0.5, 0]);
    expect(elbowA[elbowA.length - 1]).toEqual([5, 0.5, 3]);
    // Every segment in an orthogonal elbow route changes along one axis at a time
    for (let i = 0; i < elbowA.length - 1; i++) {
      const a = elbowA[i]!;
      const b = elbowA[i + 1]!;
      const changedAxes =
        (Math.abs(b[0] - a[0]) > 1e-5 ? 1 : 0) +
        (Math.abs(b[1] - a[1]) > 1e-5 ? 1 : 0) +
        (Math.abs(b[2] - a[2]) > 1e-5 ? 1 : 0);
      expect(changedAxes).toBe(1);
    }

    const routedA = computeConduitRoute(
      [0, 0.5, 0],
      [6, 0.5, 4],
      [1, 0, 0],
      [0, 0, -1],
      "routed",
      [
        [2, 0.5, 0],
        [2, 0.5, 2.5],
        [6, 0.5, 2.5],
      ]
    );
    const routedB = computeConduitRoute(
      [0, 0.5, 0],
      [6, 0.5, 4],
      [1, 0, 0],
      [0, 0, -1],
      "routed",
      [
        [2, 0.5, 0],
        [2, 0.5, 2.5],
        [6, 0.5, 2.5],
      ]
    );
    expect(routedA).toEqual(routedB);
    expect(routedA).toContainEqual([2, 0.5, 2.5]);

    // Managed ConnectionManager instance checks
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);
    const parent = new THREE.Group();

    const gw = createPrimitive(
      {
        id: "gw",
        type: "APIGateway",
        displayName: "Gateway",
        position: [-4, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    const lb = createPrimitive(
      {
        id: "lb",
        type: "LoadBalancer",
        displayName: "Load Balancer",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    const svc = createPrimitive(
      {
        id: "svc",
        type: "ServiceNode",
        displayName: "Service",
        position: [4, 0, 2],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );

    const manager = new ConnectionManager({
      resources,
      primitives: [gw, lb, svc],
      parent,
    });

    const connStraight = manager.createConnection({
      id: "conn-straight",
      sourcePrimitiveId: "gw",
      sourcePortId: "out-http",
      targetPrimitiveId: "lb",
      targetPortId: "in-http",
      routingStyle: "straight",
      label: "Ingress HTTP",
    });

    const connRouted = manager.createConnection({
      id: "conn-routed",
      sourcePrimitiveId: "lb",
      sourcePortId: "out-a",
      targetPrimitiveId: "svc",
      targetPortId: "in-http",
      routingStyle: "routed",
      waypoints: [
        [2, 0.5, 0],
        [2, 0.5, 2],
      ],
      label: "Service A Route",
    });

    expect(parent.children).toHaveLength(2);
    expect(connStraight.points).toHaveLength(2);
    expect(connRouted.points.length).toBeGreaterThanOrEqual(4);

    // Directional chevron & raycast hit proxy presence
    for (const conn of [connStraight, connRouted]) {
      expect(conn.chevronMesh).toBeInstanceOf(THREE.Mesh);
      expect(conn.chevronMesh.name).toBe(`connection-chevron-${conn.id}`);
      expect(conn.chevronMesh.userData.connectionId).toBe(conn.id);
      expect(conn.root.children).toContain(conn.chevronMesh);
      expect(conn.hitMesh).toBeInstanceOf(THREE.Mesh);
      expect(conn.hitMesh.userData.connectionId).toBe(conn.id);

      const anchor = conn.getLabelAnchor();
      expect(anchor).toHaveLength(3);
      expect(conn.chevronMesh.position.x).toBeCloseTo(anchor[0], 5);
      expect(conn.chevronMesh.position.y).toBeCloseTo(anchor[1], 5);
      expect(conn.chevronMesh.position.z).toBeCloseTo(anchor[2], 5);
    }

    // Color & selection highlighting
    const defaultMat = connStraight.line.material as THREE.LineDashedMaterial;
    expect(defaultMat.color.getHexString()).toBe(
      new THREE.Color(PORT_TYPE_COLORS.http).getHexString()
    );

    manager.setSelectedConnection("conn-straight");
    expect(manager.getSelectedConnectionId()).toBe("conn-straight");
    expect(connStraight.root.userData.selected).toBe(true);
    expect(
      (connStraight.line.material as THREE.LineBasicMaterial).color.getHexString()
    ).toBe(new THREE.Color(CONDUIT_SELECTED_COLOR).getHexString());
    expect(
      (
        connStraight.chevronMesh.material as THREE.MeshBasicMaterial
      ).color.getHexString()
    ).toBe(new THREE.Color(CONDUIT_SELECTED_COLOR).getHexString());

    manager.setSelectedConnection("conn-routed");
    expect(manager.getSelectedConnectionId()).toBe("conn-routed");
    expect(connStraight.root.userData.selected).toBe(false);
    expect(connRouted.root.userData.selected).toBe(true);

    manager.setSelectedConnection(null);
    expect(manager.getSelectedConnectionId()).toBeNull();
    expect(connRouted.root.userData.selected).toBe(false);

    manager.disposeAll();
    expect(manager.listConnections()).toHaveLength(0);
    expect(manager.getSelectedConnectionId()).toBeNull();
    expect(parent.children).toHaveLength(0);

    resources.disposeScope("scene");
    expect(resources.getTrackedCounts().scene).toBe(0);
    resources.disposeAll();
  });
});

describe("Phase 4 Zod Schema Validation", () => {
  it("rejects invalid PrimitiveConfig, ConnectionDefinition, and AssemblyDefinition payloads", () => {
    // Invalid PrimitiveConfig cases
    expect(() =>
      validatePrimitiveConfig({
        id: "",
        type: "ServiceNode",
        displayName: "Empty ID",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      })
    ).toThrow();

    expect(() =>
      validatePrimitiveConfig({
        id: "bad-type",
        type: "QuantumHypervisor",
        displayName: "Bad Type",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      })
    ).toThrow();

    expect(() =>
      validatePrimitiveConfig({
        id: "nan-pos",
        type: "ServiceNode",
        displayName: "NaN Position",
        position: [0, Number.NaN, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      })
    ).toThrow();

    expect(() =>
      validatePrimitiveConfig({
        id: "zero-scale",
        type: "ServiceNode",
        displayName: "Zero Scale",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 0, 1],
      })
    ).toThrow();

    expect(() =>
      validatePrimitiveConfig({
        id: "bad-opacity",
        type: "ServiceNode",
        displayName: "Bad Opacity",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        materialConfig: { shellOpacity: 1.4 },
      })
    ).toThrow();

    // Invalid ConnectionDefinition cases
    expect(() =>
      validateConnectionDefinition({
        id: "self-loop",
        sourcePrimitiveId: "svc-1",
        sourcePortId: "out-net",
        targetPrimitiveId: "svc-1",
        targetPortId: "out-net",
      })
    ).toThrow(/cannot link a primitive port to itself/i);

    expect(() =>
      validateConnectionDefinition({
        id: "bad-style",
        sourcePrimitiveId: "a",
        sourcePortId: "out",
        targetPrimitiveId: "b",
        targetPortId: "in",
        routingStyle: "bezier",
      })
    ).toThrow();

    expect(() =>
      validateConnectionDefinition({
        id: "inf-waypoint",
        sourcePrimitiveId: "a",
        sourcePortId: "out",
        targetPrimitiveId: "b",
        targetPortId: "in",
        waypoints: [[0, Number.POSITIVE_INFINITY, 0]],
      })
    ).toThrow();

    // Invalid AssemblyDefinition cases
    const validPrimA = {
      id: "a",
      type: "ClientCluster",
      displayName: "Client",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    } as const;
    const validPrimB = {
      id: "b",
      type: "APIGateway",
      displayName: "Gateway",
      position: [4, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    } as const;

    // Duplicate primitive id
    expect(() =>
      validateAssemblyDefinition({
        id: "dup-prim",
        title: "Dup Prim",
        primitives: [validPrimA, validPrimA],
        connections: [],
      })
    ).toThrow(/Duplicate primitive id/i);

    // Duplicate connection id
    expect(() =>
      validateAssemblyDefinition({
        id: "dup-conn",
        title: "Dup Conn",
        primitives: [validPrimA, validPrimB],
        connections: [
          {
            id: "c1",
            sourcePrimitiveId: "a",
            sourcePortId: "out-http",
            targetPrimitiveId: "b",
            targetPortId: "in-http",
          },
          {
            id: "c1",
            sourcePrimitiveId: "a",
            sourcePortId: "out-http",
            targetPrimitiveId: "b",
            targetPortId: "in-http",
          },
        ],
      })
    ).toThrow(/Duplicate connection id/i);

    // Unknown primitive reference in connection
    expect(() =>
      validateAssemblyDefinition({
        id: "unknown-ref",
        title: "Unknown Ref",
        primitives: [validPrimA, validPrimB],
        connections: [
          {
            id: "c1",
            sourcePrimitiveId: "a",
            sourcePortId: "out-http",
            targetPrimitiveId: "missing-b",
            targetPortId: "in-http",
          },
        ],
      })
    ).toThrow(/Unknown targetPrimitiveId/i);
  });
});

describe("Phase 4 Geometry Quality & Spatial Footprint Audit", () => {
  it("passes auditMeshGeometry across all 15 primitive types with zero NaN, degenerate triangles, zero normals, or grounding violations", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);

    for (const type of ALL_PRIMITIVE_TYPES) {
      const instance = createPrimitive(
        {
          id: `audit-${type}`,
          type,
          displayName: `Audit ${type}`,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        assets,
        resources
      );

      const audit = auditMeshGeometry(instance.root);
      expect(audit.passed, `${type} audit issues: ${audit.issues.join("; ")}`).toBe(
        true
      );
      expect(audit.meshCount).toBeGreaterThan(0);
      expect(audit.totalVertices).toBeGreaterThan(0);
      expect(audit.totalTriangles).toBeGreaterThan(0);
      expect(audit.emptyPositionMeshes).toBe(0);
      expect(audit.nonFiniteVertices).toBe(0);
      expect(audit.nonFiniteNormals).toBe(0);
      expect(audit.degenerateTriangles).toBe(0);
      expect(audit.zeroLengthNormals).toBe(0);
      expect(audit.grounded).toBe(true);
      expect(audit.minY).toBeGreaterThanOrEqual(-0.01);
    }

    resources.disposeAll();
  });

  it("passes auditMeshGeometry and auditPrimitiveFootprints on DISTRIBUTED_WEB_PLATFORM_SCENE", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);
    const sceneInstance = sceneManager.loadScene(
      DISTRIBUTED_WEB_PLATFORM_SCENE,
      "desktop"
    );

    const primitives = sceneInstance.primitives ?? [];
    expect(primitives).toHaveLength(16);

    for (const primitive of primitives) {
      const audit = auditMeshGeometry(primitive.root);
      expect(
        audit.passed,
        `${primitive.id} failed geometry audit: ${audit.issues.join("; ")}`
      ).toBe(true);
    }

    const footprintAudit = auditPrimitiveFootprints(primitives);
    expect(footprintAudit.footprints).toHaveLength(16);
    expect(footprintAudit.overlaps).toEqual([]);
    expect(footprintAudit.ok).toBe(true);

    sceneManager.dispose();
  });

  it("detects synthetic geometry defects and overlapping primitive footprints (negative control)", () => {
    // Synthetic degenerate / NaN / ungrounded mesh
    const badGeo = new THREE.BufferGeometry();
    badGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [
          0, -0.5, 0, 0, -0.5, 0, 0, -0.5, 0, // degenerate zero-area triangle below ground
          0, Number.NaN, 0, 1, 0, 0, 0, 1, 0, // NaN vertex
        ],
        3
      )
    );
    badGeo.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(
        [
          0, 0, 0, 0, 1, 0, 0, 1, 0, // zero-length normal
          0, 1, 0, 0, 1, 0, 0, 1, 0,
        ],
        3
      )
    );
    const badMesh = new THREE.Mesh(badGeo, new THREE.MeshBasicMaterial());
    const badAudit = auditMeshGeometry(badMesh);
    expect(badAudit.passed).toBe(false);
    expect(badAudit.nonFiniteVertices).toBe(1);
    expect(badAudit.degenerateTriangles).toBe(2);
    expect(badAudit.zeroLengthNormals).toBe(1);
    expect(badAudit.grounded).toBe(false);
    badGeo.dispose();
    badMesh.material.dispose();

    // Synthetic overlapping footprints
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);
    const p1 = createPrimitive(
      {
        id: "overlap-a",
        type: "ServiceNode",
        displayName: "A",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    const p2 = createPrimitive(
      {
        id: "overlap-b",
        type: "ServiceNode",
        displayName: "B",
        position: [0.4, 0, 0.2],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      assets,
      resources
    );
    const overlapResult = auditPrimitiveFootprints([p1, p2]);
    expect(overlapResult.ok).toBe(false);
    expect(overlapResult.overlaps).toHaveLength(1);
    expect(overlapResult.overlaps[0]?.primitiveAId).toBe("overlap-a");
    expect(overlapResult.overlaps[0]?.primitiveBId).toBe("overlap-b");

    resources.disposeAll();
  });
});
