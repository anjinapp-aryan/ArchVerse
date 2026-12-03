# ArchVerse — Production Rollback Guide

ArchVerse supports rollback at two distinct layers: **Content Rollback** (for AI-published lessons) and **Release/Infrastructure Rollback** (for application or database upgrades).

---

## 1. AI Published Content Rollback (Zero Downtime)

If a newly published AI Content Factory lesson has a pedagogical or rendering issue:
1. Open `/studio` as a `reviewer` or `admin`, select the job, and click **Roll Back** (or `POST /api/factory/jobs/[jobId]/rollback`).
2. Optionally pass `{ "promoteVersionId": "<prior-approved-version-id>" }` to immediately restore an earlier approved version while marking the problematic publication `rolled-back`.
3. Static built-in Phase 5/6/7 curriculum paths and `lesson-request-journey` are immutable and cannot be overwritten or deleted by Studio publications.

---

## 2. Application & Database Release Rollback

### 2.1 Docker Compose Rollback
```bash
# 1. Stop current app container
docker compose stop archverse

# 2. If schema/data rollback is needed, restore pre-release backup
node scripts/db-backup-restore.mjs restore \
  --in /backups/archverse-pre-release.db \
  --to /data/archverse-learning.db

# 3. Check out previous release tag/commit and rebuild/start
git checkout <previous-release-tag>
docker compose up -d --build archverse

# 4. Verify readiness
curl -fsS http://127.0.0.1/api/ready
```

### 2.2 Fly.io Rollback
```bash
# List recent releases
fly releases -a archverse-app

# Roll back image to previous stable release version
fly deploy --image <previous-registry-image> -a archverse-app

# Verify readiness and logs
fly status -a archverse-app
curl -fsS https://<your-app>.fly.dev/api/ready
```
*(If a database restore is also required on Fly.io, scale machine count to `0` or SSH into the single machine while the app process is stopped, restore via `scripts/db-backup-restore.mjs restore`, and restart.)*
