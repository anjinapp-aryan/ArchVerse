# ArchVerse — Phase 9 Final Completion & Launch Readiness Report

## 1. Executive Summary

Phase 9 hardened **ArchVerse** (`system-design-archverse`) from a completed Phase 8 local application into a production-ready, observable, container-packaged, and disaster-recovery-verified interactive 3D system design learning platform and AI Content Factory.

All Phase 0–8 capabilities remain intact with zero regressions. Phase 9 added database Migration 3 indexes, atomic online SQLite `VACUUM INTO` backup/verify/restore tooling, startup/shutdown lifecycle orchestration (`src/instrumentation.ts`), WebGL-compatible HTTP security headers, proxy-aware sliding-window rate limiting, bounded request/response payloads, atomic AI Content Factory quotas/idempotency and cancellation/orphan recovery, structured secret-redacting logging, `/api/health` and `/api/ready` probes, multi-stage Docker + Caddy + Fly.io deployment templates, a GitHub Actions CI pipeline, and full operations documentation.

No paid services were created, no public deployment was triggered, and all changes remain uncommitted on branch `main` awaiting explicit user authorization to deploy.

---

## 2. Final Verdict

**PASS WITH LIMITATIONS**

- **Why not `PASS`:** Live public deployment (Fly.io / VPS Docker Compose) and live `docker build` / `docker compose config` execution were intentionally **not** run—public deployment awaits explicit user authorization per Phase 9 safety boundaries, and the local Windows sandbox environment lacks the `docker compose` CLI subcommand.
- **What IS verified after final code edits:** TypeScript strict check (`0` errors), all `27` Vitest test files (`180/180` tests), production `next build --webpack` (`35` routes, `output: "standalone"`), `npm audit --omit=dev` (`0` vulnerabilities), client bundle secret scan (`0` leaks), all `22/22` Playwright Chromium E2E specs (Phases 2–9 across `1440`/`1280`/`768`/`390`/`360`), visual screenshot inspection (`6` screenshots read directly), and an isolated end-to-end standalone server + backup/restore/role-promotion drill (`node .next/standalone/server.js`).

---

## 3. Actual Agents / Subagents Used and Contributions

| Agent / Session | Role | Verified Contributions |
| --- | --- | --- |
| **Prior Phase 9 Partial Session** | Architecture Auditor, Observability, Security, DB Backup & AI Reliability Baseline | Authored `docs/research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md`; built `src/server/observability/{env,logger,metrics,index}.ts`, `/api/health`, `/api/ready`, `src/server/security/{headers,rateLimiter,index}.ts`, `src/server/learning/backup.ts`, `scripts/db-backup-restore.mjs`, Migration `3` (`db.ts`), initial AI quotas/async `202`/orphan recovery/prompt delimiters, and 4 Phase 9 unit test suites. Left 1 TS error, 4 unit test failures, un-wired `next.config.ts`, no `instrumentation.ts`, no Docker/Fly/CI, and no operations docs. |
| **Lead Coordinator (Current Session)** | Baseline Audit, Runtime Wiring, Bug Fixes, Staging Drill, Remediation & Docs | Audited workspace; fixed TS error and all 4 failing unit tests (`phase9AiReliability.test.ts`, `generators.ts`, `vitest.config.mts`); wired `output: "standalone"` + `headers()` into `next.config.ts`; created `src/instrumentation.ts`, `scripts/promote-studio-role.mjs`, `.env.example`, `tests/e2e/phase9ProductionQA.spec.ts`; executed standalone staging + disaster-recovery drill; remediated all 7 High, 7 Medium, and 3 Low review findings; updated roadmap/ADRs/architecture/README and wrote all operations & Phase 9 docs. |
| **Agent `devops-engineer` (`ffd346b6`)** | DevOps & CI/CD Engineer | Created `.dockerignore`, multi-stage `Dockerfile`, `docker-compose.yml`, `Caddyfile`, `fly.toml`, and `.github/workflows/ci.yml`; validated TOML (`tomllib`) and YAML (`yaml.safe_load`) syntax and `db-backup-restore.mjs --help`. |
| **Agent `research` (`1bbffc7c`)** | Independent Principal Production Reviewer (Agent 10) | Audited deployment, DB, auth, security, AI factory, and observability read-only; identified **0 Critical**, **7 High**, **7 Medium**, and **5 Low** findings with exact `file:line` references. |

