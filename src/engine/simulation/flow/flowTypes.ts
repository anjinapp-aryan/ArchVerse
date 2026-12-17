/**
 * Phase 13 — Flow simulation contracts (versioned).
 *
 * The flow model is the graph-execution mode of the canonical simulation
 * package. It executes an engine-neutral ExecutionGraph as a deterministic
 * discrete-event simulation (integer microsecond clock, (timeUs, seq) total
 * order, seeded PRNG from ../prng). Pure TypeScript: no UI, timers, wall clock
 * or Math.random.
 *
 * Phase 11 scenes/labs keep using SimulationEngine (fixed 50 ms tick); this
 * module never changes that engine. See PHASE_13_ARCHITECTURE_DECISIONS.md.
 */

export const FLOW_ENGINE_VERSION = "flow-1.0.0" as const;
export type FlowEngineVersion = typeof FLOW_ENGINE_VERSION;

/** Hard execution bounds (all enforced by the engine). */
export const FLOW_LIMITS = Object.freeze({
  maxNodes: 60,
  maxEdges: 120,
  /** Simulated duration cap. */
  maxDurationMs: 120_000,
  /** Total processed events before the run is truncated (status "truncated"). */
  maxEvents: 3_000_000,
  /** Max synchronous call depth (client hop = depth 1). */
  maxCallDepth: 24,
  /** Max async hops a message chain may take (publish -> consume -> publish ...). */
  maxAsyncHops: 6,
  /** Concurrent live request contexts; new arrivals beyond this are rejected ("overload"). */
  maxLiveRequests: 50_000,
  /** Retained full request traces. */
  maxTraces: 40,
  /** Spans retained per trace. */
  maxSpansPerTrace: 120,
  /** Hard cap on messages retained per partition / work queue regardless of configured capacity. */
  maxMessagesPerPartition: 20_000,
  /** Time-series bucket count cap (duration / bucketMs). */
  maxBuckets: 480,
});

// ---------------------------------------------------------------------------
// Execution graph (compiled from a Workbench ArchitectureDocument)
// ---------------------------------------------------------------------------

/**
 * Behaviour class of a node in the flow engine.
 * - client: traffic source (exactly one per graph).
 * - server: generic request processor (gateway, LB, DNS, discovery, service, worker).
 * - cache: read-through cache (hit returns, miss forwards downstream and fills).
 * - database: single primary (reads + writes); replicates writes along replication edges.
 * - replica-set: primary pool (writes) + N replica pools (reads) with replication lag.
 * - shard-ring: N shard pools, key-hashed.
 * - broker: Kafka-like partitioned log with consumer groups (one group per consumer edge).
 * - queue: point-to-point work queue with competing consumers.
 */
export type FlowNodeBehavior =
  | "client"
  | "server"
  | "cache"
  | "database"
  | "replica-set"
  | "shard-ring"
  | "broker"
  | "queue";

/**
 * How a node dispatches to its eligible synchronous downstream edges
 * (after condition filtering). Ignored for broker/queue (consumer edges) and
 * for replication edges.
 * - fanout: call all eligible edges in parallel; join waits for all required.
 * - sequential: call eligible edges one after another in edge order.
 * - weighted: call exactly one, chosen by deterministic smooth weighted round-robin.
 * - first: call all in parallel; first success wins; fails only if all fail.
 */
export type FlowRoutingPolicy = "fanout" | "sequential" | "weighted" | "first";

/** Request operation used by conditional routing, caches and databases. */
export type FlowOperation = "read" | "write";
export type FlowEdgeCondition = "always" | "read" | "write";

/**
 * Edge semantics (derived from endpoint behaviours by the compiler):
 * - sync: request/response call; caller waits (subject to join policy/timeouts).
 * - publish: sync call into a broker/queue; response = ack after append (never waits for consumers).
 * - consume: async delivery broker/queue -> consumer node; never blocks the producer.
 * - replication: async write propagation storage -> storage; writes only, never blocks.
 */
export type FlowEdgeMode = "sync" | "publish" | "consume" | "replication";

export interface FlowCacheSpec {
  /** Entries (LRU). 0 disables caching (pass-through). */
  readonly capacity: number;
  /** Entry TTL; 0 = never expires. */
  readonly ttlMs: number;
}

