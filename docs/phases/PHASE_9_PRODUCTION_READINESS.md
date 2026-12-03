# ArchVerse — Phase 9 Production Readiness Architecture & Engineering

> **Phase:** 9 (Final Roadmap Phase — Production Readiness, Hardening, Observability, CI/CD & Launch Preparation)  
> **Architecture Audit:** [`docs/research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md`](../research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md)

---

## 1. Production Deployment & Persistence Architecture

ArchVerse standardizes on **Model A / Model C: Single-Instance Persistent Node.js 24 Container (`output: "standalone"`) with Attached Persistent Block Volume (`/data`)**:
- **Framework Packaging (`next.config.ts`):** `output: "standalone"`, `reactStrictMode: true`, `serverExternalPackages: ["node:sqlite"]`, and `headers()` emitting `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-DNS-Prefetch-Control`, WebGL-compatible `Content-Security-Policy`, and opt-in `Strict-Transport-Security`.
- **Container & PaaS Deliverables:** Multi-stage `node:24.14.1-slim` [`Dockerfile`](../../Dockerfile) (non-root `node` user, `/data` volume, `/api/health` `HEALTHCHECK`), [`docker-compose.yml`](../../docker-compose.yml) + [`Caddyfile`](../../Caddyfile) (with optional `local-ai` Ollama profile), and [`fly.toml`](../../fly.toml) (`strategy = "immediate"`, single machine mounted to `archverse_data`).
- **Database Migration 3 (`003_phase9_production_indexes_and_integrity`):** Adds composite query indexes across `sessions`, `factory_versions`, `factory_published_content`, `factory_audit_logs`, and `assessment_attempts` in [`src/server/learning/db.ts`](../../src/server/learning/db.ts).
- **Backup, Verification & Disaster Recovery:** [`src/server/learning/backup.ts`](../../src/server/learning/backup.ts) and [`scripts/db-backup-restore.mjs`](../../scripts/db-backup-restore.mjs) implement atomic `VACUUM INTO` backups, SHA-256 checksums, `PRAGMA integrity_check` + `PRAGMA foreign_key_check`, and active-lock-guarded restores.
- **Lifecycle Instrumentation (`src/instrumentation.ts`):** Runs startup diagnostics, triggers startup orphaned-job recovery, drains in-flight background factory jobs (up to 4s grace) on `SIGTERM`/`SIGINT`, checkpoints WAL journals (`PRAGMA wal_checkpoint(TRUNCATE)`), and closes SQLite handles cleanly.

---

## 2. Security Hardening Summary

- **Strict Secret & Proxy Enforcement (`src/server/learning/auth.ts`, `src/server/observability/env.ts`):** `ARCHVERSE_REQUIRE_SESSION_SECRET=true` enforces `>= 32`-character secrets in both auth operations and `/api/ready` (`503`). `ARCHVERSE_TRUST_PROXY=true` validates reverse-proxy `HTTPS` headers and `Origin`/`Referer` CSRF checks.
- **Sliding-Window Rate Limiting (`src/server/security/rateLimiter.ts`):** LRU-bounded sliding-window limiter (`429 RATE_LIMITED` + `Retry-After`) enforced on all auth mutations (`/api/auth/login`, `/register`, `/profile`, `/logout`), learning mutations (`/api/learning/enroll`, `/progress`, `/assessments/[assessmentId]/submit`), and all 7 `/api/factory/jobs/**` mutation routes, prioritizing trusted edge single-value IP headers (`fly-client-ip`, `cf-connecting-ip`).
- **Bounded Payloads (`src/server/learning/http.ts`):** Both `readJsonBody` and `readOptionalJsonBody` stream-enforce a strict `256 KiB` UTF-8 ceiling (`413 PAYLOAD_TOO_LARGE`).
- **Anonymous Hygiene & Role CLI:** `pruneStaleAnonymousLearners` removes abandoned guest rows (`> 90 days` with zero child activity); [`scripts/promote-studio-role.mjs`](../../scripts/promote-studio-role.mjs) enables explicit CLI role management without keeping `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS` active in production.

---

## 3. AI Content Factory Production Reliability

- **Atomic Quotas & Idempotency (`src/server/factory/pipeline.ts`):** `createFactoryJob`, `prepareFactoryJobExecution`, and `prepareFactoryStageRegeneration` execute idempotency checks, concurrency caps (`ARCHVERSE_MAX_CONCURRENT_FACTORY_JOBS=2`), 24h per-user job caps (`ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER=20`), optional token budgets (`ARCHVERSE_DAILY_FACTORY_TOKENS`), and `claimFactoryJobRunning` atomically inside `BEGIN IMMEDIATE` transactions.
- **Non-Blocking Execution, Cancellation & Orphan Recovery:** Supports `async: true` (`202 Accepted` + polling) alongside sync execution, per-job `AbortController` propagation through stage timeouts/cancellation into `fetch()`, cooldown-throttled (`60s`) orphan-job sweep recovering wedged `running`/`validating` jobs into retryable `failed` state, bounded upstream envelope streaming in `providers.ts`, and `OllamaProvider` HTTP 400 schema fallback.
- **Prompt-Injection Boundaries (`src/server/factory/generators.ts`):** `buildBriefSummaryForPrompt` encloses untrusted brief metadata inside unique `<untrusted_content_brief>` tags while neutralizing embedded role/boundary breakout tags.

---

## 4. Observability & CI/CD Automation

- **Probes & Telemetry (`src/server/observability/`, `/api/health`, `/api/ready`):** Separate liveness (`/api/health`) and readiness (`/api/ready`) endpoints, deep-redacting structured JSON logger with `X-Request-Id` correlation, and in-process HTTP/Auth/RateLimit/AI provider/Factory job metrics.
- **CI Quality Gates ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)):** Automated pipeline on `main` pushes/PRs running `npm run typecheck`, `npm test -- --maxWorkers=4`, `npm audit --omit=dev --audit-level=high`, `npm run build`, `.next/static/chunks/` secret scan, standalone & CLI verification, Playwright E2E, and `db-backup-restore.mjs` backup/verify/restore smoke testing.
