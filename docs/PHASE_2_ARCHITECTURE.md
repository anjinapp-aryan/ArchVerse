# ArchVerse Phase 2 — Engineering Visual Engine Architecture

**Scope:** Phase 2 reusable procedural 3D Engineering Visual Engine (`src/engine/`) integrated with the Phase 1.1 Drafting-Sheet UI shell (`src/components/viewport/`, `src/components/shell/`, `src/state/`).

---

## 1. Architectural Overview & Subsystem Flow

ArchVerse separates Three.js rendering from React component reconciliation and keeps simulation/future-phase logic strictly out of the visual engine.

```mermaid
flowchart TD
    UI["React Shell (DraftingHeader, PersistentViewportHost, ViewportToolbar)"]
    Store["Zustand Store (useWorkspaceStore)"]
    Lifecycle["viewportLifecycle.ts (StrictMode Singleton & Quality Tier)"]
    Controller["ViewportController (rAF Loop, Store Bridge, Stats, Fallback)"]
    Renderer["PersistentRenderer (Single WebGLRenderer, Context Loss, DPR<=2)"]
    SceneMgr["SceneManager (Persistent THREE.Scene & Hot-Swappable Blueprints)"]
    ResMgr["ResourceManager (Scoped Disposal: 'engine' vs 'scene')"]
    CamMgr["CameraManager (PerspectiveCamera + OrbitControls + Presets)"]
    MatSys["Materials & Lighting (InkMaterialLibrary, InkOutline, DraftingLighting)"]
    GeomScene["Geometry & Scenes (DraftingGrid, EngineeringHelpers, DemonstrationScene)"]
    Projector["annotationProjector.ts (Pure 3D->2D Projection & De-Overlap)"]

    UI -->|"Commands / Presets / Reset"| Store
    UI -->|"acquire / release & ResizeObserver"| Lifecycle
    Lifecycle --> Controller
    Store -.->|"Transient subscribe (outside React)"| Controller
    Controller --> Renderer
    Controller --> SceneMgr
    Controller --> CamMgr
    Controller --> Projector
    SceneMgr --> ResMgr
    SceneMgr --> GeomScene
    GeomScene --> MatSys
    MatSys --> ResMgr
    Projector -->|"ProjectedAnnotation[]"| UI
```

---

## 2. Renderer Ownership & Lifecycle Design

1. **Single Persistent Owner (`ViewportController` + `PersistentRenderer`):**
   - `viewportLifecycle.ts` exposes `acquireViewportController()` and `releaseViewportController(destroyOnRelease?)` backed by a module-scoped singleton reference.
   - During React 19 StrictMode (`reactStrictMode: true`) development double-mounts, `PersistentViewportHost` calls `detach()` on simulated unmount and re-attaches cleanly to the **same** `ViewportController` and `WebGLRenderer` on remount—zero duplicate WebGL contexts are created.
   - `PersistentRenderer` lazily instantiates one `THREE.WebGLRenderer` (`antialias: true`, `alpha: true`, `powerPreference: "high-performance"`, `preserveDrawingBuffer: false`, `SRGBColorSpace`, `NoToneMapping`, `PCFShadowMap`), capping DPR at `Math.min(dpr, 2)`.
2. **WebGL Fallback & Context Recovery:**
   - Before renderer creation, `isWebGLAvailable()` and a `try/catch` around `new THREE.WebGLRenderer(...)` trap headless/driver failures into `WebGLInitializationError`, transitioning status to `"fallback"` and rendering `ViewportFallback`.
   - `webglcontextlost` (`event.preventDefault()`) pauses rendering (`status = "context-lost"`), and `webglcontextrestored` resumes rendering (`status = "ready"`).
3. **Controlled Render Loop (No Idle Burn):**
   - `ViewportController` drives a `performance.now()` `requestAnimationFrame` loop (avoiding deprecated `THREE.Clock`).
   - `renderer.render(...)` and `emitStats()` execute only when `needsRender` is true or `cameraManager.update(dtSec)` reports active camera/damping motion.

---

## 3. Resource Lifecycle & Disposal Strategy

