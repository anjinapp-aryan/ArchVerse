# ArchVerse Phase 10 — Visual Reuse & Design Compatibility Audit

**Auditor Role:** Agent 1 — Creative Director & Open-Source Reuse Auditor  
**Scope:** Phase 10 Visual Transformation into a "Premium Interactive Engineering Atlas"  
**Policy:** `REUSE > ADAPT > REFERENCE > REJECT`  
**Runtime Target:** `three@0.187.0` (`@types/three@0.187.0`), plain `THREE.WebGLRenderer` (`MeshToonMaterial` + ink edges/silhouettes, `NoToneMapping`, `SRGBColorSpace`, `PCFShadowMap`), Next.js `16.4.6`, React `19.3.1`, Tailwind CSS `4.3.5`, TypeScript `7.0.2`, Playwright `1.65.1`.

> **Verification Basis:** All findings below are grounded in direct static reads of `inkworks-skill`, `open-3d-skills`, `docs/research/PHASE_4_SKILL_REUSE_AUDIT.md`, `THIRD_PARTY_NOTICES.md`, `package.json`, `src/engine/core/renderer.ts`, `src/engine/materials/*`, `src/engine/primitives/*`, `src/engine/viewport/*`, `src/app/{layout.tsx,globals.css}`, and `src/components/{shell,viewport}/*`. No global skills were installed, no external repos were executed, and no paid APIs or heavy npm dependencies are proposed.

---

## 1. Audited Visual Reference Repositories

| Repository | Origin | License | Three.js Revision Observed | Primary Phase 10 Role |
| --- | --- | --- | --- | --- |
| `inkworks-skill` | `Moh4696/inkworks-skill` | **MIT** (`Copyright (c) 2026 exploraX`) | Unpinned ESM (`three` + `OrbitControls` addon) | Authoritative aesthetic specification (`look.md`, `sheet.css`, `kit.js`, `sheet.js`, `lessons.md`) for paper/ink tokens, typography, sheet border/zones, datasheet blocks, ghost lines, stream particles, and free-region 2-column callout layout. |
| `open-3d-skills` | `Moh4696/open-3d-skills` | **MIT** (`Copyright (c) 2026 exploraX`) | `0.169.0` (starter `index.html` / `threejs-scene` / `exploded-view`) | Procedural geometry constructors (`lathe`, `sweep`, `arc`, `canvasTex`, `Kit` instancing), interactive inspection primitives (`Exploder`, `Xray`, `Section`, `Picker`), camera framing (`fitFov`, `flyTo`), and Playwright QA probe patterns (`site-check`, `frame-capture`). |

---

## 2. Three.js `0.187.0` & Next.js Compatibility Guardrails

Cross-checking `inkworks-skill` and `open-3d-skills` against ArchVerse's installed `three@0.187.0` and `src/engine/` yields six mandatory compatibility constraints:

1. **Preserve `NoToneMapping`, `SRGBColorSpace`, and `PCFShadowMap` (`src/engine/core/renderer.ts`):**
   - `open-3d-skills/skills/threejs-scene/assets/starter/main.js` (L28–30) uses `ACESFilmicToneMapping` and `PCFSoftShadowMap`. `PCFSoftShadowMap` was deprecated in Three.js r182, and `ACESFilmicToneMapping` shifts crisp `#f8f9fb` / `#161b26` drafting contrasts. ArchVerse's `PersistentRenderer` (`src/engine/core/renderer.ts` L279–291) already enforces `SRGBColorSpace`, `NoToneMapping`, and `PCFShadowMap`—this must be preserved.
2. **Preserve `ShaderMaterial` Color Space Chunks (`src/engine/materials/outlineMaterials.ts`):**
   - `inkworks-skill/skills/inkworks/kit/js/kit.js` (L66–80) omits `#include <tonemapping_fragment>` and `#include <colorspace_fragment>` in its `outlineMat` fragment shader. ArchVerse's `createOutlineMaterial` (`src/engine/materials/outlineMaterials.ts` L34–42) already adds both chunks so `#161b26` renders accurately in `three@0.187.0`.
