# ArchVerse — System Architecture

## 1. Architectural Philosophy

ArchVerse is governed by two core mandates:

1. **REUSE > ADAPT > REFERENCE > BUILD:** Leverage proven open-source foundations for rendering, routing, state, schema validation, and testing; adapt proven procedural blueprint and exploded-view patterns; build custom code only for deterministic system simulation and domain-specific infrastructure primitives.
2. **Strict Separation of Simulation and Rendering:** The simulation engine is pure TypeScript with **zero dependency on Three.js, WebGL, or the DOM**. It computes deterministic system state for any timestamp `t` and scenario configuration; the 3D Visual Engine is a pure consumer of that state.

---

## 2. Subsystem Boundaries

ArchVerse is organized into seven decoupled subsystems:

```mermaid
flowchart TD
    UI["Drafting Sheet UI & Controls (Next.js + Tailwind + Zustand)"]
    Curriculum["Curriculum Engine"]
    Content["Lesson Content Engine"]
    Interaction["Interaction Engine"]
    Simulation["Simulation Engine (Pure TypeScript, Zero Three.js)"]
    Visual["3D Visual Engine (Plain Three.js, Single WebGLRenderer)"]
    Primitives["Infrastructure Primitive Library"]
    QA["Automated QA Engine (Vitest + Playwright)"]

    UI --> Curriculum
    UI --> Interaction
    Curriculum --> Content
    Content --> Simulation
    Content --> Visual
    Interaction --> Simulation
    Interaction --> Visual
    Simulation -->|"Immutable SimulationFrameState(t)"| Visual
    Visual --> Primitives
    QA --> Simulation
    QA --> Content
    QA --> Visual
```

### 2.1 Curriculum Engine
- **Owns:** The 8 learning domains, learning tracks, lesson metadata, prerequisite DAG, difficulty tiers, mastery checkpoints, and bidirectional **HLD ↔ LLD cross-references**.
- **Does Not Own:** 3D coordinates, packet animations, or simulation math.
- **Interface:** Resolves a route or lesson ID into a curriculum node with linked HLD/LLD siblings and next-lesson recommendations.

### 2.2 Simulation Engine (`src/engine/simulation/`)
- **Canonical Directory Decision:** `src/engine/` is the canonical engine root (`core/`, `camera/`, `materials/`, `geometry/`, `scenes/`, `viewport/`, `simulation/`), while legacy Phase 1.1 contract files remain at `src/engines/` for backward compatibility.
- **Owns:** Deterministic modeling of distributed & local systems—request generation, routing decisions, cache hit/miss evaluation, queue arrival/service rates, latency accumulation, backpressure, overflow drops, and failure/recovery scenario injection.
- **Strict Constraint:** **Zero imports from `three`, React, Zustand, or browser DOM APIs.** Runs identically in Node.js (Vitest) and the browser.
- **Output Contract:** Produces an immutable `SimulationFrameState` snapshot for any time `t ∈ [0, durationMs]` via `evaluateAt(timeMs, scenarioOrPreset)`:
  - Per-node state & metrics (`health`, `requestCount`, `completedCount`, `activeCount`, `queueDepth`, `maxQueueCapacity`, `processingLatencyMs`, `errorCount`, `utilization`)
  - Packet trajectories (`id`, `requestId`, `connectionId`, `sourceNodeId`, `targetNodeId`, `startTimeMs`, `endTimeMs`, `progress ∈ [0, 1]`, `direction`, `status`)
  - Ordered event log (`SimulationEvent` discriminated union across 15 event types)
  - Network metrics (`endToEndLatencyMs`, `p95LatencyMs`, `throughputRps` over 3s window, `requestCount`, `successfulCount`, `failedCount`, `activePackets`, `latencyBreakdown`)
- **Renderer Adapter (`src/engine/viewport/simulationAdapter.ts`):** Translates `SimulationFrameState` into renderer-neutral `VisualPacketDatum[]` and `VisualNodeHealthDatum[]`, rendered by `SimulationVisualOverlay` via pooled `InstancedMesh`es inside the existing persistent `WebGLRenderer`.

