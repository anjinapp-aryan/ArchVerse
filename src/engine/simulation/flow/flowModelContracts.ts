/**
 * Phase 13 — contracts between the flow engine (flowEngine.ts) and its
 * component models (flowComponents.ts, flowMessaging.ts).
 *
 * Every model is a small deterministic state machine. Time is an integer
 * microsecond clock (`nowUs`) supplied by the engine; models never read a
 * clock and never draw randomness themselves unless handed a SeededRng.
 * Models are mutable objects owned by exactly one engine run.
 */

import type { SeededRng } from "../prng";

// ---------------------------------------------------------------------------
// flowComponents.ts (Agent C)
// ---------------------------------------------------------------------------

export type AdmitResult = "start" | "queued" | "rejected";

/** Monotonic integrals used for time-weighted metrics. */
export interface PoolIntegrals {
  /** Sum over time of busy slots (slot-microseconds). */
  readonly busySlotUs: number;
  /** Sum over time of waiting items (item-microseconds). */
  readonly waitingItemUs: number;
}

/**
 * A pool of `slots` parallel servers with a FIFO wait queue of `queueCapacity`.
 * Tickets are opaque engine ids (e.g. span ids).
 */
export interface ServerPool {
  readonly slots: number;
  readonly queueCapacity: number;
  /** Admit a ticket at nowUs: start immediately, queue, or reject when the queue is full. */
  admit(ticket: number, nowUs: number): AdmitResult;
  /**
   * Free one busy slot at nowUs. If a ticket is waiting, it takes the slot
   * (FIFO) and is returned so the engine can start its service; else null.
   */
  release(nowUs: number): number | null;
  /** Remove a waiting ticket (e.g. abandoned). Returns true if it was waiting. */
  cancelWaiting(ticket: number, nowUs: number): boolean;
  busy(): number;
  waiting(): number;
  /** Max waiting observed since creation. */
  maxWaiting(): number;
  /** Integrals advanced to nowUs (call is idempotent for the same nowUs). */
  integrals(nowUs: number): PoolIntegrals;
}
export type CreateServerPool = (slots: number, queueCapacity: number) => ServerPool;

export interface CacheCounters {
  readonly lookups: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly expirations: number;
  readonly invalidations: number;
  readonly flushes: number;
  readonly entries: number;
}

/**
 * LRU cache with optional TTL (0 = no expiry). capacity 0 => every lookup is
 * a miss and fill is a no-op. Expired entries are removed lazily on lookup
 * (counted as expiration + miss). Counters are cumulative.
 */
export interface CacheModel {
  readonly capacity: number;
  readonly ttlUs: number;
  lookup(key: number, nowUs: number): "hit" | "miss";
  /** Insert/refresh key (cache-aside fill); evicts LRU when full. */
  fill(key: number, nowUs: number): void;
  /** Remove key (write invalidation). */
  invalidate(key: number): void;
  /** Drop all entries. */
  flush(): void;
  counters(): CacheCounters;
}
export type CreateCacheModel = (capacity: number, ttlMs: number) => CacheModel;

/**
 * Primary -> replica replication with one serialized apply stream shared by
 * all replicas of a node: applyUs = max(commitUs + lagUs, previousApplyUs + applyCostUs).
 * A replica read of key k at nowUs is stale iff the latest committed write of
 * k has applyUs > nowUs.
 */
export interface ReplicationModel {
  readonly lagUs: number;
  readonly applyCostUs: number;
  /** Record a committed write; returns its apply time. */
  commitWrite(key: number, commitUs: number): number;
  isStale(key: number, nowUs: number): boolean;
  /** Writes committed but not yet applied at nowUs. */
  backlog(nowUs: number): number;
  /** Total committed writes. */
  committed(): number;
}
export type CreateReplicationModel = (lagMs: number, applyCostMs: number) => ReplicationModel;

/** Draws keys in [0, keySpace) with Zipf(skew) popularity (key 0 hottest). */
export type CreateKeySampler = (keySpace: number, skew: number, rng: SeededRng) => () => number;

/** Deterministic shard selection: stable integer hash of key modulo shards. */
export type ShardForKey = (key: number, shards: number) => number;

/**
 * Smooth weighted round-robin (nginx algorithm) over `weights` (each >= 1).
 * pick(eligible) chooses among the indices in `eligible` (subset, ascending),
 * deterministic given the call sequence.
 */
