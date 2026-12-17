# Phase 13 Completion Report: Advanced Simulation & Architecture Intelligence

**Verdict: PASS WITH LIMITATIONS**

Branch `feature/phase-11` on base commit `cc9127a`. Nothing has been committed, pushed or deployed.

## 1. What was delivered

### A. Request-flow engine (`src/engine/simulation/flow/`)

A discrete-event engine that runs on an integer-microsecond clock and executes any Workbench architecture as a directed graph. Pure TypeScript: no DOM, Three.js, timers or wall clock.

- **Routing** (per node): fanout (parallel calls, join on the required children), sequential, weighted (smooth weighted round-robin) and first.
- **Edges:** optional conditions (read or write), weights, timeouts, and optional edges that degrade a request instead of failing it.
- **Failure propagation:** failures and timeouts propagate along edges. Each request has a deadline, and the engine bounds call depth (24) and cycles.
- **Telemetry:** stored in 500 ms buckets with mergeable counters and log histograms. Seeking is an exact, order-independent pure read. `flowWindowAt` counts only completed buckets, so nothing after the playhead leaks into a seek. A run stopped at time T has buckets identical to the first part of the full run (the prefix property).
- **Fingerprint:** FNV-1a over the run totals plus the time series, so two runs can be checked for identical output.
- **Safety limits** (`FLOW_LIMITS`): events, live requests, traces, spans per trace, messages per partition and buckets. A run that hits a limit is marked `truncated`.

### B. Event-driven model

- **Broker (Kafka-like):** partitions, one consumer group per consume edge, and partitions assigned to consumers as `p % min(C,P)`.
  - Each group keeps one in-flight message per partition and commits offsets contiguously.
  - Retries use exponential backoff and are head-of-line.
  - Messages that exhaust their retries go to a dead-letter queue (DLQ).
- **Work queue:** competing consumers.
- **Backpressure:** a backlog-capacity limit rejects new publishes when full.
- **Async does not block HTTP:** a request's latency covers only the publish round trip, never the consumers' work.
- **Pipelines:** a broker can feed a queue, which republishes what it receives.

### C. Component telemetry

Measured at architecture, component and edge level:

- **Cache:** LRU with TTL, hit rate, fill level and evictions.
- **Database:** reads and writes, replicas, configured lag versus observed lag, stale reads.
- **Infrastructure:** worker and connection pools, queues.

Values the model does not cover are `null`, shown as "n/a" or "not modeled", and never as zero.

### D. Architecture intelligence (`src/engine/workbench/intelligence/`)

Deterministic rules, with no AI and no currency. Each finding carries:

- the evidence: metric, value, threshold and source
- a basis: measured, inferred, projected or unsupported
- a recommendation: action, expected effect, assumptions and relative cost
- its limitations

The analysis also produces capacity rows, the critical path and trade-offs.

### E. Comparison and experiments

- **Comparison:** `compareRuns` compares a baseline with a variant.
  - It checks fairness: same seed, workload, fault schedule, engine version and coverage (both runs complete, same simulated duration).
  - It gives per-metric verdicts within a noise tolerance, plus findings that were resolved, introduced or persist.
- **Experiments:**
  - Stored in migration 006 (`workbench_experiments`, SQLite and Postgres) and validated with Zod at the API boundary.
  - A record holds the inputs and a fingerprint, not the telemetry.
  - Replay gives one of three verdicts: reproduced, engine-changed or diverged.
  - Experiments can be exported and imported, and invalid imports are rejected with an error.

### UI (Workbench simulation dock)

- **Tabs:** Overview, Components, Connections, Messaging, Traces, Intelligence, Compare and Experiments.
- **Inspector:** routing policy, plus edge weight, condition, optional and timeout.
- **Canvas:** shows edge modes and badges on bottleneck components.
- **Navigation:** a finding can take you to the component it concerns.
- **Layout:** the Engineering Atlas style is kept, and the dock is responsive at 1440, 1024, 768, 390 and 360 px.

### Templates

`fanout-aggregator`, `kafka-pipeline` and `read-replica-cqrs`.