---

## 4. Production Architecture

- **Selected Model:** **Model A / Model C — Single-Instance Persistent Node.js 24 (`output: "standalone"`) Container with Attached Persistent Block Volume (`/data`)**.
- **Runtime:** `Node v24.14.1` running `node server.js` (`next@16.4.6`, `react@19.3.1`, `three@0.187.0`) behind TLS termination (Fly Edge or Caddy 2).
- **Client vs Server Separation:** All 3D WebGL scenes, HLD/LLD geometry, and `SimulationEngine` sweeps execute 100% client-side in the browser GPU/CPU (`three@0.187.0`). Server compute handles auth sessions, curriculum progress/grading, `/api/health`/`/api/ready`, and AI Content Factory orchestration.

---

## 5. Hosting Decision

Evaluated in [`docs/research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md`](../research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md):
- **Primary Self-Hosted Target (`REUSE / ADAPT`):** **Docker Compose + Caddy 2** (`docker-compose.yml`, `Caddyfile`) on a single Linux VPS or Always-Free ARM host (`$0–$6/mo`, zero vendor lock-in, optional co-located `ollama` container).
- **Primary PaaS Target (`ADAPT`):** **Fly.io** (`fly.toml`, `strategy = "immediate"`, single machine + `[mounts]` `/data` NVMe volume, `$5/mo` free allowance with CC).
- **Zero-CC Staging Alternative (`ADAPT`):** **Railway** (supports `/data` persistent volume up to 500 MB on Free tier after trial, subject to inactivity sleep).
- **Rejected for Current Single-Node SQLite Architecture:** **Render Free** (no persistent disk; wipes SQLite on spin-down), **Vercel** (ephemeral `/tmp` requires Postgres migration first; Hobby tier is strictly non-commercial), **Cloudflare Workers** (`node:sqlite` is a non-functional stub in `workerd`; Free tier caps at 10 ms CPU / 3 MiB bundle).

---

## 6. Database Decision

- **Preserved `node:sqlite` (`WAL` mode + `PRAGMA foreign_keys = ON` + `PRAGMA busy_timeout = 5000`)** mounted on a single persistent POSIX block volume (`/data/archverse-learning.db`).
- **Scaling Boundary Documented:** Sufficient for single-node deployments up to ~1,000–5,000 DAU. Horizontal multi-replica scaling (`replicas >= 2`) or ephemeral serverless adoption requires migrating `learningRepository.ts`, `auth.ts`, and `factoryRepository.ts` to async Managed PostgreSQL (`postgres.js` + `drizzle-orm` targeting Neon).

---

## 7. Persistence and Migration

- **Schema Migrations Verified (`src/server/learning/db.ts`):**
  1. `001_initial_learning_schema` (`learners`, `sessions`, `enrollments`, `lesson_progress`, `assessment_attempts`, `resume_state`)
  2. `002_phase8_ai_content_factory` (`learners.role`, `factory_jobs`, `factory_versions`, `factory_review_decisions`, `factory_published_content`, `factory_audit_logs`)
  3. `003_phase9_production_indexes_and_integrity` (5 composite indexes for session pruning, factory versions, published lesson lookups, audit logs, and assessment attempt history)
- **Lifecycle Hooks (`src/instrumentation.ts`):** Drains active background factory jobs (up to 4s grace) and executes `PRAGMA wal_checkpoint(TRUNCATE)` + `closeAllDatabases()` on `SIGTERM`/`SIGINT`/`exit`.

---

## 8. Authentication and Security Findings

