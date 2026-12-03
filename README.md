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
- **Phase 5 (First Interactive Learning Experience — *How a Request Travels Through a Distributed System*):** Complete.
- **Phase 6 (LLD Visualization Engine — HLD-to-LLD Interactive Drill-Down):** Complete.
- **Phase 7 (Learning Platform and Curriculum):** Complete.
- **Phase 8 (AI Content Factory & Studio):** Complete.
- **Phase 9 (Production Readiness, Hardening & Launch Preparation):** Complete.
  - Persistent Node.js 24 (`output: "standalone"`) container & PaaS architecture (`Dockerfile`, `docker-compose.yml`, `Caddyfile`, `fly.toml`, `.github/workflows/ci.yml`), SQLite Migration `3`, atomic `VACUUM INTO` backup/verify/restore CLI (`scripts/db-backup-restore.mjs`), Studio role promotion CLI (`scripts/promote-studio-role.mjs`), and `src/instrumentation.ts` startup orphan recovery + graceful `SIGTERM`/`SIGINT` WAL checkpointing.
  - Security & AI reliability hardening: WebGL-compatible CSP & security headers, proxy-aware sliding-window rate limiting (`429`), bounded `256 KiB` JSON bodies (`413`), strict 32-char session secret enforcement, atomic factory quotas/idempotency, `AbortController` cancellation/timeouts, prompt-injection fencing, `/api/health` & `/api/ready` probes, and deep-redacting structured JSON logging.
- **Phase 10 (Visual Experience & Learning UX Transformation):** Complete *(uncommitted working tree on `main`; Independent Principal Review verdict: PASS WITH MINOR POLISH NOTES)*.
  - Transformed ArchVerse into a **Premium Interactive Engineering Atlas**: upgraded materials/outlines (`brushedAlloy`, `anodizedSlate`, `copperBus`, `USE_INSTANCING` outline shader, calibrated 3-point rig), open-bay procedural hardware assemblies across all 15 infrastructure primitives merged with `joinGeometries` (`413` HLD draw calls `<= 416`), translucent tier zone plates, oriented dart/capsule telemetry packets, 2-column margin callouts + reversible `SelectionFocusController`, consolidated `44px` `DraftingHeader` + authoritative `ViewportToolbar`, `Instrument Serif` + `Geist` + `Geist Mono` typography, and synchronized A–J `StructuredLearningGuide` datasheets.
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
| **Curriculum, Assessment & Auth Platform** | 5 learning paths, prerequisite DAG, multi-format grading, SQLite (`node:sqlite`) persistence, `scrypt` + HMAC sessions, `/learn` + `/dashboard` | **Implemented (`Phase 7`)** in `src/engine/learning/`, `src/server/learning/`, `src/components/learning/` & `src/app/` |
| **Simulation Engine** | Deterministic state, packet trajectories, queues, latency, failure injection | **Implemented (`Phase 3–5`)** in `src/engine/simulation/` (zero Three.js / DOM) |
| **3D Visual Engine** | Single persistent `WebGLRenderer`, drafting grid, ink outlines, disposal | **Implemented (`Phase 2`)** in `src/engine/` |
| **Infrastructure Primitive Library** | 15 procedural 3D primitives, ports, conduits, explode & X-Ray inspection | **Implemented (`Phase 4`)** in `src/engine/primitives/` |
| **Interaction & LLD Drill-Down Engine** | Orbit/zoom, focus flights, HLD<->LLD navigation stack, picking, dependency highlight & inspector | **Implemented (`Phase 2–6`)** in `viewport/`, `lld/`, `LldNavigationBar`, `LldContextPanel` & `InspectionPanel` |
| **Lesson & LLD Content Engine** | Typed `LessonDefinition` + `LLDBlueprint` Zod schemas, 11 HLD chapters, 8 LLD blueprints, quizzes | **Implemented (`Phase 5–6`)** in `src/engine/lessons/` & `src/engine/lld/` |
| **Automated QA Engine** | Vitest determinism/schema/perf + Playwright WebGL/visual checks | **Implemented (`Phase 1.1–6`)** |

---

## Technology Stack

