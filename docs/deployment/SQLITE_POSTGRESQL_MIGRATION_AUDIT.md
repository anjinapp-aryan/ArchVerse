# ArchVerse — SQLite to PostgreSQL Migration Audit (Workstream A)

> **Audit Date:** 2026-12-03  
> **Scope:** Complete inventory of `node:sqlite`, `DatabaseSync`, SQLite-specific SQL/PRAGMAs, transactions, locking, initialization, and persistence call sites across `src/`, `scripts/`, and `tests/`.  
> **Goal:** Enable **Vercel + Neon PostgreSQL** (`DATABASE_PROVIDER=postgres`) while preserving local **SQLite** (`DATABASE_PROVIDER=sqlite`) support with zero duplicated business logic.

---

## 1. Direct `node:sqlite` & `DatabaseSync` Imports

| File | Symbol / Usage | Purpose | Production Vercel/Neon Posture |
| --- | --- | --- | --- |
| `src/server/learning/db.ts` | `import { DatabaseSync } from "node:sqlite"` | Singleton connection registry, `WAL`/`foreign_keys`/`busy_timeout` PRAGMAs, `withTransaction`, forward SQL migrations `1..3`, diagnostics | **Replace top-level import** with lazy dynamic `import("node:sqlite")` inside `SqliteDatabaseAdapter` only when `DATABASE_PROVIDER=sqlite`; route all services through `DatabaseAdapter`. |
| `src/server/learning/backup.ts` | `import { DatabaseSync } from "node:sqlite"` | Online `VACUUM INTO ?` SQLite backup, read-only `PRAGMA integrity_check`, atomic file restore | **Keep strictly SQLite-only** (not imported by Next.js API routes or Vercel runtime; only used by local/self-hosted SQLite ops & backup tests). |
| `scripts/db-backup-restore.mjs` | `import { DatabaseSync } from "node:sqlite"` | Standalone CLI for SQLite `backup`, `verify`, `restore` | **Keep SQLite-only** CLI (Neon uses Neon branching/PITR or `pg_dump`). |
| `scripts/promote-studio-role.mjs` | `import { DatabaseSync } from "node:sqlite"` | CLI to promote `learners.role` (`learner\|author\|reviewer\|admin`) | **Adapt** to support both `DATABASE_PROVIDER=sqlite` and `DATABASE_PROVIDER=postgres`. |

---

## 2. Persistence Call Sites Across Application & API Layer

