import { createSeededRng } from "@/engine/simulation/prng";
import type { SchematicBadge, SchematicFrame, SchematicPacket } from "@/engine/schematic/schematicTypes";
import type { LabEvent, LabKernel, LabRunInput, LabSnapshot } from "../labTypes";

/**
 * Key-level caching kernel: Zipf traffic -> app -> TTL+LRU cache -> bounded DB.
 * The DB is a pool of workers with a bounded FIFO queue; misses for a key that
 * already has a pending fetch are duplicates (a stampede) unless coalesced.
 */

export const KEYSPACE = 500;
const ZIPF_S = 1.0;
const DB_WORKERS = 8;
const DB_QUEUE_LIMIT = 160;
const EXTERNAL_WRITE_PCT = 0.15;
const HIT_LATENCY_MS = 2;
const DECAY = 0.8;
const LAT_DECAY = 0.9;
const LAT_EDGES = [5, 10, 20, 40, 60, 80, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000] as const;
const MAX_EVENTS = 30;
const HOT_KEYS_SHOWN = 12;

const ZIPF_CDF: readonly number[] = (() => {
  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < KEYSPACE; i++) {
    sum += 1 / Math.pow(i + 1, ZIPF_S);
    weights.push(sum);
  }
  return weights.map((w) => w / sum);
})();

function sampleKey(u: number): number {
  let lo = 0;
  let hi = KEYSPACE - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ZIPF_CDF[mid]! >= u) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

interface CacheEntry {
  readonly ver: number;
  readonly exp: number;
}

interface DbJob {
  readonly id: number;
  readonly key: number;
  readonly kind: "read" | "write";
  readonly arrivalMs: number;
  readonly ver: number;
  waiters: number;
  waiterArrivalSum: number;
  startMs: number;
  doneMs: number;
}

interface TickStats {
  readonly hits: number;
  readonly misses: number;
  readonly dropped: number;
  readonly writes: number;
  readonly requests: number;
}

export interface CachingState {
  readonly rng: number;
  readonly carry: number;
  readonly cache: ReadonlyMap<number, CacheEntry>;
  readonly versions: ReadonlyMap<number, number>;
  readonly jobs: readonly DbJob[];
  readonly workerFreeAt: readonly number[];
  readonly nextJobId: number;
  readonly hitsD: number;
  readonly readsD: number;
  readonly dbOpsD: number;
  readonly latHist: readonly number[];
  readonly totalReads: number;
  readonly totalHits: number;
  readonly staleReads: number;
  readonly stampede: number;
  readonly coalesced: number;
  readonly dbFetches: number;
  readonly dropped: number;
  readonly totalRequests: number;
  readonly last: TickStats;
  readonly events: readonly LabEvent[];
  readonly eventSeq: number;
  readonly overflowing: boolean;
}

export interface CachingHotKeyView {
  readonly key: number;
  readonly rank: number;
  readonly status: "fresh" | "stale" | "expired" | "absent";
  readonly ttlRemainingMs: number;
}

export interface CachingDetail {
  readonly cacheSize: number;
  readonly capacity: number;
  readonly ttlMs: number;
  readonly keyspace: number;
  readonly hotKeys: readonly CachingHotKeyView[];
  readonly totalRequests: number;
  readonly totalReads: number;
  readonly totalHits: number;
  readonly staleReads: number;
  readonly dbFetches: number;
  readonly coalescedRequests: number;
  readonly droppedRequests: number;
  readonly dbQueued: number;
  readonly dbInFlight: number;
  readonly dbWorkers: number;
  readonly dbQueueLimit: number;
  readonly flags: { readonly bypass: boolean; readonly coalescing: boolean; readonly writeThrough: boolean };
}

const ZERO_STATS: TickStats = { hits: 0, misses: 0, dropped: 0, writes: 0, requests: 0 };

function chaosActive(input: LabRunInput, action: string, timeMs: number) {
  return input.chaos.find((c) => c.actionId === action && timeMs >= c.atMs && timeMs < c.atMs + c.durationMs);
}

function chaosStartsThisTick(atMs: number, timeMs: number, tickMs: number, tickIndex: number): boolean {
  return (atMs > timeMs - tickMs && atMs <= timeMs) || (tickIndex === 1 && atMs <= 0);
}

function nextSeed(rng: { next(): number }): number {
  return Math.floor(rng.next() * 4294967296) >>> 0;
}

