# Visual Transformation — Architecture Decisions

1. **Dark theme via token remap, not per-component edits.** `globals.css` flips `--paper/--ink/--rule` and overrides Tailwind `--color-white` and `--color-slate-*` with an inverted navy scale in `@theme`. All existing `bg-white`/`slate-*` utilities flip with no component churn. Hard-coded pastel tint utilities (`bg-[#eff6ff]` etc.) were remapped to dark tints with light text.
2. **Semantic colors in one place.** CSS `--c-*` variables and `src/engine/theme/semanticColors.ts` (pure TS) share the same hex values. The 2D schematic uses it for card accents; 3D uses the matching `INK_PALETTE` values.
3. **3D: palette + lighting only.** Persistent renderer, toon ramp, outline pass and primitives are untouched. `INK_HEX` becomes a dark navy outline; new `GRID_LINE_HEX` keeps the grid/datum visible on the dark sheet. Lighting: cool hemisphere, cool key, cyan rim.
4. **No postprocessing.** Bloom would need a composer inside the single renderer loop with no performance evidence; glow is faked cheaply (halos in 3D, SVG `feDropShadow` in 2D).
5. **Simulation untouched.** No file under `src/engine/simulation/` changed; fingerprints and 50 ms timing unaffected.
6. **Test change:** `flowPlaybackBudget.test.ts` asserted idle status rings are *lighter* than vivid (blend toward white paper). On the dark sheet the intended "quiet" direction is darker, so the assertion was inverted.


## Phase 15 decisions

1. **Component pads, one draw call.** Every primitive gets a tinted tile, semantic-color rim and soft halo from `src/engine/geometry/componentPads.ts`, attached in `defineDraftingScene` so all HLD/LLD scenes get it. A first version (slab mesh + rim lines + halo per pad, then merged to 3 calls) pushed the Request Journey scene to 416 draw calls against the 415 budget, so tile, rim and halo are now a single merged SDF-shader mesh (+1 call). The budget was not raised. The tile sits at y=0.008, which satisfies the grounding audit (minY >= -0.01).
2. **No postprocessing bloom.** Transparent canvas + one persistent renderer + frame budget; halos give selective glow per semantic color without extra full-screen passes.
3. **2D cards.** Added per-category glyphs and a numeric utilization label to the existing SVG cards; packets get the glow filter. No new graph model or editor.
4. **Cache hit-rate consistency.** The canvas metrics strip counts hits/misses over `frame.events` (cumulative). The 2D "Hit" badge counted only `frame.recentEvents` (a short window), so the two disagreed. `schematicAdapter.ts` now counts over `frame.events` per node. The simulation engine and fingerprints are untouched. Remaining nuance: the strip is global across all cache nodes, the badge is per cache node; with one cache node they are identical.
5. **Dark tokens extended.** `@theme` now also darkens `blue/emerald/amber/red/violet-50/100`, and leftover dark `text-*-700..950` classes were remapped to light tints, fixing unreadable links and status chips found in the full-app review.
