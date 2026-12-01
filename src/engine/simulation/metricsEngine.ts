import type {
  LatencyBreakdown,
  LatencyBreakdownEntry,
  NetworkMetrics,
  NodeMetrics,
  SimulationConfig,
  SimulationHealth,
  SimulationNode,
  SimulationRequest,
} from "./simulationTypes";

export interface NodeMetricAccumulator {
  readonly node: SimulationNode;
  readonly health: SimulationHealth;
  readonly requestCount: number;
  readonly completedCount: number;
  readonly activeCount: number;
  readonly queueDepth: number;
  readonly effectiveProcessingMs: number;
  readonly errorCount: number;
  readonly latencySumMs: number;
  readonly latencySamples: number;
}

export interface NetworkMetricInput {
  readonly timeMs: number;
  readonly config: SimulationConfig;
  readonly nodeAccumulators: Readonly<Record<string, NodeMetricAccumulator>>;
  readonly requests: readonly SimulationRequest[];
  readonly activePacketsCount: number;
}

const SHARE_SCALE = 10_000;

function roundTo1Decimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function roundTo2Decimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundTo3Decimals(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Computes normalized per-node metrics from an accumulated node state.
 */
export function computeNodeMetrics(acc: NodeMetricAccumulator): NodeMetrics {
  const maxConcurrency = Math.max(1, acc.node.maxConcurrency);
  const clampedActive = Math.max(0, acc.activeCount);
  const utilization = roundTo3Decimals(
    Math.min(1, clampedActive / maxConcurrency)
  );

  let processingLatencyMs: number;
  if (acc.health === "offline") {
    processingLatencyMs = 0;
  } else if (acc.latencySamples > 0) {
    processingLatencyMs = roundTo1Decimal(
      acc.latencySumMs / acc.latencySamples
    );
  } else {
    processingLatencyMs = roundTo1Decimal(
      Math.max(0, acc.effectiveProcessingMs)
    );
  }

  return {
    health: acc.health,
    requestCount: Math.max(0, acc.requestCount),
    completedCount: Math.max(0, acc.completedCount),
    activeCount: clampedActive,
    queueDepth: Math.max(0, acc.queueDepth),
    maxQueueCapacity: acc.node.maxQueueCapacity,
    processingLatencyMs,
    errorCount: Math.max(0, acc.errorCount),
    utilization,
  };
}

function computeNearestRankP95(sortedLatencies: readonly number[]): number {
  const count = sortedLatencies.length;
  if (count === 0) {
    return 0;
  }
  const rankIndex = Math.max(
    0,
    Math.min(count - 1, Math.ceil(0.95 * count) - 1)
  );
  const value = sortedLatencies[rankIndex] ?? 0;
  return roundTo1Decimal(value);
}

function buildZeroLatencyBreakdown(
  nodes: readonly SimulationNode[]
): LatencyBreakdown {
  return {
    totalAverageMs: 0,
    entries: nodes.map((node) => ({
      nodeId: node.id,
      label: node.label,
      averageMs: 0,
      share: 0,
    })),
  };
}

function computeLatencyBreakdown(
  nodes: readonly SimulationNode[],
  nodeAccumulators: Readonly<Record<string, NodeMetricAccumulator>>
): LatencyBreakdown {
  const rawEntries = nodes.map((node) => {
    const acc = nodeAccumulators[node.id];
    const averageMs =
      acc && acc.latencySamples > 0
        ? roundTo1Decimal(Math.max(0, acc.latencySumMs / acc.latencySamples))
        : 0;

    return {
      nodeId: node.id,
      label: node.label,
      averageMs,
    };
  });

  const totalAverageMs = roundTo1Decimal(
    rawEntries.reduce((sum, entry) => sum + entry.averageMs, 0)
  );

  if (totalAverageMs <= 0) {
    return buildZeroLatencyBreakdown(nodes);
  }

  // Distribute integer basis points (10,000 = 1.0000) via largest-remainder so shares sum cleanly to 1.
  const allocations = rawEntries.map((entry, index) => {
    const exactUnits = (entry.averageMs / totalAverageMs) * SHARE_SCALE;
    const baseUnits = Math.floor(exactUnits);
    return {
      index,
      baseUnits,
      remainder: exactUnits - baseUnits,
    };
  });

  const allocatedUnits = allocations.reduce(
    (sum, item) => sum + item.baseUnits,
    0
  );
  let remainingUnits = SHARE_SCALE - allocatedUnits;

  if (remainingUnits > 0) {
    const ranked = [...allocations].sort((a, b) => {
      if (b.remainder !== a.remainder) {
        return b.remainder - a.remainder;
      }
      return a.index - b.index;
    });

    for (const item of ranked) {
      if (remainingUnits <= 0) {
        break;
      }
      const target = allocations[item.index];
      if (target) {
        target.baseUnits += 1;
        remainingUnits -= 1;
      }
    }
  }

  const entries: LatencyBreakdownEntry[] = rawEntries.map((entry, index) => {
    const units = allocations[index]?.baseUnits ?? 0;
    return {
      nodeId: entry.nodeId,
      label: entry.label,
      averageMs: entry.averageMs,
      share: units / SHARE_SCALE,
    };
  });

  return {
    totalAverageMs,
    entries,
  };
}

/**
 * Computes windowed network-level metrics deterministically from simulation state.
 *
 * Zero-time / zero-request semantics:
 * When `timeMs <= 0` or `requests.length === 0`, returns all zeroed metrics
 * with `metricsWindowMs: config.metricsWindowMs` and zeroed `latencyBreakdown` entries.
 */
export function computeNetworkMetrics(
  input: NetworkMetricInput
): NetworkMetrics {
  const { timeMs, config, nodeAccumulators, requests, activePacketsCount } =
    input;

  if (!Number.isFinite(timeMs) || timeMs <= 0 || requests.length === 0) {
    return {
      endToEndLatencyMs: 0,
      p95LatencyMs: 0,
      throughputRps: 0,
      requestCount: 0,
      successfulCount: 0,
      failedCount: 0,
      activePackets: 0,
      metricsWindowMs: config.metricsWindowMs,
      latencyBreakdown: buildZeroLatencyBreakdown(config.nodes),
    };
  }

  const windowStart = Math.max(0, timeMs - config.metricsWindowMs);
  const effectiveWindowMs = Math.min(timeMs, config.metricsWindowMs);

  let requestCount = 0;
  let successfulCount = 0;
  let failedCount = 0;

  const allCompletedLatencies: number[] = [];
  const windowedCompletedLatencies: number[] = [];
  let windowedCompletedCount = 0;

  for (const req of requests) {
    if (req.createdAtMs > timeMs) {
      continue;
    }

    requestCount += 1;

    const completedAtMs = req.completedAtMs;
    const isFinishedByTime =
      completedAtMs === null || completedAtMs <= timeMs;

    if (!isFinishedByTime) {
      continue;
    }

    if (req.status === "completed") {
      successfulCount += 1;

      if (completedAtMs !== null) {
        const inWindow = completedAtMs > windowStart && completedAtMs <= timeMs;
        if (inWindow) {
          windowedCompletedCount += 1;
        }
        if (req.totalLatencyMs !== null) {
          allCompletedLatencies.push(req.totalLatencyMs);
          if (inWindow) {
            windowedCompletedLatencies.push(req.totalLatencyMs);
          }
        }
      }
    } else if (req.status === "failed") {
      failedCount += 1;
    }
  }

  const throughputRps =
    effectiveWindowMs > 0
      ? roundTo2Decimals(windowedCompletedCount / (effectiveWindowMs / 1000))
      : 0;

  const latencySample =
    windowedCompletedLatencies.length > 0
      ? windowedCompletedLatencies
      : allCompletedLatencies;

  let endToEndLatencyMs = 0;
  let p95LatencyMs = 0;

  if (latencySample.length > 0) {
    const latencySum = latencySample.reduce((sum, ms) => sum + ms, 0);
    endToEndLatencyMs = roundTo1Decimal(latencySum / latencySample.length);
    const sorted = [...latencySample].sort((a, b) => a - b);
    p95LatencyMs = computeNearestRankP95(sorted);
  }

  return {
    endToEndLatencyMs,
    p95LatencyMs,
    throughputRps,
    requestCount,
    successfulCount,
    failedCount,
    activePackets: Math.max(0, activePacketsCount),
    metricsWindowMs: config.metricsWindowMs,
    latencyBreakdown: computeLatencyBreakdown(config.nodes, nodeAccumulators),
  };
}
