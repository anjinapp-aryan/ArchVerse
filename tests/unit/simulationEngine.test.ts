import { describe, expect, it } from "vitest";
import {
  buildSimulationCacheKey,
  computeNetworkMetrics,
  computeNodeMetrics,
  computePacketAtTime,
  createSimulationEngine,
  DEFAULT_DEMO_TOPOLOGY_CONFIG,
  evaluateActivePackets,
  EventLogBuilder,
  getEventsUpTo,
  getRecentEvents,
  getScenarioPreset,
  SnapshotCache,
  validateSimulationConfig,
  validateSimulationScenario,
  type NodeMetricAccumulator,
  type PacketTransitSpan,
  type SimulationConfig,
  type SimulationFrameState,
  type SimulationRequest,
  type SimulationScenario,
} from "@/engine/simulation";
import {
  DEMO_CONDUIT_ROUTES,
  DEMO_NODE_POSITIONS,
  interpolatePolyline,
  mapSimulationToNodeStatuses,
  mapSimulationToVisualPackets,
} from "@/engine/viewport/simulationAdapter";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

const ALL_SCENARIOS: readonly ScenarioPresetId[] = [
  "nominal",
  "slow-database",
  "node-crash",
  "traffic-spike",
  "cache-failure",
];

function stripCacheFlag(
  frame: SimulationFrameState
): Omit<SimulationFrameState, "cacheHitFromSnapshot"> {
  const { cacheHitFromSnapshot: _ignored, ...rest } = frame;
  return rest;
}

