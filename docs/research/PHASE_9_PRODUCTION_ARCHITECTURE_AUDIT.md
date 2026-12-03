# ArchVerse — Phase 9 Production Architecture & Infrastructure Audit

> **Audit Scope:** Full repository, runtime, persistence, AI pipeline, deployment model, hosting matrix, and production-hardening audit prior to Phase 9 rollout.  
> **Verified Local Environment:** `Node v24.14.1`, `npm 11.11.0`, `next@16.4.6` (`next build --webpack`), `react@19.3.1`, `three@0.187.0`, `zod@4.6.7`, `zustand@5.1.0`, `typescript@7.0.2`, `vitest@5.1.2`, `@playwright/test@1.65.1`.  
> **Guiding Principle:** `REUSE > ADAPT > REFERENCE > REJECT`

---

## 1. Full Repository & Runtime Readiness Audit

### 1.1 Application Stack & Build Configuration
- **Framework & Bundler (`package.json`, `next.config.ts`):**
  - Runs `next@16.4.6` with explicit Webpack compilation (`"build": "next build --webpack"`).
  - `next.config.ts` configures `reactStrictMode: true` and `serverExternalPackages: ["node:sqlite"]` so Node 24's built-in SQLite module is never bundled by Webpack.
  - **Gap:** `next.config.ts` does **not** set `output: "standalone"` (needed for minimal production Docker images) and defines **no** HTTP security `headers()`.
- **Route & Rendering Topology (`src/app/`):**
  - **33 App Router routes** verified in Phase 8 (`10` static, `23` dynamic):
    - **11 Page Routes:** `/`, `/lesson`, `/learn`, `/learn/[pathId]`, `/learn/[pathId]/[courseId]`, `/learn/[pathId]/[courseId]/[lessonId]`, `/dashboard`, `/account`, `/login`, `/register`, `/studio`.
    - **22 API Route Handlers (`src/app/api/**`):** Every API route explicitly exports `export const dynamic = "force-dynamic";` and `export const runtime = "nodejs";` (5 auth routes, 6 learning routes, 11 factory routes). **Zero Edge Runtime routes** exist.
  - **Styling & Asset Posture (`src/app/globals.css`, `src/app/layout.tsx`):** Pure Tailwind CSS v4 (`@tailwindcss/postcss@4.3.5`) with system UI font stacks—zero external font/CDN fetches and zero `dangerouslySetInnerHTML` across `src/`.

### 1.2 Persistence & Authentication Readiness (`src/server/learning/`)
- **Built-in `node:sqlite` (`src/server/learning/db.ts`):**
  - Uses Node 24's `DatabaseSync` (process-wide `Symbol.for("archverse.learning.dbRegistry")` path-keyed singleton).
  - Configures `PRAGMA journal_mode = WAL;` (for file-backed DBs), `PRAGMA foreign_keys = ON;`, `PRAGMA busy_timeout = 5000;`, and `timeout: 5000`.
  - Resolves DB path via `ARCHVERSE_DB_PATH` (default: `./data/archverse-learning.db`), auto-creating parent directories via `fs.mkdirSync(..., { recursive: true })`.
  - Applies transactional forward SQL migrations (`schema_migrations` version `1` for learning/auth tables, version `2` for Phase 8 `learners.role` and 5 `factory_*` tables).
  - **Operational Note:** Node `v24.14.1` emits `ExperimentalWarning: SQLite is an experimental feature and might change at any time` on stderr at startup.
  - **Gap:** No graceful shutdown hook (`SIGTERM`/`SIGINT` calling `closeAllDatabases()`), no automated backup/checkpoint runner (`node:sqlite` `backup()` or `VACUUM INTO`), and no `/api/health` DB readiness probe.
