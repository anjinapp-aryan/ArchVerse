# Phase 13 — Reuse Audit (REUSE → ADAPT → COMPOSE → BUILD)

**Date:** 2026-12-17.
**Method:** I checked npm registry metadata with `npm view <pkg> name version license time.modified dependencies` on the audit date. For candidates I knew from earlier phases, I used their known design and characteristics.
**Scope:** this audit was kept deliberately short. It covers the strongest candidate for each capability, and I made a decision for each and moved on.

**Licence rule:** MIT, Apache-2.0, BSD and ISC are preferred. A repository that is merely visible on GitHub is not treated as open source.

## Decision summary

| Capability | Candidate(s) | License (registry) | Maintenance | Decision | Reason |
|---|---|---|---|---|---|
| Deterministic PRNG | ArchVerse `createSeededRng` (Mulberry32) | in-repo | — | **REUSE** | CLAUDE.md requires all randomness to come from it. |
| Event total order | ArchVerse `compareSimulationEvents` convention (time, seq, id) | in-repo | — | **ADAPT** | Same ordering rule, applied to an integer-µs heap. |
| Priority queue for the DES | `flatqueue` 3.1.0 | ISC | active (2026-06) | REJECT | It takes a single numeric priority, so a deterministic tie-break would have to be packed into a float. Our own 40-line binary heap with a `(timeUs, seq)` comparator is clearer and adds no dependency. |
| | `tinyqueue` 3.0.0 | ISC | quiet since 2024 | REJECT | Same reasoning. |
| Directed graph utilities (cycles, reachability) | `@dagrejs/graphlib` 4.1.0 | MIT | active | REJECT | Phase 12 already has Tarjan SCC in `validation.ts`, and BFS takes about 20 lines. A dependency would duplicate code that is already tested. |
| | `graphology` 0.26.0 | MIT | 2025 | REJECT | Too broad for our needs; it also pulls in the `events` polyfill. |
| Discrete-event simulation framework | `simjs` 2.0.3 | MIT | last release 2022 | REJECT | Unmaintained and untyped. Its process model relies on generators and its own RNG, which violates the single-PRNG rule. It also has no seekable replay. |
| | SimPy | MIT | active | REJECT | Python-only. Used only as a conceptual reference (event-loop pattern). |
| Kafka semantics | `kafkajs` 2.2.4 | MIT | no release since 2023 | REJECT | It is a protocol client for real brokers. Phase 13 is an educational model and must not speak the Kafka protocol. |
| LRU cache | `lru-cache` 11.6.0 | BlueOak-1.0.0 | active | REJECT | The license is permissive but is not on the preferred list. More importantly, it reads `performance.now()` for TTL. The model needs a simulated clock and eviction/expiration counters. A `Map`-based LRU is about 60 lines. |
| Data structures | `js-sdsl` 4.4.2 | MIT | 2024 | REJECT | Not needed. |
| Queueing theory and capacity analysis | Analytical M/M/c formulas | — | — | **BUILD (documented)** | Capacity is estimated from *measured* service time × slots instead of closed-form queueing assumptions, so every estimate traces back to telemetry. |
| Graph editor, persistence, validation, templates | Phase 12 Workbench (`@xyflow/react` 13.1.0, MIT) | MIT | — | **REUSE** | Extended additively: optional routing and edge fields, new config keys. |
| Persistence | Phase 12 dual adapter (`node:sqlite` / Postgres), migrations, repository pattern | in-repo | — | **REUSE** | Additive migration 006 for experiments. |
| Charts | ArchVerse `Sparkline` and SVG | in-repo | — | **REUSE** | No chart library was added. |
| Validation | Zod v4 | MIT | — | **REUSE** | Covers experiment records, workloads, faults, and the new document fields. |

## New dependencies

**None.** Every Phase 13 capability is composed from in-repo infrastructure: PRNG, ordering convention, Workbench domain, persistence, UI primitives. The remaining code is small and purpose-built, and each piece has its own unit tests.

## Notes on "do not create a second simulation engine"

I evaluated extending `SimulationEngine` (2,679 lines, fixed 50 ms tick) to support DAG fan-out, joins and async consumers. I rejected it, for three reasons:

1. Its generic chain advances each request along a single `nextNode` pointer, and most of its private state machine assumes that. Fan-out would mean rewriting the core loop that Phase 3–11 scenes, lessons and labs depend on, and those labs are covered by byte-identical baseline tests.
2. Its tick quantization is what forced Phase 12's 10 ms workaround.
3. Its scenario model has no notion of messages, partitions or replication.

The flow model therefore lives **inside the canonical simulation package** (`src/engine/simulation/flow/`). It reuses the PRNG, the ordering convention and the purity and determinism rules, and it is the Workbench's execution mode. `SimulationEngine` stays the execution mode for scenes, lessons and labs. ADR-13.1 records this decision and its trade-off.
