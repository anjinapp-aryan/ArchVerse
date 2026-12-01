# ArchVerse

**Explore. Understand. Architect.**

ArchVerse is an interactive 3D software system design learning platform that transforms complex software engineering and distributed systems concepts into explorable, animated 3D engineering blueprints.

Instead of static 2D box-and-arrow diagrams, ArchVerse visualizes **how** systems work internally, **how** requests and events travel across infrastructure boundaries, **where** latency and backpressure accumulate, and **why** specific architectural tradeoffs are made.

---

## Project Status

- **Phase 0 (Product Identity & Architecture):** Complete.
- **Phase 1.1 (Application Foundation & Drafting-Sheet Shell UI):** Complete.
- **Phase 2 (Procedural 3D Engineering Visual Engine):** Complete.
- **Phase 3 (Deterministic Simulation Engine):** Complete.
- **Phase 4 (Infrastructure Primitive Library + Open-Source Skill Adoption):** Complete.
- **Phase 5 (First Interactive Learning Experience — *How a Request Travels Through a Distributed System*):** Complete (uncommitted working tree on `main`).
  - Declarative Zod-validated lesson architecture under `src/engine/lessons/` (`lessonTypes.ts`, `lessonSchema.ts`, `requestJourneyLesson.ts`, `lessonController.ts`) covering all **11 interactive chapters** (`22` contiguous steps `[0..24s]`), progressive deep-dive disclosures, **7 comprehension knowledge checks**, and **5 interactive experiments**.
  - Pure TypeScript multi-branch distributed topology (`src/engine/simulation/lessonTopologies.ts`, `REQUEST_JOURNEY_SIM_CONFIG`) integrated into `SimulationEngine` (`isRequestJourney` branch routing across 14 nodes & 19 conduits: DNS resolution, CDN hit/miss, API Gateway, Load Balancer failover across User/Product/Order Services, Service-to-Service verification, Cache Cluster, decoupled Async Message Broker -> Queue -> Worker Pool, Primary DB + Replicas, and Reverse HTTP Response path).
  - Full 3D interactive scene (`src/engine/scenes/requestJourneyScene.ts`), guided vs free-exploration camera focusing (`CameraManager.flyToVantage`, `ViewportController.focusComponent/focusConnection/fitOverview`), color-coded packet differentiation (blue Request, green Response, violet Async), and direct `/lesson` bookmarkable route alongside Header / URL scene switching.
  - Integrated Lesson Player (`LessonPlayer.tsx`), `TimelineTransport` C01–C11 chapter strip, assembly-gated `InspectionPanel`, and explicit **Instantaneous / Windowed (3s) / Average / Cumulative** Telemetry + live `vs Normal Operation Comparison` (`TelemetryRail.tsx`).
- **Next Milestone:** Phase 6 — LLD Visualization Engine *(awaiting explicit approval)*.
- **Repository Identity:** `system-design-archverse`

---

## Core Learning Domains

1. **High-Level Design (HLD)** — End-to-end service topologies, edge-to-storage request paths, and scaling boundaries.
2. **Low-Level Design (LLD)** — Internal component mechanics, class/module interactions, concurrency primitives, and data structures.
3. **Distributed Systems** — Consensus, replication, partitioning, consistent hashing, idempotency, and failure modes.
4. **Database Architecture and Internals** — B-Trees, LSM-Trees, WALs, indexing, sharding, read replicas, and transaction isolation.
5. **Networking and Communication** — DNS resolution, TCP/TLS handshakes, HTTP/2, gRPC, WebSockets, load balancing, and CDNs.
6. **Cloud and Infrastructure Architecture** — Gateways, service meshes, autoscaling groups, worker pools, queues, and object storage.
7. **Scalability and Reliability** — Caching, rate limiting, circuit breakers, backpressure, failover, and capacity math.
8. **Real-World System Design** — End-to-end interactive case studies (URL Shortener, WhatsApp, Instagram, YouTube, Netflix, Uber).

