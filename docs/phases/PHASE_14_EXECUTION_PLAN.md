# Phase 14: Execution Plan

## Platform Stabilization & Intelligent System Design Learning

Phase 14 connects the capabilities that already exist (Learn, Lab, Atlas, Workbench) into one learning loop:

> learn a concept → open a related challenge → edit the starter architecture in the Workbench → simulate → submit → receive a deterministic, evidence-based assessment → retry → see progress.

No new editor, simulation engine or renderer is introduced.

## Starting state

- Branch `feature/phase-11`. The working tree was clean when Phase 14 started; Phase 13 was already committed (`21faecf`). Nothing was reset, restored or discarded.
- Reused building blocks:
  - The Workbench document model (`schemaVersion` 1).
  - The validation, compile and template pipeline.
  - The Phase 13 flow engine (`runFlowSimulation`, `flowWindowAt`).
  - The Phase 13 intelligence rules (`analyzeArchitecture`).
  - The learner and auth model (anonymous and registered learners, cookies, same-origin checks, rate limiting).
  - The dual SQLite/Postgres adapter and its migrations.
  - The curriculum (`publicCurriculum.ts`).

## Scope

| # | Deliverable | Where |
|---|---|---|
| A | Four architecture challenges (declarative, Zod-validated, versioned) | `src/engine/challenges/definitions/` |
| B | Deterministic assessment engine | `src/engine/challenges/assessChallenge.ts` |
| C | Challenge progress and attempt history (migration 007, additive) | `src/server/challenges/`, `src/app/api/challenges/` |
| D | Learn ↔ Workbench integration (lesson "Practice this" block, challenge pages, Workbench challenge mode) | `src/app/challenges/`, `src/components/challenges/`, `src/components/workbench/ChallengePanel.tsx` |
| E | Feedback loop: failed criteria give evidence, affected components, a suggestion and a lesson link; the learner can retry | Challenge panel and challenge detail page |

Out of scope: LLM grading, a large challenge catalog, any redesign of Learn, Lab, Atlas or Workbench, and changes to Phase 11 or Phase 13 engine timing.

## Work split

| Owner | Model | Responsibility |
|---|---|---|
| Lead | Opus | Repository inspection, the shared contract (`challengeTypes.ts`), file ownership, integration, QA, docs |
| Scout | Haiku | Read-only map of persistence, auth, learning progress, UI entry points and e2e helpers |
| Agent 2 | Sonnet | Challenge definitions, registry, assessment engine, migration 007, service, API routes, unit tests |
| Agent 3 | Sonnet | Challenge pages, Workbench challenge mode, lesson and dashboard integration, navigation, e2e spec |
| Reviewer | Sonnet | One independent review after integration |

Ownership did not overlap. Agent 2 owned the `src/engine/challenges/**` implementation, `src/server/challenges/**`, `src/app/api/challenges/**`, the migrations and the `phase14*` unit tests. Agent 3 owned `src/app/challenges/**`, `src/components/challenges/**`, the Workbench UI files, the lesson, dashboard and nav components, and the `phase14` e2e spec. The lead owned the contract and the docs.

## Verification plan

1. Focused unit tests: `phase14*`, `phase13*`, the persistence and migration suites, and simulation determinism.
2. `npm run typecheck`.
3. The full unit suite, run once.
4. `npm run build`.
5. Playwright: the `phase14Challenges` journey plus the Phase 12 and Phase 13 Workbench specs as regression checks.
6. One independent review. Critical and high findings are fixed.
