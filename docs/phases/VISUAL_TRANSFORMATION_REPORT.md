# Visual Transformation Report (Phase 16 update)

## Phase 16: recognizable infrastructure

Every one of the 15 primitives now has a recognizable hardware body, built with one reusable infrastructure kit. Scenes also got cheaper to draw.

| Scene | Draw calls before | After |
|---|---|---|
| Request Journey lesson, rest | 396 | 246 |
| Request Journey lesson, playback peak | 414 | 264 |
| Request Journey lesson, recap | 408 | 258 |
| Microservice Internals LLD (Phase 6 drill-down) | 285 | 197 |
| Distributed Web Platform, rest | 493 (over budget) | 267 |
| Demo server-rack scene | 60 | 60 |

The budget stays at 415 and was not raised. Details, screenshots and the review are in [PHASE_16_COMPLETION_REPORT.md](PHASE_16_COMPLETION_REPORT.md).

---

# Visual Transformation Report (Phase 15)

**Verdict: PASS WITH LIMITATIONS**

Phase 15 builds on the dark navy theme. It adds a visible 3D component identity, richer 2D cards, a fix for a real telemetry inconsistency, and a contrast pass over the app. It does not deliver the premium geometry/asset upgrade the brief asks for.

## What changed in this phase
- **3D:** semantic-color pad under every component (dark tile, glowing rim, soft halo). One merged draw call. All scenes (lesson, platform, generated HLD, LLD) via `defineDraftingScene`.
- **2D:** category icon on each card (server, bolt, database, envelope, globe, cube, gear, monitor), numeric utilization label, glow on packets. Compact (mobile) cards keep the old minimal layout.
- **Consistency:** 2D cache "Hit" badge now uses the same cumulative window as the canvas metrics strip (see decisions).
- **App-wide contrast:** pastel Tailwind washes mapped to dark tints and dark status text mapped to light; links were previously dark blue on navy.
- **Pages reviewed by screenshot:** lesson (3D/2D, 5 widths), labs index, a lab (caching-lab), challenges index and detail, dashboard, studio gate. Not screenshotted: atlas/architect, learn path detail, login/register, assessment pages.

## Acceptance criteria not met
1. Open-source reuse: researched and license-verified (see audit), but the only integrated reuse is three's `mergeGeometries`. No model/asset/shader from a third party was adopted.
2. 3D geometry: component bodies are the existing primitives; only the pads are new. No richer racks, no GLB assets.
3. Materials/lighting: no new materials (no PBR/env map/bloom).
4. Traffic animation: unchanged 3D packets/trails; 2D packets only gained glow.
5. Reference video: not available; the three reference screenshots were viewed (isometric dark scene with colored plinths, numbered badges, dark conduits with glossy spheres). The pads approximate the plinths; badges, people, glossy conduits are not reproduced.
6. Full visual review: partial (list above). 3D/2D shared selection was covered by the existing Phase 11 e2e (passes) but not re-reviewed visually.

## Agents
One Sonnet research agent (license research, ~56k tokens). Implementation, integration and QA done by the lead; no review agent.

## Tests
- `npm run typecheck` pass; `npm run build` pass.
- Vitest 784/784 (two earlier failures were the 3D grounding audit, fixed by lowering the tile to y=0.008).
- Playwright: 81 passed, 1 failed in the full run: Phase 7 "learning platform" test. It passes alone (3/3) both times it was rerun; it failed the same way in the previous phase's full run. Treated as an order-dependent flake, not caused by visuals, but not root-caused.
- Draw-call budget test (415): pad version 1 hit 416/451 and failed; final version passes.
- Phase 11-14 simulation, flow engine, workbench and challenge code untouched (only `schematicAdapter.ts` display counting changed).

## Modified files (this phase)
New: `src/engine/geometry/componentPads.ts`. Edited: `src/engine/scenes/draftingScene.ts`, `src/engine/schematic/schematicAdapter.ts`, `src/components/viewport/Schematic2DViewport.tsx`, `src/app/globals.css`, plus a sed pass over `text-blue/emerald/amber/red/violet-*` classes in `src/**/*.tsx`.

## Screenshots
`docs/phases/visual-screenshots/after15-{3d,2d}-{1440,1024,768,390,360}.png` (lesson, playing), `app2-*.png` (other pages). Earlier `before-*` and `after-*` files are from the first pass.

## Performance
Playback draw calls stay within the 415 budget (pads add +1). Pad geometry/material are tracked in the scene resource scope and disposed with it; the Phase 5/6 GPU-leak tests pass.

## Git
Branch `feature/phase-11`. Nothing committed or pushed. E2E-overwritten screenshots in phase11-4/12/13 were restored with a targeted `git restore -- <dirs>`.
