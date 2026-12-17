import { describe, expect, it } from "vitest";
import {
  buildExperimentRunInput,
  buildLabRunInput,
  compareLabRuns,
  createChaosInjection,
  getLab,
  LabSession,
  listLabs,
  sweepLabParameter,
  validateLabDefinition,
  type LabDefinition,
  type LabKernel,
  type LabSession as LabSessionType,
} from "@/engine/labs";
import { cachingKernel, type CachingDetail } from "@/engine/labs/kernels/cachingKernel";
import { cacheEvictionKernel, type CacheEvictionDetail } from "@/engine/labs/kernels/cacheEvictionKernel";
import { deadlockKernel, type DeadlockDetail } from "@/engine/labs/kernels/deadlockKernel";
import { validateSchematicFrame } from "@/engine/schematic/schematicTypes";

type Overrides = Record<string, number>;

function lab(id: string): LabDefinition {
  const entry = getLab(id);
  if (!entry) throw new Error(`missing lab ${id}`);
  return entry.definition;
}

function chaosAt(def: LabDefinition, triggerId: string, atMs: number) {
  const trigger = def.chaosTriggers.find((t) => t.id === triggerId)!;
  return createChaosInjection(trigger, atMs);
}

function session<S, D>(def: LabDefinition, kernel: LabKernel<S, D>, overrides: Overrides = {}, chaos: ReturnType<typeof chaosAt>[] = []): LabSessionType<S, D> {
  return new LabSession(kernel, buildLabRunInput(def, overrides, chaos));
}

function suite<S, D>(label: string, id: string, kernel: LabKernel<S, D>) {
  describe(`${label}: framework contract`, () => {
    const def = lab(id);

    it("definition validates against its kernel and is registered", () => {
      expect(() => validateLabDefinition(def, kernel as LabKernel)).not.toThrow();
      expect(listLabs().some((e) => e.definition.id === id)).toBe(true);
      expect(def.learningObjectives.length).toBeGreaterThanOrEqual(3);
      expect(def.guidedExperiments).toHaveLength(4);
      expect(def.knowledgeChecks).toHaveLength(3);
      expect(def.explanations.length).toBeGreaterThanOrEqual(3);
      expect(def.sweeps.length).toBeGreaterThanOrEqual(1);
    });

    it("is deterministic for identical input, including event order", () => {
      const chaos = def.chaosTriggers.map((t, i) => chaosAt(def, t.id, 5000 + i * 4000));
      const a = session(def, kernel, {}, chaos);
      const b = session(def, kernel, {}, chaos);
      for (const t of [3000, 12_000, def.durationMs]) {
        expect(a.snapshotAt(t)).toEqual(b.snapshotAt(t));
      }
    });

    it("is independent of seek order and keeps metrics finite, frames valid, events bounded", () => {
      const chaos = def.chaosTriggers.map((t, i) => chaosAt(def, t.id, 4000 + i * 3000));
      const times = [def.durationMs, 7000, 15_000, 100, 0, def.durationMs / 2];
      const a = session(def, kernel, {}, chaos);
      const forward = times.map((t) => a.snapshotAt(t));
      const b = session(def, kernel, {}, chaos);
      const reverse = [...times].reverse().map((t) => b.snapshotAt(t)).reverse();
      expect(forward).toEqual(reverse);

      const s = session(def, kernel, {}, chaos);
      const lastTick = s.lastTick;
      for (let tick = 0; tick <= lastTick; tick++) {
        const snap = s.snapshotAt(tick * def.tickMs);
        for (const id of kernel.metricIds) expect(Number.isFinite(snap.metrics[id]), `${id}@${tick}`).toBe(true);
        expect(snap.recentEvents.length).toBeLessThanOrEqual(30);
        if (tick % 5 === 0) validateSchematicFrame(snap.schematic);
      }
    });

    it("replays the full duration within the time budget", () => {
      const chaos = def.chaosTriggers.map((t, i) => chaosAt(def, t.id, 4000 + i * 3000));
      const fresh = new LabSession(kernel, buildLabRunInput(def, {}, chaos));
      const start = performance.now();
      fresh.historyUpTo(def.durationMs, 5000);
      const elapsed = performance.now() - start;
      expect(elapsed).toBeLessThan(250);
    });

    it("guided experiments build and sweeps run", () => {
      for (const exp of def.guidedExperiments) {
        const cmp = compareLabRuns(def, kernel, buildExperimentRunInput(def, exp));
        expect(cmp).toHaveLength(def.metrics.length);
      }
      for (const sw of def.sweeps) {
        const pts = sweepLabParameter(def, kernel, sw.parameterId, sw.values);
        expect(pts).toHaveLength(sw.values.length);
      }
    });
  });
}

