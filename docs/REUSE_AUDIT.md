# ArchVerse — Phase 0 Open-Source Reuse Audit

**Guiding Principle:** `REUSE > ADAPT > REFERENCE > BUILD`

> **Audit Scope & Verification Honesty:** This Phase 0 audit was performed prior to Phase 1 repository scaffolding (`F:\G_ANTI_GRAVITY_WORKSPACE\ArchVerse` currently contains no source code or `package.json`). External inspiration repositories and ecosystem packages were audited via public documentation and metadata. Exact package version compatibility, bundle sizes, and source-level adaptation details will be verified upon Phase 1 dependency installation.

---

## 1. Primary Inspiration Audit

### 1.1 `Moh4696/inkworks-skill`
- **Repository:** `https://github.com/Moh4696/inkworks-skill`
- **License:** MIT License (with Three.js under MIT).
- **What It Provides:** An AI agent skill that generates standalone, self-contained HTML/Three.js interactive "how-it-works" engineering pages.
- **Verified Architectural Patterns:**
  - White engineering drawing-sheet backdrop with light grey procedural Three.js parts and crisp ink outlines.
  - Numbered drafting balloons and technical labels.
  - Closed-form kinematics driven by a single timeline driver parameter, supporting smooth pause, phase stepping, speed control, and scrubbing.
- **Decision:** **REFERENCE & ADAPT.**
  - *Why not reuse verbatim:* It is an agent skill generating standalone single-file HTML pages for mechanical mechanisms rather than a modular Next.js/TypeScript software architecture learning platform.
  - *What we adapt:* Its visual drafting-sheet palette, ink-outline rendering approach, balloon annotation ergonomics, and single-driver deterministic timeline philosophy.

### 1.2 `Moh4696/open-3d-skills`
- **Repository:** `https://github.com/Moh4696/open-3d-skills`
- **License:** MIT License.
- **What It Provides:** A collection of modular 3D web agent skills covering code-built Three.js scenes, scroll-scrubbed sequences, cursor rigs, **exploded views**, browser compatibility verification, and **60 FPS automated QA recording**.
- **Decision:** **REFERENCE & ADAPT.**
  - *Why not reuse verbatim:* Packaged as prompt/skill workflows for coding agents rather than an npm runtime library.
  - *What we adapt:* Exploded-view component decomposition conventions (`restPosition` + directional `explodedOffset`) and Playwright-based automated browser/FPS QA checks for Phase 2 and Phase 8.

### 1.3 `designed-to-scale.vercel.app`
- **Reference URL:** `https://designed-to-scale.vercel.app/#/hld-lld/1`
- **What It Provides:** An interactive web platform teaching system design through animated step-by-step diagrams across Foundations, Data/Storage, Communication/Reliability, and HLD+LLD real-world case studies.
- **Decision:** **REFERENCE ONLY.**
  - *Rationale:* Serves as a pedagogical and curriculum benchmark (progressive scaling narrative, HLD/LLD pairing, real-world system scope). ArchVerse differentiates via true 3D procedural blueprints, exploded/X-ray inspection, deterministic bidirectional scrubbing, live metrics, and interactive failure injection.

---

## 2. Direct Open-Source Reuse Stack (Dependencies)

| Capability | Candidate Package | License | Decision | Rationale |
| --- | --- | --- | --- | --- |
| **3D Graphics & Math** | `three` (+ `@types/three`) | MIT | **REUSE** | Industry-standard WebGL engine with `OrbitControls`, `EdgesGeometry`, `InstancedMesh`, `Raycaster`, and direct GPU resource disposal. |
| **Web App Framework** | `next` (App Router), `react`, `react-dom` | MIT | **REUSE** | Specified platform target; strong static/hybrid routing, Vercel deployment, clean client-island isolation for the WebGL canvas. |
| **Language & Types** | `typescript` | Apache-2.0 | **REUSE** | Essential for strict simulation contracts, blueprint schemas, and zero-Three.js engine isolation. |
| **UI Styling** | `tailwindcss` | MIT | **REUSE** | Rapid, consistent implementation of the drafting-sheet typography, grids, borders, and inspector panels. |
| **UI State Store** | `zustand` | MIT | **REUSE** | Minimal boilerplate, supports transient subscriptions outside React renders so 60 FPS canvas loops stay decoupled from React. |
| **Schema Validation** | `zod` | MIT | **REUSE** | Validates declarative lesson JSON/TS schemas and Phase 8 automated content pipelines at build and runtime. |
| **Icons** | `lucide-react` | ISC | **REUSE** | Crisp, thin-stroke vector icons that match technical drafting aesthetics. |
| **Unit & Invariant Tests** | `vitest` | MIT | **REUSE** | Fast TypeScript test runner for pure Simulation Engine determinism, math invariants, and schema validation. |
| **E2E & Visual QA** | `@playwright/test` | Apache-2.0 | **REUSE** | Headless/headed Chromium verification of WebGL rendering, console cleanliness, layout occlusion, and frame pacing. |

