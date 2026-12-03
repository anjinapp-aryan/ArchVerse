# ArchVerse Database Architecture

ArchVerse supports dual database backends behind a single asynchronous `DatabaseAdapter` abstraction in [`src/server/database/`](../../src/server/database/index.ts):

| Mode | Driver | Intended Deployment | Connection Strategy |
|---|---|---|---|
| `postgres` | [`postgres`](https://github.com/porsager/postgres) (`PostgresDatabaseAdapter`) | **Vercel Serverless + Neon PostgreSQL (Production)** | Pooled `-pooler` `DATABASE_URL` (`prepare: false`, `max: 1` on `VERCEL=1`) + `DATABASE_URL_DIRECT` for DDL migrations |
| `sqlite` | Node built-in `node:sqlite` (`SqliteDatabaseAdapter`) | **Local Dev & Single-Node Docker** | File path (`ARCHVERSE_DB_PATH`) with WAL journal mode, foreign keys, `busy_timeout = 5000` |
| `postgres` (Test) | `@electric-sql/pglite` (`PGliteDatabaseAdapter`) | **Automated Vitest Integration** | Isolated WASM PostgreSQL instance via `setDatabaseAdapterOverride(...)` |

## Provider Selection & Fail-Fast Rules

Provider selection lives in `resolveDatabaseProvider()` (`src/server/database/index.ts`):

1. If `DATABASE_PROVIDER` is `"postgres"` or `"postgresql"` -> selects `"postgres"`.
2. If `DATABASE_PROVIDER` is `"sqlite"` -> throws `DatabaseConfigurationError` on `VERCEL=1` (unless `ARCHVERSE_ALLOW_EPHEMERAL_SQLITE=true`), otherwise selects `"sqlite"`.
3. If `DATABASE_PROVIDER` has any other non-empty string -> throws `DatabaseConfigurationError`.
4. If unset, `postgres://` or `postgresql://` in `DATABASE_URL` selects `"postgres"`.
5. If unset and `VERCEL=1` -> throws `DatabaseConfigurationError` (never silently falls back to ephemeral SQLite on serverless).
6. Otherwise defaults to `"sqlite"`.

## Transaction & Async Context Model

- Both `SqliteDatabaseAdapter` and `PostgresDatabaseAdapter` expose `transaction(fn)` using `AsyncLocalStorage` so nested service/repository calls automatically participate in the enclosing transaction and savepoints.
- SQLite serializes top-level write transactions with `BEGIN IMMEDIATE` and nested scopes with `SAVEPOINT`.
- PostgreSQL executes transactions via Postgres.js `sql.begin(...)` and nested scopes via `tx.savepoint(...)`.

## Schema Parity (`001` through `004`)

Both dialects define matching tables across 12 relations (`schema_migrations` + 11 application tables in `ARCHVERSE_PERSISTED_TABLES`):

- **Phase 7 Learning Platform**: `learners`, `sessions`, `enrollments`, `lesson_progress`, `assessment_attempts`, `resume_state`
- **Phase 8/9 AI Content Factory**: `factory_jobs`, `factory_versions`, `factory_review_decisions`, `factory_published_content`, `factory_audit_logs`

Dialect differences are isolated inside [`sqliteMigrations.ts`](../../src/server/database/migrations/sqliteMigrations.ts) and [`postgresMigrations.ts`](../../src/server/database/migrations/postgresMigrations.ts):

- Timestamps: `TIMESTAMPTZ` in PostgreSQL vs ISO-8601 `TEXT` in SQLite (normalized with `toIsoTimestamp` / `toNullableIsoTimestamp`).
- JSON payloads: `JSONB` in PostgreSQL vs `TEXT` in SQLite (normalized with `parseJsonValue`).
- Attempt ordering: `seq_num BIGINT GENERATED ALWAYS AS IDENTITY` in PostgreSQL vs SQLite `rowid`.
- Boolean columns: `passed INTEGER CHECK (passed IN (0, 1))` stored consistently as `0`/`1` integers across both dialects.
- Worker lease & backoff columns (Migration `004`): `worker_id`, `lease_expires_at`, `heartbeat_at`, `next_retry_at`, plus partial/composite indexes `idx_factory_jobs_claimable` and `idx_factory_jobs_active_lease`.
