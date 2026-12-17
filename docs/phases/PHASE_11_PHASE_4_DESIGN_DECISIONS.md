# Phase 11 / Phase 4: Design Decisions and Ownership Manifest

Stage 1 output for Phase 11.4 (UI/UX refinement, responsive Engineering Atlas, Labs integration verification). Written before any agent edits.

## 0. Tooling note

The `ui-ux-pro-max` skill is not installed in this environment, so it was not used. Decisions below come from the existing Engineering Atlas design system (`src/app/globals.css` tokens, existing component vocabulary) and WCAG 2.2 AA.

## 1. Design-system assessment

What exists and stays:

- Tokens: `--paper #f8f9fb`, `--desk #eef2f6`, `--ink #161b26`, `--ink-2 #4a5263`, `--ink-3 #5f6878` (AA on paper, about 5.4:1), `--rule`, `--rule-soft`. Flow semantics: `--flow-sync` blue, `--flow-response` green, `--flow-async` violet, `--flow-alert` amber, `--flow-critical` red.
- Type: Instrument Serif (`.atlas-serif-title`) for headings, Geist for UI, Geist Mono for telemetry and values.
- Surfaces: drafting-sheet grid, hairline 1 px rules, square corners, `.atlas-datasheet` 2 px ink top rule, `.atlas-section-index` boxed numerals.

Gaps:

- No shared size floor for labels. 9–10 px mono labels occur in the legend, deck and metrics.
- Status is often shown by colour alone: severity dots, modified dot, sparkline colour.
- No numeric style rule. Some numbers are not `tabular-nums`, so values jitter while playing.
- `--flow-alert #d97706` on paper is about 3.2:1. That is fine for non-text marks but fails as small text.

Rules for this phase:

- **R1. Type floor.** Text is at least 11 px. Body and control labels are 12–13 px. Values are mono at 12–13 px with `tabular-nums`.
- **R2. No colour-only status.** Every status colour has a glyph or word: `▲ over`, `● modified`, `CRIT` / `WARN`, `ok`.
- **R3. Amber text.** Amber text uses a darker ink, `#92400e` (about 7:1). Amber stays as a fill or border only.
- **R4. Keep the look.** Square hairline boxes and no new radii larger than 2 px. No shadows except focus and the pulse. No gradients and no glass.
- **R5. Touch targets.** At least 24×24 px (WCAG 2.5.8). Primary touch targets on mobile are at least 36 px tall.
- **R6. Motion.** All new motion respects `prefers-reduced-motion`.

## 2. Usability problems (from the Phase 3 report and code read)

1. The deck can take up to 34% of a short viewport. A collapsed state exists but is only a toggle. There is no automatic compact mode on short screens and no compact one-line summary.
2. Chaos and parameter controls sit in one visual flow. Duration and cooldown are not shown separately. Baseline and current values are not shown side by side.
3. The 2D schematic forces `minWidthPx` and horizontal scroll at 390 and 360 px. The legend text is tiny.
4. When the metrics strip shifts below a wrapped toolbar, the badge reserve area does not follow it.
5. The toolbar wraps at tablet widths. The 1024 px overlap fix must be kept.
6. Telemetry: numbers jitter, thresholds are implicit, and baseline vs current is shown only as a delta.

## 3. Component plan

| Area | Plan |
|---|---|
| Deck | Three labelled groups: "Parameters" (sliders), "Fault injection" (chaos, set apart with a critical-tinted hairline and a ⚠ label), "Guided experiments". Each slider shows the current value, unit, baseline ("base 120 rps") and a modified marker with a text label. Chaos buttons show "6 s run · 8 s cooldown" as separate fields. A sticky header row holds an active-intervention count chip, a Reset button (disabled when nothing changed) and a Compact/Expand toggle. When compact, one summary line shows N modified and M incidents. The deck auto-compacts when the viewport is short (≤ 820 px high), and the learner can override it. |
| 2D schematic | Below a container-width threshold, use a compact layout: the same normalized layout is scaled to fit the container with a taller aspect, plus larger hit targets. No horizontal scrollbar at 360 px. Legend at 11–12 px, high contrast, wrapping under the canvas on mobile. Selected node and edge get a thicker ink outline. Health is shown by a shape or glyph as well as colour. |
| Telemetry | `tabular-nums` everywhere, fixed-width value slots, "now / base" pairs, threshold marks on sparklines (dashed hairline), and a status word beside the colour. No new chart dependency. |
| Toolbar / layout | Toolbar wraps cleanly at tablet widths. The metrics strip top follows the measured toolbar row. The badge reserve area uses the same measured offset. Visible focus on every control. 2D/3D is a real segmented control. |

