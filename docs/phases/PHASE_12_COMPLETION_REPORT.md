# Phase 12 — Architecture Workbench: Completion Report

**Verdict: PASS WITH LIMITATIONS.** The full workflow (Create → Build → Connect → Configure → Validate → Save → Reopen → Simulate → Experiment → Compare → Export/Import) works and is covered by Playwright on a production build. There are no open critical or high review findings. The remaining limitations are about how the simulation is modeled and how the editor works on narrow screens; they are documented in section 14.

## 1. Executive summary

`/workbench` ("Architect" in the top nav) is a node-based engineering editor built into the existing platform shell. Learners can:

- start from scratch or from one of 6 templates;
- place and connect the 15 existing Phase 4 primitives;
- configure only settings that change the simulation;
- see validation feedback;
- save architectures to their learner account (anonymous learners included);
- run the existing deterministic simulation engine with Phase 11 interventions and compare baseline against experiment;
- export and import versioned JSON.

The phase added no second engine, no second renderer and no WebGL on this route (a test asserts this).

## 2. Product functionality delivered

- **Canvas:** palette with search and categories, click-to-add and drag-and-drop, handle-drag connections with a live validity check and an explanation when a connection is rejected, selection of nodes and edges, move, delete, duplicate, undo/redo (bounded to 100 steps), zoom/pan/fit, snap grid and minimap. Edges carry a direction arrow and a latency label. Nodes show health, utilization, a bottleneck flag and a "not simulated" flag. New nodes are placed in the nearest free slot so they never stack.
- **Inspector:** per-kind fields with ranges, units and help text; label editing; a keyboard- and mobile-accessible "Connect to…" control; a connection list; edge latency; the architecture description.
- **Validation:** errors block simulation (EMPTY, NO_INGRESS, NO_PATH, INVALID_CONNECTION, CYCLE, INVALID_CONFIG). Warnings (DISCONNECTED, UNREACHABLE, MULTIPLE_CLIENTS, BRANCHING, NO_PERSISTENCE, CAPACITY) and info (NO_CACHE, SINGLE_INSTANCE) do not. Clicking an issue selects the affected component.
- **Simulation dock:**
  - play, pause, reset, 1×/4× speed and a scrubber;
  - traffic control;
  - per-node worker overrides and a cache-capacity override;
  - failure injection: kill, latency ×5, sever link, traffic spike ×3, cache flush;
  - metrics with sparklines: p95, throughput, error %, cache hit %, queue depth;
  - a per-component table;
  - a baseline-vs-experiment comparison table;
  - a coverage panel listing what is and is not simulated.
- **Library:** name and rename, save (Ctrl/Cmd+S), status ("Not saved yet" / "Unsaved changes" / "Saving…" / "Saved"), new and open (with a guard against discarding changes), a list dialog, duplicate, delete with confirmation, a `?id=` deep link, and a warning before closing the page with unsaved changes.

## 3. Reuse audit results and licenses

The full audit is in `PHASE_12_REUSE_AUDIT.md`.

| Candidate | License | Decision |
|---|---|---|
| @xyflow/react 13.1.0 (+ @xyflow/system 1.0.2) | MIT (verified in `node_modules/@xyflow/react/LICENSE`) | **REUSE**: the only new dependency |
| zundo 2.3.0 | MIT | REJECT: a 40-line bounded snapshot stack covers undo, because documents are immutable |
| @dagrejs/dagre 3.1.5 | MIT | DEFER: templates carry their own positions |
| elkjs 0.12.2 | EPL-2.0 OR GPL-3.0+ | REJECT: copyleft, 8.2 MB |
| @excalidraw/excalidraw 0.18.1 | MIT | REJECT: 46.8 MB freeform whiteboard, not a typed graph editor |
| rete 2.0.6 | MIT | REJECT: plugin-heavy, weaker React 19 fit |
| JointJS / GoJS / maxGraph / react-diagrams | MPL-2.0 / commercial / Apache-2.0 (0.x) / MIT | REJECT (reasons in the audit) |

The React Flow attribution badge stays visible.

## 4. Architecture decisions

There are 9 ADRs in `PHASE_12_ARCHITECTURE_DECISIONS.md`:

1. React Flow is the canvas.
2. One canonical `ArchitectureDocument`. React Flow nodes and edges are derived from it, and canvas callbacks write back only through store actions.
3. The editor reuses the Phase 4 `PrimitiveType` ids and a lightweight catalog that does not pull in `three`. A sync test checks it against `PRIMITIVE_DEFINITIONS`.
4. Only settings that change the simulation are exposed.
5. The simulation follows the primary request path on the existing generic-chain engine and Phase 11 interventions.
6. Undo/redo is a bounded snapshot stack.
7. Additive migration v5, learner ownership, and re-validation on both read and write.
8. Versioned, strict import and export.
9. A dedicated route with no WebGL; the persistent renderer is untouched.

