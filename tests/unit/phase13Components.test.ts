import { describe, expect, it } from "vitest";
import {
  createCacheModel,
  createKeySampler,
  createReplicationModel,
  createServerPool,
  createWeightedPicker,
  shardForKey,
} from "@/engine/simulation/flow/flowComponents";
import { createSeededRng } from "@/engine/simulation/prng";

describe("ServerPool", () => {
  it("admits, queues and rejects", () => {
    const pool = createServerPool(2, 2);
    expect(pool.admit(1, 0)).toBe("start");
    expect(pool.admit(2, 0)).toBe("start");
    expect(pool.admit(3, 0)).toBe("queued");
    expect(pool.admit(4, 0)).toBe("queued");
    expect(pool.admit(5, 0)).toBe("rejected");
    expect(pool.busy()).toBe(2);
    expect(pool.waiting()).toBe(2);
    expect(pool.maxWaiting()).toBe(2);
  });

  it("hands slots to waiters in FIFO order and frees when empty", () => {
    const pool = createServerPool(1, 5);
    pool.admit(10, 0);
    pool.admit(11, 0);
    pool.admit(12, 0);
    expect(pool.release(5)).toBe(11);
    expect(pool.busy()).toBe(1);
    expect(pool.release(6)).toBe(12);
    expect(pool.release(7)).toBeNull();
    expect(pool.busy()).toBe(0);
    expect(pool.release(8)).toBeNull();
    expect(pool.busy()).toBe(0);
  });

  it("zero queue capacity rejects instead of queueing", () => {
    const pool = createServerPool(1, 0);
    expect(pool.admit(1, 0)).toBe("start");
    expect(pool.admit(2, 0)).toBe("rejected");
  });

  it("cancelWaiting removes a waiter and preserves order", () => {
    const pool = createServerPool(1, 5);
    pool.admit(1, 0);
    pool.admit(2, 0);
    pool.admit(3, 0);
    pool.admit(4, 0);
    expect(pool.cancelWaiting(3, 0)).toBe(true);
    expect(pool.cancelWaiting(3, 0)).toBe(false);
    expect(pool.cancelWaiting(99, 0)).toBe(false);
    expect(pool.waiting()).toBe(2);
    expect(pool.release(1)).toBe(2);
    expect(pool.release(1)).toBe(4);
  });

  it("integrals are time-weighted and idempotent", () => {
    const pool = createServerPool(2, 4);
    pool.admit(1, 0); // busy 1 from t=0
    pool.admit(2, 1_000); // busy 2 from t=1000
    pool.admit(3, 2_000); // waiting 1 from t=2000
    const at4000 = pool.integrals(4_000);
    // busy: 1*1000 + 2*3000 ; waiting: 1*2000
    expect(at4000.busySlotUs).toBe(1_000 + 6_000);
    expect(at4000.waitingItemUs).toBe(2_000);
    expect(pool.integrals(4_000)).toEqual(at4000);
    pool.release(5_000); // ticket 3 takes the slot: waiting 1 over [4000,5000]
    const at6000 = pool.integrals(6_000);
    expect(at6000.busySlotUs).toBe(7_000 + 2 * 2_000);
    expect(at6000.waitingItemUs).toBe(2_000 + 1_000);
    // utilization = busySlotUs / (slots * elapsed)
    expect(at6000.busySlotUs / (2 * 6_000)).toBeCloseTo(11_000 / 12_000, 10);
  });

  it("stays correct across many queue compactions", () => {
    const pool = createServerPool(1, 100_000);
    pool.admit(0, 0);
    for (let i = 1; i <= 5_000; i += 1) pool.admit(i, 0);
    for (let i = 1; i <= 5_000; i += 1) expect(pool.release(i)).toBe(i);
    expect(pool.waiting()).toBe(0);
    expect(pool.release(6_000)).toBeNull();
  });
});