---

## 3. Evaluated Alternatives & Deferred Candidates

| Candidate | Category | Decision | Rationale |
| --- | --- | --- | --- |
| `@react-three/fiber` & `@react-three/drei` | React Three.js wrapper | **DO NOT USE (for Core Engine)** | React reconciler overhead and implicit mount/unmount lifecycles complicate maintaining a single persistent `WebGLRenderer`, strict deterministic scrubbing, and explicit disposal across Next.js routes. Plain Three.js matches our engineering principles. |
| `elkjs` / `dagre` | Automated Graph Layout | **DEFER (Phase 7/8)** | Phases 1–6 benefit from curated, drafting-quality blueprint coordinates. Evaluate `elkjs` (EPL-2.0) in Phase 8 if automated lesson generation needs auto-routing for arbitrary topologies. |
| `cannon-es` / `@dimforge/rapier3d` | Physics Engine | **DO NOT USE** | Distributed systems simulations require deterministic queueing, latency, and packet trajectory math—not rigid-body collision physics. |
| `three-stdlib` / `three/examples/jsm` | Three.js Controls & Line2 | **REUSE (Built-in `three/examples/jsm`)** | Prefer `three/examples/jsm` (`OrbitControls`, `Line2`/`LineSegments2`) shipped directly with `three` to avoid version-skew across third-party wrappers. |
| `mermaid` / `reactflow` | 2D Diagramming | **DO NOT USE for Core Canvas** | Core learning canvas is 3D procedural blueprints. (Markdown docs use Mermaid for architecture diagrams only.) |

---

## 4. Custom Engineering Scope (What Must Be Built)

Following `REUSE > ADAPT > REFERENCE > BUILD`, custom engineering effort is focused strictly on ArchVerse's core intellectual property:

1. **Deterministic System Simulation Engine (`src/engines/simulation`):** Pure TS discrete-tick + keyframe snapshot simulator supporting packet flows, queue depths, latency attribution, backpressure, and failure injection with bit-identical backward/forward scrubbing.
2. **Engineering Visual Engine (`src/engines/visual`):** Plain Three.js drafting-sheet renderer combining persistent `WebGLRenderer`, ink-edge outline pipelines, exploded-view & X-ray transitions, pooled packet flows, and `DisposalRegistry`.
3. **Infrastructure Primitive Library (`src/primitives`):** Parameterized, ink-outlined 3D architectural components (Load Balancers, Caches, Queues, Sharded DBs, Rate Limiters, etc.) with attachment ports and internal exploded sub-assemblies.
4. **Synchronized Lesson & HLD-LLD Content Engine (`src/engines/content`, `src/lessons`):** Declarative blueprint format binding 3D topology, simulation scenarios, drafting balloons, synchronized step commentary, and HLD ↔ LLD drill-down links.

---

## 5. Verification Checklist for Phase 1 Kickoff

Before finalizing dependency lockfiles in Phase 1:
- [ ] Verify installed Node.js, package manager (`pnpm` / `npm`), and TypeScript versions in the local environment.
- [ ] Confirm `three` (`three/examples/jsm/controls/OrbitControls` and `Line2`) tree-shaking and Next.js App Router client-boundary bundling.
- [ ] Confirm Playwright WebGL software/hardware rendering flags in CI / local Windows environment.

---

## 6. Phase 4 Reuse & Skill Adoption

