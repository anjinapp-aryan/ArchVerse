# Phase 16 completion report

**Verdict: BLOCKED / INCOMPLETE on the premium-3D deliverables. One real defect fixed, one minor lighting tweak.**

## Done
- **Playwright failure root-caused.** Full run (81 pass / 1 fail) failed in `phase11Phase4Visual` "1024x900 3d", not Phase 7 this time. It failed deterministically, also alone. Cause: `PersistentViewportHost` measured the top overlay row only through a ResizeObserver. On a 2D->3D switch the toolbar contents change and the row re-wraps (30px -> 59px tall at 1024). The remounted `CanvasMetricsStrip` rendered one frame with the stale 2D-mode offset (top 64px), overlapping the toolbar. Fix: a `useLayoutEffect` keyed on `is2D` re-measures before paint ([PersistentViewportHost.tsx](../../src/components/viewport/PersistentViewportHost.tsx)). Phase 7 failure from earlier runs did not recur and was not reproduced, so its cause is still unknown.
- **Lighting tweak** in [lighting.ts](../../src/engine/materials/lighting.ts): slightly warmer key, stronger cool rim, deeper ground bounce. Visually subtle (see `visual-screenshots/after16-3d-{1440,390}.png` against `after15-3d-1440.png`). Not a transformation.

## Not done (acceptance criteria unmet)
- No open-source asset/model adoption, no GLB, no PBR/env/bloom (existing primitives are toon-shaded; draw-call budget sits at 414/415, so new geometry needs merging work first).
- No new rack/DB/cache/broker geometry, no new conduit style, no packet animation changes. The existing pipeline (instanced packets, trails, chevrons, driven by `simulationAdapter`) already runs on real simulation frames.
- No visual QA of architect, path detail, login, register, assessment pages. No 5-width screenshot set.
- No sub-agents spawned, no independent review.

## Verification
- typecheck pass; build pass; vitest 784/784.
- Playwright: phase11Phase4Visual, phase7, phaseBPlaybackBudget, phase5Lesson: 17 passed. Draw calls: rest 396, max 414 (budget 415), same as before.
- Generated e2e screenshots in phase11-4/12/13 restored with `git restore`.

## Git
Branch `feature/phase-11`, uncommitted: the two source files above, this report, two new screenshots.