3. **`InstancedMesh` + `outlineMaterials.ts` Requires `USE_INSTANCING`:**
   - `open-3d-skills`'s `Kit` (`skills/threejs-scene/assets/starter/kit.js` L38–67) batches repeated geometry into `THREE.InstancedMesh`. ArchVerse's `OUTLINE_VERTEX_SHADER` (`src/engine/materials/outlineMaterials.ts` L21–32) currently transforms `modelViewMatrix * vec4(position, 1.0)` without `instanceMatrix`. Any instanced mesh using inverted-hull silhouettes must either use a `USE_INSTANCING`-aware outline shader (`#ifdef USE_INSTANCING`) or use merged `createMergedEdgesForInstances()` crease lines (`src/engine/primitives/geometryFactory.ts` L359–377) + non-instanced silhouette or per-instance merged geometry.
4. **No `THREE.Clock` (`kit/js/sheet.js` L548) — Keep `performance.now()` / Deterministic `timeMs`:**
   - `inkworks-skill` `sheet.js` uses `new THREE.Clock()`, which was deprecated in Three.js r183. ArchVerse already uses `performance.now()` and deterministic `timeMs` in `ViewportController` and `simulationEngine`.
5. **No External CDN Fonts or Python Runtime Dependencies:**
   - `inkworks-skill` specifies `Instrument Serif`, `Geist`, and `Geist Mono`. In Next.js `16.4.6`, load these via `next/font/google` (with `display: "swap"` and CSS variables `--font-serif`, `--font-sans`, `--font-mono` plus system fallbacks) rather than external `<link>` stylesheets that can block offline/sandboxed Playwright checks.
   - `open-3d-skills` `site-check/scripts/check.py` and `frame-capture/scripts/record.py` require Python 3.9+, `playwright`, `pillow`, `ffmpeg`. Keep zero Python dependencies; adapt verification logic into ArchVerse's existing `@playwright/test@1.65.1` suite.
6. **Strict `IResourceManager` `"scene"` Tracking:**
   - All procedural geometries (`lathe`, `sweep`, `arc`), `CanvasTexture` instances (`dotTex`, `canvasTex`), `LineDashedMaterial`, and `InstancedMesh` materials adapted into `src/engine/` must be registered with `resources.track(..., "scene")` so scene switches leak zero GPU objects.

---

## 3. Capability-by-Capability Reuse Audit Matrix

### 3.1 `inkworks-skill` (`Moh4696/inkworks-skill`, MIT)