describe("CacheModel", () => {
  it("hits after fill and misses before", () => {
    const cache = createCacheModel(4, 0);
    expect(cache.lookup(1, 0)).toBe("miss");
    cache.fill(1, 0);
    expect(cache.lookup(1, 10)).toBe("hit");
    expect(cache.counters()).toMatchObject({ lookups: 2, hits: 1, misses: 1, entries: 1 });
  });

  it("evicts the least recently used entry", () => {
    const cache = createCacheModel(2, 0);
    cache.fill(1, 0);
    cache.fill(2, 0);
    expect(cache.lookup(1, 1)).toBe("hit"); // 1 is now most recent
    cache.fill(3, 2); // evicts 2
    expect(cache.lookup(2, 3)).toBe("miss");
    expect(cache.lookup(1, 3)).toBe("hit");
    expect(cache.lookup(3, 3)).toBe("hit");
    expect(cache.counters().evictions).toBe(1);
    expect(cache.counters().entries).toBe(2);
  });

  it("refilling an existing key does not evict", () => {
    const cache = createCacheModel(2, 0);
    cache.fill(1, 0);
    cache.fill(2, 0);
    cache.fill(1, 5);
    expect(cache.counters().evictions).toBe(0);
  });

  it("expires entries lazily by TTL", () => {
    const cache = createCacheModel(4, 10); // 10 ms = 10_000 us
    expect(cache.ttlUs).toBe(10_000);
    cache.fill(1, 0);
    expect(cache.lookup(1, 9_999)).toBe("hit");
    expect(cache.counters().entries).toBe(1);
    expect(cache.lookup(1, 10_000)).toBe("miss");
    const c = cache.counters();
    expect(c.expirations).toBe(1);
    expect(c.misses).toBe(1);
    expect(c.entries).toBe(0);
  });

  it("TTL counts from the fill, not from access", () => {
    const cache = createCacheModel(4, 10);
    cache.fill(1, 0);
    expect(cache.lookup(1, 8_000)).toBe("hit");
    expect(cache.lookup(1, 10_500)).toBe("miss");
  });

  it("invalidate and flush", () => {
    const cache = createCacheModel(4, 0);
    cache.fill(1, 0);
    cache.fill(2, 0);
    cache.invalidate(1);
    cache.invalidate(99);
    expect(cache.lookup(1, 1)).toBe("miss");
    expect(cache.counters().invalidations).toBe(1);
    cache.flush();
    expect(cache.lookup(2, 1)).toBe("miss");
    expect(cache.counters()).toMatchObject({ flushes: 1, entries: 0 });
  });

  it("capacity 0 never caches", () => {
    const cache = createCacheModel(0, 0);
    cache.fill(1, 0);
    expect(cache.lookup(1, 1)).toBe("miss");
    expect(cache.counters()).toMatchObject({ entries: 0, evictions: 0, hits: 0 });
  });

  it("caches are independent", () => {
    const a = createCacheModel(2, 0);
    const b = createCacheModel(2, 0);
    a.fill(1, 0);
    expect(b.lookup(1, 1)).toBe("miss");
    expect(a.lookup(1, 1)).toBe("hit");
    a.flush();
    expect(b.counters().flushes).toBe(0);
  });
});

describe("ReplicationModel", () => {
  it("applies after the lag and reports staleness", () => {
    const repl = createReplicationModel(50, 0);
    expect(repl.lagUs).toBe(50_000);
    const apply = repl.commitWrite(7, 1_000_000);
    expect(apply).toBe(1_050_000);
    expect(repl.isStale(7, 1_049_999)).toBe(true);
    expect(repl.isStale(7, 1_050_000)).toBe(false);
    expect(repl.isStale(8, 1_000_000)).toBe(false);
    expect(repl.committed()).toBe(1);
  });

  it("serializes applies with the apply cost", () => {
    const repl = createReplicationModel(10, 5); // lag 10ms, cost 5ms
    const a = repl.commitWrite(1, 0);
    const b = repl.commitWrite(2, 0); // same commit time -> queued behind a
    const c = repl.commitWrite(3, 0);
    expect(a).toBe(10_000);
    expect(b).toBe(15_000);
    expect(c).toBe(20_000);
  });

  it("applies independent writes at commit + lag when the stream is idle", () => {
    const repl = createReplicationModel(10, 1);
    repl.commitWrite(1, 0);
    expect(repl.commitWrite(2, 1_000_000)).toBe(1_010_000);
  });

  it("tracks the latest write per key and the backlog", () => {
    const repl = createReplicationModel(100, 0);
    repl.commitWrite(1, 0); // apply 100_000
    repl.commitWrite(1, 50_000); // apply 150_000
    repl.commitWrite(2, 60_000); // apply 160_000
    expect(repl.backlog(70_000)).toBe(3);
    expect(repl.isStale(1, 120_000)).toBe(true); // latest write still pending
    expect(repl.backlog(120_000)).toBe(2);
    expect(repl.backlog(155_000)).toBe(1);
    expect(repl.backlog(160_000)).toBe(0);
    expect(repl.isStale(1, 160_000)).toBe(false);
    expect(repl.committed()).toBe(3);
  });

  it("zero lag is never stale", () => {
    const repl = createReplicationModel(0, 0);
    repl.commitWrite(1, 500);
    expect(repl.isStale(1, 500)).toBe(false);
    expect(repl.backlog(500)).toBe(0);
  });
});

