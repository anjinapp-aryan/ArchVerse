# ArchVerse — Phased Development Roadmap

This roadmap sequences ArchVerse from initial architecture alignment through production rollout, ensuring each layer is verified before higher-level curriculum and automation are built on top.

---

## Phase Overview

```mermaid
flowchart LR
    P0["Phase 0: Research & Reuse Audit"] --> P1["Phase 1: App Foundation"]
    P1 --> P2["Phase 2: 3D Visual Engine"]
    P1 --> P3["Phase 3: Simulation Engine"]
    P2 --> P4["Phase 4: Primitive Library"]
    P3 --> P5["Phase 5: First HLD Slice"]
    P4 --> P5
    P5 --> P6["Phase 6: LLD Visual Engine"]
    P6 --> P7["Phase 7: Learning Platform & Curriculum"]
    P7 --> P8["Phase 8: Automated Lesson Factory"]
    P8 --> P9["Phase 9: Production Rollout"]
```

---

## Phase 0: Research and Open-Source Reuse Audit *(Completed)*
- **Objective:** Establish product identity, subsystem boundaries, open-source reuse decisions, technical architecture, and phased execution plan before writing application code.
- **Deliverables:** `README.md`, `docs/PRODUCT_VISION.md`, `docs/ARCHITECTURE.md`, `docs/REUSE_AUDIT.md`, `docs/ROADMAP.md`, `docs/TECHNOLOGY_DECISIONS.md`.
- **Exit Criteria:** Documentation reviewed and explicit user approval received to initiate Phase 1.

---

## Phase 1: Application Foundation *(Phase 1.1 Completed)*
- **Objective:** Initialize the repository, toolchain, drafting-sheet UI shell, state store, and automated test harnesses.
- **Key Deliverables:**
  - Initialize Git repository and Next.js App Router + TypeScript + Tailwind CSS project.
  - Configure ESLint/TypeScript strict mode (`strict: true`), Vitest, and Playwright.
  - Set up Zustand store skeleton (`playback`, `selection`, `scenario`, `cameraPreset`).
  - Build drafting-sheet shell layout (header, 3D viewport container, timeline transport bar, synchronized explanation & metrics side rail).
  - Verify Vercel-compatible production build (`next build --webpack`).
- **Exit Criteria:** Empty shell builds cleanly, Vitest & Playwright smoke tests pass, and zero runtime/hydration errors appear.

---

## Phase 2: Engineering Visual Engine *(Completed)*
- **Objective:** Build the plain Three.js blueprint renderer with the persistent `WebGLRenderer` and drafting-sheet aesthetic.
- **Key Deliverables:**
  - Persistent `WebGLRenderer` host mounted outside React component churn.
  - White engineering sheet background, technical drafting grid, subtle ambient/directional lighting for crisp depth.
  - Isometric-biased camera rig + `OrbitControls` + smooth camera preset transitions (`ISO`, `TOP`, `FRONT`, `SIDE`, `RESET`).
  - Ink-edge outline rendering utility (`EdgesGeometry` + sRGB-corrected `BackSide` silhouette shader).
  - Extension points reserved for future exploded-view and X-ray inspection engines (full engines deferred to Phases 4 & 6).
  - Screen-space projection bridge for numbered drafting balloons and leader lines.
  - `ResourceManager` (`"engine"` / `"scene"` scopes) + automated WebGL resource-leak verification tests.
- **Exit Criteria:** Representative server-rack demonstration scene renders at ~60 FPS (`< 80` draw calls) with ink outlines, orbit/zoom/presets, and verified zero-leak scene teardown.

---

## Phase 3: Deterministic Simulation Engine *(Completed)*
- **Objective:** Build the framework-agnostic, pure TypeScript simulation core.
- **Key Deliverables:**
  - Core types & Zod schemas (`SimulationConfig`, `SimulationScenario`, `SimulationFrameState`, `SimulationPacket`, `NodeMetrics`, `NetworkMetrics`, discriminated `SimulationEvent` union).
  - Seeded deterministic PRNG (`mulberry32`) and fixed-tick (`50ms`) simulation runner with bounded LRU `SnapshotCache` and prepared-plan memoization.
  - Bounded FIFO queues, worker concurrency, per-hop transit latency, cache-aside hit/miss branching, and backpressure/overflow or offline drops.
  - Five deterministic scenarios (`nominal`, `slow-database`, `node-crash`, `traffic-spike`, `cache-failure`).
  - `evaluateAt(timeMs, scenario)` with continuous packet interpolation for smooth forward/backward scrubbing, plus `SimulationVisualOverlay` (`InstancedMesh` adapter) and live `TelemetryRail`/`TimelineTransport` integration.