## 5. Agents and their contributions

| Agent | Model | Contribution |
|---|---|---|
| Lead | Opus | Repo inspection; npm, license and API checks on React Flow v13; shared contracts (`workbenchTypes`, `componentCatalog`, `graphOps`, `useWorkbenchStore`); execution plan; integration; review remediation; final gates; this report |
| A: audit | Sonnet | `PHASE_12_REUSE_AUDIT.md`, `PHASE_12_ARCHITECTURE_DECISIONS.md` |
| B: domain | Sonnet | `validation.ts`, `serialization.ts`, `templates.ts`, domain tests |
| C: canvas/UI | Sonnet | `/workbench` page, `WorkbenchApp`, `ArchitectureCanvas`, `ComponentPalette`, `WorkbenchNode`, `WorkbenchToolbar`, CSS, nav entry |
| D: inspector/persistence | Sonnet | Migration v5 (SQLite and Postgres), `src/server/workbench`, API routes, `workbenchApi`, `ArchitectureLibrary`, `InspectorPanel`, persistence tests |
| E: simulation | Sonnet | `src/engine/workbench/simulation`, `SimulationPanel`, simulation tests |
| F: QA | Sonnet | `tests/e2e/phase12Workbench.spec.ts` (16 tests), screenshots. Found and fixed a real bug: a fixed draft id `arch-draft` caused cross-learner 409 conflicts on save |
| Reviewer | Opus (independent, read-only) | 16 findings; see section 13 |

No agent failed or hit its quota.

## 6. Domain model and integration design

- `ArchitectureDocument { schemaVersion: 1, id, name, description, templateId?, seed, nodes[{id, kind, label, position, config}], edges[{id, source, target, latencyMs}], createdAt, updatedAt }`.
- The Zod schema is strict. Limits: 60 nodes, 120 edges, 256 KiB, coordinates within ±100k.
- Ids are deterministic (`kind-slug-n`).
- Positions are presentation-only and never reach the simulation.
- Ids that the engine treats specially (`ingress-gateway`, `compute-rack`, `cache-node`, `storage-stack`) are rejected on import.
- All topology changes are pure functions in `graphOps.ts`.
- The store adds selection, dirty and persisted state, history, and a transient `nodeStatus` / `unsimulatedEdgeIds` overlay. Derived metrics are never stored in the document.

## 7. Editor functionality

See section 2. Keyboard shortcuts:

- Ctrl/Cmd+Z: undo
- Ctrl/Cmd+Shift+Z or Ctrl+Y: redo
- Ctrl/Cmd+D: duplicate
- Delete/Backspace: delete the selection
- Ctrl/Cmd+S: save

Shortcuts are ignored while you are typing in a field or while a modal dialog is open.

## 8. Templates

All 6 templates come from one spec-driven builder, and all validate with zero errors:

| Template | Path |
|---|---|
| `three-tier` | Client → LB → Service → DB |
| `scalable-web` | Client → DNS → CDN → Gateway → LB → Service ×4 → Cache → DB |
| `microservices` | Gateway → Discovery → Orders → Payments → DB, with an Orders → Broker → Workers branch (BRANCHING warning, shown as not simulated) |
| `cache-aside` | Client → Gateway → Service → Cache Cluster → DB |
| `event-driven` | Client → Gateway → Ingest → Broker → Workers → DB |
| `read-heavy` | Client → LB → Service → Cache → Replica Set ×3 |

## 9. Persistence

- **Table:** `workbench_architectures`, created by migration `005_phase12_workbench_architectures` on SQLite and Postgres. The migration is additive.
- **API:**
  - `GET /api/workbench/architectures`: list
  - `POST /api/workbench/architectures`: create, or update an architecture you own
  - `GET`, `PUT`, `DELETE /api/workbench/architectures/[id]`
- **Rules:**
  - Writes require a same-origin request and are rate-limited; list reads are rate-limited too.
  - Ownership follows the existing learner cookie, so anonymous learners can save as well.
  - Another learner's id returns 404 on read and 409 on write.
  - The server re-validates documents on every read and write; corrupt rows are skipped.
  - Each learner can keep at most 50 architectures. Requests over 256 KiB get 413.
  - The server sets `updatedAt` and keeps `createdAt`.
- **Import:** the file is size-checked before it is read, parsed strictly, and becomes a new unsaved document with a fresh id.
- **Backups:** the backup script still restores v4 (pre-Phase-12) backups; the new table is optional for older schema versions.

