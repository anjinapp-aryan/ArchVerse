# ArchVerse Phase 2 — Source Reuse & Compatibility Audit

**Scope:** Phase 2 Engineering Visual Engine (`src/engine/`), audited against the existing Phase 1.1 shell and local scratch reference repositories.
**Policy:** `REUSE > ADAPT > REFERENCE > BUILD`

---

## 1. Audited Source Repositories & Licenses

| Source | Path / Origin | License | Three.js Revision | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Workspace Runtime** | `F:\G_ANTI_GRAVITY_WORKSPACE\ArchVerse\package.json` | Private (`three` MIT, `next`/`react`/`zustand`/`zod` MIT, `typescript` Apache-2.0) | `0.187.0` (`REVISION = '187'`) | Active target |
| **Inkworks Skill** | `scratch/inkworks-skill` (`Moh4696/inkworks-skill`) | MIT License (`Copyright (c) 2026 exploraX`) | `r169` (`kit/vendor/three/three.module.js` L6, `REVISION = '169'`, MIT) | Audited |
| **Open 3D Skills** | `scratch/open-3d-skills` (`Moh4696/open-3d-skills`) | MIT License (`Copyright (c) 2026 exploraX`) | `r169` (`three@0.169.0` CDN importmap in `starter/index.html` L12 & `demo/index.html` L10) | Audited |

> **Path Verification Notes:**
> - In `inkworks-skill`, vendored Three.js resides at `skills/inkworks/kit/vendor/three/three.module.js` and `skills/inkworks/kit/vendor/three/LICENSE` (not `skills/inkworks/vendor/three/`).
> - In `open-3d-skills`, the exploded-view skill directory is `skills/exploded-view/` (with `assets/explode.js` and `assets/demo/motor.js`), rather than `skills/exploded-parts/`.

---

## 2. Granular Reuse Classification Matrix

### 2.1 `inkworks-skill` (`skills/inkworks/`)

| Module / Capability | Exact Source Reference | License | Classification | Rationale & Phase 2 Target |
| :--- | :--- | :--- | :--- | :--- |
| **WebGLRenderer & sRGB Setup** | `kit/js/kit.js` L24–28 (`WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false })`, `setPixelRatio(Math.min(dpr, 2))`, `setClearColor(0x000000, 0)`, `outputColorSpace = THREE.SRGBColorSpace`) | MIT | **ADAPT** | Transparent clear lets CSS `.drafting-sheet-grid` show through; wrap inside `src/engine/core/VisualEngine.ts` with context-loss handling, resize synchronization, and React 19 StrictMode idempotent attach/detach. |
| **3-Step Toon Ramp & Material Palette** | `kit/js/kit.js` L42–60 (`DataTexture` `[150, 205, 255]`, `MeshToonMaterial` with `polygonOffset: true`, palette `steel`, `alloy`, `dark`, `valve`, `ceramic`, `rubber`, `copper`, `glass`); `references/look.md` L27–29 | MIT | **ADAPT** | Gives crisp hand-colored drafting contrast on white paper without dark-blob crushing (`#8f98a7` floor). Port to `src/engine/materials/BlueprintMaterials.ts` with semantic ArchVerse system colors and `DisposalRegistry` tracking. |
| **Part Wrapper (`EdgesGeometry` + Inverted-Hull `outlineMat`)** | `kit/js/kit.js` L61–89 (`lineMat`, `outlineMat` ShaderMaterial pushing `mv.xyz += n * uPx * max(-mv.z, 0.1)`, `part(geo, mat, { edges, outline })`) | MIT | **ADAPT** | Core Inkworks aesthetic. Must be adapted in `src/engine/materials/InkOutline.ts` to add `#include <colorspace_fragment>` (fixes linear-to-sRGB darkening in r187), handle orthographic/camera-independent `uPx` or `InstancedMesh` support, and avoid sharing mutable uniforms without clean disposal. |
| **Hidden-Line Ghost & Dashed Rings** | `kit/js/kit.js` L62–63, L90–113 (`ghostFill`, `ghostLine` `LineDashedMaterial`, `computeLineDistances()`, `ghost()`, `ghostRings()`) | MIT | **ADAPT** | Ideal for cutaway housings, VPC/cluster boundaries, and X-ray enclosures. Port to `src/engine/materials/` and `src/engine/geometry/`. |
| **2-Point Lighting Rig** | `kit/js/kit.js` L37–40 (`HemisphereLight(0xffffff, 0x8a96aa, 1.5)` + `DirectionalLight(0xffffff, 2.2)` at `(4, 8, 6)`); `references/look.md` L27 | MIT | **ADAPT** | Clean shadow-free drafting illumination with clear planar separation and zero muddy shadow acne. Move into `src/engine/core/LightingRig.ts`. |
| **Procedural Geometry Helpers (`xCyl`, `gearGeometry`, `springGeometry`, `hull`)** | `kit/js/kit.js` L125–163; `kit/js/mechanisms/engine.js` L113–148 | MIT | **REFERENCE / ADAPT (Selective)** | `xCyl` / axis-aligned cylinder helpers and `hull` are useful references; `gearGeometry` / `springGeometry` are mechanical-specific and not needed in Phase 2 software-architecture primitives. |
| **Scrub-Safe Flow Particle Streams (`stream`) & `flashTexture`** | `kit/js/kit.js` L165–225 (`CatmullRomCurve3`, `PointsMaterial` with `CanvasTexture` dot, `advance(dt)` driven by delta-driver not wall clock) | MIT | **ADAPT (Concept)** | Critical insight: tie flow advances to deterministic simulation delta (`t - lastT`), never wall clock, and use normal blending on white backgrounds (`kit.js` L167). Phase 2–4 will replace per-stream `Points` with pooled/instanced packet glyphs in `src/engine/` & `src/primitives/`. |
| **View Offset Centering & Fit Distance** | `kit/js/sheet.js` L512–545 (`camera.setViewOffset`, `fitDist` from `tanV`/`tanH`, `uPx` calculation) | MIT | **REFERENCE** | Useful camera framing math when side panels overlay the canvas; ArchVerse places its canvas in its own flex container (`PersistentViewportHost.tsx`), so `setViewOffset` is only needed if overlays float over the canvas. |
| **Screen-Space Callout De-Overlap & SVG Leaders** | `kit/js/sheet.js` L386–459 (`placeCallouts`: 3D projection, X-midpoint split into L/R columns, Y-sort + overlap push-apart, clamp to bounds, SVG elbow polyline) | MIT | **ADAPT** | Directly solves overlapping drafting balloons during orbit/zoom. Port pure projection + column de-overlap algorithm into `src/engine/viewport/BalloonProjector.ts` and render SVG/HTML overlay cleanly inside React. |
| **Vanilla DOM Builder, Global `window.__sheet`, `rAF` Loop** | `kit/js/sheet.js` L1–385, L547–699; `kit/js/main.js` L1–8; `kit/js/mechanisms/engine.js` | MIT | **REJECT** | Conflicts with Next.js App Router, React 19, Tailwind CSS, Zustand (`useWorkspaceStore`), and pure-TS `SimulationEngine` separation (ADR-001, ADR-003, ADR-006). |
| **Closed-Form `theta` Driver & `look.md` Palette Tokens** | `kit/js/sheet.js` L41–57; `references/look.md` L7–33 | MIT | **REFERENCE** | Validates ArchVerse's single-playhead deterministic scrubbing model and reinforces avoiding colors darker than `#8f98a7` on white drafting paper. |

