/**
 * Phase 13 - deterministic messaging primitives (Agent B).
 *
 * Pure TypeScript, integer microsecond times, no randomness, no clocks.
 * - createPartitionedTopic: Kafka-like log with consumer groups.
 * - createWorkQueue: point-to-point queue with competing consumers.
 * - retryDelayUs: exponential backoff.
 *
 * Memory is bounded: fully committed messages are dropped from storage and
 * retained messages per partition never exceed FLOW_LIMITS.maxMessagesPerPartition.
 */

import type {
  AppendResult,
  CreatePartitionedTopic,
  CreateWorkQueue,
  Delivery,
  LogMessage,
  MessageChannel,
  MessageChannelSpec,
  NackResult,
  RetryDelayUs,
} from "./flowModelContracts";
import { FLOW_LIMITS } from "./flowTypes";

const MAX_RETRY_DELAY_US = 60_000_000;
const COMPACT_MIN_HEAD = 1024;

export const retryDelayUs: RetryDelayUs = (retryBackoffMs, retryNumber) => {
  const n = Math.max(1, Math.floor(retryNumber));
  const exp = Math.min(n - 1, 40);
  return Math.min(MAX_RETRY_DELAY_US, Math.round(retryBackoffMs * 1000 * Math.pow(2, exp)));
};

