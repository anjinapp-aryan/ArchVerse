# Phase 12 - Architecture Workbench: Open-Source Reuse Audit

Method: REUSE -> ADAPT -> COMPOSE -> BUILD. Evidence tags: **[L]** verified from local files (node_modules / repo), **[W]** verified from the npm registry (`registry.npmjs.org/<pkg>/latest`) on 2026-12-17, **[R]** reported by the lead from earlier npm metadata (not re-verified here).

## 1. External candidates

| Candidate | Repository | License (SPDX) | Maintenance | Capability | Integration (Next 16 / React 19 / TS) | Size / deps | Limitations | Decision |
|---|---|---|---|---|---|---|---|---|
| **@xyflow/react 13.1.0** | github.com/xyflow/xyflow [R] | MIT [L: `node_modules/@xyflow/react/LICENSE`, Copyright webkid GmbH] | Modified 2026-12-10 [R]; actively maintained | Typed node/edge graph editor: custom nodes, handles, connect validation (`isValidConnection`), drag-drop, minimap, controls, background, viewport | Native React, peer `react>=18` [R], ships TS types, client component (`"use client"`) | 1.34 MB unpacked [R]; dep `@xyflow/system` 1.0.2 [L] | v13 handler API differs (`changes.applyTo(items)`, no `applyNodeChanges`); no built-in undo, persistence or layout | **REUSE** as canvas. Canonical model stays our own (ADR-2). |
| elkjs 0.12.2 | github.com/kieler/elkjs [R] | EPL-2.0 OR GPL-3.0-or-later [R] | n/a | Auto layout | Web-worker/WASM-ish JS | 8.2 MB [R] | Weak copyleft; heavy; templates already carry positions | **REJECT** |
| @dagrejs/dagre 3.1.5 | github.com/dagrejs/dagre [R] | MIT [R] | n/a | Simple DAG layout | Pure JS | small | No auto-layout requirement now | **DEFER** (revisit if "tidy" button wanted) |
| @excalidraw/excalidraw 0.18.1 | github.com/excalidraw/excalidraw [R] | MIT [R] | n/a | Freeform whiteboard | React | 46.8 MB [R] | Untyped shapes, no graph semantics, no connect rules | **REJECT** |
| rete 2.0.6 | github.com/retejs/rete [R] | MIT [R] | last publish 2025-06 [R] | Node-based dataflow editor, plugin architecture | Needs several plugins for React rendering | moderate | Plugin-heavy; smaller React 19 ecosystem | **REJECT** |
| zundo 2.3.0 | github.com/charkour/zundo [R] | MIT [R] | last publish 2024-11 [R] | Zustand undo middleware | Zustand | tiny | Documents are immutable and structurally shared, so a ~40-line bounded snapshot stack suffices; avoids a dependency | **REJECT** (build ourselves, ADR-6) |
| JointJS (`jointjs` 3.7.7, deprecated; successor `@joint/core`) | github.com/clientIO/joint [W] | MPL-2.0 core [W]; Rappid/JointJS+ commercial | Legacy package deprecated in favour of `@joint/core` [W] | Diagramming library (SVG, Backbone-based) | Not React-native; wrapper needed | 8.26 MB unpacked [W] | File-level copyleft; premium features (inspector, stencil, undo) are commercial; imperative API fights Zustand/React model | **REJECT** |
| GoJS 4.0.7 | github.com/NorthwoodsSoftware/GoJS [W] | Commercial ("SEE LICENSE IN license.html") [W] | active | Full diagram editor | Imperative canvas | n/a | Paid per-developer licence; watermark otherwise | **REJECT** |
| maxGraph (`@maxgraph/core` 0.25.3, successor of mxGraph) | github.com/maxGraph/maxGraph [W] | Apache-2.0 [W] | Pre-1.0 (0.x) [W] | Mature graph editing, undo manager, layouts | Not React-native; imperative | 7.2 MB unpacked [W] | Pre-1.0 API churn; styling/React integration cost; large | **REJECT** |
| @projectstorm/react-diagrams 7.0.4 | github.com/projectstorm/react-diagrams [W] | MIT [W] | Version 7.0.4 listed [W]; release cadence not verified (historically slow, single maintainer) | Node/port/link diagram editor for React | Uses an engine/model object graph (own mutable model) | metadata package 16 kB, real code in `@projectstorm/*` sub-packages | Mutable model conflicts with our canonical immutable document; smaller community than xyflow; React 19 support not verified | **REJECT** |

