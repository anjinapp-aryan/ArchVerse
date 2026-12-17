import type { SimulationFrameState } from "./simulationTypes";

/**
 * Rolling telemetry buffers derived purely from a frame's event log. Buckets
 * are aligned to absolute time (multiples of bucketMs), so any seek/replay to
 * the same time yields identical samples.
 */
export interface TelemetrySample {
  readonly endMs: number;
  /** Completed responses per second. */
  readonly rps: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly errorRatePct: number;
  readonly cacheHitRatePct: number;
  /** Sum of latest queue depth across nodes at bucket end. */
  readonly queueDepth: number;
}

export interface TelemetrySeries {
  readonly bucketMs: number;
  readonly samples: readonly TelemetrySample[];
}

export interface TelemetrySeriesOptions {
  readonly bucketMs?: number;
  readonly bucketCount?: number;
  /** Trailing window used for latency/ratio samples (>= bucketMs). */
  readonly windowMs?: number;
}

function nearestRank(sorted: readonly number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil((pct / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1] ?? 0;
}

/** Hard cap on samples per series so callers can never request unbounded work. */
export const MAX_TELEMETRY_BUCKETS = 240;

const round1 = (v: number) => Math.round(v * 10) / 10;

const seriesMemo = new WeakMap<SimulationFrameState, Map<string, TelemetrySeries>>();

export function computeTelemetrySeries(
  frame: SimulationFrameState,
  options: TelemetrySeriesOptions = {}
): TelemetrySeries {
  const bucketMs = Math.max(1, Math.round(options.bucketMs ?? 500));
  const bucketCount = Math.min(
    MAX_TELEMETRY_BUCKETS,
    Math.max(1, Math.round(options.bucketCount ?? 24))
  );
  const windowMs = Math.max(bucketMs, options.windowMs ?? 1_000);
  const memoKey = `${bucketMs}:${bucketCount}:${windowMs}`;
  const memoForFrame = seriesMemo.get(frame);
  const memoized = memoForFrame?.get(memoKey);
  if (memoized) return memoized;

  const nowMs = frame.time.currentMs;
  const lastEnd = Math.floor(nowMs / bucketMs) * bucketMs;
  const firstEnd = Math.max(bucketMs, lastEnd - (bucketCount - 1) * bucketMs);
  const events = frame.events; // chronological, up to nowMs

  const samples: TelemetrySample[] = [];
  const queueByNode = new Map<string, number>();
  let queueCursor = 0;

  for (let endMs = firstEnd; endMs <= lastEnd; endMs += bucketMs) {
    const windowStart = endMs - windowMs;
    const bucketStart = endMs - bucketMs;
    let completedInBucket = 0;
    let completed = 0;
    let dropped = 0;
    let hits = 0;
    let misses = 0;
    const latencies: number[] = [];

    for (const event of events) {
      const t = event.timestampMs;
      if (t >= endMs) break;
      if (t < windowStart) continue;
      switch (event.type) {
        case "RESPONSE_RETURNED":
          completed += 1;
          latencies.push(event.totalLatencyMs);
          if (t >= bucketStart) completedInBucket += 1;
          break;
        case "REQUEST_DROPPED":
          dropped += 1;
          break;
        case "CACHE_HIT":
          hits += 1;
          break;
        case "CACHE_MISS":
          misses += 1;
          break;
        default:
          break;
      }
    }

    while (queueCursor < events.length) {
      const event = events[queueCursor];
      if (event === undefined || event.timestampMs >= endMs) break;
      if (event.type === "QUEUE_UPDATED") {
        queueByNode.set(event.nodeId, event.queueDepth);
      }
      queueCursor += 1;
    }
    let queueDepth = 0;
    for (const depth of queueByNode.values()) queueDepth += depth;

    latencies.sort((a, b) => a - b);
    const attempts = completed + dropped;
    samples.push({
      endMs,
      rps: round1((completedInBucket * 1_000) / bucketMs),
      p50Ms: nearestRank(latencies, 50),
      p95Ms: nearestRank(latencies, 95),
      errorRatePct: attempts > 0 ? round1((dropped / attempts) * 100) : 0,
      cacheHitRatePct:
        hits + misses > 0 ? round1((hits / (hits + misses)) * 100) : 0,
      queueDepth,
    });
  }

  const series: TelemetrySeries = { bucketMs, samples };
  const nextMemo = memoForFrame ?? new Map<string, TelemetrySeries>();
  nextMemo.set(memoKey, series);
  if (!memoForFrame) seriesMemo.set(frame, nextMemo);
  return series;
}