export interface FlowMessagingSpec {
  /** Broker: partitions. Queue: always 1. */
  readonly partitions: number;
  /** Broker: consumer instances per consumer group. Queue: competing consumers. */
  readonly consumersPerGroup: number;
  /** Total backlog capacity (broker: split evenly across partitions, ceil). Appends beyond are rejected. */
  readonly backlogCapacity: number;
  readonly maxRetries: number;
  /** Retry delay base; attempt n waits retryBackoffMs * 2^(n-1). */
  readonly retryBackoffMs: number;
  /** When true, messages that exhaust retries go to a dead-letter queue; otherwise they are dropped. */
  readonly deadLetter: boolean;
}

export interface FlowStorageSpec {
  /** replica-set: replica count. shard-ring: shard count. database: 1. */
  readonly partitions: number;
  /** replica-set / replication targets: base primary -> replica delay. */
  readonly replicationLagMs: number;
}

export interface FlowNodeSpec {
  readonly id: string;
  readonly label: string;
  /** Source component kind (e.g. "ServiceNode"); informational for telemetry/intelligence. */
  readonly kind: string;
  readonly behavior: FlowNodeBehavior;
  /** Mean service time per request at this node (ms). Writes at storage cost 1.5x. */
  readonly serviceMs: number;
  /**
   * Parallel service slots. For server: concurrency x instances.
   * For replica-set/shard-ring: PER replica/shard pool. For cache: concurrency x shards.
   * For broker/queue: publish-side concurrency (appends).
   */
  readonly concurrency: number;
  /** Waiting room per pool; beyond this arrivals are rejected ("queue_full"). */
  readonly queueCapacity: number;
  /** Independent identical instances (redundancy, for SPOF analysis). */
  readonly instances: number;
  /** Probability (0..1) a completed service fails (application error). */
  readonly errorRate: number;
  readonly routing: FlowRoutingPolicy;
  /** Timeout applied to every outgoing sync/publish call of this node (e.g. API gateway). */
  readonly callTimeoutMs?: number;
  readonly cache?: FlowCacheSpec;
  readonly messaging?: FlowMessagingSpec;
  readonly storage?: FlowStorageSpec;
}

export interface FlowEdgeSpec {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly mode: FlowEdgeMode;
  /** One-way transit latency (ms); responses pay it again on the way back. */
  readonly latencyMs: number;
  /** Weighted routing weight (>= 1). */
  readonly weight: number;
  readonly condition: FlowEdgeCondition;
  /** Optional branch: failure/timeout degrades but does not fail the join. */
  readonly optional: boolean;
  /** Per-call timeout; overrides the source node's callTimeoutMs. */
  readonly timeoutMs?: number;
}

export interface ExecutionGraph {
  readonly id: string;
  /** Nodes in deterministic (document) order. Exactly one has behavior "client". */
  readonly nodes: readonly FlowNodeSpec[];
  /** Edges in deterministic (document) order. */
  readonly edges: readonly FlowEdgeSpec[];
}

// ---------------------------------------------------------------------------
// Workload, faults and run options
// ---------------------------------------------------------------------------

export interface FlowWorkload {
  /** Mean client arrival rate. */
  readonly rps: number;
  readonly durationMs: number;
  readonly seed: number;
  /** Fraction of requests that are reads (0..1). */
  readonly readRatio: number;
  /** Distinct keys requested. */
  readonly keySpace: number;
  /** Zipf exponent for key popularity (0 = uniform). */
  readonly zipfSkew: number;
  /** poisson: exponential inter-arrivals; uniform: fixed interval. */
  readonly arrival: "poisson" | "uniform";
}

export const DEFAULT_FLOW_WORKLOAD: FlowWorkload = Object.freeze({
  rps: 20,
  durationMs: 30_000,
  seed: 1337,
  readRatio: 0.8,
  keySpace: 20_000,
  zipfSkew: 0.9,
  arrival: "poisson",
});

export type FlowFault =
  | {
      readonly id: string;
      readonly kind: "kill-node";
      readonly targetId: string;
      readonly startMs: number;
      readonly durationMs: number;
    }
  | {
      readonly id: string;
      readonly kind: "latency";
      readonly targetId: string;
      readonly startMs: number;
      readonly durationMs: number;
      /** Service-time multiplier while active (> 1). */
      readonly multiplier: number;
    }
  | {
      readonly id: string;
      readonly kind: "sever-edge";
      readonly targetId: string;
      readonly startMs: number;
      readonly durationMs: number;
    }
  | {
      readonly id: string;
      readonly kind: "traffic-spike";
      readonly startMs: number;
      readonly durationMs: number;
      /** Arrival-rate multiplier while active. */
      readonly multiplier: number;
    }
  | {
      readonly id: string;
      readonly kind: "cache-flush";
      readonly targetId: string;
      /** Instant: all entries of the target cache are dropped at startMs. */
      readonly startMs: number;
    };

