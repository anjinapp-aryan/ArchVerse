# Phase 11 / Phase 4 Completion Report: UI/UX Refinement and Responsive Engineering Atlas

**Verdict: PASS WITH LIMITATIONS**

Branch: `feature/phase-11`. No commits, pushes or deployments were made. All changes are uncommitted in the working tree.

## 1. Executive summary

Phase 11.4 reworked the four surfaces learners use in the Labs workspace: the lab control deck, the 2D schematic, the telemetry panels, and the viewport toolbar and layout. It also fixed the responsive defects left open in the Phase 3 report.

- The 2D schematic now fits its container at every tested width (1440, 1024, 768, 390 and 360 px) with no horizontal scrolling.
- The deck groups its controls and compacts itself on short or narrow screens.
- Telemetry shows status in words as well as colour, and its values no longer shift the layout as they update.
- The badge reserve area now follows the metrics strip.

All gates passed:

| Gate | Result |
|---|---|
| Typecheck | Clean |
| Unit tests | 47 files, 420 tests passed |
| Production build | Exit 0 |
| Full Playwright suite | 48 tests passed |

The verdict carries limitations, listed in section 12.

## 2. Problems addressed

Phase 3 limitations fixed:

| # | Problem | Fix |
|---|---|---|
| 4 | The deck could take up to 34% of a short viewport, with no compact mode | Auto-compact mode (section 4) |
| 7 | The badge reserve area did not follow the metrics strip below a wrapped toolbar | Reserve follows the measured strip position |
| 8 | Tiny 2D legend text, and horizontal scrolling of the schematic on phones | Readable legend in normal flow; schematic fits phone widths |

Problems found during this phase:

- **2D schematic clipping:** the legend covered the bottom of the drawing, and the layout did not fit the container height. At 1440 px, *Load Balancer* and *Worker Pool* were cut off. At 390 px, only about 4 of 13 nodes were visible.
- **Mid-word label breaks** in the schematic, for example "Primar y Dat…".
- **Deck controls mixed together:** parameter controls and fault injection sat in one undifferentiated flow. Duration and cooldown were not shown separately, and there was no baseline value next to each control.
- **Telemetry status by colour only**, no thresholds, and numbers that shifted the layout as they changed.
- **Small touch targets:** the 2D/3D toggle was about 24 px tall on mobile, and the timeline chapter chips were squeezed into unreadable truncations at 1024 px.

Accessibility defects from the audit (Agent E):

- Live regions announced the countdown 1 to 10 times per second.
- Schematic edges had no visible keyboard focus.
- Focus was lost when a fault button disabled itself.
- Fault descriptions were available only on hover (`title`).
- The sticky deck header could cover the focused control.

## 3. Design decisions

The full record is [PHASE_11_PHASE_4_DESIGN_DECISIONS.md](PHASE_11_PHASE_4_DESIGN_DECISIONS.md).

The `ui-ux-pro-max` skill is not installed in this environment, so the work follows the existing Engineering Atlas design system:

- paper and desk background tokens;
- hairline rules and square corners;
- Instrument Serif headings, Geist for interface text, Geist Mono for telemetry.

Rules applied in this phase:

| Rule | Requirement |
|---|---|
| R1 | Text at least 11 px; values use `tabular-nums` |
| R2 | Status is never shown by colour alone: a glyph or word always accompanies it |
| R3 | Amber text uses `#92400e` (6.7:1). `--flow-alert` is used only for marks |
| R4 | No gradients, glass, shadows or large radii |
| R5 | Touch targets at least 24 px, and 36 px on mobile |
| R6 | All new motion respects reduced-motion settings |

## 4. Components changed

**Lab deck** (`LabControlDeck`, `WorkspaceLabDeck`, `GuidedExperimentCards`, `labDeckModel`)

