import { describe, expect, it } from "vitest";
import {
  createPartitionedTopic,
  createWorkQueue,
  retryDelayUs,
} from "@/engine/simulation/flow/flowMessaging";
import type { MessageChannelSpec } from "@/engine/simulation/flow/flowModelContracts";

function spec(over: Partial<MessageChannelSpec> = {}): MessageChannelSpec {
  return {
    partitions: 4,
    groupConsumers: [2],
    backlogCapacity: 1000,
    maxRetries: 3,
    retryBackoffMs: 10,
    deadLetter: true,
    ...over,
  };
}

function appendOk(ch: ReturnType<typeof createPartitionedTopic>, key: number, id: number, t = 0) {
  const r = ch.append(key, id, t);
  if (!r.ok) throw new Error("append rejected");
  return r.message;
}

/** Find a key that hashes to the given partition. */
function keyFor(ch: ReturnType<typeof createPartitionedTopic>, partition: number, skip = 0): number {
  let seen = 0;
  for (let k = 0; k < 10_000; k++) {
    if (ch.partitionFor(k) === partition) {
      if (seen === skip) return k;
      seen++;
    }
  }
  throw new Error("no key");
}

describe("retryDelayUs", () => {
  it("doubles per attempt and caps at 60 s", () => {
    expect(retryDelayUs(10, 1)).toBe(10_000);
    expect(retryDelayUs(10, 2)).toBe(20_000);
    expect(retryDelayUs(10, 3)).toBe(40_000);
    expect(retryDelayUs(1000, 10)).toBe(60_000_000);
    expect(retryDelayUs(1, 200)).toBe(60_000_000);
  });
});

describe("partitioned topic: publication and hashing", () => {
  it("assigns per-partition offsets starting at 0", () => {
    const t = createPartitionedTopic(spec());
    const k0 = keyFor(t, 0);
    const k1 = keyFor(t, 1);
    expect(appendOk(t, k0, 1).offset).toBe(0);
    expect(appendOk(t, k0, 2).offset).toBe(1);
    expect(appendOk(t, k1, 3).offset).toBe(0);
    expect(t.endOffsets()).toEqual([2, 1, 0, 0]);
    expect(t.published()).toBe(3);
    expect(t.backlog()).toEqual([2, 1, 0, 0]);
  });

  it("hashes keys deterministically, within range and spread over partitions", () => {
    const a = createPartitionedTopic(spec());
    const b = createPartitionedTopic(spec());
    const seen = new Set<number>();
    for (let k = 0; k < 200; k++) {
      expect(a.partitionFor(k)).toBe(b.partitionFor(k));
      expect(a.partitionFor(k)).toBeGreaterThanOrEqual(0);
      expect(a.partitionFor(k)).toBeLessThan(4);
      seen.add(a.partitionFor(k));
    }
    expect(seen.size).toBe(4);
  });
});

describe("partitioned topic: assignment", () => {
  it("assigns p % min(C,P) with fewer consumers than partitions", () => {
    const t = createPartitionedTopic(spec({ partitions: 5, groupConsumers: [2] }));
    expect(t.assignment(0)).toEqual([0, 1, 0, 1, 0]);
    expect(t.consumers(0)).toBe(2);
  });

  it("leaves extra consumers idle when consumers > partitions", () => {
    const t = createPartitionedTopic(spec({ partitions: 2, groupConsumers: [5] }));
    expect(t.assignment(0)).toEqual([0, 1]);
    appendOk(t, keyFor(t, 0), 1);
    appendOk(t, keyFor(t, 1), 2);
    expect(t.poll(0, 3, 0)).toBeNull();
    expect(t.poll(0, 4, 0)).toBeNull();
    expect(t.poll(0, 0, 0)?.message.partition).toBe(0);
    expect(t.poll(0, 1, 0)?.message.partition).toBe(1);
  });

  it("round-robins across a consumer's partitions", () => {
    const t = createPartitionedTopic(spec({ partitions: 4, groupConsumers: [2] }));
    // consumer 0 owns partitions 0 and 2
    appendOk(t, keyFor(t, 0), 1);
    appendOk(t, keyFor(t, 0, 1), 2);
    appendOk(t, keyFor(t, 2), 3);
    const d1 = t.poll(0, 0, 0)!;
    expect(d1.message.partition).toBe(0);
    t.ack(d1, 0);
    const d2 = t.poll(0, 0, 0)!;
    expect(d2.message.partition).toBe(2);
    t.ack(d2, 0);
    const d3 = t.poll(0, 0, 0)!;
    expect(d3.message.partition).toBe(0);
    expect(d3.message.offset).toBe(1);
  });
});