- **Zero-Dep Auth & CSRF (`src/server/learning/auth.ts`):**
  - Password hashing uses `node:crypto` `scryptSync` (16-byte random salt, 64-byte key) + `timingSafeEqual` + constant-time dummy verification on unknown emails.
  - Sessions are stored in SQLite (`sessions` table with SHA-256 `token_hash`, 30-day TTL, revocation, and automatic pruning) and delivered via HMAC-SHA256 signed `HttpOnly; SameSite=Lax` cookies (`archverse_session` and 180-day `archverse_anon`).
  - Mutations enforce `assertSameOrigin(request)` (`Sec-Fetch-Site`, `Origin`, `Referer`).
  - **Critical Production Blocker:**
    1. `getSessionSecret()` falls back to an **ephemeral per-process random key** unless `ARCHVERSE_REQUIRE_SESSION_SECRET === "true"` and `ARCHVERSE_SESSION_SECRET` is configured—meaning multi-restart deployments without `ARCHVERSE_SESSION_SECRET` silently invalidate all cookies.
    2. `isTrustedProxyEnvironment()` checks `process.env.ARCHVERSE_TRUST_PROXY === "true" || process.env.VERCEL === "1"`. Behind Fly.io, Railway, Render, or Docker Nginx/Caddy TLS termination without `ARCHVERSE_TRUST_PROXY=true`, `isHttpsRequest()` sees internal `http://` and omits the cookie `Secure` flag, while `assertSameOrigin()` rejects legitimate `https://` browser origins (`403 INVALID_ORIGIN`).
    3. `getOrCreateLearnerForWrite()` mints persistent `anonymous` rows on demand without rate limiting or anonymous-row TTL cleanup.

### 1.3 Client-Side 3D WebGL Engine (`src/components/viewport/PersistentViewportHost.tsx`)
- Runs `three@0.187.0` strictly inside `"use client"` boundaries via `acquireViewportController()` / `releaseViewportController()` (`Single WebGLRenderer`, `devicePixelRatio <= 2`, `DisposalRegistry`, pooled `InstancedMesh` packets and ports).
- **Server-Side Compute Impact:** **Zero.** All 3D scene construction, raycasting, exploded/X-ray shaders, and 60 FPS animation execute entirely in the user's browser GPU/CPU. Server load from 3D lessons is strictly static JS chunks + lightweight JSON progress/curriculum payloads.
- Pure simulation and factory validation (`src/engine/simulation/`, `src/engine/factory/`) have zero `three`, `react`, `next`, `node:sqlite`, or DOM dependencies and run identically in Node.js and browser runtimes.

### 1.4 11-Stage AI Content Factory (`src/server/factory/`, `src/engine/factory/`)
- **Providers (`providers.ts`):** Direct zero-dep `fetch` adapters for `mock` (offline deterministic), `ollama` (`OLLAMA_BASE_URL`), `openai-compatible` (`OPENAI_COMPAT_BASE_URL` + `OPENAI_COMPAT_API_KEY`), and `gemini` (`GEMINI_API_KEY`), with key redaction (`redactSensitiveText`), `AbortSignal.timeout()`, `json_schema` -> `json_object` fallback, and Gemini HTTP 400 `responseSchema` fallback.
- **Pipeline Execution Model (`pipeline.ts`, `generators.ts`, `structuredOutput.ts`):**
  - 11 stages (`brief-analysis` -> `curriculum-planning` -> `lesson-structure` -> `learning-content` -> `hld-architecture` -> `lld-blueprint` -> `simulation-scenario` -> `experiments` -> `assessment` -> `validation` -> `quality-review`).
  - **8 of the 11 stages** sequentially call `generateStructuredObject()` with per-stage `timeoutMs` of `45,000–60,000 ms`, `maxOutputBytes` of `96–160 KB`, and `maxRetries: 2` (up to **3 sequential attempts per stage**).
  - Stage 10 (`validation`) runs pure-TS structural, domain, XSS, spatial footprint, and headless `SimulationEngine` sweep verification (`bundleValidator.ts`).
  - **Production Timeout Risk:** `POST /api/factory/jobs` (when `autoRun: true`), `POST /api/factory/jobs/[jobId]/run`, and `POST /api/factory/jobs/[jobId]/regenerate` **await `runPipelineStages()` synchronously inside the HTTP request**. While `MockProvider` finishes in milliseconds, live LLM generation across 8 sequential stages typically takes **40–180s** (and up to **~1,200s** worst-case with retries), exceeding standard 60s reverse-proxy HTTP timeouts (Fly.io/Nginx/Cloudflare).
  - **Stale Lock Recovery Gap:** `claimFactoryJobRunning()` sets `status = 'running'` in SQLite; if the Node container restarts mid-generation, the job remains stuck in `'running'`/`'validating'` until manually cancelled/reset, because there is no startup orphan-job recovery sweep.