function hashKey(key: number): number {
  let h = Math.imul((key | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

interface Counters {
  delivered: number;
  acked: number;
  retries: number;
  deadLettered: number;
  dropped: number;
}

function freshCounters(): Counters {
  return { delivered: 0, acked: 0, retries: 0, deadLettered: 0, dropped: 0 };
}

/** Append-only log storage with a trimmed head. Offsets start at 0. */
class PartitionLog {
  private items: LogMessage[] = [];
  private head = 0;
  /** Offset of items[head]. */
  startOffset = 0;
  end = 0;

  push(m: LogMessage): void {
    this.items.push(m);
    this.end++;
  }

  get(offset: number): LogMessage | undefined {
    if (offset < this.startOffset || offset >= this.end) return undefined;
    return this.items[this.head + (offset - this.startOffset)];
  }

  retained(): number {
    return this.end - this.startOffset;
  }

  trimTo(offset: number): void {
    const target = Math.min(offset, this.end);
    if (target <= this.startOffset) return;
    this.head += target - this.startOffset;
    this.startOffset = target;
    if (this.head >= COMPACT_MIN_HEAD && this.head * 2 >= this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
  }
}

function normalizeSpec(spec: MessageChannelSpec) {
  return {
    maxRetries: Math.max(0, Math.floor(spec.maxRetries)),
    backoffMs: spec.retryBackoffMs,
    deadLetter: spec.deadLetter,
  };
}

// ---------------------------------------------------------------------------
// Partitioned topic
// ---------------------------------------------------------------------------

interface BrokerGroup {
  consumers: number;
  assign: number[];
  /** Per consumer: its assigned partitions (ascending). */
  parts: number[][];
  /** Per consumer: index into parts of the last partition served (-1 = none). */
  last: number[];
  committed: number[];
  inflight: boolean[];
  attempt: number[];
  retryAt: (number | null)[];
  counters: Counters;
}

export const createPartitionedTopic: CreatePartitionedTopic = (spec) => {
  const P = Math.max(1, Math.floor(spec.partitions));
  const { maxRetries, backoffMs, deadLetter } = normalizeSpec(spec);
  const capacity = Math.min(
    Math.ceil(Math.max(0, spec.backlogCapacity) / P),
    FLOW_LIMITS.maxMessagesPerPartition,
  );
  const logs: PartitionLog[] = Array.from({ length: P }, () => new PartitionLog());
  const groups: BrokerGroup[] = spec.groupConsumers.map((c) => {
    const consumers = Math.max(1, Math.floor(c));
    const active = Math.min(consumers, P);
    const assign: number[] = [];
    const parts: number[][] = Array.from({ length: consumers }, () => []);
    for (let p = 0; p < P; p++) {
      const owner = p % active;
      assign.push(owner);
      parts[owner]!.push(p);
    }
    return {
      consumers,
      assign,
      parts,
      last: new Array<number>(consumers).fill(-1),
      committed: new Array<number>(P).fill(0),
      inflight: new Array<boolean>(P).fill(false),
      attempt: new Array<number>(P).fill(1),
      retryAt: new Array<number | null>(P).fill(null),
      counters: freshCounters(),
    };
  });
  let published = 0;
  let rejected = 0;
  let deadLetters = 0;

  const trim = (p: number): void => {
    if (groups.length === 0) return;
    let min = Infinity;
    for (const g of groups) if (g.committed[p]! < min) min = g.committed[p]!;
    logs[p]!.trimTo(min);
  };

  const commit = (g: BrokerGroup, p: number): void => {
    g.committed[p] = g.committed[p]! + 1;
    g.inflight[p] = false;
    g.attempt[p] = 1;
    g.retryAt[p] = null;
    trim(p);
  };

  const channel: MessageChannel = {
    partitions: P,
    groupCount: groups.length,
    partitionFor: (key) => hashKey(key) % P,
    append(key, messageId, nowUs): AppendResult {
      const p = hashKey(key) % P;
      const log = logs[p]!;
      if (log.retained() >= capacity) {
        rejected++;
        return { ok: false, reason: "backlog_full" };
      }
      const message: LogMessage = { messageId, partition: p, offset: log.end, publishedUs: nowUs };
      log.push(message);
      published++;
      return { ok: true, message };
    },
    poll(groupIndex, consumer, nowUs): Delivery | null {
      const g = groups[groupIndex];
      if (!g || consumer < 0 || consumer >= g.consumers) return null;
      const mine = g.parts[consumer]!;
      const n = mine.length;
      for (let i = 1; i <= n; i++) {
        const idx = (g.last[consumer]! + i + n) % n;
        const p = mine[idx]!;
        if (g.inflight[p]) continue;
        const off = g.committed[p]!;
        if (off >= logs[p]!.end) continue;
        const retryAt = g.retryAt[p] ?? null;
        if (retryAt !== null && nowUs < retryAt) continue;
        const message = logs[p]!.get(off);
        if (!message) continue;
        g.inflight[p] = true;
        g.last[consumer] = idx;
        g.counters.delivered++;
        return { message, groupIndex, consumer, attempt: g.attempt[p]! };
      }
      return null;
    },
    ack(delivery) {
      const g = groups[delivery.groupIndex];
      const p = delivery.message.partition;
      if (!g || !g.inflight[p] || g.committed[p] !== delivery.message.offset) return;
      g.counters.acked++;
      commit(g, p);
    },
    nack(delivery, nowUs): NackResult {
      const g = groups[delivery.groupIndex];
      const p = delivery.message.partition;
      if (!g || !g.inflight[p] || g.committed[p] !== delivery.message.offset) {
        return { kind: "dropped" };
      }
      if (delivery.attempt <= maxRetries) {
        const retryAtUs = nowUs + retryDelayUs(backoffMs, delivery.attempt);
        g.inflight[p] = false;
        g.attempt[p] = delivery.attempt + 1;
        g.retryAt[p] = retryAtUs;
        g.counters.retries++;
        return { kind: "retry", retryAtUs, attempt: delivery.attempt + 1 };
      }
      commit(g, p);
      if (deadLetter) {
        g.counters.deadLettered++;
        deadLetters++;
        return { kind: "dead_letter" };
      }
      g.counters.dropped++;
      return { kind: "dropped" };
    },
    consumers: (gi) => groups[gi]?.consumers ?? 0,
    assignment: (gi) => groups[gi]?.assign ?? [],
    committedOffsets: (gi) => (groups[gi] ? groups[gi].committed.slice() : []),
    endOffsets: () => logs.map((l) => l.end),
    lag(gi) {
      const g = groups[gi];
      if (!g) return 0;
      let sum = 0;
      for (let p = 0; p < P; p++) sum += logs[p]!.end - g.committed[p]!;
      return sum;
    },
    backlog: () => logs.map((l) => l.retained()),
    nextRetryUs(gi) {
      const g = groups[gi];
      if (!g) return null;
      let best: number | null = null;
      for (let p = 0; p < P; p++) {
        const r = g.retryAt[p] ?? null;
        if (r !== null && (best === null || r < best)) best = r;
      }
      return best;
    },
    counters: (gi) => ({ ...(groups[gi]?.counters ?? freshCounters()) }),
    published: () => published,
    rejected: () => rejected,
    deadLetterDepth: () => deadLetters,
  };
  return channel;
};

// ---------------------------------------------------------------------------
// Work queue
// ---------------------------------------------------------------------------

interface PendingRetry {
  readonly offset: number;
  readonly retryAtUs: number;
  readonly attempt: number;
}

export const createWorkQueue: CreateWorkQueue = (spec) => {
  const { maxRetries, backoffMs, deadLetter } = normalizeSpec(spec);
  const consumers = Math.max(1, Math.floor(spec.groupConsumers[0] ?? 1));
  const capacity = Math.min(
    Math.max(0, Math.floor(spec.backlogCapacity)),
    FLOW_LIMITS.maxMessagesPerPartition,
  );
  const log = new PartitionLog();
  const counters = freshCounters();
  /** Contiguous prefix of finally-resolved offsets. */
  let committed = 0;
  /** Resolved offsets beyond the committed prefix. */
  const resolved = new Set<number>();
  /** Next never-delivered offset. */
  let nextNew = 0;
  /** Pending retries sorted by (retryAtUs, offset). */
  const retries: PendingRetry[] = [];
  /** offset -> attempt for in-flight messages. */
  const inflight = new Map<number, number>();
  let published = 0;
  let rejected = 0;
  let deadLetters = 0;

  const resolve = (offset: number): void => {
    resolved.add(offset);
    while (resolved.has(committed)) {
      resolved.delete(committed);
      committed++;
    }
    log.trimTo(committed);
  };

  const insertRetry = (r: PendingRetry): void => {
    let i = retries.length;
    while (
      i > 0 &&
      (retries[i - 1]!.retryAtUs > r.retryAtUs ||
        (retries[i - 1]!.retryAtUs === r.retryAtUs && retries[i - 1]!.offset > r.offset))
    ) {
      i--;
    }
    retries.splice(i, 0, r);
  };

  const channel: MessageChannel = {
    partitions: 1,
    groupCount: 1,
    partitionFor: () => 0,
    append(_key, messageId, nowUs): AppendResult {
      if (log.retained() >= capacity) {
        rejected++;
        return { ok: false, reason: "backlog_full" };
      }
      const message: LogMessage = { messageId, partition: 0, offset: log.end, publishedUs: nowUs };
      log.push(message);
      published++;
      return { ok: true, message };
    },
    poll(groupIndex, consumer, nowUs): Delivery | null {
      if (groupIndex !== 0 || consumer < 0 || consumer >= consumers) return null;
      if (inflight.size >= consumers) return null;
      let offset: number;
      let attempt: number;
      if (retries.length > 0 && retries[0]!.retryAtUs <= nowUs) {
        const r = retries.shift() as PendingRetry;
        offset = r.offset;
        attempt = r.attempt;
      } else if (nextNew < log.end) {
        offset = nextNew++;
        attempt = 1;
      } else {
        return null;
      }
      const message = log.get(offset);
      if (!message) return null;
      inflight.set(offset, attempt);
      counters.delivered++;
      return { message, groupIndex: 0, consumer, attempt };
    },
    ack(delivery) {
      const off = delivery.message.offset;
      if (!inflight.has(off)) return;
      inflight.delete(off);
      counters.acked++;
      resolve(off);
    },
    nack(delivery, nowUs): NackResult {
      const off = delivery.message.offset;
      if (!inflight.has(off)) return { kind: "dropped" };
      inflight.delete(off);
      if (delivery.attempt <= maxRetries) {
        const retryAtUs = nowUs + retryDelayUs(backoffMs, delivery.attempt);
        insertRetry({ offset: off, retryAtUs, attempt: delivery.attempt + 1 });
        counters.retries++;
        return { kind: "retry", retryAtUs, attempt: delivery.attempt + 1 };
      }
      resolve(off);
      if (deadLetter) {
        counters.deadLettered++;
        deadLetters++;
        return { kind: "dead_letter" };
      }
      counters.dropped++;
      return { kind: "dropped" };
    },
    consumers: (gi) => (gi === 0 ? consumers : 0),
    assignment: () => [0],
    committedOffsets: () => [committed],
    endOffsets: () => [log.end],
    lag: (gi) => (gi === 0 ? log.end - committed : 0),
    backlog: () => [log.retained()],
    nextRetryUs: (gi) => (gi === 0 && retries.length > 0 ? retries[0]!.retryAtUs : null),
    counters: () => ({ ...counters }),
    published: () => published,
    rejected: () => rejected,
    deadLetterDepth: () => deadLetters,
  };
  return channel;
};
