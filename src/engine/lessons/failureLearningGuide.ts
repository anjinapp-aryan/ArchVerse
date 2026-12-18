import type { LessonChaosTrigger } from "@/engine/lessons/lessonTypes";
import {
  EMPTY_LAB_INTERVENTIONS,
  type ChaosEvent,
  type LabInterventionSet,
  type ParameterOverride,
} from "@/engine/simulation/labInterventions";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import type { SimulationFrameState } from "@/engine/simulation/simulationTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

export interface FailureLifecycleStage {
  readonly stage:
    | "normal"
    | "injection"
    | "detection"
    | "propagation"
    | "mitigation"
    | "recovery"
    | "outcome";
  readonly label: string;
  readonly summary: string;
}

export interface FailureLearningScenario {
  readonly id: string;
  readonly title: string;
  readonly category: "availability" | "latency" | "caching" | "messaging" | "capacity";
  readonly severity: "critical" | "warning";
  readonly summary: string;
  readonly focusComponentId: string;
  readonly focusConnectionId?: string;
  readonly executable:
    | {
        readonly kind: "preset";
        readonly presetId: ScenarioPresetId;
        readonly beforeTimeMs: number;
        readonly duringTimeMs: number;
        readonly afterTimeMs: number;
      }
    | {
        readonly kind: "chaos";
        readonly trigger: LessonChaosTrigger;
        readonly overrides?: readonly ParameterOverride[];
        readonly beforeTimeMs: number;
        readonly duringTimeMs: number;
        readonly afterTimeMs: number;
      };
  readonly lifecycle: readonly FailureLifecycleStage[];
  readonly diagnosis: {
    readonly rootCause: string;
    readonly observableSymptoms: readonly string[];
    readonly affectedComponents: readonly string[];
    readonly impactOnRequest: string;
    readonly retryBehavior: string;
    readonly timeoutBehavior: string;
    readonly circuitBreakerBehavior: string;
    readonly dataConsistencyImplications: string;
    readonly recoveryBehavior: string;
    readonly remainingRisks: string;
    readonly whatToInvestigate: readonly string[];
    readonly immediateMitigation: string;
    readonly longTermImprovement: string;
    readonly alternativeStrategies: readonly {
      readonly strategy: string;
      readonly tradeOff: string;
    }[];
  };
}