suite("Caching lab", "caching-lab", cachingKernel);
suite("Cache eviction lab", "cache-eviction-lab", cacheEvictionKernel);
suite("Deadlock lab", "database-deadlock-lab", deadlockKernel);

describe("Caching lab behavior", () => {
  const def = lab("caching-lab");
  const end = def.durationMs;
  const m = (o: Overrides = {}, chaos: ReturnType<typeof chaosAt>[] = [], at = end) => session(def, cachingKernel, o, chaos).snapshotAt(at).metrics;

  it("higher ttl raises hit rate and lowers db load", () => {
    const low = m({ ttlMs: 500 });
    const high = m({ ttlMs: 30_000 });
    expect(high.hitRatePct!).toBeGreaterThan(low.hitRatePct!);
    expect(high.dbQps!).toBeLessThan(low.dbQps!);
  });

  it("higher capacity raises hit rate and lowers db load", () => {
    const low = m({ capacity: 10, ttlMs: 30_000 });
    const high = m({ capacity: 400, ttlMs: 30_000 });
    expect(high.hitRatePct!).toBeGreaterThan(low.hitRatePct!);
    expect(high.dbQps!).toBeLessThan(low.dbQps!);
  });

  it("cache bypass zeroes hit rate and raises db load", () => {
    const base = m();
    const bypass = m({ cacheBypass: 1 });
    expect(bypass.hitRatePct).toBe(0);
    expect(bypass.dbQps!).toBeGreaterThan(base.dbQps!);
  });

  it("flush drops the hit rate right after injection", () => {
    const flush = [chaosAt(def, "flush", 15_000)];
    const before = m({}, flush, 14_900).hitRatePct!;
    const after = m({}, flush, 15_200).hitRatePct!;
    expect(before).toBeGreaterThan(60);
    expect(after).toBeLessThan(before - 15);
  });

  it("hot key expiry stampedes without coalescing and far fewer with it", () => {
    const expiry = [chaosAt(def, "hotExpiry", 15_000)];
    const calm = m({ ttlMs: 60_000, rps: 500 }, [], end).stampedeRequests!;
    const plain = m({ ttlMs: 60_000, rps: 500 }, expiry).stampedeRequests!;
    const coalesced = m({ ttlMs: 60_000, rps: 500, requestCoalescing: 1 }, expiry).stampedeRequests!;
    expect(plain).toBeGreaterThan(calm);
    expect(plain).toBeGreaterThan(0);
    expect(coalesced).toBeLessThan(plain);
  });

  it("traffic spike pushes the database harder", () => {
    const spike = [chaosAt(def, "spike", 10_000)];
    const base = m({ rps: 60 }, [], 12_000);
    const hot = m({ rps: 60 }, spike, 12_000);
    expect(hot.dbQps!).toBeGreaterThan(base.dbQps!);
  });

  it("schematic reflects state: bypass severs cache path and detail exposes hot keys", () => {
    const snap = session(def, cachingKernel, { cacheBypass: 1 }).snapshotAt(10_000);
    expect(snap.schematic.edges.find((e) => e.id === "app-cache")?.state).toBe("severed");
    expect(snap.schematic.packets.every((p) => p.status !== "cache-hit")).toBe(true);
    const normal = session(def, cachingKernel).snapshotAt(10_000);
    const detail = normal.detail as CachingDetail;
    expect(detail.hotKeys.length).toBeGreaterThan(0);
    expect(detail.cacheSize).toBeLessThanOrEqual(detail.capacity);
    expect(normal.schematic.packets.some((p) => p.status === "cache-hit")).toBe(true);
  });

  it("ttl lets external writes go stale: longer ttl means more stale reads", () => {
    expect(m({ ttlMs: 30_000, rps: 100 }).staleReadPct!).toBeGreaterThan(m({ ttlMs: 500, rps: 100 }).staleReadPct!);
  });
});

