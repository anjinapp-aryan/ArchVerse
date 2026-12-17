# Phase 14: Architecture Decision Records

All ADRs below are Accepted (lead decision, Phase 14).

## ADR-14.1: Challenges are declarative, versioned data validated by Zod

**Decision.** A `ChallengeDefinition` (`src/engine/challenges/challengeTypes.ts`) holds:

- the text a learner reads: objective, scenario, requirements, constraints, expected properties, hints
- a starter: an existing Workbench template plus config overrides
- fixed scenarios: workload and an optional fault
- typed criteria
- a pass score, lesson references and prerequisites

The registry parses every definition at module load and cross-validates it. The checks are: unique ids, scenario references exist, lesson references exist in the curriculum, the starter template exists, and the starter compiles.

**Consequences.** Adding a challenge is a data change with no UI work. A bad definition fails at load and in unit tests, not in front of a learner.

## ADR-14.2: Assessment is a pure function of (challenge, document) that reuses the Phase 13 pipeline

**Decision.** `assessChallenge(challenge, document)` runs these steps:

1. Parse, validate and compile the document with the existing Workbench pipeline.
2. Run the Phase 13 flow engine once per scenario. A `kill-each` scenario runs once per matching component.
3. Run `analyzeArchitecture` on the run.
4. Evaluate the criteria.

It never throws on learner input. An unsimulatable design returns `status: "invalid"`, a null score and the validation issues.

The same function runs in the browser ("Check design" preview) and on the server (submission). Because it is deterministic, the preview equals the stored result for the same inputs.

**Consequences.**

- No second simulation engine is introduced.
- Phase 13 timing, buckets and limits are untouched.
- The Phase 11 engine is not involved at all.

## ADR-14.3: The challenge owns the workload

**Decision.** Assessment workloads (rps, duration, read ratio, seed, key space, skew, faults) come only from the challenge scenario. The learner's `ClientCluster` rps and read ratio, and the document seed, are ignored for grading. A warning says so when they differ.

The Workbench dock is pre-set to the primary scenario workload, so the learner's own simulations match what will be graded.

**Consequences.** A learner cannot pass by lowering the offered load or by picking a lucky seed.

## ADR-14.4: Points come from evidence, never from component presence

**Decision.** Criteria are a closed set of check types:

| Check | Basis | Passes when |
|---|---|---|
| `metric` | measured or structural | A metric from a closed vocabulary meets the threshold. Each metric has one documented derivation. |
| `no-finding` | inferred | The named Phase 13 intelligence rules do not fire. |
| `requires-kinds` | structural | A component of a required kind is reachable from the client. It is a weight-0 required gate: it can only make a design fail and never earns points. |
| `validation` | structural | Workbench validation reports no errors. |

Two further protections:

- Efficiency is graded with a capacity-slot budget (`topology.capacitySlots`), so over-provisioning loses points instead of buying them.
- A cache earns credit only through measured effects (hit rate, lower storage read rate, latency).

Unsupported criteria are excluded from the score's denominator and listed separately, together with the reason.

**Scoring.** `score = round(100 × earned / Σ weight of non-unsupported criteria)`. A design passes when it reaches `passScore` and every `required` criterion passes. Every criterion result carries:

- its rule text
- the observed value
- `Evidence[]`, the same type as Phase 13 findings
- the affected component ids
- the basis
- on failure, a suggestion and a link to a lesson

## ADR-14.5: Versioning and reproducibility

**Decision.** Every result records:

- `assessmentVersion` (`assess-1.0.0`)
- `challengeVersion`
- the flow engine and intelligence versions
- a canonical `documentFingerprint`, which excludes names, positions and timestamps
- the fingerprint of every scenario run

Attempts store the submitted document and the full result.

**Consequences.** Any stored score can be re-derived and explained. A change to rubric semantics bumps a version, and old attempts stay readable as historical records.

## ADR-14.6: Server-authoritative scoring with existing ownership rules

