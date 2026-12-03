# Third-Party Notices & Attributions

ArchVerse follows a strict `REUSE > ADAPT > REFERENCE > BUILD` engineering policy and uses or adapts MIT / Apache-2.0 / ISC / CC0-compatible open-source software and patterns. Copyleft (`GPL-3.0-only`) and incompatible assets are strictly excluded.

---

## Runtime & Tooling Dependencies (`package.json`)

- **Three.js (`three` `0.187.0`, `@types/three` `0.187.0`)** — MIT License
- **Next.js (`next` `16.4.6`), React (`react` `19.3.1`), React DOM (`react-dom` `19.3.1`)** — MIT License
- **TypeScript (`typescript` `7.0.2`)** — Apache-2.0 License
- **Tailwind CSS (`tailwindcss` `4.3.5`, `@tailwindcss/postcss` `4.3.5`), PostCSS (`8.5.34`)** — MIT License
- **Zustand (`zustand` `5.1.0`)** — MIT License
- **Zod (`zod` `4.6.7`)** — MIT License
- **Vitest (`vitest` `5.1.2`)** — MIT License
- **Playwright (`@playwright/test` `1.65.1`)** — Apache-2.0 License

---

## Adapted & Referenced Open-Source Agent Skills / Repositories

1. **`Moh4696/inkworks-skill`** (`https://github.com/Moh4696/inkworks-skill`)  
   - **License:** MIT License (`Copyright (c) 2026 exploraX`)  
   - **Used For:** Engineering drafting-sheet aesthetic, paper/ink/brightness-floor tokens (`#f8f9fb`, `#161b26`, `>= #8f98a7`), `Instrument Serif` / `Geist` / `Geist Mono` typographic hierarchy, double-border zone frame (`1–8`, `A–E`), open datasheet block rules, 3-step `DataTexture` toon shading, `EdgesGeometry` + `BackSide` view-space silhouette shader, dashed hidden-line ghosts/pipe rings, driver-synced normal-blended stream particles, and free-region 3D-to-2D column callout layout (`src/app/{layout.tsx,globals.css}`, `src/engine/materials/*`, `src/engine/viewport/annotationProjector.ts`, `src/components/{shell,viewport}/*`).

2. **`Moh4696/open-3d-skills`** (`https://github.com/Moh4696/open-3d-skills`)  
   - **License:** MIT License (`Copyright (c) 2026 exploraX`)  
   - **Used For:**
     - `skills/exploded-view/assets/explode.js` (`Exploder` staged smoothstep easing, `Xray` reversible shell translucency, `Picker` opacity-filtered raycasting, and `Section` reference) adapted into `src/engine/primitives/explodeController.ts`, `src/engine/primitives/xrayController.ts`, and `src/engine/viewport/interactionPicker.ts`.
     - `skills/threejs-scene/assets/starter/{kit.js,main.js}` (`fitFov` portrait adjustment, cubic `flyTo`, `prefers-reduced-motion`, `lathe`, `sweep`, `arc`, `canvasTex`, and `Kit` `InstancedMesh` batching helpers; excluding outdoor `Sky`/`PMREMGenerator`/`GTAOPass`/`UnrealBloomPass`) adapted into `src/engine/camera/*` and `src/engine/primitives/geometryFactory.ts`.
     - `skills/site-check/scripts/check.py` (and `skills/frame-capture/SKILL.md` deterministic readiness reference) Playwright `renderer.info` / blank-canvas / overflow / multi-breakpoint verification patterns adapted into TypeScript Playwright specs (`tests/e2e/visualEngine.spec.ts`, `tests/e2e/phase4VisualQA.spec.ts`, and Phase 10 visual QA specs).

3. **`lhlGitHub/threejs-architecture-effects`** (`https://github.com/lhlGitHub/threejs-architecture-effects`)  
   - **License:** MIT License (`Copyright (c) 2026 Hailey`)  
   - **Used For:** Deterministic `0..1` normalized transition curves and geometry-cache / per-material `mergeGeometries` batching patterns adapted into `src/engine/primitives/explodeController.ts` and `src/engine/primitives/geometryFactory.ts`.

4. **`CloudAI-X/threejs-skills`** (`https://github.com/CloudAI-X/threejs-skills`)  
   - **License:** MIT License (`Copyright (c) 2026 CloudAI-X`)  
   - **Used For:** Development-aid `three@0.186+` API compatibility guidelines (`PCFShadowMap`, `Line2`, `ShaderMaterial` ES 3.00 color space chunks, non-recursive `ResourceManager` disposal). Zero runtime code imported.

5. **`scottstts/Threejs-Awesome-Graphics-Agent-Skills` (MIT Subset Only)** (`https://github.com/scottstts/Threejs-Awesome-Graphics-Agent-Skills`)  
   - **License:** MIT License (`Copyright (c) 2026 Scott Sun`, derived from `Friends-Apartment` and `Elysium-Mars-Park`, MIT) for `skills/threejs-procedural-geometry/` only.  
   - **Used For:** `geometry-quality-kit/` (`geometry-audit.js`) adapted into `tests/helpers/geometryAudit.ts`.  
   - **Quarantine Notice:** All `GPL-3.0-only` examples (`wet-puddle-rain`, `deformable-sand`, `simulated-tearable-denim`) and `CC-BY-4.0` assets (`sculpture.glb`) in the upstream repository were strictly rejected and never copied or referenced into ArchVerse.

6. **`zhuyansen/awesome-3d-skills`** (`https://github.com/zhuyansen/awesome-3d-skills`)  
   - **License:** CC0 1.0 Universal (catalog index only)  
   - **Used For:** Ecosystem discovery reference only.
