import type { SimulationFrameState } from "./simulationTypes";

/** Severity of a single live canvas metric (drives the tile's status dot). */
export type CanvasMetricTone = "ok" | "warn" | "critical" | "idle";

export interface CanvasMetricTile {
  readonly key: "p95" | "cache-hit" | "queue" | "db-load";
  readonly label: string;
  readonly value: string;
  readonly unit: string;
  readonly tone: CanvasMetricTone;
  /** Full-sentence description used for the tile's accessible name/tooltip. */
  readonly description: string;
}

/**
 * Lesson simulations run slowed down for readability, so latency and hit-rate
 * tones are judged against the same moment of the nominal run, not absolute
 * production numbers.
 */
const P95_WARN_RATIO = 1.3;
const P95_CRITICAL_RATIO = 2;
const HIT_RATE_WARN_DROP = 0.15;
const HIT_RATE_CRITICAL_DROP = 0.3;

function countCacheLookups(frame: SimulationFrameState): {
  readonly hits: number;
  readonly misses: number;
} {
  let hits = 0;
  let misses = 0;
  for (const event of frame.events) {
    if (event.type === "CACHE_HIT") hits++;
    else if (event.type === "CACHE_MISS") misses++;
  }
  return { hits, misses };
}

function toneFromRatio(
  ratio: number,
  warnAt: number,
  criticalAt: number
): CanvasMetricTone {
  if (ratio >= criticalAt) return "critical";
  if (ratio >= warnAt) return "warn";
  return "ok";
}

/**
 * Derives the four live canvas metrics (P95 latency, cache hit rate, active
 * queue depth, database load) from an existing simulation frame. Pure: the
 * same frames always yield the same tiles.
 *
 * `baseline` is the nominal-scenario frame at the same time; when given,
 * latency and hit-rate tones show how far the current scenario has drifted
 * from normal operation.
 */
export function extractCanvasMetrics(
  frame: SimulationFrameState,
  baseline?: SimulationFrameState
): readonly CanvasMetricTile[] {
  const p95 = frame.networkMetrics.p95LatencyMs;
  const hasLatency = Number.isFinite(p95) && p95 > 0;
  const baselineP95 = baseline?.networkMetrics.p95LatencyMs ?? 0;
  const p95Ratio =
    hasLatency && Number.isFinite(baselineP95) && baselineP95 > 0
      ? p95 / baselineP95
      : 1;

  const { hits, misses } = countCacheLookups(frame);
  const lookups = hits + misses;
  const hitRate = lookups > 0 ? hits / lookups : null;
  let hitRateDrop = 0;
  if (baseline && hitRate !== null) {
    const base = countCacheLookups(baseline);
    const baseLookups = base.hits + base.misses;
    if (baseLookups > 0) {
      hitRateDrop = base.hits / baseLookups - hitRate;
    }
  }

  let queueDepth = 0;
  let queueCapacity = 0;
  let dbUtilization: number | null = null;
  let dbOffline = false;
  for (const node of Object.values(frame.nodes)) {
    queueDepth += node.metrics.queueDepth;
    queueCapacity += node.metrics.maxQueueCapacity;
    if (node.role === "database") {
      const util = Number.isFinite(node.metrics.utilization)
        ? node.metrics.utilization
        : 0;
      dbUtilization = Math.max(dbUtilization ?? 0, util);
      if (node.metrics.health === "offline") dbOffline = true;
    }
  }
  const queueRatio = queueCapacity > 0 ? queueDepth / queueCapacity : 0;

  return [
    {
      key: "p95",
      label: "P95",
      value: hasLatency ? (p95 >= 100 ? p95.toFixed(0) : p95.toFixed(1)) : "—",
      unit: hasLatency ? "ms" : "",
      tone: hasLatency
        ? toneFromRatio(p95Ratio, P95_WARN_RATIO, P95_CRITICAL_RATIO)
        : "idle",
      description: hasLatency
        ? `95th percentile end-to-end latency is ${p95.toFixed(1)} ms${
            p95Ratio > 1.05 ? ` (${p95Ratio.toFixed(1)}x normal)` : ""
          }`
        : "No completed requests yet",
    },
    {
      key: "cache-hit",
      label: "Cache hit",
      value: hitRate === null ? "—" : Math.round(hitRate * 100).toString(),
      unit: hitRate === null ? "" : "%",
      tone:
        hitRate === null
          ? "idle"
          : toneFromRatio(hitRateDrop, HIT_RATE_WARN_DROP, HIT_RATE_CRITICAL_DROP),
      description:
        hitRate === null
          ? "No cache lookups yet"
          : `${hits} of ${lookups} cache lookups were hits`,
    },
    {
      key: "queue",
      label: "Queue",
      value: queueDepth.toString(),
      unit: queueCapacity > 0 ? `/ ${queueCapacity}` : "",
      tone: queueDepth === 0 ? "ok" : toneFromRatio(queueRatio, 0.35, 0.7),
      description: `${queueDepth} requests waiting across ${
        Object.keys(frame.nodes).length
      } nodes (capacity ${queueCapacity})`,
    },
    {
      key: "db-load",
      label: "DB load",
      value:
        dbUtilization === null
          ? "—"
          : dbOffline
            ? "DOWN"
            : Math.round(Math.min(1, dbUtilization) * 100).toString(),
      unit: dbUtilization === null || dbOffline ? "" : "%",
      tone:
        dbUtilization === null
          ? "idle"
          : dbOffline
            ? "critical"
            : toneFromRatio(dbUtilization, 0.7, 0.9),
      description:
        dbUtilization === null
          ? "No database in this topology"
          : dbOffline
            ? "A database node is offline"
            : `Busiest database node is at ${Math.round(
                Math.min(1, dbUtilization) * 100
              )}% utilization`,
    },
  ];
}