| Layer / File | Current Coupling | Sync vs Async | Migration Action |
| --- | --- | --- | --- |
| `src/app/api/**` (`24` Route Handlers) | All export `runtime = "nodejs"` and `dynamic = "force-dynamic"`; handlers are already `async`. None directly import `node:sqlite` **except** `src/app/api/ready/route.ts`. | `async` | `ready/route.ts` must switch from `getDatabase()` + `PRAGMA quick_check` to `getDatabaseAdapter().getDiagnostics()`; all other handlers simply `await` async service/auth calls. |
| `src/app/**/page.tsx` (`11` App Router Pages) | **Zero** `@/server/` imports (verified via codebase scan). Pages render client views fetching `/api/*`. | React | No DB coupling; verify SSR/CSR boundaries remain clean for Vercel. |
| `src/server/learning/auth.ts` | Imports `getDatabase`, `withTransaction` from `./db`; executes synchronous `db.prepare(...).get/run` + `scryptSync`. | Sync | Refactor DB calls to `async` `DatabaseAdapter` (`queryOne`, `execute`, `transaction`), add async `scrypt` helpers (`hashPasswordAsync` / `verifyPasswordAsync`) while keeping sync `hashPassword` / `verifyPassword` for pure utility/tests. |
| `src/server/learning/learningRepository.ts` | Imports `getDatabase`; queries `enrollments`, `lesson_progress`, `assessment_attempts`, `resume_state`. | Sync | Refactor to `async` `DatabaseAdapter`; eliminate SQLite-only `rowid` ordering in `assessment_attempts`. |
| `src/server/learning/learningService.ts` | Imports `getDatabase`, `withTransaction`; transactional enroll, progress sync, and assessment grading. | Sync | Refactor to `async` using `adapter.transaction(...)` and async repository calls. |
| `src/server/factory/factoryRepository.ts` | Imports `getDatabase`, `withTransaction`; queries/mutates `factory_jobs`, `factory_versions`, `factory_review_decisions`, `factory_published_content`, `factory_audit_logs`; includes cooldown-throttled `recoverOrphanedFactoryJobsOnce`. | Sync | Refactor to `async` `DatabaseAdapter`; add PostgreSQL `FOR UPDATE SKIP LOCKED` lease-claiming & heartbeat queries in `claimNextQueuedFactoryJob` + stale-lease recovery. |
| `src/server/factory/pipeline.ts` | Imports `getDatabase`, `withTransaction`; executes 11-stage pipeline, atomic quota/idempotency checks, `startFactoryJobInBackground` in-memory `Map`, `cancelFactoryJob`, `submitReviewDecision`, `publishApprovedVersion`, `rollbackPublishedVersion`. | Mixed (`executeFactoryJob` is `async`; mutations are sync) | Refactor DB/pipeline methods to `async`; preserve sync/background mode for local dev while supporting dedicated external worker (`worker/factoryWorker.ts`) in production (`ARCHVERSE_FACTORY_EXECUTION_MODE=worker\|in-process`). |
| `src/server/factory/publishedCatalogBridge.ts` | Calls `listActivePublishedContent`, `getActivePublishedContentByLessonId`. | Sync | Refactor to `async` (`await getDynamicCatalogLearningPaths()`, etc.). |
| `src/instrumentation.ts` | Calls `recoverOrphanedFactoryJobsOnce()` and `SIGTERM`/`SIGINT` `closeAllDatabases()`. | `async register()` | Guard serverless environments (`VERCEL === "1"`): skip local background/SQLite assumptions on Vercel serverless while preserving graceful cleanup in persistent Node/worker processes. |
| `src/engine/**` | **Zero** `node:sqlite`, `fs`, `postgres`, or server DB imports (`learning`, `factory`, `simulation`, `lessons`, `lld`, `primitives`). | Pure TS | Preserve 100% untouched. |

---

## 3. Existing Schema Migrations (`1..3`) & SQLite-Specific SQL Inventory

| Migration | Tables / Indexes | SQLite-Specific Idioms Found | PostgreSQL Target Translation |
| --- | --- | --- | --- |
| `001_initial_learning_schema` | `learners`, `sessions`, `enrollments`, `lesson_progress`, `assessment_attempts`, `resume_state` | `TEXT` ISO timestamps; `REAL` scores/timestamps; `INTEGER CHECK (passed IN (0, 1))`; `rowid` implicit ordering on `assessment_attempts` | Use `TEXT` / `TIMESTAMPTZ` (normalized via adapter), `DOUBLE PRECISION` for `REAL`, `INTEGER CHECK (passed IN (0, 1))`, and add `seq_num BIGINT GENERATED ALWAYS AS IDENTITY` (or deterministic `submitted_at, attempt_id` ordering) so tie-breaking never relies on `rowid`. |
| `002_phase8_ai_content_factory` | `learners.role`, `factory_jobs`, `factory_versions`, `factory_review_decisions`, `factory_published_content`, `factory_audit_logs` | `ALTER TABLE learners ADD COLUMN role ...` with `PRAGMA table_info` guard; `*_json TEXT` columns; `UNIQUE (owner_learner_id, idempotency_key)` | Use `ALTER TABLE learners ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'learner'`; keep JSON columns as `TEXT` (or `JSONB` with uniform string/object parser); preserve all foreign keys, `ON DELETE CASCADE`, `CHECK`, and `UNIQUE` constraints. |
| `003_phase9_production_indexes_and_integrity` | 5 composite indexes (`idx_sessions_expires_revoked`, `idx_factory_versions_job_version`, `idx_factory_published_lesson_status`, `idx_factory_audit_job_created`, `idx_assessment_attempts_learner_submitted`) | Identical DDL (`CREATE INDEX IF NOT EXISTS ...`) | Identical DDL in PostgreSQL! |
| **New `004_phase9_worker_leases_and_postgres_readiness`** | `factory_jobs` worker lease columns + `idx_factory_jobs_claimable` | `ALTER TABLE factory_jobs ADD COLUMN worker_id TEXT`, `lease_expires_at`, `heartbeat_at`, `next_retry_at` | Enables lease-based job claiming (`FOR UPDATE SKIP LOCKED` in PostgreSQL, atomic `UPDATE` claim in SQLite), heartbeats, retry backoff, and worker stale-lease recovery. |

