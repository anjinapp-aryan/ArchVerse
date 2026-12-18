# Phase 12 - Architecture Workbench: Architecture Decision Records

Status of all ADRs: Accepted (lead decision, Phase 12). Candidate evidence is in `PHASE_12_REUSE_AUDIT.md`.

## ADR-1: React Flow (@xyflow/react 13.1.0) as the canvas

**Context.** Learners need a typed node/edge editor with drag-drop, connect validation, pan/zoom, minimap. Building one from scratch is large; alternatives were commercial, copyleft, imperative or freeform.
**Decision.** Use `@xyflow/react` (MIT, already installed) for rendering and interaction only. Use v13 APIs (`changes.applyTo(items)`, `isValidConnection`, `screenToFlowPosition`). Keep the default attribution visible.
**Consequences.** One new dependency, one CSS import. We own all semantics (connect rules, validation, undo). Upgrading xyflow only touches the canvas component.

## ADR-2: One canonical `ArchitectureDocument`; React Flow state is derived

**Context.** Two sources of truth (our model and React Flow's) cause desync, hard undo and hard server validation.
**Decision.** `ArchitectureDocument` (`src/engine/workbench/workbenchTypes.ts`) is the only state. Nodes/edges for React Flow are derived (memoized) each render; canvas callbacks (move, connect, delete) call store actions that run pure `graphOps`. React Flow's internal selection/dimension state is not persisted.
**Consequences.** Documents are immutable and structurally shared, which makes undo, save, export and simulation trivial. Cost: a mapping layer and care to avoid re-render churn on drag (move batched on drag end or throttled).

## ADR-3: Reuse Phase 4 `PrimitiveType` ids with a light workbench catalog

**Context.** The Phase 4 primitives define the 15 component kinds, but importing the primitive catalog pulls `three` into the editor bundle.
**Decision.** `componentCatalog.ts` defines the same 15 ids (category, simulation role, config field specs, `allowedTargets`) with no `three` import. A unit test asserts the id set equals Phase 4 `PrimitiveType` so the two cannot drift.
**Consequences.** Editor bundle stays free of Three.js; vocabulary is shared with 3D scenes and lessons. A new Phase 4 primitive fails the sync test until the catalog is updated (intended).

## ADR-4: Expose only configuration that has a simulation effect

**Context.** Fields with no effect mislead learners and make "compare" experiments meaningless.
**Decision.** Each catalog config field must map to a parameter of the existing simulation config (for example cache capacity/TTL, service latency, replica count, timeout). Descriptive fields are limited to label and notes.
**Consequences.** Smaller inspector, honest feedback. Adding a field requires wiring it to the engine and a test.

## ADR-5: Simulate the primary request path through the generic-chain engine plus Phase 11 interventions

**Context.** A new engine would duplicate Phase 3 determinism work; arbitrary graphs (fan-out, async, queues) exceed what the engine models.
**Decision.** Resolve the primary request path (entry node to terminal along `allowedTargets`-valid synchronous edges), project it into a `SimulationConfig` handled by the generic-chain path (`buildTopologyPlan`), and apply learner experiments via `applyLabInterventions` / `ChaosEvent` (kill node, latency, sever link, traffic spike, cache flush). Components off the path are explicitly marked "not simulated" and a coverage indicator (`sim-coverage`) says how much of the graph is covered; if no valid path exists the panel shows `sim-blocked`. Cache hit rate comes from the existing saturating `cacheCapacity` / `cacheTtlMs` model; nothing is fabricated. Any new config field is added to `buildSimulationCacheKey`.
**Consequences.** Deterministic, seekable, comparable runs for free. Limitation: branches, async consumers and multi-region topologies are not simulated and are labelled as such. The adapter lives in `src/engine/workbench/simulation/` and must stay free of `three`, `react`, timers and `Math.random`.

## ADR-6: Undo/redo as a bounded snapshot stack (limit 100)

**Context.** zundo was evaluated (MIT) but adds a dependency for little gain.
**Decision.** The Zustand workbench store keeps `past`/`future` arrays of `ArchitectureDocument` snapshots, capped at 100 entries. Drag moves coalesce into one history entry. Loading/importing a document clears history.
**Consequences.** About 40 lines, no dependency, cheap thanks to structural sharing. Selection and viewport are not part of history.

## ADR-7: Persistence in a new `workbench_architectures` table (migration v5)

**Context.** Learners must save and reopen designs, including anonymous learners holding only a cookie.
**Decision.** Additive migration v5 for SQLite and Postgres. Rows are owned by the learner id resolved through the existing learner cookie logic (`getOrCreateLearnerForWrite`, anonymous `archverse_anon` or registered session). API under `/api/workbench`, using existing http/security helpers and rate limiting. The server re-validates the document (Zod plus semantic validation) on every read and write and never trusts client-supplied ownership. Limits: 50 architectures per learner, 256 KiB per document. Delete and read are scoped by owner.
**Consequences.** No change to existing tables; older databases migrate forward. Anonymous learners lose designs if the cookie expires (same as other learning data; export is the escape hatch). Both dialect migrations and `types.ts` table lists must be updated and tested (SQLite and pglite).

## ADR-8: Versioned JSON import/export

**Context.** Learners want portability and backup; imports are untrusted input.
**Decision.** Export is JSON with `schemaVersion: 1`. Import parses with strict Zod (unknown keys rejected, size and count limits), then runs the semantic checks (valid kinds, existing edge endpoints, config within spec, no duplicate ids). A successful import becomes a new unsaved document with freshly generated ids and a cleared owner, never overwriting an existing saved record. Errors surface at `wb-import-error`.
**Consequences.** Safe against malformed or hostile files; future formats handled by a migration function keyed on `schemaVersion`.

## ADR-9: Route `/workbench`, "Architect" nav item, no second app shell, no WebGL

**Context.** CLAUDE.md mandates exactly one persistent Three.js renderer and forbids recreating it on view changes.
**Decision.** Add `src/app/workbench/` rendered inside the existing learning shell, with an "Architect" item in `PlatformTopNav`. The route creates no WebGL context, no canvas renderer and does not import `three`; the persistent renderer host is untouched (hidden or paused as on other non-3D routes). Simulation visuals use SVG/DOM and the existing `Sparkline`.
**Consequences.** No GPU cost on this route; e2e can assert no WebGL context is created. Phase 11 behaviour on `/` and `/labs` is unaffected.
