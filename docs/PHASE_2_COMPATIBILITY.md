# ArchVerse Phase 2 — Compatibility & Runtime Verification Report

**Target Workspace Versions (Verified in `node_modules/`):**
- `three`: `0.187.0` (`REVISION = '187'`)
- `@types/three`: `0.187.0`
- `next`: `16.4.6` (`reactStrictMode: true` in `next.config.ts`)
- `react` / `react-dom`: `19.3.1`
- `typescript`: `7.0.2` (`strict: true`, `noUncheckedIndexedAccess: true`)
- `zustand`: `5.1.0` | `zod`: `4.6.7` | `vitest`: `5.1.2` (`environment: "node"`)

**Reference Repos Audited:**
- `inkworks-skill` (`three` `REVISION = '169'` vendored at `skills/inkworks/kit/vendor/three/three.module.js`)
- `open-3d-skills` (`three@0.169.0` pinned via import map in `starter/index.html` and `demo/index.html`)

---

## 1. Three.js `r169` → `0.187.0` (`r187`) API Compatibility Matrix

| API / Pattern | Reference Usage (`r169`) | Status in `three@0.187.0` | Compatibility Verdict & Action |
| :--- | :--- | :--- | :--- |
| **`OrbitControls` import & inheritance** | `import { OrbitControls } from 'three/addons/controls/OrbitControls.js'` (`kit.js` L7) | Present under both `three/addons/*` and `three/examples/jsm/*` in `package.json` `exports`. In `r187`, `OrbitControls<TCamera extends Camera = Camera>` extends `Controls` (`Controls.d.ts`) with `connect(el)`, `disconnect()`, `dispose()`, and optional `domElement` in constructor. | **Compatible.** Prefer `three/examples/jsm/controls/OrbitControls.js` (or `three/addons/...`, both mapped in `node_modules/three/package.json`). Use `connect()` / `disconnect()` / `dispose()` for clean React lifecycle handling. |
| **`WebGLRenderer.outputColorSpace`** | `renderer.outputColorSpace = THREE.SRGBColorSpace` (`kit.js` L27) | `outputColorSpace` defaults to `THREE.SRGBColorSpace` in `r187` (`WebGLRenderer.d.ts`). Legacy `outputEncoding`, `sRGBEncoding`, `gammaFactor`, and `useLegacyLights` are completely removed from `three.module.js` and `three.core.js`. | **Compatible.** Keep explicit `THREE.SRGBColorSpace` assignment; do not use pre-r152 encoding flags. |
| **`ColorManagement.enabled`** | Implicitly enabled in `r169` | `ColorManagement.enabled = true`, `workingColorSpace = LinearSRGBColorSpace` in `three.core.js`. Hex strings like `'#161b26'` are auto-converted from sRGB to Linear-sRGB in `THREE.Color`. | **Action Required (Shader Fix).** See §2.1 below regarding `outlineMat`. |
| **`toneMapping`** | Default (`NoToneMapping`) in `inkworks`; `ACESFilmicToneMapping` in `open-3d-skills` | `NoToneMapping`, `ACESFilmicToneMapping`, `NeutralToneMapping`, etc. all present. Default on `WebGLRenderer` is `NoToneMapping`. | **Compatible (Design Note).** Use `NoToneMapping` (or `NeutralToneMapping` at exposure `1.0` if PBR highlights are added later) so pure `#ffffff` paper and exact semantic blueprint hex colors do not warm-shift under ACES. |
| **`DataTexture` 3-step toon ramp** | `new THREE.DataTexture(new Uint8Array([150,150,150,255,...]), 3, 1)` + `NearestFilter` (`kit.js` L43–45) | `DataTexture` defaults in `r187` are `RGBAFormat`, `UnsignedByteType`, `NearestFilter` (min & mag), `flipY = false`, `generateMipmaps = false`, `colorSpace = NoColorSpace`. `gradientmap_pars_fragment` samples `texture2D(gradientMap, coord).r`. | **Compatible.** Keep `colorSpace = NoColorSpace` (default) so the luminance ramp `[150, 205, 255]` is not gamma-decoded. |
| **`MeshToonMaterial` + `polygonOffset`** | `polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1` (`kit.js` L48) | Unchanged in `r187`. Pushes shaded faces 1 unit back in depth so `EdgesGeometry` ink lines render cleanly without z-fighting. | **Compatible.** Essential for crisp blueprint edges. |
| **`EdgesGeometry` & `LineDashedMaterial`** | `new THREE.EdgesGeometry(geo, threshold)`, `l.computeLineDistances()` (`kit.js` L86, L94–95) | Present and unchanged in `three.core.js`. `computeLineDistances()` remains required on `Line` / `LineSegments` using `LineDashedMaterial`. | **Compatible.** |
| **`BufferGeometryUtils.mergeGeometries`** | Referenced in `threejs-scene/SKILL.md` L66 | Exported from `three/examples/jsm/utils/BufferGeometryUtils.js` (`BufferGeometryUtils.d.ts` verified). (Note: deprecated `mergeBufferGeometries` is removed.) | **Compatible.** Use `mergeGeometries` and ensure identical attributes across inputs. |
| **`LineSegments2` / `LineMaterial`** | Documented in ArchVerse `docs/REUSE_AUDIT.md` | Verified present at `three/examples/jsm/lines/LineSegments2.js`, `LineMaterial.js`, `LineSegmentsGeometry.js`. | **Compatible.** If thick (`> 1px`) ink lines are used, update `lineMaterial.resolution.set(w, h)` on every resize and dispose `LineSegmentsGeometry` + `LineMaterial` cleanly. |
| **`PerspectiveCamera.setViewOffset`** | `camera.setViewOffset(...)` (`sheet.js` L533) | Verified present on `PerspectiveCamera` (`three.core.js`). | **Compatible.** |
| **`WebGLRenderer.localClippingEnabled`** | `renderer.localClippingEnabled = true` (`explode.js` L150) | Present in `r187` (`three.module.js`). | **Compatible.** |