- **Exit Criteria:** Vitest suite proves bit-identical state for forward vs. backward scrubbing, cache equality, zero Three.js/DOM imports, and Playwright verifies browser scenarios + `WEBGL_lose_context` recovery.

---

## Phase 4: Infrastructure Primitive Library *(Completed)*
- **Objective:** Create a reusable library of procedural, ink-outlined 3D infrastructure components with standardized ports, routed conduits, exploded sub-assemblies, X-Ray inspection, and live Phase 3 simulation bindings.
- **Key Deliverables Implemented:**
  - All 15 procedural primitive types across `entryPrimitives`, `trafficAndComputePrimitives`, and `cacheMessagingStoragePrimitives` (`ClientCluster`, `DNSResolver`, `CDNEdge`, `APIGateway`, `LoadBalancer`, `ServiceDiscovery`, `ServiceNode`, `WorkerPool`, `CacheNode`, `CacheCluster`, `MessageBroker`, `QueueNode`, `DatabaseNode`, `ShardRing`, `ReplicaSet`), registered in `primitiveRegistry.ts` and validated with Zod schemas (`primitiveSchema.ts`).
  - Standardized port attachment system (`ports.ts` with `PORT_COMPATIBILITY_MATRIX`) and `ConnectionManager` (`connectivity.ts`) supporting `straight`, `elbow`, and `routed` conduits with directional flow chevrons and raycast hit meshes.
  - Global and per-primitive `ExplodeController` and global/scoped `XrayController` (per-primitive shell cloning and explicit render-order layering to avoid transparency sorting artifacts).
  - Full 16-primitive, 21-conduit `demo-distributed-web-platform` blueprint scene bound to deterministic Phase 3 simulation topologies (`DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG`) and interactive `InteractionPicker` + `InspectionPanel`.
  - Open-source skill reuse audit (`docs/research/PHASE_4_SKILL_REUSE_AUDIT.md`), MIT `geometryAudit` adaptation (`tests/helpers/geometryAudit.ts`), GPL-3.0/CC-BY quarantine, and consolidated `THIRD_PARTY_NOTICES.md`.
- **Exit Criteria Verification:** Passed `npm run typecheck`, `vitest run` (`12` test files / `71` tests), `next build --webpack`, and Playwright E2E (`9/9`) including 5 visually inspected `demo-distributed-web-platform` screenshots at `64 FPS` (`465` draw calls, `17,670` triangles, `10.4 ms` frame time; future draw-call instancing opportunity for port nubs noted for Phase 5/9).

---

## Phase 5: First HLD Vertical Slice — *How a Request Travels Through a Distributed System* *(Completed)*
- **Objective:** Deliver ArchVerse's flagship end-to-end interactive HLD learning experience uniting Visual Engine, Deterministic Simulation, Primitives, Interaction, Telemetry, and Lesson Content.
- **Key Deliverables Implemented:**
  - Pure TypeScript declarative lesson framework (`src/engine/lessons/`: `lessonTypes.ts`, `lessonSchema.ts`, `requestJourneyLesson.ts`, `lessonController.ts`) defining **11 contiguous chapters** (`22` steps `[0..24s]`), progressive deep-dive disclosures, **7 knowledge checks**, and **5 interactive experiments**.
  - Reusable 14-node, 19-conduit distributed topology (`REQUEST_JOURNEY_SIM_CONFIG` in `lessonTopologies.ts` + `REQUEST_JOURNEY_SCENE` in `requestJourneyScene.ts`) spanning Browser/Client, DNS Resolver, CDN Edge, API Gateway, Load Balancer, User/Product/Order Services, Cache Cluster, decoupled Message Broker -> Queue -> Worker Pool, Primary Database, and Database Replicas.
  - Multi-branch deterministic `SimulationEngine` mode (`isRequestJourney`) modeling periodic DNS lookups, CDN hits vs origin misses, Load Balancer failover across 3 microservices, synchronous service-to-service checks (`conn-order-product`), cache hits/misses, non-blocking async messaging & replication (`#7c3aed`), and reverse HTTP response return paths (`#059669`).
  - Integrated `LessonPlayer`, `TimelineTransport` C01–C11 chapters, Guided/Free Exploration transitions (`CameraManager.flyToVantage` + `ViewportController.focusComponent/focusConnection/fitOverview`), assembly-gated `InspectionPanel`, categorized telemetry (`Instantaneous / Windowed 3s / Average / Cumulative`), live `vs Normal Operation Comparison`, and bookmarkable `/lesson` App Router route.
