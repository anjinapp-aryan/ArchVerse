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
  DISTRIBUTED_WEB_PLATFORM_SCENARIOS,
  DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  getDistributedWebPlatformScenario,
} from "@/engine/simulation/topologies";
import { buildConduitRoutesMap } from "@/engine/viewport/simulationAdapter";
import { defineDraftingScene } from "./draftingScene";

export {
  DISTRIBUTED_WEB_PLATFORM_SCENARIOS,
  DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  getDistributedWebPlatformScenario,
};

export const DISTRIBUTED_WEB_PLATFORM_CAMERA_PRESETS: CameraPresetMap = {
  isometric: {
    position: [20.2, 19.6, 29.4],
    target: [0.2, 0.7, -0.6],
    fov: 42,
  },
  "top-blueprint": {
    position: [0.2, 40.5, -0.66],
    target: [0.2, 0.4, -0.7],
    fov: 40,
  },
  "front-elevation": {
    position: [0.2, 5.4, 38.2],
    target: [0.2, 1.0, -0.7],
    fov: 42,
  },
  "side-elevation": {
    position: [31.5, 5.4, -0.7],
    target: [0.2, 1.0, -0.7],
    fov: 42,
  },
};

const DISTRIBUTED_WEB_PLATFORM_ZONE_PLATES: readonly ArchitecturalZonePlateOptions[] =
  [
    {
      name: "zone-plate-dwp-edge",
      tier: "edge",
      label: "Zone 01 · Edge & Ingress",
      x: -11.7,
      z: -2.5,
      y: 0.002,
      width: 7.3,
      depth: 7.7,
    },
    {
      name: "zone-plate-dwp-gateway",
      tier: "gateway",
      label: "Zone 02 · Gateway & Routing",
      x: -3.55,
      z: -3.15,
      y: 0.002,
      width: 7.4,
      depth: 7.4,
    },
    {
      name: "zone-plate-dwp-compute",
      tier: "compute",
      label: "Zone 03 · Compute Pool",
      x: 2.4,
      z: -1.1,
      y: 0.002,
      width: 3.3,
      depth: 9.1,
    },
    {
      name: "zone-plate-dwp-data",
      tier: "data",
      label: "Zone 04 · Cache & Primary Data",
      x: 10.15,
      z: -2.65,
      y: 0.002,
      width: 11.2,
      depth: 8.2,
    },
    {
      name: "zone-plate-dwp-async",
      tier: "async",
      label: "Zone 05 · Async Messaging & Workers",
      x: 10.15,
      z: 3.7,
      y: 0.002,
      width: 11.2,
      depth: 3.5,
    },
  ];