### 1.5 QA & CI Readiness (`playwright.config.ts`, `vitest.config.mts`)
- `vitest` (`tests/unit/**/*.test.ts`, 23 files / 143 tests) and `playwright` (`tests/e2e/`, 20 specs booting `npm run start -- --port 3000 --hostname 127.0.0.1` with `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS`) are verified locally.
- **Gap:** `.github/` does not exist—there is **no automated CI workflow** enforcing `typecheck`, `test`, `build`, bundle secret scans, or Playwright E2E on pull requests.

---

## 2. Deployment Models Comparison (A, B, C, D)

| Dimension | Model A: Persistent Node / PaaS Container (e.g., Fly.io / Railway) | Model B: Stateless Serverless / Edge (e.g., Vercel / Cloudflare Workers) | Model C: Self-Hosted Docker (VPS + Docker Compose) | Model D: Hybrid (Serverless Frontend + External Worker/DB) |
| --- | --- | --- | --- | --- |
| **Next.js 16 + Node 24 (`node:sqlite`) Compatibility** | **Native 100%.** Runs standard `node` (`v24.14.1`) with `next start` or standalone `server.js`; `node:sqlite` + `node:crypto` work out of the box. | **Broken for `node:sqlite`.** Vercel lacks persistent disk; Cloudflare Workers `nodejs_compat` treats `node:sqlite` as a non-functional stub and caps Free CPU at 10 ms / bundle at 3 MiB. | **Native 100%.** Exact parity with local Node 24 build (`node:24-slim` image, `output: "standalone"`). | **Requires Refactor.** Next.js frontend runs on Vercel; `learningRepository.ts` & `factoryRepository.ts` must swap from `node:sqlite` to Managed Postgres. |
| **SQLite Persistent Filesystem** | **Supported** via attached block volume (e.g., `/data/archverse-learning.db`). Single-instance volume preserves `-wal`/`-shm` sidecars across restarts. | **Incompatible.** Ephemeral `/tmp` is wiped on cold starts and isolated across concurrent function instances—data loss & split-brain guaranteed. | **Supported** via named Docker volume or bind mount on host SSD/NVMe with full POSIX locking. | **N/A (Uses Postgres)** for shared state across stateless replicas. |
| **PostgreSQL Alternative (Neon / Supabase Free Tier)** | Optional upgrade path when scaling horizontally (>1 web replica). | **Mandatory** for Model B. **Neon Free:** 1 GB/project, 100 CU-hrs/mo, scales to zero after 5 min idle (~ms wake). **Supabase Free:** 500 MB DB, 2 projects, **hard-pauses after 7 days of no DB queries** (downtime until manual resume). | Optional (`postgres:17` container in Compose or external Neon), unnecessary for <10k DAU. | **Mandatory** (Neon recommended over Supabase Free due to auto-resume vs 7-day hard pause). |
| **AI Factory Long-Running Jobs** | **Good** (in-process async background execution + polling; beware 60s HTTP proxy timeout if awaited synchronously). Can optionally talk to private Ollama over WireGuard/VPC. | **Poor/Constrained.** Cloudflare Workers CPU limits break multi-stage runs; Vercel Hobby Fluid Compute caps at **300s `maxDuration`**, and cannot reach local `Ollama`. | **Best.** Full control over timeouts, background workers, and co-located `ollama` GPU/CPU container over internal Docker network. | **Best for Scale.** Enqueue jobs into Postgres/Queue; dedicated worker container executes 11-stage LLM pipeline with zero HTTP timeout constraints. |
| **Backup & Restore** | Automated snapshots via `node:sqlite` `backup()` / `VACUUM INTO` + Litestream continuous WAL streaming to S3/R2, or platform volume snapshots. | Platform-managed Postgres snapshots/branching (Neon PITR limited on free tier) or pg_dump cron. | Cron / sidecar container running `node:sqlite` `backup()` / `VACUUM INTO` or Litestream -> Cloudflare R2 / S3. | Managed Postgres automated backups + PITR. |
| **Monthly Cost (MVP -> Early Prod)** | **$0–$5/mo** (Fly.io $5/mo free allowance w/ CC; Railway ~$1–$5/mo free credit after $5 trial). | **$0** for Hobby/Free (Vercel Hobby non-commercial only; CF Free hits limits immediately -> $5/mo Paid). | **$4–$6/mo** (Hetzner CX22 / DigitalOcean / Oracle Always-Free ARM Ampere A1 at $0). | **$0–$20/mo** (Vercel Hobby $0 non-commercial or Pro $20/mo + Neon $0 + worker $5/mo). |
| **Vendor Lock-In** | **Low.** Standard Dockerfile + POSIX SQLite file; portable across any container host in minutes. | **High.** Cloudflare OpenNext/D1 bindings or Vercel proprietary Fluid Compute / Blob / Cron adapters. | **Zero.** Standard Docker Compose + Caddy/Nginx + SQLite file. | **Medium.** Split deployment pipelines, CORS/secret sync, and managed Postgres vendor coupling. |
| **Operational Complexity** | **Low.** Single deployable unit (`Dockerfile`), zero external DB credentials required. | **Medium-High** (requires full repository rewrite to Postgres + async queue before deploying). | **Medium.** Requires VPS OS patching, firewall (`ufw`), TLS setup (Caddy auto-TLS), and backup cron. | **High.** Two runtimes, schema migrations across Postgres, queue/worker coordination, and split observability. |

