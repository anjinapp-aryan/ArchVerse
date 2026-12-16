import { createSeededRng } from "@/engine/simulation/prng";
import type { SchematicBadge, SchematicFrame, SchematicPacket } from "@/engine/schematic/schematicTypes";
import type { LabEvent, LabKernel, LabRunInput, LabSnapshot } from "../labTypes";

/**
 * One seeded access trace fed identically to four caches (LRU, LFU, FIFO,
 * Random). Random eviction uses its own seeded rng so the trace is independent
 * of cache decisions.
 */

export const EVICTION_POLICY_IDS = ["lru", "lfu", "fifo", "random"] as const;
export type EvictionPolicyId = (typeof EVICTION_POLICY_IDS)[number];
const POLICY_NAMES: Record<EvictionPolicyId, string> = { lru: "LRU", lfu: "LFU", fifo: "FIFO", random: "Random" };

export const WORKLOAD_ZIPF = 0;
export const WORKLOAD_SCAN = 1;
export const WORKLOAD_SHIFTING = 2;
export const WORKLOAD_MIXED = 3;

const ACCESSES_PER_TICK = 20;
const DECAY = 0.97;
const SHIFT_EVERY_MS = 6000;
const MAX_EVENTS = 30;

interface Entry {
  readonly k: number;
  readonly f: number;
  readonly t: number;
}

interface PolicyState {
  readonly entries: readonly Entry[];
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly lastEvicted: number;
  readonly hitsD: number;
  readonly accD: number;
  readonly lastHits: number;
  readonly lastMisses: number;
}

export interface CacheEvictionState {
  readonly rng: number;
  readonly policyRng: number;
  readonly scanPtr: number;
  readonly hotOffset: number;
  readonly accesses: number;
  readonly lastKey: number;
  readonly clock: number;
  readonly policies: readonly PolicyState[];
  readonly events: readonly LabEvent[];
  readonly eventSeq: number;
  readonly scanAccesses: number;
}

export interface EvictionPolicyDetail {
  readonly id: EvictionPolicyId;
  readonly name: string;
  readonly contents: readonly number[];
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly lastEvictedKey: number | null;
  readonly hitPct: number;
}

export interface CacheEvictionDetail {
  readonly accesses: number;
  readonly workload: number;
  readonly capacity: number;
  readonly keyspaceSize: number;
  readonly hotOffset: number;
  readonly lastKey: number;
  readonly scanAccesses: number;
  readonly policies: readonly EvictionPolicyDetail[];
  readonly bestPolicyId: EvictionPolicyId;
}

function nextSeed(rng: { next(): number }): number {
  return Math.floor(rng.next() * 4294967296) >>> 0;
}

function chaosActive(input: LabRunInput, action: string, timeMs: number) {
  return input.chaos.find((c) => c.actionId === action && timeMs >= c.atMs && timeMs < c.atMs + c.durationMs);
}

function startsThisTick(atMs: number, timeMs: number, tickMs: number, tickIndex: number): boolean {
  return (atMs > timeMs - tickMs && atMs <= timeMs) || (tickIndex === 1 && atMs <= 0);
}

const emptyPolicy = (): PolicyState => ({
  entries: [],
  hits: 0,
  misses: 0,
  evictions: 0,
  lastEvicted: -1,
  hitsD: 0,
  accD: 0,
  lastHits: 0,
  lastMisses: 0,
});

function init(input: LabRunInput): CacheEvictionState {
  return {
    rng: input.seed >>> 0,
    policyRng: (input.seed ^ 0x9e3779b9) >>> 0,
    scanPtr: 0,
    hotOffset: 0,
    accesses: 0,
    lastKey: -1,
    clock: 0,
    policies: EVICTION_POLICY_IDS.map(emptyPolicy),
    events: [],
    eventSeq: 0,
    scanAccesses: 0,
  };
}

/** Access one key on one policy; mutates the working copy `entries`. */
function access(
  policy: EvictionPolicyId,
  entries: Entry[],
  key: number,
  capacity: number,
  clock: number,
  prng: { next(): number }
): { hit: boolean; evicted: number } {
  const idx = entries.findIndex((e) => e.k === key);
  if (idx >= 0) {
    const e = entries[idx]!;
    if (policy === "lru") {
      entries.splice(idx, 1);
      entries.push({ k: e.k, f: e.f + 1, t: clock });
    } else if (policy === "lfu") {
      entries[idx] = { k: e.k, f: e.f + 1, t: clock };
    }
    return { hit: true, evicted: -1 };
  }
  let evicted = -1;
  if (entries.length >= capacity) {
    let victim = 0;
    if (policy === "lfu") {
      for (let i = 1; i < entries.length; i++) {
        const a = entries[i]!;
        const b = entries[victim]!;
        if (a.f < b.f || (a.f === b.f && a.t < b.t)) victim = i;
      }
    } else if (policy === "random") {
      victim = Math.min(entries.length - 1, Math.floor(prng.next() * entries.length));
    }
    evicted = entries[victim]!.k;
    entries.splice(victim, 1);
  }
  entries.push({ k: key, f: 1, t: clock });
  return { hit: false, evicted };
}

