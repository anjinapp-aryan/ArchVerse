/**
 * Phase 13 — flow component models (server pool, cache, replication, key
 * sampler, shard hash, weighted picker). Pure TypeScript: no clocks, timers,
 * random sources or UI. Time is an integer microsecond clock supplied by the
 * engine; randomness only comes from a handed-in SeededRng.
 */

import type {
  AdmitResult,
  CacheCounters,
  CacheModel,
  CreateCacheModel,
  CreateKeySampler,
  CreateReplicationModel,
  CreateServerPool,
  CreateWeightedPicker,
  PoolIntegrals,
  ReplicationModel,
  ServerPool,
  ShardForKey,
  WeightedPicker,
} from "./flowModelContracts";

/** Compact a head-indexed FIFO array once the dead prefix dominates. */
const COMPACT_MIN_HEAD = 1024;

// ---------------------------------------------------------------------------
// ServerPool
// ---------------------------------------------------------------------------

export const createServerPool: CreateServerPool = (slotsInput, queueCapacityInput): ServerPool => {
  const slots = Math.max(0, Math.floor(slotsInput));
  const queueCapacity = Math.max(0, Math.floor(queueCapacityInput));
  let queue: number[] = [];
  let head = 0;
  let busy = 0;
  let maxWaiting = 0;
  let lastUs = 0;
  let busySlotUs = 0;
  let waitingItemUs = 0;

  const waiting = (): number => queue.length - head;

  const advance = (nowUs: number): void => {
    if (nowUs > lastUs) {
      const dt = nowUs - lastUs;
      busySlotUs += busy * dt;
      waitingItemUs += waiting() * dt;
      lastUs = nowUs;
    }
  };

  const compact = (): void => {
    if (head >= COMPACT_MIN_HEAD && head * 2 >= queue.length) {
      queue = queue.slice(head);
      head = 0;
    }
  };

  return {
    slots,
    queueCapacity,
    admit(ticket: number, nowUs: number): AdmitResult {
      advance(nowUs);
      if (busy < slots) {
        busy += 1;
        return "start";
      }
      if (waiting() < queueCapacity) {
        queue.push(ticket);
        if (waiting() > maxWaiting) maxWaiting = waiting();
        return "queued";
      }
      return "rejected";
    },
    release(nowUs: number): number | null {
      advance(nowUs);
      if (waiting() > 0) {
        const ticket = queue[head] as number;
        head += 1;
        compact();
        return ticket; // slot passes straight to the waiter; busy unchanged
      }
      if (busy > 0) busy -= 1;
      return null;
    },
    cancelWaiting(ticket: number, nowUs: number): boolean {
      advance(nowUs);
      const index = queue.indexOf(ticket, head);
      if (index < 0) return false;
      queue.splice(index, 1);
      return true;
    },
    busy: () => busy,
    waiting,
    maxWaiting: () => maxWaiting,
    integrals(nowUs: number): PoolIntegrals {
      advance(nowUs);
      return { busySlotUs, waitingItemUs };
    },
  };
};

// ---------------------------------------------------------------------------
// CacheModel (LRU + lazy TTL)
// ---------------------------------------------------------------------------

export const createCacheModel: CreateCacheModel = (capacityInput, ttlMs): CacheModel => {
  const capacity = Math.max(0, Math.floor(capacityInput));
  const ttlUs = ttlMs > 0 ? Math.round(ttlMs * 1000) : 0;
  /** key -> expiry time in microseconds (Infinity = never). Map order = LRU order (oldest first). */
  const entries = new Map<number, number>();
  let lookups = 0;
  let hits = 0;
  let misses = 0;
  let evictions = 0;
  let expirations = 0;
  let invalidations = 0;
  let flushes = 0;

  return {
    capacity,
    ttlUs,
    lookup(key: number, nowUs: number): "hit" | "miss" {
      lookups += 1;
      const expiresUs = entries.get(key);
      if (expiresUs === undefined) {
        misses += 1;
        return "miss";
      }
      if (nowUs >= expiresUs) {
        entries.delete(key);
        expirations += 1;
        misses += 1;
        return "miss";
      }
      // Refresh recency only; TTL counts from the fill, not the access.
      entries.delete(key);
      entries.set(key, expiresUs);
      hits += 1;
      return "hit";
    },
    fill(key: number, nowUs: number): void {
      if (capacity === 0) return;
      if (entries.has(key)) {
        entries.delete(key);
      } else if (entries.size >= capacity) {
        const oldest = entries.keys().next();
        if (!oldest.done) {
          entries.delete(oldest.value);
          evictions += 1;
        }
      }
      entries.set(key, ttlUs > 0 ? nowUs + ttlUs : Number.POSITIVE_INFINITY);
    },
    invalidate(key: number): void {
      if (entries.delete(key)) invalidations += 1;
    },
    flush(): void {
      entries.clear();
      flushes += 1;
    },
    counters(): CacheCounters {
      return { lookups, hits, misses, evictions, expirations, invalidations, flushes, entries: entries.size };
    },
  };
};