---

## 3. Hosting Candidate Comparison Matrix

| Candidate | Runtime & Persistence Reality (Verified) | Free-Tier Caveats & Credit-Card / Expiration Rules | AI Factory & Next 16 Fit | Classification |
| --- | --- | --- | --- | --- |
| **Fly.io** | Full Docker / Node 24 container + **Persistent Volumes** (NVMe local block storage per Machine). `node:sqlite` WAL works natively on single-machine volumes (`[mounts]`). | **No CC:** $1 starter credit, **expires in 7 days**. **With CC:** Free allowance **$5/mo** (covers up to 3 shared-cpu-1x Machines + **up to 5 GB volumes** at $0.15/GB-mo). **Catch:** Exceeding $5 removes the credit and bills the entire month from $0.01. | Runs `next start` / standalone `server.js`; proxy idle timeout is ~60s (switch `/run` to async `202` + polling). Built-in Flycast/6PN supports private Ollama sidecars. | **ADAPT (Primary PaaS Target)** |
| **Self-Hosted Docker / VPS** *(Hetzner / DO / Oracle Cloud)* | Full Docker Compose (`app` + `caddy` TLS + optional `litestream` / `ollama`). Native `node:sqlite` WAL on host volume. | Hetzner/DO ~$4–$6/mo (no free tier). Oracle Cloud Infrastructure Always-Free ARM (up to 4 OCPUs / 24 GB RAM) is $0 indefinitely **but requires CC verification** and strict region capacity. | Complete control over proxy timeouts, local `OllamaProvider`, disk backups, and zero cold starts. | **REUSE / ADAPT (Primary Self-Hosted Target)** |
| **Railway** | Full Dockerfile / Railpack Node 24 container + **Persistent Volumes** (`/data`). Survives sleeps/restarts. | **No CC required** for Trial/Free (GitHub verification). Starts with **30-day $5 Trial credit**, then transitions to **Free Plan (~$1–$5/mo credit)** with **max 1 volume capped at 0.5 GB (500 MB)** and **5–10 min inactivity sleep**. Service pauses if monthly credit runs out. Paid Hobby is $5/mo. | Good zero-CC demo/staging host for `node:sqlite`; 500 MB volume fits thousands of learners/jobs, though 5–10 min sleep adds cold wake latency. | **ADAPT (Zero-CC Staging / Low-Traffic Alternative)** |
| **Render** | Node 24 container supported, **but Free Web Services CANNOT attach Persistent Disks** (ephemeral FS only). Persistent disks require Paid Starter (**$7/mo** + **$0.25/GB-mo**) and pin to 1 instance. | **Free tier** (750 hrs/mo, no CC): **spins down after 15 min inactivity** (~60s cold start) and **wipes all local SQLite data on spin-down/deploy**. | **Unsafe on Free Tier** (guaranteed SQLite data loss). Viable only on Paid Starter ($7+/mo), where Fly.io/VPS offers better performance-per-dollar. | **REJECT (Free Tier) / REFERENCE (Paid Starter)** |
| **Vercel** *(Hobby / Pro)* | Serverless functions (Node.js runtime) with **ephemeral filesystem** (`/tmp` wiped on cold starts and isolated across instances). Fluid Compute raises Hobby `maxDuration` to **300s**. | Hobby Free is **$0 (strictly non-commercial)**; Pro is **$20/user/mo**. | **Incompatible with `node:sqlite`** without rewriting repositories to Managed Postgres (Neon). Cannot run local `OllamaProvider`. Still viable later under **Model D** after Phase 10 Postgres migration. | **REJECT (Current SQLite Architecture) / REFERENCE (Post-Postgres Frontend)** |
| **Cloudflare Workers / Pages** *(OpenNext)* | V8 Isolates via `@opennextjs/cloudflare` + `nodejs_compat`. **`node:sqlite` is a non-functional stub** (imports succeed, runtime calls throw). | **Free Tier:** **10 ms CPU/request**, **3 MiB compressed worker bundle**, **50 subrequests/invocation**. Paid is $5/mo (30s–5m CPU, 10 MiB script). | **Incompatible:** Next.js 16 + React 19 SSR routinely breaches 10 ms Free CPU; `node:sqlite` fails at runtime; `node:crypto` `scryptSync` CPU cost + bundle size clash with Workers Free; requires rewrite to D1/DO. | **REJECT** |