---

### 2.2 `open-3d-skills` (`skills/threejs-scene/`, `skills/exploded-view/`, `skills/site-check/`)

| Module / Capability | Exact Source Reference | License | Classification | Rationale & Phase 2 Target |
| :--- | :--- | :--- | :--- | :--- |
| **Staged `Exploder` (`userData.stage`, `userData.explode`)** | `skills/exploded-view/assets/explode.js` L20–59 (`Exploder`, overlapping stage windows `w = 2 / (n + 1)`, smoothstep interpolation from `home` + `off`) | MIT | **ADAPT** | Proven staged assembly/disassembly math. Adapt into `src/engine/scenes/ExplodeController.ts` using explicit TypeScript `ExplodablePart` contracts rather than untyped `userData` mutations, supporting smooth tweening on `explodedView` toggle. |
| **`Xray` Shell Material Controller** | `skills/exploded-view/assets/explode.js` L127–148 (`Xray`: caches original `opacity`, `transparent`, `depthWrite`; toggles shell materials to translucent glass + `needsUpdate = true`) | MIT | **ADAPT** | Clean reversible X-ray toggling. Adapt into `src/engine/materials/XrayController.ts` using tracked material clones/instances (no shared material mutation bug) and smooth opacity interpolation. |
| **`Section` Clipping Plane Cutaway** | `skills/exploded-view/assets/explode.js` L150–164 (`Section`: `THREE.Plane`, `localClippingEnabled = true`, `clipShadows = true`, `DoubleSide`) | MIT | **REFERENCE** | Optional Phase 4/6 enhancement for cutaway database/container housings; keep `renderer.localClippingEnabled` hook available in `VisualEngine`. |
| **`Labels` Two-Column Projection** | `skills/exploded-view/assets/explode.js` L63–124 (`Labels`: `localToWorld`, frustum visibility check, L/R column stacking, SVG `<path>` elbow leaders) | MIT | **ADAPT** | Complements `sheet.js` `placeCallouts`; merge best parts (frustum check + visibility toggle + bounding clamp) into `src/engine/viewport/BalloonProjector.ts`. |
| **`Picker` Raycaster Hover/Click** | `skills/exploded-view/assets/explode.js` L167–192 (`Raycaster`, ignores `material.opacity < 0.3` ghost shells, walks parent chain to part root) | MIT | **ADAPT** | Skipping translucent X-ray shells during raycasting prevents outer casings from blocking clicks on internal components. Port into `src/engine/viewport/InteractionPicker.ts`. |
| **Procedural Geometry `Kit`, `sweep`, `lathe`, `place`, `rng`** | `skills/threejs-scene/assets/starter/kit.js` L1–130; `references/geometry.md` | MIT | **ADAPT** | `InstancedMesh` batch builder (`Kit`), mitred XZ `sweep()`, `lathe()`, `place()`, and deterministic `rng()` are ideal foundations for `src/engine/geometry/` (conduits, server racks, rings, packet pools). |
| **Portrait FOV Widening (`fitFov`) & Cubic Camera Flights (`flyTo`)** | `skills/threejs-scene/assets/starter/main.js` L73–77, L113–131 | MIT | **ADAPT** | `fitFov` prevents horizontal cropping on mobile/narrow split panes; cubic arc `flyTo` + `prefers-reduced-motion` bypass belongs in `src/engine/camera/CameraRig.ts`. |
| **Auto Quality Tiering & Idle-Frame Skip** | `skills/threejs-scene/assets/starter/main.js` L86–105; `references/performance.md` L19–33 | MIT | **REFERENCE / ADAPT (Phase 9)** | Good pattern for DPR capping (`<= 2`, dropping to `1.5`/`1`) and skipping `renderer.render()` when camera/controls/timeline are idle to save laptop battery. |
| **Atmospheric `Sky`, `PMREMGenerator`, `GTAOPass`, `UnrealBloomPass`, `4096` Shadows** | `skills/threejs-scene/assets/starter/env.js` L1–169; `main.js` L50–70; `references/lighting.md` | MIT | **REJECT (for Core Blueprint Mode)** | Heavy PBR sky/cloud/bloom/GTAO pipeline conflicts with ArchVerse's crisp white engineering drafting-sheet aesthetic (`inkworks` rule: no sky, no bloom, no muddied AO on white paper) and hurts frame budgets on integrated GPUs. |
| **Playwright WebGL Probe (`check.py`)** | `skills/site-check/scripts/check.py` L34–61 (`FRAME_TIME`, `PROBE` reading `renderer.info`, blank-canvas stddev check, overflow check) | MIT | **ADAPT (for Phase 2/8 QA)** | Directly informs ArchVerse's Playwright E2E WebGL verification (`tests/e2e/`) by inspecting `renderer.info.memory.geometries`/`textures` after scene swaps and detecting blank canvases. |