| Capability | Source Path | `three@0.187.0` Compat | Verdict | ArchVerse Target / Status | Attribution & Notes |
| --- | --- | --- | --- | --- | --- |
| **Typography System** (`Instrument Serif` editorial display + `Geist` UI sans + `Geist Mono` tabular-nums) | `skills/inkworks/references/look.md` (L19–23), `kit/css/sheet.css` (L15–17, L108, L126–128, L143, L219) | N/A (CSS/DOM) | **ADAPT** | `src/app/layout.tsx`, `src/app/globals.css` | Replace generic `ui-sans-serif` with `Instrument Serif`, `Geist`, and `Geist Mono` tokens (`--font-serif`, `--font-sans`, `--font-mono`) via `next/font/google` with system fallbacks and `tabular-nums` on telemetry. |
| **Paper, Ink & Brightness Floor Tokens** (`#f8f9fb` paper, `#161b26` ink, `#4a5263`/`#8a93a3` hierarchy, `#cfd6e0`/`#e4e9f0` rules, `20px`/`100px` grid, `>= #8f98a7` 3D solid floor) | `references/look.md` (L7–13, L29), `references/lessons.md` (L11), `kit/css/sheet.css` (L1–30), `kit/js/kit.js` (L16–17, L51–60) | 100% compatible | **REUSE / ADAPT** | Already adapted in `src/engine/materials/inkMaterials.ts` (L4–38); **adapt** CSS tokens & `.drafting-sheet-grid` in `src/app/globals.css` | Align `globals.css` from `#ffffff` / `24px–120px` slate grid to `#f8f9fb` `--paper`, `rgba(70,110,160,0.06)`/`0.11` `20px–100px` grid, and `--ink`/`--rule` CSS variables. |
| **Engineering Sheet Frame + Coordinate Zone Markers** (outer `1px` `--rule` + inner `1.5px` `--ink` frame, `1–8` top/bottom, `A–E` left/right) | `kit/css/sheet.css` (L38–53), `kit/js/sheet.js` (L643–648) | N/A (DOM/CSS) | **ADAPT** | `src/components/viewport/PersistentViewportHost.tsx` (currently only corner brackets L216–224), `src/app/globals.css` | Upgrade the viewport's corner-bracket div into a crisp technical sheet frame with optional `1–8` / `A–E` zone markers that stay `pointer-events: none` and hide cleanly on `< 960px` screens. |
| **Open Datasheet Sections & Title Block** (`2px` ink top rule, `[A]`/`[B]`/`[C]` boxed index, hairline dividers, zero rounded SaaS cards/shadows, bottom title block) | `references/look.md` (L38–40), `kit/css/sheet.css` (L112–121, L141–154, L211–222) | N/A (DOM/CSS) | **ADAPT** | `src/components/shell/{InspectionPanel,ExplanationPanel,TelemetryRail,TimelineTransport}.tsx`, `src/components/learning/DraftingPrimitives.tsx` | Replace generic Tailwind `border-slate-300 bg-white` stacked boxes with open datasheet section headers (`2px` `#161b26` top rule + boxed mono section letter) and tabular key-value rows. |
| **3-Step Toon + Ink Edge + View-Space Silhouette Shading** (`[150, 205, 255]` `DataTexture`, `EdgesGeometry(30)`, `BackSide` `uPx` hull) | `kit/js/kit.js` (L42–89), `kit/js/sheet.js` (L541) | Compatible (with `#include <colorspace_fragment>` fix already in ArchVerse) | **REUSED** | Already adapted in `src/engine/materials/inkMaterials.ts` & `src/engine/materials/outlineMaterials.ts` | Keep existing ArchVerse modules; extend `outlineMaterials.ts` with `USE_INSTANCING` only if instanced meshes require silhouettes. |
| **Dashed Hidden-Line Ghosts & Ghost Pipe Rings** (`ghostFill` `0.035`, `ghostLine` `LineDashedMaterial` `0.45`, `computeLineDistances()`, `ghostRings()`) | `kit/js/kit.js` (L62–63, L90–113) | 100% compatible (`LineDashedMaterial` requires `.computeLineDistances()`) | **REUSED / ADAPT** | `createGhostFillMaterial` & `createGhostLineMaterial` already exist in `src/engine/materials/inkMaterials.ts` (L218–247); adapt `ghostRings()` helper | Expose a `createGhostHousing()` + `createGhostPipeRings()` helper in `src/engine/primitives/geometryFactory.ts` or conduit builders for translucent network trunks and cutaway casings. |
| **Driver-Synced Flow Stream Particles & Normal-Blended Spark Flashes** (`stream()` `Points` + `dotTex`, `advance(dt)`, `flash()` normal blending, color lerp for heat/load) | `kit/js/kit.js` (L165–225), `references/look.md` (L31–32), `references/lessons.md` (L16, L25–26) | 100% compatible (`PointsMaterial`, `CanvasTexture`, `SpriteMaterial`) | **ADAPT** | `src/engine/viewport/simulationAdapter.ts`, `src/engine/primitives/conduitBuilder.ts` (or packet particle renderer) | Adopt normal-blended `dotTex` `Points` streams advancing strictly by simulation delta (`dt` from `timeMs`, never wall clock when paused) and color-lerp (never additive/emissive glow which vanishes on `#f8f9fb`). |
| **Free-Region Camera Framing & 2-Column De-Overlapped Callouts + Instance Tags** (`setViewOffset`, `footprint()` bounding box, `free` region bounds, `reach`, `compactCallouts`, `itag` tags) | `kit/js/sheet.js` (L386–543), `references/lessons.md` (L7–9) | 100% compatible (`PerspectiveCamera.setViewOffset`, `Vector3.project`) | **ADAPT** | `src/engine/viewport/annotationProjector.ts`, `src/components/viewport/PersistentViewportHost.tsx`, `src/engine/camera/cameraManager.ts` | Upgrade `projectAnnotations()` to accept an explicit `safeRect` / `modelScreenFootprint` (avoiding HUD badges, toolbar, and model overlap), use `36px` reach, and filter to priority callouts on `< 700px` screens. |
| **Short-Screen Compaction & Deterministic `1/N` Speed Controls** (`<= 820px` / `<= 740px` height media rules, `jumpTo(target, dir)`, SVG gauge / cycle scrub chart) | `kit/css/sheet.css` (L227–275), `kit/js/sheet.js` (L84–108, L201–384), `references/lessons.md` (L10, L15) | N/A | **ADAPT / REFERENCE** | `src/app/globals.css`, `src/components/shell/{ArchVerseShell,TimelineTransport}.tsx` | Adapt the `max-height: 820px` compaction rules for `1366x768` laptops so 3D viewport stays `>= 65%` area. Reference `jumpTo(target, dir)` for bidirectional phase stepping. |
| **Vendored Static HTML/JS Kit, `smoke.py` / `record.py` / `engine_sound.py`** | `kit/tools/*`, `scripts/new_project.py`, `kit/js/mechanisms/*` | Static vanilla JS / Python | **REJECT** | None | Do not copy static HTML scaffolding, Python scripts, or audio synthesis into Next.js. |

