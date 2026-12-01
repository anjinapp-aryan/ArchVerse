import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  validateSimulationConfig,
  validateSimulationScenario,
} from "./simulationSchema";
import type { SimulationConfig, SimulationScenario } from "./simulationTypes";

/**
 * Validated deterministic simulation topology matching the 16-node
 * `demo-distributed-web-platform` multi-tier architecture scene.
 *
 * Primary critical-path connections are ordered first so the engine's chain
 * planner traverses Entry -> Edge -> Gateway -> LB -> Service -> Cache -> DB -> Replica.
 */
export const DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG: SimulationConfig =
  validateSimulationConfig({
    id: "demo-distributed-web-platform",
    durationMs: 24_000,
    tickResolutionMs: 50,
    seed: 42,
    arrivalIntervalMs: 350,
    arrivalJitterMs: 75,
    cacheHitRate: 0.72,
    metricsWindowMs: 3_000,
    snapshotIntervalMs: 500,
    maxCachedSnapshots: 256,
    nodes: [
      {
        id: "client-cluster",
        label: "Client Cluster",
        role: "gateway",
        baseProcessingMs: 12,
        maxConcurrency: 16,
        maxQueueCapacity: 40,
      },
      {
        id: "dns-resolver",
        label: "DNS Resolver",
        role: "gateway",
        baseProcessingMs: 14,
        maxConcurrency: 16,
        maxQueueCapacity: 32,
      },
      {
        id: "cdn-edge",
        label: "CDN Edge PoP",
        role: "gateway",
        baseProcessingMs: 18,
        maxConcurrency: 12,
        maxQueueCapacity: 32,
      },
      {
        id: "api-gateway",
        label: "API Gateway",
        role: "gateway",
        baseProcessingMs: 25,
        maxConcurrency: 10,
        maxQueueCapacity: 28,
      },
      {
        id: "load-balancer",
        label: "Load Balancer",
        role: "compute",
        baseProcessingMs: 18,
        maxConcurrency: 10,
        maxQueueCapacity: 28,
      },
      {
        id: "service-discovery",
        label: "Service Discovery",
        role: "compute",
        baseProcessingMs: 15,
        maxConcurrency: 10,
        maxQueueCapacity: 24,
      },
      {
        id: "service-api-1",
        label: "API Service Node 1",
        role: "compute",
        baseProcessingMs: 65,
        maxConcurrency: 4,
        maxQueueCapacity: 16,
      },
      {
        id: "service-api-2",
        label: "API Service Node 2",
        role: "compute",
        baseProcessingMs: 65,
        maxConcurrency: 4,
        maxQueueCapacity: 16,
      },
      {
        id: "worker-pool",
        label: "Async Worker Pool",
        role: "compute",
        baseProcessingMs: 85,
        maxConcurrency: 6,
        maxQueueCapacity: 24,
      },
      {
        id: "cache-node",
        label: "Edge Cache Node",
        role: "cache",
        baseProcessingMs: 18,
        maxConcurrency: 10,
        maxQueueCapacity: 24,
      },
      {
        id: "cache-cluster",
        label: "Distributed Cache Cluster",
        role: "cache",
        baseProcessingMs: 22,
        maxConcurrency: 10,
        maxQueueCapacity: 24,
      },
      {
        id: "message-broker",
        label: "Message Broker",
        role: "compute",
        baseProcessingMs: 30,
        maxConcurrency: 8,
        maxQueueCapacity: 32,
      },
      {
        id: "queue-node",
        label: "FIFO Queue Node",
        role: "compute",
        baseProcessingMs: 25,
        maxConcurrency: 8,
        maxQueueCapacity: 40,
      },
      {
        id: "database-node",
        label: "Primary Database Node",
        role: "database",
        baseProcessingMs: 110,
        maxConcurrency: 3,
        maxQueueCapacity: 14,
      },
      {
        id: "shard-ring",
        label: "Database Shard Ring",
        role: "database",
        baseProcessingMs: 95,
        maxConcurrency: 4,
        maxQueueCapacity: 18,
      },
      {
        id: "replica-set",
        label: "Read Replica Set",
        role: "database",
        baseProcessingMs: 105,
        maxConcurrency: 4,
        maxQueueCapacity: 18,
      },
    ],
    connections: [
      // Primary synchronous critical path
      {
        id: "conn-client-cdn",
        sourceNodeId: "client-cluster",
        targetNodeId: "cdn-edge",
        transitMs: 65,
      },
      {
        id: "conn-cdn-gateway",
        sourceNodeId: "cdn-edge",
        targetNodeId: "api-gateway",
        transitMs: 70,
      },
      {
        id: "conn-gateway-lb",
        sourceNodeId: "api-gateway",
        targetNodeId: "load-balancer",
        transitMs: 60,
      },
      {
        id: "conn-lb-service-1",
        sourceNodeId: "load-balancer",
        targetNodeId: "service-api-1",
        transitMs: 70,
      },
      {
        id: "conn-service-1-cache-cluster",
        sourceNodeId: "service-api-1",
        targetNodeId: "cache-cluster",
        transitMs: 65,
      },
      {
        id: "conn-cache-cluster-db",
        sourceNodeId: "cache-cluster",
        targetNodeId: "database-node",
        transitMs: 85,
      },
      {
        id: "conn-db-replica",
        sourceNodeId: "database-node",
        targetNodeId: "replica-set",
        transitMs: 70,
      },
      // Supporting multi-tier architectural conduits
      {
        id: "conn-client-dns",
        sourceNodeId: "client-cluster",
        targetNodeId: "dns-resolver",
        transitMs: 55,
      },
      {
        id: "conn-dns-gateway",
        sourceNodeId: "dns-resolver",
        targetNodeId: "api-gateway",
        transitMs: 65,
      },
      {
        id: "conn-gateway-discovery",
        sourceNodeId: "api-gateway",
        targetNodeId: "service-discovery",
        transitMs: 55,
      },
      {
        id: "conn-discovery-service-1",
        sourceNodeId: "service-discovery",
        targetNodeId: "service-api-1",
        transitMs: 55,
      },
      {
        id: "conn-lb-service-2",
        sourceNodeId: "load-balancer",
        targetNodeId: "service-api-2",
        transitMs: 70,
      },
      {
        id: "conn-service-1-db",
        sourceNodeId: "service-api-1",
        targetNodeId: "database-node",
        transitMs: 95,
      },
      {
        id: "conn-service-2-cache-node",
        sourceNodeId: "service-api-2",
        targetNodeId: "cache-node",
        transitMs: 65,
      },
      {
        id: "conn-service-2-shard-ring",
        sourceNodeId: "service-api-2",
        targetNodeId: "shard-ring",
        transitMs: 90,
      },
      {
        id: "conn-service-2-broker",
        sourceNodeId: "service-api-2",
        targetNodeId: "message-broker",
        transitMs: 75,
      },
      {
        id: "conn-cache-node-shard-ring",
        sourceNodeId: "cache-node",
        targetNodeId: "shard-ring",
        transitMs: 80,
      },
      {
        id: "conn-broker-queue",
        sourceNodeId: "message-broker",
        targetNodeId: "queue-node",
        transitMs: 65,
      },
      {
        id: "conn-queue-worker",
        sourceNodeId: "queue-node",
        targetNodeId: "worker-pool",
        transitMs: 70,
      },
      {
        id: "conn-shard-replica",
        sourceNodeId: "shard-ring",
        targetNodeId: "replica-set",
        transitMs: 70,
      },
      {
        id: "conn-worker-replica",
        sourceNodeId: "worker-pool",
        targetNodeId: "replica-set",
        transitMs: 85,
      },
    ],
  });