## 2. Verification

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm test` (full Vitest) | 57 files, **698/698 passed** |
| Phase 13 unit tests (7 files) | **202/202 passed** |
| `npm run build` | passed |
| Phase 13 e2e (`tests/e2e/phase13Workbench.spec.ts`: journeys 1–5, keyboard tabs, routing/condition edits, no WebGL on `/workbench`, 5 responsive sizes) | **14/14 passed**. After the second-review fixes, the Phase 12 and Phase 13 specs were rerun: **30/30 passed** |
| Full Playwright regression | **77/78 passed**, run before the second-review fixes; those fixes touch only Workbench code. The 1 failure is pre-existing (see below) |
| Phase 11 engine untouched | `git diff -- src/engine/simulation/*.ts src/engine/core src/engine/viewport` is empty. The 50 ms timing is unchanged. |
| Boundary scan | `simulationDeterminism.test.ts` now scans `src/engine/simulation/` recursively, including `flow/` |

**Pre-existing failure.** The test `phase11Phase4Visual.spec.ts › 1024x900 3d` fails with "metrics strip overlaps toolbar". The same test also fails on a clean worktree of the unmodified base commit `cc9127a`, so Phase 13 did not cause it. Phase 13 changes no files outside the Workbench, flow, intelligence, experiments, server and test areas.

Screenshots are in `docs/phases/phase13-screenshots/`: Intelligence and Compare, at five sizes, for both the full page and the dock. The full regression run rewrites the Phase 11.4 and Phase 12 screenshot folders, so those test-run changes were restored file by file.

## 3. Independent review and fixes

The first review (Opus) found 1 high, 8 medium and 9 low issues, and no critical ones. All high and medium issues are fixed, each with a covering test:

| Issue | Fix |
|---|---|
| **HIGH** A broker feeding a queue discarded messages | `edgeModeFor` checks the source kind first, so the edge is `consume` and the queue republishes. Covered by a unit test and an end-to-end integration test. |
| `flowWindowAt` counted events after the playhead | It now uses completed buckets only |
| A second kill window dropped scheduled wake-ups | Wake-ups are tracked per node in a set |
| A zero traffic-spike multiplier stopped arrivals for good | Arrivals now resume at the end of the zero-rate window (`trafficWindowEndAt`) |
| Database nodes never served stale reads | Stale reads now apply wherever a replication model exists |
| The fingerprint was too weak | It now hashes totals for the architecture, components and edges, plus the time series |
| A work queue gave a false "idle consumers" finding | The rule is skipped for queues, and lag advice for queues says to add consumers |
| SPOF detection ignored routing | Fanout and sequential children count as required; weighted and first children count as alternatives; optional edges are ignored |
| A cache with no downstream connection could never fill | New finding `cache-no-backend` and a compiler note; the capacity advice is suppressed for it |
| A compiler note wrongly said condition and optional are ignored on publish edges | The note now applies only to consume and replication edges |
| Comparisons ignored a truncated run or different coverage | New fairness check `sameCoverage` |

A second review pass (Sonnet) covered the UI layer and these fixes. Its results are in section 5.

## 4. Remaining limitations

- **Simplified semantics:**
  - The broker follows Kafka-like semantics, not Kafka's: no rebalancing delay, no exactly-once delivery, and no ordering across partitions.
  - Replication models staleness from lag only: no quorums, conflicts, failover or promotion.
- **Overview stats are live at the playhead.**
  - Before you press play or scrub, they show "n/a".
  - The Components, Connections and Messaging tables default to the whole run.
- **Cold caches:** short runs start with an empty cache, so a "low hit rate" finding can reflect warm-up rather than the configuration.
- **Test runner:** Vitest occasionally fails to load suites on Windows ("Cannot read properties of undefined (reading 'config')") when started with `--no-file-parallelism`. The default parallel run is stable.
- **Experiments:** limited to 600 KiB each and 50 per learner. Replay depends on the engine version.

## 5. Second review (Sonnet)

The second pass found 1 high and 12 medium issues. It confirmed that `edgeModeFor`, `cache-no-backend`, `sameCoverage` and the complete-bucket logic in `flowWindowAt` are correct. Every finding is fixed:

**Experiments**

| Issue | Fix |
|---|---|
| **HIGH** An unreadable import file or a replay error was silently dropped | Import, open and confirm-open all catch errors and show them. Import is disabled while a request is in flight. |
| Saving an imported experiment could overwrite a stored experiment with the same id | An imported experiment gets a fresh id when saved |
| A slow, older experiment-list response could overwrite a newer one | List requests are numbered and stale responses are ignored |
| A failed first list load never retried | It retries the next time the tab opens |

**Simulation panel and tables**

| Issue | Fix |
|---|---|
| The playhead could sit past the end when a run got shorter | The playhead is clamped to the run length |
| Empty buckets were plotted as 0% errors | They are left out of the plot |
| Utilization the model does not measure was written as "0% util" on the canvas | Left blank on the canvas |
| An empty workers field applied a 0-worker override | An empty field, or a value below 1 worker, is rejected. A cache capacity of 0 is still allowed. |
| Inactive tabs had `aria-controls` pointing at panels that did not exist | Only the active tab has `aria-controls` |
| A component without utilization showed "source" | Only the client shows "source"; other components show n/a |
| An edge with no telemetry showed 0 in every column | It shows n/a |
| "Load baseline into canvas" cleared the baseline, workload and faults | They are restored after the load, so later comparisons stay fair |

**Engine and analysis**

| Issue | Fix |
|---|---|
| SPOF detection treated read-only and write-only children of weighted or first routing as alternatives | Each operation (read, write) is checked separately |
| SPOF detection cached results that depended on where a cycle was cut, so they depended on visit order | Those results are no longer cached |
| A zero-rate window added an extra arrival exactly at its end, and a gap drawn before the window could land inside it | The next gap is drawn at the rate where arrivals resume, and a gap landing inside a zero-rate window is drawn again from the window's end. A test confirms the window receives no arrivals. |