export const DISTRIBUTED_WEB_PLATFORM_PRIMITIVES: readonly PrimitiveConfig[] = [
  // Tier 1: Entry & Edge Resolution
  {
    id: "client-cluster",
    type: "ClientCluster",
    displayName: "Client Cluster",
    position: [-13.6, 0, -1.2],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "client-cluster",
  },
  {
    id: "dns-resolver",
    type: "DNSResolver",
    displayName: "DNS Resolver",
    position: [-9.6, 0, -4.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "dns-resolver",
  },
  {
    id: "cdn-edge",
    type: "CDNEdge",
    displayName: "CDN Edge PoP",
    position: [-9.6, 0, -0.4],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "cdn-edge",
  },
  {
    id: "api-gateway",
    type: "APIGateway",
    displayName: "API Gateway",
    position: [-5.6, 0, -1.2],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "api-gateway",
  },

  // Tier 2: Traffic Routing & Service Discovery
  {
    id: "service-discovery",
    type: "ServiceDiscovery",
    displayName: "Service Discovery",
    position: [-1.6, 0, -5.2],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "service-discovery",
  },
  {
    id: "load-balancer",
    type: "LoadBalancer",
    displayName: "Load Balancer",
    position: [-1.6, 0, -1.2],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "load-balancer",
  },

  // Tier 3: Stateless Compute & Async Workers
  {
    id: "service-api-1",
    type: "ServiceNode",
    displayName: "API Service Node 1",
    position: [2.4, 0, -3.8],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "service-api-1",
  },
  {
    id: "service-api-2",
    type: "ServiceNode",
    displayName: "API Service Node 2",
    position: [2.4, 0, 1.8],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "service-api-2",
  },
  {
    id: "worker-pool",
    type: "WorkerPool",
    displayName: "Async Worker Pool",
    position: [14.0, 0, 3.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "worker-pool",
  },

  // Tier 4: Cache & Asynchronous Messaging
  {
    id: "cache-cluster",
    type: "CacheCluster",
    displayName: "Distributed Cache Cluster",
    position: [6.4, 0, -5.0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "cache-cluster",
  },
  {
    id: "cache-node",
    type: "CacheNode",
    displayName: "Edge Cache Node",
    position: [6.4, 0, -0.4],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "cache-node",
  },
  {
    id: "message-broker",
    type: "MessageBroker",
    displayName: "Message Broker",
    position: [6.4, 0, 3.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "message-broker",
  },
  {
    id: "queue-node",
    type: "QueueNode",
    displayName: "FIFO Queue Node",
    position: [10.2, 0, 3.6],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "queue-node",
  },

  // Tier 5: Persistence, Sharding & Replication
  {
    id: "database-node",
    type: "DatabaseNode",
    displayName: "Primary Database Node",
    position: [10.2, 0, -5.0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "database-node",
  },
  {
    id: "shard-ring",
    type: "ShardRing",
    displayName: "Database Shard Ring",
    position: [10.2, 0, -0.4],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "shard-ring",
  },
  {
    id: "replica-set",
    type: "ReplicaSet",
    displayName: "Read Replica Set",
    position: [14.0, 0, -3.2],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    simulationNodeId: "replica-set",
  },
];

export const DISTRIBUTED_WEB_PLATFORM_CONNECTIONS: readonly ConnectionDefinition[] =
  [
    // Entry -> Resolution & Edge -> Gateway
    {
      id: "dwp-client-dns",
      sourcePrimitiveId: "client-cluster",
      sourcePortId: "out-http",
      targetPrimitiveId: "dns-resolver",
      targetPortId: "in-net",
      routingStyle: "elbow",
      label: "DNS Lookup",
      simulationConnectionId: "conn-client-dns",
    },
    {
      id: "dwp-client-cdn",
      sourcePrimitiveId: "client-cluster",
      sourcePortId: "out-http",
      targetPrimitiveId: "cdn-edge",
      targetPortId: "in-http",
      routingStyle: "elbow",
      label: "HTTPS Edge Request",
      simulationConnectionId: "conn-client-cdn",
    },
    {
      id: "dwp-dns-gateway",
      sourcePrimitiveId: "dns-resolver",
      sourcePortId: "out-net",
      targetPrimitiveId: "api-gateway",
      targetPortId: "in-http",
      routingStyle: "elbow",
      label: "Resolved Ingress",
      simulationConnectionId: "conn-dns-gateway",
    },
    {
      id: "dwp-cdn-gateway",
      sourcePrimitiveId: "cdn-edge",
      sourcePortId: "out-http",
      targetPrimitiveId: "api-gateway",
      targetPortId: "in-http",
      routingStyle: "elbow",
      label: "Origin Forward",
      simulationConnectionId: "conn-cdn-gateway",
    },

    // Gateway -> Traffic & Discovery
    {
      id: "dwp-gateway-lb",
      sourcePrimitiveId: "api-gateway",
      sourcePortId: "out-http",
      targetPrimitiveId: "load-balancer",
      targetPortId: "in-http",
      routingStyle: "elbow",
      label: "Authenticated HTTP",
      simulationConnectionId: "conn-gateway-lb",
    },
    {
      id: "dwp-gateway-discovery",
      sourcePrimitiveId: "api-gateway",
      sourcePortId: "out-net",
      targetPrimitiveId: "service-discovery",
      targetPortId: "in-net",
      routingStyle: "elbow",
      label: "Endpoint Lookup",
      simulationConnectionId: "conn-gateway-discovery",
    },
    {
      id: "dwp-discovery-service-1",
      sourcePrimitiveId: "service-discovery",
      sourcePortId: "out-net",
      targetPrimitiveId: "service-api-1",
      targetPortId: "out-net",
      routingStyle: "elbow",
      label: "Heartbeat Lease",
      simulationConnectionId: "conn-discovery-service-1",
    },

    // Load Balancer -> API Compute Pool
    {
      id: "dwp-lb-service-1",
      sourcePrimitiveId: "load-balancer",
      sourcePortId: "out-a",
      targetPrimitiveId: "service-api-1",
      targetPortId: "in-http",
      routingStyle: "elbow",
      label: "Pool A Traffic",
      simulationConnectionId: "conn-lb-service-1",
    },
    {
      id: "dwp-lb-service-2",
      sourcePrimitiveId: "load-balancer",
      sourcePortId: "out-b",
      targetPrimitiveId: "service-api-2",
      targetPortId: "in-http",
      routingStyle: "elbow",
      label: "Pool B Traffic",
      simulationConnectionId: "conn-lb-service-2",
    },

    // Compute -> Cache, Messaging & Direct Persistence
    {
      id: "dwp-service-1-cache-cluster",
      sourcePrimitiveId: "service-api-1",
      sourcePortId: "out-cache",
      targetPrimitiveId: "cache-cluster",
      targetPortId: "in-cache",
      routingStyle: "elbow",
      label: "Cache Read/Write",
      simulationConnectionId: "conn-service-1-cache-cluster",
    },
    {
      id: "dwp-service-1-db",
      sourcePrimitiveId: "service-api-1",
      sourcePortId: "out-db",
      targetPrimitiveId: "database-node",
      targetPortId: "in-db",
      routingStyle: "routed",
      waypoints: [
        [4.3, 0.51, -3.8],
        [4.3, 0.51, -2.65],
        [8.35, 0.5, -2.65],
        [8.35, 0.5, -5.0],
      ],
      label: "Primary SQL Query",
      simulationConnectionId: "conn-service-1-db",
    },
    {
      id: "dwp-service-2-cache-node",
      sourcePrimitiveId: "service-api-2",
      sourcePortId: "out-cache",
      targetPrimitiveId: "cache-node",
      targetPortId: "in-cache",
      routingStyle: "elbow",
      label: "Hot Key Lookup",
      simulationConnectionId: "conn-service-2-cache-node",
    },
    {
      id: "dwp-service-2-shard-ring",
      sourcePrimitiveId: "service-api-2",
      sourcePortId: "out-db",
      targetPrimitiveId: "shard-ring",
      targetPortId: "in-db",
      routingStyle: "routed",
      waypoints: [
        [4.3, 0.5, 1.55],
        [8.3, 0.48, 1.55],
        [8.3, 0.45, -0.4],
      ],
      label: "Sharded Write",
      simulationConnectionId: "conn-service-2-shard-ring",
    },
    {
      id: "dwp-service-2-broker",
      sourcePrimitiveId: "service-api-2",
      sourcePortId: "out-msg",
      targetPrimitiveId: "message-broker",
      targetPortId: "in-msg",
      routingStyle: "elbow",
      label: "Domain Event",
      simulationConnectionId: "conn-service-2-broker",
    },

    // Cache Miss -> Origin Storage
    {
      id: "dwp-cache-cluster-db",
      sourcePrimitiveId: "cache-cluster",
      sourcePortId: "out-db",
      targetPrimitiveId: "database-node",
      targetPortId: "in-db",
      routingStyle: "straight",
      label: "Cache Miss Origin",
      simulationConnectionId: "conn-cache-cluster-db",
    },
    {
      id: "dwp-cache-node-shard-ring",
      sourcePrimitiveId: "cache-node",
      sourcePortId: "out-db",
      targetPrimitiveId: "shard-ring",
      targetPortId: "in-db",
      routingStyle: "straight",
      label: "Shard Read-Through",
      simulationConnectionId: "conn-cache-node-shard-ring",
    },

    // Messaging -> Queue -> Worker Pool -> Storage
    {
      id: "dwp-broker-queue",
      sourcePrimitiveId: "message-broker",
      sourcePortId: "out-msg",
      targetPrimitiveId: "queue-node",
      targetPortId: "in-msg",
      routingStyle: "elbow",
      label: "Topic Enqueue",
      simulationConnectionId: "conn-broker-queue",
    },
    {
      id: "dwp-queue-worker",
      sourcePrimitiveId: "queue-node",
      sourcePortId: "out-msg",
      targetPrimitiveId: "worker-pool",
      targetPortId: "in-msg",
      routingStyle: "straight",
      label: "Job Dispatch",
      simulationConnectionId: "conn-queue-worker",
    },
    {
      id: "dwp-worker-replica",
      sourcePrimitiveId: "worker-pool",
      sourcePortId: "out-db",
      targetPrimitiveId: "replica-set",
      targetPortId: "in-db",
      routingStyle: "routed",
      waypoints: [
        [15.65, 0.45, 3.25],
        [15.65, 0.46, 0.2],
        [12.15, 0.47, 0.2],
        [12.15, 0.48, -3.55],
      ],
      label: "Async Persistence",
      simulationConnectionId: "conn-worker-replica",
    },

    // Storage Replication
    {
      id: "dwp-db-replica",
      sourcePrimitiveId: "database-node",
      sourcePortId: "out-repl",
      targetPrimitiveId: "replica-set",
      targetPortId: "in-repl",
      routingStyle: "elbow",
      label: "WAL Replication",
      simulationConnectionId: "conn-db-replica",
    },
    {
      id: "dwp-shard-replica",
      sourcePrimitiveId: "shard-ring",
      sourcePortId: "out-repl",
      targetPrimitiveId: "replica-set",
      targetPortId: "in-repl",
      routingStyle: "elbow",
      label: "Shard Replica Sync",
      simulationConnectionId: "conn-shard-replica",
    },
  ];

const DISTRIBUTED_WEB_PLATFORM_ANNOTATIONS: readonly SceneAnnotationAnchor[] = [
  {
    id: "ann-client-cluster",
    number: 1,
    label: "Client Cluster",
    category: "Entry",
    worldPosition: [-13.6, 1.38, -1.2],
  },
  {
    id: "ann-cdn-edge",
    number: 2,
    label: "DNS & CDN Edge",
    category: "Edge",
    worldPosition: [-9.6, 1.98, -0.4],
  },
  {
    id: "ann-api-gateway",
    number: 3,
    label: "API Gateway",
    category: "Ingress",
    worldPosition: [-5.6, 1.92, -1.2],
  },
  {
    id: "ann-load-balancer",
    number: 4,
    label: "Load Balancer & Discovery",
    category: "Traffic",
    worldPosition: [-1.6, 1.72, -1.2],
  },
  {
    id: "ann-service-compute",
    number: 5,
    label: "API Service Nodes",
    category: "Compute",
    worldPosition: [2.4, 2.18, -3.8],
  },
  {
    id: "ann-cache-cluster",
    number: 6,
    label: "Cache Cluster & Node",
    category: "Cache",
    worldPosition: [6.4, 1.92, -5.0],
  },
  {
    id: "ann-messaging-workers",
    number: 7,
    label: "Broker, Queue & Workers",
    category: "Messaging",
    worldPosition: [10.2, 1.52, 3.6],
  },
  {
    id: "ann-storage-tier",
    number: 8,
    label: "Database, Shards & Replicas",
    category: "Storage",
    worldPosition: [10.2, 2.32, -5.0],
  },
];

/**
 * Full Phase 4 multi-tier Distributed Web Platform demonstration blueprint
 * scene instantiating all 15 architectural primitive types with validated
 * port conduits, ExplodeController, XrayController, and simulation bindings.
 */
export const DISTRIBUTED_WEB_PLATFORM_SCENE: BlueprintSceneDefinition =
  defineDraftingScene(
    {
      id: "demo-distributed-web-platform",
      title: "Distributed Web Platform",
      cameraPresets: DISTRIBUTED_WEB_PLATFORM_CAMERA_PRESETS,
      fitIsometricToContent: true,
      gridOptions: {
        sheetSize: 32,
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
      zonePlatesGroup.name = "distributed-web-platform-zone-plates";
      zonePlatesGroup.userData.nonPickable = true;
      for (const zoneOpts of DISTRIBUTED_WEB_PLATFORM_ZONE_PLATES) {
        const plate = createArchitecturalZonePlate(resources, zoneOpts);
        plate.userData.nonPickable = true;
        plate.traverse((obj) => {
          obj.userData.nonPickable = true;
        });
        zonePlatesGroup.add(plate);
      }
      contentGroup.add(zonePlatesGroup);

      const primitivesGroup = new THREE.Group();
      primitivesGroup.name = "distributed-web-platform-primitives";
      contentGroup.add(primitivesGroup);

      const conduitsGroup = new THREE.Group();
      conduitsGroup.name = "distributed-web-platform-conduits";
      contentGroup.add(conduitsGroup);

      const primitives: PrimitiveInstance[] = [];
      const nodePositions: Record<string, readonly [number, number, number]> =
        {};

      for (const config of DISTRIBUTED_WEB_PLATFORM_PRIMITIVES) {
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
      for (const connDef of DISTRIBUTED_WEB_PLATFORM_CONNECTIONS) {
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
        annotations: DISTRIBUTED_WEB_PLATFORM_ANNOTATIONS,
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