- Three sections: "Parameters", a separated "⚠ Fault injection" section, and "Guided experiments".
- Each slider shows its value with unit, the base value and its range. A text "modified" marker and a per-control reset appear when the value differs from baseline. `aria-valuetext` includes the unit.
- Each fault trigger shows a CRIT or WARN tag and a text state: Ready, Running with time left, or Cooling down. Duration and cooldown are shown as separate fields.
- A summary chip reads, for example, "2 modified · 1 incident". The Reset button is muted, but still focusable, when there is nothing to reset.
- Auto-compact applies when the viewport is 820 px tall or less, or narrower than 768 px. A learner's own toggle overrides it. The expanded deck is capped at 30vh and scrolls internally under a pinned header.

**2D schematic** (`Schematic2DViewport`, `WorkspaceSchematicView`, `schematicGeometry`)

- A pixel layout measured with `ResizeObserver`.
- At `lg` and wider, the layout fits both width and height by stepping through card heights: 96, 84, 72 and 60 px.
- Below 520 px, a transposed compact layout is used at its natural height, so the page scrolls vertically.
- Labels break only at word boundaries. A word too long for one line is truncated with an ellipsis.
- The legend is an HTML block in normal flow beneath the drawing.
- Health and packet state are shown by shape as well as colour.
- Selected nodes and edges get ink outlines. Hit areas are 24 px, or 36 px in compact mode.
- Edges show a keyboard focus ring.

**Telemetry** (`TelemetryRail`, `Sparkline`, `LabTelemetryPanel`, new `telemetryStatus.ts`)

- Values sit in fixed-width tabular slots.
- When interventions are active, each metric shows now, base and delta. The sparkline also draws the baseline series.
- Dashed threshold hairlines are drawn on the sparklines.
- Status reads "ok", "▲ warn" or "▲▲ crit". Sparklines use `role="img"` with a summary label.
- A cache hit series with no data is reported as "ok" rather than critical.

**Toolbar and layout** (`ViewportToolbar`, `PersistentViewportHost`, `CanvasMetricsStrip`, `ArchVerseShell`, `TimelineTransport`, `nodeBadgeLayout`)

- The measured metrics-strip offset now drives the badge reserve area.
- The 2D/3D segmented control has a 2 px ink focus ring and is 36 px tall on mobile.
- At `lg`, the viewport keeps a minimum height of 360 px.
- The 2D mount uses `h-auto` below `lg`.
- The paused renderer is not resized while in 2D. It is resized once when 3D resumes.
- Timeline chapter chips wrap to two rows below 1400 px.
- Metric tiles have fixed-width values, glyphs and screen-reader descriptions.

## 5. Agent execution

| Agent | Model | Scope | Result |
|---|---|---|---|
| Lead | Opus | Audit, design doc, ownership manifest, integration, accessibility and review fixes, gates, report | Done |
| A: Lab deck | Sonnet | Deck UX; follow-up for mobile compact and sticky header | Done (2 rounds) |
| B: Schematic | Sonnet | Responsive schematic; follow-up for fit-to-height, mobile intrinsic height and word wrap | Done (2 rounds) |
| C: Telemetry | Sonnet | Tabular values, baseline, thresholds, status words | Done |
| D: Toolbar and layout | Sonnet | Wrapping, strip and badge reserve, focus; follow-up for mobile toggle, chapter chips, metric-tile descriptions | Done (2 rounds) |
| E: Accessibility | Sonnet | Read-only WCAG 2.2 AA audit: 3 High, 4 Medium, 5 Low findings | Done |
| F: Visual QA | Sonnet | New Playwright spec and 15 screenshots, visual inspection | Done |
| Reviewer | Opus | Independent review | 0 Critical, 0 High, 3 Medium, 4 Low |

Ownership did not overlap during a wave. The one deliberate exception: in round 2, Agent B was given the 2D container sizing in `PersistentViewportHost`, and Agent D was told to stay out of that file for that round. No agent hit a rate limit or quota failure.

## 6. Responsive results

| Width | Result (screenshot verified) |
|---|---|
| 1440×900 | 3D and 2D: all 13 schematic nodes fit, and the legend sits below the drawing. The deck is expanded and scrolls internally. |
| 1440×760 | The deck auto-compacts and the viewport stays at least 360 px tall. When expanded, the deck header stays pinned. |
| 1024×900 | The toolbar is clickable: the 2D/3D buttons are the topmost element at their centre, and the metrics strip does not overlap the toolbar. The schematic fits. Chapter chips wrap to two rows. |
| 768×900 | 2D and 3D: the canvas is sized correctly and the deck controls wrap. |
| 390×844, 360×780 | No horizontal overflow, measured on the document and on each key element. The full compact schematic is reachable by vertical page scroll. The deck starts compact. |