describe("key sampler", () => {
  const draw = (n: number, space: number, skew: number, seed = 1) => {
    const sample = createKeySampler(space, skew, createSeededRng(seed));
    return Array.from({ length: n }, sample);
  };

  it("is deterministic per seed", () => {
    expect(draw(200, 1000, 0.9, 5)).toEqual(draw(200, 1000, 0.9, 5));
    expect(draw(200, 1000, 0.9, 5)).not.toEqual(draw(200, 1000, 0.9, 6));
  });

  it("stays within [0, keySpace)", () => {
    for (const skew of [0, 0.5, 1.4]) {
      for (const k of draw(2000, 50, skew)) {
        expect(Number.isInteger(k)).toBe(true);
        expect(k).toBeGreaterThanOrEqual(0);
        expect(k).toBeLessThan(50);
      }
    }
    expect(draw(10, 1, 0.9)).toEqual(Array(10).fill(0));
  });

  it("skew concentrates draws on low keys; skew 0 is uniform", () => {
    const hot = (skew: number) => draw(20_000, 1000, skew).filter((k) => k < 10).length / 20_000;
    expect(hot(0)).toBeGreaterThan(0.005);
    expect(hot(0)).toBeLessThan(0.02);
    expect(hot(1.1)).toBeGreaterThan(0.4);
    expect(hot(1.1)).toBeGreaterThan(hot(0.5));
    expect(hot(0.5)).toBeGreaterThan(hot(0));
  });

  it("caps huge key spaces", () => {
    const keys = draw(100, 50_000_000, 0);
    for (const k of keys) expect(k).toBeLessThan(1_000_000);
  });
});

describe("shardForKey", () => {
  it("is stable and in range", () => {
    for (let k = 0; k < 500; k += 1) {
      const s = shardForKey(k, 7);
      expect(s).toBe(shardForKey(k, 7));
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(7);
    }
    expect(shardForKey(123, 1)).toBe(0);
    expect(shardForKey(123, 0)).toBe(0);
  });

  it("distributes sequential keys roughly evenly", () => {
    const counts = Array(8).fill(0) as number[];
    for (let k = 0; k < 16_000; k += 1) counts[shardForKey(k, 8)] = (counts[shardForKey(k, 8)] ?? 0) + 1;
    for (const c of counts) {
      expect(c).toBeGreaterThan(1_700);
      expect(c).toBeLessThan(2_300);
    }
  });
});

describe("weighted picker", () => {
  it("follows weights proportionally (nginx smooth WRR)", () => {
    const picker = createWeightedPicker([5, 1, 1]);
    const all = [0, 1, 2];
    const seq = Array.from({ length: 7 }, () => picker.pick(all));
    expect(seq).toEqual([0, 0, 1, 0, 2, 0, 0]);
    const counts = [0, 0, 0];
    const p2 = createWeightedPicker([3, 2, 1]);
    for (let i = 0; i < 600; i += 1) { const i = p2.pick(all); counts[i] = (counts[i] ?? 0) + 1; }
    expect(counts).toEqual([300, 200, 100]);
  });

  it("is deterministic across instances", () => {
    const a = createWeightedPicker([2, 3, 5]);
    const b = createWeightedPicker([2, 3, 5]);
    const all = [0, 1, 2];
    expect(Array.from({ length: 50 }, () => a.pick(all))).toEqual(Array.from({ length: 50 }, () => b.pick(all)));
  });

  it("picks only from the eligible subset", () => {
    const picker = createWeightedPicker([1, 1, 1, 1]);
    const seen = new Set<number>();
    for (let i = 0; i < 40; i += 1) seen.add(picker.pick([1, 3]));
    expect([...seen].sort()).toEqual([1, 3]);
    expect(picker.pick([2])).toBe(2);
  });

  it("splits a subset by relative weight", () => {
    const picker = createWeightedPicker([1, 3, 9, 1]);
    const counts = new Map<number, number>();
    for (let i = 0; i < 400; i += 1) {
      const p = picker.pick([1, 3]);
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    expect(counts.get(1)).toBe(300);
    expect(counts.get(3)).toBe(100);
  });

  it("returns -1 for an empty eligible set", () => {
    expect(createWeightedPicker([1]).pick([])).toBe(-1);
  });
});