export type FlowFaultKind = FlowFault["kind"];

export interface FlowRunOptions {
  /** Telemetry bucket width (default 500 ms). */
  readonly bucketMs?: number;
  /** Stop processing at this simulated time (prefix run; default = workload.durationMs). */
  readonly untilMs?: number;
  /** Override FLOW_LIMITS.maxEvents (tests). */
  readonly maxEvents?: number;
  /** Keep every k-th request as a trace (default chosen so up to maxTraces are spread over the run). */
  readonly traceEvery?: number;
}

// ---------------------------------------------------------------------------
// Runtime state contracts (engine internal, exported for tests / traces)
// ---------------------------------------------------------------------------

/** Why a call/request/message failed. */
export type FlowFailureReason =
  | "queue_full"
  | "node_down"
  | "edge_severed"
  | "timeout"
  | "app_error"
  | "downstream_failure"
  | "overload"
  | "max_depth"
  | "backlog_full";

export type SpanOutcome = "ok" | "failed" | "timeout" | "abandoned";

/** One call of one node in a request (a node visit). */
export interface FlowSpan {
  readonly spanId: number;
  readonly parentSpanId: number | null;
  readonly nodeId: string;
  /** Edge that delivered this call (null for the client root). */
  readonly edgeId: string | null;
  readonly mode: FlowEdgeMode | "root";
  readonly depth: number;
  /** Simulated ms at which the call left the caller. */
  readonly sentMs: number;
  readonly arrivedMs: number | null;
  readonly serviceStartMs: number | null;
  readonly serviceEndMs: number | null;
  /** When the caller observed the result (response arrival / timeout). */
  readonly settledMs: number | null;
  readonly outcome: SpanOutcome | "pending";
  readonly failure?: FlowFailureReason;
  /** cache spans: hit/miss. */
  readonly cache?: "hit" | "miss" | "bypass";
  /** replica-set/shard-ring: which replica/shard pool served it (0-based; -1 = primary). */
  readonly pool?: number;
  /** replica reads only: whether the data read was stale. */
  readonly staleRead?: boolean;
  /** Join policy applied to this span's children. */
  readonly routing?: FlowRoutingPolicy;
  /** Children that were optional and failed (degraded join). */
  readonly degraded?: boolean;
}

export interface RequestTrace {
  readonly requestId: number;
  readonly operation: FlowOperation;
  readonly key: number;
  readonly startMs: number;
  readonly endMs: number | null;
  readonly outcome: "ok" | "failed" | "pending";
  readonly failure?: FlowFailureReason;
  /** Synchronous spans in creation order (root first). */
  readonly spans: readonly FlowSpan[];
  /** Messages spawned by this request (async; never block the request). */
  readonly messages: readonly MessageTrace[];
  readonly truncatedSpans: boolean;
}

export interface MessageTrace {
  readonly messageId: number;
  readonly brokerId: string;
  /** Consumer edge (one copy per consumer group for brokers). */
  readonly edgeId: string;
  readonly partition: number;
  readonly offset: number;
  readonly publishedMs: number;
  readonly attempts: number;
  readonly completedMs: number | null;
  readonly outcome: "acked" | "dead_letter" | "dropped" | "pending";
}

// ---------------------------------------------------------------------------
// Telemetry (output). Unavailable values are `null`, never fabricated zeros.
// ---------------------------------------------------------------------------

export interface LatencySummary {
  readonly count: number;
  readonly meanMs: number | null;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  readonly p99Ms: number | null;
  readonly maxMs: number | null;
}

export interface ArchitectureTelemetry {
  readonly offeredRequests: number;
  readonly completedRequests: number;
  readonly failedRequests: number;
  /** Requests still in flight at the end of the window/run. */
  readonly inFlight: number;
  readonly offeredRps: number;
  /** Successful completions per second. */
  readonly throughputRps: number;
  /** failed / (completed + failed) * 100; null when nothing settled. */
  readonly errorPct: number | null;
  /** End-to-end latency of successful requests. */
  readonly latency: LatencySummary;
  readonly failuresByReason: Readonly<Partial<Record<FlowFailureReason, number>>>;
  /** Highest component utilization (0..1) and its id; null when none modeled. */
  readonly peakUtilization: { readonly nodeId: string; readonly value: number } | null;
}

