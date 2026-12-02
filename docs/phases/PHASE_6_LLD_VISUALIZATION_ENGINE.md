# Phase 6 — LLD Visualization Engine Architecture

## Overview

Phase 6 introduces deterministic Low-Level Design (LLD) drill-down across ArchVerse's HLD topologies (`lesson-request-journey` and `demo-distributed-web-platform`) inside the single persistent `WebGLRenderer`.

---

## Subsystem Architecture

### 1. Pure Domain & Schema Validation (`src/engine/lld/`)
- **Contracts ([lldTypes.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/lld/lldTypes.ts)):** Defines `LLDBlueprint`, `LLDComponentDefinition`, `LLDConnectionDefinition`, `LLDProcessingStage`, `LLDDependency`, `LLDInterfaceDefinition`, `LLDSimulationMapping`, `LLDKnowledgeCheck`, `LLDNavigationEntry`, and `MAX_LLD_HIERARCHY_DEPTH = 3`.
- **Zod Validation ([lldSchema.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/lld/lldSchema.ts)):** Enforces unique component/connection/stage/dependency/interface/quiz IDs, valid port direction/compatibility, non-overlapping XZ footprints (`validateBlueprintHierarchy`), cycle prevention, and bounded hierarchy depth (`1 <= hierarchyLevel < 3`).
- **Catalogue & Lookups ([lldCatalog.ts](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/lld/lldCatalog.ts)):** Validates all registered blueprints on load and exposes `resolveLldBlueprintForHldComponent` (explicit `missing-blueprint` response when unavailable), `getLldDependenciesForComponent`, `getLldConnectionsForComponent`, and `getLldConnectedComponentIds`.
- **Purity Guarantee:** Non-visual modules under `src/engine/lld/` import zero Three.js, React, Zustand, or DOM APIs (asserted in Vitest).

### 2. Priority Blueprints (`src/engine/lld/blueprints/`)
1. `lld-api-gateway` (`apiGatewayBlueprint.ts`) — 12 internal components (`api-gateway`).
2. `lld-load-balancer` (`loadBalancerBlueprint.ts`) — 10 internal components (`load-balancer`).
3. `lld-microservice` (`microserviceBlueprint.ts`) — 10 internal components (`user-service`, `product-service`, `order-service`, `service-api-1`, `service-api-2`).
4. `lld-cache-cluster` (`cacheClusterBlueprint.ts`) — 8 internal components (`cache-cluster`).
5. `lld-message-broker` (`messageBrokerBlueprint.ts`) — 10 internal components (`message-broker`).
6. `lld-database` (`databaseBlueprint.ts`) — 12 internal components (`database-node`).
7. `lld-worker-pool` (`workerPoolBlueprint.ts`) — 8 internal components (`worker-pool`).
8. `lld-request-router-internals` (`requestRouterInternalsBlueprint.ts`) — Level-2 sub-blueprint (`request-router` inside API Gateway, 5 components).

### 3. Deterministic Navigation Stack (`src/engine/lld/lldNavigation.ts`)
- Immutable stack (`LldNavigationState`) preserving per-entry `level`, `sceneId`, `blueprintId`, `hldComponentId`, `cameraVantage`, `selectedTarget`, and `lessonTimeMs`.
- Operations: `createLldNavigationState`, `enterLldBlueprint`, `enterNestedLldBlueprint`, `navigateBack`, `navigateToHld`, `navigateToBreadcrumb`, `focusLldTarget`, `recordLldCameraVantage`, `syncLldNavigationLessonTime`.

### 4. Simulation Projection (`src/engine/lld/simulation/lldSimulationProjection.ts`)
- Pure function `projectLldSimulation` maps real `SimulationFrameState` events inside `[timeMs - windowMs, timeMs]` (default `350ms`) onto active `LLDProcessingStage` entries (with explicit node-activity fallback when nodes are active without events in-window) and copies parent `NodeMetrics` verbatim.
- Bit-identical forward vs backward scrub deterministic projection verified across all 8 blueprints and all 5 simulation scenarios.

### 5. 3D Visual Scene & Draw-Call Optimization (`src/engine/lld/visual/`, `src/engine/primitives/`)
- `createLldSceneDefinition` (`lldSceneDefinition.ts`) constructs blueprints lazily inside `SceneManager.loadScene` using `PrimitiveAssetCache`, `omitPortMeshes: true` + `createInstancedPortMarkers`, semantic `portOverrides` (`buildComponentPortDefs`), `ConnectionManager`, `ExplodeController`, `XrayController`, and dynamic bounds framing (`getLldCameraPresets`).
- `ViewportController` syncs scene switches via `getNavigationEntryKey`, restores parent `CameraVantage`, diffs active LLD stage highlights (`applyLldHighlightsAt`), and highlights connected components/dependencies when `lldHighlightDependencies` is toggled.
