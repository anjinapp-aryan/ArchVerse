# ArchVerse — Phase 4: Infrastructure Primitive Library & Open-Source Skill Adoption

## 1. Overview & Objectives

Phase 4 establishes ArchVerse's reusable, standardized **Infrastructure Primitive Library** (`src/engine/primitives/`), deterministic **Port & Conduit Connectivity Engine**, **Exploded View** and **X-Ray Visualization Controllers**, raycast **Interactive Inspection**, and selective **Open-Source Skill Adoption** under strict license hygiene.

The deliverable is showcased in the live 16-primitive, 21-conduit **`demo-distributed-web-platform`** engineering blueprint running on top of Phase 2's single persistent `WebGLRenderer` and Phase 3's pure TypeScript deterministic simulation engine.

---

## 2. Open-Source Skill Reuse Audit & Adoption Decisions

Before writing any primitive factory code, all 5 candidate open-source repositories were cloned into temporary scratch directories and audited file-by-file ([PHASE_4_SKILL_REUSE_AUDIT.md](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/docs/research/PHASE_4_SKILL_REUSE_AUDIT.md), [REUSE_AUDIT.md](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/docs/REUSE_AUDIT.md), [THIRD_PARTY_NOTICES.md](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/THIRD_PARTY_NOTICES.md)):

| Repository | License | Decision | Adopted / Adapted Into ArchVerse |
| --- | --- | --- | --- |
| `Moh4696/open-3d-skills` | MIT | **ADAPT** | Staged smoothstep `Exploder` + `Xray` translucency & opacity-filtered `Picker` patterns adapted into `explodeController.ts`, `xrayController.ts`, `interactionPicker.ts`; `check.py` Playwright render checks adapted into `phase4VisualQA.spec.ts`. |
| `lhlGitHub/threejs-architecture-effects` | MIT | **ADAPT** | Deterministic `0..1` reveal curve & shared geometry-cache / per-material batching idioms adapted into `explodeController.ts` and `geometryFactory.ts`. |
| `CloudAI-X/threejs-skills` | MIT | **REFERENCE** | `three@0.186+` API rules (`PCFShadowMap`, `Line2`, ES 3.00 shader chunks, non-recursive `ResourceManager` disposal). Zero code copied. |
| `scottstts/Threejs-Awesome-Graphics-Agent-Skills` | Dual (`MIT AND GPL-3.0-only` + `CC-BY-4.0`) | **PARTIAL (MIT ONLY)** | Adapted MIT `geometry-quality-kit/geometry-audit.js` into `tests/helpers/geometryAudit.ts`. Strictly **quarantined & rejected** all `GPL-3.0-only` shaders/physics examples and `CC-BY-4.0` assets. |
| `zhuyansen/awesome-3d-skills` | CC0-1.0 | **REFERENCE ONLY** | Directory/index reference; no executable library. |

All ArchVerse modifications also account for `three@0.187.0` (`ShaderChunk.colorspace_fragment`, strict `InstancedMesh` bounding helpers, zero deprecation of `VertexColors` or removed legacy chunks).

---

## 3. Core Architecture (`src/engine/primitives/`)

### 3.1 Contracts & Schema Validation
- **`primitiveTypes.ts`**: Defines all 15 `PrimitiveType` identifiers, `PrimitiveCategory`, `PortType` (`http`, `network`, `database`, `messaging`, `cache`, `replication`, `generic`), `PortDirection` (`input`, `output`, `bidirectional`), `PortDefinition`, `PrimitivePort`, `PrimitiveDimensions`, `PrimitiveMaterialConfig`, `ExplodablePartConfig`, `ExplodedLayout`, `XRayConfiguration`, `PrimitiveConfig`, `PrimitiveDefinition`, `PrimitiveHealthState`, `PrimitiveSimulationBinding`, `PrimitiveInternalPart`, `PrimitiveInstance`, `ConnectionRoutingStyle` (`straight`, `elbow`, `routed`), `ConnectionDefinition`, `ConnectionInstance`, and `AssemblyDefinition`.
- **`primitiveSchema.ts`**: Provides runtime Zod validation (`validatePrimitiveConfig`, `validateConnectionDefinition`, `validateAssemblyDefinition`) enforcing unique port IDs, finite geometry offsets, valid palette tokens, and endpoint integrity.
- **`core/engineTypes.ts`**: Extends `BlueprintSceneInstance` with optional `primitives`, `connections`, `setExplodeProgress`, and `setXrayEnabled` hooks so Phase 2/3 scenes remain backwards-compatible.

