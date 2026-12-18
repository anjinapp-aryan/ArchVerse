# Phase 14: Reuse Audit

Order of preference: REUSE → ADAPT → COMPOSE → BUILD. **Outcome: no new dependencies. `package.json` and the lockfile are unchanged.**

## Reused as is

| Need | Existing capability |
|---|---|
| Architecture editing | Workbench canvas, palette and inspector (`src/components/workbench/`, `useWorkbenchStore`) |
| Starting architectures | `instantiateTemplate` (`src/engine/workbench/templates.ts`) plus `applyNodeOverrides` (`flow/workload.ts`) |
| Structural validation | `parseArchitectureDocument`, `validateArchitecture`, `compileFlowGraph` |
| Simulation | Phase 13 flow engine: `runFlowSimulation`, `flowWindowAt`, `FLOW_ENGINE_VERSION`, run fingerprints |
| Bottlenecks and trade-offs | Phase 13 intelligence: `analyzeArchitecture` findings, evidence, recommendations and the `unsupported` list |
| Identity and ownership | `resolveCurrentLearner`, `getOrCreateLearnerForWrite`, anonymous cookie learners, `assertSameOrigin` |
| Abuse protection | `enforceRequestRateLimit`, `readJsonBody` size caps, `handleRouteError` / `jsonNoStore` |
| Persistence | `getDatabaseAdapter` (SQLite and Postgres), versioned migrations |
| Curriculum links | `LEARNING_PATHS` in `publicCurriculum.ts` (lesson ids are validated at load) |
| Schemas | Zod 4 (already a dependency) |
| Visual identity | `.drafting-sheet-grid`, `PlatformTopNav`, drafting primitives, Instrument Serif / Geist / Geist Mono |

## Adapted

- **Learning progress.** The existing tables (`lesson_progress`, `assessment_attempts`) model quiz answers per curriculum assessment. They have no place for a submitted architecture, a versioned rubric result or a fingerprint. Challenge progress is therefore stored in two additive tables that key on the same `learners(id)`, with the same ownership and cascade rules. This adds storage, not a second identity or progress system. Dashboard and lesson pages read challenge progress next to lesson progress.
- **Workbench page.** Gains the optional `?challenge=` and `?attempt=` query parameters. Without them, the page behaves exactly as it did in Phase 13.

## Built (no suitable existing capability)

- **Challenge definitions and the assessment engine.** Rubric-based grading of architectures against measured simulation results is domain-specific. General-purpose rule engines (for example json-rules-engine, ISC) were considered and rejected: the rules are a dozen typed comparisons over the existing telemetry, and an extra engine would add a dependency and an untyped DSL without making grading more traceable.

## Licenses

No new third-party code was added, so no license changes.