function p95FromHist(hist: readonly number[]): number {
  let total = 0;
  for (const h of hist) total += h;
  if (total <= 0) return 0;
  const target = total * 0.95;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    const c = hist[i]!;
    if (acc + c >= target && c > 0) {
      const lo = i === 0 ? 0 : LAT_EDGES[i - 1]!;
      const hi = i < LAT_EDGES.length ? LAT_EDGES[i]! : LAT_EDGES[LAT_EDGES.length - 1]! * 1.5;
      return lo + ((target - acc) / c) * (hi - lo);
    }
    acc += c;
  }
  return LAT_EDGES[LAT_EDGES.length - 1]!;
}

function bucketOf(ms: number): number {
  for (let i = 0; i < LAT_EDGES.length; i++) if (ms <= LAT_EDGES[i]!) return i;
  return LAT_EDGES.length;
}

function init(input: LabRunInput): CachingState {
  return {
    rng: input.seed >>> 0,
    carry: 0,
    cache: new Map(),
    versions: new Map(),
    jobs: [],
    workerFreeAt: new Array<number>(DB_WORKERS).fill(0),
    nextJobId: 1,
    hitsD: 0,
    readsD: 0,
    dbOpsD: 0,
    latHist: new Array<number>(LAT_EDGES.length + 1).fill(0),
    totalReads: 0,
    totalHits: 0,
    staleReads: 0,
    stampede: 0,
    coalesced: 0,
    dbFetches: 0,
    dropped: 0,
    totalRequests: 0,
    last: ZERO_STATS,
    events: [],
    eventSeq: 0,
    overflowing: false,
  };
}