- **Exit Criteria Verification:** Passed `npm run typecheck`, `vitest run` (`16` files / `91` tests), `next build --webpack` (`/` & `/lesson`), and Playwright E2E (`13/13`) including 8 visually inspected WebGL screenshots at `70 FPS` (`416` draw calls, `12.7 ms` frame time).

---

## Phase 6: LLD Visualization Engine *(Completed)*
- **Objective:** Enable interactive HLD -> LLD -> nested LLD exploration inside ArchVerse's single persistent WebGL viewport while reusing Phase 2–5 foundations cleanly.
- **Key Deliverables Implemented:**
  - Pure TypeScript declarative LLD domain model, Zod validation, and cycle/depth (`MAX_LLD_HIERARCHY_DEPTH = 3`) hierarchy enforcement under `src/engine/lld/` (`lldTypes.ts`, `lldSchema.ts`, `lldCatalog.ts`, `lldNavigation.ts`, `lldSimulationTypes.ts`, `simulation/lldSimulationProjection.ts`, `blueprints/`).
  - All 7 priority Level-1 HLD -> LLD blueprints (`lld-api-gateway`, `lld-load-balancer`, `lld-microservice`, `lld-cache-cluster`, `lld-message-broker`, `lld-database`, `lld-worker-pool`) plus Level-2 nested `lld-request-router-internals` and explicit `"LLD blueprint not available"` handling for unmapped HLD primitives.
  - Procedural 3D LLD scene builder (`createLldSceneDefinition`), `portOverrides` semantic port binding (`100%` of declared internal connections built), `createInstancedPortMarkers` draw-call batching (lowering `lesson-request-journey` from `416` -> `310` draw calls; rendering LLD blueprints at `279–280` draw calls), dependency highlighting, and deterministic camera/selection/lesson-time restoration in `ViewportController`.
  - Integrated UI (`LldNavigationBar.tsx`, `LldContextPanel.tsx`, `DraftingHeader.tsx`, `InspectionPanel.tsx`, `TelemetryRail.tsx`, `ExplanationPanel.tsx`, `PersistentViewportHost.tsx`) with knowledge checks and responsive desktop/tablet/mobile layouts.
- **Exit Criteria Verification:** Passed `npm run typecheck`, `vitest run` (`19` files / `101` tests), `next build --webpack` (`4/4` static pages), and Playwright E2E (`15/15`) plus visual inspection of desktop and mobile Chromium WebGL screenshots (`phase6-api-gateway-lld-desktop.png`, `phase6-database-lld-desktop.png`, `phase6-database-lld-mobile.png`).

---

## Phase 7: Learning Platform and Curriculum *(Completed)*
- **Objective:** Build the multi-domain learning platform, curriculum hierarchy, server-side persistence, assessments, learner accounts, dashboard, and responsive discovery/resume workflows on top of Phases 1–6.
- **Key Deliverables Implemented:**
  - Pure TypeScript Learning Engine (`src/engine/learning/`) with 5 published learning paths across core domains (Path 1 flagship track uniting `lesson-ds-request-journey`, synthesis, and all 8 Phase 6 LLD blueprints across 3 LLD lessons; Path 5 gated on Path 1 completion), DFS prerequisite DAG validation, derived progress/recommendation rollup, and split `publicCurriculum.ts` / `standaloneAssessments.ts` answer-key isolation.
  - Real SQLite persistence (`node:sqlite` + versioned `schema_migrations`, `WAL`, foreign keys), transactional `(learner_id, submission_key)` assessment idempotency, server-authoritative completion thresholds, and real anonymous + credentialed auth (`scrypt` + HMAC-SHA256 `HttpOnly` cookies + SQLite `sessions`) under `src/server/learning/` and 11 App Router API route handlers.
  - Full drafting-sheet platform routes (`/learn`, `/learn/[pathId]`, `/learn/[pathId]/[courseId]`, `/learn/[pathId]/[courseId]/[lessonId]`, `/dashboard`, `/account`, `/login`, `/register`) and bidirectional 3D workspace hydration/sync (`LessonPersistenceSync.tsx`) with deep-linking (`?chapter=`, `?t=`, `?lld=`, `?scenario=`, `?resume=1`) and uninterrupted Free Exploration (`/`, `/lesson`).
- **Exit Criteria Verification:** Passed `npm run typecheck` (`0` errors), `npm test` (`21` files / `128` tests passed), `npm run build` (`next build --webpack`, all `22` routes compiled cleanly, `0` answer keys in client JS chunks), and full `npm run test:e2e` (`18/18` Chromium specs passing across Phases 2–7 and viewports `1440/1280/768/390/360`).

---

