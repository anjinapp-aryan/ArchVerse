import { describe, expect, it } from "vitest";
import {
  REQUEST_JOURNEY_CONNECTION_IDS,
  REQUEST_JOURNEY_LESSON,
  compareExperimentFrames,
  extractMetricsBreakdown,
} from "@/engine/lessons";
import {
  createSimulationEngine,
  type SimulationConfig,
  type SimulationFrameState,
} from "@/engine/simulation";
import {
  REQUEST_JOURNEY_SCENARIOS,
  REQUEST_JOURNEY_SIM_CONFIG,
  getRequestJourneyScenario,
} from "@/engine/simulation/lessonTopologies";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

const ALL_SCENARIO_IDS: readonly ScenarioPresetId[] = [
  "nominal",
  "slow-database",
  "cache-failure",
  "traffic-spike",
  "node-crash",
];

function stripCacheFlag(
  frame: SimulationFrameState
): Omit<SimulationFrameState, "cacheHitFromSnapshot"> {
  const { cacheHitFromSnapshot: _ignored, ...rest } = frame;
  return rest;
}

describe("ArchVerse Phase 5 Request Journey Multi-Branch Simulation & Experiments", () => {
  it("exercises all 14 nodes across DNS, CDN hit/miss, LB fan-out, async decoupled broker->queue->worker->replica, WAL replication, and reverse return packets with zero implicit-* links", () => {
    const engine = createSimulationEngine();
    const validConnSet = new Set(REQUEST_JOURNEY_CONNECTION_IDS);

    const observedPacketDirections = new Set<string>();
    const observedConnections = new Set<string>();
    const observedPacketConnections = new Set<string>();

    for (let t = 0; t <= REQUEST_JOURNEY_SIM_CONFIG.durationMs; t += 50) {
      const frame = engine.evaluateAt(
        t,
        REQUEST_JOURNEY_SCENARIOS.nominal,
        REQUEST_JOURNEY_SIM_CONFIG
      );
      for (const pkt of frame.packets) {
        observedPacketDirections.add(pkt.direction);
        observedPacketConnections.add(pkt.connectionId);
        expect(pkt.connectionId.startsWith("implicit-")).toBe(false);
        expect(validConnSet.has(pkt.connectionId)).toBe(true);
      }
    }

    const finalFrame = engine.evaluateAt(
      REQUEST_JOURNEY_SIM_CONFIG.durationMs,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );

    // 1. All 14 nodes receive and process requests
    expect(Object.keys(finalFrame.nodes)).toHaveLength(14);
    for (const nodeId of REQUEST_JOURNEY_LESSON.componentIds) {
      const node = finalFrame.nodes[nodeId];
      expect(node, `Missing node "${nodeId}"`).toBeDefined();
      expect(node!.metrics.requestCount).toBeGreaterThan(0);
      expect(node!.metrics.completedCount).toBeGreaterThan(0);
    }

    // 2. Zero implicit-* connections across all events & packets
    for (const ev of finalFrame.events) {
      if (ev.connectionId) {
        observedConnections.add(ev.connectionId);
        expect(ev.connectionId.startsWith("implicit-")).toBe(false);
        expect(validConnSet.has(ev.connectionId)).toBe(true);
      }
    }
    expect(observedConnections.size).toBeGreaterThanOrEqual(10);
    expect(observedPacketConnections.size).toBe(19);
    expect(observedPacketConnections.has("conn-order-product")).toBe(true);

    // 3. DNS resolution hits dns-resolver
    const dnsForwards = finalFrame.events.filter(
      (e) =>
        e.type === "REQUEST_FORWARDED" &&
        e.targetNodeId === "dns-resolver" &&
        e.connectionId === "conn-client-dns"
    );
    expect(dnsForwards.length).toBeGreaterThan(0);

    // 4. CDN Edge emits both CACHE_HIT and CACHE_MISS across traffic
    const cdnHits = finalFrame.events.filter(
      (e) => e.type === "CACHE_HIT" && e.nodeId === "cdn-edge"
    );
    const cdnMisses = finalFrame.events.filter(
      (e) => e.type === "CACHE_MISS" && e.nodeId === "cdn-edge"
    );
    expect(cdnHits.length).toBeGreaterThan(0);
    expect(cdnMisses.length).toBeGreaterThan(0);

    // 5. Load Balancer distributes across user-service, product-service, and order-service
    const lbTargets = new Set(
      finalFrame.events
        .filter(
          (e) =>
            e.type === "REQUEST_FORWARDED" && e.nodeId === "load-balancer"
        )
        .map((e) => (e.type === "REQUEST_FORWARDED" ? e.targetNodeId : ""))
    );
    expect(lbTargets).toEqual(
      new Set(["user-service", "product-service", "order-service"])
    );

    // 6. Order service triggers async pipeline (broker -> queue -> worker -> replica) & WAL replication (db -> replica)
    const expectedAsyncAndReplConnections = [
      "conn-order-broker",
      "conn-broker-queue",
      "conn-queue-worker",
      "conn-worker-replica",
      "conn-db-replica",
    ];
    for (const connId of expectedAsyncAndReplConnections) {
      expect(
        observedPacketConnections.has(connId),
        `Expected traffic on "${connId}"`
      ).toBe(true);
    }

    // 7. Reverse return packets and RESPONSE_RETURNED events at client-cluster
    expect(observedPacketDirections.has("forward")).toBe(true);
    expect(observedPacketDirections.has("return")).toBe(true);
    const clientReturns = finalFrame.events.filter(
      (e) => e.type === "RESPONSE_RETURNED" && e.nodeId === "client-cluster"
    );
    expect(clientReturns.length).toBeGreaterThan(0);

    // 8. Decoupled async worker-pool runs concurrently without inflating synchronous client HTTP latency
    const responseReturnedForOrder = finalFrame.events.find(
      (e) =>
        e.type === "RESPONSE_RETURNED" &&
        e.nodeId === "client-cluster" &&
        e.requestId === "req-0003"
    );
    const workerStartedForOrder = finalFrame.events.find(
      (e) =>
        e.type === "PROCESSING_STARTED" &&
        e.nodeId === "worker-pool" &&
        e.requestId === "req-0003"
    );
    expect(responseReturnedForOrder).toBeDefined();
    expect(workerStartedForOrder).toBeDefined();
    expect(workerStartedForOrder!.timestampMs).toBeLessThan(
      responseReturnedForOrder!.timestampMs
    );

    // Even if worker-pool processing slows down by 20x, client RESPONSE_RETURNED latencies stay identical
    const slowWorkerConfig: SimulationConfig = {
      ...REQUEST_JOURNEY_SIM_CONFIG,
      nodes: REQUEST_JOURNEY_SIM_CONFIG.nodes.map((n) =>
        n.id === "worker-pool" ? { ...n, baseProcessingMs: 1_700 } : n
      ),
    };
    const slowWorkerEngine = createSimulationEngine();
    const slowWorkerFinal = slowWorkerEngine.evaluateAt(
      REQUEST_JOURNEY_SIM_CONFIG.durationMs,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      slowWorkerConfig
    );
    const baselineReturnLatencies = clientReturns.map((e) =>
      e.type === "RESPONSE_RETURNED" ? e.totalLatencyMs : -1
    );
    const slowWorkerReturnLatencies = slowWorkerFinal.events
      .filter(
        (e) => e.type === "RESPONSE_RETURNED" && e.nodeId === "client-cluster"
      )
      .map((e) => (e.type === "RESPONSE_RETURNED" ? e.totalLatencyMs : -1));
    expect(slowWorkerReturnLatencies).toEqual(baselineReturnLatencies);
  });

  it("maintains bit-identical deterministic replay (forward vs backward, cached vs uncached across all 5 scenarios, and scenario cache isolation)", () => {
    for (const scenarioId of ALL_SCENARIO_IDS) {
      const scenario = getRequestJourneyScenario(scenarioId);
      const forwardEngine = createSimulationEngine();
      const backwardEngine = createSimulationEngine();
      const uncachedEngine = createSimulationEngine();

      const forwardFrames = new Map<number, SimulationFrameState>();
      for (let t = 0; t <= REQUEST_JOURNEY_SIM_CONFIG.durationMs; t += 500) {
        const cached = forwardEngine.evaluateAt(
          t,
          scenario,
          REQUEST_JOURNEY_SIM_CONFIG
        );
        const uncached = uncachedEngine.evaluateUncachedAt(
          t,
          scenario,
          REQUEST_JOURNEY_SIM_CONFIG
        );
        expect(stripCacheFlag(cached)).toEqual(stripCacheFlag(uncached));
        expect(JSON.stringify(stripCacheFlag(cached))).toBe(
          JSON.stringify(stripCacheFlag(uncached))
        );
        forwardFrames.set(t, cached);
      }

      for (let t = REQUEST_JOURNEY_SIM_CONFIG.durationMs; t >= 0; t -= 500) {
        const backward = backwardEngine.evaluateAt(
          t,
          scenario,
          REQUEST_JOURNEY_SIM_CONFIG
        );
        const forward = forwardFrames.get(t)!;

        expect(backward.time).toEqual(forward.time);
        expect(backward.activePhaseIndex).toBe(forward.activePhaseIndex);
        expect(backward.nodes).toEqual(forward.nodes);
        expect(backward.packets).toEqual(forward.packets);
        expect(backward.events).toEqual(forward.events);
        expect(backward.recentEvents).toEqual(forward.recentEvents);
        expect(backward.networkMetrics).toEqual(forward.networkMetrics);
      }
    }

    // Snapshot cache invalidation on scenario switch and explicit clearCache()
    const cacheEngine = createSimulationEngine();
    const nominalA = cacheEngine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(nominalA.cacheHitFromSnapshot).toBe(false);

    const nominalWarm = cacheEngine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(nominalWarm.cacheHitFromSnapshot).toBe(true);

    // Switching scenario does not read nominal's cached snapshot
    const slowDb = cacheEngine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS["slow-database"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(slowDb.cacheHitFromSnapshot).toBe(false);
    expect(slowDb.scenarioId).toBe("slow-database");

    // Invalidate cache explicitly -> next nominal eval misses snapshot cache cleanly
    cacheEngine.clearCache();
    expect(cacheEngine.getCacheStats().size).toBe(0);
    const nominalAfterClear = cacheEngine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(nominalAfterClear.cacheHitFromSnapshot).toBe(false);
    expect(stripCacheFlag(nominalAfterClear)).toEqual(stripCacheFlag(nominalA));
  });

  it("computes accurate extractMetricsBreakdown (zeroed at t=0, paused stability, distinct buckets)", () => {
    const engine = createSimulationEngine();

    const frame0 = engine.evaluateAt(
      0,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    const breakdown0 = extractMetricsBreakdown(frame0);
    expect(breakdown0).toEqual({
      instantaneous: {
        activePackets: 0,
        totalQueueDepth: 0,
        totalQueueCapacity: 350,
        healthyNodes: 14,
        degradedNodes: 0,
        offlineNodes: 0,
      },
      windowed3s: {
        throughputRps: 0,
        endToEndLatencyMs: 0,
        windowMs: 3_000,
      },
      average: {
        p95LatencyMs: 0,
        avgNodeLatencyMs: breakdown0.average.avgNodeLatencyMs,
      },
      cumulative: {
        requestCount: 0,
        successfulCount: 0,
        failedCount: 0,
        inFlightCount: 0,
      },
    });
    expect(breakdown0.average.avgNodeLatencyMs).toBeGreaterThan(0);

    // Paused stability at t = 12_000 under slow-database (active queues & degraded latency)
    const slowDbFrameA = engine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS["slow-database"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    const slowDbFrameB = engine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS["slow-database"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    const breakdownA = extractMetricsBreakdown(slowDbFrameA);
    const breakdownB = extractMetricsBreakdown(slowDbFrameB);
    expect(breakdownA).toEqual(breakdownB);

    expect(breakdownA.instantaneous.activePackets).toBeGreaterThan(0);
    expect(breakdownA.instantaneous.degradedNodes).toBeGreaterThan(0);
    expect(breakdownA.windowed3s.windowMs).toBe(3_000);
    expect(breakdownA.windowed3s.throughputRps).toBeGreaterThan(0);
    expect(breakdownA.windowed3s.endToEndLatencyMs).toBeGreaterThan(0);
    expect(breakdownA.average.p95LatencyMs).toBeGreaterThan(0);
    expect(breakdownA.average.avgNodeLatencyMs).toBeGreaterThan(0);
    expect(breakdownA.cumulative.requestCount).toBeGreaterThan(0);
    expect(breakdownA.cumulative.successfulCount).toBeGreaterThan(0);
    expect(
      breakdownA.cumulative.successfulCount +
        breakdownA.cumulative.failedCount +
        breakdownA.cumulative.inFlightCount
    ).toBe(breakdownA.cumulative.requestCount);
  });

  it("verifies all 5 experiments, node-crash failover/recovery at t >= 15s, compareExperimentFrames deltas, and reversible switches back to nominal", () => {
    const engine = createSimulationEngine();

    // 1. Nominal baseline at t = 12_000
    const nominal12s = engine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(
      Object.values(nominal12s.nodes).every(
        (n) => n.metrics.health === "healthy"
      )
    ).toBe(true);
    expect(nominal12s.networkMetrics.failedCount).toBe(0);

    // 2. Slow Database (t = 12_000)
    const slowDb12s = engine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS["slow-database"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(slowDb12s.nodes["database-node"]?.metrics.health).toBe("degraded");
    const slowDbCmp = compareExperimentFrames(nominal12s, slowDb12s);
    expect(slowDbCmp.endToEndLatencyDeltaMs).toBeGreaterThan(0);
    expect(slowDbCmp.p95LatencyDeltaMs).toBeGreaterThan(0);
    expect(slowDbCmp.degradedOrOfflineNodes.map((n) => n.nodeId)).toContain(
      "database-node"
    );
    expect(slowDbCmp.summaryText).toContain("Slow Database");

    // 3. Cache Failure (t = 11_000)
    const nominal11s = engine.evaluateAt(
      11_000,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    const cacheFail11s = engine.evaluateAt(
      11_000,
      REQUEST_JOURNEY_SCENARIOS["cache-failure"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(cacheFail11s.nodes["cache-cluster"]?.metrics.health).toBe("offline");
    const cacheFailCmp = compareExperimentFrames(nominal11s, cacheFail11s);
    expect(cacheFailCmp.endToEndLatencyDeltaMs).toBeGreaterThan(0);
    expect(
      cacheFail11s.nodes["database-node"]!.metrics.requestCount
    ).toBeGreaterThan(nominal11s.nodes["database-node"]!.metrics.requestCount);
    expect(cacheFailCmp.degradedOrOfflineNodes.map((n) => n.nodeId)).toContain(
      "cache-cluster"
    );

    // 4. Traffic Spike (t = 10_500)
    const nominal10500 = engine.evaluateAt(
      10_500,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    const spike10500 = engine.evaluateAt(
      10_500,
      REQUEST_JOURNEY_SCENARIOS["traffic-spike"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    const spikeCmp = compareExperimentFrames(nominal10500, spike10500);
    expect(spikeCmp.throughputDeltaRps).toBeGreaterThan(0);
    expect(spikeCmp.endToEndLatencyDeltaMs).toBeGreaterThan(0);
    expect(spikeCmp.p95LatencyDeltaMs).toBeGreaterThan(0);
    expect(spikeCmp.bottleneckNode).not.toBeNull();
    expect(spike10500.nodes["database-node"]!.metrics.utilization).toBeGreaterThan(
      nominal10500.nodes["database-node"]!.metrics.utilization
    );

    // 5. Node Crash failover during [7s..15s) and recovery at t >= 15s
    const nominal10s = engine.evaluateAt(
      10_000,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    const crash10s = engine.evaluateAt(
      10_000,
      REQUEST_JOURNEY_SCENARIOS["node-crash"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(crash10s.nodes["user-service"]?.metrics.health).toBe("offline");
    expect(crash10s.nodes["user-service"]?.metrics.errorCount).toBeGreaterThan(0);
    const crashCmp = compareExperimentFrames(nominal10s, crash10s);
    expect(crashCmp.failedCountDelta).toBeGreaterThan(0);
    expect(crashCmp.degradedOrOfflineNodes.map((n) => n.nodeId)).toContain(
      "user-service"
    );

    // Load Balancer routes around offline user-service to product-service/order-service
    const lbFailoverForwards = crash10s.events.filter(
      (e) =>
        e.type === "REQUEST_FORWARDED" &&
        e.nodeId === "load-balancer" &&
        e.timestampMs >= 8_000 &&
        e.timestampMs <= 10_000 &&
        (e.targetNodeId === "product-service" ||
          e.targetNodeId === "order-service")
    );
    expect(lbFailoverForwards.length).toBeGreaterThan(0);

    // Recovery at t >= 15_000
    const crash16s = engine.evaluateAt(
      16_000,
      REQUEST_JOURNEY_SCENARIOS["node-crash"],
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(crash16s.nodes["user-service"]?.metrics.health).toBe("healthy");
    const recoveredEvent = crash16s.events.find(
      (e) =>
        e.type === "NODE_RECOVERED" &&
        e.nodeId === "user-service" &&
        e.timestampMs >= 15_000
    );
    expect(recoveredEvent).toBeDefined();

    // 6. Reversible switch back to nominal matches baseline bit-for-bit
    const revertedNominal12s = engine.evaluateAt(
      12_000,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(stripCacheFlag(revertedNominal12s)).toEqual(
      stripCacheFlag(nominal12s)
    );
  });
});