For Phase 4 (Infrastructure Primitive Library, Network Conduits, Exploded-View & X-Ray Inspection, and Automated Geometry QA), a source-level audit of 5 external 3D/Three.js skill repositories (`awesome-3d-skills`, `open-3d-skills`, `threejs-architecture-effects`, `threejs-skills`, and `Threejs-Awesome-Graphics-Agent-Skills`) was completed against `three@0.187.0` and ArchVerse's plain-Three.js `WebGLRenderer` architecture.

See the full 10-field per-candidate audit, `three@0.187.0` compatibility caveats, and attribution requirements in [`docs/research/PHASE_4_SKILL_REUSE_AUDIT.md`](./research/PHASE_4_SKILL_REUSE_AUDIT.md).

### Summary of Phase 4 Decisions

- **REUSED (Development-Aid Agent Instructions Only — Zero Runtime Imports):**
  - `CloudAI-X/threejs-skills` (MIT, targets `r186`): Core WebGL skills (`fundamentals`, `geometry`, `materials`, `shaders`, `interaction`, `performance`, `lighting`, `textures`, `animation`) used as `three@0.186`/`0.187` API guardrails (`PCFShadowMap`, `Timer`, `Line2`, `ShaderMaterial` ES 3.00 chunks, `InstancedMesh` shader/bounds rules, `Raycaster` layers, non-recursive disposal).
  - `scottstts/Threejs-Awesome-Graphics-Agent-Skills` (`threejs-procedural-geometry` `SKILL.md` + `geometry-craft-workflow.md` + `geometry-quality-gates.md`, MIT): Semantic dimension contracts, bevel hierarchy, join floors, crease rules, and `FrontSide` inspection workflow.
- **ADAPTED (Typed Runtime TypeScript & Automated QA):**
  - `Moh4696/open-3d-skills` (MIT): `Exploder` (`ExplodeController`), `Xray` (`XrayController` with per-primitive cloned shell materials), `Picker` (opacity-filtered raycasting into `InteractionPicker`), `Kit`/`sweep`/`lathe`/`place` procedural builders, and `site-check` Playwright WebGL resource-leak/blank-canvas probe patterns.
  - `lhlGitHub/threejs-architecture-effects` (MIT): `HeritageBuilder` geometry-cache + per-material batching pattern (`mergeGeometries` within `PrimitiveInternalPart` sub-assemblies).
  - `scottstts/Threejs-Awesome-Graphics-Agent-Skills` (`geometry-quality-kit/` subset only — MIT): `geometry-audit.js`, `mesh-topology-audit.js`, and `geometry-contract.js` ported to a Vitest QA helper (`tests/helpers/geometryAudit.ts`) to catch z-fighting, bad normals, degenerate triangles, and clashes across all 15 primitives.
- **REFERENCE ONLY:**
  - `awesome-3d-skills` (CC0 1.0 catalog), `open-3d-skills` `Section` clipping plane (`THREE.Plane`) & already-ported `Labels`, `threejs-architecture-effects` `construction-principles.md` / `verification.md` / `PagodaThreeScene.tsx` demand-render & static-shadow throttling notes, `threejs-skills` (`postprocessing`, `loaders`, `asset-pipeline`), and MIT `Threejs-Awesome-Graphics-Agent-Skills` architecture/animation/camera/validation docs.
- **REJECTED:**
  - **Hard License Block:** `GPL-3.0-only` examples (`wet-puddle-rain`, `deformable-sand`, `simulated-tearable-denim`) and `CC-BY-4.0` dev asset (`sculpture.glb`) in `Threejs-Awesome-Graphics-Agent-Skills`.
  - **Architectural / Domain Mismatch:** `threejs-react-three-fiber` (no R3F migration), `three/webgpu` / TSL / `RenderPipeline` / `GTAO` / `UnrealBloomPass` / VFX / ocean / weather stacks, `threejs-architecture-effects` Vite scaffolding & heritage pagoda/PBR textures, and `open-3d-skills` video/AI-media skills (`render-reel`, `frame-capture`, `scroll-film`, `motion-assets`, `alpha-cutout`, `cursor-rig`).

---

## 7. Phase 7 Learning Platform, Persistence & Auth Reuse Audit

For Phase 7 (Multi-Domain Curriculum, Assessments, Server Persistence, Authentication, and Learner Dashboard), candidates across SQLite drivers, serverless DB SDKs, auth libraries, DAG helpers, and existing Phase 1–6 modules were audited with zero paid dependencies or native Windows build friction.