### Specific SQLite SQL / Runtime Constructs Requiring Translation
1. **`PRAGMA` Statements (`db.ts`, `ready/route.ts`):**
   - `PRAGMA journal_mode = WAL;`, `PRAGMA foreign_keys = ON;`, `PRAGMA busy_timeout = 5000;`, `PRAGMA quick_check;`, `PRAGMA table_info(...)`, `PRAGMA wal_checkpoint(TRUNCATE);`
   - **Action:** Encapsulate inside `SqliteDatabaseAdapter`; PostgreSQL adapter executes `SELECT 1 AS ok` for health checks, `information_schema.tables` for schema inspection, and `pg_stat_user_tables` / `COUNT(*)` for diagnostics.
2. **`sqlite_master` Queries (`db.ts:440`):**
   - **Action:** Replace in `PostgresDatabaseAdapter` with `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`.
3. **Transactions (`BEGIN IMMEDIATE`, `SAVEPOINT`, `db.isTransaction`):**
   - **Action:** `DatabaseAdapter.transaction(fn)` provides an isolated `TransactionContext` (`tx`) passed explicitly or bound via `AsyncLocalStorage` so nested service/repository calls automatically participate in the active transaction (`SAVEPOINT` in both SQLite and `postgres.js` `tx.savepoint(...)`) without connection mismatches!
4. **Result Change Counts (`result.changes`):**
   - **Action:** Normalize `ExecuteResult { readonly changes: number }` across both SQLite (`Number(res.changes ?? 0)`) and PostgreSQL (`res.count ?? 0` in `postgres.js`!).
5. **Positional Placeholders (`?` vs `$1, $2...`):**
   - **Action:** Implement a quote-aware `?` -> `$1, $2...` translator inside `PostgresDatabaseAdapter` so shared repository SQL works identically on both SQLite and PostgreSQL without duplicating SQL strings.
6. **`ON CONFLICT ... DO UPDATE` (`excluded.*`):**
   - Supported natively by **both** SQLite (`>= 3.24`) and PostgreSQL (`>= 9.5`)! Verify all `ON CONFLICT` clauses in `learningRepository.ts` match exact PostgreSQL unique constraints.