export interface WeightedPicker {
  pick(eligible: readonly number[]): number;
}
export type CreateWeightedPicker = (weights: readonly number[]) => WeightedPicker;

// ---------------------------------------------------------------------------
// flowMessaging.ts (Agent B)
// ---------------------------------------------------------------------------

export interface LogMessage {
  readonly messageId: number;
  readonly partition: number;
  readonly offset: number;
  readonly publishedUs: number;
}

export type AppendResult =
  | { readonly ok: true; readonly message: LogMessage }
  | { readonly ok: false; readonly reason: "backlog_full" };

/** A delivery handed to a consumer. attempt starts at 1. */
export interface Delivery {
  readonly message: LogMessage;
  readonly groupIndex: number;
  readonly consumer: number;
  readonly attempt: number;
}

export type NackResult =
  /** Re-deliver to the same consumer at retryAtUs (partition stays blocked for brokers). */
  | { readonly kind: "retry"; readonly retryAtUs: number; readonly attempt: number }
  /** Retries exhausted: message moved to DLQ (or dropped) and the offset is committed. */
  | { readonly kind: "dead_letter" }
  | { readonly kind: "dropped" };

/**
 * Kafka-like topic: `partitions` ordered logs, one consumer group per consume
 * edge. Within a group, partition p is assigned to consumer p % min(consumers, partitions)
 * (consumers beyond the partition count stay idle). A consumer processes
 * one message at a time; a partition has at most one in-flight message per
 * group (ordering), so a retrying message blocks its partition (head-of-line).
 * Messages are retained until every group has committed past them; backlog
 * capacity counts retained messages per partition.
 *
 * Point-to-point queue (createWorkQueue) uses the same interface with
 * partitions = 1, a single group, and NO ordering constraint: up to
 * `consumers` messages are in flight concurrently and a retried message is
 * re-queued (not blocking) and becomes deliverable again at retryAtUs.
 */
export interface MessageChannel {
  readonly partitions: number;
  readonly groupCount: number;
  /** Partition for a key: brokers hash the key; queues always 0. */
  partitionFor(key: number): number;
  append(key: number, messageId: number, nowUs: number): AppendResult;
  /**
   * Next delivery for an idle consumer of a group at nowUs, or null when none
   * is deliverable (empty / blocked / retry not yet due). Marks it in-flight.
   * Deterministic: a consumer scans its assigned partitions round-robin starting
   * after the last partition it served.
   */
  poll(groupIndex: number, consumer: number, nowUs: number): Delivery | null;
  /** Successful processing: commit the offset (contiguous commit semantics). */
  ack(delivery: Delivery, nowUs: number): void;
  /** Failed processing; applies the retry policy. */
  nack(delivery: Delivery, nowUs: number): NackResult;
  /** Consumers in a group. */
  consumers(groupIndex: number): number;
  /** partition -> consumer for the group (-1 never happens; idle consumers simply have none). */
  assignment(groupIndex: number): readonly number[];
  committedOffsets(groupIndex: number): readonly number[];
  endOffsets(): readonly number[];
  /** Sum over partitions of endOffset - committedOffset for the group. */
  lag(groupIndex: number): number;
  /** Retained (not yet committed by all groups) messages per partition. */
  backlog(): readonly number[];
  /** Earliest future time a retry becomes deliverable for the group, or null. */
  nextRetryUs(groupIndex: number): number | null;
  counters(groupIndex: number): {
    readonly delivered: number;
    readonly acked: number;
    readonly retries: number;
    readonly deadLettered: number;
    readonly dropped: number;
  };
  readonly published: () => number;
  readonly rejected: () => number;
  deadLetterDepth(): number;
}

export interface MessageChannelSpec {
  readonly partitions: number;
  /** Consumers per group, one entry per group (consume edge order). */
  readonly groupConsumers: readonly number[];
  readonly backlogCapacity: number;
  readonly maxRetries: number;
  readonly retryBackoffMs: number;
  readonly deadLetter: boolean;
}

export type CreatePartitionedTopic = (spec: MessageChannelSpec) => MessageChannel;
/** groupConsumers must have length 1 for a work queue. */
export type CreateWorkQueue = (spec: MessageChannelSpec) => MessageChannel;
/** Backoff for the n-th retry (n >= 1): retryBackoffMs * 2^(n-1), in microseconds, capped at 60 s. */
export type RetryDelayUs = (retryBackoffMs: number, retryNumber: number) => number;