describe("partitioned topic: ordering, commit, lag", () => {
  it("keeps one in-flight message per partition and commits in order", () => {
    const t = createPartitionedTopic(spec({ partitions: 1, groupConsumers: [3] }));
    for (let i = 0; i < 3; i++) appendOk(t, 7, i, i);
    expect(t.lag(0)).toBe(3);
    const d0 = t.poll(0, 0, 10)!;
    expect(d0.message.offset).toBe(0);
    expect(d0.attempt).toBe(1);
    expect(t.poll(0, 0, 10)).toBeNull();
    expect(t.poll(0, 1, 10)).toBeNull();
    t.ack(d0, 11);
    expect(t.committedOffsets(0)).toEqual([1]);
    expect(t.lag(0)).toBe(2);
    const d1 = t.poll(0, 0, 12)!;
    expect(d1.message.offset).toBe(1);
    t.ack(d1, 12);
    const d2 = t.poll(0, 0, 13)!;
    t.ack(d2, 13);
    expect(t.committedOffsets(0)).toEqual([3]);
    expect(t.lag(0)).toBe(0);
    expect(t.counters(0)).toEqual({ delivered: 3, acked: 3, retries: 0, deadLettered: 0, dropped: 0 });
    expect(t.poll(0, 0, 14)).toBeNull();
  });

  it("processes different partitions concurrently", () => {
    const t = createPartitionedTopic(spec({ partitions: 2, groupConsumers: [2] }));
    appendOk(t, keyFor(t, 0), 1);
    appendOk(t, keyFor(t, 1), 2);
    expect(t.poll(0, 0, 0)).not.toBeNull();
    expect(t.poll(0, 1, 0)).not.toBeNull();
  });
});

describe("partitioned topic: backpressure", () => {
  it("rejects with backlog_full when a partition's retained count reaches capacity", () => {
    const t = createPartitionedTopic(spec({ partitions: 2, backlogCapacity: 5 }));
    // capacity per partition = ceil(5/2) = 3
    const k = keyFor(t, 0);
    for (let i = 0; i < 3; i++) expect(t.append(k, i, 0).ok).toBe(true);
    const r = t.append(k, 99, 0);
    expect(r).toEqual({ ok: false, reason: "backlog_full" });
    expect(t.rejected()).toBe(1);
    expect(t.published()).toBe(3);
    // other partition unaffected
    expect(t.append(keyFor(t, 1), 100, 0).ok).toBe(true);
    // draining frees space
    const d = t.poll(0, 0, 0)!;
    t.ack(d, 0);
    expect(t.append(k, 101, 0).ok).toBe(true);
  });

  it("caps per-partition capacity at 20000", () => {
    const t = createPartitionedTopic(spec({ partitions: 1, groupConsumers: [1], backlogCapacity: 1_000_000 }));
    let ok = 0;
    for (let i = 0; i < 20_010; i++) if (t.append(1, i, 0).ok) ok++;
    expect(ok).toBe(20_000);
    expect(t.rejected()).toBe(10);
  });
});

