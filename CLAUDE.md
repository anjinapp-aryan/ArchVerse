# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Next.js version warning (from AGENTS.md)

This repo runs Next.js 16 (App Router), which has breaking changes versus older versions. Read the relevant guide in `node_modules/next/dist/docs/` before writing Next-specific code. Dynamic route `params` are a `Promise` and must be awaited (see `src/app/learn/[pathId]/page.tsx`). `next dev` rewrites `AGENTS.md`; leave that block alone.

## Commands

```bash
npm run dev            # Next dev server
npm run typecheck      # tsc --noEmit (strict)
npm test               # Vitest: all of tests/unit/**/*.test.ts (node env, no DOM)
npm run build          # next build --webpack (production; output: standalone unless VERCEL=1)
npm run test:e2e       # Playwright (Chromium); auto-starts `npm run start` on :3000, so build first

npx vitest run tests/unit/phase11LabFramework.test.ts      # single unit file
npx vitest run -t "KILL_NODE"                              # by test name
npx playwright test tests/e2e/phase11Labs.spec.ts          # single e2e file (needs a fresh build)

npm run db:migrate     # SQLite / Postgres migrations
npm run factory:worker # standalone AI content factory worker
```

There is no lint script; `typecheck` + tests + build are the quality gates. Playwright's web server uses SQLite at `./data/archverse-e2e.db` by default (`E2E_*` env overrides in `playwright.config.ts`). The `@/` alias maps to `src/`.

## Architecture

### Hard boundaries (enforced by tests)

- `src/engine/simulation/` must be pure TypeScript: no `three`, `react`, `zustand`, DOM, timers, `Date.now` or `Math.random`. `tests/unit/simulationDeterminism.test.ts` greps the source for these, including the bare words `window` and `document` in code and string literals, so avoid them even as variable names. Keep `src/engine/lessons/`, `src/engine/labs/` and `src/engine/schematic/` DOM- and Three.js-free as well.
- There is exactly one persistent Three.js `WebGLRenderer` (`src/engine/core/renderer.ts`, mounted by `src/components/viewport/PersistentViewportHost.tsx`). Never create a second one or recreate it on view changes; hide or pause instead.
- All randomness goes through `createSeededRng` (`src/engine/simulation/prng.ts`).

### Deterministic simulation (`src/engine/simulation/`)

`SimulationEngine` is a seekable replay, not a live mutable loop. A frame is a pure function of `(time, SimulationScenario, SimulationConfig)`. `evaluateAt` replays ticks from the nearest snapshot checkpoint (LRU `SnapshotCache`) and memoizes frames. The cache key comes from `buildSimulationCacheKey`; any new scenario or config field must be added there, or the cache will serve stale frames.

- `simulationRuntime.ts` holds the shared engine singleton. `getSceneSimulationProfile(sceneId, preset)` maps a scene id to a topology config and scenario. `selectSceneSimulationFrame(sceneId, t, preset, interventions?)` is the single entry point used by the viewport controller, the telemetry, inspection and lesson panels, and the LLD panel.
- Topologies: `DEFAULT_DEMO_TOPOLOGY_CONFIG` (demo rack), `topologies.ts` (distributed web platform), `lessonTopologies.ts` (`lesson-request-journey`). The engine special-cases the standard 4-node topology and the request-journey topology. Anything else runs as a generic chain.
- Learner interventions (Phase 11) live in `labInterventions.ts`. `applyLabInterventions` is a pure transform that folds slider overrides into the config and chaos events into the scenario: faults, `trafficWindows`, `cacheFlushes`, `linkFaults`, `requestTimeoutMs`. With no interventions, output must stay byte-identical to the baseline; a test enforces this.
- `telemetrySeries.ts` derives rolling metric buckets (rps, p50/p95, error %, hit %, queue depth) from a frame's event log.

### Visual engine and viewport

`src/engine/core|camera|materials|geometry|primitives|scenes` build the 3D scenes from 15 procedural primitives. `src/engine/viewport/viewportController.ts` drives rendering, picking and overlays. It reads the Zustand store imperatively. `simulationAdapter.ts` maps frames to 3D packets and beacons; it imports `three`. `src/engine/schematic/` is the renderer-neutral `SchematicFrame` contract (normalized 0..1 layout, Zod-validated). `schematicAdapter.ts` converts engine frames to it without Three.js, and `src/components/viewport/Schematic2DViewport.tsx` renders it as SVG.

### Content

- Lessons (`src/engine/lessons/`): declarative `LessonDefinition` with a Zod schema. Cross-validation requires chapters and steps to be time-contiguous, and component and connection ids to exist. Optional `liveControls`, `chaosTriggers` and `guidedExperiments` default to `[]`. `REQUEST_JOURNEY_LESSON` is the flagship lesson; dynamic lessons come from the factory runtime registry (`src/engine/factory/runtimeRegistry.ts`).
- LLD (`src/engine/lld/`): `LLDBlueprint` schemas, the blueprint catalog, an HLD↔LLD navigation stack, and a projection of the HLD simulation onto LLD stages.
- Interactive labs (`src/engine/labs/`): `LabDefinition` (Zod, with defaults) names a `LabKernel` by id. A kernel is a pure `init/step/snapshot` model, and `step` must return new state without mutating its input. `LabSession` replays from the seed with checkpoints. `compareLabRuns` and `sweepLabParameter` give baseline-vs-experiment comparisons and parameter sweeps. Kernels and definitions live in `kernels/` and `definitions/`, registered in `labRegistry.ts`. They are served at `/labs/[labId]` via `src/components/lab/LabWorkspace.tsx`.

### Architecture Workbench (`/workbench`, Phases 12–13)

