# ArchVerse — Technology Decisions (ADRs)

This document records the foundational technical decisions for ArchVerse, their rationale, tradeoffs, and constraints.

---

## ADR-001: Plain Three.js over React Three Fiber (`@react-three/fiber`)
- **Status:** Accepted
- **Context:** ArchVerse requires a crisp, deterministic 3D engineering blueprint renderer with a single persistent `WebGLRenderer`, custom ink-outline pipelines, instanced packet pooling, and strict GPU resource disposal across lesson transitions.
- **Decision:** Use **plain Three.js (`three`)** wrapped in a dedicated `VisualEngine` TypeScript class rather than React Three Fiber (`@react-three/fiber`) or `@react-three/drei`.
- **Rationale:**
  - Keeps 60 FPS frame updates completely outside React's reconciler and Fiber scheduler.
  - Gives explicit, predictable control over geometry/material creation and disposal.
  - Prevents subtle lifecycle issues when switching lessons inside Next.js App Router layouts.
  - Matches the proven code-first Three.js pattern seen in `Moh4696/inkworks-skill` and `Moh4696/open-3d-skills`.
- **Tradeoffs:** Requires building thin, well-tested internal helpers for camera presets, raycasting, and resize handling—mitigated by our clean `VisualEngine` and `InteractionEngine` boundaries.

---

## ADR-002: Single Persistent `WebGLRenderer` and Strict Resource Disposal
- **Status:** Accepted
- **Context:** Navigating between HLD lessons, LLD drill-downs, and curriculum pages in a single-page Next.js app can exhaust browser WebGL contexts (~8–16 contexts max) or leak GPU memory if canvases are repeatedly mounted/destroyed.
- **Decision:** Mount **one persistent `WebGLRenderer`** inside a shared client viewport host for the interactive workspace and manage all per-lesson GPU objects through a `DisposalRegistry`.
- **Rationale:**
  - Eliminates WebGL context loss and canvas flicker during HLD-to-LLD transitions.
  - Enforces deterministic `.dispose()` calls on transient geometries, materials, and textures on every lesson swap.
- **Tradeoffs:** Requires careful viewport synchronization when routes switch between non-3D curriculum index pages and active 3D blueprint views (e.g., hiding/pausing the host canvas cleanly rather than destroying the renderer).

---

## ADR-003: Pure TypeScript Simulation Engine (Zero Three.js Coupling)
- **Status:** Accepted
- **Context:** System design learning relies on accurate queueing, latency, throughput, backpressure, and failure cascade behavior—not just pretty animations.
- **Decision:** Isolate `src/engines/simulation` as pure TypeScript with **zero imports from `three`, React, Zustand, or DOM APIs**.
- **Rationale:**
  - Allows millisecond-fast unit and invariant testing in Node.js via Vitest without WebGL mocks.
  - Guarantees visual representations always reflect true simulated metrics rather than independent, deceptive animations.
  - Enables headless validation of hundreds of lesson scenarios in Phase 8.
- **Tradeoffs:** Requires an explicit immutable `SimulationFrameState` DTO boundary between Simulation and Visual engines.

---

## ADR-004: Deterministic Precomputed-Tick + Snapshot Scrubbing Model
- **Status:** Accepted
- **Context:** Users must be able to play, pause, step, and scrub both forward and backward smoothly while observing identical system state at any timestamp `t`, including after injecting failures.
- **Decision:** Model simulations as deterministic fixed-tick runs with a seeded PRNG and keyframe snapshot cache, queried via `evaluateAt(timeMs)` with continuous intra-tick interpolation.
- **Rationale:**
  - Avoids state drift caused by `requestAnimationFrame` delta timing or `setTimeout` timers.
  - Makes backward scrubbing instantaneous (no need to invert stateful discrete-event logic).
  - Supports deterministic scenario re-computation when the user toggles a failure mode.