### 3.2 `open-3d-skills` (`Moh4696/open-3d-skills`, MIT)

| Capability | Source Path | `three@0.187.0` Compat | Verdict | ArchVerse Target / Status | Attribution & Notes |
| --- | --- | --- | --- | --- | --- |
| **Procedural Geometry Helpers (`lathe`, `arc`, mitred XZ `sweep`, `place`, `rng`, `canvasTex`)** | `skills/threejs-scene/assets/starter/kit.js` (L6–30, L70–130), `references/geometry.md` (L15–60) | 100% compatible (`LatheGeometry`, `BufferGeometry`, `CanvasTexture` with `SRGBColorSpace`) | **ADAPT** | `src/engine/primitives/geometryFactory.ts` (or `src/engine/geometry/proceduralBuilders.ts`) | Port typed `lathe()`, `arc()`, mitred XZ `sweep()`, seeded `rng()`, and `canvasTex()` (for crisp technical schematic plates/labels if needed) with `IResourceManager` `"scene"` tracking. |
| **`Kit` InstancedMesh Batcher** (`.def()`, `.add()`, `.build()` with `computeBoundingSphere()`) | `skills/threejs-scene/assets/starter/kit.js` (L38–67), `references/performance.md` (L21–22) | Compatible (`InstancedMesh`, `setColorAt`, `computeBoundingSphere`) | **ADAPT** | `src/engine/primitives/geometryFactory.ts`, `src/engine/primitives/catalog/*` | Ideal for dense repeated architectural sub-parts (rack blades, shard nodes, queue slots, packet buffers). Pair with `createMergedEdgesForInstances()` or a `USE_INSTANCING` outline shader branch. |
| **`Exploder`, `Xray`, `Picker`** (staged smoothstep `w = 2/(n+1)`, reversible shell opacity, opacity-filtered raycasting) | `skills/exploded-view/assets/explode.js` (L20–59, L127–148, L167–192) | 100% compatible | **ADAPTED (Existing)** | `src/engine/primitives/{explodeController,xrayController}.ts`, `src/engine/viewport/interactionPicker.ts` | Already ported to TypeScript in Phase 4 with cloned per-primitive shell materials and `renderOrder` separation (`1`/`2`/`3`). |
| **`Section` Clipping Plane** (`THREE.Plane`, `localClippingEnabled`, shell-only `DoubleSide`) | `skills/exploded-view/assets/explode.js` (L150–164), `skills/exploded-view/SKILL.md` (L60–69) | Compatible (`renderer.localClippingEnabled = true`) | **REFERENCE** | Future LLD cutaway enhancement (`src/engine/primitives/xrayController.ts` / `renderer.ts`) | Keep as reference for Phase 10+ LLD enclosure cutaways. Note: clipping planes must also apply to shell `EdgesGeometry` / silhouette materials so clipped edges don't float. |
| **`Labels` 2-Column DOM+SVG Layout** | `skills/exploded-view/assets/explode.js` (L63–124) | 100% compatible | **ADAPTED (Existing)** | `src/engine/viewport/annotationProjector.ts` | Already adapted; enhance with Inkworks' `footprint()` exclusion & `free` bounds (Section 3.1). |
| **Camera Framing & Motion Ergonomics (`fitFov`, cubic `flyTo`, `VANTAGE`, `prefers-reduced-motion`, idle skip)** | `skills/threejs-scene/assets/starter/main.js` (L16–24, L73–77, L114–131), `references/performance.md` (L26) | 100% compatible | **ADAPT / REUSED** | `src/engine/camera/{cameraManager,cameraPresets}.ts`, `src/engine/viewport/viewportController.ts` | Ensure `fitFov` widens vertical FOV on portrait/mobile (`< 960px`) so architectures are never cropped; respect `prefers-reduced-motion` during camera preset transitions. |
| **Quality Tiers & `renderer.info` Browser QA Pattern (`site-check`)** | `skills/site-check/SKILL.md`, `skills/threejs-scene/references/performance.md` (L5–38), `main.js` (L86–105) | Compatible (`renderer.info` valid in `0.187.0`) | **ADAPT (Pattern Only)** | `tests/e2e/*.spec.ts`, `src/engine/viewport/viewportController.ts` | Adapt `site-check` assertions (zero console/page errors, non-blank WebGL canvas, zero horizontal overflow, `prefers-reduced-motion`, `renderer.info` zero resource growth across mode switches, multi-viewport screenshots at `1920x1080`, `1440x900`, `1366x768`, `768x1024`, `390x844`) into Playwright TS tests. |
| **`frame-capture` Virtual-Clock Recording Pattern** | `skills/frame-capture/SKILL.md` | N/A | **REFERENCE (Pattern Only)** | None in runtime; optional QA helper | Reference `window.__ready` readiness flag and deterministic `performance.now()` discipline. Reject `record.py`, `compare.py`, and Python/ffmpeg CLI tooling. |
| **Outdoor Sky, PMREM IBL, Fog, `GTAOPass`, `UnrealBloomPass`, `EffectComposer`, `4096` `PCFSoftShadowMap`, `ACESFilmicToneMapping`** | `skills/threejs-scene/assets/starter/env.js` (L1–169), `main.js` (L28–70), `references/lighting.md` | Uses deprecated `PCFSoftShadowMap` (r182) + heavy multi-pass post-processing | **REJECT** | None | See Section 4 for the full architectural and visual justification. |