## Phase 8: AI Content Factory *(Completed)*
- **Objective:** Transform ArchVerse into a governed AI Content Factory generating complete, validated, previewable, and publishable HLD/LLD system design lessons on top of Phases 1–7.
- **Key Deliverables Implemented:**
  - Provider-independent AI orchestrator (`src/server/factory/`: `MockProvider`, `OllamaProvider`, `OpenAICompatibleProvider`, `GeminiRestProvider`) with `zod@4.6.7` schema repair, transient backoff retries, secret redaction, and honest usage reporting.
  - Pure-TS validation & runtime bridge (`src/engine/factory/`: port catalog, tiered XZ auto-layout, XSS sanitizer, headless `SimulationEngine` sweep verification, Gates 1–4 + 5-dimension scoring, answer-key stripping).
  - SQLite Migration `2` (`002_phase8_ai_content_factory`), atomic 11-stage resumable pipeline, per-stage regeneration into immutable versions, Studio RBAC & 11 `/api/factory/*` routes, `/studio` workbench UI, live `/lesson?previewJobId=...` 3D preview, and seamless publication/rollback integration into Phase 7 (`/learn/**`, `/dashboard`).
- **Exit Criteria Verification:** Passed `npm run typecheck` (`0` errors), `npm test` (`23` files / `143` tests), `npm run build` (`33` routes cleanly compiled, `0` leaked answer keys or secrets in client chunks), `npm run test:e2e` (`20/20` Chromium specs across Phases 2–8), and independent read-only Principal Review with full remediation.

---

## Phase 9: Production Rollout and Optimization *(Completed)*
- **Objective:** Harden persistence, security, AI Content Factory reliability, observability, container/PaaS packaging, CI/CD, and release/rollback operations for production launch.
- **Key Deliverables Implemented:**
  - Production architecture & hosting matrix (`docs/research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md`), selecting Model A/C (`output: "standalone"` Node.js 24 container + persistent `/data` SQLite block volume) with `Dockerfile`, `docker-compose.yml` + `Caddyfile`, `fly.toml`, `.dockerignore`, and `.github/workflows/ci.yml`.
  - Database Migration `3` (`003_phase9_production_indexes_and_integrity`), atomic `VACUUM INTO` online backup & restore CLI (`scripts/db-backup-restore.mjs`), Studio role-promotion CLI (`scripts/promote-studio-role.mjs`), and `src/instrumentation.ts` startup orphan recovery + graceful `SIGTERM`/`SIGINT` WAL checkpointing.
  - Security & AI reliability hardening: Next.js `headers()` (CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, opt-in HSTS), sliding-window rate limiting across auth/learning/factory mutation routes, bounded `256 KiB` JSON bodies (`413`), strict 32-char `ARCHVERSE_REQUIRE_SESSION_SECRET`, atomic factory quota/idempotency transactions, `AbortController` stage timeouts/cancellation, cooldown-throttled orphan sweeps, and prompt-injection tag fencing.
  - Observability & QA: `/api/health`, `/api/ready`, redacting structured logger, operational telemetry metrics, controlled Vitest concurrency (`maxWorkers: 4`), Phase 9 unit & Playwright responsive/accessibility QA suites, operations runbooks (`docs/operations/*.md`), and independent principal production review + remediation.
- **Exit Criteria Verification:** Passed `npm run typecheck`, `npm test` (`27` files / `180` tests), `npm audit --omit=dev` (`0` vulnerabilities), `npm run build` (`35` routes, `0` leaked secrets), `npm run test:e2e` (`22/22` Chromium specs across `1440`/`1280`/`768`/`390`/`360`), and isolated standalone server + backup/restore disaster-recovery drill (`PASS WITH LIMITATIONS` pending user authorization for live public deploy).

## Phase 12: Architecture Workbench *(Completed — pass with limitations)*
- **Objective:** Let learners design, configure, validate, simulate, experiment with, save and share their own distributed-system architectures at `/workbench` ("Architect" in the top nav).
- **Delivered:** React Flow (`@xyflow/react`, MIT) canvas over one canonical, versioned `ArchitectureDocument` (`src/engine/workbench/`); 15 Phase 4 primitives with simulation-backed configuration; graph validation (errors / warnings / info); 6 starter templates; undo/redo; save / reopen / duplicate / delete (migration v5 `workbench_architectures`, learner-owned); versioned JSON import/export; simulation of the primary request path on the existing deterministic engine with Phase 11 interventions (traffic, workers, cache, kill, latency, sever, spike, flush) and baseline-vs-experiment comparison.
- **Exit Criteria Verification:** typecheck clean, Vitest 50 files / 493 tests, `next build` green, Playwright 64/64 (16 Phase 12). Details: `docs/phases/PHASE_12_COMPLETION_REPORT.md`.
