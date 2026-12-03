# ArchVerse — Database Backup, Restore & Migration Guide

ArchVerse stores all learner accounts, sessions, enrollments, lesson progress, assessment attempts, AI Content Factory jobs, immutable versions, review decisions, published content, and audit logs in SQLite (`node:sqlite`, `WAL` mode, `schema_migrations` versions `1..3`).

---

## 1. Automated CLI (`scripts/db-backup-restore.mjs`)

Package scripts in [`package.json`](../../package.json):
- `npm run db:backup -- --out <backupPath> [--db <sourceDbPath>]`
- `npm run db:verify -- --in <backupPath> [--min-schema 3]`
- `npm run db:restore -- --in <backupPath> --to <targetDbPath> [--force]`

### 1.1 Creating a Safe Online Backup (Zero Downtime)
`backup` uses SQLite's atomic `VACUUM INTO ?` staged into a temporary file, runs `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, checks `schema_migrations >= 3` and all 11 required tables, computes SHA-256, and atomically renames to `--out`:

```bash
node scripts/db-backup-restore.mjs backup \
  --db /data/archverse-learning.db \
  --out /backups/archverse-$(date -u +%Y%m%dT%H%M%SZ).db
```

### 1.2 Verifying a Backup File
```bash
node scripts/db-backup-restore.mjs verify \
  --in /backups/archverse-latest.db
```
*(Note: `verify` opens the backup in read-only mode and expects `VACUUM INTO` / non-WAL backup files.)*

### 1.3 Restoring into a Target Database
**Always stop the ArchVerse server before restoring over the live database file** so no process holds an unlinked inode or active `-wal`/`-shm` lock. The CLI runs a `BEGIN EXCLUSIVE` active-lock check and refuses to overwrite an open database unless `--force` is passed:

```bash
# 1. Stop application container (Docker Compose / Fly)
docker compose stop archverse

# 2. Restore verified backup
node scripts/db-backup-restore.mjs restore \
  --in /backups/archverse-latest.db \
  --to /data/archverse-learning.db

# 3. Start application and verify /api/ready
docker compose start archverse
curl -fsS http://127.0.0.1/api/ready
```

---

## 2. Schema Migrations & Rollback Strategy

Migrations in [`src/server/learning/db.ts`](../../src/server/learning/db.ts) are **transactional, forward-only, and idempotent**:
1. `001_initial_learning_schema` — `learners`, `sessions`, `enrollments`, `lesson_progress`, `assessment_attempts`, `resume_state`
2. `002_phase8_ai_content_factory` — `learners.role`, `factory_jobs`, `factory_versions`, `factory_review_decisions`, `factory_published_content`, `factory_audit_logs`
3. `003_phase9_production_indexes_and_integrity` — composite indexes on `sessions`, `factory_versions`, `factory_published_content`, `factory_audit_logs`, `assessment_attempts`

**Migration Rollback Procedure:**  
Never run destructive `DROP TABLE` / `DROP COLUMN` rollbacks against production learner data. Instead:
1. Take a pre-upgrade `backup` snapshot before every release.
2. If an application release must be rolled back, stop the container, restore the pre-upgrade snapshot via `db-backup-restore.mjs restore`, and deploy the previous container image tag.

---

## 3. Verified Disaster-Recovery Drill & Observed RPO/RTO

Verified end-to-end against the standalone server (`node .next/standalone/server.js`) and `tests/unit/phase9DatabaseBackupAndMigrations.test.ts`:
- Online `VACUUM INTO` backup + SHA-256 + integrity/FK verification + atomic restore + server restart completed in `< 5 seconds` locally on test/staging datasets (`RTO < 1 minute` for single-volume `< 100 MB` databases).
- **RPO** depends on your scheduled backup cadence (e.g., hourly `VACUUM INTO` cron to S3/R2 gives `RPO <= 1 hour`; continuous Litestream WAL replication lowers RPO to seconds).
- Verified session cookies (`ARCHVERSE_SESSION_SECRET`), enrollments, lesson progress, promoted roles, and published AI Content Factory lessons survive backup and restore intact.
