# PostgreSQL Migration Guide (`node:sqlite` -> Neon PostgreSQL)

ArchVerse keeps `POSTGRES_MIGRATIONS` and `SQLITE_MIGRATIONS` version-locked (`001` through `004`).

## Schema Migrations (`001` - `004`)

| Version | Name | Purpose |
|---|---|---|
| `1` | `001_initial_learning_schema` | Core learners, auth sessions, enrollments, lesson progress, assessment attempts (`seq_num` in Postgres), resume state |
| `2` | `002_phase8_ai_content_factory` | AI Content Factory jobs, immutable content versions, review decisions, published catalog bindings, audit logs |
| `3` | `003_phase9_production_indexes_and_integrity` | Session expiry/revocation indexes, factory audit/publication lookup indexes, learner submission indexes |
| `4` | `004_phase9_worker_leases_and_postgres_readiness` | `worker_id`, `lease_expires_at`, `heartbeat_at`, `next_retry_at` columns and claimable/lease indexes |

## Applying & Inspecting Migrations

Use the zero-build migration CLI (`scripts/db-migrate.mjs`):

```bash
# Check migration status against Neon PostgreSQL (uses DATABASE_URL_DIRECT when set)
node --env-file=.env.local scripts/db-migrate.mjs status

# Dry-run without mutating the database
node --env-file=.env.local scripts/db-migrate.mjs --dry-run

# Apply pending forward migrations inside a PostgreSQL advisory lock (pg_advisory_xact_lock)
node --env-file=.env.local scripts/db-migrate.mjs apply
# Or via npm script (when DATABASE_PROVIDER / DATABASE_URL env vars are exported):
npm run db:migrate -- apply
```

### Direct vs Pooled URLs

- Set `DATABASE_URL` to your Neon **pooled** (`-pooler`) URL for runtime Serverless queries (`prepare: false`).
- Set `DATABASE_URL_DIRECT` to your Neon **direct** (non-pooler) URL so migrations execute safely outside PgBouncer transaction pooling inside `pg_advisory_xact_lock(726491023)`.

## Migrating Local SQLite Data to PostgreSQL

ArchVerse treats local SQLite (`./data/archverse-learning.db`) as development storage and Neon PostgreSQL as production persistence. To promote accounts on Neon PostgreSQL after deployment:

1. Run `node --env-file=.env.local scripts/db-migrate.mjs apply` to create schema `001`..`004`.
2. Register your Studio user through `/auth` or `/api/auth/register`.
3. Promote that account role directly on PostgreSQL:

```bash
node --env-file=.env.local scripts/promote-studio-role.mjs --email studio-admin@example.com --role admin --provider postgres
```