export const FAILURE_LEARNING_SCENARIOS: readonly FailureLearningScenario[] = [
  {
    id: "app-service-unavailable",
    title: "Application Service Unavailable",
    category: "availability",
    severity: "critical",
    summary:
      "User Service goes offline mid-flight, causing active calls to drop until health checks and failover isolate the outage.",
    focusComponentId: "user-service",
    executable: {
      kind: "preset",
      presetId: "node-crash",
      beforeTimeMs: 4_000,
      duringTimeMs: 11_000,
      afterTimeMs: 20_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Load Balancer routes user requests evenly across healthy service instances." },
      { stage: "injection", label: "Failure injection", summary: "Compute / User Service crashes or loses process liveness at 7.0s." },
      { stage: "detection", label: "Detection", summary: "Active health probes (/readyz) and passive 502/503 outlier checks flag the dead node." },
      { stage: "propagation", label: "Propagation", summary: "In-flight requests fail immediately; peer calls and LB queues absorb retries." },
      { stage: "mitigation", label: "Mitigation", summary: "Load Balancer ejects the unhealthy instance and shifts traffic to healthy peers." },
      { stage: "recovery", label: "Recovery", summary: "Service restarts at 15.0s, passes readiness checks, and warms pools." },
      { stage: "outcome", label: "Final outcome", summary: "System stabilizes with zero lingering queue backlog once warm." },
    ],
    diagnosis: {
      rootCause: "Process OOM/crash or unhandled exception terminating an application service instance.",
      observableSymptoms: [
        "Sudden spike in 502/503 errors on the Load Balancer",
        "Zero active workers on the failed node; elevated utilization on surviving peers",
      ],
      affectedComponents: ["user-service", "load-balancer", "api-gateway"],
      impactOnRequest: "Requests bound for the crashed instance fail or wait for failover retry.",
      retryBehavior: "Safe idempotent GET retries with jitter succeed on healthy peers; blind retries without headroom can overload survivors.",
      timeoutBehavior: "Connect/read timeouts must fail fast (<1–2 s) rather than holding gateway sockets open.",
      circuitBreakerBehavior: "Gateway circuit breaker trips open if all pool instances fail, returning fast 503 fallback.",
      dataConsistencyImplications: "Uncommitted DB transactions roll back cleanly; partially completed external calls require idempotency keys.",
      recoveryBehavior: "Container orchestrator replaces pod; LB slow-start gradually restores full traffic weight.",
      remainingRisks: "Single-instance deployments have zero surviving peers; autoscaling lag can leave survivors saturated.",
      whatToInvestigate: [
        "Pod crash logs / exit code (137 OOMKilled vs unhandled exception)",
        "Load balancer `/readyz` probe interval vs failover delay",
      ],
      immediateMitigation: "Drain and replace the failed instance; shed non-critical traffic if surviving capacity < 70%.",
      longTermImprovement: "Deploy >=2 stateless instances across Availability Zones behind health-checked Load Balancers.",
      alternativeStrategies: [
        { strategy: "Active-Active Multi-AZ Replicas", tradeOff: "Higher baseline compute cost in exchange for instant N-1 fault tolerance." },
        { strategy: "Stale Cache Fallback at Gateway", tradeOff: "Preserves read UX during outages at the cost of serving stale profiles." },
      ],
    },
  },
  {
    id: "database-unavailable",
    title: "Primary Database Unavailable",
    category: "availability",
    severity: "critical",
    summary:
      "Primary Database goes offline, halting writes and cache-miss reads while revealing how caches and async decoupling limit blast radius.",
    focusComponentId: "database-node",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-db-offline",
        label: "Primary Database Offline",
        severity: "critical",
        actionType: "KILL_NODE",
        targetId: "database-node",
        durationMs: 6_000,
      },
      beforeTimeMs: 3_000,
      duringTimeMs: 8_000,
      afterTimeMs: 18_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Primary DB processes writes and cache-miss reads within normal pool limits." },
      { stage: "injection", label: "Failure injection", summary: "Primary Database becomes unreachable (disk/network/leader loss)." },
      { stage: "detection", label: "Detection", summary: "Connection pool acquires fail immediately; Order Service logs DB connection errors." },
      { stage: "propagation", label: "Propagation", summary: "Writes and uncached reads fail; cached reads via Redis and ReplicaSet reads stay partially insulated." },
      { stage: "mitigation", label: "Mitigation", summary: "Circuit breakers fail writes fast; CDN/Redis serve cached catalog reads." },
      { stage: "recovery", label: "Recovery", summary: "Standby promotes or Primary recovers; connection pools reconnect and drain." },
      { stage: "outcome", label: "Final outcome", summary: "Full read/write operation resumes; async workers replay queued writes." },
    ],
    diagnosis: {
      rootCause: "Primary database node outage, storage volume lock, or network partition.",
      observableSymptoms: [
        "100% failure on write mutations (`POST /orders`) and cache misses",
        "Database error count spikes while Cache hits continue serving",
      ],
      affectedComponents: ["database-node", "order-service", "user-service", "worker-pool"],
      impactOnRequest: "Write requests fail; cached GET reads degrade gracefully if cache TTL hasn't expired.",
      retryBehavior: "Do NOT aggressively retry DB writes inside HTTP handlers—queue async jobs or return 503 with Retry-After.",
      timeoutBehavior: "HikariCP `connectionTimeout` (e.g. 1–2s) prevents app threads from hanging indefinitely.",
      circuitBreakerBehavior: "DB circuit breaker opens rapidly so services return fast 503 instead of exhausting worker pools.",
      dataConsistencyImplications: "Committed WAL writes stay durable; in-flight uncommitted transactions roll back safely.",
      recoveryBehavior: "Automated Multi-AZ failover promotes a synchronous/semi-sync replica and updates primary DNS/endpoint.",
      remainingRisks: "Split-brain if old primary is not fenced; cold-cache thundering herd on recovery.",
      whatToInvestigate: [
        "Primary DB logs, disk IOPS/space, and replication failover status",
        "Connection pool wait queue saturation in Order/User services",
      ],
      immediateMitigation: "Failover to warm standby replica; enable read-only degraded mode for catalog browsing.",
      longTermImprovement: "Multi-AZ standby with automated leader promotion + Redis read cache + async write buffering where domain allows.",
      alternativeStrategies: [
        { strategy: "Multi-AZ Synchronous Standby", tradeOff: "Zero RPO data loss on failover at ~1–3 ms extra cross-AZ commit latency." },
        { strategy: "Multi-Region Active-Active", tradeOff: "Survives whole region loss, but adds conflict resolution and cross-region cost." },
      ],
    },
  },
  {
    id: "redis-unavailable",
    title: "Redis Cache Unavailable (Miss Storm)",
    category: "caching",
    severity: "critical",
    summary:
      "Cache layer goes offline, forcing 100% of read traffic straight onto the database and triggering downstream saturation.",
    focusComponentId: "cache-cluster",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-redis-offline",
        label: "Cache Cluster Offline",
        severity: "critical",
        actionType: "KILL_NODE",
        targetId: "cache-cluster",
        durationMs: 8_000,
      },
      overrides: [{ parameterKey: "rps", value: 36 }],
      beforeTimeMs: 3_500,
      duringTimeMs: 10_500,
      afterTimeMs: 20_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Cache Cluster absorbs ~72% of reads in <1 ms, keeping DB utilization low." },
      { stage: "injection", label: "Failure injection", summary: "Cache Cluster goes offline at 5.0s for 8.0s under 36 req/s load." },
      { stage: "detection", label: "Detection", summary: "Cache hit rate plunges to 0%; DB read QPS and latency jump sharply." },
      { stage: "propagation", label: "Propagation", summary: "Every read falls through to Database/Replicas, building DB queues and raising p95 latency." },
      { stage: "mitigation", label: "Mitigation", summary: "Read Replicas, L1 local caches, and request coalescing cushion the DB surge." },
      { stage: "recovery", label: "Recovery", summary: "Cache returns at 13.0s and resumes absorbing read traffic." },
      { stage: "outcome", label: "Final outcome", summary: "Hit ratio climbs back to baseline and DB queue depth drains." },
    ],
    diagnosis: {
      rootCause: "Cache cluster outage, accidental `FLUSHALL`, or mass synchronized TTL expiration.",
      observableSymptoms: [
        "Cache hit rate collapses toward 0%",
        "Sudden spike in Database latency, queue depth, and error rate",
      ],
      affectedComponents: ["cache-cluster", "database-node", "replica-set", "user-service", "product-service"],
      impactOnRequest: "Reads stay functional if DB survives, but p95 latency jumps 5–15x.",
      retryBehavior: "Do not retry failed cache reads endlessly—fail fast (<50 ms) to fallback path with circuit breaker.",
      timeoutBehavior: "Short Redis command timeout prevents cache hiccups from blocking service worker threads.",
      circuitBreakerBehavior: "Redis circuit breaker trips open briefly so callers bypass dead cache sockets immediately.",
      dataConsistencyImplications: "Bypassing cache reads authoritative DB rows (no stale read risk), though recovery needs clean re-population.",
      recoveryBehavior: "Pre-warm top hot keys or use staggered TTL jitter + singleflight locking as cache refills.",
      remainingRisks: "If DB is sized ONLY for cached load, a cache outage causes total DB collapse.",
      whatToInvestigate: [
        "Cache hit/miss ratio and eviction rate",
        "Database connection pool & CPU saturation during miss surge",
      ],
      immediateMitigation: "Enable singleflight request coalescing and shed non-essential background reads until cache warms.",
      longTermImprovement: "Multi-shard HA Redis Cluster + L1 local short-TTL cache + DB read replicas sized for degraded headroom.",
      alternativeStrategies: [
        { strategy: "Two-Tier L1 (In-Memory) + L2 (Redis)", tradeOff: "Protects DB even if Redis dies completely, trading slight per-node staleness." },
      ],
    },
  },
  {
    id: "kafka-broker-unavailable",
    title: "Kafka Broker Unavailable",
    category: "messaging",
    severity: "critical",
    summary:
      "Message Broker outage interrupts async event publishing while synchronous read paths remain isolated.",
    focusComponentId: "message-broker",
    focusConnectionId: "conn-order-broker",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-broker-offline",
        label: "Kafka Broker Offline",
        severity: "critical",
        actionType: "KILL_NODE",
        targetId: "message-broker",
        durationMs: 6_000,
      },
      beforeTimeMs: 3_000,
      duringTimeMs: 8_000,
      afterTimeMs: 18_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Order Service publishes events to Message Broker without blocking HTTP responses." },
      { stage: "injection", label: "Failure injection", summary: "Message Broker becomes unreachable (quorum/broker loss)." },
      { stage: "detection", label: "Detection", summary: "Producer publish ACKs fail; downstream worker consumption stalls." },
      { stage: "propagation", label: "Propagation", summary: "Async fulfillment pauses; without an outbox table, Order Service must fail or buffer publishes." },
      { stage: "mitigation", label: "Mitigation", summary: "Transactional Outbox persists events inside Primary DB until broker recovers." },
      { stage: "recovery", label: "Recovery", summary: "Broker recovers; Outbox relay flushes buffered events in order." },
      { stage: "outcome", label: "Final outcome", summary: "Zero lost orders and downstream consumers catch up." },
    ],
    diagnosis: {
      rootCause: "Broker crash, under-replicated partitions below `min.insync.replicas`, or network isolation.",
      observableSymptoms: [
        "Producer publish errors on `conn-order-broker`",
        "Zero new messages reaching QueueNode / WorkerPool",
      ],
      affectedComponents: ["message-broker", "order-service", "queue-node", "worker-pool"],
      impactOnRequest: "Read APIs stay healthy; order writes must either store to Outbox or return temporary 503.",
      retryBehavior: "Producer retries with bounded backoff; Outbox relay retries safely once broker is reachable.",
      timeoutBehavior: "Bound `delivery.timeout.ms` so HTTP threads never block waiting on dead broker sockets.",
      circuitBreakerBehavior: "Switch publish path to DB Outbox buffer when broker circuit opens.",
      dataConsistencyImplications: "Direct DB+Kafka dual writes risk lost events; Transactional Outbox preserves atomic consistency.",
      recoveryBehavior: "Outbox relay replays pending rows monotonically; idempotent consumers discard duplicates.",
      remainingRisks: "Outbox table growth if broker stays down for hours.",
      whatToInvestigate: ["Broker ISR (in-sync replicas) count", "Producer `acks` and Outbox relay backlog"],
      immediateMitigation: "Restore broker quorum / switch producers to durable DB Outbox fallback.",
      longTermImprovement: "Deploy 3+ AZ Kafka brokers (`RF=3, min.isr=2`) and use Transactional Outbox for critical events.",
      alternativeStrategies: [
        { strategy: "Transactional Outbox + Debezium CDC", tradeOff: "Eliminates dual-write loss completely at slight extra CDC pipeline complexity." },
      ],
    },
  },
  {
    id: "consumer-failure",
    title: "Consumer / Worker Pool Failure",
    category: "messaging",
    severity: "warning",
    summary:
      "Background Worker Pool goes offline: HTTP ingress stays fast and green, while queue depth rises safely until workers recover.",
    focusComponentId: "worker-pool",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-worker-offline",
        label: "Worker Pool Offline",
        severity: "critical",
        actionType: "KILL_NODE",
        targetId: "worker-pool",
        durationMs: 6_000,
      },
      beforeTimeMs: 3_000,
      duringTimeMs: 8_000,
      afterTimeMs: 18_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Workers drain messages promptly with minimal queue depth." },
      { stage: "injection", label: "Failure injection", summary: "Worker Pool crashes or stops polling QueueNode." },
      { stage: "detection", label: "Detection", summary: "Queue backlog climbs and consumer heartbeat times out." },
      { stage: "propagation", label: "Propagation", summary: "Asynchronous fulfillment delays, while user-facing HTTP checkout keeps succeeding!" },
      { stage: "mitigation", label: "Mitigation", summary: "Message Broker and Queue buffer all events durably without dropping orders." },
      { stage: "recovery", label: "Recovery", summary: "Workers restart and drain accumulated queue backlog." },
      { stage: "outcome", label: "Final outcome", summary: "All queued background work completes with zero HTTP outage." },
    ],
    diagnosis: {
      rootCause: "Worker process crash, OOM, or downstream dependency outage stalling consumers.",
      observableSymptoms: [
        "Queue depth rises steadily while API Gateway / Order Service error rate stays low",
      ],
      affectedComponents: ["worker-pool", "queue-node", "message-broker"],
      impactOnRequest: "Zero impact on synchronous HTTP response time — proves the value of async decoupling.",
      retryBehavior: "Unacked messages re-enter queue after visibility timeout; poison pills move to DLQ.",
      timeoutBehavior: "Worker visibility timeout must exceed job processing time.",
      circuitBreakerBehavior: "Pause polling briefly if downstream email/billing gateway is totally down.",
      dataConsistencyImplications: "Eventual completion delayed until backlog drains; consumers must remain idempotent.",
      recoveryBehavior: "Scale worker concurrency temporarily after recovery to drain backlog faster.",
      remainingRisks: "If queue hits max capacity during prolonged outage, producers experience backpressure.",
      whatToInvestigate: ["Worker crash logs / poison-pill message payload", "Queue age & DLQ depth"],
      immediateMitigation: "Restart healthy workers and isolate poison-pill messages to DLQ.",
      longTermImprovement: "Auto-scale worker pools on queue lag (KEDA) + strict DLQ alerting.",
      alternativeStrategies: [
        { strategy: "Dedicated Retry & DLQ Queues", tradeOff: "Prevents one bad message from blocking healthy items at minor topology cost." },
      ],
    },
  },
  {
    id: "consumer-lag-backlog",
    title: "Consumer Lag & Queue Backlog",
    category: "messaging",
    severity: "warning",
    summary:
      "Traffic outpaces slow workers, building consumer lag and queue backlog until concurrency scales or load eases.",
    focusComponentId: "worker-pool",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-worker-slow",
        label: "Slow Workers (Lag)",
        severity: "warning",
        actionType: "INJECT_LATENCY",
        targetId: "worker-pool",
        durationMs: 7_000,
        payload: { latencyMultiplier: 12 },
      },
      overrides: [
        { parameterKey: "rps", value: 12 },
        { parameterKey: "workerCount", targetNodeId: "worker-pool", value: 1 },
      ],
      beforeTimeMs: 3_000,
      duringTimeMs: 10_000,
      afterTimeMs: 20_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Arrival rate <= worker drain rate (`queueDepth ~ 0`)." },
      { stage: "injection", label: "Failure injection", summary: "Worker processing slows 12x (e.g., slow third-party API) with 1 worker concurrency." },
      { stage: "detection", label: "Detection", summary: "Queue depth & consumer lag grow linearly (`arrivalRate - drainRate`)." },
      { stage: "propagation", label: "Propagation", summary: "Queue approaches max capacity; backpressure threatens new publishes." },
      { stage: "mitigation", label: "Mitigation", summary: "Scale worker instances up to partition count and batch DB writes." },
      { stage: "recovery", label: "Recovery", summary: "Worker latency normalizes and surplus capacity drains the backlog." },
      { stage: "outcome", label: "Final outcome", summary: "Consumer lag returns to zero." },
    ],
    diagnosis: {
      rootCause: "Consumer processing rate falls below producer publish rate (Little's Law saturation).",
      observableSymptoms: ["Monotonically rising Queue Depth and publish-to-ack latency"],
      affectedComponents: ["worker-pool", "queue-node", "message-broker"],
      impactOnRequest: "HTTP publish stays fast until queue hits max backlog capacity (backpressure).",
      retryBehavior: "Avoid tight retry loops inside slow consumers—they worsen lag.",
      timeoutBehavior: "Set strict downstream timeouts inside worker jobs.",
      circuitBreakerBehavior: "Defer non-critical notifications to a separate low-priority queue.",
      dataConsistencyImplications: "Read replicas/analytics lag behind primary mutations.",
      recoveryBehavior: "Needs drain rate > arrival rate (`workers * (1/serviceTime) > rps`) to clear backlog.",
      remainingRisks: "Kafka retention expiry can drop unprocessed events if lag lasts longer than retention window.",
      whatToInvestigate: ["Per-partition lag distribution (is 1 partition hot?)", "Slowest external call inside worker"],
      immediateMitigation: "Increase worker replicas / partition concurrency and shed low-priority batch jobs.",
      longTermImprovement: "Partition topics to match peak consumer concurrency and isolate slow side effects.",
      alternativeStrategies: [
        { strategy: "Priority Queues (Fast vs Slow Lane)", tradeOff: "Protects critical receipts from bulk analytics lag at extra queue management cost." },
      ],
    },
  },
  {
    id: "network-timeout",
    title: "Network Timeout & Cascading Hang",
    category: "latency",
    severity: "critical",
    summary:
      "Slow downstream storage exceeds the client request timeout deadline, turning latency spikes into failed requests.",
    focusComponentId: "database-node",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-db-timeout",
        label: "Slow DB Timeout Breach",
        severity: "critical",
        actionType: "INJECT_LATENCY",
        targetId: "database-node",
        durationMs: 7_000,
        payload: { latencyMultiplier: 12 },
      },
      overrides: [{ parameterKey: "timeoutMs", value: 2_200 }],
      beforeTimeMs: 3_000,
      duringTimeMs: 9_000,
      afterTimeMs: 19_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "End-to-end latency stays well under the 2.2s request timeout budget." },
      { stage: "injection", label: "Failure injection", summary: "Database stalls 12x slower while strict 2.2s request timeout is active." },
      { stage: "detection", label: "Detection", summary: "Requests exceed deadline; timeout error counter climbs." },
      { stage: "propagation", label: "Propagation", summary: "Upstream callers time out and may retry, adding extra queued work onto the slow DB." },
      { stage: "mitigation", label: "Mitigation", summary: "Deadlines bound thread wait time; circuit breakers stop futile retries." },
      { stage: "recovery", label: "Recovery", summary: "DB latency recovers below timeout threshold; error rate drops to 0%." },
      { stage: "outcome", label: "Final outcome", summary: "Tail latency and error rate return to baseline." },
    ],
    diagnosis: {
      rootCause: "Unindexed query, lock wait, or packet loss pushing response time past caller's timeout deadline.",
      observableSymptoms: ["Timed-out HTTP 504s while DB still shows active slow work"],
      affectedComponents: ["database-node", "order-service", "api-gateway"],
      impactOnRequest: "Caller receives 504 Timeout even though the DB might finish the work too late.",
      retryBehavior: "Retrying timed-out non-idempotent requests risks duplicate orders/charges without Idempotency-Key!",
      timeoutBehavior: "Propagate remaining deadline budget (`Deadline-Ms`) across hops so downstream aborts expired work.",
      circuitBreakerBehavior: "Slow-call rate threshold trips circuit breaker before all threads wedge.",
      dataConsistencyImplications: "Server may commit after client timed out—client must reconcile via Idempotency-Key.",
      recoveryBehavior: "Cancel long-running DB queries via `statement_timeout` so recovery isn't delayed by zombie queries.",
      remainingRisks: "Retry amplification can keep a recovering DB pinned in saturation.",
      whatToInvestigate: ["End-to-end timeout hierarchy (Client > Gateway > Service > DB)", "Retry budgets"],
      immediateMitigation: "Enforce DB `statement_timeout` < service HTTP timeout and disable aggressive retries temporarily.",
      longTermImprovement: "Deadline propagation + adaptive circuit breaking + Idempotency-Key enforcement.",
      alternativeStrategies: [
        { strategy: "Hedged Requests (Reads Only)", tradeOff: "Cuts p99 tail latency on rare slow nodes at the cost of extra read load." },
      ],
    },
  },
  {
    id: "high-latency",
    title: "High Latency Degradation (Slow Database)",
    category: "latency",
    severity: "warning",
    summary:
      "Storage degrades 7.5x under lowered cache hit rate, stacking queues across upstream compute tiers.",
    focusComponentId: "database-node",
    executable: {
      kind: "preset",
      presetId: "slow-database",
      beforeTimeMs: 2_500,
      duringTimeMs: 12_000,
      afterTimeMs: 22_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Low DB latency keeps upstream service slots free." },
      { stage: "injection", label: "Failure injection", summary: "Storage slows 7.5x at 4.0s under elevated cache misses." },
      { stage: "detection", label: "Detection", summary: "p95 latency climbs steeply; Database queue depth fills." },
      { stage: "propagation", label: "Propagation", summary: "Compute services hold connections longer (Little's Law: `L = λ * W`), filling upstream queues." },
      { stage: "mitigation", label: "Mitigation", summary: "Caching, read replicas, and bounded timeouts limit queue cascade." },
      { stage: "recovery", label: "Recovery", summary: "Storage recovers at 20.0s; accumulated queues drain rapidly." },
      { stage: "outcome", label: "Final outcome", summary: "Latency and queue depth return to nominal." },
    ],
    diagnosis: {
      rootCause: "Slow disk I/O, missing SQL index, lock contention, or noisy neighbor on DB host.",
      observableSymptoms: ["p95 latency surges across all DB-dependent endpoints", "Queue buildup in front of DB"],
      affectedComponents: ["database-node", "order-service", "user-service"],
      impactOnRequest: "Even fast service logic slows down waiting on synchronous DB round trips.",
      retryBehavior: "Do not retry on slow responses—only amplifies queue length.",
      timeoutBehavior: "Tight DB query timeouts stop slow queries from holding pools.",
      circuitBreakerBehavior: "Serve cached stale data when DB latency exceeds SLA.",
      dataConsistencyImplications: "Long-running transactions hold MVCC snapshots, increasing bloat and lock waits.",
      recoveryBehavior: "Once slow query clears, queues drain proportionally to DB concurrency.",
      remainingRisks: "Upstream thread pools can exhaust completely during prolonged DB slowdown.",
      whatToInvestigate: ["DB slow query log + `EXPLAIN ANALYZE`", "Cache hit ratio drop"],
      immediateMitigation: "Terminate runaway queries, boost cache TTLs, and route eligible reads to replicas.",
      longTermImprovement: "Add covering indexes, Redis read-aside caching, and Read Replicas.",
      alternativeStrategies: [
        { strategy: "Bulkhead Thread Pool Isolation", tradeOff: "Prevents slow DB endpoint from starving unrelated fast endpoints." },
      ],
    },
  },
  {
    id: "connection-pool-exhaustion",
    title: "Connection Pool Exhaustion",
    category: "capacity",
    severity: "critical",
    summary:
      "Constrained worker/connection concurrency meets slow storage, exhausting slots and triggering immediate queue drops.",
    focusComponentId: "order-service",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-pool-exhaust",
        label: "Pool Exhaustion Spike",
        severity: "critical",
        actionType: "INJECT_LATENCY",
        targetId: "order-service",
        durationMs: 6_000,
        payload: { latencyMultiplier: 6 },
      },
      overrides: [
        { parameterKey: "rps", value: 24 },
        { parameterKey: "workerCount", targetNodeId: "order-service", value: 1 },
      ],
      beforeTimeMs: 3_000,
      duringTimeMs: 10_000,
      afterTimeMs: 18_500,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Single connection/worker slot barely copes while DB is fast." },
      { stage: "injection", label: "Failure injection", summary: "Order Service latency jumps 6x under 1-worker concurrency limit, dropping drain rate below arrival rate." },
      { stage: "detection", label: "Detection", summary: "Order Service utilization hits 100% and queue saturates." },
      { stage: "propagation", label: "Propagation", summary: "Incoming requests overflow the bounded queue and fail with drops." },
      { stage: "mitigation", label: "Mitigation", summary: "Bounded queue rejects excess load cleanly rather than crashing OOM." },
      { stage: "recovery", label: "Recovery", summary: "DB latency drops; queued slots drain and utilization normalizes." },
      { stage: "outcome", label: "Final outcome", summary: "Highlight shows why `maxConcurrency * (1/latency)` sets true throughput." },
    ],
    diagnosis: {
      rootCause: "Concurrency pool too small for `RPS * serviceTime` (Little's Law), or oversized pools thrashing DB.",
      observableSymptoms: ["100% pool utilization, rising wait time, and overflow drops"],
      affectedComponents: ["order-service", "database-node"],
      impactOnRequest: "Requests stall in pool acquisition queue then fail when queue fills.",
      retryBehavior: "Immediate retries fail in the same full queue; use exponential backoff.",
      timeoutBehavior: "Short pool acquire timeout (`connectionTimeout`) fails fast instead of hanging indefinitely.",
      circuitBreakerBehavior: "Opens when pool exhaustion rate spikes.",
      dataConsistencyImplications: "Rejected requests never acquire a DB transaction (safe failure).",
      recoveryBehavior: "Drains once service latency drops or pool/cache offloads work.",
      remainingRisks: "Blindly increasing pool size from 10 to 500 often makes DB slower via context switching!",
      whatToInvestigate: ["Active vs waiting connection count", "DB CPU/lock contention"],
      immediateMitigation: "Introduce a connection pooler (PgBouncer) and cut slow queries.",
      longTermImprovement: "Right-size pools (`~2*cores + spindles`), offload reads to Redis, and decouple writes.",
      alternativeStrategies: [
        { strategy: "PgBouncer Transaction Pooling", tradeOff: "Multiplexes thousands of app connections onto ~40 DB slots (breaks session-level temp tables)." },
      ],
    },
  },
  {
    id: "traffic-spike",
    title: "Traffic Spike & Queue Saturation",
    category: "capacity",
    severity: "warning",
    summary:
      "Sudden burst arrival rate overwhelms downstream worker capacity, filling queues and causing backpressure drops.",
    focusComponentId: "api-gateway",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-traffic-spike",
        label: "35x Flash Traffic Spike",
        severity: "warning",
        actionType: "SPIKE_TRAFFIC",
        durationMs: 7_000,
        payload: { multiplier: 35 },
      },
      beforeTimeMs: 3_000,
      duringTimeMs: 10_000,
      afterTimeMs: 19_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Baseline RPS stays comfortably below tier capacity." },
      { stage: "injection", label: "Failure injection", summary: "Arrival interval drops sharply, driving sustained burst RPS." },
      { stage: "detection", label: "Detection", summary: "Throughput climbs, queues saturate, and drop errors begin." },
      { stage: "propagation", label: "Propagation", summary: "Compute and storage queues fill; p95 latency spikes across all callers." },
      { stage: "mitigation", label: "Mitigation", summary: "API Gateway rate limiting, CDN edge caching, and async queues absorb bursts." },
      { stage: "recovery", label: "Recovery", summary: "Burst subsides or autoscaling adds instances to drain queues." },
      { stage: "outcome", label: "Final outcome", summary: "System survives spike without total meltdown when protected by load shedding." },
    ],
    diagnosis: {
      rootCause: "Flash sale, viral link, marketing campaign, or retry storm exceeding provisioned capacity.",
      observableSymptoms: ["Throughput spike followed by rising queue depth, latency, and 429/503 drops"],
      affectedComponents: ["api-gateway", "load-balancer", "user-service", "order-service", "database-node"],
      impactOnRequest: "Unprotected paths suffer high latency and timeouts; rate-limited bursts get clean 429s.",
      retryBehavior: "Return `Retry-After` so well-behaved clients back off instead of amplifying the spike.",
      timeoutBehavior: "Shed excess work at the gateway before wasting backend CPU.",
      circuitBreakerBehavior: "Degrade optional features (recommendations) to reserve capacity for core checkout.",
      dataConsistencyImplications: "Queueing/rate-limiting preserves DB transaction integrity under extreme load.",
      recoveryBehavior: "Autoscaling + cache warmup stabilize latency after the initial wave.",
      remainingRisks: "Autoscaling takes 30–120s; static pre-warming or edge caching is needed for instant bursts.",
      whatToInvestigate: ["Top burst endpoints and cache hit ratio", "Queue saturation point"],
      immediateMitigation: "Tighten gateway rate limits and enable edge caching / feature degradation.",
      longTermImprovement: "CDN edge offload + Redis caching + async queue buffering + predictive autoscaling.",
      alternativeStrategies: [
        { strategy: "Virtual Waiting Room / Token Queue", tradeOff: "Smooths extreme flash-sale peaks into steady ingress at UX waiting cost." },
      ],
    },
  },
  {
    id: "dependency-failure",
    title: "Downstream Dependency Failure (Link Sever)",
    category: "availability",
    severity: "critical",
    summary:
      "Network link between Order Service and Product Service breaks, exposing synchronous coupling vs graceful degradation.",
    focusComponentId: "order-service",
    focusConnectionId: "conn-order-product",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-sever-dep",
        label: "Sever Order->Product Link",
        severity: "critical",
        actionType: "SEVER_LINK",
        targetId: "conn-order-product",
        durationMs: 6_000,
      },
      beforeTimeMs: 3_000,
      duringTimeMs: 8_000,
      afterTimeMs: 18_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "Order Service verifies catalog/stock synchronously with Product Service." },
      { stage: "injection", label: "Failure injection", summary: "Network link `conn-order-product` is severed (partition / DNS failure)." },
      { stage: "detection", label: "Detection", summary: "Order Service outbound calls fail with connection/timeout errors." },
      { stage: "propagation", label: "Propagation", summary: "Order creation fails even though Order Service itself is healthy—tight synchronous coupling!" },
      { stage: "mitigation", label: "Mitigation", summary: "Circuit breaker opens; optional local replica/cached catalog lets non-critical checks degrade." },
      { stage: "recovery", label: "Recovery", summary: "Link heals; circuit breaker half-opens probe and restores full traffic." },
      { stage: "outcome", label: "Final outcome", summary: "Demonstrates why synchronous dependencies multiply unavailability." },
    ],
    diagnosis: {
      rootCause: "Network partition, security group misconfiguration, or downstream service outage.",
      observableSymptoms: ["Upstream service healthy locally, yet returning 502/503 due to failed dependency hops"],
      affectedComponents: ["order-service", "product-service"],
      impactOnRequest: "End-to-end request fails unless dependency is marked optional or backed by local cache.",
      retryBehavior: "Limited 1–2 retries on transient resets; stop immediately once circuit opens.",
      timeoutBehavior: "Short per-dependency timeout prevents cascading thread starvation.",
      circuitBreakerBehavior: "Transitions Closed -> Open -> Half-Open cleanly once link heals.",
      dataConsistencyImplications: "If Product check is skipped via fallback, async reconciliation must verify stock later.",
      recoveryBehavior: "Half-open probe confirms link recovery before restoring full call volume.",
      remainingRisks: "Deep synchronous dependency chains (`A -> B -> C -> D`) compound outage probability.",
      whatToInvestigate: ["Distributed trace span showing exact failing hop", "Firewall/mesh policy changes"],
      immediateMitigation: "Restore network route or activate cached product snapshot fallback.",
      longTermImprovement: "Minimize synchronous East-West hops; replicate read reference data asynchronously via Kafka.",
      alternativeStrategies: [
        { strategy: "Async Event-Carried State Transfer", tradeOff: "Order Service keeps a local catalog projection (zero runtime dependency, eventual sync)." },
      ],
    },
  },
  {
    id: "single-point-of-failure",
    title: "Single Point of Failure (Gateway SPOF)",
    category: "availability",
    severity: "critical",
    summary:
      "A single non-redundant ingress node (API Gateway) fails, cutting off all downstream healthy services simultaneously.",
    focusComponentId: "api-gateway",
    executable: {
      kind: "chaos",
      trigger: {
        id: "fail-gateway-spof",
        label: "Kill API Gateway (SPOF)",
        severity: "critical",
        actionType: "KILL_NODE",
        targetId: "api-gateway",
        durationMs: 6_000,
      },
      beforeTimeMs: 3_000,
      duringTimeMs: 8_000,
      afterTimeMs: 18_000,
    },
    lifecycle: [
      { stage: "normal", label: "Normal operation", summary: "All origin traffic passes cleanly through the single API Gateway." },
      { stage: "injection", label: "Failure injection", summary: "API Gateway goes offline—zero redundant peers exist at this chokepoint." },
      { stage: "detection", label: "Detection", summary: "CDN/Clients receive immediate 502/connection-refused across ALL endpoints." },
      { stage: "propagation", label: "Propagation", summary: "Every healthy microservice, cache, and database becomes 100% unreachable." },
      { stage: "mitigation", label: "Mitigation", summary: "CDN edge cache serves `stale-if-error` for static/public reads while gateway restarts." },
      { stage: "recovery", label: "Recovery", summary: "Gateway recovers and full origin traffic resumes." },
      { stage: "outcome", label: "Final outcome", summary: "Illustrates why every critical tier needs N+1 redundancy across AZs." },
    ],
    diagnosis: {
      rootCause: "Single un-replicated component sitting inline on the critical request path.",
      observableSymptoms: ["100% origin error rate while backend services sit idle at 0% utilization"],
      affectedComponents: ["api-gateway", "cdn-edge", "load-balancer"],
      impactOnRequest: "Complete origin outage for all dynamic traffic.",
      retryBehavior: "Client retries cannot help until a redundant gateway instance exists.",
      timeoutBehavior: "CDN origin timeout fails fast and triggers `stale-if-error` if configured.",
      circuitBreakerBehavior: "Edge circuit opens to avoid flooding rebooting gateway.",
      dataConsistencyImplications: "No corrupted writes since requests never reach compute/DB.",
      recoveryBehavior: "Only full redundancy (active-active gateways behind Anycast/LB) eliminates the SPOF.",
      remainingRisks: "Database primary, Load Balancer, and NAT Gateways can also be hidden SPOFs.",
      whatToInvestigate: ["Topology single-points-of-failure (single node with no parallel alternative)"],
      immediateMitigation: "Restart failed node; fail over DNS/VIP to secondary region if available.",
      longTermImprovement: "Run >=2 active-active instances per tier across distinct Availability Zones.",
      alternativeStrategies: [
        { strategy: "Multi-AZ Active-Active Gateway + Anycast", tradeOff: "Eliminates perimeter SPOF at modest extra proxy instance cost." },
      ],
    },
  },
];