---

## 4. Recommended Primary Production Architecture & Scaling Path

### 4.1 Primary Production Architecture (Phase 9 Target)
**Recommendation:** **Model A/C — Single-Instance Persistent Node.js 24 Container (`output: "standalone"`) with Attached Persistent Block Volume + Automated SQLite Snapshots**, deployed on **Fly.io** (zero-ops managed TLS/volumes) or **Self-Hosted Docker Compose + Caddy** (zero vendor lock-in).

```mermaid
flowchart LR
    Browser["Browser Client (Three.js 0.187.0 WebGL + Zustand)"] -->|"HTTPS / TLS"| Proxy["TLS Reverse Proxy (Fly Edge / Caddy)\nX-Forwarded-Proto: https"]
    Proxy -->|"HTTP :3000 (ARCHVERSE_TRUST_PROXY=true)"| App["Next.js 16.4.6 Standalone Server (Node 24.14.1)"]
    App -->|"In-Process Async Pipeline"| AI["External LLM APIs (Gemini / OpenAI-Compat / Private Ollama)"]
    App -->|"node:sqlite DatabaseSync (WAL + busy_timeout=5000)"| Vol[("Persistent Block Volume\n/data/archverse-learning.db (+ -wal/-shm)")]
    App -->|"Scheduled node:sqlite backup() / VACUUM INTO\nor Litestream Sidecar"| Obj[("S3 / Cloudflare R2\nEncrypted Offsite Backups")]
```

