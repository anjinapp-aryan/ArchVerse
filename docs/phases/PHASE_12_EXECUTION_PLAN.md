# Phase 12 — Architecture Workbench: Execution Plan

Lead: Opus (architecture, contracts, integration, review coordination). Implementation: Sonnet agents.
Branch: `feature/phase-11` (tree was clean at start; Phase 11 already committed). No commits, pushes or deploys.

## Decision summary (details in PHASE_12_ARCHITECTURE_DECISIONS.md)

- Canvas: **@xyflow/react 13.1.0 (MIT)**, installed. v13 API note: change handlers use `changes.applyTo(items)`; there is no `applyNodeChanges`. `addEdge`, `Handle`, `Position`, `Background`, `Controls`, `MiniMap`, `Panel`, `ReactFlowProvider`, `useReactFlow().screenToFlowPosition` exist.
- No other new dependency. Undo/redo = bounded immutable snapshot stack in the Zustand store (documents are structurally shared, so snapshots are cheap). Auto-layout not needed (templates carry positions).
- One canonical model: `ArchitectureDocument` (`src/engine/workbench/workbenchTypes.ts`). React Flow nodes/edges are **derived** from it every render (memoized); canvas callbacks write back through store actions only.
- Simulation: reuse the existing `SimulationEngine` (generic-chain path) + `applyLabInterventions` (Phase 11). No new engine.
- Persistence: new `workbench_architectures` table (additive migration v5, SQLite + Postgres), learner ownership via the existing anonymous/registered learner cookie (`getOrCreateLearnerForWrite`).

## Shared contracts (written by lead — do not change signatures without lead)

| File | Contents |
|---|---|
| `src/engine/workbench/workbenchTypes.ts` | `ArchitectureDocument`, node/edge types, Zod schemas, limits, `ValidationReport`, `ConnectResult` |
| `src/engine/workbench/componentCatalog.ts` | 15 kinds (Phase 4 `PrimitiveType`), simulation role, config field specs, `allowedTargets` |
| `src/engine/workbench/graphOps.ts` | pure ops: add/update/move/remove/duplicate/connect/canConnect/updateEdge/rename/createEmptyDocument |
| `src/state/useWorkbenchStore.ts` | canonical store: document, selection, dirty/persisted, bounded history, `nodeStatus` overlay |
| stubs | `validation.ts`, `serialization.ts`, `templates.ts` (B); `InspectorPanel.tsx`, `ArchitectureLibrary.tsx` (D); `SimulationPanel.tsx` (E) |

## Workstreams and file ownership

| Agent | Model | Owns (only these files) |
|---|---|---|
| A — audit & decisions | Sonnet | `docs/phases/PHASE_12_REUSE_AUDIT.md`, `docs/phases/PHASE_12_ARCHITECTURE_DECISIONS.md` |
| B — domain | Sonnet | `src/engine/workbench/{validation,serialization,templates,index}.ts`, `tests/unit/phase12WorkbenchDomain.test.ts` |
| C — canvas & shell UI | Sonnet | `src/app/workbench/**`, `src/components/workbench/{WorkbenchApp,ArchitectureCanvas,ComponentPalette,WorkbenchNode,WorkbenchToolbar,workbench.css}*`, nav entry in `src/components/learning/PlatformTopNav.tsx` |
| D — inspector & persistence | Sonnet | `src/components/workbench/{InspectorPanel,ArchitectureLibrary,workbenchApi}.tsx?`, `src/server/workbench/**`, `src/app/api/workbench/**`, migrations v5 (both dialects), `src/server/database/types.ts` table lists, `tests/unit/phase12WorkbenchPersistence.test.ts` |
| E — simulation | Sonnet | `src/engine/workbench/simulation/**`, `src/components/workbench/SimulationPanel.tsx` (+ private helpers prefixed `sim`), `tests/unit/phase12WorkbenchSimulation.test.ts` |
| F — QA (after integration) | Sonnet | `tests/e2e/phase12Workbench.spec.ts`, screenshots under `docs/phases/phase12-screenshots/` |
| Review | Opus | read-only; findings to lead |

Lead owns: contracts above, integration fixes, `docs/phases/PHASE_12_COMPLETION_REPORT.md`, `docs/ROADMAP.md` line.

## Test-id contract (used by F)

- Shell: `workbench-root`, `workbench-empty-state`.
- Palette (C): `workbench-palette`, `workbench-palette-search`, `palette-item-{Kind}` (click = add node; drag = drop at point), `template-{templateId}`.
- Canvas (C): `workbench-canvas`, `wb-node-{nodeId}`, `wb-undo`, `wb-redo`, `wb-delete`, `wb-duplicate`, `wb-fit`, `wb-connection-error`.
- Inspector (D): `workbench-inspector`, `inspector-label`, `inspector-field-{configKey}`, `inspector-edge-latency`, `inspector-connect-target` (select) + `inspector-connect-button`, `inspector-delete`, `workbench-validation`, `validation-summary`, `validation-issue-{CODE}`.
- Library (D): `wb-name-input`, `wb-save`, `wb-save-status`, `wb-new`, `wb-open`, `wb-library-dialog`, `wb-library-item-{id}`, `wb-library-open-{id}`, `wb-library-duplicate-{id}`, `wb-library-delete-{id}`, `wb-confirm-delete`, `wb-export`, `wb-import-input`, `wb-import-error`.
- Simulation (E): `workbench-sim-panel`, `sim-blocked`, `sim-coverage`, `sim-play`, `sim-pause`, `sim-reset`, `sim-time`, `sim-rps`, `sim-metric-{p95|rps|error|hit|queue}`, `sim-chaos-target`, `sim-chaos-{kill|latency|sever|spike|flush}`, `sim-compare`, `sim-node-row-{nodeId}`.

## Dependencies and integration sequence

1. Lead: contracts + stubs + typecheck green (done before agents start).
2. Parallel: A, B, C, D, E. D's server validation and E's adapter call B's functions by contract; B lands first in practice.
3. Lead integrates: typecheck, focused unit tests, `next build`.
4. F writes and runs Playwright journey + responsive screenshots; lead fixes integration bugs.
5. Independent Opus review → fix critical/high → full gates → completion report.

## Acceptance criteria

Create → Build → Connect → Configure → Validate → Save → Reload/Reopen → Simulate → Experiment → Compare → Export/Import works in Playwright on a production build; typecheck, full Vitest suite, build green; Phase 11 e2e still green; no open critical/high review findings; unsupported simulation coverage shown explicitly, never fabricated.