## 10. Simulation integration

`buildWorkbenchSimulation(doc)` works as follows:

- **Path:** it starts at the first Client Cluster and follows the first outgoing edge of each node to build the primary request path. Only path nodes and edges are sent to the engine. Everything else is listed as "not simulated", and its edges are drawn dashed on the canvas.
- **Node settings:** `maxConcurrency = concurrency × instances`, `baseProcessingMs = processingMs`, `maxQueueCapacity = queueCapacity`, `transitMs` = edge latency, and gateway `timeoutMs` → `requestTimeoutMs`.
- **Traffic and cache:** the client's rps and the first cache's capacity and TTL become Phase 11 overrides (`rps`, `cacheCapacity`, `cacheTtlMs`), so the existing saturating hit-rate model applies.
- **Experiments:** experiment overrides and chaos events are appended after the baseline and resolved last-write-wins by `applyLabInterventions`.
- **Engine:** a dedicated `SimulationEngine` instance (the same class) evaluates frames. The cache key covers the node and connection content, so edits never get stale frames.
- **Tick:** 10 ms. The existing 50 ms tick added about 50 ms per hop, which made latencies 4–8× too high.
- **Playback:** state updates once per 100 ms of simulated time, not once per animation frame.
- **Cache metrics:** the hit metric and its comparison row read "n/a" when no cache is on the path; no zero is shown in its place.

## 11. Testing results (final run, 2026-12-17)

| Gate | Result |
|---|---|
| `npm run typecheck` | clean |
| Phase 12 unit tests | 73/73: domain 44, simulation 10, persistence 19 (SQLite, PGlite and API routes) |
| Full Vitest suite | **50 files / 493 tests passed** |
| `npm run build` | green; `/workbench` and both API routes are built |
| Phase 12 Playwright | 16/16, and 48/48 when repeated 3× in parallel to check for flakiness |
| Full Playwright regression | **64/64 passed**: Phase 4–11 suites, labs, shell, LLD, learning platform, studio, production QA |

The Playwright journey covers:

1. Add 6 components.
2. Check validation errors before connecting, then connect.
3. Configure cache capacity and service workers.
4. Check that validation reports 0 errors.
5. Rename and save.
6. Reload and reopen through `?id=` and through the Open dialog.
7. Play the simulation.
8. Change traffic and check that telemetry and the comparison change.
9. Kill the service and check that errors appear.
10. Reset.
11. Export the JSON (schemaVersion 1, 6 nodes) and re-import it.
12. Check that importing a schemaVersion 2 file is rejected.

Other Playwright tests cover editing (move, duplicate, delete, undo/redo, edge selection by click and delete, fit, rejected connection), connecting by dragging a handle on the canvas, the 6 templates, the library (duplicate and delete with confirmation), 5 viewport widths, and the absence of a WebGL context.

## 12. Responsive screenshots

The screenshots are in `docs/phases/phase12-screenshots/`: `workbench-1440.png`, `workbench-1440-simulating.png`, `workbench-1024.png`, `workbench-768.png`, `workbench-390.png` and `workbench-360.png`. None of the 5 widths overflows horizontally.

- **≥1024 px:** three columns plus the simulation dock.
- **768–1023 px:** a stacked layout with a collapsible palette.
- **<768 px:** Palette / Inspect / Simulate tabs under the canvas. Adding and connecting work without dragging.

Fixes made after inspecting the screenshots:

- a smaller minimap, hidden below 1280 px;
- the simulation dock capped at max(200 px, 30 dvh);
- a delayed fit-to-view after a template loads;
- a lower minimum zoom (0.15) so wide templates fit;
- new nodes placed in free slots.

## 13. Independent review findings

The reviewer was an Opus agent that had not written any of the code.

**Fixed:**

| # | Severity | Issue | Fix |
|---|---|---|---|
| 1 | HIGH | Typecheck failed in the e2e file | Fixed by agent F |
| 2 | HIGH | Inspector number fields snapped values mid-keystroke | Live commits only for complete, in-range, on-step values; full commit on blur/Enter; the field is never overwritten while focused |
| 3 | MED | v4 backups could not be restored | Minimum kept at 4; newer tables optional |
| 4 | MED | False "crit" cache-hit alarm with no cache on the path | Metric and comparison row hidden |
| 5 | MED | Dashed "not simulated" edges were inferred from endpoints | Now use the exact `unsimulatedEdgeIds` |
| 6 | MED | Re-render on every animation frame, plus `JSON.stringify` | 100 ms buckets; key memoized |
| 8 | MED | List GET had no rate limit | Added |
| 10 | LOW | Engine special-id collision | Rejected on import |
| 11 | LOW | Worker override capped at 512 | Now 512 × 64 |
| 14 | LOW | `markSaved` used a timestamp comparison | Now compares document identity |
| 15 | LOW | Pending rename lost on save; no unload warning | Rename committed before save; `beforeunload` guard added |
| 16 (part) | LOW | Shortcuts still edited the canvas behind modal dialogs | Shortcuts disabled while a modal is open |

