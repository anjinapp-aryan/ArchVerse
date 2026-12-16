# Phase 11 / Phase 3 Completion Report: Workspace Lab Integration

**Verdict: PASS WITH LIMITATIONS**

Branch: `feature/phase-11` (work done on the existing branch; no branch switch). No commits, pushes or deployments were made. All changes are uncommitted in the working tree.

## Scope

Phase 3 connects the Phase 11 lab framework to the main 3D workspace:

1. A persistent 2D/3D viewport toggle (`V` key and toolbar), reusing the single `WebGLRenderer` and pausing draws in 2D.
2. A lab control deck ("Poke & Break") mounted in the workspace and wired to the store's lab actions.
3. Telemetry, inspection, lesson and LLD panels that reflect learner interventions.
4. Unified selection and inspection across the 2D schematic and the 3D scene.

## What was built

### 1. Viewport mode toggle

- `src/engine/core/renderer.ts`: renderer id, constructed-instance counter, `setPaused` / `isPaused`, frame counter, `data-renderer-id` on the canvas.
- `src/engine/viewport/viewportModeState.ts` (new): pure helpers `isSchematicModeAvailable`, `resolveEffectiveViewportMode`, `isViewportModeShortcut`, `decideRenderLoop`.
- `src/engine/viewport/viewportController.ts`:
  - `setRenderPaused` with an idempotent loop switch (`applyLoopState`).
  - A draw-free clock loop that advances the timeline in 2D while the renderer is paused.
  - Pause on `visibilitychange`.
  - All simulation calls pass `labInterventions`.
  - `window.__archverseViewportDiagnostics` exposes renderer id, instance count, frames rendered and loop state for tests.
- `PersistentViewportHost.tsx`: hydrates the persisted mode, exposes `data-viewport-mode` / `data-render-paused`, mounts the 2D view and hides 3D-only overlays in 2D.
- `ViewportToolbar.tsx`: `3D` / `2D` buttons and a `V` shortcut. Focus moves to the active mode button when the shortcut is pressed from inside the canvas.
- `TimelineTransport.tsx`: its own clock loop now also runs when the viewport status is `context-lost`, so the timeline keeps moving after a WebGL context loss.

### 2. Lab control deck

- `src/components/shell/workspaceLabDeckModel.ts` and `WorkspaceLabDeck.tsx` (new), mounted below the timeline in `ArchVerseShell.tsx`.
- Request-journey lesson (`requestJourneyLesson.ts`) now defines:
  - Sliders: request rate, cache TTL, primary DB workers, client timeout.
  - Chaos triggers: kill user service, slow primary DB (6x), flush cache (8 s cooldown), traffic spike (4x).
  - Five guided experiments ("Try this").
- Lesson schema: optional `cooldownMs`, validated to be at least `durationMs`.
- Active incidents list with `aria-live="polite"`; reset restores baseline.

### 3. Telemetry reflects interventions

- `TelemetryRail.tsx`, `LessonPlayer.tsx`, `LldContextPanel.tsx`, `CanvasMetricsStrip.tsx` pass `labInterventions` into `selectSceneSimulationFrame`.
- Sparklines for rps, p95, error %, hit % and queue depth (`telemetry-spark-*`, with `data-latest`).
- Baseline deltas are shown whenever interventions are active, including under the nominal preset.
- `telemetrySeries.ts`: bucket count capped at 240.

### 4. Unified selection and inspection

- `src/components/viewport/WorkspaceSchematicView.tsx` (new): store-backed 2D view.
- `src/engine/schematic/schematicSelection.ts` (new): maps 3D component and connection ids to schematic ids for the web-platform scene.
- `src/engine/schematic/schematicGeometry.ts` (new) and hand-placed layouts in `schematicAdapter.ts`.
- `Schematic2DViewport.tsx`: `data-selected`, keyboard selection, selected-edge highlight, minimum width with horizontal scroll on narrow screens.
- `InspectionPanel.tsx`: shows intervention effects; exposes `data-inspected-id` / `data-inspected-kind`.

### Engine fix

- `simulationEngine.ts`: the frame memo now stores the `cacheHitFromSnapshot`-flagged copy back into the cache instead of creating a new object on every hit.

## Verification

| Gate | Result |
|---|---|
| `npm run typecheck` | Clean |
| `npm test` | 43 files, 376 tests passed |
| `npm run build` | Exit 0 |
| `npm run test:e2e` | 38 passed across 14 spec files, including 8 Phase 3 tests |
| Screenshots (1440, 1024, 768, 390, 360 px; 3D, 2D, deck) | No console errors at any width |

New tests:

- Unit: `phase11Phase3Viewport` (11), `phase11Phase3Deck` (10), `phase11Phase3Selection` (10), `phase11Phase3Telemetry` (7), `phase11Phase3Integration` (9).
- E2E: `tests/e2e/phase11Phase3Integration.spec.ts`. Covers single-renderer persistence across mode switches, render pause in 2D, cross-mode selection, deck interventions moving telemetry, a chaos event triggered while paused off the 100 ms grid, and reset.

Known pre-existing warning: Playwright's web server logs "next start does not work with output: standalone".

## Independent review

A separate reviewer checked the integrated change. Findings fixed:

| Severity | Finding | Fix |
|---|---|---|
| High | Deck floored the current time to 100 ms, hiding chaos events triggered while paused between grid points | Round up; exact time when paused |
| Medium | 2D clock froze after WebGL context loss | Timeline loop also runs on `context-lost` |
| Low | No baseline deltas with interventions under the nominal preset | Deltas shown whenever interventions are active |
| Low | Pressing `V` inside the canvas lost keyboard focus | Focus moves to the active mode button |

Also fixed during e2e: at 1024 px the wrapped toolbar row sat under the metrics strip, which blocked clicks on the 2D button. The strip now measures the toolbar row and sits below it.

## Limitations (not fixed)

1. In the no-WebGL fallback, edge ids for the web-platform scene map one-to-one, so clicking an edge in 2D does not resolve to its 3D connection.
2. Up to about 60 ms of timeline time (times playback speed) can be dropped on each mode switch.
3. Telemetry runs one extra simulation lookup for each new time value.
4. On short viewports the deck can take up to 34% of the height; only `aria-live` was added, with no compact mode.
5. The unit test for render pause is weak; the e2e test carries most of the coverage.
6. The internal Phase 3 contract note wrongly says `TimelineTransport` owns the clock. The viewport controller owns it whenever the viewport is ready.
7. The badge reserve area does not move down when the metrics strip shifts below a wrapped toolbar.
8. The 2D legend text is very small, and on phones (390 px and below) the schematic needs horizontal scrolling.

## Constraints

No commits, pushes, deployments, paid resources, new npm dependencies or LLM calls. No destructive Git commands. All earlier uncommitted changes in the working tree were preserved.
