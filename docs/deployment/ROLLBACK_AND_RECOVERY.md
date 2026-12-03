# Rollback & Recovery Procedures

## 1. Published AI Lesson Rollback (Zero-Downtime)

ArchVerse keeps all `factory_versions` rows immutable in PostgreSQL (`factory_published_content` simply points to `version_id`):

- In `/studio` or via `POST /api/factory/jobs/[jobId]/rollback`:
  - Marks the active `published` record `rolled-back` (`rolled_back_at = NOW()`).
  - Restores the previous published version for that `target_lesson_id` if one existed, or cleanly returns static catalog routes (`LEARNING_PATHS`) to their baseline.
  - Emits an immutable `factory_audit_logs` entry.

## 2. Database Recovery (Neon Point-in-Time Restore / Branching)

For production Neon PostgreSQL:

1. **Instant Branch Restore (Neon PITR)**:
   - Create a Neon recovery branch from a timestamp prior to any accidental change, verify with `node --env-file=.env.local scripts/db-migrate.mjs status`, and promote or switch `DATABASE_URL` / `DATABASE_URL_DIRECT` on Vercel.
2. **Stuck Worker Job Recovery**:
   - Expired worker leases (`lease_expires_at`) and stale jobs (`ARCHVERSE_FACTORY_ORPHAN_THRESHOLD_MS`) are automatically recovered into retryable `failed` status by `recoverOrphanedFactoryJobs()` during worker ticks or server startup.
   - Recover manually by calling `runFactoryWorkerTick()` or restarting `npm run factory:worker`.

## 3. Application Deployment Rollback (Vercel)

1. In Vercel Dashboard (**Deployments**), select the previous known-good deployment and click **Instant Rollback**.
2. Schema migrations `001`..`004` are strictly additive/backward-compatible with recent releases; inspect schema state anytime via `scripts/db-migrate.mjs status`.

## 4. Local SQLite Backup & Restore

For local/single-node SQLite deployments:

```bash
npm run db:backup -- --out ./backups/archverse-$(date +%F).db
npm run db:verify -- --in ./backups/archverse-backup.db
npm run db:restore -- --in ./backups/archverse-backup.db --to ./data/archverse-learning.db
```
