# Phase 13 — Advanced Simulation & Architecture Intelligence: Execution Plan

Status: active. Owner: lead (Opus). This file is the single source of truth for the semantics that all agents implement. Contracts are in code:

| Contract | File |
|---|---|
| Execution graph, workload, faults, spans/traces, telemetry, run result | `src/engine/simulation/flow/flowTypes.ts` |
| Engine ↔ component models (pools, cache, replication, key sampler, picker, messaging channel) | `src/engine/simulation/flow/flowModelContracts.ts` |
| Workbench document additive fields (routing, edge condition/weight/optional/timeout, new config keys) | `src/engine/workbench/workbenchTypes.ts` |
| Findings, recommendations, capacity, comparison | `src/engine/workbench/intelligence/intelligenceTypes.ts` |
| Experiment record (Zod, schemaVersion 1) | `src/engine/workbench/experiments/experimentTypes.ts` |

## 1. Implementation map (reconnaissance result)

Reusable as is:

- `prng.ts` (Mulberry32 `createSeededRng`)
- the `(timestamp, sequence, id)` total-order convention from `eventScheduler.ts`
- the Workbench document, graphOps, validation, templates, persistence, store and canvas from Phase 12
- the `Sparkline` component
- the Phase 12 persistence pattern (migration, repository, service, routes)

Limitations:

- **Single path.** `workbenchSimulation.ts` follows the first outgoing edge only.
- **One global cache hit rate.** It comes from the Phase 11 saturating model.
- **No async, replication or per-edge stats.**
- **Generic chain is too narrow.** `SimulationEngine` (2,679 lines, used by Learn/Atlas/Labs) runs a generic chain that is one-path-per-request by construction. Changing it would put Phase 11's byte-identical baselines at risk.

New:

- `src/engine/simulation/flow/`: the flow model (engine, graph check, components, messaging)
- `src/engine/workbench/flow/`: document → `ExecutionGraph` compiler, workload derivation and experiment application
- `src/engine/workbench/intelligence/`: analysis and comparison
- `src/engine/workbench/experiments/` with migration 006: persisted experiments
- UI in `src/components/workbench/`

## 2. Timing model

- The flow model is a **discrete-event simulation** on an integer **microsecond** clock. There is no tick, so there is no tick quantization; Phase 12's 10 ms workaround is not needed.
- Event total order is `(timeUs, seq)`, where `seq` is a monotonic counter assigned when the event is scheduled. Ties never depend on Map/Set hash order: every iteration is over arrays in document order.
- **Phase 11 is unchanged.** `SimulationEngine` keeps 50 ms (scenes, lessons, labs). Phase 12's legacy `workbenchSimulation.ts` (10 ms) stays for compatibility, but the Workbench UI moves to the flow model.
- **Seek and replay.** One run covers the whole workload duration (30 s by default, 120 s at most) and records per-bucket (500 ms) mergeable counters and histograms. `flowWindowAt(result, t, windowMs)` answers any seek from those buckets in O(buckets) time. Seeking is therefore exact and order-independent: going backward or forward reads the same immutable data.
- **Prefix property, tested.** Running with `untilMs = T` gives buckets identical to the first `T / bucketMs` buckets of the full run.

## 3. Request flow semantics (Capability A)

- **Workload.** The client generates arrivals: Poisson (exponential inter-arrival times from the seeded RNG) or uniform, at `rps` (multiplied during a `traffic-spike`).
  - Each request has an `operation` (read with probability `readRatio`) and a Zipf-distributed `key`.
  - RNG draws happen in a fixed order: inter-arrival, then operation, then key at arrival; then service time and app error at service start.
  - Service time is `serviceMs × (0.5 + rng.next())` (mean `serviceMs`), multiplied by 1.5 for storage writes and by the latency fault multiplier.
- **Span.** Each node visit is a span. A call along edge `e` goes through these steps:
  1. The caller sends at time `t`.
  2. It arrives at `t + latency(e)`.
  3. It is admitted to the target pool: `start`, `queued` or `rejected → queue_full`.
  4. Service runs.
  5. The node behaviour decides any downstream calls.
  6. When the node's join completes, the response travels back and arrives at the caller after `latency(e)`.
- **Edge eligibility.** An edge is eligible when `condition` is `always`, or when it matches the request operation. With no eligible downstream edge, the node is terminal for that request.
- **Routing over eligible sync and publish edges:**
  - `fanout`: parallel dispatch in edge order at the same `t`. The join waits for every **required** child; a required child failing **fails the join immediately** (fail-fast), and the remaining children become orphans whose results are ignored. Optional failures only mark the span `degraded`.
  - `sequential`: children run one after another in edge order. A required failure stops the chain and fails; an optional failure continues.
  - `weighted`: exactly one child, chosen by deterministic smooth weighted round-robin (per-node state).
  - `first`: parallel dispatch; the first success completes the join. The join fails only when every child has failed. The rest become orphans.