describe("partitioned topic: retries", () => {
  it("backs off exponentially and re-delivers to the same consumer", () => {
    const t = createPartitionedTopic(spec({ partitions: 2, groupConsumers: [2], retryBackoffMs: 10 }));
    appendOk(t, keyFor(t, 1), 1);
    const d1 = t.poll(0, 1, 100)!;
    expect(d1.attempt).toBe(1);
    const n1 = t.nack(d1, 100);
    expect(n1).toEqual({ kind: "retry", retryAtUs: 100 + 10_000, attempt: 2 });
    expect(t.nextRetryUs(0)).toBe(10_100);
    expect(t.poll(0, 1, 5_000)).toBeNull();
    expect(t.poll(0, 0, 20_000)).toBeNull();
    const d2 = t.poll(0, 1, 10_100)!;
    expect(d2.attempt).toBe(2);
    expect(d2.message.offset).toBe(0);
    const n2 = t.nack(d2, 10_100);
    expect(n2).toEqual({ kind: "retry", retryAtUs: 10_100 + 20_000, attempt: 3 });
    const d3 = t.poll(0, 1, 30_100)!;
    expect(d3.attempt).toBe(3);
    t.ack(d3, 30_100);
    expect(t.nextRetryUs(0)).toBeNull();
    const c = t.counters(0);
    expect(c.delivered).toBe(3);
    expect(c.retries).toBe(2);
    expect(c.acked).toBe(1);
  });

  it("blocks the partition while a message is retrying (head-of-line)", () => {
    const t = createPartitionedTopic(spec({ partitions: 1, groupConsumers: [1] }));
    appendOk(t, 1, 1);
    appendOk(t, 1, 2);
    const d = t.poll(0, 0, 0)!;
    t.nack(d, 0);
    expect(t.poll(0, 0, 1)).toBeNull();
    const again = t.poll(0, 0, 10_000)!;
    expect(again.message.messageId).toBe(1);
    t.ack(again, 10_000);
    expect(t.poll(0, 0, 10_001)!.message.messageId).toBe(2);
  });

  it("dead-letters after maxRetries and moves past the message", () => {
    const t = createPartitionedTopic(spec({ partitions: 1, groupConsumers: [1], maxRetries: 2, retryBackoffMs: 1 }));
    appendOk(t, 1, 1);
    appendOk(t, 1, 2);
    let now = 0;
    let d = t.poll(0, 0, now)!;
    expect(t.nack(d, now).kind).toBe("retry");
    now += 1_000;
    d = t.poll(0, 0, now)!;
    expect(t.nack(d, now).kind).toBe("retry");
    now += 2_000;
    d = t.poll(0, 0, now)!;
    expect(d.attempt).toBe(3);
    expect(t.nack(d, now)).toEqual({ kind: "dead_letter" });
    expect(t.deadLetterDepth()).toBe(1);
    expect(t.committedOffsets(0)).toEqual([1]);
    expect(t.counters(0)).toMatchObject({ delivered: 3, retries: 2, deadLettered: 1, dropped: 0 });
    const next = t.poll(0, 0, now)!;
    expect(next.message.messageId).toBe(2);
    expect(next.attempt).toBe(1);
  });

  it("drops instead of dead-lettering when deadLetter is false", () => {
    const t = createPartitionedTopic(spec({ partitions: 1, groupConsumers: [1], maxRetries: 0, deadLetter: false }));
    appendOk(t, 1, 1);
    const d = t.poll(0, 0, 0)!;
    expect(t.nack(d, 0)).toEqual({ kind: "dropped" });
    expect(t.deadLetterDepth()).toBe(0);
    expect(t.counters(0)).toMatchObject({ dropped: 1, deadLettered: 0, retries: 0 });
    expect(t.lag(0)).toBe(0);
  });
});

describe("partitioned topic: multiple consumer groups", () => {
  it("delivers every message to each group independently and retains until all commit", () => {
    const t = createPartitionedTopic(spec({ partitions: 1, groupConsumers: [1, 1], backlogCapacity: 2 }));
    expect(t.groupCount).toBe(2);
    appendOk(t, 1, 1);
    appendOk(t, 1, 2);
    expect(t.append(1, 3, 0).ok).toBe(false);

    const a = t.poll(0, 0, 0)!;
    t.ack(a, 0);
    expect(t.backlog()).toEqual([2]); // group 1 has not committed yet
    expect(t.append(1, 3, 0).ok).toBe(false);

    const b = t.poll(1, 0, 0)!;
    expect(b.message.messageId).toBe(1);
    t.ack(b, 0);
    expect(t.backlog()).toEqual([1]);
    expect(t.append(1, 3, 0).ok).toBe(true);

    expect(t.lag(0)).toBe(2);
    expect(t.lag(1)).toBe(2);
    expect(t.poll(0, 0, 1)!.message.messageId).toBe(2);
    expect(t.poll(1, 0, 1)!.message.messageId).toBe(2);
  });

  it("keeps long runs bounded in memory-visible backlog", () => {
    const t = createPartitionedTopic(spec({ partitions: 1, groupConsumers: [1], backlogCapacity: 10 }));
    for (let i = 0; i < 5000; i++) {
      appendOk(t, 1, i, i);
      const d = t.poll(0, 0, i)!;
      expect(d.message.offset).toBe(i);
      t.ack(d, i);
    }
    expect(t.backlog()).toEqual([0]);
    expect(t.endOffsets()).toEqual([5000]);
    expect(t.rejected()).toBe(0);
  });
});