---

## 4. Why Outdoor `Sky` / `GTAOPass` / `UnrealBloomPass` Are Rejected

`open-3d-skills/skills/threejs-scene` (`env.js` and `main.js`) targets photorealistic outdoor architectural scenes (stone pavilions, landscapes, day/golden/night sky presets). Adopting its rendering stack would actively degrade ArchVerse's **Engineering Atlas** identity and frame-rate budget:

1. **Aesthetic Conflict with Engineering Paper (`#f8f9fb`):**
   - `env.js` fills the viewport with a procedural Rayleigh/Mie `Sky` dome, animated FBM `cloudLayer`, `FogExp2`, and dark night domes. ArchVerse renders onto a **transparent WebGL canvas** (`alpha: true`, `setClearColor(0x000000, 0)`) so the crisp CSS `#f8f9fb` grid paper and zone plates show through cleanly.
2. **`ACESFilmicToneMapping` + `PMREMGenerator` Muddy the Ink Palette:**
   - `main.js` enables `ACESFilmicToneMapping` (`exp: 0.62–1.0`) and `env.js` generates a dynamic `PMREMGenerator` cubemap every 6 frames. Filmic tone mapping compresses bright whites (`#ffffff` / `#f8f9fb`) into warm greys and shifts `INK_PALETTE` toon steps (`[150, 205, 255]`), while environment reflections defeat the flat, hand-coloured technical-drawing look (`inkworks-skill/references/look.md` L27, L52).