- **Tradeoffs:** Scenarios have a bounded simulation horizon (e.g., 15–60 seconds looped or finite) rather than unbounded infinite random walks—ideal for structured, reproducible lessons.

---

## ADR-005: Next.js App Router + TypeScript + Tailwind CSS + Vercel
- **Status:** Accepted
- **Context:** ArchVerse needs fast page loads, clean curriculum URLs (`/learn/[domain]/[lesson]`), strong static typing, rapid drafting-sheet UI development, and zero-ops deployment.
- **Decision:** Standardize on Next.js App Router, strict TypeScript, Tailwind CSS, and Vercel deployment.
- **Rationale:**
  - App Router cleanly separates server-rendered curriculum/metadata shell from the `"use client"` interactive 3D blueprint canvas.
  - Tailwind CSS enables consistent drafting-sheet styling (hairline borders, tabular numerals, controlled semantic accents) without heavy component library bloat.
  - Native, low-friction deployment to Vercel.
- **Tradeoffs:** Client-only Three.js APIs (`window`, `WebGLRenderingContext`) must stay strictly behind `"use client"` boundaries and dynamic imports where needed to keep SSR builds clean.

---

## ADR-006: Zustand for UI & Transport State
- **Status:** Accepted
- **Context:** UI panels (play/pause, scrubber, scenario toggles, selected node inspector, synchronized lesson text) need reactive state without forcing React to re-render at 60 FPS.
- **Decision:** Use **Zustand** for UI, playback controls, selection, and scenario state; read transient animation time directly from the controller/store without triggering React tree reconciliation every animation frame.
- **Rationale:**
  - Lightweight (~1 KB class overhead), zero provider clutter, and native `subscribe` / `getState()` access inside plain Three.js loops.
  - Clean separation between high-frequency canvas updates (60 FPS) and low-frequency HUD metric updates (e.g., 10–15 Hz or on phase change).

---

## ADR-007: Procedural Ink-Outlined Drafting Aesthetic over External 3D Models
- **Status:** Accepted
- **Context:** External `.glb`/`.gltf` assets are heavy to load, inconsistent in style, and hard to explode or bind to internal queue/metric states.
- **Decision:** Build all infrastructure primitives procedurally in TypeScript/Three.js using clean geometric volumes, `EdgesGeometry` ink outlines, orthographic-biased isometric framing, and parameterized sub-assemblies.
- **Rationale:**
  - Tiny bundle footprint and instant load times.
  - Uniform, unmistakable "engineering blueprint" identity across every HLD and LLD lesson.
  - Full programmatic control over exploded offsets, X-ray opacity, and port coordinates.

---

## ADR-008: Dual-Layer Automated QA (Vitest + Playwright)
- **Status:** Accepted
- **Context:** Interactive 3D web apps frequently regress silently via WebGL context leaks, blank frames, overlapping HUD text, or simulation logic bugs.
- **Decision:** Enforce automated verification using **Vitest** (pure simulation invariants, scrubbing determinism, schema validation) and **Playwright** (live Chromium WebGL canvas checks, console/error assertions, layout checks, and FPS monitoring).
- **Rationale:** Catches both mathematical simulation errors and visual/WebGL regressions automatically in CI and prepares the foundation for the Phase 8 Automated Lesson Content Factory.

---

## ADR-009: Canonical `src/engine/` Directory & Pure Discrete-Tick + SnapshotCache Simulation
- **Status:** Accepted (Phase 3)
- **Context:** Phase 1.1 placed initial contract files under `src/engines/`, whereas Phase 2 built the visual engine under `src/engine/`. Phase 3 also needed reversible arbitrary timeline scrubbing alongside 60 FPS packet animation.
- **Decision:** Standardize on `src/engine/` as the canonical engine root (`src/engine/simulation/` for Phase 3), preserve `src/engines/` Phase 1.1 contract files for import compatibility, and implement a fixed-tick (`50ms`) pure TypeScript discrete simulator with continuous `[startTimeMs, endTimeMs)` packet interpolation, bounded LRU `SnapshotCache`, and `PreparedSimulationPlan` memoization.
- **Rationale:** Avoids breaking existing imports while keeping simulation 100% pure TypeScript, bit-identical between cached and uncached evaluation, and fast (`~0.07–1.2 ms` per evaluation) for 60 FPS scrubbing and playback.
- **Tradeoffs:** Two small legacy contract files remain under `src/engines/` until a future consolidation pass; simulation models pedagogical bounded topologies rather than packet-level TCP/raft consensus fidelity.