---

## Architectural Boundaries

ArchVerse enforces strict separation of concerns across seven subsystems following the principle **REUSE > ADAPT > REFERENCE > BUILD**:

| Subsystem | Responsibility | Status |
| --- | --- | --- |
| **Curriculum Engine** | Domains, tracks, prerequisite DAG, HLD/LLD progression | Phase 1.1 domain schema (`Phase 7` full tracks) |
| **Simulation Engine** | Deterministic state, packet trajectories, queues, latency, failure injection | **Implemented (`Phase 3–5`)** in `src/engine/simulation/` (zero Three.js / DOM) |
| **3D Visual Engine** | Single persistent `WebGLRenderer`, drafting grid, ink outlines, disposal | **Implemented (`Phase 2`)** in `src/engine/` |
| **Infrastructure Primitive Library** | 15 procedural 3D primitives, ports, conduits, explode & X-Ray inspection | **Implemented (`Phase 4`)** in `src/engine/primitives/` |
| **Interaction Engine** | Orbit/zoom, focus flights, presets, picking, inspector & timeline sync | **Implemented (`Phase 2–5`)** in `viewport/` & `InspectionPanel` |
| **Lesson Content Engine** | Typed `LessonDefinition` + Zod schema, 11 chapters, quizzes, comparisons | **Implemented (`Phase 5`)** in `src/engine/lessons/` & `LessonPlayer` |
| **Automated QA Engine** | Vitest determinism/schema/perf + Playwright WebGL/visual checks | **Implemented (`Phase 1.1–5`)** |

---

## Technology Stack

- **Framework:** Next.js `16.4.6` (App Router) + React `19.3.1` + TypeScript `7.0.2` (`strict: true`)
- **Styling:** Tailwind CSS `4.3.5`
- **3D Rendering:** Plain Three.js `0.187.0` (single persistent `WebGLRenderer`)
- **State & Schemas:** Zustand `5.1.0` + Zod `4.6.7`
- **Testing & QA:** Vitest `5.1.2` + Playwright `1.65.1`
- **Target Deployment:** Vercel

---

## Running & Testing Locally

```bash
npm install
npm run dev          # Start local Next.js dev server
npm run typecheck    # Strict TypeScript check (tsc --noEmit)
npm test             # Run Vitest unit, determinism & benchmark suite
npm run build        # Production build (next build --webpack)
npm run test:e2e     # Run Playwright Chromium WebGL, simulation & responsive E2E suite
```

---

## Current Repository Structure