function step(state: CacheEvictionState, tickIndex: number, timeMs: number, input: LabRunInput): CacheEvictionState {
  const p = input.parameters;
  const capacity = Math.max(1, Math.floor(p.capacity ?? 16));
  const K = Math.max(2, Math.floor(p.keyspaceSize ?? 100));
  const skew = p.skew ?? 1;
  const workload = Math.round(p.workload ?? WORKLOAD_ZIPF);
  const rng = createSeededRng(state.rng);
  const prng = createSeededRng(state.policyRng);

  const events: LabEvent[] = [...state.events];
  let eventSeq = state.eventSeq;
  const pushEvent = (type: string, message: string, severity: LabEvent["severity"]) => {
    eventSeq += 1;
    events.push({ seq: eventSeq, timeMs, type, message, severity });
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  };

  let hotOffset = state.hotOffset;
  for (const c of input.chaos) {
    if (c.actionId === "SHIFT_HOT_SET" && startsThisTick(c.atMs, timeMs, input.tickMs, tickIndex)) {
      hotOffset = (hotOffset + Math.floor(K / 2) + 1) % K;
      pushEvent("shift", "Hot set shifted to a different region of the keyspace", "warning");
    } else if (c.actionId === "SEQUENTIAL_SCAN" && startsThisTick(c.atMs, timeMs, input.tickMs, tickIndex)) {
      pushEvent("scan", "Sequential scan burst started (one-off batch job)", "warning");
    }
  }
  if (workload === WORKLOAD_SHIFTING && Math.floor(timeMs / SHIFT_EVERY_MS) > Math.floor((timeMs - input.tickMs) / SHIFT_EVERY_MS)) {
    hotOffset = (hotOffset + Math.max(1, Math.floor(K / 3))) % K;
    pushEvent("shift", "Workload drifted: popular keys moved", "info");
  }
  const scan = chaosActive(input, "SEQUENTIAL_SCAN", timeMs);
  const scanProb = scan ? Math.min(1, scan.magnitude ?? 0.9) : 0;

  // Zipf CDF for this step (cheap: K <= 400).
  const cdf: number[] = [];
  let sum = 0;
  for (let i = 0; i < K; i++) {
    sum += 1 / Math.pow(i + 1, skew);
    cdf.push(sum);
  }
  const zipfKey = () => {
    const u = rng.next() * sum;
    let lo = 0;
    let hi = K - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid]! >= u) hi = mid;
      else lo = mid + 1;
    }
    return (lo + hotOffset) % K;
  };

  const work: Entry[][] = state.policies.map((pol) => [...pol.entries]);
  const stats = state.policies.map((pol) => ({
    hits: 0,
    misses: 0,
    evictions: 0,
    lastEvicted: pol.lastEvicted,
  }));
  let scanPtr = state.scanPtr;
  let accesses = state.accesses;
  let lastKey = state.lastKey;
  let clock = state.clock;
  let scanAccesses = state.scanAccesses;

  for (let i = 0; i < ACCESSES_PER_TICK; i++) {
    let key: number;
    let isScan = false;
    if (scan && rng.next() < scanProb) {
      isScan = true;
    } else if (workload === WORKLOAD_SCAN) {
      isScan = true;
    } else if (workload === WORKLOAD_MIXED && rng.next() < 0.3) {
      isScan = true;
    }
    if (isScan) {
      key = scanPtr % K;
      scanPtr = (scanPtr + 1) % K;
      scanAccesses += 1;
    } else key = zipfKey();
    clock += 1;
    accesses += 1;
    lastKey = key;
    EVICTION_POLICY_IDS.forEach((id, pi) => {
      const r = access(id, work[pi]!, key, capacity, clock, prng);
      const s = stats[pi]!;
      if (r.hit) s.hits += 1;
      else s.misses += 1;
      if (r.evicted >= 0) {
        s.evictions += 1;
        s.lastEvicted = r.evicted;
      }
    });
  }

  const policies: PolicyState[] = state.policies.map((pol, pi) => {
    const s = stats[pi]!;
    return {
      entries: work[pi]!,
      hits: pol.hits + s.hits,
      misses: pol.misses + s.misses,
      evictions: pol.evictions + s.evictions,
      lastEvicted: s.lastEvicted,
      hitsD: pol.hitsD * DECAY + s.hits,
      accD: pol.accD * DECAY + s.hits + s.misses,
      lastHits: s.hits,
      lastMisses: s.misses,
    };
  });

  return {
    rng: nextSeed(rng),
    policyRng: nextSeed(prng),
    scanPtr,
    hotOffset,
    accesses,
    lastKey,
    clock,
    policies,
    events,
    eventSeq,
    scanAccesses,
  };
}

const hitPctOf = (pol: PolicyState) => (pol.accD > 0 ? (100 * pol.hitsD) / pol.accD : 0);