describe("Cache eviction lab behavior", () => {
  const def = lab("cache-eviction-lab");
  const run = (o: Overrides = {}, chaos: ReturnType<typeof chaosAt>[] = [], at = def.durationMs) => session(def, cacheEvictionKernel, o, chaos).snapshotAt(at);
  const detailOf = (o: Overrides = {}, chaos: ReturnType<typeof chaosAt>[] = [], at = def.durationMs) => run(o, chaos, at).detail as CacheEvictionDetail;

  it("feeds the identical trace to all four policies", () => {
    const d = detailOf({ workload: 3 });
    for (const pol of d.policies) expect(pol.hits + pol.misses).toBe(d.accesses);
    expect(d.accesses).toBeGreaterThan(1000);
    for (const pol of d.policies) expect(pol.contents.length).toBeLessThanOrEqual(d.capacity);
  });

  it("frequency/recency policies beat FIFO and Random on skewed hot keys", () => {
    const mt = run({ workload: 0, skew: 1.2, capacity: 12 }).metrics;
    expect(mt.lruHitPct!).toBeGreaterThan(mt.fifoHitPct!);
    expect(mt.lfuHitPct!).toBeGreaterThan(mt.fifoHitPct!);
    expect(mt.lfuHitPct!).toBeGreaterThan(mt.randomHitPct!);
    expect(mt.lruHitPct!).toBeGreaterThan(mt.randomHitPct!);
    expect([0, 1]).toContain(mt.bestPolicy);
  });

  it("a scan larger than capacity pollutes LRU but not LFU", () => {
    const scan = [chaosAt(def, "scan", 15_000)];
    const before = run({}, scan, 14_900).metrics;
    const during = run({}, scan, 17_500).metrics;
    expect(during.lruHitPct!).toBeLessThan(before.lruHitPct! - 10);
    expect(during.lfuHitPct!).toBeGreaterThan(during.lruHitPct!);
  });

  it("shifting the hot set hurts LFU more than LRU shortly after", () => {
    const shift = [chaosAt(def, "shift", 15_000)];
    const mt = run({}, shift, 17_000).metrics;
    expect(mt.lruHitPct!).toBeGreaterThan(mt.lfuHitPct!);
  });

  it("larger capacity never lowers LRU hits on a fixed trace (stack property)", () => {
    let previous = -1;
    for (const capacity of [4, 8, 16, 24, 32, 48, 64]) {
      const d = detailOf({ capacity, workload: 3 });
      const lru = d.policies.find((p) => p.id === "lru")!;
      expect(lru.hits).toBeGreaterThanOrEqual(previous);
      previous = lru.hits;
    }
  });

  it("tracks per-policy contents and last evicted keys", () => {
    const d = detailOf({ capacity: 8 });
    for (const pol of d.policies) {
      expect(pol.contents.length).toBe(8);
      expect(pol.lastEvictedKey).not.toBeNull();
      expect(pol.evictions).toBeGreaterThan(0);
    }
  });
});