describe("work queue", () => {
  const qspec = (over: Partial<MessageChannelSpec> = {}) =>
    spec({ partitions: 9, groupConsumers: [2], backlogCapacity: 50, ...over });

  it("treats partitions as 1 with assignment [0]", () => {
    const q = createWorkQueue(qspec());
    expect(q.partitions).toBe(1);
    expect(q.groupCount).toBe(1);
    expect(q.partitionFor(12345)).toBe(0);
    expect(q.assignment(0)).toEqual([0]);
    expect(q.consumers(0)).toBe(2);
  });

  it("is FIFO with up to `consumers` in flight, any consumer taking the head", () => {
    const q = createWorkQueue(qspec());
    for (let i = 0; i < 4; i++) q.append(i, 10 + i, 0);
    const a = q.poll(0, 1, 0)!;
    const b = q.poll(0, 0, 0)!;
    expect(a.message.messageId).toBe(10);
    expect(b.message.messageId).toBe(11);
    expect(q.poll(0, 0, 0)).toBeNull(); // both slots busy
    // out-of-order ack: committed prefix only advances contiguously
    q.ack(b, 1);
    expect(q.committedOffsets(0)).toEqual([0]);
    expect(q.lag(0)).toBe(4);
    q.ack(a, 1);
    expect(q.committedOffsets(0)).toEqual([2]);
    expect(q.lag(0)).toBe(2);
    expect(q.poll(0, 1, 2)!.message.messageId).toBe(12);
  });

  it("re-queues a retried message without blocking other messages", () => {
    const q = createWorkQueue(qspec({ retryBackoffMs: 10 }));
    q.append(1, 1, 0);
    q.append(2, 2, 0);
    const d1 = q.poll(0, 0, 0)!;
    const r = q.nack(d1, 0);
    expect(r).toEqual({ kind: "retry", retryAtUs: 10_000, attempt: 2 });
    expect(q.nextRetryUs(0)).toBe(10_000);
    const d2 = q.poll(0, 0, 100)!;
    expect(d2.message.messageId).toBe(2); // passes the retrying message
    q.ack(d2, 100);
    expect(q.committedOffsets(0)).toEqual([0]);
    expect(q.poll(0, 0, 5_000)).toBeNull();
    const again = q.poll(0, 1, 10_000)!;
    expect(again.message.messageId).toBe(1);
    expect(again.attempt).toBe(2);
    q.ack(again, 10_000);
    expect(q.committedOffsets(0)).toEqual([2]);
    expect(q.lag(0)).toBe(0);
    expect(q.nextRetryUs(0)).toBeNull();
  });

  it("dead-letters after maxRetries and drops when deadLetter is false", () => {
    for (const dl of [true, false]) {
      const q = createWorkQueue(qspec({ maxRetries: 1, retryBackoffMs: 1, deadLetter: dl }));
      q.append(1, 1, 0);
      let d = q.poll(0, 0, 0)!;
      expect(q.nack(d, 0).kind).toBe("retry");
      d = q.poll(0, 0, 1_000)!;
      expect(d.attempt).toBe(2);
      expect(q.nack(d, 1_000).kind).toBe(dl ? "dead_letter" : "dropped");
      expect(q.deadLetterDepth()).toBe(dl ? 1 : 0);
      expect(q.counters(0)).toMatchObject({
        delivered: 2,
        retries: 1,
        deadLettered: dl ? 1 : 0,
        dropped: dl ? 0 : 1,
      });
      expect(q.lag(0)).toBe(0);
      expect(q.backlog()).toEqual([0]);
    }
  });

  it("rejects with backlog_full at capacity and frees space on resolution", () => {
    const q = createWorkQueue(qspec({ backlogCapacity: 2 }));
    expect(q.append(1, 1, 0).ok).toBe(true);
    expect(q.append(1, 2, 0).ok).toBe(true);
    expect(q.append(1, 3, 0)).toEqual({ ok: false, reason: "backlog_full" });
    expect(q.rejected()).toBe(1);
    q.ack(q.poll(0, 0, 0)!, 0);
    expect(q.append(1, 3, 0).ok).toBe(true);
    expect(q.published()).toBe(3);
  });
});

describe("determinism", () => {
  it("same operation sequence yields identical results", () => {
    const run = () => {
      const t = createPartitionedTopic(spec({ partitions: 3, groupConsumers: [2, 1], maxRetries: 1, retryBackoffMs: 2 }));
      const log: unknown[] = [];
      for (let i = 0; i < 60; i++) {
        log.push(t.append(i * 7, i, i * 100));
        for (let g = 0; g < 2; g++) {
          for (let c = 0; c < t.consumers(g); c++) {
            const d = t.poll(g, c, i * 100 + 50);
            log.push(d);
            if (d) log.push((i + g + c) % 3 === 0 ? t.nack(d, i * 100 + 60) : t.ack(d, i * 100 + 60));
          }
        }
      }
      log.push(t.backlog(), t.committedOffsets(0), t.committedOffsets(1), t.counters(0), t.counters(1));
      return JSON.stringify(log);
    };
    expect(run()).toBe(run());
  });
});