### 3.2 Geometry, Material & Registry Reuse (`geometryFactory.ts`, `primitiveBuilder.ts`, `primitiveRegistry.ts`)
- **`PrimitiveAssetCache`**: Pools immutable Three.js `BoxGeometry`, `CylinderGeometry`, `TorusGeometry`, and `SphereGeometry` instances by dimensional cache key, plus shared `InkMaterialLibrary` toon palettes and outline shaders, registering allocations via `ResourceManager`.
- **Per-Primitive Cloned Shell Material**: Each `PrimitiveInstance` clones its outer casing material (`createShellMaterial`) so `XrayController` translucency and selection highlights remain strictly isolated per instance when inspecting a single component.
- **Drafting Grounding & Coplanar Safety**: Every primitive is built onto a `PRIMITIVE_PAD_HEIGHT` (`0.04`) base pad anchored flush on the isometric drafting grid (`y = 0`), with internal stacks spaced by `COPLANAR_SEPARATION_EPSILON` to eliminate Z-fighting.
- **Health & Load Indicators**: Non-rebuilding `applySimulationBinding(instance, binding)` mutates health ring materials (`healthy`, `degraded`, `offline`, `recovering`), outline colors, status beacon meshes, and normalized queue/load bars without recreating `BufferGeometry`.

---

## 4. Standardized 15-Component Primitive Catalogue

| Category | Primitives Implemented (`primitiveRegistry.ts`) | Architectural Visual Signature & Key Internals |
| --- | --- | --- |
| **Entry & Edge** (`entryPrimitives.ts`) | `ClientCluster`, `DNSResolver`, `CDNEdge`, `APIGateway` | Cluster terminals on telemetry plate; recursive resolver cache rings & root/TLD resolver core; PoP hex-ring edge node; auth filter + rate-limiter + route table casing |
| **Traffic & Compute** (`trafficAndComputePrimitives.ts`) | `LoadBalancer`, `ServiceDiscovery`, `ServiceNode`, `WorkerPool` | VIP frontend listener + health prober + routing bar; registry kv-store + heartbeat rings; runtime process blades + thread pool; multi-slot background consumer pool + queue dial |
| **Cache, Messaging & Storage** (`cacheMessagingStoragePrimitives.ts`) | `CacheNode`, `CacheCluster`, `MessageBroker`, `QueueNode`, `DatabaseNode`, `ShardRing`, `ReplicaSet` | In-memory drum + key-slot rail + torus rings; 3-shard ring cluster + replication bus; broker exchange + partition lanes; FIFO buffer cells + backlog gauge; SQL parser + B-Tree storage + copper WAL cylinder; toroidal shard partition ring; Primary + follower replica topology |

All 15 primitive specifications expose typed default ports (`createPorts`), internal part metadata (`registerPart` with `explodedOffset` and `stage`), and `xrayConfig` rules.

---

## 5. Ports, Connectivity, Exploded View & X-Ray

- **Port Compatibility & Resolution (`ports.ts`):** `PORT_COMPATIBILITY_MATRIX` enforces protocol compatibility (`http`, `network`, `database`, `messaging`, `cache`, `replication`, `generic`) alongside directionality (`output`/`bidirectional` -> `input`/`bidirectional`), overriding cleanly when explicit `compatibleWith` arrays are configured. `resolvePortWorldEndpoints` computes world-space attachment coordinates and outward attachment normals even under arbitrary group transforms.
- **Drafted Conduits (`connectivity.ts`):** `ConnectionManager` validates port capacity limits and compatibility (throwing typed `ConnectionValidationError` on invalid links), builds orthogonal/stepped Manhattan paths (`elbow`, `routed`) or direct vectors (`straight`) via `computeConduitRoute`, renders engineering ink-styled conduit tubes with directional flow chevrons, and adds an invisible `hitMesh` envelope for reliable click selection.
- **Exploded View (`explodeController.ts`):** Adapted from MIT `open-3d-skills` and `threejs-architecture-effects`, `computeStagedProgress` applies staged smoothstep interpolation (`0..1`) across assembly or single-primitive scopes, restoring exact floating-point rest/target transforms at boundaries `0` and `1` and exposing `getActivePartLabels` for inspector readout.
- **Scoped & Global X-Ray (`xrayController.ts`):** Supports assembly-wide X-Ray as well as **Scoped X-Ray** (`setScopedPrimitive(id)`) where only the selected primitive's outer casing turns translucent (`opacity: ~0.24`). Enforces explicit `renderOrder` separation (`1` internals, `2` transparent shell, `3` preserved ink outlines) and tags shells with `userData.isXrayTransparent = true` so transparency sorting never hides internal mechanisms or blocks raycasting.

---

