# ArchVerse Phase 2 — Implementation Summary

**Status:** Implemented & verified locally (uncommitted working tree on `main`).  
**Canonical Three.js Version:** `0.187.0` (`@types/three@0.187.0`).

---

## 1. Implemented Modules

### Core Engine (`src/engine/core/`)
- [engineTypes.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/core/engineTypes.ts): Shared contracts for `IResourceManager`, `RendererConfig`, `EngineRenderStats`, `ViewportStatus`, `CameraPresetMap`, `SceneAnnotationAnchor`, `ProjectedAnnotation`, `BlueprintSceneDefinition`, and Phase 4/6 extension points.
- [resourceManager.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/core/resourceManager.ts): Scoped (`"engine"` / `"scene"`) GPU resource tracking and deduplicated disposal across geometries, single/array materials, and texture slots.
- [renderer.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/core/renderer.ts): `PersistentRenderer` (`WebGLRenderer` singleton wrapper, DPR `<= 2`, `SRGBColorSpace`, `NoToneMapping`, `PCFShadowMap`, dynamic `setShadowsEnabled()`, `webglcontextlost`/`restored`, `isWebGLAvailable()`, `WebGLInitializationError`).
- [sceneManager.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/core/sceneManager.ts): Single persistent `THREE.Scene` with hot-swappable `BlueprintSceneDefinition` mounting and automatic `"scene"` scope cleanup.

### Camera System (`src/engine/camera/`)
- [cameraPresets.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/camera/cameraPresets.ts): `isometric`, `top-blueprint`, `front-elevation`, and `side-elevation` presets, plus `computePortraitAdjustedFov()` and `computeFitDistance()`.
- [cameraManager.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/camera/cameraManager.ts): `PerspectiveCamera` + `OrbitControls` (`enableDamping`, orbit/pan/zoom, polar clamping, StrictMode-safe `connect()`/`disconnect()`/`dispose()`, cubic preset transitions, `prefers-reduced-motion` instant snap, idle-frame dirty check).

### Materials & Lighting (`src/engine/materials/`)
- [inkMaterials.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/materials/inkMaterials.ts): `InkMaterialLibrary`, calibrated drafting palette, shared `"engine"`-scoped 3-step toon ramp `DataTexture`, and ghost fill/dashed line factories.
- [outlineMaterials.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/materials/outlineMaterials.ts): `createOutlineMaterial` (`BackSide` view-space silhouette shader with `tonemapping_fragment` + `colorspace_fragment`), `createEdgeLineMaterial`, `updateOutlinePixelScale`, and `createOutlinedMeshGroup`.
- [lighting.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/materials/lighting.ts): `createDraftingLighting` with adaptive desktop (`1024×1024` `PCFShadowMap`) vs. mobile (shadows disabled) toggling.

### Geometry & Scenes (`src/engine/geometry/`, `src/engine/scenes/`)
- [draftingGrid.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/geometry/draftingGrid.ts): `16×16` major/minor drafting grid, corner L-registration marks, datum ticks, XYZ coordinate triad, and desktop shadow-catcher plane.
- [engineeringHelpers.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/geometry/engineeringHelpers.ts): `createOutlinedBox`, `createOutlinedCylinder`, `createDashedConduit`, and `createGroundedPad`.
- [draftingScene.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/scenes/draftingScene.ts): `createDraftingSceneScaffold` and `defineDraftingScene` reusable blueprint factory.
- [demonstrationScene.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/scenes/demonstrationScene.ts): Representative `"demo-server-rack"` scene (procedural server rack with instanced compute blades/fins/LEDs, ingress gateway, cache node, storage stack, dashed conduits, grounded pads, and 4 callout anchors) keeping draw calls under `80` (`59–60` observed).

### Viewport Controller & React Integration (`src/engine/viewport/`, `src/components/`)
- [annotationProjector.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/viewport/annotationProjector.ts): Pure 3D-to-2D callout projection, frustum filtering, left/right column splitting, vertical de-overlap, and bounds clamping.
- [viewportLifecycle.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/viewport/viewportLifecycle.ts): StrictMode-safe controller singleton + `detectQualityTier()`.
- [viewportController.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/viewport/viewportController.ts): Orchestrates renderer, scene manager, camera manager, lighting, store subscriptions, throttled stats, dynamic resize shadow toggling, and `window.__archverseEngine` diagnostics.
- [PersistentViewportHost.tsx](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/components/viewport/PersistentViewportHost.tsx), [ViewportToolbar.tsx](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/components/viewport/ViewportToolbar.tsx), [ViewportFallback.tsx](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/components/viewport/ViewportFallback.tsx): React host rendering the persistent `<canvas>` mount, SVG leader lines, opaque callout pills, toolbar presets/reset, live FPS/draw-call readout, and fallback UI.
- [DraftingHeader.tsx](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/components/shell/DraftingHeader.tsx), [ArchVerseShell.tsx](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/components/shell/ArchVerseShell.tsx), [useWorkspaceStore.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/state/useWorkspaceStore.ts): Added `"side-elevation"` (`SIDE`) camera preset, `RESET` camera trigger, unified single-DOM responsive rail, and WCAG accessibility refinements.

---

## 2. Running & Testing Locally

```bash
npm install
npm run dev          # Development server (http://localhost:3000)
npm run typecheck    # TypeScript strict check
npm test             # Vitest unit & mocked lifecycle tests
npm run build        # Production build (next build --webpack)
npm run test:e2e     # Playwright Chromium E2E & WebGL QA
```

---

## 3. Browser Support & Known Limitations

- **Supported Browsers:** Modern desktop & mobile browsers with WebGL2 / WebGL1 (`Chromium 159` verified via Playwright; `touch-action: none` configured for touch orbit). Graceful `ViewportFallback` UI appears when WebGL is unavailable or context is lost.
- **Known Limitations:**
  1. **Turbopack on Windows + Node `v24.14.1`:** Default `next build` (Turbopack) panicked during PostCSS child-worker spawn on this machine; `package.json` uses `next build --webpack` cleanly.
  2. **Phase 2 Scope Boundaries:** Simulation execution, packet animations, full exploded-view geometry offsets, and full X-ray material transitions remain intentionally deferred to Phases 3–6 (Header `Explode`/`X-Ray` toggles update UI badges/state only; scene extension points are reserved).
  3. **Directory Convention Note:** Phase 1.1 contracts remain at `src/engines/` for backward compatibility while the Phase 2 visual engine resides under `src/engine/` (per Phase 2 architecture spec).