---

### 2.3 Existing ArchVerse Phase 1.1 Workspace Contracts (Reused Directly)

| File | Symbol / Contract | Classification | Integration Note |
| :--- | :--- | :--- | :--- |
| `src/engines/visual/viewportContract.ts` | `ViewportDimensions`, `PersistentViewportHandle`, `ViewportMountStatus` | **REUSE** | `src/engine/viewport/` attaches `VisualEngine` to `PersistentViewportHandle.container` and reads `getDimensions()`. |
| `src/components/viewport/PersistentViewportHost.tsx` | `PersistentViewportHost` (`mountRef`, `ResizeObserver`, `.drafting-sheet-grid`) | **REUSE / WIRE IN PHASE 2.4** | Existing shell host stays untouched during Phase 2.1; Phase 2.4 wires `VisualEngine` mount + SVG balloon overlay inside this host. |
| `src/state/useWorkspaceStore.ts` | `useWorkspaceStore` (`cameraPreset`, `explodedView`, `xrayMode`, `showGrid`, `showBalloons`, `currentTimeMs`, `isPlaying`, `playbackSpeed`) | **REUSE** | `VisualEngine` reads transient state via `useWorkspaceStore.getState()` / `.subscribe()` outside React render cycles (ADR-006). |
| `src/engines/content/shellSchema.ts` | `CameraPreset`, `ViewMode`, `LearningDomainId`, `ScenarioPresetId` | **REUSE** | Canonical union types consumed by `CameraRig` and `SceneDefinition`. |

---

## 3. Summary of Architectural Decisions from Audit

1. **Visual Aesthetic Direction:** Adopt `inkworks` (`MeshToonMaterial` 3-step ramp + `EdgesGeometry` ink lines + corrected `ShaderMaterial` silhouette outline + transparent clear over CSS grid) over `open-3d-skills/threejs-scene` (outdoor PBR + post-processing).
2. **Interaction & Teardown Mechanics:** Adopt `open-3d-skills/exploded-view` (`Exploder` staged offsets, `Xray` shell toggling, `Picker` opacity-filtered raycasting) and `threejs-scene/kit.js` (`InstancedMesh` batching, mitred `sweep`, deterministic `rng`).
3. **Strict Decoupling & Disposal:** Replace all global DOM/window coupling (`sheet.js`, `main.js`) with typed TypeScript modules under `src/engine/` governed by a central `DisposalRegistry` and bound to `useWorkspaceStore` + `PersistentViewportHandle`.