3. **`GTAOPass` Darkens Clean Paper Joints & Hurts 60 FPS:**
   - `GTAOPass` adds screen-space ambient occlusion across every pass (16 GTAO samples + 16 bilateral denoise samples in `main.js` L62–66), darkening architectural crevices into muddy smudges under `#161b26` ink edges and consuming roughly half the frame budget on integrated/laptop GPUs (`open-3d-skills/references/performance.md` L23).
4. **`UnrealBloomPass` Washes Out on White Paper:**
   - Bloom relies on bright emissives glowing against dark backgrounds. On `#f8f9fb` engineering paper, bloom bleeds pale halos around bright solids and washes out crisp `1.35px` ink silhouettes (`inkworks-skill/references/lessons.md` L25–26).
5. **`4096x4096` `PCFSoftShadowMap` Is Deprecated and Oversized:**
   - `PCFSoftShadowMap` triggers deprecation warnings in `three@0.187.0` (removed/aliased since r182). ArchVerse's `DraftingLightingRig` (`src/engine/materials/lighting.ts`) uses `PCFShadowMap` with a lightweight `1024x1024` desktop key shadow (`castShadow` disabled on mobile) and `HemisphereLight` + counter-fill `DirectionalLight`—achieving crisp depth separation at `< 4 ms` per frame.

**Retained Selective Adaptation:** From `threejs-scene`, ArchVerse retains **only** the non-PBR, zero-post-processing structural ergonomics: `fitFov()` portrait aspect preservation, cubic `flyTo()` camera transitions, `prefers-reduced-motion` compliance, `Kit` `InstancedMesh` batching, procedural `lathe()` / `sweep()` / `arc()` / `canvasTex()` geometry helpers, and `renderer.info` budget telemetry (`< 10 ms`, `< 300` draw calls — ArchVerse targets `< 80` draw calls).

---

## 5. Attribution & Dependency Constraints for Phase 10

1. **Zero New Heavy Dependencies:** Do not install `@react-three/fiber`, `postprocessing`, `three-stdlib`, `@webgpu/types`, Python packages, or external video pipelines. Fonts (`Instrument Serif`, `Geist`, `Geist Mono`) are loaded natively via `next/font/google` in `src/app/layout.tsx`.
2. **File-Level MIT Attribution Headers:** Any new or updated file adapting `inkworks-skill` or `open-3d-skills` helpers (such as `lathe`, `sweep`, `arc`, `Kit`, `stream`, or `placeCallouts` free-region layout) must include:
   - `// Adapted from inkworks-skill (https://github.com/Moh4696/inkworks-skill), MIT License, Copyright (c) 2026 exploraX.`
   - `// Adapted from open-3d-skills (https://github.com/Moh4696/open-3d-skills), MIT License, Copyright (c) 2026 exploraX.`
3. **`THIRD_PARTY_NOTICES.md`:** Updated concurrently in Phase 10 to record the typography, sheet layout, procedural geometry, and browser QA pattern attributions for both MIT repositories.