- **Framework:** Next.js `16.4.6` (App Router) + React `19.3.1` + TypeScript `7.0.2` (`strict: true`)
- **Styling:** Tailwind CSS `4.3.5`
- **3D Rendering:** Plain Three.js `0.187.0` (single persistent `WebGLRenderer`)
- **State & Schemas:** Zustand `5.1.0` + Zod `4.6.7`
- **Persistence & Auth:** Dual database adapter (`src/server/database/`) supporting **Neon PostgreSQL** (`postgres` Postgres.js) for Vercel Serverless and built-in **Node SQLite** (`node:sqlite` WAL mode) for local dev/single-node containers, versioned migrations (`001`–`004`), and `node:crypto` (`scrypt` + HMAC-SHA256 `HttpOnly` signed cookies)
- **Testing & QA:** Vitest `5.1.2` (SQLite + `@electric-sql/pglite` PostgreSQL integration) + Playwright `1.65.1`
- **Target Deployment:** Vercel Serverless + Neon PostgreSQL (`$0/mo` prototype) with standalone background worker (`npm run factory:worker`), or persistent Node.js 24 (`output: "standalone"`) Docker Compose / Fly.io container.

---

## Running & Testing Locally

```bash
npm install
npm run dev          # Start local Next.js dev server
npm run typecheck    # Strict TypeScript check (tsc --noEmit)
npm test             # Run Vitest unit, determinism & benchmark suite
npm run build        # Production build (next build --webpack)
npm run test:e2e     # Run Playwright Chromium WebGL, simulation & responsive E2E suite
npm run db:migrate   # Apply or inspect SQLite / PostgreSQL schema migrations (001-004)
npm run factory:worker # Run standalone AI Content Factory background worker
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
│   │   ├── PHASE_4_SKILL_REUSE_AUDIT.md
│   │   ├── PHASE_7_REUSE_AUDIT.md
│   │   └── PHASE_8_REUSE_AUDIT.md
│   └── phases/
│       ├── PHASE_3_SIMULATION_ENGINE.md
│       ├── PHASE_3_COMPLETION_REPORT.md
│       ├── PHASE_4_INFRASTRUCTURE_PRIMITIVE_LIBRARY.md
│       ├── PHASE_4_COMPLETION_REPORT.md
│       ├── PHASE_5_DISTRIBUTED_SYSTEM_REQUEST_JOURNEY.md
│       ├── PHASE_5_COMPLETION_REPORT.md
│       ├── PHASE_6_LLD_VISUALIZATION_ENGINE.md
│       ├── PHASE_6_COMPLETION_REPORT.md
│       ├── PHASE_7_LEARNING_PLATFORM_AND_CURRICULUM.md
│       ├── PHASE_7_COMPLETION_REPORT.md
│       ├── PHASE_8_AI_CONTENT_FACTORY.md
│       └── PHASE_8_COMPLETION_REPORT.md
├── src/
│   ├── app/                      # Next.js App Router pages (/, /lesson, /learn/**, /dashboard, /account, /login, /register, /studio) & /api/** routes
│   ├── components/
│   │   ├── factory/              # Phase 8 Content Studio UI (ContentStudioView, StudioBriefForm, StagePipelinePanel, ArtifactReviewTabs, factoryApi)
│   │   ├── learning/             # PathDiscoveryView, PathDetailView, CourseDetailView, LessonDetailView, DashboardView, AssessmentRunner, AuthFormView, AccountView, LessonPersistenceSync
│   │   ├── lld/                  # LldNavigationBar, LldContextPanel
│   │   ├── shell/                # DraftingHeader, TimelineTransport, ExplanationPanel, LessonPlayer, TelemetryRail, InspectionPanel
│   │   └── viewport/             # PersistentViewportHost, ViewportToolbar, ViewportFallback
│   ├── engine/                   # Canonical engine root
│   │   ├── camera/               # CameraManager (OrbitControls, flyToVantage) & blueprint presets
│   │   ├── core/                 # PersistentRenderer, SceneManager, ResourceManager, engineTypes
│   │   ├── factory/              # Phase 8 pure-TS factory contracts, port catalog, auto-layout, sanitizer, headless sim verifier, validator & runtimeRegistry
│   │   ├── geometry/             # DraftingGrid, XYZ triad, engineering primitive helpers
│   │   ├── learning/             # Phase 7 curriculum DAG, assessments, derived progress & answer-key isolation
│   │   ├── lessons/              # Phase 5 declarative LessonDefinition, Zod schema, Request Journey & controller
│   │   ├── lld/                  # Phase 6 declarative LLD blueprints, navigation stack, simulation projection & 3D scene builder
│   │   ├── materials/            # InkMaterialLibrary, BackSide outline shader, DraftingLighting
│   │   ├── primitives/           # Phase 4 primitive catalog, ports, connectivity, instanced ports, explode, X-Ray
│   │   ├── scenes/               # DraftingScene, DemonstrationScene, distributedWebPlatformScene, requestJourneyScene, generatedHldScene
│   │   ├── simulation/           # Pure TS deterministic simulation engine (Phase 3–5)
│   │   └── viewport/             # ViewportController, simulationAdapter, interactionPicker, annotationProjector
│   ├── engines/                  # Legacy Phase 1.1 contracts (shellSchema, viewportContract)
│   ├── server/
│   │   ├── factory/              # Phase 8 AI providers, structured output, generators, pipeline, SQLite factory repository & catalog bridge
│   │   └── learning/             # Node built-in SQLite DB, migrations (1–2), scrypt/HMAC auth, repository & service layer
│   └── state/                    # Zustand workspace store (shell, inspection, lesson, curriculum & LLD state)
├── tests/
│   ├── helpers/                  # MIT-adapted geometryAudit quality helper
│   ├── unit/                     # Vitest shell, camera, primitives, lessons, LLD, Phase 7 & Phase 8 domain/provider/pipeline/RBAC/perf tests
│   └── e2e/                      # Playwright responsive shell, WebGL QA, Phase 3–8 visual & Content Studio E2E
├── THIRD_PARTY_NOTICES.md        # Consolidated OSS license notices & quarantined GPL/CC-BY log
└── README.md
```