export interface CacheTelemetry {
  readonly lookups: number;
  readonly hits: number;
  readonly misses: number;
  /** hits / lookups * 100; null when no lookups. */
  readonly hitRatePct: number | null;
  readonly evictions: number;
  readonly expirations: number;
  readonly invalidations: number;
  readonly flushes: number;
  readonly entries: number;
  readonly capacity: number;
  /** entries / capacity * 100; null when capacity is 0. */
  readonly fillPct: number | null;
  /** Downstream calls avoided by hits. */
  readonly backendRequestsAvoided: number;
}

export interface StoragePoolTelemetry {
  /** -1 = primary, 0.. = replica/shard index. */
  readonly pool: number;
  readonly role: "primary" | "replica" | "shard";
  readonly requests: number;
  readonly utilization: number;
  readonly queueDepth: number;
}

export interface DatabaseTelemetry {
  readonly reads: number;
  readonly writes: number;
  readonly readLatency: LatencySummary;
  readonly writeLatency: LatencySummary;
  /** Connection-pool utilization (busy slots / slots, time-averaged, 0..1), over all pools. */
  readonly poolUtilization: number;
  /** Requests rejected because the connection pool and its wait queue were full. */
  readonly poolRejections: number;
  readonly pools: readonly StoragePoolTelemetry[];
  /** null when the node has no replicas / replication targets (not modeled). */
  readonly replication: {
    readonly configuredLagMs: number;
    /** Writes committed on the primary not yet applied on every replica (at window end). */
    readonly backlog: number;
    /** Observed apply delay (commit -> applied) of writes applied in the window. */
    readonly observedLag: LatencySummary;
    readonly replicaReads: number;
    readonly staleReads: number;
    /** staleReads / replicaReads * 100; null when no replica reads. */
    readonly staleReadPct: number | null;
  } | null;
}

export interface PartitionTelemetry {
  readonly partition: number;
  /** Next offset to be written (log end). */
  readonly endOffset: number;
  readonly backlog: number;
}

export interface ConsumerGroupTelemetry {
  /** Consumer edge id (group = one subscribing node). */
  readonly edgeId: string;
  readonly consumerNodeId: string;
  readonly consumers: number;
  /** Consumers with at least one assigned partition. */
  readonly activeConsumers: number;
  /** partition -> consumer index. */
  readonly assignment: readonly number[];
  /** Committed (acked) offset per partition. */
  readonly committedOffsets: readonly number[];
  /** Sum over partitions of endOffset - committedOffset. */
  readonly lag: number;
  readonly delivered: number;
  readonly acked: number;
  readonly retries: number;
  readonly deadLettered: number;
  readonly dropped: number;
  /** Busy consumers / consumers (time-averaged 0..1). */
  readonly utilization: number;
  /** Publish -> ack latency for acked messages. */
  readonly endToEnd: LatencySummary;
}

export interface MessagingTelemetry {
  readonly published: number;
  /** Appends rejected (backlog_full / node_down) — this is the backpressure signal. */
  readonly rejected: number;
  readonly backlog: number;
  readonly backlogCapacity: number;
  readonly partitions: readonly PartitionTelemetry[];
  readonly groups: readonly ConsumerGroupTelemetry[];
  readonly deadLetterDepth: number;
}

export interface ComponentTelemetry {
  readonly nodeId: string;
  readonly kind: string;
  readonly behavior: FlowNodeBehavior;
  readonly arrivals: number;
  readonly completed: number;
  readonly failed: number;
  readonly failuresByReason: Readonly<Partial<Record<FlowFailureReason, number>>>;
  /** Time-averaged busy slots / slots (0..1). null for the client. */
  readonly utilization: number | null;
  /** Waiting requests at window end (sum over pools). */
  readonly queueDepth: number;
  readonly maxQueueDepth: number;
  readonly queueCapacity: number;
  /** Time-averaged waiting time before service. */
  readonly meanWaitMs: number | null;
  /** Arrival -> response sent (wait + service + downstream). */
  readonly latency: LatencySummary;
  /** Pure service time observed. */
  readonly meanServiceMs: number | null;
  /** Total parallel slots across pools. */
  readonly capacitySlots: number;
  readonly cache: CacheTelemetry | null;
  readonly database: DatabaseTelemetry | null;
  readonly messaging: MessagingTelemetry | null;
  /** Whether the node was down (killed) at window end. */
  readonly down: boolean;
}