```text
archverse/
├── docs/
│   ├── PRODUCT_VISION.md
│   ├── ARCHITECTURE.md
│   ├── REUSE_AUDIT.md
│   ├── ROADMAP.md
│   ├── TECHNOLOGY_DECISIONS.md
│   ├── PHASE_2_*.md
│   ├── research/
│   │   └── PHASE_4_SKILL_REUSE_AUDIT.md
│   └── phases/
│       ├── PHASE_3_SIMULATION_ENGINE.md
│       ├── PHASE_3_COMPLETION_REPORT.md
│       ├── PHASE_4_INFRASTRUCTURE_PRIMITIVE_LIBRARY.md
│       ├── PHASE_4_COMPLETION_REPORT.md
│       ├── PHASE_5_DISTRIBUTED_SYSTEM_REQUEST_JOURNEY.md
│       └── PHASE_5_COMPLETION_REPORT.md
├── src/
│   ├── app/                      # Next.js App Router pages (/, /lesson) & global drafting-sheet CSS
│   ├── components/
│   │   ├── shell/                # DraftingHeader, TimelineTransport, ExplanationPanel, LessonPlayer, TelemetryRail, InspectionPanel
│   │   └── viewport/             # PersistentViewportHost, ViewportToolbar, ViewportFallback
│   ├── engine/                   # Canonical engine root
│   │   ├── camera/               # CameraManager (OrbitControls, flyToVantage) & blueprint presets
│   │   ├── core/                 # PersistentRenderer, SceneManager, ResourceManager, engineTypes
│   │   ├── geometry/             # DraftingGrid, XYZ triad, engineering primitive helpers
│   │   ├── lessons/              # Phase 5 declarative LessonDefinition, Zod schema, Request Journey & controller
│   │   ├── materials/            # InkMaterialLibrary, BackSide outline shader, DraftingLighting
│   │   ├── primitives/           # Phase 4 primitive catalog, ports, connectivity, explode, X-Ray
│   │   ├── scenes/               # DraftingScene, DemonstrationScene, distributedWebPlatformScene, requestJourneyScene
│   │   ├── simulation/           # Pure TS deterministic simulation engine (Phase 3–5)
│   │   └── viewport/             # ViewportController, simulationAdapter, interactionPicker, annotationProjector
│   ├── engines/                  # Legacy Phase 1.1 contracts (shellSchema, viewportContract)
│   └── state/                    # Zustand workspace store (shell, inspection & lesson state)
├── tests/
│   ├── helpers/                  # MIT-adapted geometryAudit quality helper
│   ├── unit/                     # Vitest shell, camera, primitives, lessons, determinism & perf tests
│   └── e2e/                      # Playwright responsive shell, WebGL QA, Phase 3–5 visual E2E
├── THIRD_PARTY_NOTICES.md        # Consolidated OSS license notices & quarantined GPL/CC-BY log
└── README.md
```

---

## Documentation Index

- [Product Vision](docs/PRODUCT_VISION.md) — Product identity, target audience, learning domains, and engineering-sheet visual language.
- [Architecture](docs/ARCHITECTURE.md) — Subsystem boundaries, deterministic simulation model, HLD-to-LLD navigation, and WebGL lifecycle.
- [Open-Source Reuse Audit](docs/REUSE_AUDIT.md) — Phase 0 and Phase 4 evaluations of inspiration repositories, reusable libraries, and custom build scope.
- [Phase 4 Skill Reuse Audit](docs/research/PHASE_4_SKILL_REUSE_AUDIT.md) — Detailed evaluation and license quarantine report across 5 audited Three.js skill repos.
- [Roadmap](docs/ROADMAP.md) — Phased execution plan from Phase 0 through Phase 9 production rollout.
- [Technology Decisions](docs/TECHNOLOGY_DECISIONS.md) — Architectural Decision Records (ADRs) and technical tradeoffs.
- [Phase 2 Architecture](docs/PHASE_2_ARCHITECTURE.md) & [Phase 2 Test Report](docs/PHASE_2_TEST_REPORT.md) — Visual engine design and QA report.
- [Phase 3 Simulation Engine](docs/phases/PHASE_3_SIMULATION_ENGINE.md) & [Phase 3 Completion Report](docs/phases/PHASE_3_COMPLETION_REPORT.md) — Deterministic simulation architecture and sign-off report.
- [Phase 4 Infrastructure Primitive Library](docs/phases/PHASE_4_INFRASTRUCTURE_PRIMITIVE_LIBRARY.md) & [Phase 4 Completion Report](docs/phases/PHASE_4_COMPLETION_REPORT.md) — Procedural primitive architecture, OSS adoption, QA benchmarks, and sign-off report.
- [Phase 5 Request Journey](docs/phases/PHASE_5_DISTRIBUTED_SYSTEM_REQUEST_JOURNEY.md) & [Phase 5 Completion Report](docs/phases/PHASE_5_COMPLETION_REPORT.md) — First complete interactive HLD lesson architecture, experiments, verification, and sign-off report.
- [Third-Party Notices](THIRD_PARTY_NOTICES.md) — Consolidated MIT/Apache/CC0 attributions and GPL-3.0/CC-BY quarantine ledger.