See the full decision matrix and rationale in [`docs/research/PHASE_7_REUSE_AUDIT.md`](./research/PHASE_7_REUSE_AUDIT.md).

- **REUSE:** Existing `zod@4.6.7`, `tailwindcss@4.3.5`, `LEARNING_DOMAINS`, `REQUEST_JOURNEY_LESSON`, `LLD_BLUEPRINT_CATALOGUE`, `lldNavigation.ts`, and `PersistentViewportHost.tsx`.
- **ADAPT:** Built-in `Node v24.14.1` `node:sqlite` (`DatabaseSync` + `WAL` + `schema_migrations`, `serverExternalPackages: ["node:sqlite"]`), built-in `node:crypto` (*Copenhagen Book* `scryptSync` + HMAC-SHA256 `HttpOnly` cookies + SQLite `sessions`), and Phase 6 DFS cycle detection for Curriculum DAG validation — **0 new npm packages**.
- **REFERENCE / REJECT:** Documented `postgres.js` + `drizzle-orm` as the clean PostgreSQL migration path for ephemeral serverless hosts; rejected `better-sqlite3` / `@libsql/client` (Windows native binary friction), `lucia` (deprecated), `next-auth@beta`, and `@dagrejs/graphlib`.

---

## 8. Phase 8 AI Content Factory & Studio Reuse Audit

For Phase 8 (AI Providers, Structured Output, Spatial Auto-Layout, Validation Gates, Studio Governance, and Immutable Publishing), candidates were evaluated under strict zero-paid-dependency and Windows compatibility constraints.

See [`docs/research/PHASE_8_REUSE_AUDIT.md`](./research/PHASE_8_REUSE_AUDIT.md) for the full decision breakdown.

- **REUSE:** Native `zod@4.6.7` (`z.toJSONSchema()`), existing `node:sqlite` (`schema_migrations`), `node:crypto` auth/hashing, `PrimitiveAssetCache` + `createInstancedPortMarkers`, `SimulationEngine`, `validateGeneratedBundle` reuse of Phase 5–7 schemas, and `stripAssessmentAnswers`.
- **BUILD / ADAPT:** Direct zero-dep `fetch` REST adapters (`MockProvider`, `OllamaProvider`, `OpenAICompatibleProvider`, `GeminiRestProvider`), deterministic tiered XZ layout (`autoLayout.ts`), pure port catalog (`primitivePortCatalog.ts`), XSS sanitizer (`sanitizer.ts`), and 11-stage resumable orchestrator (`pipeline.ts`) — **0 new npm packages**.
- **REJECT:** Heavy LLM vendor SDKs (`ai`, `@google/genai`, `openai`) and `elkjs` (deferred until free-form multi-cycle graph authoring is added, as tiered distributed architecture placement resolves all Phase 8 HLD topologies deterministically with zero collisions).

---

## 9. Phase 9 Production Readiness, Observability & Hosting Audit

For Phase 9 (Deployment Architecture, Database Backup/Restore, Security Hardening, Observability, and CI/CD), hosting candidates (`Fly.io`, `Self-Hosted Docker + Caddy`, `Railway`, `Render`, `Vercel`, `Cloudflare Workers`) and operational tooling were evaluated against `Node 24.14.1`, `Next.js 16.4.6`, and `node:sqlite`.

See [`docs/research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md`](./research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md) for the complete compatibility and cost matrix.

- **REUSE / ADAPT:** Built-in `node:sqlite` (`VACUUM INTO`, `PRAGMA integrity_check`, `PRAGMA foreign_key_check`), built-in `node:crypto` (`scryptSync`, `timingSafeEqual`, `sha256`), Next.js `output: "standalone"` + `headers()` + `src/instrumentation.ts`, official `node:24.14.1-slim` Docker image, `caddy:2-alpine` auto-TLS proxy, and GitHub Actions (`actions/checkout@v4`, `actions/setup-node@v4`) — **0 new runtime npm dependencies**.
- **REJECT (Current Single-Node SQLite Architecture):** Stateless ephemeral serverless hosts (`Vercel` without Postgres refactor, `Render` Free ephemeral disks, `Cloudflare Workers` where `node:sqlite` is an unimplemented stub), plus heavy SaaS APM/rate-limit dependencies (`@sentry/*`, `@upstash/*`) unnecessary for single-container production.