- `ResourceManager` (`src/engine/core/resourceManager.ts`) tracks `DisposableResource` instances in two isolated scopes:
  - **`"engine"` scope:** Shared 3-step toon ramp `DataTexture` (`getSharedToonRamp`), engine-level `DraftingLightingRig`. Retained across scene swaps; disposed only on `destroy()` / `disposeAll()`.
  - **`"scene"` scope:** Per-blueprint `BufferGeometry`, `EdgesGeometry`, `Material` (and attached texture maps), and `ShaderMaterial` outlines registered via `track()` / `trackObject3D()`.
- On `SceneManager.loadScene()`, `unloadScene()` removes the previous scene root, calls `resources.disposeScope("scene")`, and invokes optional `previous.dispose?.()`. Shared `"engine"` resources are preserved without double-disposal.

---

## 4. Camera Architecture & Presets

- `CameraManager` (`src/engine/camera/cameraManager.ts`) wraps `THREE.PerspectiveCamera` and `OrbitControls` (`three/examples/jsm/controls/OrbitControls.js`) with:
  - Damped orbit, pan, and zoom (`dampingFactor = 0.08`, `minDistance = 3`, `maxDistance = 32`, `maxPolarAngle = Math.PI * 0.485`).
  - Four presets in `cameraPresets.ts`: `isometric`, `top-blueprint` (slight `+Z` offset preventing spherical pole lock), `front-elevation`, and `side-elevation`, plus `reset()`.
  - Portrait FOV widening (`computePortraitAdjustedFov`) preventing horizontal clipping on narrow/mobile viewports.
  - Smooth cubic ease-in-out preset flights (`380ms`) that cancel immediately on pointer interaction and snap instantly when `prefers-reduced-motion: reduce` is active.

---

## 5. Technical Ink Material & Lighting System

- **Materials (`src/engine/materials/inkMaterials.ts`):**
  - Lazy 3-step `DataTexture` toon ramp (`[150, 205, 255]`, `NearestFilter`, `NoColorSpace`) shared via `WeakMap<IResourceManager, THREE.DataTexture>`.
  - `MeshToonMaterial` with `polygonOffset: true` (`factor: 1, units: 1`) for opaque solids and calibrated palette colors respecting a `#8f98a7` minimum brightness floor on white drafting paper.
  - Ghost fill (`MeshBasicMaterial`) and dashed ink (`LineDashedMaterial`) presets reserved for architectural boundaries and conduits.
- **Outlines (`src/engine/materials/outlineMaterials.ts`):**
  - `createEdgeLineMaterial`: `LineBasicMaterial` (`#161b26`, `opacity: 0.85`) over `EdgesGeometry(geo, 30)`.
  - `createOutlineMaterial`: `BackSide` `ShaderMaterial` pushing view-space vertices by `uPx * max(-mv.z, 0.1)`, including `#include <tonemapping_fragment>` and `#include <colorspace_fragment>` for accurate `three@0.187.0` `ColorManagement` sRGB output, with `uPx` dynamically scaled to live camera FOV and viewport height.
- **Lighting (`src/engine/materials/lighting.ts`):**
  - 2-point + subtle fill drafting rig (`HemisphereLight(0xffffff, 0x8a96aa, 1.45)`, key `DirectionalLight` at `(6, 11, 8)`, fill `DirectionalLight` at `(-5, 4, -6)`).
  - Desktop soft `PCFShadowMap` (`1024×1024`, radius `3`, bias `-0.0005`); automatically disabled on `"mobile"` tier (`< 768px` or coarse pointer), including on dynamic viewport resize.

---

## 6. Scene APIs & Extension Points

- `BlueprintSceneDefinition` / `BlueprintSceneInstance` (`src/engine/core/engineTypes.ts`) and `defineDraftingScene` (`src/engine/scenes/draftingScene.ts`) provide a uniform factory for all future HLD/LLD/system lessons.
- Clean extension points are exposed on `BlueprintSceneInstance` (`explodableExtensionPoints?: readonly ExplodableExtensionPoint[]` and `xrayExtensionTargets?: readonly THREE.Mesh[]`) for Phases 4 and 6 without implementing exploded-view or X-ray engines in Phase 2.
- `DEMONSTRATION_SCENE` (`src/engine/scenes/demonstrationScene.ts`) validates the engine with a procedural server-rack assembly, ingress gateway, cache node, storage stack, dashed conduits, grounded pads, drafting grid, XYZ triad, and 4 de-overlapped callouts (`< 80` draw calls via `InstancedMesh` and `mergeGeometries`).