## 4. Responsive behaviour

| Width | Behaviour |
|---|---|
| 1440 | Side rail 376 px. Viewport ≥ 65%. Deck expanded. On short heights (≤ 820 px) the deck auto-compacts. |
| 1024 | Side rail 340 px. Toolbar may wrap to 2 rows. Strip and badge reserve follow the measured toolbar height. |
| 768 | Stacked layout: rail below. Toolbar wraps. Deck groups stack 1 column. Schematic fits the width. |
| 390 / 360 | No horizontal page scroll (`scrollWidth <= innerWidth`). Compact schematic fits the width. Legend below the schematic. Deck controls full width with touch targets ≥ 36 px. |

## 5. Typography and spacing

Labels are Geist Mono 11 px uppercase with 0.08em tracking. Control labels are Geist 12–13 px. Values are Geist Mono 12–13 px with `tabular-nums`. Group headings use the Instrument Serif title style at 15–16 px, or mono small caps in tight areas. Spacing uses a 4 px base: 8 px inside cells, 12 px between groups.

## 6. Accessibility targets (WCAG 2.2 AA)

- Every slider has `aria-valuetext` with its unit, for example "120 requests per second".
- Chaos buttons expose their cooldown state in text and with `aria-disabled`.
- Collapse toggles use `aria-expanded` and `aria-controls`.
- Incidents and the active-intervention summary are `aria-live="polite"`.
- The schematic keeps keyboard selection and focus rings.
- Telemetry status words are readable by screen readers.
- Reduced motion is respected.
- At 200% zoom (720 px effective width at 1440), the layout uses the 768 rules.

## 7. Ownership manifest

Each file has exactly one owner agent. An agent must not edit files outside its column. If a change is needed outside it, the agent reports it to the lead.

| Agent | Owns (may edit) |
|---|---|
| A: Lab deck | `src/components/shell/WorkspaceLabDeck.tsx`, `src/components/shell/workspaceLabDeckModel.ts`, `src/components/lab/LabControlDeck.tsx`, `src/components/lab/labDeckModel.ts`, `src/components/lab/GuidedExperimentCards.tsx`, the "Phase 11 lab deck" block of `src/app/globals.css` (only between its start and end markers), new `tests/unit/phase11Phase4Deck.test.ts` |
| B: Schematic | `src/components/viewport/Schematic2DViewport.tsx`, `src/components/viewport/WorkspaceSchematicView.tsx`, `src/engine/schematic/schematicGeometry.ts` (presentation helpers only; must stay DOM- and Three.js-free), new `tests/unit/phase11Phase4Schematic.test.ts` |
| C: Telemetry | `src/components/shell/TelemetryRail.tsx`, `src/components/lab/LabTelemetryPanel.tsx`, `src/components/lab/Sparkline.tsx`, new `tests/unit/phase11Phase4Telemetry.test.ts` |
| D: Toolbar / layout | `src/components/viewport/ViewportToolbar.tsx`, `src/components/viewport/PersistentViewportHost.tsx`, `src/components/viewport/CanvasMetricsStrip.tsx`, `src/components/shell/ArchVerseShell.tsx`, `src/engine/viewport/` badge-layout reserve helpers, `src/app/globals.css` outside the lab-deck block (new "Phase 11.4 layout" block), new `tests/unit/phase11Phase4Layout.test.ts` |
| E: Accessibility | Read-only audit. Reports findings to the lead. The lead applies or assigns fixes. |
| F: Visual QA | New `tests/e2e/phase11Phase4Visual.spec.ts`, screenshots under `test-results/phase11-4-screenshots/` |
| Lead (Opus) | This document, integration fixes, `docs/phases/PHASE_11_PHASE_4_COMPLETION_REPORT.md` |

Shared rules for all agents:

- Keep every existing `data-testid`, `aria-label` and `role` that tests use (`tests/e2e/**`, `tests/unit/**`).
- No new npm dependencies.
- No second WebGLRenderer.
- No DOM, Three.js or React in `src/engine/simulation|lessons|labs|schematic`.
- No simulation behaviour derived from CSS or timers.
- No duplicated store state.
- Wave 1 agents (A–D) run only `npm run typecheck` and `npx vitest run`. They do not run `npm run build` or Playwright, because they share the `.next` output and port 3000.
- No git write operations.

Execution order:

1. Wave 1: A, B, C and D run in parallel.
2. Wave 2: E audits while F builds and runs Playwright with screenshots.
3. The lead integrates and fixes.
4. The Opus reviewer runs.
5. Final gates.