- **Kind defaults:**
  - `weighted` for APIGateway, LoadBalancer, DNSResolver, CDNEdge and ServiceDiscovery
  - `fanout` for ServiceNode and WorkerPool
  - caches forward misses with `fanout`
  - storage has no sync children
- **Timeouts.** Each call's timeout is `edge.timeoutMs ?? source.callTimeoutMs` (APIGateway `timeoutMs`). When it fires before the response arrives, the call settles as `timeout`. The callee keeps working (orphan work consumes capacity, as in reality), and its late response is discarded. The span state machine (`pending → settled`) makes every settle idempotent, so **no duplicate completion** can happen.
- **Failure propagation.**
  - These all fail the caller's call: target `node_down` (it fails on arrival), `edge_severed` (it fails at send, with zero transit), `queue_full`, `app_error` (probability `errorRate` at service end), and `timeout`.
  - A node whose required child failed responds `downstream_failure` after its return transit.
  - The client records the request as failed with the **root-cause reason** of the deepest failing span.
- **Cycles.** Sync and publish cycles are rejected (`SYNC_CYCLE`); the Workbench `CYCLE` validation error already blocks them. Async cycles (a consumer that publishes back upstream) are bounded by `maxAsyncHops` and dropped with `max_depth`.
- **Bounds.** These limits are in `FLOW_LIMITS`:
  - call depth at most 24
  - at most 50k live requests; beyond that, an arrival is rejected with `overload`
  - at most 3M events; beyond that, the run is truncated (`status: "truncated"`) and the truncation is reported
  - 20k messages per partition
  - 40 traces of up to 120 spans each