**Also fixed during QA:**

- Clicking an edge on the canvas did not select it: v13 did not reliably emit edge select changes, so `onEdgeClick` was added.
- The fixed draft id caused cross-learner conflicts (agent F).

**Accepted, open, and not critical or high:**

| # | Severity | Issue |
|---|---|---|
| 7 | MED | A drag still re-runs validation and the plan build. The plan identity stays stable, so no frames are re-evaluated. |
| 8 (part) | MED | The list endpoint still parses full documents, bounded by 50 × 256 KiB. |
| 9 | LOW | The 50-architecture cap can be exceeded slightly by parallel creates on Postgres. |
| 12 | LOW | Arrival jitter differs slightly between an rps experiment and editing the client's rps. |
| 13 | LOW | The CAPACITY warning checks every reachable node, not only the simulated path. |
| 16 (rest) | LOW | Mobile tabs have no arrow-key navigation, and some landmarks are duplicated. |

## 14. Remaining limitations

- **One simulated request path.** The engine's generic chain follows one path per request. Branches, fan-out and asynchronous messaging are drawn and validated, but they are not simulated, and the UI says so explicitly. A load balancer's instances are modeled through the target's Instances setting.
- **One global cache hit rate,** derived from the first cache on the path. CDN edge caching, DNS caching and replication lag are not modeled; each component's modeling note says this.
- **Tick quantization.** Latency includes about 10 ms of tick granularity per hop.
- **Narrow screens.** Below 768 px the canvas is an overview. Editing happens in the Inspect tab, and the header uses about 330 px of height.
- **Experiments are not saved.** What-if overrides and failures live in the session; the topology and its configuration are what get saved.
- **Side effect of the regression run.** The Phase 11 regression e2e run rewrote 2 existing screenshots in `docs/phases/phase11-4-screenshots/` (`1024x900-3d.png`, `1440x760-smoke-active.png`). They were left as they are; revert them with `git restore` if you want the originals.

## 15. Modified and new files

**Modified:**

- `package.json`, `package-lock.json` (`@xyflow/react` 13.1.0)
- `src/components/learning/PlatformTopNav.tsx` (Architect nav item)
- `src/server/database/migrations/{sqlite,postgres}Migrations.ts` (v5)
- `src/server/database/types.ts` (persisted tables)
- `scripts/db-backup-restore.mjs`
- `tests/unit/{phase7PersistenceAndAuth,phase9DatabaseBackupAndMigrations,phase9PostgresAndWorkerIntegration}.test.ts` (migration count 5)
- `docs/ROADMAP.md`
- the 2 Phase 11 screenshots noted in section 14

**New:**

- `src/engine/workbench/`: `workbenchTypes`, `componentCatalog`, `graphOps`, `validation`, `serialization`, `templates`, `index`, `simulation/{workbenchSimulation,index}`
- `src/state/useWorkbenchStore.ts`
- `src/components/workbench/`: `WorkbenchApp`, `ArchitectureCanvas`, `ComponentPalette`, `WorkbenchNode`, `WorkbenchToolbar`, `InspectorPanel`, `ArchitectureLibrary`, `SimulationPanel`, `workbenchApi`, `workbenchCanvasBridge`, `workbench.css`
- `src/app/workbench/page.tsx`
- `src/app/api/workbench/architectures/route.ts` and `[architectureId]/route.ts`
- `src/server/workbench/`: `workbenchRepository`, `workbenchService`, `index`
- `tests/unit/phase12Workbench{Domain,Simulation,Persistence}.test.ts`
- `tests/e2e/phase12Workbench.spec.ts`
- `docs/phases/PHASE_12_{REUSE_AUDIT,ARCHITECTURE_DECISIONS,EXECUTION_PLAN,COMPLETION_REPORT}.md`
- `docs/phases/phase12-screenshots/*.png` (6 files)

## 16. Git status

- **Branch:** `feature/phase-11` (the tree was clean at the start).
- **Commits, pushes, deploys:** none.
- **Working tree:** all Phase 12 work is uncommitted.

## 17. Final verdict

**PASS WITH LIMITATIONS.** The essential workflow works end to end and has been verified, the gates are green, and no critical or high findings remain open. The limitations are in what the existing engine can model and are shown to the learner rather than hidden.