---

## 2. Shader, Geometry & Material Compatibility Deep-Dive

### 2.1 `inkworks` `outlineMat` Color Space Bug in `r169` / `r187`
In `inkworks/kit/js/kit.js` (L66–80), `outlineMat` is a `THREE.ShaderMaterial`:
```glsl
uniform vec3 uColor;
void main() { gl_FragColor = vec4(uColor, 1.0); }
```
Because `ColorManagement.enabled` is `true` in `three@0.187.0`, `new THREE.Color('#161b26')` stores **Linear-sRGB** floats (`~0.0075, 0.0103, 0.0203`), NOT sRGB floats. Because `ShaderMaterial` in Three.js does **not** automatically append `#include <colorspace_fragment>` (unlike `MeshBasicMaterial` / `MeshToonMaterial`), `outlineMat` outputs raw linear floats directly into the sRGB canvas buffer, making `#161b26` render significantly darker than `LineBasicMaterial` and CSS `#161b26`.

**Required Adaptation for `src/engine/materials/InkOutline.ts`:**
1. Include `#include <tonemapping_fragment>` and `#include <colorspace_fragment>` at the end of `fragmentShader` so `uColor` undergoes `linearToOutputTexel(gl_FragColor)` identically to `MeshToonMaterial` and `LineBasicMaterial`.
2. `gl_FragColor` remains valid in WebGL2 because Three.js `WebGLProgram` rewrites/defines `gl_FragColor` to `pc_fragColor` for GLSL3 compilation, and `#include <colorspace_fragment>` wraps `gl_FragColor` cleanly.
3. For `InstancedMesh` support, either guard outline hulls to non-instanced `Mesh` or include `#ifdef USE_INSTANCING` (`instanceMatrix`) in the outline vertex shader.
4. For `OrthographicCamera` or isometric-biased camera presets, `max(-mv.z, 0.1)` in `outlineMat` assumes a `PerspectiveCamera`; if an `OrthographicCamera` is used, compute `uPx` from `(top - bottom) / viewportHeight` without multiplying by `-mv.z`.