#### Why `node:sqlite` WAL **IS** Durable on Persistent Container Volumes — and **CANNOT** Run on Ephemeral Serverless
1. **Why It Works & Is Durable on Persistent Volumes (Fly.io / Railway / VPS Docker):**
   - ArchVerse runs a **single long-lived Node.js process** (`next start` / `node server.js`) attached to a **POSIX-compliant local block volume** (`/data`).
   - `src/server/learning/db.ts` opens a single process-wide `DatabaseSync` connection with `PRAGMA journal_mode = WAL;`, `PRAGMA foreign_keys = ON;`, and `PRAGMA busy_timeout = 5000;`, wrapping multi-statement writes in `BEGIN IMMEDIATE` (`withTransaction`).
   - In WAL mode on a local persistent filesystem, committed transactions are appended sequentially to `archverse-learning.db-wal` and checkpointed back to `archverse-learning.db` while `-shm` coordinates shared memory inside the kernel page cache. Because the volume is mounted across container restarts and rolling deploys (with `max_machines_running = 1` / `strategy = "immediate"` or graceful `SIGTERM` checkpointing), **zero committed data is lost**, read/write latency is sub-millisecond (`0` network hop), and zero external DB SaaS dependencies are needed.
2. **Why It CANNOT Be Used on Ephemeral Serverless (Vercel / Render Free / Cloudflare Workers):**
   - **Ephemeral Disk Wipes:** Vercel serverless `/tmp` and Render Free Tier container disks are discarded on every cold start, scale-down (15 min on Render Free), or redeploy—erasing all users, sessions, progress, and published AI lessons.
   - **Split-Brain & Lock Corruption:** Serverless platforms spawn multiple concurrent micro-VMs/isolates across requests. Even if two containers wrote to separate `/tmp` files or a network mount (NFS/SMB), SQLite WAL `-shm` mmap locks are invalid across hosts, causing `SQLITE_BUSY`, silent divergence, or database corruption.
   - **Runtime Incompatibility:** Cloudflare Workers runs V8 isolates where `node:sqlite` is explicitly stubbed out and throws unimplemented errors at runtime.