export interface FailureSnapshotMetrics {
  readonly phaseLabel: "Healthy Baseline" | "During Failure" | "After Recovery";
  readonly timeMs: number;
  readonly throughputRps: number;
  readonly endToEndLatencyMs: number;
  readonly p95LatencyMs: number;
  readonly totalQueueDepth: number;
  readonly failedCount: number;
  readonly successfulCount: number;
  readonly healthyNodes: number;
  readonly degradedNodes: number;
  readonly offlineNodes: number;
  readonly unhealthyNodeLabels: readonly string[];
}

export interface FailureBeforeDuringAfterComparison {
  readonly scenarioId: string;
  readonly healthy: FailureSnapshotMetrics;
  readonly during: FailureSnapshotMetrics;
  readonly recovered: FailureSnapshotMetrics;
  readonly latencyDeltaMs: number;
  readonly failedDelta: number;
  readonly queueDelta: number;
}

function summarizeFrame(
  phaseLabel: FailureSnapshotMetrics["phaseLabel"],
  frame: SimulationFrameState
): FailureSnapshotMetrics {
  const nodes = Object.values(frame.nodes);
  let totalQueueDepth = 0;
  let healthyNodes = 0;
  let degradedNodes = 0;
  let offlineNodes = 0;
  const unhealthyNodeLabels: string[] = [];

  for (const node of nodes) {
    totalQueueDepth += node.metrics.queueDepth;
    if (node.metrics.health === "healthy") {
      healthyNodes += 1;
    } else if (node.metrics.health === "degraded") {
      degradedNodes += 1;
      unhealthyNodeLabels.push(`${node.label} (degraded)`);
    } else {
      offlineNodes += 1;
      unhealthyNodeLabels.push(`${node.label} (offline)`);
    }
  }

  return {
    phaseLabel,
    timeMs: frame.time.currentMs,
    throughputRps: Math.round(frame.networkMetrics.throughputRps * 100) / 100,
    endToEndLatencyMs: Math.round(frame.networkMetrics.endToEndLatencyMs * 10) / 10,
    p95LatencyMs: Math.round(frame.networkMetrics.p95LatencyMs * 10) / 10,
    totalQueueDepth,
    failedCount: frame.networkMetrics.failedCount,
    successfulCount: frame.networkMetrics.successfulCount,
    healthyNodes,
    degradedNodes,
    offlineNodes,
    unhealthyNodeLabels,
  };
}