---

## ADR-010: Procedural Infrastructure Primitive Library, Port Connectivity & Scoped X-Ray/Explode Architecture
- **Status:** Accepted (Phase 4)
- **Context:** Phase 4 required 15 standardized procedural infrastructure components, validated inter-component ports/conduits, reversible exploded sub-assembly inspection, artifact-free X-Ray inspection, live Phase 3 simulation bindings, and strict open-source license hygiene across 5 audited skill repositories (`three@0.187.0`).
- **Decision:** Build a data-driven procedural factory under `src/engine/primitives/` backed by `PrimitiveAssetCache` (shared immutable base `BufferGeometry` & semantic materials, with per-primitive cloned shell materials for isolated X-Ray and selection state), enforce typed `PORT_COMPATIBILITY_MATRIX` connections via `ConnectionManager`, drive per-primitive and assembly `explode` + global/scoped `XrayController` (`renderOrder` `1`/`2`/`3`) cleanly without rebuilding geometry, and adapt only MIT-licensed open-source patterns (quarantining dual-licensed `GPL-3.0-only` and `CC-BY-4.0` assets per `THIRD_PARTY_NOTICES.md`). Preserve `"demo-server-rack"` as the default landing scene while exposing `"demo-distributed-web-platform"` via Header selector and `?scene=` URL sync.
- **Rationale:** Keeps CPU/GPU memory bounded via geometry caching while isolating mutable transparency/outline states per primitive instance, preserves zero-Three.js purity in `src/engine/simulation/`, avoids any license contamination, and maintains full backwards compatibility with Phase 2/3 regression tests.
- **Tradeoffs:** Discrete port marker nubs currently render as individual meshes (`465` total draw calls across 16 primitives and 21 conduits at `64 FPS`), leaving a straightforward draw-call optimization path via `InstancedMesh` batching in Phase 5/9.

---

## ADR-011: Declarative Lesson Framework & Multi-Branch Request-Journey Routing
- **Status:** Accepted (Phase 5)
- **Context:** Phase 5 required uniting Phase 2 rendering, Phase 3 simulation, and Phase 4 primitives into the 11-chapter interactive lesson *How a Request Travels Through a Distributed System* without breaking backwards-compatible `demo-server-rack` / `demo-distributed-web-platform` behavior or duplicating simulation loops/timelines.
- **Decision:** Introduce pure TypeScript declarative lesson contracts (`src/engine/lessons/`) validated strictly by Zod (`validateLessonDefinition`), derive UI/camera/event synchronization deterministically from `SimulationFrameState` (`lessonController.ts`), add an isolated `isRequestJourney` routing branch inside `SimulationEngine` with non-blocking `isAsync` background tasks and a 32-entry exact-frame `frameMemoCache`, embed `LessonPlayer` cleanly inside `ExplanationPanel` + `TimelineTransport`, and expose `/lesson` cleanly while preserving `/` default initialization.
- **Rationale:** Keeps lessons renderer-neutral and ready for Phase 6–8 expansion, eliminates redundant timeline evaluations across simultaneous UI subscribers, demonstrates true synchronous vs asynchronous separation (`#2563eb` request, `#059669` response, `#7c3aed` async), and preserves all Phase 1.1–4 tests without modification.
- **Tradeoffs:** Two routes (`/` and `/lesson`) share the same shell architecture; full browser cross-route navigation persistence still relies on client scene state within each mounted page rather than Next.js layout-level persistent canvas hoisting (planned if multi-page navigation expands in Phase 7).