### 2.2 `onBeforeCompile` & Shader Program Cache Keys
If any custom shader patches are added via `material.onBeforeCompile`:
- Always define `material.customProgramCacheKey = () => 'archverse-<variant>'` (verified present in `three@0.187.0`), because Three.js caches compiled GLSL programs by material class + cache key.
- Dispose cloned/patched materials explicitly via `DisposalRegistry` so WebGL shader programs do not accumulate.

### 2.3 `EdgesGeometry` on Curved vs Box/Extruded Primitives
- `EdgesGeometry(geo, 30)` extracts hard edges cleanly for boxes, cylinders, and extrusions, and `thresholdAngle = 30` suppresses longitudinal tessellation lines on smooth cylinders.
- For thin curved tubes (`TubeGeometry` / pipes), `EdgesGeometry` produces no silhouette edges (only end caps); use `inkworks`'s `ghostRings()` or `outlineMat` inverted-hull mesh to preserve contour readability.

---

## 3. React 19 StrictMode (`reactStrictMode: true`) Lifecycle Notes

`next.config.ts` enables `reactStrictMode: true` with React `19.3.1`. In development (`next dev`), React 19 invokes `useEffect` setup → cleanup → setup twice on initial mount, and preserves component state / refs across simulated remounts.

**Failure modes if unguarded:**
1. Calling `new THREE.WebGLRenderer()` unconditionally inside `useEffect` without a cleanup or singleton guard creates **two WebGL contexts** on mount; if cleanup fails to cancel `requestAnimationFrame` or disconnect `OrbitControls`, phantom loops and duplicate event listeners persist.
2. Calling `renderer.forceContextLoss()` during StrictMode's simulated unmount destroys the WebGL context on the shared canvas or forces costly shader recompilation on the immediate remount.

**Required Architecture for `src/engine/` & `PersistentViewportHost`:**
- **Idempotent Attach / Detach Lifecycle:**
  - `VisualEngine` owns a single `WebGLRenderer` (created lazily on client mount when attached to `PersistentViewportHandle.container`).
  - On `attach(handle)`: append `renderer.domElement` if not already a child of `handle.container`, `controls.connect(renderer.domElement)`, bind `ResizeObserver` / pointer listeners, and start the `rAF` loop (`rafId !== null` guard prevents duplicate loops).
  - On `detach()` (StrictMode cleanup or route unmount): `cancelAnimationFrame(rafId)`, `rafId = null`, `controls.disconnect()`, remove DOM listeners, and pause rendering.
  - Only call `renderer.dispose()` (and full GPU resource teardown) on explicit `engine.destroy()` (permanent app teardown), **never** on transient StrictMode cleanup if the `VisualEngine` instance is retained, OR ensure StrictMode cleanup cleanly disposes both the `WebGLRenderer` and removes its `<canvas>` DOM element before the second setup creates a fresh one cleanly with zero leaked contexts.
  - **Recommended Pattern:** Hold a module-scoped or ref-guarded `VisualEngine` singleton bound to `PersistentViewportHost` that cleanly tears down listeners/`rAF` on `detach()`, and disposes **lesson scenes** via `DisposalRegistry.disposeAll()` on every lesson swap—keeping the `WebGLRenderer` alive across Next.js route transitions (ADR-002).

---

## 4. Next.js 16 App Router SSR & Bundling Boundaries

- **Server vs Client Isolation:** Next.js 16 (`next: 16.4.6`) pre-renders pages on the server in Node.js, where `window`, `document`, `HTMLCanvasElement`, `ResizeObserver`, and `WebGLRenderingContext` do not exist.
  - **Rule 1:** Every file in `src/engine/` that instantiates `WebGLRenderer`, touches `document.createElement('canvas')` (e.g., procedural textures), or binds DOM events MUST only be imported/invoked from `"use client"` components inside `useEffect` or event handlers—never at module top-level side effects.
  - **Rule 2:** Avoid top-level `document.createElement(...)` in `src/engine/` modules (unlike `inkworks/kit.js` L191 `const dotTex = (() => { document.createElement('canvas')... })()`), because importing that module during SSR or in `vitest` (`environment: "node"`) will throw `ReferenceError: document is not defined`. All `CanvasTexture` and `DataTexture` factories must be **lazy** (instantiated inside a `MaterialLibrary` / `VisualEngine` constructor or method, never at module evaluation time).
