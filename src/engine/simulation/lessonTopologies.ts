import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  validateSimulationConfig,
  validateSimulationScenario,
} from "./simulationSchema";
import type { SimulationConfig, SimulationScenario } from "./simulationTypes";

/**
 * Validated deterministic simulation topology for the Phase 5
 * `lesson-request-journey` distributed systems interactive lesson.
 *
 * Primary critical-path connections are ordered first so the engine's chain
 * planner traverses Client -> CDN -> API Gateway -> Load Balancer -> User Service
 * -> Cache Cluster -> Primary Database -> Database Replicas.
 */
export const REQUEST_JOURNEY_SIM_CONFIG: SimulationConfig =
  validateSimulationConfig({
    id: "lesson-request-journey",
    durationMs: 24_000,
    tickResolutionMs: 50,
    seed: 42,
    arrivalIntervalMs: 450,
    arrivalJitterMs: 50,
    cacheHitRate: 0.72,
    metricsWindowMs: 3_000,
    snapshotIntervalMs: 500,
    maxCachedSnapshots: 256,
    nodes: [
      {
        id: "client-cluster",
        label: "Browser / Client Cluster",
        role: "gateway",
        baseProcessingMs: 12,
        maxConcurrency: 16,
        maxQueueCapacity: 40,
      },
      {
        id: "dns-resolver",
        label: "DNS Resolver",
        role: "gateway",
        baseProcessingMs: 15,
        maxConcurrency: 16,
        maxQueueCapacity: 32,
      },
      {
        id: "cdn-edge",
        label: "CDN Edge Network",
        role: "cache",
        baseProcessingMs: 16,
        maxConcurrency: 14,
        maxQueueCapacity: 32,
      },
      {
        id: "api-gateway",
        label: "API Gateway",
        role: "gateway",
        baseProcessingMs: 24,
        maxConcurrency: 12,
        maxQueueCapacity: 28,
      },
      {
        id: "load-balancer",
        label: "Load Balancer",
        role: "compute",
        baseProcessingMs: 18,
        maxConcurrency: 12,
        maxQueueCapacity: 28,
      },
      {
        id: "user-service",
        label: "User Service",
        role: "compute",
        baseProcessingMs: 55,
        maxConcurrency: 4,
        maxQueueCapacity: 14,
      },
      {
        id: "product-service",
        label: "Product Service",
        role: "compute",
        baseProcessingMs: 60,
        maxConcurrency: 4,
        maxQueueCapacity: 14,
      },
      {
        id: "order-service",
        label: "Order Service",
        role: "compute",
        baseProcessingMs: 70,
        maxConcurrency: 4,
        maxQueueCapacity: 14,
      },
      {
        id: "cache-cluster",
        label: "Cache Cluster",
        role: "cache",
        baseProcessingMs: 20,
        maxConcurrency: 12,
        maxQueueCapacity: 24,
      },
      {
        id: "message-broker",
        label: "Message Broker",
        role: "compute",
        baseProcessingMs: 28,
        maxConcurrency: 8,
        maxQueueCapacity: 32,
      },
      {
        id: "queue-node",
        label: "Async Task Queue",
        role: "compute",
        baseProcessingMs: 25,
        maxConcurrency: 8,
        maxQueueCapacity: 36,
      },
      {
        id: "worker-pool",
        label: "Worker Pool",
        role: "compute",
        baseProcessingMs: 85,
        maxConcurrency: 4,
        maxQueueCapacity: 24,
      },
      {
        id: "database-node",
        label: "Primary Database",
        role: "database",
        baseProcessingMs: 110,
        maxConcurrency: 3,
        maxQueueCapacity: 14,
      },
      {
        id: "replica-set",
        label: "Database Replicas",
        role: "database",
        baseProcessingMs: 75,
        maxConcurrency: 5,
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
        id: "conn-lb-user",
        sourceNodeId: "load-balancer",
        targetNodeId: "user-service",
        transitMs: 70,
      },
      {
        id: "conn-user-cache",
        sourceNodeId: "user-service",
        targetNodeId: "cache-cluster",
        transitMs: 60,
      },
      {
        id: "conn-cache-db",
        sourceNodeId: "cache-cluster",
        targetNodeId: "database-node",
        transitMs: 80,
      },
      {
        id: "conn-db-replica",
        sourceNodeId: "database-node",
        targetNodeId: "replica-set",
        transitMs: 75,
      },
      // Supporting distributed lesson conduits
      {
        id: "conn-client-dns",
        sourceNodeId: "client-cluster",
        targetNodeId: "dns-resolver",
        transitMs: 55,
      },
      {
        id: "conn-lb-product",
        sourceNodeId: "load-balancer",
        targetNodeId: "product-service",
        transitMs: 70,
      },
      {
        id: "conn-lb-order",
        sourceNodeId: "load-balancer",
        targetNodeId: "order-service",
        transitMs: 75,
      },
      {
        id: "conn-order-product",
        sourceNodeId: "order-service",
        targetNodeId: "product-service",
        transitMs: 55,
      },
      {
        id: "conn-product-cache",
        sourceNodeId: "product-service",
        targetNodeId: "cache-cluster",
        transitMs: 60,
      },
      {
        id: "conn-user-db",
        sourceNodeId: "user-service",
        targetNodeId: "database-node",
        transitMs: 95,
      },
      {
        id: "conn-product-replica",
        sourceNodeId: "product-service",
        targetNodeId: "replica-set",
        transitMs: 85,
      },
      {
        id: "conn-order-db",
        sourceNodeId: "order-service",
        targetNodeId: "database-node",
        transitMs: 95,
      },
      {
        id: "conn-order-broker",
        sourceNodeId: "order-service",
        targetNodeId: "message-broker",
        transitMs: 70,
      },
      {
        id: "conn-broker-queue",
        sourceNodeId: "message-broker",
        targetNodeId: "queue-node",
        transitMs: 60,
      },
      {
        id: "conn-queue-worker",
        sourceNodeId: "queue-node",
        targetNodeId: "worker-pool",
        transitMs: 70,
      },
      {
        id: "conn-worker-replica",
        sourceNodeId: "worker-pool",
        targetNodeId: "replica-set",
        transitMs: 80,
      },
    ],
  });