---

## Documentation Index

- [Product Vision](docs/PRODUCT_VISION.md) — Product identity, target audience, learning domains, and engineering-sheet visual language.
- [Architecture](docs/ARCHITECTURE.md) — Subsystem boundaries, deterministic simulation model, HLD-to-LLD navigation, and WebGL lifecycle.
- [Open-Source Reuse Audit](docs/REUSE_AUDIT.md) — Phase 0 and Phase 4 evaluations of inspiration repositories, reusable libraries, and custom build scope.
- [Phase 4 Skill Reuse Audit](docs/research/PHASE_4_SKILL_REUSE_AUDIT.md) — Detailed evaluation and license quarantine report across 5 audited Three.js skill repos.
- [Phase 7 Reuse & Architecture Audit](docs/research/PHASE_7_REUSE_AUDIT.md) — Built-in `node:sqlite`, `node:crypto` auth, and PostgreSQL migration path audit.
- [Phase 8 Reuse & Architecture Audit](docs/research/PHASE_8_REUSE_AUDIT.md) — Zero-dependency AI provider, OpenAPI schema, spatial auto-layout, and RBAC reuse audit.
- [Roadmap](docs/ROADMAP.md) — Phased execution plan from Phase 0 through Phase 9 production rollout.
- [Technology Decisions](docs/TECHNOLOGY_DECISIONS.md) — Architectural Decision Records (ADRs) and technical tradeoffs.
- [Phase 2 Architecture](docs/PHASE_2_ARCHITECTURE.md) & [Phase 2 Test Report](docs/PHASE_2_TEST_REPORT.md) — Visual engine design and QA report.
- [Phase 3 Simulation Engine](docs/phases/PHASE_3_SIMULATION_ENGINE.md) & [Phase 3 Completion Report](docs/phases/PHASE_3_COMPLETION_REPORT.md) — Deterministic simulation architecture and sign-off report.
- [Phase 4 Infrastructure Primitive Library](docs/phases/PHASE_4_INFRASTRUCTURE_PRIMITIVE_LIBRARY.md) & [Phase 4 Completion Report](docs/phases/PHASE_4_COMPLETION_REPORT.md) — Procedural primitive architecture, OSS adoption, QA benchmarks, and sign-off report.
- [Phase 5 Request Journey](docs/phases/PHASE_5_DISTRIBUTED_SYSTEM_REQUEST_JOURNEY.md) & [Phase 5 Completion Report](docs/phases/PHASE_5_COMPLETION_REPORT.md) — First complete interactive HLD lesson architecture, experiments, verification, and sign-off report.
- [Phase 6 LLD Visualization Engine](docs/phases/PHASE_6_LLD_VISUALIZATION_ENGINE.md) & [Phase 6 Completion Report](docs/phases/PHASE_6_COMPLETION_REPORT.md) — Declarative HLD-to-LLD drill-down engine, 8 blueprints, draw-call batching, and verification report.
- [Phase 7 Learning Platform and Curriculum](docs/phases/PHASE_7_LEARNING_PLATFORM_AND_CURRICULUM.md) & [Phase 7 Completion Report](docs/phases/PHASE_7_COMPLETION_REPORT.md) — Curriculum DAG, assessments, SQLite persistence, auth sessions, dashboard, and verification report.
- [Phase 8 AI Content Factory](docs/phases/PHASE_8_AI_CONTENT_FACTORY.md) & [Phase 8 Completion Report](docs/phases/PHASE_8_COMPLETION_REPORT.md) — Provider-independent 11-stage generation pipeline, validation/simulation gates, Content Studio `/studio`, RBAC, immutable versioning & rollback, and final verification report.
- [Phase 9 Production Architecture Audit](docs/research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md), [Phase 9 Production Readiness](docs/phases/PHASE_9_PRODUCTION_READINESS.md) & [Phase 9 Completion Report](docs/phases/PHASE_9_COMPLETION_REPORT.md) — Deployment model selection, security/AI/observability hardening, CI/CD, and release readiness report.
- [Phase 10 Visual Reuse Audit](docs/research/ARCHVERSE_VISUAL_REUSE_AUDIT.md), [Visual Design System](docs/design/ARCHVERSE_VISUAL_DESIGN_SYSTEM.md), [3D Modeling Guidelines](docs/design/ARCHVERSE_3D_MODELING_GUIDELINES.md), [Learning Experience Spec](docs/design/ARCHVERSE_LEARNING_EXPERIENCE.md), [Phase 10 Transformation](docs/phases/PHASE_10_VISUAL_EXPERIENCE_TRANSFORMATION.md) & [Phase 10 Completion Report](docs/phases/PHASE_10_COMPLETION_REPORT.md) — Engineering Atlas aesthetic, 15 open-bay 3D infrastructure silhouettes, draw-call batching, A–J learning datasheets, multi-viewport QA, and Principal Review report.
- Deployment & Neon/Vercel Migration Guides: [Database Architecture](docs/deployment/DATABASE_ARCHITECTURE.md), [PostgreSQL Migration Guide](docs/deployment/POSTGRESQL_MIGRATION_GUIDE.md), [Vercel + Neon Deployment Guide](docs/deployment/VERCEL_NEON_DEPLOYMENT_GUIDE.md), [Background Worker Guide](docs/deployment/BACKGROUND_WORKER_GUIDE.md), [Free-Tier Cost Analysis](docs/deployment/FREE_TIER_COST_ANALYSIS.md), [Security Review](docs/deployment/SECURITY_REVIEW.md), [Rollback & Recovery](docs/deployment/ROLLBACK_AND_RECOVERY.md).
- Operations Runbooks: [Deployment Guide](docs/operations/DEPLOYMENT_GUIDE.md), [Environment Configuration](docs/operations/ENVIRONMENT_CONFIGURATION.md), [Database Backup & Restore](docs/operations/DATABASE_BACKUP_RESTORE.md), [Incident Response](docs/operations/INCIDENT_RESPONSE.md), [Release Checklist](docs/operations/RELEASE_CHECKLIST.md), [Rollback Guide](docs/operations/ROLLBACK_GUIDE.md).
- [Third-Party Notices](THIRD_PARTY_NOTICES.md) — Consolidated MIT/Apache/CC0 attributions and GPL-3.0/CC-BY quarantine ledger.