export interface EdgeTelemetry {
  readonly edgeId: string;
  readonly mode: FlowEdgeMode;
  /** Calls / messages / replicated writes sent over the edge. */
  readonly sent: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly timeouts: number;
  /** Calls skipped because the edge condition did not match (sync only). */
  readonly skippedByCondition: number;
  /** Caller-observed round trip of settled calls (sync/publish); consume: publish->ack; replication: commit->apply. */
  readonly latency: LatencySummary;
  readonly throughputPerSec: number;
}

export interface FlowWindowTelemetry {
  readonly fromMs: number;
  readonly toMs: number;
  readonly architecture: ArchitectureTelemetry;
  readonly components: Readonly<Record<string, ComponentTelemetry>>;
  readonly edges: Readonly<Record<string, EdgeTelemetry>>;
}

/** Compact per-bucket series for charts (index = bucket). */
export interface FlowSeries {
  readonly bucketMs: number;
  readonly throughputRps: readonly number[];
  readonly offeredRps: readonly number[];
  /** null where no request completed in the bucket. */
  readonly p95Ms: readonly (number | null)[];
  readonly errorPct: readonly (number | null)[];
  readonly utilization: Readonly<Record<string, readonly number[]>>;
  readonly queueDepth: Readonly<Record<string, readonly number[]>>;
  /** Consumer-group lag per consume edge id. */
  readonly consumerLag: Readonly<Record<string, readonly number[]>>;
  /** Cache hit % per cache node (null when no lookups in bucket). */
  readonly cacheHitPct: Readonly<Record<string, readonly (number | null)[]>>;
}

export type FlowRunStatus = "complete" | "truncated";

export interface FlowRunResult {
  readonly engineVersion: FlowEngineVersion;
  readonly graphId: string;
  readonly workload: FlowWorkload;
  readonly faults: readonly FlowFault[];
  readonly status: FlowRunStatus;
  /** Present when truncated: which limit was hit and when. */
  readonly truncation?: { readonly limit: string; readonly atMs: number };
  /** Simulated time actually covered. */
  readonly simulatedMs: number;
  readonly eventCount: number;
  /** Whole-run telemetry. */
  readonly total: FlowWindowTelemetry;
  readonly series: FlowSeries;
  readonly traces: readonly RequestTrace[];
  /** Deterministic fingerprint of the result (hash of totals + series). Equal inputs => equal fingerprint. */
  readonly fingerprint: string;
  /**
   * Opaque bucketed state used by frameAt(); do not read directly.
   * Mergeable counters + histograms per bucket.
   */
  readonly buckets: FlowBucketStore;
}

/** Opaque container; engine-defined. */
export interface FlowBucketStore {
  readonly bucketMs: number;
  readonly count: number;
  readonly data: unknown;
}

// ---------------------------------------------------------------------------
// Engine API (implemented in flowEngine.ts)
// ---------------------------------------------------------------------------

export interface FlowGraphIssue {
  readonly code:
    | "NO_CLIENT"
    | "MULTIPLE_CLIENTS"
    | "UNKNOWN_ENDPOINT"
    | "SYNC_CYCLE"
    | "ASYNC_CYCLE"
    | "UNREACHABLE"
    | "TOO_LARGE"
    | "INVALID_SPEC";
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly nodeIds?: readonly string[];
  readonly edgeIds?: readonly string[];
}

export interface FlowGraphCheck {
  readonly ok: boolean;
  readonly issues: readonly FlowGraphIssue[];
  /** Node ids reachable from the client (sync + async), in BFS order. */
  readonly reachable: readonly string[];
  /** Max sync depth found from the client. */
  readonly maxSyncDepth: number;
}

/**
 * Signatures (implemented by flowEngine.ts / flowGraph.ts):
 *
 *   checkExecutionGraph(graph: ExecutionGraph): FlowGraphCheck
 *   runFlowSimulation(graph, workload, faults?, options?): FlowRunResult   // throws FlowGraphError when !ok
 *   flowWindowAt(result: FlowRunResult, timeMs: number, windowMs?: number): FlowWindowTelemetry
 *       // telemetry over [timeMs - windowMs, timeMs] from buckets; cumulative counters when windowMs = Infinity
 */
export class FlowGraphError extends Error {
  readonly issues: readonly FlowGraphIssue[];
  constructor(issues: readonly FlowGraphIssue[]) {
    super(issues.map((i) => i.message).join(" "));
    this.name = "FlowGraphError";
    this.issues = issues;
  }
}