- **Request completion.** The request ends when the root span (the client's single call to its first edge) settles. A client with several outgoing edges applies its own routing (`weighted` by default).

## 4. Event-driven semantics (Capability B)

- **Publish.** The edge into a `broker` or `queue` is `publish`. The broker or queue serves the publish (pool admission plus service time `serviceMs`), then appends to the channel:
  - **ok:** the response is an ack, and the producer continues immediately; consumers never block it.
  - **`backlog_full`:** the publish call fails. This is backpressure that the producer can see.
- **Broker (Kafka-like).**
  - Partitions come from the broker's `instances`; the partition is `hash(key) % partitions`.
  - Each `consume` edge is one consumer group, with consumers equal to the broker's "Consumers per group" (`concurrency`).
  - Assignment: partition `p` goes to consumer `p % min(C, P)`. Consumers beyond `P` stay idle, and the intelligence reports this.
  - Each group keeps one in-flight message per partition and commits contiguous offsets. Lag is the sum of `end − committed`.
  - A retrying message blocks its partition (head-of-line), as Kafka does.
- **Queue (point-to-point).**
  - One group whose consumers are the queue's "Consumers" (`concurrency`).
  - FIFO with no ordering constraint: up to `consumers` messages can be in flight.
  - Retries are re-queued and become deliverable again at `retryAtUs`.
  - With several consume edges, each message goes to one target, picked by smooth weighted round-robin.
- **Consumption.**
  - An idle consumer polls, and the delivery becomes a new call (a span rooted in the message, not in the HTTP request) along the consume edge into the target node.
  - Success means ack. Failure (any reason) means nack: retry with backoff `retryBackoffMs × 2^(n−1)` up to `maxRetries`, then dead-letter (when enabled) or drop.
  - After each ack or nack the consumer polls again.
  - A consumer whose next delivery is a retry that is not yet due sleeps until `nextRetryUs`.
  - Engine wake-ups are scheduled events, never polling loops.
- **Broker unavailable.** A killed broker or queue fails publishes with `node_down`, and its consumers stop polling. **Consumer unavailable:** a killed target fails deliveries (`node_down`), which leads to retries and the DLQ.
- **Separation.** The HTTP request's latency includes only the publish round trip. The consumer's work is reported under the consume edge, the consumer group and the target component. Traces list spawned messages separately.

## 5. Component semantics (Capability C)

- **server:** one `ServerPool`.
  - slots = `concurrency × instances`
  - queue = `queueCapacity`
  - utilization = busy-slot-µs / (slots × elapsed)
- **cache:** one pool (slots = concurrency × shards) plus an **independent** `CacheModel` per node (LRU + TTL).
  - A read lookup ends in a hit (return) or a miss (forward downstream with the cache's routing, then fill on success).
  - A write invalidates the key and forwards (write-around).
  - CDNEdge is a cache when `cacheCapacity > 0` (the default is 0, which means pass-through).
  - `backendRequestsAvoided` counts hits on nodes that have downstream edges.
- **database (DatabaseNode):** one primary pool. The pool's queue is the connection-wait queue, and a rejection there is `poolRejections`. Committed writes are replicated along `replication` edges to replica-set or shard-ring targets: the target's `ReplicationModel` records the write, which never blocks the writer.
- **replica-set:** a primary pool for writes plus N replica pools for reads.
  - Each pool has `concurrency` slots and its own queue.
  - Reads go round-robin to replicas.
  - The `ReplicationModel` uses `lag = replicationLagMs` and `applyCost = serviceMs × 0.2`, with one serialized apply stream.
  - A replica read of key k is stale when k's latest write is not yet applied.
- **shard-ring:** N shard pools; `shardForKey(key, N)` picks the pool, and hot-shard utilization is visible per pool.
- **Unavailable metrics** are `null`, never 0. For example: cache hit % with no lookups, p95 with no samples, replication on a node with no replicas.

## 6. Intelligence (Capability D)

Analysis is rule-based and deterministic. It reads `ExecutionGraph` plus `FlowRunResult` only.

- **Basis tags:**
  - `measured` for telemetry values
  - `inferred` for rules
  - `projected` for capacity extrapolation, `capacity = slots × 1000 / measured mean service ms`
  - `unsupported` for anything not modeled
- **Thresholds** are named constants, and every finding carries its evidence values.
- Findings are produced **only** when the triggering metric exists. Example: no cache finding without a cache.
- **No currency.** Trade-offs and costs are relative only.

## 7. Comparison and experiments (Capability E)

- **Comparison.** Baseline and variant use the **same** `FlowWorkload` (including the seed) and the same faults. Fairness is computed and shown.
- **Verdicts:** `unchanged` when `|Δ| ≤ max(5 % of baseline, absolute floor)`. The floors are 1 ms for latency, 0.5 pp for percentages and 0.5 rps for throughput. No improvement is claimed beyond what the deltas show.
- **Persistence.** Experiments persist **inputs plus a small summary**: architecture snapshots, workload, faults, engine version and fingerprint. Reopening replays and compares fingerprints: `reproduced`, `engine-changed` or `diverged`.
- **Storage.** Migration `006_phase13_workbench_experiments` (additive). The routes `/api/workbench/experiments` and `/api/workbench/experiments/[id]` mirror the Phase 12 architecture routes.

## 8. Ownership (no two agents edit the same file)

| Agent (model) | Owns |
|---|---|
| Lead (Opus) | contracts above; `flow/index.ts`; integration; docs |
| A Flow engine (Sonnet) | `src/engine/simulation/flow/flowEngine.ts`, `flowGraph.ts`, `tests/unit/phase13FlowEngine.test.ts` |
| B Messaging (Sonnet) | `src/engine/simulation/flow/flowMessaging.ts`, `tests/unit/phase13Messaging.test.ts` |
| C Components + compiler (Sonnet) | `src/engine/simulation/flow/flowComponents.ts`; `src/engine/workbench/flow/*` (compiler, workload, experiment application); `componentCatalog.ts`, `validation.ts`, `serialization.ts`, `templates.ts` additive updates; `tests/unit/phase13Components.test.ts`, `phase13Compiler.test.ts` |
| D Intelligence (Sonnet) | `src/engine/workbench/intelligence/*` (except types), `tests/unit/phase13Intelligence.test.ts` |
| E2 Experiment persistence (Sonnet) | migration 006, `src/server/workbench/experiment*`, `src/app/api/workbench/experiments/**`, `src/engine/workbench/experiments/*` (except types), `tests/unit/phase13Experiments.test.ts` |
| E UI (Sonnet, after engine integration) | `src/components/workbench/*`, `src/state/useWorkbenchStore.ts` |
| F QA (Sonnet, after UI) | `tests/e2e/phase13Workbench.spec.ts`, determinism test recursion into `flow/`, regression runs, screenshots |
| Reviewer (Opus) | read-only independent review |

## 9. Gates

1. `npm run typecheck`
2. focused Phase 13 unit tests
3. the full Vitest suite
4. `npm run build`
5. the full Playwright suite
6. screenshot inspection at 1440, 1024, 768, 390 and 360 px
7. independent review, with critical and high findings fixed