---

## ADR-012: Declarative LLD Drill-Down, Simulation Projection & Instanced Port Batching
- **Status:** Accepted (Phase 6)
- **Context:** Phase 6 needed interactive HLD-to-LLD drill-down across 7 core infrastructure architectures (plus nested Level-2 sub-blueprints) without duplicating Three.js infrastructure, breaking pure simulation isolation, fabricating internal telemetry metrics, or exceeding interactive WebGL draw-call budgets (`416` draw calls on Phase 5 HLD).
- **Decision:** Model LLD internals declaratively under `src/engine/lld/` (`LLDBlueprint`, `LLDBlueprintSchema`, `validateBlueprintHierarchy`, `MAX_LLD_HIERARCHY_DEPTH = 3`, immutable `LldNavigationState`), project real Phase 3 `SimulationFrameState` events and verbatim parent `NodeMetrics` through pure-TS `projectLldSimulation`, build 3D LLD scenes lazily inside the single persistent `WebGLRenderer` via `createLldSceneDefinition`, add `createInstancedPortMarkers` (`omitPortMeshes: true`) + optional `portOverrides` to Phase 4 primitives so every internal semantic conduit builds without failing HLD hardware protocol checks, and resolve explicit `"LLD blueprint not available"` states without throwing.
- **Rationale:** Zero Three.js/React/Zustand/DOM leakage in domain/simulation modules, instant scene switching with `0` leaked GPU resources across 40 scene switches, `~25%` HLD draw-call reduction (`416` -> `310`), `279–280` draw calls on complex 12-node LLD blueprints, and complete auditability of displayed telemetry.
- **Tradeoffs:** LLD components reuse Phase 4 primitive visual archetypes paired with semantic annotations and conduits rather than bespoke Phase 7+ micro-data-structure geometry; semantic dependency and event rules currently map coarse HLD node events to LLD stages rather than simulating sub-millisecond per-module contention.

---

## ADR-013: Built-In `node:sqlite` + `node:crypto` Auth & Client/Server Curriculum Split
- **Status:** Accepted (Phase 7)
- **Context:** Phase 7 required real server-side progress/assessment persistence across reloads and restarts, user accounts alongside frictionless guest sessions, zero-paid external SaaS/package dependencies, Windows native-addon safety on Node 24, and strict answer-key secrecy in client bundles.
- **Decision:** Adapt Node 24's built-in `node:sqlite` (`DatabaseSync` with `WAL`, `foreign_keys = ON`, and `schema_migrations`, externalized via `serverExternalPackages: ["node:sqlite"]`) behind `learningRepository.ts`, implement *The Copenhagen Book* auth via built-in `node:crypto` (`scryptSync` + per-user random salt + `timingSafeEqual` + HMAC-SHA256 `HttpOnly` signed cookies + SQLite `sessions` table + Same-Origin checks), and split `src/engine/learning/` so `"use client"` views import only answer-free `publicCurriculum.ts` / `progressEngine.ts` while grading and standalone answer keys stay in `standaloneAssessments.ts` / `learningCatalog.ts` on the server.
- **Rationale:** Zero added npm dependencies, zero Windows `node-gyp`/MSVC build failures, real transactional SQL persistence, verifiable `0`-hit exclusion of standalone answer keys from `.next/static/chunks/*.js`, and clean repository abstraction for a future PostgreSQL adapter (`postgres` + `drizzle-orm`).
- **Tradeoffs:** Local file-backed SQLite targets persistent Node hosts (self-hosted/containers/local) and requires swapping the repository layer to managed PostgreSQL before deploying onto stateless serverless platforms (e.g., ephemeral Vercel functions); Node 24 emits an expected `ExperimentalWarning: SQLite is an experimental feature` on server/test stderr.