- **Implemented & Verified Hardening:**
  - `scryptSync` (16-byte random salt, 64-byte key) + `timingSafeEqual` + constant-time dummy verification (`DUMMY_PASSWORD_HASH`).
  - `ARCHVERSE_REQUIRE_SESSION_SECRET=true` enforces `>= 32`-char secrets in both `auth.ts` (`500`) and `/api/ready` (`503`).
  - `ARCHVERSE_TRUST_PROXY=true` controls `Secure` cookies, Same-Origin CSRF checks, and IP extraction (`fly-client-ip` / `cf-connecting-ip` prioritized over `x-forwarded-for`).
  - Sliding-window LRU-evicting rate limiter (`429 RATE_LIMITED` + `Retry-After`) enforced on `/api/auth/{login,register,profile,logout}`, `/api/learning/{enroll,progress,assessments/[id]/submit}`, and all 7 `/api/factory/jobs/**` mutation routes.
  - Bounded `256 KiB` UTF-8 streaming JSON body enforcement (`413 PAYLOAD_TOO_LARGE`) in both `readJsonBody` and `readOptionalJsonBody`.
  - Next.js `headers()` (`next.config.ts`) emitting `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `X-DNS-Prefetch-Control: off`, WebGL-compatible `Content-Security-Policy`, and build-time `Strict-Transport-Security` (`ARCHVERSE_ENABLE_HSTS=true`).
  - `npm audit --omit=dev --audit-level=moderate`: **`0 vulnerabilities`**.
  - Client chunk secret scan: **`0` hits** for `STANDALONE_ASSESSMENTS`, `GEMINI_API_KEY`, `OPENAI_COMPAT_API_KEY`, or `ARCHVERSE_SESSION_SECRET`.
  - CLI role promotion (`scripts/promote-studio-role.mjs`) replaces persistent `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS` usage in production.

---

## 9. AI Content Factory Hardening

- **Atomic Quotas & Idempotency:** `createFactoryJob`, `prepareFactoryJobExecution`, and `prepareFactoryStageRegeneration` execute idempotency checks, concurrency caps (`ARCHVERSE_MAX_CONCURRENT_FACTORY_JOBS=2`), 24h per-user job caps (`ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER=20`), optional token caps (`ARCHVERSE_DAILY_FACTORY_TOKENS`), and `claimFactoryJobRunning` inside `BEGIN IMMEDIATE` transactions.
- **Async Execution, Cancellation & Orphan Recovery:** Supports `async: true` (`202 Accepted`) + polling, per-job `AbortController` propagation through `runWithStageTimeout` and `cancelFactoryJob` into `fetch()`, cooldown-throttled (`60s`) stale-job recovery (`recoverOrphanedFactoryJobsOnce`), bounded response streaming in `providers.ts`, `OllamaProvider` HTTP 400 JSON-mode fallback, `STATIC_LESSON_IDS` guard on `promoteVersionId` rollbacks, and `<untrusted_content_brief>` prompt-injection fencing.

---

## 10. Performance Measurements

*(All numbers directly observed from test and build outputs in this session)*:
- **Production Client JS Bundle (`.next/static/chunks/*.js`):** `61` JS files, **`2438.6 KB`** total; largest single chunk `348.3 KB` (Three.js).
- **Vitest Simulation Benchmarks (`tests/unit/phase5SceneAndPerf.test.ts` & `simulationPerformance.test.ts`):**
  - `nominal` (`720` evals): `avgPerEvalMs = 0.166 ms` (`cachedMs = 119.49 ms` vs `uncachedMs = 628.33 ms`, `719` hits / `1` miss).
  - `traffic-spike` (`720` evals): `avgPerEvalMs = 1.6452 ms` (`cachedMs = 1184.55 ms` vs `uncachedMs = 4510.33 ms`, `719` hits / `1` miss).
- **Playwright Real Chromium WebGL Baselines (`npm run test:e2e`):**
  - `demo-distributed-web-platform`: `353` draw calls, `15,822` triangles, `197` geometries, `9 ms` frame time, **`69 FPS`**; rAF playback+explode+X-Ray `avgMs = 18.75 ms` (`p95 = 33.4 ms`).
  - `lesson-request-journey` (HLD): `310` draw calls, `8,758` triangles, `167` geometries, `12.4 ms` frame time, **`57 FPS`**; rAF playback+chapter switch `avgMs = 41.23 ms`.
  - `lld-api-gateway` (LLD): `280` draw calls.

---

## 11. Observability

- **Endpoints:** `GET /api/health` (fast liveness, `200 OK`) and `GET /api/ready` (SQLite `PRAGMA quick_check`, `schema_migrations >= 3`, session secret length `>= 32` when required, AI provider readiness booleans).
- **Logging & Telemetry (`src/server/observability/`):** Structured JSON logger with `X-Request-Id` correlation and recursive redaction of credentials/keys/cookies/emails/answer keys; in-process HTTP, auth failure, rate-limit, AI provider (`recordAiProviderCall`), and factory job outcome counters.

---

## 12. CI/CD

- **Workflow (`.github/workflows/ci.yml`):** Automated `main` push/PR gate running `npm ci`, `npm run typecheck`, `npm test -- --maxWorkers=4`, `npm audit --omit=dev --audit-level=high`, `npm run build`, `.next/static/chunks/` secret scan, standalone + `promote-studio-role.mjs` verification, Playwright Chromium E2E, and `db-backup-restore.mjs` backup/verify/restore smoke test.
- **Test Concurrency (`vitest.config.mts`):** Configured `maxWorkers: 4` and `testTimeout: 10_000`, resolving the historical 16-worker benchmark contention timeout cleanly without weakening benchmark assertions.

---

## 13. Backup and Restore Test Results

- **Unit & CLI Suite (`tests/unit/phase9DatabaseBackupAndMigrations.test.ts`):** `5/5` tests passed (v1->v2->v3 migrations, online WAL `VACUUM INTO` backup + restore + integrity/FK verification, corrupt/missing backup rejection, and CLI end-to-end execution).
- **Standalone Staging Disaster-Recovery Drill (Executed Post-Final-Edit):**
  - Ran live `node .next/standalone/server.js` on port `3099` with `ARCHVERSE_REQUIRE_SESSION_SECRET=true` and `ARCHVERSE_TRUST_PROXY=true`.
  - Registered account, enrolled in path, synced lesson progress, created/approved/published an AI Content Factory job (`job_0ef32e44-bb97-449f-94f5-4f6a66001c37`).
  - Executed online `VACUUM INTO` backup (`SHA-256: 97fb8885...`), restored into an isolated SQLite file, promoted account to `admin` via `scripts/promote-studio-role.mjs`, booted a second standalone server against the restored DB, and verified `/api/ready` (`migrationsApplied: 3`), preserved authenticated session cookie, `admin` role, enrollment (`enrolledPathCount >= 1`), and published AI lesson survival (`restoredTableRowCounts`: `learners: 1, sessions: 1, enrollments: 1, lesson_progress: 1, resume_state: 1, factory_jobs: 1, factory_versions: 1, factory_review_decisions: 1, factory_published_content: 1, factory_audit_logs: 4, schema_migrations: 3`).

---

## 14. Unit / Integration Test Counts

- **Command:** `npm test` (`vitest run`, `maxWorkers: 4`)
- **Result:** **27 passed (27 files), 180 passed (180 tests)** in `7.65s` (Phases 1–8 + 4 Phase 9 suites covering DB/migrations/backup, observability/health, security/rate-limiting/remediation regressions, and AI factory reliability).

---

## 15. E2E Test Counts

- **Command:** `npm run test:e2e` (`playwright test`, Chromium)
- **Result:** **22 passed (22 specs)** in `23.7s` (20 Phase 2–8 specs + 2 new Phase 9 specs in `tests/e2e/phase9ProductionQA.spec.ts` verifying `/api/health`, `/api/ready`, HTTP security + WebGL CSP headers, keyboard/form accessibility, reduced motion, and zero horizontal overflow across `1440`, `1280`, `768`, `390`, `360` viewports on `/`, `/learn`, `/lesson`, `/dashboard`, `/account`, `/login`, `/register`, `/studio`).

---

## 16. Typecheck and Build Results

- **TypeScript (`npm run typecheck`):** **PASS** (`tsc --noEmit`, exit `0`).
- **Production Build (`npm run build`):** **PASS** (`next build --webpack`, exit `0`, **35 App Router routes**: `10` static, `25` dynamic; `.next/standalone/server.js` and `.next/static` generated cleanly).
- **Dependency Audit (`npm audit --omit=dev --audit-level=moderate`):** **PASS** (`0 vulnerabilities`).

---

## 17. Browser Screenshot Inspection

Captured during `phase9ProductionQA.spec.ts` across `1440x900`, `768x1024`, and `360x800` and visually inspected (`read_file`):
- `test-results/phase9-qa/home-desktop-1440.png` — Crisp drafting-sheet 3D Server Rack scene (`77 FPS`, `60 DC`), clear callout balloons, synchronized explanation & telemetry panels.
- `test-results/phase9-qa/lesson-desktop-1440.png` — Request Journey 14-node HLD topology (`77 FPS`, `310 DC`), C01–C11 timeline, guided step panel, zero clipping.
- `test-results/phase9-qa/home-tablet-768.png` — Responsive stacked 3D viewport (`768x433px`), timeline transport, and explanation tabs with zero overflow.
- `test-results/phase9-qa/learn-tablet-768.png` — Clean 2-column path cards, filter chips, and header navigation.
- `test-results/phase9-qa/lesson-mobile-360.png` — Clean single-column mobile layout (`77 FPS`, `261 DC`), legible callouts, wrapped C01–C11 buttons, and bottom tab bar.
- `test-results/phase9-qa/studio-mobile-360.png` — Responsive Studio RBAC sign-in gate with zero horizontal overflow.

---

## 18. Independent Review

Conducted read-only by **Agent 10 (`research`, `1bbffc7c`)** across deployment, persistence, security, AI reliability, and observability:
- **Reported:** `0 Critical`, `7 High`, `7 Medium`, `5 Low`.

---

## 19. Remediation

- **High (7/7 Fixed & Verified):**
  1. **HSTS build-time evaluation:** Added `ARG ARCHVERSE_ENABLE_HSTS` in `Dockerfile`, `docker-compose.yml` `build.args`, and `ARCHVERSE_ENABLE_HSTS = "true"` in `fly.toml` `[build.args]`.
  2. **Unbounded `readOptionalJsonBody`:** Replaced `request.text()` with bounded `256 KiB` streaming reader (`413 PAYLOAD_TOO_LARGE`) in `src/server/learning/http.ts` and reused it in `pipeline.ts`.
  3. **Missing rate limits on 9 mutation routes:** Added `enforceRequestRateLimit` (`factory_mutation`, `auth_profile`, `auth_logout`) to all 7 `/api/factory/jobs/**` mutation routes, `/api/auth/profile`, and `/api/auth/logout`.
  4. **One-shot orphan recovery:** Replaced permanent `WeakSet` with 60-second cooldown `WeakMap` in `factoryRepository.ts` (`recoverOrphanedFactoryJobsOnce`).
  5. **Factory quota/idempotency TOCTOU races:** Wrapped idempotency lookup + creation quotas + insert and execution quotas + `claimFactoryJobRunning` inside `BEGIN IMMEDIATE` `withTransaction` blocks in `pipeline.ts`.
  6. **`SIGTERM`/`SIGINT` shutdown race:** Updated `src/instrumentation.ts` to await `waitForAllBackgroundFactoryJobs()` (4s bounded grace) before closing/checkpointing SQLite, with `exit` fallback.
  7. **`/api/ready` vs `auth.ts` secret length mismatch:** Enforced `>= 32`-char secret check in `env.ts` (`503 not-ready` when `ARCHVERSE_REQUIRE_SESSION_SECRET=true` and secret `< 32` chars).
- **Medium (7/7 Fixed & Verified):**
  1. Prioritized `fly-client-ip` and `cf-connecting-ip` over spoofable `x-forwarded-for` in `extractClientIp` (`rateLimiter.ts`).
  2. Added per-job `AbortController` map propagating `signal` through `runWithStageTimeout` / `cancelFactoryJob` into `fetch()` and re-checking `cancelled` post-stage (`pipeline.ts`, `generators.ts`, `structuredOutput.ts`, `providers.ts`).
  3. Passed `{ request, route }` to `handleRouteError`/`handleFactoryRouteError`, logged 5xx/429 `ProviderError`, and wired `recordAiProviderCall` in `structuredOutput.ts`. *(Note: per-route `recordHttpRequest` beyond `/api/health` and `/api/ready` remains an optional future enhancement.)*
  4. Added bounded streaming response reader (`readBoundedResponseText`) in `providers.ts`.
  5. Copied `scripts/promote-studio-role.mjs` into `Dockerfile` runner image and smoke-checked in `.github/workflows/ci.yml`.
  6. Added `fs.existsSync` / `isFile()` guard to `backupSqliteDatabase` (`backup.ts`).
  7. Added `OllamaProvider` HTTP 400 `format: "json"` fallback (`providers.ts`) and active-lock `BEGIN EXCLUSIVE` guard (`--force` override) to `scripts/db-backup-restore.mjs`.
- **Low (3/5 Fixed, 2 Documented):**
  - Fixed `STATIC_LESSON_IDS` check on `promoteVersionId` in `rollbackPublishedVersion` (`pipeline.ts`), LRU map refresh in `rateLimiter.ts`, and `promote-studio-role.mjs --help` CI smoke check.
  - Deferred `npm audit` hard-fail gating (currently emits CI warning) and `Caddyfile` duplicate header consolidation (`Low #3/#5`).

---

## 20. Remaining Limitations

| Item | Status | Notes |
| --- | --- | --- |
| **Live Public Deployment (Fly.io / VPS Docker)** | **Awaiting user authorization** | Not triggered per Phase 9 safety boundary; configs & runbooks ready. |
| **Local `docker build` / `docker compose up`** | **Not verified** | Sandbox `docker.exe` lacks `docker compose`; Dockerfile logic verified via standalone Node 24 server drill instead. |
| **Live Paid LLM Calls (`Gemini` / `OpenAI-Compat` / `Ollama`)** | **Mocked / Contract-tested** | Tested offline via mocked `fetch` contracts and `MockProvider`; zero paid API calls made. |
| **Horizontal Multi-Replica Web Scaling (`replicas >= 2`)** | **Out of Scope (Single-Node SQLite)** | Requires migrating repository adapters to Managed Postgres (`ADR-013`/`ADR-015`). |
| **`recordHttpRequest` on non-probe API routes** | **Deferred (Low)** | `/api/health`, `/api/ready`, auth failures, rate limits, AI provider calls, and factory jobs emit metrics; general API route latency counters are logged via error/route events. |

---

## 21. Exact Deployment Instructions

See [`docs/operations/DEPLOYMENT_GUIDE.md`](../operations/DEPLOYMENT_GUIDE.md) and [`docs/operations/RELEASE_CHECKLIST.md`](../operations/RELEASE_CHECKLIST.md). Summary:
- **Docker Compose + Caddy 2:** Configure `.env` (`ARCHVERSE_SESSION_SECRET`, `ARCHVERSE_DOMAIN`, `ARCHVERSE_ENABLE_HSTS=true`, `ARCHVERSE_TRUST_PROXY=true`, `ARCHVERSE_REQUIRE_SESSION_SECRET=true`) -> `docker compose build && docker compose up -d` -> `curl -fsS http://127.0.0.1/api/ready`.
- **Fly.io:** Set `app` in `fly.toml` -> `fly volumes create archverse_data --region iad --size 1` -> `fly secrets set ARCHVERSE_SESSION_SECRET=...` -> `fly deploy`.

---

## 22. Exact Rollback Instructions

See [`docs/operations/ROLLBACK_GUIDE.md`](../operations/ROLLBACK_GUIDE.md). Summary:
- **AI Content:** Use `/studio` **Roll Back** (`POST /api/factory/jobs/[jobId]/rollback`).
- **App/DB Release:** Stop container -> `node scripts/db-backup-restore.mjs restore --in <backup.db> --to /data/archverse-learning.db` -> deploy previous image/commit -> verify `GET /api/ready`.

---

## 23. Cost and Free-Tier Assessment

- **Self-Hosted Docker / VPS:** `$0` on Oracle Always-Free ARM (requires CC verification, region capacity caveats) or `~$4–$6/mo` on Hetzner CX22 / DigitalOcean.
- **Fly.io:** Free allowance `$5/mo` (with CC; covers 1 small shared-cpu Machine + 1 GB volume; exceeding $5 bills the full month from `$0.01`).
- **Railway:** 30-day `$5` trial without CC, then Free plan (`~$1–$5/mo` credit, max 0.5 GB volume, sleeps after 5–10 min idle).
- **CI/CD & Testing:** `$0` (GitHub Actions public repos + offline `MockProvider`).

---

## 24. Final Launch Readiness Checklist

- [x] `Implemented` & `Automated-tested`: Production architecture, `output: "standalone"`, Migration 3, backup/restore CLI, role-promotion CLI, security headers/CSP, rate limiting, bounded JSON/provider reads, strict session secret checks, AI quotas/atomic claims/cancellation/orphan recovery, `/api/health` & `/api/ready`, redacting structured logs, CI workflow.
- [x] `Browser-verified` & `Visually inspected`: All `22/22` Playwright specs + `6` desktop/tablet/mobile screenshots inspected visually.
- [x] `Operationally verified`: Isolated standalone server + backup/restore/role-promotion drill passed.
- [ ] `Not verified` (environment constraint): Live `docker build` / `docker compose` CLI execution.
- [ ] `Awaiting user authorization`: Live public deployment, DNS/TLS provisioning, and paid cloud resource creation.