function bestIndex(state: CacheEvictionState): number {
  let best = 0;
  let bestV = -1;
  state.policies.forEach((pol, i) => {
    const v = hitPctOf(pol);
    if (v > bestV + 1e-9) {
      best = i;
      bestV = v;
    }
  });
  return best;
}

function snapshot(state: CacheEvictionState, tickIndex: number, timeMs: number, input: LabRunInput): LabSnapshot<CacheEvictionDetail> {
  const capacity = Math.max(1, Math.floor(input.parameters.capacity ?? 16));
  const best = bestIndex(state);
  const hit = state.policies.map(hitPctOf);
  const metrics: Record<string, number> = {
    lruHitPct: hit[0]!,
    lfuHitPct: hit[1]!,
    fifoHitPct: hit[2]!,
    randomHitPct: hit[3]!,
    bestPolicy: best,
    accesses: state.accesses,
  };

  const nodes: SchematicFrame["nodes"][number][] = [
    {
      id: "stream",
      label: "Access stream",
      kind: "client",
      x: 0.08,
      y: 0.5,
      health: "healthy",
      utilization: 1,
      badges: [{ label: "last key", value: state.lastKey < 0 ? "-" : String(state.lastKey) }, { label: "n", value: String(state.accesses) }],
    },
  ];
  const edges: SchematicFrame["edges"][number][] = [];
  const packets: SchematicPacket[] = [];
  const ys = [0.12, 0.37, 0.63, 0.88];
  const phase = (i: number) => (((tickIndex * 0.17 + i * 0.23) % 1) + 1) % 1;
  EVICTION_POLICY_IDS.forEach((id, i) => {
    const pol = state.policies[i]!;
    const badges: SchematicBadge[] = [
      { label: "hit", value: `${hit[i]!.toFixed(0)}%`, tone: i === best ? "good" : hit[i]! < 30 ? "bad" : "neutral" },
      { label: "evict", value: String(pol.evictions) },
    ];
    nodes.push({
      id: `cache-${id}`,
      label: `${POLICY_NAMES[id]} cache`,
      kind: "cache",
      x: 0.48,
      y: ys[i]!,
      health: hit[i]! < 20 ? "degraded" : "healthy",
      utilization: Math.min(1, pol.entries.length / capacity),
      badges,
    });
    edges.push({ id: `in-${id}`, sourceId: "stream", targetId: `cache-${id}`, label: "access", state: "active" });
    edges.push({ id: `out-${id}`, sourceId: `cache-${id}`, targetId: "store", label: "miss", state: pol.lastMisses > 0 ? "active" : "idle" });
    for (let n = 0; n < Math.min(2, pol.lastHits); n++) {
      packets.push({ id: `h-${id}-${tickIndex}-${n}`, edgeId: `in-${id}`, progress: phase(n), direction: "return", status: "cache-hit" });
    }
    for (let n = 0; n < Math.min(2, pol.lastMisses); n++) {
      packets.push({ id: `m-${id}-${tickIndex}-${n}`, edgeId: `out-${id}`, progress: phase(n + 2), direction: "forward", status: "healthy" });
    }
  });
  const totalMisses = state.policies.reduce((a, pol) => a + pol.lastMisses, 0);
  nodes.push({
    id: "store",
    label: "Backing store",
    kind: "database",
    x: 0.9,
    y: 0.5,
    health: "healthy",
    utilization: Math.min(1, totalMisses / (4 * ACCESSES_PER_TICK)),
    badges: [{ label: "misses/tick", value: String(totalMisses) }],
  });

  const detail: CacheEvictionDetail = {
    accesses: state.accesses,
    workload: Math.round(input.parameters.workload ?? 0),
    capacity,
    keyspaceSize: Math.floor(input.parameters.keyspaceSize ?? 100),
    hotOffset: state.hotOffset,
    lastKey: state.lastKey,
    scanAccesses: state.scanAccesses,
    bestPolicyId: EVICTION_POLICY_IDS[best]!,
    policies: EVICTION_POLICY_IDS.map((id, i) => {
      const pol = state.policies[i]!;
      return {
        id,
        name: POLICY_NAMES[id],
        contents: pol.entries.slice(0, 64).map((e) => e.k),
        hits: pol.hits,
        misses: pol.misses,
        evictions: pol.evictions,
        lastEvictedKey: pol.lastEvicted >= 0 ? pol.lastEvicted : null,
        hitPct: pol.hits + pol.misses > 0 ? (100 * pol.hits) / (pol.hits + pol.misses) : 0,
      };
    }),
  };

  return { timeMs, tickIndex, metrics, schematic: { timeMs, nodes, edges, packets }, recentEvents: state.events, detail };
}

export const cacheEvictionKernel: LabKernel<CacheEvictionState, CacheEvictionDetail> = {
  id: "cache-eviction",
  parameterIds: ["capacity", "workload", "keyspaceSize", "skew"],
  chaosActions: ["SEQUENTIAL_SCAN", "SHIFT_HOT_SET"],
  metricIds: ["lruHitPct", "lfuHitPct", "fifoHitPct", "randomHitPct", "bestPolicy", "accesses"],
  init,
  step,
  snapshot,
};