### 2.3 3D Visual Engine
- **Owns:** The **single persistent `WebGLRenderer`** instance, canvas lifecycle, scene graph reconciliation, lighting, white drafting-sheet backdrop & reference grid, orthographic/isometric-biased camera rig, `OrbitControls`, ink-edge outline generation, exploded-view and X-ray material interpolation, instanced/pooled packet rendering, and 3D-to-2D screen projection for leader-line balloons.
- **Resource Disposal Contract:**
  - Because `WebGLRenderer` persists across Next.js route and lesson transitions, every lesson unload must deterministically dispose transient `BufferGeometry`, `Material`, `Texture`, and event listeners via a central `DisposalRegistry`.
  - Reusable primitive geometries/materials are reference-counted or pooled rather than leaked per frame.

### 2.4 Infrastructure Primitive Library
- **Owns:** Parameterized, ink-outlined procedural 3D infrastructure blocks under [`src/engine/primitives/`](file:///f:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/primitives/primitiveRegistry.ts) covering all 15 `PrimitiveType` variants:
  - Entry & Edge: `ClientCluster`, `DNSResolver`, `CDNEdge`, `APIGateway`
  - Traffic & Compute: `LoadBalancer`, `ServiceDiscovery`, `ServiceNode`, `WorkerPool`
  - Cache, Messaging & Storage: `CacheNode`, `CacheCluster`, `MessageBroker`, `QueueNode`, `DatabaseNode`, `ShardRing`, `ReplicaSet`
  - Standardized Ports & Links: `ports.ts` (`PORT_COMPATIBILITY_MATRIX`, `resolvePortWorldEndpoints`) and `connectivity.ts` (`ConnectionManager`, `computeConduitRoute` for `straight`, `elbow`, and `routed` conduits with directional flow chevrons and raycast `hitMesh` targets)
- **Primitive Instance Contract (`PrimitiveInstance`):** Each assembled primitive exposes:
  - `rootGroup`: top-level `THREE.Group` seated on a `PRIMITIVE_PAD_HEIGHT` (`0.04`) drafting pad
  - `ports`: world/local `PrimitivePort` anchors (`http`, `network`, `database`, `messaging`, `cache`, `replication`, `generic`) with capacity and directional compatibility rules
  - `internalParts` + `explodedOffsets`: named internal sub-assemblies animated smoothly by `ExplodeController` (`0..1` global or per-primitive progress)
  - `xrayTargets`: per-primitive cloned outer shell materials managed by `XrayController` (global or scoped single-primitive X-ray with renderOrder `1`/`2`/`3` layering)
  - `anchorPoint`: world/local label anchor for `2D` blueprint balloon callouts
  - `applySimulationState(binding)`: non-rebuilding visual hook updating health ring tint, warning beacon, queue fill gauge, load bar, and outline color from deterministic Phase 3 snapshots

### 2.5 Interaction Engine
- **Owns:** Translating user gestures and React/Zustand controls into deterministic simulation, inspection, and camera updates:
  - `CameraManager` (`OrbitControls` configuration with constrained polar angles, smooth damping, and zoom bounds) and blueprint camera presets (`isometric`, `top-blueprint`, `focus-node`, `exploded`)
  - `InteractionPicker` (`THREE.Raycaster` click vs `<= 5px` drag discrimination, throttling hover cursors, ignoring invisible/X-ray transparent outer shells and silhouette outlines so internal parts and connection `hitMesh` conduits remain clickable)
  - Timeline transport bindings (`play`, `pause`, `stepForward`, `stepBackward`, `scrubTo(t)`, `setSpeed`) and deterministic scenario injection (`nominal`, `slow-database`, `node-crash`, `traffic-spike`, `cache-failure`)
  - Explode slider controls (assembly-wide and per-primitive `explodeProgress`), global/scoped X-Ray inspection toggles, and bidirectional selection sync between the 3D viewport, `TelemetryRail`, and `InspectionPanel`

### 2.6 Lesson Content Engine
- **Owns:** Declarative, pure-TypeScript `LessonDefinition` modules under [`src/engine/lessons/`](file:///F:/G_ANTI_GRAVITY_WORKSPACE/ArchVerse/src/engine/lessons/index.ts) validated by `lessonSchema.ts` (`validateLessonDefinition`):
  - Multi-chapter structured walkthroughs (`LessonChapter`, `LessonStep`) binding contiguous simulation time windows `[startMs, endMs]` to target `componentIds`, `connectionIds`, `SimulationEventType` matchers, progressive disclosures (`summary`, `deepDive`, `keyTakeaways`), and `LessonCameraCue` transitions.
  - Pure-TS `lessonController.ts` derivation helpers (`resolveActiveChapterAndStep`, `getAdjacentSteps`, `deriveLessonState`, `extractMetricsBreakdown`, `compareExperimentFrames`) synchronizing simulation frames cleanly with `LessonPlayer.tsx`, `TimelineTransport.tsx`, and `TelemetryRail.tsx`.
  - Guided exploration mode vs manual OrbitControls free exploration (`lessonMode: "guided" | "exploration"`) with non-destructive "Return to Guided Mode" and lightweight comprehension `knowledgeCheck` assessments.
- **Future Readiness (Phase 6–8):** Strictly decoupled from Three.js, React, DOM, and Zustand so future Phase 6 HLD↔LLD links and Phase 8 automated content factories can generate/validate lessons independently of the renderer.

### 2.7 Automated QA Engine
- **Owns:** Automated verification across three tiers:
  1. **Simulation Invariants (Vitest):** Forward/backward scrubbing equivalence, packet conservation, deterministic seeding, and bounded latency/queue responses under injected failures.
  2. **Content & Schema Validation (Vitest):** Zero dangling link references, valid port names, non-overlapping grid placements, and timeline coverage.
  3. **Browser & WebGL QA (Playwright):** Canvas renders non-blank frames, zero console/page errors, WebGL resource count returns to baseline after lesson switches, UI overlays do not occlude key annotations, and frame pacing meets performance budgets.

---

## 3. Deterministic Timeline & Scrubbing Architecture

A core differentiator of ArchVerse is **true bidirectional scrubbing**. Independent `setInterval` timers or frame-delta-only physics loops drift when paused, tabbed away, or scrubbed backward.

ArchVerse solves this with a **Deterministic Simulation Timeline**:

1. **Master Clock Ownership:** The UI/Interaction layer holds a single logical playhead `currentTimeMs ∈ [0, durationMs]`. During playback, `currentTimeMs` advances by clamped `dt * playbackSpeed`. During scrubbing or stepping, `currentTimeMs` is set directly.
2. **Discrete-Tick Precomputation + Keyframe Snapshot Cache:**
   - When a lesson or scenario configuration loads (or changes), the Simulation Engine executes a fast, seeded deterministic run at fixed step `Δt` (e.g., `50ms` ticks over a `15s–30s` scenario window = `300–600` ticks, taking single-digit milliseconds in pure TS).
   - Every `K` ticks (or every tick for lightweight topologies), it stores an immutable `SimulationSnapshot`.
   - When the Visual Engine requests `evaluateAt(currentTimeMs)`, the engine interpolates packet progress and continuous visual indicators deterministically between adjacent ticks `[tick_i, tick_{i+1}]`.
3. **Result:**
   - Scrubbing from `12.0s → 3.5s` produces the **exact same bit-for-bit state** as playing from `0.0s → 3.5s`.
   - Stepping forward/backward by 1 phase or 100ms is instantaneous and lag-free.
   - Failure injection at `t_inject` deterministically re-simulates from the scenario config so users can rewind before the failure and scrub across the exact moment of cascade or recovery.

---

## 4. HLD-to-LLD Continuity Model (Implemented in Phase 6)

Many platforms isolate High-Level Design from Low-Level Design. ArchVerse links them directly inside the spatial workflow via `src/engine/lld/`:

```mermaid
flowchart LR
    HLD["HLD Scene (lesson-request-journey / demo-distributed-web-platform)"] -->|"Explore LLD"| GW["lld-api-gateway (Level 1)"]
    HLD -->|"Explore LLD"| LB["lld-load-balancer (Level 1)"]
    HLD -->|"Explore LLD"| MS["lld-microservice (Level 1)"]
    HLD -->|"Explore LLD"| CA["lld-cache-cluster (Level 1)"]
    HLD -->|"Explore LLD"| MB["lld-message-broker (Level 1)"]
    HLD -->|"Explore LLD"| DB["lld-database (Level 1)"]
    HLD -->|"Explore LLD"| WP["lld-worker-pool (Level 1)"]
    GW -->|"Open Nested LLD (Request Router)"| RTR["lld-request-router-internals (Level 2)"]
```

- **Pure Domain & Bounded Hierarchy (`src/engine/lld/`):** Declarative `LLDBlueprint` definitions validated by `validateLldBlueprint` and `validateBlueprintHierarchy` (`MAX_LLD_HIERARCHY_DEPTH = 3`, cycle detection, port compatibility, and XZ footprint clearance), keeping zero Three.js/React/Zustand/DOM dependencies outside `src/engine/lld/visual/`.
- **Deterministic Navigation Stack (`lldNavigation.ts`):** Explicit immutable stack storing each level's `blueprintId`, `hldComponentId`, `cameraVantage`, `selectedTarget`, and `lessonTimeMs` so **Back**, breadcrumb jumps, and **Return to HLD** restore exact camera framing, selection, and Phase 5 progress.
- **Deterministic Simulation Projection (`simulation/lldSimulationProjection.ts`):** Projects real `SimulationFrameState` events (`[timeMs - windowMs, timeMs]`) and verbatim parent `NodeMetrics` onto LLD processing stages, components, and conduits without fabricating per-internal metrics.
- **Instanced Ports & Scene Swapping (`visual/lldSceneDefinition.ts`):** Lazily builds inspectable 3D scenes inside the single persistent `WebGLRenderer` using `omitPortMeshes: true` + `createInstancedPortMarkers`, semantic `portOverrides`, bounded isometric/preset framing (`getLldCameraPresets`), and complete `disposeScope("scene")` cleanup.

---

## 5. Persistent WebGL Renderer & Disposal Lifecycle

Creating a new `WebGLRenderer` per lesson or route causes browser context exhaustion (`WARNING: Too many active WebGL contexts`) and visual flicker.

- **Single Persistent Canvas Host:** A top-level client viewport component mounts once in the App Router layout for interactive lessons and retains one `THREE.WebGLRenderer` (`antialias: true`, bounded `devicePixelRatio <= 2`, clean tone mapping).
- **Scene Swapping with Deterministic Cleanup:** Switching lessons clears the active scene group, invokes `DisposalRegistry.disposeAll()` on lesson-specific geometries/materials/textures, resets camera preset cleanly, and hydrates the new blueprint without recreating the WebGL context.
- **No React Re-Renders per Frame:** The `requestAnimationFrame` loop lives inside the Visual Engine, reading `currentTimeMs` and writing directly to Three.js transforms; React/Zustand only receive throttled telemetry snapshots (e.g., 10–15 Hz or on phase/selection changes) to update HUD numbers smoothly.

---

## 6. Phase 7: Learning Platform, Curriculum, Persistence & Auth Architecture

- **Pure TypeScript Curriculum & Assessment Domain (`src/engine/learning/`):** Zero React, Next.js, Three.js, Zustand, `node:sqlite`, or DOM dependencies (`learningTypes.ts`, `learningSchema.ts`, `assessmentEngine.ts`, `progressEngine.ts`, `publicCurriculum.ts`, `standaloneAssessments.ts`, `learningCatalog.ts`). Reuses Phase 5 (`REQUEST_JOURNEY_LESSON`) and Phase 6 (`LLD_BLUEPRINT_CATALOGUE`) directly by ID via `adaptPhase5KnowledgeCheck` and `adaptPhase6LldQuiz`, enforces cycle-free prerequisite DAGs via DFS, and separates client-safe public metadata (`publicCurriculum.ts`) from authoritative answer keys (`standaloneAssessments.ts`, `learningCatalog.ts`).
- **Real Server Persistence & Auth (`src/server/learning/`):** Built on Node 24's built-in `node:sqlite` (`DatabaseSync`, `WAL`, `PRAGMA foreign_keys = ON`, `schema_migrations`) and `node:crypto` (`scryptSync` + 16-byte salt + `timingSafeEqual` + HMAC-SHA256 `HttpOnly; SameSite=Lax` signed cookies + revocable `sessions` rows). Supports frictionless anonymous server persistence plus real account registration, login, logout, display-name updates, and transactional claim of guest progress into a newly registered account.
- **Strict Integrity & Anti-Spoiler APIs (`src/app/api/`):** `GET /api/learning/assessments/[assessmentId]` strips answer keys and omits prior `questionResults`; `POST .../submit` grades server-side with idempotent `(learner_id, submission_key)` deduplication and unique attempt IDs; `POST /api/learning/progress` rejects client-supplied `markCompleted`, filters IDs against the catalog, stamps authoritative server timestamps, and auto-completes lessons monotonically only when `completionThreshold` is met.
- **Platform Routes & 3D Synchronization (`src/app/`, `src/components/learning/`):** `/learn`, `/learn/[pathId]`, `/learn/[pathId]/[courseId]`, `/learn/[pathId]/[courseId]/[lessonId]`, `/dashboard`, `/account`, `/login`, `/register`, plus `LessonPersistenceSync.tsx` hydrating and syncing `/lesson` (and `/` when switching to Lesson 01) while preserving deep links (`?curriculumLessonId=`, `?chapter=`, `?t=`, `?lld=`, `?scenario=`, `?resume=1`).

---

## 7. Phase 8: AI Content Factory & Studio Governance Architecture

- **Pure-TS Validation & Runtime Isolation (`src/engine/factory/`):** Zero React, Next.js, Three.js, Zustand, `node:sqlite`, or DOM dependencies across `factoryTypes.ts`, `factorySchema.ts`, `primitivePortCatalog.ts`, `autoLayout.ts`, `sanitizer.ts`, `simulationVerifier.ts`, `bundleValidator.ts`, `dynamicBundleStore.ts`, and `runtimeRegistry.ts`. Enforces Gates 1–4 (`structural`, `domain`, `cross-artifact`, and headless `SimulationEngine` sweep verification), deterministic tiered XZ placement, XSS sanitization, and answer-key removal prior to browser registration.
- **Provider-Independent Generation & Resumable Pipeline (`src/server/factory/`):** Supports offline deterministic `MockProvider`, local `OllamaProvider`, `OpenAICompatibleProvider`, and `GeminiRestProvider` behind `ContentModelProvider` with bounded retry/repair loops (`structuredOutput.ts`), secret redaction (`redactSensitiveText`), SQLite Migration `2` (`factory_jobs`, `factory_versions`, `factory_review_decisions`, `factory_published_content`, `factory_audit_logs`), atomic execution claiming (`claimFactoryJobRunning`), partial stage regeneration, immutable versions, and versioned rollback.
- **Role-Protected Content Studio & Phase 2–7 Integration (`src/app/studio/page.tsx`, `src/app/api/factory/**`, `generatedHldScene.ts`):** Requires authenticated `"author"` / `"reviewer"` / `"admin"` Studio roles (`requireStudioRole` + `assertSameOrigin`), previews draft versions at `/lesson?previewJobId=...` without polluting learner progress, compiles AI HLD/LLD topologies dynamically inside the single persistent `WebGLRenderer`, and overlays published AI lessons cleanly into `/learn/**`, `/dashboard`, and server-side grading via `publishedCatalogBridge.ts`.

---

## 8. Phase 9: Production Readiness, Hardening, Observability & Operations

- **Deployment & Persistence Lifecycle (`next.config.ts`, `Dockerfile`, `docker-compose.yml`, `fly.toml`, `src/instrumentation.ts`):** Configured `output: "standalone"` with WebGL-compatible HTTP security headers (`headers()`), non-root `node:24.14.1-slim` container packaging with `/data` persistent volume, SQLite Migration `3` (`003_phase9_production_indexes_and_integrity`), startup orphan-job recovery + `SIGTERM`/`SIGINT` graceful job draining & WAL checkpointing (`PRAGMA wal_checkpoint(TRUNCATE)`), and atomic online `VACUUM INTO` backup/verify/restore (`scripts/db-backup-restore.mjs`).
- **Security, Rate Limiting & AI Reliability (`src/server/security/`, `src/server/learning/http.ts`, `src/server/factory/pipeline.ts`):** Enforces strict `>= 32`-char `ARCHVERSE_SESSION_SECRET` when `ARCHVERSE_REQUIRE_SESSION_SECRET=true`, trusted proxy IP/HTTPS extraction (`fly-client-ip`, `cf-connecting-ip`, `x-forwarded-for`), sliding-window rate limits (`429`) across auth/learning/factory mutation endpoints, `256 KiB` bounded request bodies (`413`), atomic SQLite transactions for factory idempotency & daily/concurrency/token quotas, per-job `AbortController` timeouts/cancellation, cooldown-throttled orphan sweeps, and prompt-injection `<untrusted_content_brief>` fencing.
- **Observability & CI/CD (`src/server/observability/`, `/api/health`, `/api/ready`, `.github/workflows/ci.yml`):** Exposes liveness (`/api/health`) and deep readiness (`/api/ready`) probes, recursive secret/PII-redacting structured JSON logs with `X-Request-Id` correlation, in-process operational metrics, and automated GitHub Actions verification (`typecheck`, `vitest`, `npm audit`, `next build`, client chunk secret scan, Playwright E2E, and backup/restore CLI smoke test).