## 6. `demo-distributed-web-platform` & Simulation Integration

- **Pure TS Simulation Topology (`src/engine/simulation/topologies.ts`):** Defines `DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG` (`16` nodes, `21` connections, `50ms` fixed tick, `24,000ms` duration, `seed: 42`) plus all 5 deterministic scenario profiles (`nominal`, `slow-database`, `node-crash`, `traffic-spike`, `cache-failure`) with zero Three.js/React/DOM imports.
- **Scene Registry & Preservation (`src/engine/scenes/distributedWebPlatformScene.ts`, `simulationRuntime.ts`):** `DISTRIBUTED_WEB_PLATFORM_SCENE` renders all 15 `PrimitiveType` variants across 16 instances, 21 conduits, 8 projected blueprint annotations, `ExplodeController`, and `XrayController`. `"demo-server-rack"` remains the default landing scene on `/` to preserve Phase 2–3 backwards compatibility; switching happens seamlessly on the **single persistent `WebGLRenderer`** via the Header `Blueprint Scene` selector or `?scene=demo-distributed-web-platform`.
- **Simulation Adapter (`src/engine/viewport/simulationAdapter.ts`):** `mapSimulationToPrimitiveBindings` safely maps deterministic `NodeState` metrics to `PrimitiveSimulationBinding` (`"healthy" | "degraded" | "offline" | "recovering"` within `1500ms` of `NODE_RECOVERED`) and interpolates pooled `InstancedMesh` request packets along actual `buildConduitRoutesMap` 3D conduit polylines.

---

## 7. Interactive Picking, Zustand State & Inspector UI

- **`InteractionPicker` (`src/engine/viewport/interactionPicker.ts`):** Uses `THREE.Raycaster` with `<= 5px` pointer-drag tolerance (never misfiring during camera orbits), throttled hover cursors, and filters out invisible objects, silhouette backfaces, `LineSegments`, and translucent X-Ray casings (`isXrayTransparent` / `opacity < 0.3`) so users can directly click internal parts (e.g., Database WAL or Cache shard drum) and connection `hitMesh` conduits.
- **`useWorkspaceStore.ts` & `InspectionPanel.tsx`:** Synchronizes `activeSceneId`, `explodeProgress`, `primitiveExplodeOverrides`, `xrayEnabled`, `scopedXrayPrimitiveId`, `selectedTarget`, and `inspectionCatalog`, displaying live per-primitive latency, queue saturation, health badge, port matrix, connected links, per-component explode slider, and scoped X-Ray toggle on desktop and mobile tabs.

---

## 8. Performance, Verification & Remaining Constraints

- **Stress Benchmark (`tests/unit/phase4Performance.test.ts`):** Assembled `26` primitives, `43` conduits, and `578` renderables tracking `178` geometries across `89` cache keys (`buildMs: 63.88`, `selectionCycleMs: 0.23`, `explodeCycleMs: 24.08`, `xrayCycleMs: 4.74`, `reloadCycleMs: 165.19`).
- **Live Browser Telemetry (`tests/e2e/phase4VisualQA.spec.ts`):** `demo-distributed-web-platform` rendered `465` draw calls, `17,670` triangles, `218` geometries, `3` textures, `13` shader programs at `10.4 ms` frame time and `64 FPS` (`avgMs: 19.73`, `p95Ms: 33.4` during concurrent simulation playback + explode + X-Ray animation).
- **Geometry Quality Audit (`tests/helpers/geometryAudit.ts`):** Verified zero non-finite bounding extents, zero negative base grounding beneath grid `y = 0`, zero overlapping primitive pads, and clean disposal of tracked geometries/materials across hot-swaps.
- **Known Draw-Call Opportunity for Phase 5/9:** Port marker nubs currently render as individual meshes, contributing to the `465` total draw calls. While frame time remains comfortably at `64 FPS`, batching port markers via `InstancedMesh` provides a clean optimization path before Phase 5's full lesson choreography.

---

## 9. Phase 5 Extension Points

Phase 5 (**Interactive Request-Travel Lesson**) can build directly upon:
1. **`PRIMITIVE_DEFINITIONS` & `createPrimitive` Registry:** Recompose multi-tier architectures declaratively from Zod-validated topologies.
2. **`ExplodeController` & `XrayController` Hooks:** Script lesson-step camera focus + scoped X-Ray + staged sub-assembly reveals tied to synchronized `SimulationFrameState` phases.
3. **`DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG` & `buildConduitRoutesMap`:** Drive educational step-by-step packet journeys along exact multi-hop `ConnectionManager` conduits with click-to-inspect HLD->LLD drill-downs.