- **Vitest Isolation:** `vitest.config.mts` runs with `environment: "node"`. Pure math/projection helpers (e.g., column de-overlap algorithm, exploded stage curve `smoothstep`, `DisposalRegistry` unit logic) should have zero `document`/`window` top-level calls so they can be unit-tested directly in Vitest without DOM mocks.
- **TypeScript Strictness:** `tsconfig.json` enforces `"strict": true` and `"noUncheckedIndexedAccess": true`. All array/record lookups in `src/engine/` (e.g., `presets[id]`, `stages[i]`, `materials[key]`) must handle `undefined` explicitly without `!` assertions.

---

## 5. Browser, WebGL & Performance Caveats

| Area | Caveat / Platform Behavior | ArchVerse Mitigation |
| :--- | :--- | :--- |
| **WebGL Context Limit** | Chromium/WebKit limit active WebGL contexts per origin to ~8–16; creating a new renderer per lesson triggers `WARNING: Too many active WebGL contexts` and blank frames. | Single persistent `WebGLRenderer` in `PersistentViewportHost` (ADR-002); swap `THREE.Group` scenes and run `DisposalRegistry.disposeAll()`. |
| **WebGL `lineWidth` = `1px` Cap** | Under ANGLE (Windows/macOS Chromium) and WebKit, `WebGLRenderingContext.lineWidth` is clamped to `1.0` for `LineBasicMaterial` and `LineDashedMaterial`. | Keep primary CAD edges at crisp `1px` `LineBasicMaterial` (`opacity: 0.85`), supplemented by `outlineMat` inverted-hull silhouettes for variable outer weight; use `LineSegments2` + `LineMaterial` selectively where thick (`2–3px`) conduit/highlight strokes are required. |
| **Transparent Canvas & White Paper** | `alpha: true` with `setClearColor(0x000000, 0)` lets the CSS `.drafting-sheet-grid` show through, matching `inkworks`. | Keep `alpha: true` and `premultipliedAlpha: true` (Three.js default); avoid additive blending (`AdditiveBlending`) which disappears on `#ffffff` paper (`inkworks/kit.js` L167). |
| **High-DPI & Mobile GPU Cost** | 3× mobile screens render 2.25× more fragments than 2× with negligible visual gain. | Cap `renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))` (matches `PersistentViewportHost.tsx` L45). |
| **Touch Scrolling vs Orbit** | Dragging on mobile scrolls the page instead of orbiting `OrbitControls` unless prevented. | Apply CSS `touch-action: none` on the WebGL canvas element (`inkworks/sheet.css` L57). |
| **Idle CPU/GPU Burn** | Continuous `requestAnimationFrame` renders even when paused and camera is stationary. | Dirty-frame / idle-skip tracking (`needsRender` flag set by timeline advance, `OrbitControls` `'change'` event, resize, explode/xray tween, or hover change). |
| **`prefers-reduced-motion`** | Users with reduced motion expect instant camera transitions rather than animated flights. | Check `window.matchMedia('(prefers-reduced-motion: reduce)').matches` in `CameraRig.applyPreset()` and snap immediately when true (`open-3d-skills/main.js` L120). |
| **Headless Playwright WebGL** | Headless Chromium without GPU falls back to SwiftShader (`ms/frame` not representative of real GPU); WebKit may throttle rAF when hidden. | In Playwright E2E, assert non-blank pixels, zero console/page errors, and `renderer.info.memory` stability across scene swaps; run GPU timing benchmarks with `--enable-gpu` when available (`open-3d-skills/site-check/scripts/check.py` L78). |