/**
 * Validated interactive experiment scenario presets mapped onto the
 * `lesson-request-journey` node IDs.
 */
export const REQUEST_JOURNEY_SCENARIOS: Readonly<
  Record<ScenarioPresetId, SimulationScenario>
> = {
  nominal: validateSimulationScenario({
    id: "nominal",
    name: "Normal Operation",
    description:
      "Healthy distributed request journey with steady ingress traffic, 72% cache hit rate, and zero scheduled faults.",
    configOverrides: {
      arrivalIntervalMs: 420,
      arrivalJitterMs: 50,
      cacheHitRate: 0.72,
    },
    faults: [],
  }),
  "slow-database": validateSimulationScenario({
    id: "slow-database",
    name: "Slow Database",
    description:
      "Primary database-node degrades with a 7.5x latency multiplier from 4s to 20s under elevated cache misses before recovering.",
    configOverrides: {
      arrivalIntervalMs: 260,
      cacheHitRate: 0.35,
    },
    faults: [
      {
        id: "fault-rj-slow-database",
        targetNodeId: "database-node",
        kind: "slowdown",
        startMs: 4_000,
        endMs: 20_000,
        latencyMultiplier: 7.5,
      },
    ],
  }),
  "cache-failure": validateSimulationScenario({
    id: "cache-failure",
    name: "Cache Miss / Failure",
    description:
      "Cache cluster goes offline from 5s to 17s under read load, eliminating cache hits and flooding origin database concurrency.",
    configOverrides: {
      arrivalIntervalMs: 240,
      arrivalJitterMs: 20,
      cacheHitRate: 0.15,
    },
    faults: [
      {
        id: "fault-rj-cache-failure",
        targetNodeId: "cache-cluster",
        kind: "offline",
        startMs: 5_000,
        endMs: 17_000,
      },
    ],
  }),
  "traffic-spike": validateSimulationScenario({
    id: "traffic-spike",
    name: "Traffic Spike",
    description:
      "Burst arrival rate raises downstream concurrency and queue depth across compute, cache, and database tiers.",
    configOverrides: {
      arrivalIntervalMs: 42,
      arrivalJitterMs: 8,
      cacheHitRate: 0.45,
    },
    faults: [],
  }),
  "node-crash": validateSimulationScenario({
    id: "node-crash",
    name: "Node Failure & Recovery",
    description:
      "User service goes offline from 7s to 15s, triggering failure events and dropped requests before recovering cleanly at 15s.",
    faults: [
      {
        id: "fault-rj-node-crash",
        targetNodeId: "user-service",
        kind: "offline",
        startMs: 7_000,
        endMs: 15_000,
      },
    ],
  }),
};

export const REQUEST_JOURNEY_SCENARIO_LIST: readonly SimulationScenario[] = [
  REQUEST_JOURNEY_SCENARIOS.nominal,
  REQUEST_JOURNEY_SCENARIOS["slow-database"],
  REQUEST_JOURNEY_SCENARIOS["cache-failure"],
  REQUEST_JOURNEY_SCENARIOS["traffic-spike"],
  REQUEST_JOURNEY_SCENARIOS["node-crash"],
];

/**
 * Returns the validated `SimulationScenario` for the `lesson-request-journey`
 * topology matching `presetId`.
 */
export function getRequestJourneyScenario(
  presetId: ScenarioPresetId
): SimulationScenario {
  return REQUEST_JOURNEY_SCENARIOS[presetId];
}
