import * as THREE from "three";
import type {
  BlueprintSceneDefinition,
  CameraPresetMap,
  SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";
import { ConnectionManager } from "@/engine/primitives/connectivity";
import {
  type ArchitecturalZonePlateOptions,
  createArchitecturalZonePlate,
} from "@/engine/geometry/draftingGrid";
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
import {
  REQUEST_JOURNEY_SCENARIOS,
  REQUEST_JOURNEY_SIM_CONFIG,
  getRequestJourneyScenario,
} from "@/engine/simulation/lessonTopologies";
import { buildConduitRoutesMap } from "@/engine/viewport/simulationAdapter";
import {
  type FitVantageOptions,
  OVERLAY_SAFE_FIT,
} from "@/engine/camera/fitPresetToBounds";
import { defineDraftingScene } from "./draftingScene";

export {
  REQUEST_JOURNEY_SCENARIOS,
  REQUEST_JOURNEY_SIM_CONFIG,
  getRequestJourneyScenario,
};

export const REQUEST_JOURNEY_CAMERA_PRESETS: CameraPresetMap = {
  isometric: {
    position: [20.5, 20.2, 30.2],
    target: [-0.2, 0.7, -0.7],
    fov: 44,
  },
  "top-blueprint": {
    position: [-0.2, 39.0, -0.76],
    target: [-0.2, 0.4, -0.8],
    fov: 44,
  },
  "front-elevation": {
    position: [-0.2, 5.4, 37.2],
    target: [-0.2, 1.0, -0.8],
    fov: 44,
  },
  "side-elevation": {
    position: [31.5, 5.4, -0.8],
    target: [-0.2, 1.0, -0.8],
    fov: 44,
  },
};

const REQUEST_JOURNEY_ZONE_PLATES: readonly ArchitecturalZonePlateOptions[] = [
  {
    name: "zone-plate-rj-edge",
    tier: "edge",
    label: "Zone 01 · Edge & Ingress",
    x: -12.15,
    z: -2.38,
    y: 0.002,
    width: 7.8,
    depth: 7.95,
  },
  {
    name: "zone-plate-rj-gateway",
    tier: "gateway",
    label: "Zone 02 · Gateway & Routing",
    x: -2.88,
    z: 0.0,
    y: 0.002,
    width: 8.0,
    depth: 3.6,
  },
  {
    name: "zone-plate-rj-compute",
    tier: "compute",
    label: "Zone 03 · Microservices Compute",
    x: 4.0,
    z: 0.0,
    y: 0.002,
    width: 3.5,
    depth: 12.6,
  },
  {
    name: "zone-plate-rj-data",
    tier: "data",
    label: "Zone 04 · Cache & Primary Data",
    x: 11.3,
    z: -4.325,
    y: 0.002,
    width: 8.7,
    depth: 7.25,
  },
  {
    name: "zone-plate-rj-async",
    tier: "async",
    label: "Zone 05 · Async Messaging & Workers",
    labelPlacement: "bottom-left",
    x: 11.3,
    z: 2.835,
    y: 0.002,
    width: 8.7,
    depth: 7.03,
  },
];

export const REQUEST_JOURNEY_PRIMITIVES: readonly PrimitiveConfig[] = [
  // Tier 1: Entry & Edge Resolution
  {
    id: "client-cluster",
    type: "ClientCluster",
    displayName: "Browser / Client Cluster",
    position: [-14.4, 0, 0.0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "client-cluster",
  },
  {
    id: "dns-resolver",
    type: "DNSResolver",
    displayName: "DNS Resolver",
    position: [-9.8, 0, -4.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "dns-resolver",
  },
  {
    id: "cdn-edge",
    type: "CDNEdge",
    displayName: "CDN Edge Network",
    position: [-9.8, 0, 0.0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "cdn-edge",
  },

  // Tier 2: Gateway & Load Balancing
  {
    id: "api-gateway",
    type: "APIGateway",
    displayName: "API Gateway",
    position: [-5.2, 0, 0.0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "api-gateway",
  },
  {
    id: "load-balancer",
    type: "LoadBalancer",
    displayName: "Load Balancer",
    position: [-0.6, 0, 0.0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "load-balancer",
  },

  // Tier 3: Microservices Compute Pool
  {
    id: "user-service",
    type: "ServiceNode",
    displayName: "User Service",
    position: [4.0, 0, -4.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "user-service",
  },
  {
    id: "product-service",
    type: "ServiceNode",
    displayName: "Product Service",
    position: [4.0, 0, 0.0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "product-service",
  },
  {
    id: "order-service",
    type: "ServiceNode",
    displayName: "Order Service",
    position: [4.0, 0, 4.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "order-service",
  },

  // Tier 4: Cache, Primary Database & Async Messaging
  {
    id: "database-node",
    type: "DatabaseNode",
    displayName: "Primary Database",
    position: [8.8, 0, -6.2],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "database-node",
  },
  {
    id: "cache-cluster",
    type: "CacheCluster",
    displayName: "Cache Cluster",
    position: [8.8, 0, -1.8],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "cache-cluster",
  },
  {
    id: "message-broker",
    type: "MessageBroker",
    displayName: "Message Broker",
    position: [8.8, 0, 4.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "message-broker",
  },

  // Tier 5: Replicas, Async Queue & Worker Pool
  {
    id: "replica-set",
    type: "ReplicaSet",
    displayName: "Database Replicas",
    position: [13.8, 0, -4.2],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "replica-set",
  },
  {
    id: "worker-pool",
    type: "WorkerPool",
    displayName: "Worker Pool",
    position: [13.8, 0, 0.4],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "worker-pool",
  },
  {
    id: "queue-node",
    type: "QueueNode",
    displayName: "Async Task Queue",
    position: [13.8, 0, 4.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "queue-node",
  },
];

export const REQUEST_JOURNEY_CONNECTIONS: readonly ConnectionDefinition[] = [
  // Entry -> DNS & Edge -> Gateway -> Load Balancer
  {
    id: "conn-client-dns",
    sourcePrimitiveId: "client-cluster",
    sourcePortId: "out-http",
    targetPrimitiveId: "dns-resolver",
    targetPortId: "in-net",
    routingStyle: "elbow",
    label: "DNS Lookup",
    simulationConnectionId: "conn-client-dns",
  },
  {
    id: "conn-client-cdn",
    sourcePrimitiveId: "client-cluster",
    sourcePortId: "out-http",
    targetPrimitiveId: "cdn-edge",
    targetPortId: "in-http",
    routingStyle: "straight",
    label: "HTTPS Edge Request",
    simulationConnectionId: "conn-client-cdn",
  },
  {
    id: "conn-cdn-gateway",
    sourcePrimitiveId: "cdn-edge",
    sourcePortId: "out-http",
    targetPrimitiveId: "api-gateway",
    targetPortId: "in-http",
    routingStyle: "straight",
    label: "Origin Forward",
    simulationConnectionId: "conn-cdn-gateway",
  },
  {
    id: "conn-gateway-lb",
    sourcePrimitiveId: "api-gateway",
    sourcePortId: "out-http",
    targetPrimitiveId: "load-balancer",
    targetPortId: "in-http",
    routingStyle: "elbow",
    label: "Authenticated HTTP",
    simulationConnectionId: "conn-gateway-lb",
  },

  // Load Balancer -> Microservices + Service Mesh
  {
    id: "conn-lb-user",
    sourcePrimitiveId: "load-balancer",
    sourcePortId: "out-a",
    targetPrimitiveId: "user-service",
    targetPortId: "in-http",
    routingStyle: "elbow",
    label: "Pool A -> User Service",
    simulationConnectionId: "conn-lb-user",
  },
  {
    id: "conn-lb-product",
    sourcePrimitiveId: "load-balancer",
    sourcePortId: "out-b",
    targetPrimitiveId: "product-service",
    targetPortId: "in-http",
    routingStyle: "elbow",
    label: "Pool B -> Product Service",
    simulationConnectionId: "conn-lb-product",
  },
  {
    id: "conn-lb-order",
    sourcePrimitiveId: "load-balancer",
    sourcePortId: "out-b",
    targetPrimitiveId: "order-service",
    targetPortId: "in-http",
    routingStyle: "routed",
    waypoints: [
      [1.45, 0.46, 0.36],
      [1.45, 0.5, 4.6],
    ],
    label: "Pool B -> Order Service",
    simulationConnectionId: "conn-lb-order",
  },
  {
    id: "conn-order-product",
    sourcePrimitiveId: "order-service",
    sourcePortId: "out-net",
    targetPrimitiveId: "product-service",
    targetPortId: "out-net",
    routingStyle: "routed",
    waypoints: [
      [4.0, 0.52, 2.3],
      [2.25, 0.52, 2.3],
      [2.25, 0.52, -2.2],
      [4.0, 0.52, -2.2],
    ],
    label: "Service Mesh RPC",
    simulationConnectionId: "conn-order-product",
  },

  // Services -> Cache & Storage
  {
    id: "conn-user-cache",
    sourcePrimitiveId: "user-service",
    sourcePortId: "out-cache",
    targetPrimitiveId: "cache-cluster",
    targetPortId: "in-cache",
    routingStyle: "elbow",
    label: "Session Cache Read/Write",
    simulationConnectionId: "conn-user-cache",
  },
  {
    id: "conn-product-cache",
    sourcePrimitiveId: "product-service",
    sourcePortId: "out-cache",
    targetPrimitiveId: "cache-cluster",
    targetPortId: "in-cache",
    routingStyle: "elbow",
    label: "Catalog Cache Lookup",
    simulationConnectionId: "conn-product-cache",
  },
  {
    id: "conn-user-db",
    sourcePrimitiveId: "user-service",
    sourcePortId: "out-db",
    targetPrimitiveId: "database-node",
    targetPortId: "in-db",
    routingStyle: "routed",
    waypoints: [
      [5.85, 0.51, -4.6],
      [5.85, 0.5, -6.2],
    ],
    label: "User Profile SQL",
    simulationConnectionId: "conn-user-db",
  },
  {
    id: "conn-product-replica",
    sourcePrimitiveId: "product-service",
    sourcePortId: "out-db",
    targetPrimitiveId: "replica-set",
    targetPortId: "in-db",
    routingStyle: "routed",
    waypoints: [
      [6.0, 0.51, 0.0],
      [6.0, 0.5, 1.4],
      [11.0, 0.49, 1.4],
      [11.0, 0.48, -4.55],
    ],
    label: "Replica Read Query",
    simulationConnectionId: "conn-product-replica",
  },
  {
    id: "conn-order-db",
    sourcePrimitiveId: "order-service",
    sourcePortId: "out-db",
    targetPrimitiveId: "database-node",
    targetPortId: "in-db",
    routingStyle: "routed",
    waypoints: [
      [6.75, 0.51, 4.6],
      [6.75, 0.5, -6.2],
    ],
    label: "Transactional Order Write",
    simulationConnectionId: "conn-order-db",
  },
  {
    id: "conn-cache-db",
    sourcePrimitiveId: "cache-cluster",
    sourcePortId: "out-db",
    targetPrimitiveId: "database-node",
    targetPortId: "in-db",
    routingStyle: "routed",
    waypoints: [
      [10.6, 0.48, -1.8],
      [10.6, 0.49, -4.0],
      [7.15, 0.49, -4.0],
      [7.15, 0.5, -6.2],
    ],
    label: "Cache Miss Origin",
    simulationConnectionId: "conn-cache-db",
  },

  // Asynchronous Messaging -> Queue -> Worker Pool -> Replication
  {
    id: "conn-order-broker",
    sourcePrimitiveId: "order-service",
    sourcePortId: "out-msg",
    targetPrimitiveId: "message-broker",
    targetPortId: "in-msg",
    routingStyle: "elbow",
    label: "Order Event Publish",
    simulationConnectionId: "conn-order-broker",
  },
  {
    id: "conn-broker-queue",
    sourcePrimitiveId: "message-broker",
    sourcePortId: "out-msg",
    targetPrimitiveId: "queue-node",
    targetPortId: "in-msg",
    routingStyle: "elbow",
    label: "Async Task Enqueue",
    simulationConnectionId: "conn-broker-queue",
  },
  {
    id: "conn-queue-worker",
    sourcePrimitiveId: "queue-node",
    sourcePortId: "out-msg",
    targetPrimitiveId: "worker-pool",
    targetPortId: "in-msg",
    routingStyle: "routed",
    waypoints: [
      [15.75, 0.41, 4.6],
      [15.75, 0.42, 2.58],
      [11.8, 0.43, 2.58],
      [11.8, 0.45, 0.4],
    ],
    label: "Background Job Dispatch",
    simulationConnectionId: "conn-queue-worker",
  },
  {
    id: "conn-db-replica",
    sourcePrimitiveId: "database-node",
    sourcePortId: "out-repl",
    targetPrimitiveId: "replica-set",
    targetPortId: "in-repl",
    routingStyle: "routed",
    waypoints: [
      [11.3, 0.49, -6.2],
      [11.3, 0.48, -3.85],
    ],
    label: "WAL Replication",
    simulationConnectionId: "conn-db-replica",
  },
  {
    id: "conn-worker-replica",
    sourcePrimitiveId: "worker-pool",
    sourcePortId: "out-db",
    targetPrimitiveId: "replica-set",
    targetPortId: "in-db",
    routingStyle: "routed",
    waypoints: [
      [15.75, 0.45, 0.05],
      [15.75, 0.46, -1.88],
      [11.8, 0.47, -1.88],
      [11.8, 0.48, -4.55],
    ],
    label: "Async Ledger Persistence",
    simulationConnectionId: "conn-worker-replica",
  },
];

const REQUEST_JOURNEY_ANNOTATIONS: readonly SceneAnnotationAnchor[] = [
  {
    id: "ann-rj-client-cluster",
    number: 1,
    label: "Client Cluster",
    category: "Entry",
    worldPosition: [-14.4, 1.55, 0.0],
  },
  {
    id: "ann-rj-dns-resolver",
    number: 2,
    label: "DNS Resolver",
    category: "Entry",
    worldPosition: [-9.8, 2.55, -4.6],
  },
  {
    id: "ann-rj-cdn-edge",
    number: 3,
    label: "CDN Edge Network",
    shortLabel: "CDN Edge",
    category: "Edge",
    worldPosition: [-9.8, 2.15, 0.0],
  },
  {
    id: "ann-rj-api-gateway",
    number: 4,
    label: "API Gateway",
    category: "Ingress",
    worldPosition: [-5.2, 2.1, 0.0],
  },
  {
    id: "ann-rj-load-balancer",
    number: 5,
    label: "Load Balancer",
    category: "Traffic",
    worldPosition: [-0.6, 1.9, 0.0],
  },
  {
    id: "ann-rj-microservices",
    number: 6,
    label: "Microservices Tier",
    shortLabel: "Services",
    category: "Compute",
    // Anchored on the middle (product) service of the three-node tier.
    worldPosition: [4.0, 2.35, 0.0],
  },
  {
    id: "ann-rj-cache-cluster",
    number: 7,
    label: "Cache Cluster",
    category: "Cache",
    worldPosition: [8.8, 2.1, -1.8],
  },
  {
    id: "ann-rj-async-pipeline",
    number: 8,
    label: "Async Broker, Queue & Workers",
    shortLabel: "Async Queue",
    category: "Messaging",
    worldPosition: [13.8, 1.85, 4.6],
  },
  {
    id: "ann-rj-storage-tier",
    number: 9,
    label: "Primary DB & Replicas",
    shortLabel: "Primary DB",
    category: "Storage",
    worldPosition: [8.8, 2.9, -6.2],
  },
];

/**
 * Isometric fit for the Request Journey. The layout runs diagonally, so the
 * fit uses each primitive's own corners (not their union's, which projects to
 * a much larger hexagon) and lets the horizontal edges bind. The vertical
 * band is asymmetric: the top keeps clear of the live metrics strip and the
 * pill badges above nodes, the bottom keeps clear of the flow legend.
 */
export const REQUEST_JOURNEY_FIT: FitVantageOptions = OVERLAY_SAFE_FIT;

/**
 * Phase 5 guided interactive lesson blueprint scene ("How a Request Travels"),
 * instantiating all 14 topology primitives from `REQUEST_JOURNEY_SIM_CONFIG`,
 * all 19 validated port conduits, ExplodeController, XrayController, and live
 * simulation binding metadata.
 */
export const REQUEST_JOURNEY_SCENE: BlueprintSceneDefinition =
  defineDraftingScene(
    {
      id: "lesson-request-journey",
      title: "How a Request Travels",
      cameraPresets: REQUEST_JOURNEY_CAMERA_PRESETS,
      fitIsometricToContent: REQUEST_JOURNEY_FIT,
      gridOptions: {
        sheetSize: 34,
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
      zonePlatesGroup.name = "request-journey-zone-plates";
      zonePlatesGroup.userData.nonPickable = true;
      for (const zoneOpts of REQUEST_JOURNEY_ZONE_PLATES) {
        const plate = createArchitecturalZonePlate(resources, zoneOpts);
        plate.userData.nonPickable = true;
        plate.traverse((obj) => {
          obj.userData.nonPickable = true;
        });
        zonePlatesGroup.add(plate);
      }
      contentGroup.add(zonePlatesGroup);

      const primitivesGroup = new THREE.Group();
      primitivesGroup.name = "request-journey-primitives";
      contentGroup.add(primitivesGroup);

      const conduitsGroup = new THREE.Group();
      conduitsGroup.name = "request-journey-conduits";
      contentGroup.add(conduitsGroup);

      const primitives: PrimitiveInstance[] = [];
      const nodePositions: Record<string, readonly [number, number, number]> =
        {};

      for (const config of REQUEST_JOURNEY_PRIMITIVES) {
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
      for (const connDef of REQUEST_JOURNEY_CONNECTIONS) {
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
        annotations: REQUEST_JOURNEY_ANNOTATIONS,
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