function step(state: CachingState, tickIndex: number, timeMs: number, input: LabRunInput): CachingState {
  const p = input.parameters;
  const rps = p.rps ?? 200;
  const readRatio = (p.readRatioPct ?? 90) / 100;
  const ttlMs = p.ttlMs ?? 5000;
  const capacity = Math.max(1, Math.floor(p.capacity ?? 100));
  const bypass = (p.cacheBypass ?? 0) >= 0.5;
  const coalescing = (p.requestCoalescing ?? 0) >= 0.5;
  const writeThrough = (p.writePolicy ?? 0) >= 0.5;
  const tickMs = input.tickMs;
  const t0 = timeMs - tickMs;
  const rng = createSeededRng(state.rng);

  const cache = new Map(state.cache);
  const versions = new Map(state.versions);
  const jobs: DbJob[] = state.jobs.map((j) => ({ ...j }));
  const workerFreeAt = [...state.workerFreeAt];
  const latHist = state.latHist.map((h) => h * LAT_DECAY);
  const events: LabEvent[] = [...state.events];
  let eventSeq = state.eventSeq;
  const pushEvent = (type: string, message: string, severity: LabEvent["severity"]) => {
    eventSeq += 1;
    events.push({ seq: eventSeq, timeMs, type, message, severity });
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  };

  let nextJobId = state.nextJobId;
  let totalReads = state.totalReads;
  let totalHits = state.totalHits;
  let staleReads = state.staleReads;
  let stampede = state.stampede;
  let coalescedCount = state.coalesced;
  let dbFetches = state.dbFetches;
  let dropped = state.dropped;
  let hits = 0;
  let misses = 0;
  let droppedTick = 0;
  let writes = 0;
  let dbOps = 0;
  let hitsTick = 0;
  let readsTick = 0;
  let stampedeTick = 0;

  const verOf = (k: number) => versions.get(k) ?? 0;
  const insert = (k: number, entry: CacheEntry) => {
    cache.delete(k);
    while (cache.size >= capacity) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(k, entry);
  };

  // (a) Chaos that acts once at its start.
  for (const c of input.chaos) {
    if (!chaosStartsThisTick(c.atMs, timeMs, tickMs, tickIndex)) continue;
    if (c.actionId === "FLUSH_CACHE") {
      const n = cache.size;
      cache.clear();
      pushEvent("flush", `Cache flushed (${n} entries dropped)`, "critical");
    } else if (c.actionId === "HOT_KEY_EXPIRY") {
      const k = Math.max(1, Math.round(c.magnitude ?? 10));
      for (let i = 0; i < k; i++) cache.delete(i);
      pushEvent("hot-expiry", `Hottest ${k} keys expired simultaneously`, "critical");
    } else if (c.actionId === "TRAFFIC_SPIKE") {
      pushEvent("spike", `Traffic spike x${c.magnitude ?? 4}`, "warning");
    }
  }

  // (b) Complete DB jobs finished before this tick's window starts.
  const remaining: DbJob[] = [];
  for (const job of jobs) {
    if (job.doneMs >= 0 && job.doneMs <= t0) {
      if (job.kind === "read") {
        if (!bypass) {
          if (!writeThrough || !cache.has(job.key)) insert(job.key, { ver: job.ver, exp: job.doneMs + ttlMs });
        }
        const meanArrival = job.waiterArrivalSum / job.waiters;
        const lat = Math.max(1, job.doneMs - meanArrival) + HIT_LATENCY_MS;
        latHist[bucketOf(lat)] = (latHist[bucketOf(lat)] ?? 0) + job.waiters;
      }
    } else remaining.push(job);
  }
  let live = remaining;

  // (c) Requests arriving in this tick window, in time order.
  const spike = chaosActive(input, "TRAFFIC_SPIKE", timeMs);
  const mult = spike ? (spike.magnitude ?? 4) : 1;
  const expected = rps * mult * (tickMs / 1000) * (0.85 + 0.3 * rng.next()) + state.carry;
  const n = Math.floor(expected);
  const carry = expected - n;
  const pendingByKey = new Map<number, DbJob>();
  let queued = 0;
  for (const j of live) {
    if (j.doneMs < 0) queued += 1;
    if (j.kind === "read") pendingByKey.set(j.key, j);
  }

  for (let i = 0; i < n; i++) {
    const ta = t0 + ((i + 0.5) / n) * tickMs;
    const key = sampleKey(rng.next());
    const isRead = rng.next() < readRatio;
    if (isRead) {
      totalReads += 1;
      readsTick += 1;
      const entry = bypass ? undefined : cache.get(key);
      if (entry && entry.exp > ta) {
        cache.delete(key);
        cache.set(key, entry);
        hits += 1;
        hitsTick += 1;
        totalHits += 1;
        if (entry.ver !== verOf(key)) staleReads += 1;
        latHist[0] = (latHist[0] ?? 0) + 1;
        continue;
      }
      if (entry) cache.delete(key);
      misses += 1;
      const pending = pendingByKey.get(key);
      if (pending && coalescing) {
        pending.waiters += 1;
        pending.waiterArrivalSum += ta;
        coalescedCount += 1;
        continue;
      }
      if (queued >= DB_QUEUE_LIMIT) {
        dropped += 1;
        droppedTick += 1;
        continue;
      }
      if (pending) {
        stampede += 1;
        stampedeTick += 1;
      }
      const job: DbJob = {
        id: nextJobId++,
        key,
        kind: "read",
        arrivalMs: ta,
        ver: verOf(key),
        waiters: 1,
        waiterArrivalSum: ta,
        startMs: -1,
        doneMs: -1,
      };
      live.push(job);
      pendingByKey.set(key, job);
      queued += 1;
      dbFetches += 1;
      dbOps += 1;
    } else {
      writes += 1;
      const external = rng.next() < EXTERNAL_WRITE_PCT;
      versions.set(key, verOf(key) + 1);
      if (!external && !bypass) {
        if (writeThrough) insert(key, { ver: verOf(key), exp: ta + ttlMs });
        else cache.delete(key);
      }
      if (queued >= DB_QUEUE_LIMIT) {
        dropped += 1;
        droppedTick += 1;
        continue;
      }
      live.push({
        id: nextJobId++,
        key,
        kind: "write",
        arrivalMs: ta,
        ver: 0,
        waiters: 0,
        waiterArrivalSum: 0,
        startMs: -1,
        doneMs: -1,
      });
      queued += 1;
      dbOps += 1;
    }
  }

  // (d) Dispatch queued jobs onto DB workers.
  for (const job of live) {
    if (job.doneMs >= 0) continue;
    let w = 0;
    for (let i = 1; i < workerFreeAt.length; i++) if (workerFreeAt[i]! < workerFreeAt[w]!) w = i;
    if (workerFreeAt[w]! > timeMs) break;
    const start = Math.max(workerFreeAt[w]!, job.arrivalMs);
    const service = 40 + Math.floor(rng.next() * 20);
    job.startMs = start;
    job.doneMs = start + service;
    workerFreeAt[w] = job.doneMs;
  }
  live = live.filter((j) => j.doneMs < 0 || j.doneMs > t0);
  const queuedNow = live.filter((j) => j.doneMs < 0).length;

  if (droppedTick > 0 && !state.overflowing) {
    pushEvent("db-overflow", `DB queue full: shedding requests (${droppedTick} dropped this tick)`, "critical");
  }
  if (stampedeTick >= 3) {
    pushEvent("stampede", `Stampede: ${stampedeTick} duplicate fetches for in-flight keys`, "warning");
  }

  return {
    rng: nextSeed(rng),
    carry,
    cache,
    versions,
    jobs: live,
    workerFreeAt,
    nextJobId,
    hitsD: state.hitsD * DECAY + hitsTick,
    readsD: state.readsD * DECAY + readsTick,
    dbOpsD: state.dbOpsD * DECAY + dbOps,
    latHist,
    totalReads,
    totalHits,
    staleReads,
    stampede,
    coalesced: coalescedCount,
    dbFetches,
    dropped,
    totalRequests: state.totalRequests + n,
    last: { hits, misses, dropped: droppedTick, writes, requests: n },
    events,
    eventSeq,
    overflowing: droppedTick > 0 || (state.overflowing && queuedNow > DB_QUEUE_LIMIT * 0.5),
  };
}

