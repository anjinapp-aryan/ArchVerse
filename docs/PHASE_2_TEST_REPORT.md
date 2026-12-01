# ArchVerse Phase 2 — QA & Performance Test Report

**Verification Date:** 2026-11-30 / 2026-12-01  
**Environment:** Windows, Node.js `v24.14.1`, npm `11.11.0`, Next.js `16.4.6`, Three.js `0.187.0`, Vitest `5.1.2`, Playwright `1.65.1` (Chromium `159.0.8154.6`).

---

## 1. Baseline & Final Verification Results

| Check | Command | Scope & Mode | Result |
| --- | --- | --- | --- |
| **TypeScript Strict** | `npm run typecheck` | `tsc --noEmit` (`strict: true`, `noUncheckedIndexedAccess: true`) | **Passed (`0` errors)** |
| **Unit & Lifecycle Suite** | `npm test` (`vitest run`) | Node environment (`shell.test.ts`: 4, `cameraAndScenes.test.ts`: 7, `engineCore.test.ts`: 14) | **25/25 Passed (3 files, `365ms`)** |
| **Production Build** | `npm run build` | `next build --webpack` (unsandboxed due to Windows sandbox `.next` `mkdir` `EPERM`) | **Passed (`0` warnings, `3/3` static pages)** |
| **Playwright E2E & WebGL QA** | `npm run test:e2e` | Chromium `159.0.8154.6` (`shell.spec.ts`: 3, `visualEngine.spec.ts`: 1; unsandboxed for local port `3000` + browser launch) | **4/4 Passed (`16.4s`)** |

---

## 2. Test Coverage Separation (Mocked/Node vs. Real Browser WebGL)

### A. Vitest Unit & Mocked/Node Lifecycle Tests (`tests/unit/`)
- [shell.test.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/tests/unit/shell.test.ts) (4 tests): Zod schema validation, timeline clamping, Zustand store toggles, `three` package import.
- [cameraAndScenes.test.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/tests/unit/cameraAndScenes.test.ts) (7 tests):
  - All 4 camera presets (`isometric`, `top-blueprint`, `front-elevation`, `side-elevation`), portrait FOV adjustment, fit distance.
  - Smooth cubic flight progression, idle-frame skipping, resize aspect updates, StrictMode `connect()`/`disconnect()`/`dispose()`.
  - `prefers-reduced-motion: reduce` immediate preset snap.
  - `DraftingEnvironment` mobile shadow hiding and grid toggling.
  - `DEMONSTRATION_SCENE` object count (`< 80` renderables), 4 annotations, zero `"scene"` & constant `"engine"` resource count (`1`) across repeated `SceneManager.loadScene()`/`unloadScene()` swaps, and `0/0` after `dispose()`.
- [engineCore.test.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/tests/unit/engineCore.test.ts) (14 tests):
  - `ResourceManager` scope isolation, deduplication, `trackObject3D` texture/material/geometry traversal, fault-isolated `.dispose()`.
  - `InkMaterialLibrary`, `createOutlineMaterial` (`#include <colorspace_fragment>`), `updateOutlinePixelScale`, and `createDraftingLighting` desktop/mobile shadow toggles.
  - `projectAnnotations` frustum filtering, left/right column split, `minGap` de-overlap, margin clamping.
  - `detectQualityTier`, `isWebGLAvailable()` returning `false` in Node SSR, and **mocked/Node** `ViewportController` fallback + StrictMode soft-release lifecycle (explicitly scoped as Node/SSR fallback tests, not real WebGL proof).

### B. Real Chromium WebGL E2E, Visual & Performance Tests (`tests/e2e/`)
- [shell.spec.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/tests/e2e/shell.spec.ts) (3 tests):
  - Desktop (`1280×800`), Tablet (`768×1024`), and Mobile (`390×844`) layout rendering with zero horizontal overflow (`scrollWidth <= innerWidth`) and zero console/page errors.
  - Confirms `data-engine-status="ready"`, `data-mount-status="renderer-attached"`, single `<canvas>` count (`1`), and strict DOM node persistence for both the mount container and `<canvas>` across domain & HLD/LLD switches.
- [visualEngine.spec.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/tests/e2e/visualEngine.spec.ts) (1 comprehensive WebGL QA test):
  - Confirms `window.__archverseEngine` readiness, `"demo-server-rack"` loaded, DPR-synced canvas dimensions, and `0 < drawCalls < 80`.
  - Decodes raw PNG pixels of the `<canvas>` center region (with callouts hidden) via `zlib.inflateSync` to verify non-blank WebGL output.
  - Tests `ISO`, `TOP`, `FRONT`, `SIDE`, and `RESET` from both `DraftingHeader` and `ViewportToolbar`, asserting > 30px annotation projection shifts between presets.
  - Tests pointer drag orbit, wheel zoom, `RESET` restoration (`< 8px` drift), `Grid` toggle, `Callouts` toggle, and desktop → `960×720` → `390×844` (`MOBILE`) resize sync.

---

## 3. Measured WebGL Render & Performance Telemetry (Observed in Chromium `159.0.8154.6`)

- **Viewport Size (Desktop):** `896 × 616px` / `896 × 617px` (`DPR 1`)
- **Active Scene:** `demo-server-rack`
- **Observed Draw Calls:** `59` draw calls on Desktop (`60` observed after Mobile resize; target `< 80`).
- **Canvas Center Pixel Verification (`896 × 617`, 22,196 sampled center pixels):**
  - `uniqueQuantizedColors`: `243`
  - `nonBackgroundPixels`: `20,544 / 22,196`
  - `darkInkPixels`: `329`
- **Measured `requestAnimationFrame` Frame Timing during `TOP` Preset Flight (`45` frames):**
  - `avgMs`: **`16.66 ms`** (~`60.0 FPS`)
  - `minMs`: `16.60 ms`
  - `p95Ms`: `16.70 ms`
  - `maxMs`: `16.80 ms`

---

## 4. Independent Code Review Summary

Agent 7 (`code-reviewer`) audited all files across `package.json`, `src/`, `tests/`, and `docs/` and identified **0 Critical**, **3 High**, and **5 Medium** items—all resolved and re-verified before final acceptance:
1. Fixed `InkMaterialLibrary` per-scene `DataTexture` `"engine"` scope leak and double-dispose (`inkMaterials.ts`).
2. Pinned all dependencies in `package.json` to resolved lockfile versions instead of `"latest"`.
3. Removed hardcoded Windows user screenshot path in `visualEngine.spec.ts` in favor of `process.env.ARCHVERSE_SCREENSHOT_DIR` / `testInfo.outputPath()`.
4. Eliminated continuous 4 Hz idle `emitStats()` React re-renders (`viewportController.ts`).
5. Added dynamic shadow toggling on resize (`PersistentRenderer.setShadowsEnabled` + shadow-catcher plane sync).
6. Eliminated `640px–780px` & mobile top-overlay overlap and leader-line-through-text artifacts (`PersistentViewportHost.tsx`, `ViewportToolbar.tsx`).
7. Remediated accessibility gaps: single persistent `<h1>`, WCAG AA text contrast (`slate-500`/`slate-600`), `focus-visible` ring on `<select>`, and full ARIA tab/tabpanel + arrow-key support on mobile tabs.
8. Guarded `OrbitControls.dispose()` in `CameraManager.dispose()` for `three@0.187.0` `domElement === null` safety.