## 7. Accessibility

Fixed from Agent E's audit:

- Removed `aria-live` from the incident countdown list.
- The fault status live text now reads "X active" without seconds, so it is not announced every tick.
- Added a schematic edge `:focus-visible` ring.
- Added `scroll-padding-top` to the deck scroller.
- Fault buttons now use `aria-disabled` with a click guard, so focus stays on the button. The e2e selectors now use `[data-state="ready"]`.
- Fault descriptions are exposed through `aria-describedby` and an sr-only span.
- Removed the invalid `aria-label` from the "modified" span.
- Extended the focus-visible styles.
- Added a click guard to Reset.

Fixed from the reviewer:

- Duplicate live announcements: `aria-live` removed from the summary chip.

Measured contrast:

| Colour | Ratio on paper |
|---|---|
| `#5f6878` | 5.33:1 |
| `#4a5263` | 7.44:1 |
| `#92400e` | 6.73:1 |
| `#065f46` | 7.29:1 |
| `#991b1b` | 7.89:1 |

Left open:

- The 2D button's disabled reason is in `title` only.
- The `animate-pulse` dot in the metrics strip is not gated by `motion-reduce`. This affects AAA criterion 2.3.3 only.

## 8. Performance

- No new dependencies.
- No additional per-frame simulation lookups. The baseline frame is computed by one shared memo, used by both the comparison and the sparklines. On non-lesson scenes, one memoized baseline lookup is added, and only while interventions are active.
- In 2D, the renderer stays paused and is no longer resized while paused.
- Draw-call budget specs pass: Request Journey max 413, LLD max 284.
- There is still exactly one renderer. The simulation and schematic engine code remain pure.

## 9. Tests (exact results)

| Command | Result |
|---|---|
| `npm run typecheck` | Clean (exit 0) |
| `npx vitest run` | 47 files, 420 tests passed |
| `npm run build` | Exit 0 |
| `npx playwright test` (full suite, 14 spec files plus the new one) | 48 passed, 0 failed (38.5 s) |
| `npx playwright test` (Phase 11 subset: Phase 4 visual, Phase 3 integration, Labs) | 24 passed |

New tests:

- Unit: `phase11Phase4Deck`, `phase11Phase4Schematic`, `phase11Phase4Telemetry`, `phase11Phase4Layout`.
- E2E: `phase11Phase4Visual.spec.ts`, 10 tests. It covers the five widths and the short viewport, checks clickability at 1024 px, checks overflow per element, checks for console errors, and runs a slider, chaos and reset smoke test.

Known pre-existing warning: "next start does not work with output: standalone".

## 10. Screenshots

Location: `docs/phases/phase11-4-screenshots/`. They are kept there because Playwright wipes `test-results/` on each run.

- `1440x900-3d.png`, `1440x900-2d.png`
- `1440x760-3d.png`, `1440x760-2d.png`, `1440x760-smoke-active.png`
- `1024x900-2d.png`, `1024x900-3d.png`
- `768x900-2d.png`, `768x900-3d.png`
- `390x844-2d.png`, `390x844-2d-deck.png`, `390x844-2d-deck-expanded.png`
- `360x780-2d.png`, `360x780-2d-deck.png`, `360x780-2d-deck-expanded.png`

## 11. Independent reviewer findings

No Critical or High findings.

| Severity | Finding | Status |
|---|---|---|
| Medium | `/labs` Reset became a no-op when only the clock or comparison state had changed | Fixed: new `canReset` prop; LabWorkspace passes `canReset` |
| Medium | The `/labs` schematic picked up fit-to-height by default, and its height could only grow | Fixed: `fitHeight` defaults to `false`; the workspace opts in at `lg` |
| Medium | Cache hit showed a false "▲▲ crit" with no cache lookups | Fixed: an all-zero hit series is classed "ok" |
| Low | Mobile 2D view flashes on first render, because the media query is resolved in an effect | Open |
| Low | Paused renderer resized to the full schematic height in 2D | Fixed |
| Low | Duplicate live announcements | Fixed |
| Low | Module-level metrics-strip offset | Judged safe. Badges may lag one frame while paused after a toolbar wrap. Open |