/**
 * Computes genuine Before / During / After comparison metrics directly from
 * deterministic SimulationEngine frames at three timestamps.
 */
export function computeFailureBeforeDuringAfter(
  sceneId: string,
  scenario: FailureLearningScenario
): FailureBeforeDuringAfterComparison {
  const exec = scenario.executable;
  let presetId: ScenarioPresetId = "nominal";
  let interventions: LabInterventionSet = EMPTY_LAB_INTERVENTIONS;

  if (exec.kind === "preset") {
    presetId = exec.presetId;
  } else {
    const startMs = Math.max(4_000, exec.beforeTimeMs + 1_500);
    const chaosEvent: ChaosEvent = {
      id: `guide-${scenario.id}`,
      actionType: exec.trigger.actionType,
      ...(exec.trigger.targetId ? { targetId: exec.trigger.targetId } : {}),
      startMs,
      durationMs: exec.trigger.durationMs,
      ...(exec.trigger.payload ? { payload: exec.trigger.payload } : {}),
    };
    interventions = {
      overrides: exec.overrides ?? [],
      chaosEvents: [chaosEvent],
    };
  }

  const healthyFrame = selectSceneSimulationFrame(
    sceneId,
    exec.beforeTimeMs,
    presetId,
    interventions
  );
  const duringFrame = selectSceneSimulationFrame(
    sceneId,
    exec.duringTimeMs,
    presetId,
    interventions
  );
  const recoveredFrame = selectSceneSimulationFrame(
    sceneId,
    exec.afterTimeMs,
    presetId,
    interventions
  );

  const healthy = summarizeFrame("Healthy Baseline", healthyFrame);
  const during = summarizeFrame("During Failure", duringFrame);
  const recovered = summarizeFrame("After Recovery", recoveredFrame);

  return {
    scenarioId: scenario.id,
    healthy,
    during,
    recovered,
    latencyDeltaMs: Math.round((during.p95LatencyMs - healthy.p95LatencyMs) * 10) / 10,
    failedDelta: during.failedCount - healthy.failedCount,
    queueDelta: during.totalQueueDepth - healthy.totalQueueDepth,
  };
}

export function getFailureScenarioById(id: string): FailureLearningScenario | undefined {
  return FAILURE_LEARNING_SCENARIOS.find((s) => s.id === id);
}