---

## ADR-014: Zero-Dependency Multi-Provider AI Content Factory, Headless Verification & Immutable Publication
- **Status:** Accepted (Phase 8)
- **Context:** Phase 8 needed an extensible AI Content Factory capable of generating complete, pedagogically structured architecture lessons (HLD topology, LLD blueprints, deterministic simulation scenarios/experiments, lesson chapters, and assessments) from topic briefs, validating them before publication, previewing them in live 3D, and publishing into Phase 7 without paid subscriptions or third-party AI SDK lock-in.
- **Decision:** Implement direct `fetch` REST adapters (`OllamaProvider`, `OpenAICompatibleProvider`, `GeminiRestProvider`) alongside a deterministic offline `MockProvider` using native `zod@4.6.7` `z.toJSONSchema()` (plus OpenAPI 3.0 tuple normalization and HTTP 400 schema fallbacks), execute a 11-stage resumable SQLite pipeline (`002_phase8_ai_content_factory`), gate publication behind pure-TS structural/domain/cross-artifact/XSS/headless-`SimulationEngine` checks (`bundleValidator.ts`), enforce Studio RBAC (`requireStudioRole`) + answer-key stripping (`dynamicBundleStore.ts`, `publishedCatalogBridge.ts`), and support immutable version rollback.
- **Rationale:** Adds `0` new npm dependencies, runs offline at zero cost in CI/E2E via `MockProvider`, guarantees published AI lessons meet the exact deterministic 3D and simulation invariants as hand-crafted Phase 5/6 content, and preserves full immutability of the 5 built-in curriculum paths and `lesson-request-journey`.
- **Tradeoffs:** External LLM providers are exercised via mock-`fetch` contract tests in CI unless local Ollama or REST credentials are supplied; online provider quality depends on configured model instruction-following capacity despite automated repair retries.

---

## ADR-015: Persistent Standalone Node.js 24 Container Architecture, Hardening & Backup Pipeline
- **Status:** Accepted (Phase 9)
- **Context:** Phase 9 required selecting a durable, cost-effective production deployment topology compatible with Next.js `16.4.6` (`next build --webpack`) and `node:sqlite` (`WAL`), alongside production security headers, rate limiting, AI job reliability, observability, backup/restore, and CI automation.
- **Decision:** Target **Model A / Model C (Single-Instance Persistent Node.js 24 `output: "standalone"` Container with Attached `/data` Block Volume)** via `Dockerfile`, `docker-compose.yml` + `Caddyfile` (self-hosted), and `fly.toml` (`strategy = "immediate"`, `min_machines_running = 1`), preserving `node:sqlite` (`003_phase9_production_indexes_and_integrity`) backed by atomic `VACUUM INTO` backups (`scripts/db-backup-restore.mjs`), `src/instrumentation.ts` startup orphan recovery + graceful `SIGTERM`/`SIGINT` WAL checkpointing, Next.js `headers()` WebGL-safe CSP, sliding-window rate limiting, `/api/health` + `/api/ready`, redacting structured JSON logs, and `.github/workflows/ci.yml`. Retain `postgres.js` + `drizzle-orm` as the documented future horizontal-scaling adapter path.
- **Rationale:** Avoids ephemeral-filesystem SQLite data loss (Render Free/Vercel) and V8 isolate `node:sqlite` stub failures (Cloudflare Workers), requires zero paid external DB SaaS for single-node launches (`$0–$5/mo`), achieves exact dev/CI/prod parity on `Node v24.14.1`, and executes online backups + verified restores in seconds without downtime during backup creation.
- **Tradeoffs:** Vertical/single-machine write topology until horizontal multi-replica scaling (`replicas >= 2`) justifies migrating repositories to Managed PostgreSQL; `ARCHVERSE_ENABLE_HSTS` must be set at `next build` time (`--build-arg`) because Next.js serializes `nextConfig.headers()` during compilation.