No blocking problem found with the lead's decisions. Notes: JointJS and react-diagrams facts beyond the registry (stars, last release date) were not looked up (budget).

### Existing architecture-builder products (inspiration only, nothing copied)

Cloudcraft (commercial, cloud-architecture diagrams), draw.io/diagrams.net (Apache-2.0, freeform diagramming), Excalidraw (freeform). Open-source "system design simulators" exist as small GitHub projects, none evaluated for code reuse; they were not fetched for this audit. Treated purely as UX inspiration (palette + canvas + inspector triad). No code, assets or icons are copied.

## 2. Internal reuse (all [L], inspected in repo)

| Asset | Where | How Phase 12 uses it |
|---|---|---|
| Phase 4 `PrimitiveType` / `PrimitiveCategory` ids | `src/engine/primitives/primitiveTypes.ts` (and `catalog/*`) | Workbench component kinds reuse the 15 ids; light catalog avoids importing `three` into the editor bundle; a sync test guards drift (ADR-3) |
| SimulationEngine generic-chain path | `src/engine/simulation/simulationEngine.ts` (`buildTopologyPlan` ~L217, `genericChainNodeIds`) | Primary request path is projected to a chain topology; no new engine (ADR-5) |
| Phase 11 interventions / chaos | `src/engine/simulation/labInterventions.ts` (`ChaosEvent` L57, `applyLabInterventions` L274) | Learner experiments (kill node, latency, sever link, spike, cache flush) |
| Telemetry derivation | `src/engine/simulation/telemetrySeries.ts` (`computeTelemetrySeries`) | rps / p50 / p95 / error / hit / queue series for the sim panel |
| Sparkline | `src/components/lab/Sparkline.tsx` | Metric visuals, no chart dependency |
| Learner identity | `src/server/learning/auth.ts` (`ANON_COOKIE_NAME`, `SESSION_COOKIE_NAME`, `getOrCreateLearnerForWrite`) | Ownership of saved architectures, including anonymous cookie learners |
| DB adapters + migrations | `src/server/database/{adapters,migrations,types.ts,sqlUtils.ts}` | Additive migration v5 for SQLite and Postgres |
| HTTP/security helpers | `src/server/learning/http.ts`, `src/server/security/{headers,rateLimiter}.ts` | JSON helpers, rate limiting, headers on `/api/workbench` |
| Zod | already a dependency | Strict document schema, import validation, server re-validation |
| Zustand | already a dependency | Canonical workbench store (`src/state/useWorkbenchStore.ts`) |
| Workbench contracts | `src/engine/workbench/{workbenchTypes,componentCatalog,graphOps}.ts` | Shared domain written by lead |

## 3. License obligations

- **MIT (@xyflow/react, @xyflow/system):** copyright notice and licence text must be retained in distributed copies. Satisfied via `node_modules` LICENSE files for server builds; for bundled client output keep a third-party notices entry (list `@xyflow/react` MIT, Copyright webkid GmbH) in the repo notices/docs. [L for license file]
- **React Flow attribution:** the free MIT version renders a small "React Flow" attribution link by default. `proOptions={{ hideAttribution: true }}` is technically permitted, but the maintainers ask commercial users to subscribe to React Flow Pro if they hide it (policy per xyflow docs; not re-fetched here). **Recommendation: leave attribution visible** (default, no change needed).
- No GPL/LGPL/EPL/MPL or commercial code is added. elkjs (EPL/GPL) and JointJS (MPL) rejected partly for this reason.
- Required CSS: import `@xyflow/react/dist/style.css` (part of the MIT package).

## 4. Net dependency delta

Only `@xyflow/react` (+ transitive `@xyflow/system`, plus whatever it pulls such as small helpers, already in `package-lock.json`). No other new runtime dependency.