7. **`rowid` Tie-Breaker (`learningRepository.ts:177,370`):**
   - **Action:** Replace `ORDER BY submitted_at ASC, rowid ASC` with `ORDER BY submitted_at ASC, attempt_id ASC` (or add a dedicated `created_seq` / identity column in Migration 4? Actually `attempt_id` is UUID; adding `submitted_seq` or `attempt_seq`? Even cleaner: Migration 4 can leave `assessment_attempts` intact or use `submitted_at, attempt_id`, wait—if two attempts happen in the same millisecond in tests, let's check `phase7PersistenceAndAuth.test.ts` to see if same-ms order matters! Adding `attempt_seq` or keeping `rowid` in SQLite via `adapter.dialect` vs explicit `seq` column in `assessment_attempts`? Wait: in SQLite `ALTER TABLE ... ADD COLUMN` cannot add `AUTOINCREMENT`, whereas `submitted_at` + `attempt_id` or `adapter.dialect === "sqlite" ? "rowid" : "seq_num"` with `seq_num BIGINT GENERATED ALWAYS AS IDENTITY` in Postgres Migration 1/4 handles same-millisecond order deterministically in BOTH engines!).

---

## 4. Concurrency, Serverless & Data Integrity Risks Identified

1. **Vercel Serverless `node:sqlite` Crash / Ephemeral Data Loss:**
   - Vercel Serverless Functions run on ephemeral `/tmp` with zero cross-invocation filesystem persistence and read-only bundle paths. Running SQLite on Vercel would silently fail or lose all user data.
   - **Mitigation:** Fail fast on boot/DB init if `VERCEL === "1"` and `DATABASE_PROVIDER !== "postgres"` (unless an explicit local override is absent, i.e., require `DATABASE_PROVIDER=postgres` + `DATABASE_URL` when deployed to Vercel).
2. **Connection Pool Exhaustion on Vercel + Neon:**
   - Each Vercel serverless function instance spawns its own Node process; opening a large pool (`max: 10`) per lambda exhausts Neon's connection cap under concurrent bursts.
   - **Mitigation:** Use Neon's `-pooler` endpoint (`DATABASE_URL`) with `postgres(url, { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 10 })` (cached via `globalThis` singleton across warm invocations) for serverless traffic, and `DATABASE_URL_DIRECT` (`max: 1, prepare: true`) for CLI migrations.
3. **Long-Running AI Factory Jobs vs Vercel Hobby 300s `maxDuration`:**
   - Sequential 8-stage live LLM generation with repair retries can exceed proxy/function timeouts and relies on an in-memory `Map` (`BACKGROUND_TASKS_KEY`) that dies when a Vercel lambda freezes after returning `202 Accepted`.
   - **Mitigation:** Move production AI job execution to a dedicated standalone background worker (`src/server/worker/factoryWorker.ts` / `scripts/factory-worker.mjs`) claiming queued jobs from PostgreSQL via `SELECT ... FOR UPDATE SKIP LOCKED` with lease expiration + heartbeats, while preserving in-process `async: true` / sync mode for local SQLite dev and tests.
4. **Synchronous `scryptSync` Event-Loop Blocking:**
   - **Mitigation:** Introduce `hashPasswordAsync` / `verifyPasswordAsync` using `node:crypto` `scrypt` inside `auth.ts` for route handlers while keeping `scrypt$` hash format 100% compatible with existing password hashes.

---

## 5. Recommended Migration Strategy (Sequenced)

1. **Contract & Adapter Layer (`src/server/database/`):** Define `DatabaseAdapter`, `TransactionContext`, `DatabaseDialect`, `SqliteDatabaseAdapter` (lazy `node:sqlite`), `PostgresDatabaseAdapter` (`postgres.js` with pooled/direct support), and `PGliteDatabaseAdapter` (dev/test Postgres runner).
2. **PostgreSQL Migrations (`001`..`004`) + Migration CLI (`scripts/db-migrate.mjs`):** Mirror all tables, constraints, and indexes plus Phase 9 worker lease columns.
3. **Repository & Service Async Refactor:** Convert `auth.ts`, `learningRepository.ts`, `learningService.ts`, `factoryRepository.ts`, `pipeline.ts`, `publishedCatalogBridge.ts`, `/api/ready`, and all 24 API routes to `async` `DatabaseAdapter` calls using `AsyncLocalStorage` transaction propagation so nested transactions work transparently.
4. **Independent Background Worker (`src/server/worker/` + `scripts/factory-worker.mjs`):** Implement `FOR UPDATE SKIP LOCKED` / atomic lease claiming, heartbeat renewal, exponential backoff retries, cancellation awareness, stale-lease recovery, and graceful `SIGTERM`/`SIGINT` shutdown.
5. **Vercel + Neon Verification & Testing:** Run unit tests (SQLite), real PostgreSQL integration tests (`PGlite` across migrations, auth, progress, grading, concurrent workers, recovery, rollback), full Playwright E2E, `next build --webpack`, and independent review.