**Decision.** `POST /api/challenges/:id/attempts` accepts only `{ document }`. The server re-runs the assessment; a score sent by the client is never trusted.

The endpoints reuse the Workbench security rules:

- same-origin checks on writes
- body size caps
- learner cookies, with anonymous learners allowed as in the Workbench
- per-learner ownership: another learner's attempt returns 404

Assessment submissions have their own, lower rate-limit scope because each one runs several simulations.

## ADR-14.7: Additive persistence (migration 007)

**Decision.** Migration 007 adds two tables, `challenge_progress` and `challenge_attempts`, for both SQLite and Postgres. Both have foreign keys to `learners(id) ON DELETE CASCADE`.

- `challenge_progress` holds one row per learner and challenge: status, best score, attempt count, and the started, completed and last-attempt times.
- `challenge_attempts` holds the attempt history, capped per learner and challenge, with the oldest attempts pruned.
- Completion is sticky: once a challenge is passed, a later failed attempt does not un-complete it.

No existing table changes.

**Consequences.** Earlier databases migrate forward without any data change. Phase 7 lesson and assessment progress is unaffected.

## ADR-14.8: Learn ↔ Workbench linking through references, not copied content

**Decision.** Each challenge points at existing curriculum lessons through `lessonRefs` (path, course, lesson, and a "why" sentence). `challengesForLesson(lessonId)` derives the reverse link that lesson pages display. Failed criteria link to the relevant lesson.

The Workbench enters challenge mode through `?challenge=<id>` (the starter) or `?challenge=<id>&attempt=<attemptId>` (resume from a submitted attempt). Without those parameters, the Workbench behaves as in Phase 13.

**Consequences.** Lesson content is not duplicated. Challenge mode composes with the existing editor, simulation dock and intelligence tabs.

## ADR-14.9: Review hardening (gaming vectors)

The independent review found several ways to game the grading. Each one now fails, and each has a pinning test in `tests/unit/phase14Fairness.test.ts`.

| Vector | Decision |
|---|---|
| A `kill-each` scenario failed only the first N components, so decoys placed first could hide the real single point of failure. | All client-reachable matching components are failure-tested, up to `CHALLENGE_LIMITS.maxFaultTargets` (12). Above that limit the check fails closed: there is no score and the criterion fails. |
| Optional edges turn lost reads or writes into "degraded successes". | New structural `integrity` check, a required gate with weight 0 in every challenge. It fails when an edge into a database, replica set, shard ring, broker or queue is optional. |
| A weighted or first-success branch that never reaches storage answers requests without touching data. | The same `integrity` check fails when a weighted or first-routed node with a path to storage also has a sync branch that cannot reach storage. |
| Requests left unsettled at the end of a run are invisible to the error-rate and latency metrics. | New required gate in every challenge: `arch.successRatio` (completed ÷ offered) of at least 0.9. |
| Dropped writes. | `storage.writeCoverage` is now required in every challenge. |
| Concurrent submissions could regress `best_score` or un-complete a challenge (read-modify-write). | The progress upsert merges against the stored row in SQL: completion is sticky, the best score is a maximum, `attempt_count = attempt_count + 1`, and `completed_at` and `started_at` use COALESCE. Tested on SQLite and pglite. |

### Write-coverage limitation (accepted, documented)

The flow engine exposes only total offered requests. It has no read/write split. Adding a counter would change the `total.architecture` hash, which would change every Phase 13 fingerprint and break replay of saved experiments.

The expected write count is therefore `n·p`, with a 2-sigma binomial tolerance (`writeFloor`, `writeCoverageValue`). What the check guarantees:

| Write loss | At threshold 0.9 | Pinned by |
|---|---|---|
| Total (100%) | Always detected | Unit test |
| 50% or more | Always detected | Unit test |
| Up to about 20% (n=400, p=0.3) | Can pass undetected | Unit test, so tightening it is a deliberate version bump |

The `integrity` and `requests-complete` gates close the main paths by which writes go missing without surfacing as failures.