// ---------------------------------------------------------------------------
// ReplicationModel
// ---------------------------------------------------------------------------

export const createReplicationModel: CreateReplicationModel = (lagMs, applyCostMs): ReplicationModel => {
  const lagUs = Math.max(0, Math.round(lagMs * 1000));
  const applyCostUs = Math.max(0, Math.round(applyCostMs * 1000));
  /** key -> apply time of its latest committed write (apply times are non-decreasing). */
  const latestApplyUs = new Map<number, number>();
  /** Apply times of writes not yet known to be applied (FIFO, non-decreasing). */
  let pending: number[] = [];
  let head = 0;
  let previousApplyUs = Number.NEGATIVE_INFINITY;
  let committedCount = 0;

  const prune = (nowUs: number): void => {
    while (head < pending.length && (pending[head] as number) <= nowUs) head += 1;
    if (head >= COMPACT_MIN_HEAD && head * 2 >= pending.length) {
      pending = pending.slice(head);
      head = 0;
    }
  };

  return {
    lagUs,
    applyCostUs,
    commitWrite(key: number, commitUs: number): number {
      prune(commitUs);
      const applyUs = Math.max(commitUs + lagUs, previousApplyUs + applyCostUs);
      previousApplyUs = applyUs;
      latestApplyUs.set(key, applyUs);
      pending.push(applyUs);
      committedCount += 1;
      return applyUs;
    },
    isStale(key: number, nowUs: number): boolean {
      const applyUs = latestApplyUs.get(key);
      return applyUs !== undefined && applyUs > nowUs;
    },
    backlog(nowUs: number): number {
      prune(nowUs);
      return pending.length - head;
    },
    committed: () => committedCount,
  };
};

// ---------------------------------------------------------------------------
// Key sampler (Zipf) and shard hash
// ---------------------------------------------------------------------------

const MAX_KEY_SPACE = 1_000_000;

export const createKeySampler: CreateKeySampler = (keySpaceInput, skew, rng) => {
  const n = Math.min(MAX_KEY_SPACE, Math.max(1, Math.floor(keySpaceInput)));
  if (!(skew > 0) || n === 1) {
    return () => Math.min(n - 1, Math.floor(rng.next() * n));
  }
  const cdf = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    total += Math.pow(i + 1, -skew);
    cdf[i] = total;
  }
  for (let i = 0; i < n; i += 1) cdf[i] = (cdf[i] as number) / total;
  return () => {
    const u = rng.next();
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((cdf[mid] as number) > u) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
};

export const shardForKey: ShardForKey = (key, shards) => {
  const count = Math.floor(shards);
  if (!(count > 1)) return 0;
  let h = key | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) % count;
};

// ---------------------------------------------------------------------------
// Smooth weighted round-robin
// ---------------------------------------------------------------------------

export const createWeightedPicker: CreateWeightedPicker = (weightsInput): WeightedPicker => {
  const weights = weightsInput.map((w) => (Number.isFinite(w) && w >= 1 ? w : 1));
  const current = weights.map(() => 0);
  return {
    pick(eligible: readonly number[]): number {
      if (eligible.length === 0) return -1;
      let total = 0;
      let best = -1;
      for (const index of eligible) {
        const weight = weights[index] ?? 1;
        total += weight;
        current[index] = (current[index] ?? 0) + weight;
        if (best < 0 || (current[index] as number) > (current[best] as number)) best = index;
      }
      current[best] = (current[best] as number) - total;
      return best;
    },
  };
};