A learner-built architecture graph (React Flow canvas) that is simulated, analyzed and compared. It does not use the 3D viewport.

- **Document model** (`src/engine/workbench/`):
  - `ArchitectureDocument` stays at `schemaVersion` 1. New fields must be optional and additive, for example node `routing`, edge `weight`, `condition`, `optional` and `timeoutMs`.
  - `componentCatalog.ts` defines the component kinds and their config fields. `graphOps.ts` holds the pure edits (connect, updateEdge, setNodeRouting). Also here are `validation.ts`, `serialization.ts` and `templates.ts`.
- **Compiling a document** (`src/engine/workbench/flow/`):
  - `compileFlowGraph` turns a document into an `ExecutionGraph`.
  - Edge modes come from the kinds at each end (`routing.ts` `edgeModeFor`), checked in this order:
    1. a source broker or queue gives `consume` (so broker→queue is consume, and the queue republishes)
    2. a target broker or queue gives `publish`
    3. storage→storage gives `replication`
    4. anything else is `sync`
  - `deriveWorkload` reads the workload settings from the document.
- **Flow engine** (`src/engine/simulation/flow/`, pure and subject to the simulation boundary rules):
  - A discrete-event engine on an integer-microsecond clock, with a seeded RNG and a `(time, seq)` heap.
  - `runFlowSimulation(graph, workload, faults)` stores telemetry in immutable 500 ms buckets.
  - `flowWindowAt(run, t, span)` is a pure read over completed buckets only, so seeking is exact and order-independent. Tests rely on the prefix property: a run stopped at T equals the first T of the full run.
  - Each run has a `fingerprint`, which replay compares.
  - `FLOW_LIMITS` caps the work. A run that hits a cap has `status: "truncated"`.
  - Values the model does not cover are `null`. The UI must show them as n/a, never 0.
  - This engine is separate from the Phase 11 `SimulationEngine`. `src/engine/workbench/simulation/` is the older Phase 12 adapter onto that engine; only tests use it now.
- **Intelligence** (`src/engine/workbench/intelligence/`): deterministic rules with no AI and no currency.
  - `analyzeArchitecture` produces findings with evidence and a basis (measured, inferred or projected), a capacity table, the critical path and trade-offs. Thresholds are in `thresholds.ts`.
  - `compareRuns` checks fairness (seed, workload, faults, engine version, coverage) and gives a verdict per metric.
- **Experiments**:
  - Defined in `src/engine/workbench/experiments/` (Zod `ExperimentRecordSchema`) and `src/server/workbench/experiment*.ts`, served by the API at `src/app/api/workbench/experiments/`, and stored in migration 006.
  - A record stores inputs plus a fingerprint, never telemetry. Replay gives one of three verdicts: reproduced, engine-changed or diverged.
- **UI** (`src/components/workbench/`):
  - `SimulationPanel.tsx` hosts the dock tabs. `flowRuns.ts` and `flowView.ts` hold the run and view helpers.
  - State lives in `src/state/useWorkbenchStore.ts`. `loadDocument` resets `comparisonBaseline`, `flowWorkload` and `flowFaults`; re-set them if a flow must keep them.
  - Below 1024 px the simulation dock starts collapsed. Below 768 px the panels sit behind the Palette, Inspect and Simulate tabs.

### State

- `src/state/useWorkspaceStore.ts` is the single large Zustand store for the 3D workspace shell: scene, timeline clock, camera, selection, lesson progress, LLD navigation, and Phase 11 lab state (`viewportMode` persisted to `localStorage`, `activeOverrides`, `activeChaosEvents`, derived `labInterventions`, `highlightedControlId`).
- `src/state/useLabStore.ts` holds learner input for `/labs` pages only. Metrics are always derived from the runtime, never stored.

### Server side

- `src/server/database/` is a dual adapter: `node:sqlite` (local, containers) or Postgres (`DATABASE_PROVIDER=postgres` + `DATABASE_URL`, used for Vercel/Neon), with versioned migrations.
- Learning, auth and persistence are in `src/server/learning/`. The AI content factory pipeline is in `src/server/factory/`. Security headers and rate limiting are in `src/server/security/`, and logging, metrics and env validation in `src/server/observability/`.
- API routes are under `src/app/api/`.
- Production requires `ARCHVERSE_SESSION_SECRET` (at least 32 characters). See `src/server/observability/env.ts` for all `ARCHVERSE_*` variables.

### Tests

Notes on running tests:

- Playwright reuses a server already listening on :3000 (`reuseExistingServer` outside CI). Rebuild, and stop any stale server, before running e2e against changed code.
- E2E runs rewrite the committed screenshots in `docs/phases/phase11-4-screenshots/` and `phase12-screenshots/`. Restore those files with a targeted `git restore -- <path>` unless the screenshots are meant to change.
- On Windows, Vitest sometimes fails every suite with "Cannot read properties of undefined (reading 'config')". This is a loader flake; rerun.
- `simulationDeterminism.test.ts` scans `src/engine/simulation/` recursively, `flow/` included.

Unit tests are grouped by phase (`tests/unit/phaseN*.test.ts`) and cover determinism, schemas, performance budgets and persistence (SQLite plus `@electric-sql/pglite`). E2E specs in `tests/e2e/` rely on `data-testid` attributes and check for WebGL and console errors.

## Further docs

`docs/ARCHITECTURE.md`, `docs/TECHNOLOGY_DECISIONS.md`, `docs/REUSE_AUDIT.md`, `docs/ROADMAP.md` and `docs/phases/`. The project follows REUSE → ADAPT → COMPOSE → BUILD: audit existing libraries before adding a dependency.