describe("ArchVerse Phase 3 Simulation Engine Unit Suite", () => {
  describe("Event Ordering, Boundaries, Duplicates & Lifecycle", () => {
    it("orders events deterministically by timestamp, sequenceId, and id while suppressing duplicates", () => {
      const log = new EventLogBuilder();

      const e1 = log.append({
        id: "evt-b",
        timestampMs: 500,
        type: "REQUEST_RECEIVED",
        requestId: "req-1",
        nodeId: "ingress-gateway",
      });
      const e2 = log.append({
        id: "evt-a",
        timestampMs: 500,
        type: "PROCESSING_STARTED",
        requestId: "req-1",
        nodeId: "ingress-gateway",
      });
      const e0 = log.append({
        id: "evt-early",
        timestampMs: 100,
        type: "REQUEST_RECEIVED",
        requestId: "req-0",
        nodeId: "ingress-gateway",
      });

      // Duplicate id suppression
      const dup = log.append({
        id: "evt-a",
        timestampMs: 500,
        type: "PROCESSING_STARTED",
        requestId: "req-1",
        nodeId: "ingress-gateway",
      });
      expect(dup).toBeNull();
      expect(log.size).toBe(3);

      // Same timestamp + forced equal sequenceId falls back to id.localeCompare
      const rawDup = log.appendRaw({
        id: "evt-a",
        sequenceId: 1,
        timestampMs: 500,
        type: "PROCESSING_STARTED",
        requestId: "req-1",
        nodeId: "ingress-gateway",
      });
      expect(rawDup).toBe(false);

      const tieSeqFirst = log.appendRaw({
        id: "tie-01",
        sequenceId: 2,
        timestampMs: 500,
        type: "QUEUE_UPDATED",
        nodeId: "ingress-gateway",
        queueDepth: 1,
        maxQueueCapacity: 24,
        activeCount: 8,
      });
      expect(tieSeqFirst).toBe(true);

      const ordered = log.toArray();
      expect(ordered.map((e) => e.id)).toEqual([
        e0!.id,
        e1!.id,
        e2!.id,
        "tie-01",
      ]);

      // Boundary filtering for getEventsUpTo and getRecentEvents
      expect(getEventsUpTo(ordered, 0)).toEqual([]);
      expect(getEventsUpTo(ordered, 100).map((e) => e.id)).toEqual(["evt-early"]);
      expect(getEventsUpTo(ordered, 500)).toHaveLength(4);
      expect(getRecentEvents(ordered, 500, 0).map((e) => e.id)).toEqual([
        "evt-b",
        "evt-a",
        "tie-01",
      ]);
      expect(getRecentEvents(ordered, 500, 400).map((e) => e.id)).toEqual([
        "evt-early",
        "evt-b",
        "evt-a",
        "tie-01",
      ]);
    });

    it("models full request/response lifecycle, overlapping requests, and NODE_FAILURE/NODE_RECOVERED transitions", () => {
      const engine = createSimulationEngine();
      const nominalEnd = engine.evaluateAt(24_000, "nominal");

      // First request req-0001 completes full lifecycle cleanly
      const req1Events = nominalEnd.events.filter(
        (e) => e.requestId === "req-0001"
      );
      const req1Types = req1Events.map((e) => e.type);
      expect(req1Types).toContain("REQUEST_RECEIVED");
      expect(req1Types).toContain("PROCESSING_STARTED");
      expect(req1Types).toContain("PROCESSING_COMPLETED");
      expect(req1Types).toContain("REQUEST_FORWARDED");
      expect(req1Types).toContain("CACHE_LOOKUP_STARTED");
      expect(
        req1Types.includes("CACHE_HIT") || req1Types.includes("CACHE_MISS")
      ).toBe(true);
      expect(req1Types).toContain("RESPONSE_RECEIVED");
      expect(req1Types[req1Types.length - 1]).toBe("RESPONSE_RETURNED");

      // Overlapping requests in traffic-spike (110ms arrival < round-trip latency)
      const spikeAt10s = engine.evaluateAt(10_000, "traffic-spike");
      const activeReqIds = new Set(spikeAt10s.packets.map((p) => p.requestId));
      expect(activeReqIds.size).toBeGreaterThan(1);

      // Boundary timestamps: 0, fault startMs (7000), fault endMs (15000), durationMs (24000)
      const crashAt0 = engine.evaluateAt(0, "node-crash");
      expect(crashAt0.events).toHaveLength(0);
      expect(crashAt0.time.currentMs).toBe(0);

      const crashBeforeStart = engine.evaluateAt(6_999, "node-crash");
      expect(crashBeforeStart.nodes["compute-rack"]?.metrics.health).toBe(
        "healthy"
      );

      const crashAtStart = engine.evaluateAt(7_000, "node-crash");
      expect(crashAtStart.nodes["compute-rack"]?.metrics.health).toBe(
        "offline"
      );
      const failureEventsAtStart = crashAtStart.events.filter(
        (e) => e.type === "NODE_FAILURE"
      );
      expect(failureEventsAtStart).toHaveLength(1);
      expect(failureEventsAtStart[0]?.timestampMs).toBe(7_000);

      // Still only 1 NODE_FAILURE emitted while fault remains active
      const crashMid = engine.evaluateAt(10_000, "node-crash");
      expect(
        crashMid.events.filter((e) => e.type === "NODE_FAILURE")
      ).toHaveLength(1);

      const crashAtEnd = engine.evaluateAt(15_000, "node-crash");
      expect(crashAtEnd.nodes["compute-rack"]?.metrics.health).toBe("healthy");
      const recoveryEvents = crashAtEnd.events.filter(
        (e) => e.type === "NODE_RECOVERED"
      );
      expect(recoveryEvents).toHaveLength(1);
      expect(recoveryEvents[0]?.timestampMs).toBe(15_000);

      // Clamping beyond boundaries
      const clampedNeg = engine.evaluateAt(-500, "nominal");
      expect(clampedNeg.time.currentMs).toBe(0);
      const clampedOver = engine.evaluateAt(99_999, "nominal");
      expect(clampedOver.time.currentMs).toBe(24_000);
    });
  });

  describe("Packet Trajectory & Half-Open Window Semantics", () => {
    it("evaluates [startTimeMs, endTimeMs), midpoint, arrival disappearance, backward scrub, and failed/delayed statuses", () => {
      const spans: PacketTransitSpan[] = [
        {
          id: "pkt-a",
          requestId: "req-1",
          connectionId: "conduit-ingress-to-rack",
          sourceNodeId: "ingress-gateway",
          targetNodeId: "compute-rack",
          startTimeMs: 100,
          endTimeMs: 300,
          direction: "forward",
        },
        {
          id: "pkt-b",
          requestId: "req-2",
          connectionId: "conduit-rack-to-storage",
          sourceNodeId: "compute-rack",
          targetNodeId: "storage-stack",
          startTimeMs: 150,
          endTimeMs: 350,
          direction: "return",
          delayed: true,
        },
        {
          id: "pkt-c",
          requestId: "req-3",
          connectionId: "conduit-rack-to-cache",
          sourceNodeId: "compute-rack",
          targetNodeId: "cache-node",
          startTimeMs: 150,
          endTimeMs: 350,
          direction: "forward",
          failed: true,
        },
      ];

      expect(computePacketAtTime(spans[0]!, 99)).toBeNull();
      const atStart = computePacketAtTime(spans[0]!, 100);
      expect(atStart).not.toBeNull();
      expect(atStart!.progress).toBe(0);
      expect(atStart!.sourceNodeId).toBe("ingress-gateway");
      expect(atStart!.targetNodeId).toBe("compute-rack");
      expect(atStart!.status).toBe("in-flight");

      const atMid = computePacketAtTime(spans[0]!, 200);
      expect(atMid!.progress).toBeCloseTo(0.5, 6);

      // Disappears at endTimeMs (half-open interval)
      expect(computePacketAtTime(spans[0]!, 300)).toBeNull();

      // Active packet evaluation with deterministic sorting + status mapping
      const activeAt200 = evaluateActivePackets(spans, 200);
      expect(activeAt200.map((p) => p.id)).toEqual(["pkt-a", "pkt-b", "pkt-c"]);
      expect(activeAt200[1]!.status).toBe("delayed");
      expect(activeAt200[1]!.direction).toBe("return");
      expect(activeAt200[2]!.status).toBe("failed");

      // Backward scrubbing in engine restores disappeared packet identically
      const engine = createSimulationEngine();
      const at180 = engine.evaluateAt(180, "nominal");
      expect(at180.packets.length).toBeGreaterThan(0);
      const firstPacket = at180.packets[0]!;
      const pastEnd = engine.evaluateAt(firstPacket.endTimeMs, "nominal");
      expect(
        pastEnd.packets.find((p) => p.id === firstPacket.id)
      ).toBeUndefined();
      const scrubbedBack = engine.evaluateAt(180, "nominal");
      expect(scrubbedBack.packets).toEqual(at180.packets);
    });
  });

  describe("Metrics Engine Math & Edge Cases", () => {
    it("returns exact zeros at t = 0 and on no-request topologies (arrivalIntervalMs > durationMs)", () => {
      const engine = createSimulationEngine();
      const atZero = engine.evaluateAt(0, "nominal");

      expect(atZero.networkMetrics).toEqual({
        endToEndLatencyMs: 0,
        p95LatencyMs: 0,
        throughputRps: 0,
        requestCount: 0,
        successfulCount: 0,
        failedCount: 0,
        activePackets: 0,
        metricsWindowMs: DEFAULT_DEMO_TOPOLOGY_CONFIG.metricsWindowMs,
        latencyBreakdown: {
          totalAverageMs: 0,
          entries: DEFAULT_DEMO_TOPOLOGY_CONFIG.nodes.map((node) => ({
            nodeId: node.id,
            label: node.label,
            averageMs: 0,
            share: 0,
          })),
        },
      });

      // Topology where durationMs < FIRST_ARRIVAL_MS (100ms) & arrivalIntervalMs > durationMs -> 0 requests
      const noRequestConfig = validateSimulationConfig({
        ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
        id: "no-request-topology",
        durationMs: 80,
        arrivalIntervalMs: 500,
      });
      const noReqFrame = engine.evaluateAt(80, "nominal", noRequestConfig);
      expect(noReqFrame.networkMetrics.requestCount).toBe(0);
      expect(noReqFrame.networkMetrics.throughputRps).toBe(0);
      expect(noReqFrame.networkMetrics.endToEndLatencyMs).toBe(0);
      expect(noReqFrame.networkMetrics.latencyBreakdown.totalAverageMs).toBe(0);

      // Direct computeNetworkMetrics with requests: [] at timeMs = 5000
      const emptyAccumulators: Record<string, NodeMetricAccumulator> = {};
      for (const node of DEFAULT_DEMO_TOPOLOGY_CONFIG.nodes) {
        emptyAccumulators[node.id] = {
          node,
          health: "healthy",
          requestCount: 0,
          completedCount: 0,
          activeCount: 0,
          queueDepth: 0,
          effectiveProcessingMs: node.baseProcessingMs,
          errorCount: 0,
          latencySumMs: 0,
          latencySamples: 0,
        };
      }
      const zeroFromEmptyReqs = computeNetworkMetrics({
        timeMs: 5_000,
        config: DEFAULT_DEMO_TOPOLOGY_CONFIG,
        nodeAccumulators: emptyAccumulators,
        requests: [],
        activePacketsCount: 0,
      });
      expect(zeroFromEmptyReqs.throughputRps).toBe(0);
      expect(zeroFromEmptyReqs.p95LatencyMs).toBe(0);
    });

    it("computes windowed throughput, nearest-rank p95, normalized latency breakdown shares, and node utilization accurately", () => {
      const requests: SimulationRequest[] = [
        // Outside 3000ms window at t = 10000 (completed at 6500 <= 7000)
        {
          id: "r1",
          sequence: 1,
          createdAtMs: 6_000,
          completedAtMs: 6_500,
          status: "completed",
          cacheHit: true,
          totalLatencyMs: 500,
        },
        // Inside (7000, 10000] window
        {
          id: "r2",
          sequence: 2,
          createdAtMs: 7_500,
          completedAtMs: 8_000,
          status: "completed",
          cacheHit: true,
          totalLatencyMs: 200,
        },
        {
          id: "r3",
          sequence: 3,
          createdAtMs: 8_200,
          completedAtMs: 8_600,
          status: "completed",
          cacheHit: false,
          totalLatencyMs: 400,
        },
        {
          id: "r4",
          sequence: 4,
          createdAtMs: 9_000,
          completedAtMs: 9_900,
          status: "completed",
          cacheHit: false,
          totalLatencyMs: 900,
        },
        {
          id: "r5",
          sequence: 5,
          createdAtMs: 9_100,
          completedAtMs: 9_200,
          status: "failed",
          cacheHit: null,
          totalLatencyMs: null,
          failureReason: "node-offline",
        },
      ];

      const accumulators: Record<string, NodeMetricAccumulator> = {};
      const latencies = [40, 90, 25, 140];
      DEFAULT_DEMO_TOPOLOGY_CONFIG.nodes.forEach((node, idx) => {
        accumulators[node.id] = {
          node,
          health: "healthy",
          requestCount: 5,
          completedCount: 4,
          activeCount: idx === 1 ? 4 : 2,
          queueDepth: idx === 1 ? 3 : 0,
          effectiveProcessingMs: node.baseProcessingMs,
          errorCount: idx === 1 ? 1 : 0,
          latencySumMs: latencies[idx]! * 4,
          latencySamples: 4,
        };
      });

      const metrics = computeNetworkMetrics({
        timeMs: 10_000,
        config: DEFAULT_DEMO_TOPOLOGY_CONFIG,
        nodeAccumulators: accumulators,
        requests,
        activePacketsCount: 2,
      });

      // 3 completions in (7000, 10000] over 3s window = 1.00 req/s
      expect(metrics.throughputRps).toBe(1);
      // Windowed latencies: [200, 400, 900] -> avg 500, nearest-rank ceil(0.95*3)=3 -> 900
      expect(metrics.endToEndLatencyMs).toBe(500);
      expect(metrics.p95LatencyMs).toBe(900);
      expect(metrics.requestCount).toBe(5);
      expect(metrics.successfulCount).toBe(4);
      expect(metrics.failedCount).toBe(1);
      expect(metrics.activePackets).toBe(2);

      // Breakdown shares sum cleanly to 1.0
      const shareSum = metrics.latencyBreakdown.entries.reduce(
        (sum, entry) => sum + entry.share,
        0
      );
      expect(shareSum).toBeCloseTo(1, 6);
      expect(metrics.latencyBreakdown.totalAverageMs).toBeCloseTo(
        40 + 90 + 25 + 140,
        1
      );

      // Node utilization clamped to [0, 1]
      const computeNodeMetricsVal = computeNodeMetrics(
        accumulators["compute-rack"]!
      );
      expect(computeNodeMetricsVal.utilization).toBe(1);
      expect(computeNodeMetricsVal.queueDepth).toBe(3);
    });
  });

  describe("Built-in Scenarios Verification", () => {
    it("nominal: maintains healthy nodes and positive throughput with zero failures", () => {
      const engine = createSimulationEngine();
      const frame = engine.evaluateAt(12_000, "nominal");

      for (const node of Object.values(frame.nodes)) {
        expect(node.metrics.health).toBe("healthy");
        expect(node.metrics.errorCount).toBe(0);
      }
      expect(frame.networkMetrics.failedCount).toBe(0);
      expect(frame.networkMetrics.successfulCount).toBeGreaterThan(0);
      expect(frame.networkMetrics.throughputRps).toBeGreaterThan(0);
    });

    it("slow-database: degrades storage-stack between 4s and 20s and increases DB latency share", () => {
      const engine = createSimulationEngine();
      const nominalAt12s = engine.evaluateAt(12_000, "nominal");
      const slowAt12s = engine.evaluateAt(12_000, "slow-database");
      const slowAt21s = engine.evaluateAt(21_000, "slow-database");

      expect(slowAt12s.nodes["storage-stack"]?.metrics.health).toBe("degraded");
      expect(slowAt12s.nodes["storage-stack"]?.metrics.processingLatencyMs).toBeGreaterThan(
        nominalAt12s.nodes["storage-stack"]!.metrics.processingLatencyMs
      );
      expect(slowAt12s.networkMetrics.endToEndLatencyMs).toBeGreaterThan(
        nominalAt12s.networkMetrics.endToEndLatencyMs
      );
      expect(slowAt21s.nodes["storage-stack"]?.metrics.health).toBe("healthy");
    });

    it("node-crash: compute-rack is offline in [7s, 15s) and recovers at 15s+", () => {
      const engine = createSimulationEngine();
      const before = engine.evaluateAt(6_000, "node-crash");
      const during = engine.evaluateAt(10_000, "node-crash");
      const atRecovery = engine.evaluateAt(15_000, "node-crash");
      const after = engine.evaluateAt(18_000, "node-crash");

      expect(before.nodes["compute-rack"]?.metrics.health).toBe("healthy");
      expect(during.nodes["compute-rack"]?.metrics.health).toBe("offline");
      expect(during.nodes["compute-rack"]?.metrics.utilization).toBe(0);
      expect(during.networkMetrics.failedCount).toBeGreaterThan(0);

      expect(atRecovery.nodes["compute-rack"]?.metrics.health).toBe("healthy");
      expect(after.nodes["compute-rack"]?.metrics.health).toBe("healthy");
      expect(after.networkMetrics.successfulCount).toBeGreaterThan(
        during.networkMetrics.successfulCount
      );
    });

    it("traffic-spike: increases arrival load, throughput, active packets, and tests worker saturation + queue overflow", () => {
      const engine = createSimulationEngine();
      const nominalAt12s = engine.evaluateAt(12_000, "nominal");
      const spikeAt12s = engine.evaluateAt(12_000, "traffic-spike");

      const maxSpikeUtil = Math.max(
        ...Object.values(spikeAt12s.nodes).map((n) => n.metrics.utilization)
      );
      const maxNominalUtil = Math.max(
        ...Object.values(nominalAt12s.nodes).map((n) => n.metrics.utilization)
      );

      expect(spikeAt12s.networkMetrics.requestCount).toBeGreaterThan(
        nominalAt12s.networkMetrics.requestCount * 2
      );
      expect(spikeAt12s.networkMetrics.throughputRps).toBeGreaterThan(
        nominalAt12s.networkMetrics.throughputRps * 2
      );
      expect(spikeAt12s.networkMetrics.activePackets).toBeGreaterThan(
        nominalAt12s.networkMetrics.activePackets
      );
      expect(maxSpikeUtil).toBeGreaterThan(maxNominalUtil);

      // Default topology under burst traffic-spike also builds real queue pressure
      const spikeTotalQueueAt12s = Object.values(spikeAt12s.nodes).reduce(
        (sum, n) => sum + n.metrics.queueDepth,
        0
      );
      expect(spikeTotalQueueAt12s).toBeGreaterThan(0);
      expect(
        spikeAt12s.events.some((e) => e.type === "QUEUE_UPDATED")
      ).toBe(true);

      // Constrained capacity config verifies queue buildup, worker saturation (1.0), and overflow drops
      const saturatedConfig = validateSimulationConfig({
        ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
        id: "saturated-topology",
        nodes: DEFAULT_DEMO_TOPOLOGY_CONFIG.nodes.map((node) =>
          node.id === "compute-rack"
            ? {
                ...node,
                baseProcessingMs: 300,
                maxConcurrency: 1,
                maxQueueCapacity: 3,
              }
            : node
        ),
      });
      const saturatedAt6s = engine.evaluateAt(
        6_000,
        "traffic-spike",
        saturatedConfig
      );
      const computeMetrics = saturatedAt6s.nodes["compute-rack"]!.metrics;
      expect(computeMetrics.utilization).toBe(1);
      expect(computeMetrics.queueDepth).toBeGreaterThan(0);
      expect(computeMetrics.queueDepth).toBeLessThanOrEqual(3);
      expect(computeMetrics.errorCount).toBeGreaterThan(0);
      expect(
        saturatedAt6s.events.some(
          (e) => e.type === "QUEUE_UPDATED" && e.nodeId === "compute-rack"
        )
      ).toBe(true);
      expect(
        saturatedAt6s.events.some(
          (e) => e.type === "REQUEST_DROPPED" && e.reason === "queue-overflow"
        )
      ).toBe(true);
    });

    it("cache-failure: cache-node goes offline in [5s, 17s), bypassing directly to storage-stack", () => {
      const engine = createSimulationEngine();
      const during = engine.evaluateAt(10_000, "cache-failure");
      const after = engine.evaluateAt(19_000, "cache-failure");

      expect(during.nodes["cache-node"]?.metrics.health).toBe("offline");
      expect(after.nodes["cache-node"]?.metrics.health).toBe("healthy");

      const bypassEvents = during.events.filter(
        (e) => e.type === "CACHE_MISS" && e.reason === "cache-offline"
      );
      expect(bypassEvents.length).toBeGreaterThan(0);

      const directToStorageHops = during.events.filter(
        (e) =>
          e.type === "REQUEST_FORWARDED" &&
          e.timestampMs >= 5_000 &&
          e.timestampMs < 17_000 &&
          e.nodeId === "compute-rack" &&
          e.targetNodeId === "storage-stack"
      );
      expect(directToStorageHops.length).toBeGreaterThan(0);
    });
  });

  describe("SnapshotCache Equality, Invalidation & Bounded LRU Eviction", () => {
    it("matches evaluateUncachedAt() identically (excluding cacheHitFromSnapshot) across all 5 scenarios and arbitrary seeks", () => {
      const seekSequence = [
        0, 733, 4_999, 7_000, 12_345, 15_000, 23_999, 10_000, 2_150, 17_500,
        500, 24_000,
      ];

      for (const scenarioId of ALL_SCENARIOS) {
        const cachedEngine = createSimulationEngine();
        const uncachedEngine = createSimulationEngine();

        for (const t of seekSequence) {
          const cached = cachedEngine.evaluateAt(t, scenarioId);
          const uncached = uncachedEngine.evaluateUncachedAt(t, scenarioId);

          expect(uncached.cacheHitFromSnapshot).toBe(false);
          expect(stripCacheFlag(cached)).toEqual(stripCacheFlag(uncached));
        }
      }
    });

    it("invalidates cache cleanly across scenario/config mutations and enforces bounded LRU eviction", () => {
      const engine = createSimulationEngine(4);

      const nominalFrame = engine.evaluateAt(5_000, "nominal");
      const spikeFrame = engine.evaluateAt(5_000, "traffic-spike");
      expect(spikeFrame.scenarioId).toBe("traffic-spike");
      expect(spikeFrame.networkMetrics.requestCount).not.toBe(
        nominalFrame.networkMetrics.requestCount
      );

      // Config change produces distinct cache key
      const altConfig: SimulationConfig = {
        ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
        seed: 777,
      };
      const altFrame = engine.evaluateAt(5_000, "nominal", altConfig);
      expect(altFrame.seed).toBe(777);

      const key1 = buildSimulationCacheKey(
        DEFAULT_DEMO_TOPOLOGY_CONFIG,
        getScenarioPreset("nominal")
      );
      const key2 = buildSimulationCacheKey(
        altConfig,
        getScenarioPreset("nominal")
      );
      expect(key1).not.toBe(key2);

      // Bounded maxCachedSnapshots enforcement
      for (let t = 0; t <= 10_000; t += 500) {
        engine.evaluateAt(t, "nominal");
      }
      expect(engine.getCacheStats().size).toBeLessThanOrEqual(4);
      expect(engine.getCacheStats().maxEntries).toBe(4);

      engine.clearCache();
      expect(engine.getCacheStats().size).toBe(0);

      // Direct SnapshotCache LRU promotion & eviction test
      const lru = new SnapshotCache<string>(2);
      lru.setCheckpoint("k", 0, "snap-0");
      lru.setCheckpoint("k", 10, "snap-10");
      // Promote tick 0 as MRU
      expect(lru.getNearestCheckpoint("k", 5)?.snapshot).toBe("snap-0");
      // Adding tick 20 must evict tick 10 (LRU), keeping 0 and 20
      lru.setCheckpoint("k", 20, "snap-20");
      expect(lru.getStats().size).toBe(2);
      expect(lru.getNearestCheckpoint("k", 15)?.tick).toBe(0);
      expect(lru.getNearestCheckpoint("k", 20)?.tick).toBe(20);
    });
  });

  describe("Zod Schema Validation", () => {
    it("rejects invalid simulation configs and fault scenarios", () => {
      expect(() =>
        validateSimulationConfig({
          ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
          nodes: [],
        })
      ).toThrow();

      expect(() =>
        validateSimulationConfig({
          ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
          nodes: [
            DEFAULT_DEMO_TOPOLOGY_CONFIG.nodes[0]!,
            DEFAULT_DEMO_TOPOLOGY_CONFIG.nodes[0]!,
          ],
        })
      ).toThrow(/Duplicate node id/);

      expect(() =>
        validateSimulationConfig({
          ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
          connections: [
            {
              id: "self-loop",
              sourceNodeId: "ingress-gateway",
              targetNodeId: "ingress-gateway",
              transitMs: 100,
            },
          ],
        })
      ).toThrow();

      expect(() =>
        validateSimulationConfig({
          ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
          connections: [
            {
              id: "bad-target",
              sourceNodeId: "ingress-gateway",
              targetNodeId: "missing-node",
              transitMs: 100,
            },
          ],
        })
      ).toThrow(/Unknown targetNodeId/);

      expect(() =>
        validateSimulationConfig({
          ...DEFAULT_DEMO_TOPOLOGY_CONFIG,
          cacheHitRate: 1.5,
        })
      ).toThrow();

      expect(() =>
        validateSimulationScenario({
          id: "nominal",
          name: "Invalid End Time",
          description: "endMs <= startMs must fail",
          faults: [
            {
              id: "bad-fault",
              targetNodeId: "compute-rack",
              kind: "offline",
              startMs: 5_000,
              endMs: 5_000,
            },
          ],
        } satisfies SimulationScenario)
      ).toThrow();

      expect(() =>
        validateSimulationScenario({
          id: "nominal",
          name: "Duplicate Fault ID",
          description: "Duplicate fault ids must fail",
          faults: [
            {
              id: "dup-fault",
              targetNodeId: "compute-rack",
              kind: "offline",
              startMs: 1_000,
              endMs: 2_000,
            },
            {
              id: "dup-fault",
              targetNodeId: "cache-node",
              kind: "offline",
              startMs: 3_000,
              endMs: 4_000,
            },
          ],
        })
      ).toThrow(/Duplicate fault id/);
    });
  });

  describe("Pure Viewport Adapter Math", () => {
    it("interpolates multi-segment polylines by arc length in forward and reverse directions", () => {
      expect(interpolatePolyline([], 0.5)).toEqual([0, 0, 0]);
      expect(interpolatePolyline([[1, 2, 3]], 0.5)).toEqual([1, 2, 3]);

      // L-shaped polyline of total length 4 (segment 1 = 3 units, segment 2 = 1 unit)
      const poly: readonly (readonly [number, number, number])[] = [
        [0, 0, 0],
        [3, 0, 0],
        [3, 0, 1],
      ];

      expect(interpolatePolyline(poly, -0.5)).toEqual([0, 0, 0]);
      expect(interpolatePolyline(poly, 1.5)).toEqual([3, 0, 1]);
      // t = 0.5 => distance 2.0 along first segment => [2, 0, 0]
      expect(interpolatePolyline(poly, 0.5)).toEqual([2, 0, 0]);
      // t = 0.75 => vertex [3, 0, 0]
      expect(interpolatePolyline(poly, 0.75)).toEqual([3, 0, 0]);
      // reverse at 0.25 => 1 - 0.25 = 0.75 => [3, 0, 0]
      expect(interpolatePolyline(poly, 0.25, true)).toEqual([3, 0, 0]);
    });

    it("maps SimulationFrameState packets and node health statuses deterministically", () => {
      const engine = createSimulationEngine();
      const crashFrame = engine.evaluateAt(10_000, "node-crash");
      const nodeStatuses = mapSimulationToNodeStatuses(crashFrame);

      expect(nodeStatuses).toHaveLength(4);
      const computeStatus = nodeStatuses.find(
        (n) => n.nodeId === "compute-rack"
      );
      expect(computeStatus?.health).toBe("offline");
      expect(computeStatus?.colorHex).toBe("#ef4444");
      expect(computeStatus?.position).toEqual(
        DEMO_NODE_POSITIONS["compute-rack"]
      );

      // Synthetic frame verifying all packet visual styles and fallback routing
      const syntheticFrame: SimulationFrameState = {
        ...crashFrame,
        packets: [
          {
            id: "p-fwd",
            requestId: "r1",
            connectionId: "conduit-ingress-to-rack",
            sourceNodeId: "ingress-gateway",
            targetNodeId: "compute-rack",
            startTimeMs: 0,
            endTimeMs: 100,
            progress: 0,
            direction: "forward",
            status: "in-flight",
          },
          {
            id: "p-ret",
            requestId: "r2",
            connectionId: "conduit-ingress-to-rack",
            sourceNodeId: "compute-rack",
            targetNodeId: "ingress-gateway",
            startTimeMs: 0,
            endTimeMs: 100,
            progress: 0,
            direction: "return",
            status: "in-flight",
          },
          {
            id: "p-delayed",
            requestId: "r3",
            connectionId: "conduit-rack-to-storage",
            sourceNodeId: "compute-rack",
            targetNodeId: "storage-stack",
            startTimeMs: 0,
            endTimeMs: 100,
            progress: 0.5,
            direction: "forward",
            status: "delayed",
          },
          {
            id: "p-failed",
            requestId: "r4",
            connectionId: "unknown-conduit",
            sourceNodeId: "ingress-gateway",
            targetNodeId: "compute-rack",
            startTimeMs: 0,
            endTimeMs: 100,
            progress: 0.5,
            direction: "forward",
            status: "failed",
          },
        ],
      };

      const visualPackets = mapSimulationToVisualPackets(
        syntheticFrame,
        DEMO_CONDUIT_ROUTES
      );
      expect(visualPackets).toHaveLength(4);
      expect(visualPackets[0]!.colorHex).toBe("#2563eb");
      expect(visualPackets[0]!.position[1]).toBeCloseTo(
        DEMO_CONDUIT_ROUTES["conduit-ingress-to-rack"]![0]![1] + 0.06,
        5
      );
      // Reverse at progress 0 starts from end of route
      const routeEnd =
        DEMO_CONDUIT_ROUTES["conduit-ingress-to-rack"]![
          DEMO_CONDUIT_ROUTES["conduit-ingress-to-rack"]!.length - 1
        ]!;
      expect(visualPackets[1]!.colorHex).toBe("#059669");
      expect(visualPackets[1]!.position[0]).toBeCloseTo(routeEnd[0], 5);
      expect(visualPackets[2]!.colorHex).toBe("#d97706");
      expect(visualPackets[2]!.scale).toBe(1.1);
      expect(visualPackets[3]!.colorHex).toBe("#dc2626");
      expect(visualPackets[3]!.scale).toBe(1.15);
    });
  });
});