### 4.2 Scaling Boundaries & Optional Managed-Postgres Scaling Path
- **When SQLite on a Single Container Is Sufficient:** Up to ~1,000–5,000 daily active learners and moderate Studio AI authoring (3D simulation/rendering is 100% client-side; server writes are small JSON progress checkpoints, auth sessions, and Studio jobs).
- **Hard Boundary Requiring Postgres Migration:** Horizontal multi-region/multi-replica web scaling (`replicas >= 2`), zero-downtime blue/green overlapping container deploys with concurrent writes, or serverless Model B/D adoption.
- **Clean Migration Path (Preserving Domain Purity):**
  - Domain engines (`src/engine/learning/`, `src/engine/factory/`) already have **zero `node:sqlite` imports**.
  - Introduce a repository interface behind `src/server/learning/learningRepository.ts`, `src/server/learning/auth.ts`, and `src/server/factory/factoryRepository.ts` (note: current `DatabaseSync` calls are synchronous, so migrating to Postgres requires converting repository/service call sites to `async`/`await`—API route handlers are already `async`).
  - **Recommended Postgres Stack (`docs/research/PHASE_7_REUSE_AUDIT.md`):** `postgres` (`postgres.js`, pure JS) + `drizzle-orm` targeting **Neon Serverless Postgres** (1 GB/project free tier, auto-resumes on query after 5-min idle—avoiding Supabase Free's 7-day hard-pause outage) or a managed Fly/VPS Postgres instance.

---

## 5. Top Production Blockers & Concrete Phase 9 Hardening Checklist

### 5.1 Top Production Blockers (Ranked by Severity)
1. **[Critical] Reverse-Proxy Trust & Session Secret Enforcement (`src/server/learning/auth.ts`):**
   - Missing `ARCHVERSE_TRUST_PROXY=true` behind Fly.io/Railway/Render/Nginx TLS proxies breaks `Secure` cookies (`isHttpsRequest()`) and causes `assertSameOrigin()` to reject valid `https://` mutations with `403 INVALID_ORIGIN`.
   - Missing `ARCHVERSE_REQUIRE_SESSION_SECRET=true` lets production boot with an ephemeral per-process HMAC secret, invalidating all learner/Studio sessions on every restart.
2. **[High] Synchronous HTTP Timeout on 8-Stage AI Pipeline (`src/app/api/factory/jobs/**`, `src/server/factory/pipeline.ts`):**
   - `POST /api/factory/jobs` (`autoRun: true`), `/run`, and `/regenerate` block the HTTP response for 8 sequential LLM calls (`45–60s` timeout × up to 3 retries each), exceeding 60s reverse-proxy idle timeouts and leaving jobs orphaned as `status = 'running'` if the process restarts mid-flight.
3. **[High] Zero Automated Database Backup, WAL Checkpoint & Graceful Shutdown (`src/server/learning/db.ts`):**
   - Single-volume SQLite without off-box snapshots is vulnerable to disk loss or mid-write `SIGKILL` truncation during container redeploys.
4. **[High] Zero Rate Limiting or AI Cost/Quota Guardrails (`src/app/api/**`):**
   - `/api/auth/login` and `/api/auth/register` execute CPU-intensive `scryptSync` with no per-IP/account throttling; `/api/learning/*` `getOrCreateLearnerForWrite()` can mint unbounded `anonymous` rows; `/api/factory/jobs/**` has no per-author daily job or token/cost cap.
5. **[Medium] Missing Security Headers / CSP, Standalone Packaging, Health Probes & CI:**
   - `next.config.ts` lacks `output: "standalone"` and HTTP security headers (`CSP`, `HSTS`, `X-Frame-Options`, `nosniff`).
   - No `/api/health` endpoint exists for container/load-balancer readiness checks.
   - No `.github/workflows/ci.yml` enforces `typecheck`, `vitest`, `next build --webpack`, secret scan, and `playwright` E2E.

### 5.2 Concrete Phase 9 Hardening Checklist

- [ ] **1. Proxy & Secret Hardening (`src/server/learning/auth.ts`, `.env.example`):**
  - Set `ARCHVERSE_TRUST_PROXY=true` in all container/reverse-proxy deploy configs (or detect `FLY_APP_NAME` / `RAILWAY_ENVIRONMENT` explicitly alongside `ARCHVERSE_TRUST_PROXY=true`).
  - Enforce `ARCHVERSE_REQUIRE_SESSION_SECRET=true` (and fail fast at boot/first auth call if `ARCHVERSE_SESSION_SECRET` is `< 32` chars in `NODE_ENV=production`).
  - Document `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS` least-privilege rules and add an admin/CLI role-promotion script instead of leaving bootstrap emails enabled indefinitely.
- [ ] **2. Async AI Job Execution & Orphan Recovery (`src/app/api/factory/jobs/[jobId]/run/route.ts`, `pipeline.ts`):**
  - Convert `POST /api/factory/jobs/[jobId]/run`, `regenerate`, and `autoRun` to validate/claim the job transactionally and return `202 Accepted` immediately while executing `runPipelineStages()` in a controlled in-process background runner (`Promise` + concurrency limiter e.g. max 2 concurrent live LLM jobs), with the Studio UI polling `GET /api/factory/jobs/[jobId]`.
  - On server startup (or DB init), mark any stale `status IN ('running', 'validating')` jobs older than `15 minutes` as `failed` with `"Interrupted by server restart; safe to retry."` so `claimFactoryJobRunning()` never deadlocks.
- [ ] **3. SQLite Backup, Restore & Graceful Shutdown (`src/server/learning/db.ts`, ops scripts):**
  - Register `SIGTERM`/`SIGINT` handlers in Next.js `instrumentation.ts` (`runtime === "nodejs"`) to run `PRAGMA wal_checkpoint(TRUNCATE);` and `closeAllDatabases()` cleanly before process exit.
  - Implement a scheduled backup command/cron using Node 24's built-in `backup(db, destPath)` (from `node:sqlite`) or atomic `VACUUM INTO '<timestamped-path>.db'` uploaded to S3/Cloudflare R2 (or attach a Litestream sidecar container for continuous WAL replication).
  - Document and test a restore drill (`restore -> start container -> verify /api/health & schema_migrations >= 2`).
- [ ] **4. Rate Limiting & Anonymous Row Hygiene (`src/server/learning/`, `src/app/api/`):**
  - Add sliding-window / token-bucket rate limiting (in-memory for single-container deployment, keyed by client IP using trusted proxy headers only when `ARCHVERSE_TRUST_PROXY=true` + account ID):
    - `/api/auth/login` & `/api/auth/register`: e.g. `10 req/min` per IP + email backoff on repeated failed logins.
    - `/api/learning/progress` & `/api/learning/enroll`: e.g. `60 req/min` per IP/session.
    - `/api/factory/jobs/**` mutations: e.g. `10 req/min` per Studio user.
  - Add periodic pruning of stale `anonymous` learner rows (e.g., `created_at < now - 90 days` with no `account` conversion) alongside session pruning.
- [ ] **5. AI Generation Quotas & Token Budgets (`src/server/factory/pipeline.ts`):**
  - Enforce configurable env limits (`ARCHVERSE_MAX_ACTIVE_FACTORY_JOBS=2`, `ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER=20`, `ARCHVERSE_MAX_DAILY_TOKENS`) in `createFactoryJob()` / `executeFactoryJob()` before invoking external paid/rate-limited providers (`gemini`, `openai-compatible`).
- [ ] **6. Security Headers & WebGL-Compatible CSP (`next.config.ts`):**
  - Add `headers()` to `next.config.ts` applying across `/(.*)`:
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: DENY`
    - `Referrer-Policy: strict-origin-when-cross-origin`
    - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
    - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (production HTTPS only)
    - `Content-Security-Policy` allowing Three.js WebGL (`default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'`) — or nonce-based `script-src` via `src/proxy.ts` (Next.js 16) if `'unsafe-inline'` scripts are eliminated.
- [ ] **7. Health & Readiness Endpoint (`src/app/api/health/route.ts`):**
  - Add `GET /api/health` (`export const runtime = "nodejs"; export const dynamic = "force-dynamic";`) executing `SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1` and verifying writable volume (`PRAGMA journal_mode`), returning `200 OK` (`{ status: "ok", schemaVersion: 2 }`) or `503 Service Unavailable`.
- [ ] **8. Standalone Build & Container Packaging (`next.config.ts`, `Dockerfile`, `.dockerignore`):**
  - Add `output: "standalone"` to `next.config.ts` (note: keep `serverExternalPackages: ["node:sqlite"]` and verify `node:sqlite` + `.next/static` + `public/` copy into the runner image).
  - Add multi-stage `Dockerfile` based on `node:24.14.1-slim` (running `npm ci`, `npm run build`, non-root `node` user, `VOLUME /data`, `ENV ARCHVERSE_DB_PATH=/data/archverse-learning.db`, `HEALTHCHECK` against `/api/health`, `CMD ["node", "server.js"]`) plus `docker-compose.yml` (with Caddy reverse proxy + optional `ollama` profile) and `fly.toml` template.
- [ ] **9. Automated CI/CD Pipeline (`.github/workflows/ci.yml`):**
  - Run on every PR and push to `main`:
    1. `npm ci`
    2. `npm run typecheck` (`tsc --noEmit`)
    3. `npm test` (`vitest run`)
    4. `npm run build` (`next build --webpack`)
    5. Client bundle secret scan (`! grep -rn "STANDALONE_ASSESSMENTS\|GEMINI_API_KEY\|OPENAI_COMPAT_API_KEY" .next/static/chunks/`)
    6. `npx playwright install chromium && npm run test:e2e`
- [ ] **10. Repo Hygiene:**
  - Remove untracked `debug.log` from repository root and add `*.log` / `data/*.db*` verification in `.gitignore`.