/**
 * Validated failure & load scenario presets mapped onto the
 * `demo-distributed-web-platform` node IDs.
 */
export const DISTRIBUTED_WEB_PLATFORM_SCENARIOS: Readonly<
  Record<ScenarioPresetId, SimulationScenario>
> = {
  nominal: validateSimulationScenario({
    id: "nominal",
    name: "Normal Operation",
    description:
      "Healthy multi-tier web platform with steady ingress traffic, 75% cache hit rate, and zero scheduled faults.",
    configOverrides: {
      arrivalIntervalMs: 360,
      arrivalJitterMs: 60,
      cacheHitRate: 0.75,
    },
    faults: [],
  }),
  "slow-database": validateSimulationScenario({
    id: "slow-database",
    name: "Slow Database",
    description:
      "Primary database-node degrades with a 7.5x latency multiplier from 4s to 20s under elevated cache misses before recovering.",
    configOverrides: {
      arrivalIntervalMs: 210,
      arrivalJitterMs: 30,
      cacheHitRate: 0.35,
    },
    faults: [
      {
        id: "fault-dwp-slow-database",
        targetNodeId: "database-node",
        kind: "slowdown",
        startMs: 4_000,
        endMs: 20_000,
        latencyMultiplier: 7.5,
      },
    ],
  }),
  "node-crash": validateSimulationScenario({
    id: "node-crash",
    name: "Node Failure & Recovery",
    description:
      "Compute tier service-api-1 goes offline from 7s to 15s, triggering failure events and dropped traffic before recovering at 15s.",
    faults: [
      {
        id: "fault-dwp-node-crash",
        targetNodeId: "service-api-1",
        kind: "offline",
        startMs: 7_000,
        endMs: 15_000,
      },
    ],
  }),
  "traffic-spike": validateSimulationScenario({
    id: "traffic-spike",
    name: "High Traffic / Queue Pressure",
    description:
      "Burst arrival rate saturates downstream compute and database concurrency, increasing queue depth, wait latency, and drops.",
    configOverrides: {
      arrivalIntervalMs: 28,
      arrivalJitterMs: 6,
      cacheHitRate: 0.35,
    },
    faults: [],
  }),
  "cache-failure": validateSimulationScenario({
    id: "cache-failure",
    name: "Cache Eviction Storm",
    description:
      "Distributed cache-cluster goes offline from 5s to 17s, forcing origin database pressure until recovery.",
    faults: [
      {
        id: "fault-dwp-cache-failure",
        targetNodeId: "cache-cluster",
        kind: "offline",
        startMs: 5_000,
        endMs: 17_000,
      },
    ],
  }),
};

export const DISTRIBUTED_WEB_PLATFORM_SCENARIO_LIST: readonly SimulationScenario[] =
  [
    DISTRIBUTED_WEB_PLATFORM_SCENARIOS.nominal,
    DISTRIBUTED_WEB_PLATFORM_SCENARIOS["traffic-spike"],
    DISTRIBUTED_WEB_PLATFORM_SCENARIOS["cache-failure"],
    DISTRIBUTED_WEB_PLATFORM_SCENARIOS["node-crash"],
    DISTRIBUTED_WEB_PLATFORM_SCENARIOS["slow-database"],
  ];

/**
 * Returns the validated `SimulationScenario` for the distributed web platform
 * matching `presetId`.
 */
export function getDistributedWebPlatformScenario(
  presetId: ScenarioPresetId
): SimulationScenario {
  return DISTRIBUTED_WEB_PLATFORM_SCENARIOS[presetId];
}