## 12. Limitations

1. The mobile 2D view flashes and the 2D view jumps once on first render, because the `lg` media query is resolved in an effect.
2. The cache-hit "no data" check is a heuristic: an all-zero series counts as no data. A genuine 0% hit rate from start to finish would read "ok". Fixing this properly needs a lookup count in `telemetrySeries`.
3. Telemetry thresholds are design defaults and have not been calibrated against simulator output:

   | Metric | Warn | Crit |
   |---|---|---|
   | p95 latency | 250 ms | 500 ms |
   | Error rate | 1% | 5% |
   | Queue depth | 8 | 16 |
   | Cache hit rate | 80% or below | 50% or below |

4. Compact schematic layout:
   - It drops node badges and edge labels; these remain in the Inspection panel.
   - Very long single words are truncated with an ellipsis.
   - At `lg`, a canvas shorter than about 370 px scrolls internally for the densest scene.
5. At 1440×900 the expanded deck reaches past the fold and relies on its internal scroll.
6. When the deck is compact, its controls are not in the DOM. E2E tests at 820 px or shorter, or narrower than 768 px, must expand it first; the new spec does.
7. The 3D canvas fills the whole viewport section, behind the decorative inset drafting frame. This is unchanged from before.
8. Not fixed: the 2D button's disabled reason is in `title` only, and the strip's `animate-pulse` dot is not reduced-motion gated (AAA).
9. Carried over from Phase 3: limitations 1, 2, 3, 5 and 6 are unchanged.

## 13. Modified and new files

Modified:

- `src/app/globals.css`
- `src/components/lab/GuidedExperimentCards.tsx`
- `src/components/lab/LabControlDeck.tsx`
- `src/components/lab/LabTelemetryPanel.tsx`
- `src/components/lab/LabWorkspace.tsx`
- `src/components/lab/Sparkline.tsx`
- `src/components/lab/labDeckModel.ts`
- `src/components/shell/ArchVerseShell.tsx`
- `src/components/shell/TelemetryRail.tsx`
- `src/components/shell/TimelineTransport.tsx`
- `src/components/shell/WorkspaceLabDeck.tsx`
- `src/components/viewport/CanvasMetricsStrip.tsx`
- `src/components/viewport/PersistentViewportHost.tsx`
- `src/components/viewport/Schematic2DViewport.tsx`
- `src/components/viewport/ViewportToolbar.tsx`
- `src/components/viewport/WorkspaceSchematicView.tsx`
- `src/engine/schematic/schematicGeometry.ts`
- `src/engine/viewport/nodeBadgeLayout.ts`
- `tests/e2e/phase11Phase3Integration.spec.ts` (chaos selector `:enabled` changed to `[data-state="ready"]`)

New:

- `src/components/lab/telemetryStatus.ts`
- `tests/unit/phase11Phase4Deck.test.ts`
- `tests/unit/phase11Phase4Layout.test.ts`
- `tests/unit/phase11Phase4Schematic.test.ts`
- `tests/unit/phase11Phase4Telemetry.test.ts`
- `tests/e2e/phase11Phase4Visual.spec.ts`
- `docs/phases/PHASE_11_PHASE_4_DESIGN_DECISIONS.md`
- `docs/phases/PHASE_11_PHASE_4_COMPLETION_REPORT.md`
- `docs/phases/phase11-4-screenshots/` (15 PNG files)

The Phase 3 report was not modified. The roadmap structure did not need a change.

## 14. Verdict

**PASS WITH LIMITATIONS.**

- All quality gates pass.
- All Critical and High findings from the accessibility audit and the visual QA are fixed. The independent review found none.
- All three Medium reviewer findings are fixed.
- The remaining items are Low severity or known limitations, listed in section 12.
