# Phase 13: Architecture Decision Records

All ADRs below are Accepted, by lead decision in Phase 13. The evidence behind them is in `PHASE_13_REUSE_AUDIT.md`, and the semantics are in `PHASE_13_EXECUTION_PLAN.md`.

## ADR-13.1: The Workbench gets a graph-execution mode, the "flow model", inside the canonical simulation package

**Context.** Phase 12 projected an architecture onto `SimulationEngine`'s generic chain, which follows the first outgoing edge only. Fan-out, joins, async consumers, replication and per-component caches cannot be expressed in the chain's single-pointer request model. Rewriting that model would put at risk every Phase 3–11 scene, lesson and lab, which are pinned by byte-identical baseline tests.

**Decision.** Add `src/engine/simulation/flow/`, a discrete-event model of an engine-neutral `ExecutionGraph`.

- It reuses `createSeededRng`, the `(time, seq)` ordering convention and the package's purity rules: no DOM, timers, wall clock or `Math.random`. The determinism test now covers the subfolder as well.
- `SimulationEngine` is unchanged and remains the execution mode for scenes, lessons and labs.
- The Workbench UI moves to the flow model.
- The Phase 12 adapter (`workbench/simulation/workbenchSimulation.ts`) is kept as is for compatibility, and its tests still pass.

**Consequences.** There are two execution modes in one package, each with a clear owner. Phase 11 behaviour is provably untouched (regression tests). The trade-off is that some telemetry helpers exist in two shapes: Phase 11 `telemetrySeries` and the flow buckets.

## ADR-13.2: Integer-microsecond discrete-event time, not ticks

**Context.** The 50 ms tick adds up to 50 ms per hop, and Phase 12 used 10 ms as a workaround.

**Decision.** The flow model runs on an integer-µs DES clock. Events are totally ordered by `(timeUs, seq)`, where `seq` is assigned at scheduling. Lab timing (50 ms) is not touched.

**Consequences.** Latency is exact rather than quantized. Lab and Workbench numbers are not meant to be compared directly, and the Workbench UI says that it uses the flow model.

## ADR-13.3: Seek and replay by an immutable bucket store, not mutable state restore

**Decision.** One run covers the whole workload (30 s by default, 120 s at most). Every 500 ms bucket records mergeable counters, log-binned latency histograms, pool integrals and end-of-bucket gauges. `flowWindowAt(result, t, w)` derives telemetry for any range by merging buckets.

**Consequences.** Seeking in either direction is a pure read, so it is exact and order-independent. The "snapshot restore equals uninterrupted run" requirement becomes the **prefix property**: a run stopped at T has buckets identical to the full run's first T/500 buckets, and a test asserts this. Memory is bounded by `maxBuckets × (nodes + edges) × fixed record size`.

## ADR-13.4: Edge modes are derived from component kinds; routing and conditions are explicit and optional

**Decision.**

- Edge modes come from the endpoint kinds:
  - **publish**: into a broker or queue
  - **consume**: out of a broker or queue. The source is checked first, so a broker feeding a queue is a consume edge and the queue republishes what it receives (broker-to-queue pipelines deliver end to end).
  - **replication**: storage to storage
  - **sync**: everything else
- Routing is per node, optional, and defaults by kind: fanout for services and workers, weighted for gateways, load balancers, DNS, CDN and discovery.
- Edges may carry `condition` (read or write), `weight`, `optional` and `timeoutMs`.

**Consequences.** No new UI is needed for mode selection, and Phase 12 documents get sensible semantics without any migration. A learner cannot express a sync call into a broker as RPC (by design).

## ADR-13.5: Additive, optional document fields; `schemaVersion` stays 1

**Decision.** The new node `routing` field, the new edge fields and the new config keys are all optional and validated by Zod. Every Phase 12 document still parses, validates and means the same topology. Exports that use new fields are not readable by Phase 12 builds, which is acceptable because there is a single deployment.

**Consequences.** No data migration is needed for `workbench_architectures`. If a later change is not additive, it bumps the version and adds a migration function.

## ADR-13.6: Component models are small deterministic state machines

**Decision.** `ServerPool` (FIFO, time-weighted integrals), `CacheModel` (Map-LRU + TTL against the simulated clock), `ReplicationModel` (one serialized apply stream, `apply = max(commit + lag, prevApply + applyCost)`), the Zipf key sampler, the shard hash and smooth weighted round-robin are each unit-tested on their own.

**Simplifications, documented in the UI and the report:**

- **Replicas:** all replicas of a node share one apply schedule.
- **Cache-cluster shards:** modeled as one LRU of total capacity with pooled concurrency.
- **Storage writes:** cost 1.5× the read service time.
- **Killed nodes:** a killed node fails new arrivals but finishes in-service work.

## ADR-13.7: Kafka-like semantics, not Kafka

**Decision.** The model covers partitions (key hash), one consumer group per consume edge, assignment `p % min(C, P)`, one in-flight message per partition per group, contiguous commits, lag, head-of-line retries, and exponential backoff with a DLQ. The work queue is FIFO with competing consumers and non-blocking retries. There is no protocol, rebalancing protocol, ISR replication or transactions.

## ADR-13.8: Intelligence is rule-based, evidence-first and currency-free

**Decision.** Findings are deterministic rules over the measured `FlowRunResult` and the `ExecutionGraph`. Each finding carries:

- a basis: `measured`, `inferred`, `projected` or `unsupported`
- evidence with values and thresholds
- the affected ids
- a concrete action, the expected direction of change, its assumptions, and a relative cost (never money)

A finding is emitted only when its metric exists. An explicit `unsupported` list names what the model cannot answer.

## ADR-13.9: Experiments persist inputs and fingerprints, not telemetry

**Decision.** A `workbench_experiments` record (migration 006, additive) stores:

- the baseline and an optional variant document snapshot
- the workload (including the seed) and the faults
- the engine version
- a small summary that includes the run fingerprint

Reopening replays the run and reports `reproduced`, `engine-changed` or `diverged`.

**Consequences.** Records are small (at most 600 KiB) and replay proves reproducibility. If the engine version changes, results are re-derived rather than trusted.