function metricsOf(state: CachingState, tickMs: number): Record<string, number> {
  const winSec = (tickMs / 1000) / (1 - DECAY);
  return {
    hitRatePct: state.readsD > 0 ? (100 * state.hitsD) / state.readsD : 0,
    dbQps: state.dbOpsD / winSec,
    p95LatencyMs: p95FromHist(state.latHist),
    dbQueueDepth: state.jobs.filter((j) => j.doneMs < 0).length,
    stampedeRequests: state.stampede,
    staleReadPct: state.totalReads > 0 ? (100 * state.staleReads) / state.totalReads : 0,
    errorPct: state.totalRequests > 0 ? (100 * state.dropped) / state.totalRequests : 0,
  };
}

function snapshot(state: CachingState, tickIndex: number, timeMs: number, input: LabRunInput): LabSnapshot<CachingDetail> {
  const p = input.parameters;
  const capacity = Math.max(1, Math.floor(p.capacity ?? 100));
  const ttlMs = p.ttlMs ?? 5000;
  const bypass = (p.cacheBypass ?? 0) >= 0.5;
  const metrics = metricsOf(state, input.tickMs);
  const queued = state.jobs.filter((j) => j.doneMs < 0).length;
  const inFlight = state.jobs.filter((j) => j.doneMs >= 0 && j.startMs <= timeMs).length;
  const rpsNow = (state.last.requests * 1000) / input.tickMs;

  const hotKeys: CachingHotKeyView[] = [];
  for (let k = 0; k < HOT_KEYS_SHOWN; k++) {
    const e = state.cache.get(k);
    if (!e) hotKeys.push({ key: k, rank: k + 1, status: "absent", ttlRemainingMs: 0 });
    else if (e.exp <= timeMs) hotKeys.push({ key: k, rank: k + 1, status: "expired", ttlRemainingMs: 0 });
    else
      hotKeys.push({
        key: k,
        rank: k + 1,
        status: e.ver !== (state.versions.get(k) ?? 0) ? "stale" : "fresh",
        ttlRemainingMs: Math.round(e.exp - timeMs),
      });
  }

  const dbUtil = Math.min(1, (queued + inFlight) / (DB_WORKERS + DB_QUEUE_LIMIT * 0.25));
  const dbHealth = state.last.dropped > 0 ? "offline" : queued > DB_QUEUE_LIMIT * 0.25 ? "degraded" : "healthy";
  const hitPct = metrics.hitRatePct!;
  const badge = (label: string, value: string, tone?: SchematicBadge["tone"]): SchematicBadge => ({ label, value, ...(tone ? { tone } : {}) });

  const packets: SchematicPacket[] = [];
  const phase = (i: number, step = 0.21) => (((tickIndex * 0.17 + i * step) % 1) + 1) % 1;
  const addPackets = (count: number, prefix: string, edgeId: string, status: SchematicPacket["status"], direction: SchematicPacket["direction"], cap: number) => {
    for (let i = 0; i < Math.min(count, cap); i++) {
      packets.push({ id: `${prefix}-${tickIndex}-${i}`, edgeId, progress: phase(i), direction, status });
    }
  };
  addPackets(state.last.requests, "req", "clients-app", "healthy", "forward", 4);
  if (!bypass) {
    addPackets(state.last.hits, "hit", "app-cache", "cache-hit", "return", 3);
    addPackets(state.last.misses - state.last.dropped, "miss", "cache-db", queued > 20 ? "delayed" : "healthy", "forward", 3);
  } else {
    addPackets(state.last.misses - state.last.dropped, "byp", "app-db", queued > 20 ? "delayed" : "healthy", "forward", 3);
  }
  addPackets(state.last.dropped, "drop", bypass ? "app-db" : "cache-db", "dropped", "forward", 3);

  const schematic: SchematicFrame = {
    timeMs,
    nodes: [
      { id: "clients", label: "Clients", kind: "client", x: 0.08, y: 0.6, health: "healthy", utilization: Math.min(1, rpsNow / 1000), badges: [badge("rps", String(Math.round(rpsNow)))] },
      { id: "app", label: "App server", kind: "compute", x: 0.35, y: 0.6, health: "healthy", utilization: Math.min(1, rpsNow / 1000), badges: [badge("reads", String(state.totalReads))] },
      {
        id: "cache",
        label: "Cache (LRU+TTL)",
        kind: "cache",
        x: 0.62,
        y: 0.22,
        health: bypass ? "offline" : "healthy",
        utilization: Math.min(1, state.cache.size / capacity),
        badges: [badge("hit", `${hitPct.toFixed(0)}%`, hitPct > 80 ? "good" : hitPct > 40 ? "warn" : "bad"), badge("keys", `${state.cache.size}/${capacity}`)],
      },
      {
        id: "db",
        label: "Database",
        kind: "database",
        x: 0.9,
        y: 0.6,
        health: dbHealth,
        utilization: dbUtil,
        badges: [badge("qps", metrics.dbQps!.toFixed(0), metrics.dbQps! > 120 ? "bad" : "neutral"), badge("queue", String(queued), queued > 20 ? "warn" : "neutral")],
      },
    ],
    edges: [
      { id: "clients-app", sourceId: "clients", targetId: "app", label: "requests", state: state.last.requests > 0 ? "active" : "idle" },
      { id: "app-cache", sourceId: "app", targetId: "cache", label: "lookup", state: bypass ? "severed" : state.last.requests > 0 ? "active" : "idle" },
      { id: "cache-db", sourceId: "cache", targetId: "db", label: "miss", state: bypass ? "severed" : queued > 0 ? "waiting" : state.last.misses > 0 ? "active" : "idle" },
      { id: "app-db", sourceId: "app", targetId: "db", label: "bypass", state: bypass ? (queued > 0 ? "waiting" : "active") : "idle" },
    ],
    packets,
  };

  return {
    timeMs,
    tickIndex,
    metrics,
    schematic,
    recentEvents: state.events,
    detail: {
      cacheSize: state.cache.size,
      capacity,
      ttlMs,
      keyspace: KEYSPACE,
      hotKeys,
      totalRequests: state.totalRequests,
      totalReads: state.totalReads,
      totalHits: state.totalHits,
      staleReads: state.staleReads,
      dbFetches: state.dbFetches,
      coalescedRequests: state.coalesced,
      droppedRequests: state.dropped,
      dbQueued: queued,
      dbInFlight: inFlight,
      dbWorkers: DB_WORKERS,
      dbQueueLimit: DB_QUEUE_LIMIT,
      flags: { bypass, coalescing: (p.requestCoalescing ?? 0) >= 0.5, writeThrough: (p.writePolicy ?? 0) >= 0.5 },
    },
  };
}

export const cachingKernel: LabKernel<CachingState, CachingDetail> = {
  id: "caching",
  parameterIds: ["rps", "readRatioPct", "ttlMs", "capacity", "cacheBypass", "requestCoalescing", "writePolicy"],
  chaosActions: ["FLUSH_CACHE", "HOT_KEY_EXPIRY", "TRAFFIC_SPIKE"],
  metricIds: ["hitRatePct", "dbQps", "p95LatencyMs", "dbQueueDepth", "stampedeRequests", "staleReadPct", "errorPct"],
  init,
  step,
  snapshot,
};
