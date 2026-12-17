import type {
  FaultScheduleRule,
  SimulationConfig,
  SimulationScenario,
} from "./simulationTypes";

export interface SnapshotCacheStats {
  readonly size: number;
  readonly maxEntries: number;
  readonly hits: number;
  readonly misses: number;
}

export interface SnapshotCheckpointResult<TSnapshot> {
  readonly tick: number;
  readonly snapshot: TSnapshot;
}

interface CacheEntry<TSnapshot> {
  readonly compositeKey: string;
  readonly cacheKey: string;
  readonly tick: number;
  snapshot: TSnapshot;
}

function compareFaults(a: FaultScheduleRule, b: FaultScheduleRule): number {
  return (
    a.startMs - b.startMs ||
    a.endMs - b.endMs ||
    a.targetNodeId.localeCompare(b.targetNodeId) ||
    a.kind.localeCompare(b.kind) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Builds a canonical deterministic cache key covering every relevant config field,
 * topology node/connection definition, scenario metadata, overrides, and sorted faults.
 */
export function buildSimulationCacheKey(
  config: SimulationConfig,
  scenario: SimulationScenario
): string {
  const sortedFaults = [...scenario.faults].sort(compareFaults).map((fault) => ({
    id: fault.id,
    targetNodeId: fault.targetNodeId,
    kind: fault.kind,
    startMs: fault.startMs,
    endMs: fault.endMs,
    latencyMultiplier: fault.latencyMultiplier ?? null,
  }));

  const canonical = {
    config: {
      id: config.id,
      durationMs: config.durationMs,
      tickResolutionMs: config.tickResolutionMs,
      seed: config.seed,
      arrivalIntervalMs: config.arrivalIntervalMs,
      arrivalJitterMs: config.arrivalJitterMs,
      cacheHitRate: config.cacheHitRate,
      metricsWindowMs: config.metricsWindowMs,
      snapshotIntervalMs: config.snapshotIntervalMs,
      maxCachedSnapshots: config.maxCachedSnapshots,
      ...(config.requestTimeoutMs !== undefined
        ? { requestTimeoutMs: config.requestTimeoutMs }
        : {}),
      nodes: config.nodes.map((node) => ({
        id: node.id,
        label: node.label,
        role: node.role,
        baseProcessingMs: node.baseProcessingMs,
        maxConcurrency: node.maxConcurrency,
        maxQueueCapacity: node.maxQueueCapacity,
      })),
      connections: config.connections.map((conn) => ({
        id: conn.id,
        sourceNodeId: conn.sourceNodeId,
        targetNodeId: conn.targetNodeId,
        transitMs: conn.transitMs,
      })),
    },
    scenario: {
      id: scenario.id,
      name: scenario.name,
      description: scenario.description,
      configOverrides: scenario.configOverrides
        ? {
            arrivalIntervalMs:
              scenario.configOverrides.arrivalIntervalMs ?? null,
            arrivalJitterMs: scenario.configOverrides.arrivalJitterMs ?? null,
            cacheHitRate: scenario.configOverrides.cacheHitRate ?? null,
            seed: scenario.configOverrides.seed ?? null,
            durationMs: scenario.configOverrides.durationMs ?? null,
          }
        : null,
      faults: sortedFaults,
      ...(scenario.trafficWindows?.length
        ? { trafficWindows: scenario.trafficWindows }
        : {}),
      ...(scenario.cacheFlushes?.length
        ? { cacheFlushes: scenario.cacheFlushes }
        : {}),
      ...(scenario.linkFaults?.length ? { linkFaults: scenario.linkFaults } : {}),
    },
  };

  return JSON.stringify(canonical);
}

/**
 * Bounded LRU checkpoint cache keyed by `(cacheKey, tick)`.
 * Uses Map insertion order to maintain O(1) LRU promotion and eviction.
 */
export class SnapshotCache<TSnapshot> {
  private readonly maxEntries: number;
  private readonly entries: Map<string, CacheEntry<TSnapshot>> = new Map();
  private readonly ticksByCacheKey: Map<string, Set<number>> = new Map();
  private hits = 0;
  private misses = 0;

  constructor(maxEntries = 256) {
    this.maxEntries =
      Number.isFinite(maxEntries) && maxEntries >= 1
        ? Math.floor(maxEntries)
        : 256;
  }

  getNearestCheckpoint(
    cacheKey: string,
    targetTick: number
  ): SnapshotCheckpointResult<TSnapshot> | null {
    const normalizedTarget = Math.max(0, Math.floor(targetTick));
    const ticks = this.ticksByCacheKey.get(cacheKey);
    if (ticks === undefined || ticks.size === 0) {
      this.misses += 1;
      return null;
    }

    let bestTick = -1;
    for (const tick of ticks) {
      if (tick <= normalizedTarget && tick > bestTick) {
        bestTick = tick;
      }
    }

    if (bestTick < 0) {
      this.misses += 1;
      return null;
    }

    const compositeKey = this.makeCompositeKey(cacheKey, bestTick);
    const entry = this.entries.get(compositeKey);
    if (entry === undefined) {
      this.misses += 1;
      return null;
    }

    // Promote to most-recently-used.
    this.entries.delete(compositeKey);
    this.entries.set(compositeKey, entry);
    this.hits += 1;

    return {
      tick: entry.tick,
      snapshot: entry.snapshot,
    };
  }

  setCheckpoint(cacheKey: string, tick: number, snapshot: TSnapshot): void {
    const normalizedTick = Math.max(0, Math.floor(tick));
    const compositeKey = this.makeCompositeKey(cacheKey, normalizedTick);
    const existing = this.entries.get(compositeKey);

    if (existing !== undefined) {
      this.entries.delete(compositeKey);
      existing.snapshot = snapshot;
      this.entries.set(compositeKey, existing);
      return;
    }

    const entry: CacheEntry<TSnapshot> = {
      compositeKey,
      cacheKey,
      tick: normalizedTick,
      snapshot,
    };
    this.entries.set(compositeKey, entry);

    let tickSet = this.ticksByCacheKey.get(cacheKey);
    if (tickSet === undefined) {
      tickSet = new Set<number>();
      this.ticksByCacheKey.set(cacheKey, tickSet);
    }
    tickSet.add(normalizedTick);

    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      const evicted = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (evicted !== undefined) {
        const evictedTicks = this.ticksByCacheKey.get(evicted.cacheKey);
        if (evictedTicks !== undefined) {
          evictedTicks.delete(evicted.tick);
          if (evictedTicks.size === 0) {
            this.ticksByCacheKey.delete(evicted.cacheKey);
          }
        }
      }
    }
  }

  invalidate(cacheKey?: string): void {
    if (cacheKey === undefined) {
      this.entries.clear();
      this.ticksByCacheKey.clear();
      return;
    }

    const ticks = this.ticksByCacheKey.get(cacheKey);
    if (ticks === undefined) {
      return;
    }
    for (const tick of ticks) {
      this.entries.delete(this.makeCompositeKey(cacheKey, tick));
    }
    this.ticksByCacheKey.delete(cacheKey);
  }

  getStats(): SnapshotCacheStats {
    return {
      size: this.entries.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
    };
  }

  private makeCompositeKey(cacheKey: string, tick: number): string {
    return `${cacheKey}::${tick}`;
  }
}
