# Phase 14: Completion Report

## Platform Stabilization & Intelligent System Design Learning

**Verdict: PASS WITH LIMITATIONS.** All Definition-of-Done items are met. The remaining limitations are listed under [Limitations](#limitations).

## Delivered

### Challenges

There are five challenges in `src/engine/challenges/definitions/`. Each is declarative, Zod-validated, versioned and cross-validated against the curriculum and templates.

| Id | Title | Difficulty | Starter template | Starter score | Reference score |
|---|---|---|---|---|---|
| `api-caching` | Design an API with caching | foundation | three-tier | fails (10) | passes (100) |
| `url-shortener` | Design a scalable URL shortener | intermediate | three-tier | fails (35) | passes (100) |
| `async-orders` | Design an asynchronous order pipeline | intermediate | sync chain | fails (40) | passes (100) |
| `resilient-service` | Design a resilient service with redundant dependencies | advanced | sync chain | fails (38) | passes (100) |
| `read-replicas` | Design a read-heavy application with replicas | intermediate | three-tier | fails (15) | passes (100) |

Scores are out of 100 and the pass score is 70. They are from Agent 2's report, measured before the review hardening. The new gates carry weight 0, so they cannot change a score, but they can make a design fail. The unit tests confirm that every starter still fails and every reference still passes. Reference solutions are in `tests/unit/helpers/phase14References.ts`.

Each challenge has:
- an objective and a scenario
- requirements, constraints and expected properties
- 3 to 5 hints
- one to three fixed scenarios (workload, seed, and an optional traffic spike or kill-each fault)
- 8 to 11 criteria
- lesson references, each with a "why"
- prerequisites

### Assessment

`assessChallenge(challenge, document)` in `src/engine/challenges/assessChallenge.ts` is pure and deterministic. It reuses `parseArchitectureDocument`, `validateArchitecture`, `compileFlowGraph`, the Phase 13 flow engine (`runFlowSimulation`, `flowWindowAt`) and `analyzeArchitecture`.

- **Criterion types:**
  - `metric`: a closed vocabulary of 14 metrics. Each has one documented derivation in `METRIC_DERIVATIONS`.
  - `no-finding`: a Phase 13 intelligence rule must not fire.
  - `requires-kinds`: a structural gate.
  - `integrity`: a structural gate against masking.
  - `validation`.
- **Output:**
  - overall score and per-dimension scores
  - passed, failed and unsupported criteria
  - for each criterion: basis (measured, structural, inferred or unsupported), observed value, rule text, explanation, `Evidence[]`, affected components, and a suggestion with a lesson link on failure
  - warnings, Phase 13 findings, and run fingerprints
  - versions: `assess-1.0.0`, the challenge version, the flow engine version and the intelligence version
  - a canonical document fingerprint
- **Grading inputs:** the challenge owns the workload. The learner's client rps, read ratio and seed are ignored for grading.
- **Speed:** about 5 to 15 ms per scenario run in Node. The perf test budget is under 3 s per challenge.

### Learning integration

- **Lesson pages** show a "Practice this" block, derived from `challengesForLesson` with no copied content.
- **Challenge pages:**
  - `/challenges` lists the catalog with status, best score, the recommended next challenge and per-path progress.
  - `/challenges/[id]` shows the instructions, the criteria in plain words, progressive hints, lesson links and attempt history.
- **Dashboard** has an "Architecture challenges" section.
- **Top navigation** has a "Challenges" link.
- **Progress** covers started, completed (sticky), attempt history, best score, objectives completed, the recommended next challenge, and progress by learning path.

### Workbench integration

- **Entry:** `/workbench?challenge=<id>` loads the starter. `?attempt=<id>` resumes a submitted attempt.
- **Simulation dock:** pre-set to the primary scenario workload.
- **`ChallengePanel`:**
  - "Check design" runs the same assessment in the browser, as a local preview.
  - "Submit for assessment" sends the design to the server, which re-scores it.
  - Results show dimensions, criteria, evidence, and clickable affected components that select the node on the canvas.
  - Retry, Reset to starter and Back to challenge.
- **Mobile:** below 768 px the panel is a fourth "Challenge" tab.
- **Without `?challenge`**, the Workbench is unchanged from Phase 13.

### Persistence and API

- **Migration 007** `007_phase14_challenges` is additive, in both SQLite and Postgres. It adds the `challenge_progress` and `challenge_attempts` tables, both with a foreign key to `learners(id)` and `ON DELETE CASCADE`.
- **Endpoints:** `GET /api/challenges/progress`, `POST /api/challenges/:id/start`, `GET|POST /api/challenges/:id/attempts` and `GET /api/challenges/:id/attempts/:attemptId`.
- **Security:**
  - Same-origin checks and body caps on writes. Submissions have their own lower rate-limit scope.
  - The server always re-scores. A client-sent score is never trusted.
  - Anonymous learners are allowed, as in the Workbench.
  - Another learner's attempt returns 404.
  - Up to 50 attempts are kept per learner and challenge, pruned inside the transaction.

## Verification (actual runs)

| Gate | Result |
|---|---|
| Baseline at `21faecf`, before Phase 14 (temporary detached worktree) | typecheck passed; unit tests 57 files, 698 tests, 0 failures |
| `npm run typecheck` (final) | pass |
| Full unit suite (final, run once) | **61 files, 784 tests, 0 failures** |
| Focused suites: `phase14*`, `phase13*`, simulationDeterminism | 12 files, 294 tests, pass |
| `npm run build` (final) | pass |
| `tests/e2e/phase14Challenges.spec.ts` | **4 of 4 pass** (details below) |
| Full Playwright suite (final) | **82 passed, 0 failed, 0 flaky** (first run had 81 tests; the read-replicas journey added 1) |
| Phase 11–13 regression | Included in the full suite, all green. The Phase 13 experiment replay (`wb-replay-verdict`) and the `phase13Experiments` unit tests pass. `git diff` on `src/engine/simulation`, `src/engine/workbench`, `src/server/workbench` and `src/app/api/workbench` is empty. |

The four Phase 14 browser tests are:

- **Full learner journey:** lesson, challenge, Start, Workbench, simulate, Check, Submit (fails), edit an affected component through the inspector, Retry and resubmit, two attempts in history, status shown on `/challenges`.
- **Read-replicas:** lesson link, Start, starter fails. A reference design is then submitted through the API and passes. It is reopened in the Workbench through `?attempt=`, shows as passed, and simulates. The status shows completed.
- **404 and no panel:** an unknown challenge returns 404, and the Workbench without `?challenge` has no challenge panel.
- **Mobile smoke:** the Challenge tab is reachable.

**Baseline versus regression:** the baseline had no failures, and the final runs have no failures, so there are no Phase 14 regressions. QA made one fix during its first run, a CSS layout fix in challenge mode. At 1280×720 the canvas cell had collapsed to 49 px and React Flow's pane intercepted clicks on the panel. The challenge-mode canvas row is now `minmax(280px, 1fr)`.

## Review outcome

The Sonnet reviewer found 3 high and 9 medium issues; the main ones are below. Every high finding was fixed and has a pinning test in `tests/unit/phase14Fairness.test.ts`.

**Fixed:**
- **Kill-each decoy cap.** All matching components are now failure-tested, and the check fails closed above 12.
- **Optional-edge masking.** New `integrity` gate.
- **Storage-bypass branches** (first-success decoys). Caught by the same `integrity` gate.
- **Unsettled requests.** Required `arch.successRatio ≥ 0.9` gate.
- **Write coverage.** Now required in every challenge.
- **Progress upsert race.** Now an atomic merge in SQL, tested on both dialects (medium).
- **Attempt-id regex mismatch** between the Workbench page and the server (low).

**Accepted and documented (medium and low):**
- Each submission runs several simulations synchronously. The only guard is the rate limit.
- Invalid documents are stored verbatim, up to 256 KiB.
- A JSONB NUL edge case on Postgres.
- Attempts scored against an older challenge version have no staleness banner.
- The document fingerprint is 32-bit FNV-1a, so a collision is possible. It is provenance only, never used for deduplication.
- Prerequisites are advisory, not enforced by the server.
- The "Check design" preview runs on the main thread.

## Architecture

- **Contracts:** `src/engine/challenges/challengeTypes.ts`: `ChallengeDefinition`, `CriterionCheck`, `AssessmentResult`, `CriterionResult`, `ChallengeProgress` and `ChallengeProgressOverview`, plus the HTTP contract.
- **Persistence:** migration 007 only, additive.
- **Dependencies added:** none. `package.json` and the lockfile are unchanged.
- **Reuse audit:** see `PHASE_14_REUSE_AUDIT.md`. Everything is reused or composed; only the rubric engine is newly built.

## Limitations

1. **Write coverage is approximate.** The engine does not expose an exact offered-write count, and adding one would change Phase 13 fingerprints. Loss of 50% or more is always caught; loss up to about 20% (n=400, p=0.3) can pass undetected. This is pinned by test (ADR-14.9).
2. **Read correctness is checked indirectly.** It relies on the integrity gate, the completion gate, cache hit rate and storage read rates. There is no per-request "served from source of truth" signal.
3. **The capacity budget counts only instances × concurrency.** Queue capacity, cache capacity and replica counts are not costed.
4. **The intelligence rule `spof-database` ignores redundancy achieved through first-success routing.** Resilience is therefore graded by measured kill-each runs instead.
5. **Assessment runs synchronously on the request thread.** The only guard is the rate limit.
6. **Only five challenges exist,** by design. Prerequisites only shape the recommendation.

## Agent usage

| Agent | Model | Role |
|---|---|---|
| Lead | Opus | Inspection, contract, ownership, review fixes, docs, final gates |
| Scout | Haiku | Read-only integration map |
| Baseline | Haiku (worktree) | Ran on the wrong commit (`aa1ad06`); the lead reran the baseline on `21faecf` |
| Agent 2 | Sonnet | Challenges, assessment, migration 007, service, API, unit tests, reconciliation report |
| Agent 3 | Sonnet | Challenge pages, Workbench challenge mode, lesson, dashboard and nav integration, e2e spec |
| QA | Sonnet | Build, Phase 14 e2e, full regression, screenshot restore |
| Reviewer | Sonnet | One independent review plus the write-count investigation |

A separate Claude session also edited Phase 14 files during implementation. Agent 2 reconciled those edits: it kept the additive type and limit changes, set the attempt cap to 50, and removed a duplicate migration 007. Migration 007 is declared exactly once per dialect, and a test asserts it. The migration tests no longer contain hand-maintained counts. Applied migrations are compared by version with the `SQLITE_MIGRATIONS` registry, and the backup schema version is the latest registry version. The (version, name) lists in the Phase 7 and Phase 9 tests are kept. Phase 13 looks migration 6 up by version. After this change the five affected suites pass: 63 tests.

## Git safety

- **Branch:** `feature/phase-11`.
- **Commit:** `18a4c2e added phase 14` was created at 22:58 under the repository's git identity, and `origin/feature/phase-11` points to it. The lead and the subagents did not run commit or push. The commit contains all Phase 14 work up to the review fixes.
- **Uncommitted at report time:**
  - `docs/phases/PHASE_14_ARCHITECTURE_DECISIONS.md` (modified: ADR-14.9 added)
  - `docs/phases/PHASE_14_COMPLETION_REPORT.md` (new)
  - `tests/unit/phase7PersistenceAndAuth.test.ts` and `tests/unit/phase9DatabaseBackupAndMigrations.test.ts` (modified: migration assertions now come from the registry)
- Nothing was reset, cleaned or discarded, and no branch was switched. The only restores were targeted restores of e2e-regenerated screenshot PNGs under `docs/phases/phase11-4-screenshots`, `phase12-screenshots` and `phase13-screenshots`.
- Nothing was deployed.

## Documentation

- `docs/phases/PHASE_14_EXECUTION_PLAN.md`
- `docs/phases/PHASE_14_ARCHITECTURE_DECISIONS.md`
- `docs/phases/PHASE_14_REUSE_AUDIT.md`
- `docs/phases/PHASE_14_COMPLETION_REPORT.md`