describe("Deadlock lab behavior", () => {
  const def = lab("database-deadlock-lab");
  const run = (o: Overrides = {}, chaos: ReturnType<typeof chaosAt>[] = [], at = def.durationMs) => session(def, deadlockKernel, o, chaos).snapshotAt(at);

  it("default configuration deadlocks and rolls victims back", () => {
    const snap = run();
    const d = snap.detail as DeadlockDetail;
    expect(snap.metrics.deadlocksDetected!).toBeGreaterThan(0);
    expect(snap.metrics.aborted!).toBeGreaterThanOrEqual(snap.metrics.deadlocksDetected!);
    expect(snap.metrics.committed!).toBeGreaterThan(0);
    expect(d.victimCounts.reduce((a, b) => a + b, 0)).toBe(snap.metrics.deadlocksDetected);
  });

  it("consistent lock ordering prevents every deadlock and all transactions commit", () => {
    const snap = run({ consistentLockOrdering: 1 });
    const d = snap.detail as DeadlockDetail;
    expect(snap.metrics.deadlocksDetected).toBe(0);
    expect(snap.metrics.aborted).toBe(0);
    for (const t of d.txns) expect(t.commits).toBeGreaterThan(0);
    expect(snap.metrics.throughputTps!).toBeGreaterThan(run().metrics.throughputTps! * 0.5);
  });

  it("ordering stays deadlock-free under a contention burst", () => {
    const burst = [chaosAt(def, "burst", 8000)];
    expect(run({ consistentLockOrdering: 1 }, burst).metrics.deadlocksDetected).toBe(0);
    expect(run({}, burst).metrics.deadlocksDetected!).toBeGreaterThan(0);
  });

  it("victim policy changes which transactions are aborted", () => {
    const counts = [0, 1, 2].map((victimPolicy) => (run({ victimPolicy }).detail as DeadlockDetail).victimCounts.join(","));
    expect(new Set(counts).size).toBeGreaterThan(1);
  });

  it("the detected cycle is a real cycle in the wait-for graph and the victim belongs to it", () => {
    // Find the first detection by scanning ticks.
    const s = session(def, deadlockKernel);
    let found: DeadlockDetail["lastCycle"] = null;
    let frameAt = 0;
    for (let t = 0; t <= def.durationMs && !found; t += def.tickMs) {
      const d = s.snapshotAt(t).detail as DeadlockDetail;
      if (d.lastCycle) {
        found = d.lastCycle;
        frameAt = t;
      }
    }
    expect(found).not.toBeNull();
    const cycle = found!;
    expect(cycle.txnIds.length).toBeGreaterThanOrEqual(2);
    expect(cycle.txnIds).toContain(cycle.victimId);
    cycle.edges.forEach((e, i) => {
      expect(e.waiter).toBe(cycle.txnIds[i]);
      expect(e.holder).toBe(cycle.txnIds[(i + 1) % cycle.txnIds.length]);
    });
    // The tick before detection the same edges existed in the live wait-for graph.
    const before = s.snapshotAt(frameAt - def.tickMs).detail as DeadlockDetail;
    for (const e of cycle.edges) {
      expect(before.waitForEdges.some((w) => w.waiter === e.waiter && w.holder === e.holder && w.row === e.row)).toBe(true);
    }
    // Cycle edges are visible in the schematic right after detection.
    const frame = s.snapshotAt(frameAt).schematic;
    expect(frame.edges.some((e) => e.state === "cycle")).toBe(true);
  });

  it("slower detection leaves transactions waiting longer", () => {
    const fast = run({ detectionIntervalMs: 200 }).metrics;
    const slow = run({ detectionIntervalMs: 5000 }).metrics;
    expect(slow.avgLockWaitMs!).toBeGreaterThan(fast.avgLockWaitMs!);
  });

  it("lock timeouts resolve deadlocks without detection", () => {
    const snap = run({ detectionIntervalMs: 5000, lockTimeoutMs: 400 });
    expect((snap.detail as DeadlockDetail).timeouts).toBeGreaterThan(0);
    expect(snap.metrics.committed!).toBeGreaterThan(0);
  });

  it("slow transaction chaos lengthens waits", () => {
    const slow = [chaosAt(def, "slowTxn", 5000)];
    const base = run({ consistentLockOrdering: 1 }, [], 12_000).metrics;
    const hit = run({ consistentLockOrdering: 1 }, slow, 12_000).metrics;
    expect(hit.avgLockWaitMs!).toBeGreaterThan(base.avgLockWaitMs!);
  });

  it("schematic edges mirror lock state", () => {
    const snap = run({}, [], 10_000);
    const d = snap.detail as DeadlockDetail;
    const holds = snap.schematic.edges.filter((e) => e.state === "active").length;
    expect(holds).toBe(d.txns.reduce((a, t) => a + t.held.length, 0));
    expect(snap.schematic.edges.filter((e) => e.state === "waiting" || e.state === "cycle").length).toBeGreaterThanOrEqual(snap.metrics.activeWaits!);
  });
});
