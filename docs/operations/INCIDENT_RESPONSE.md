# ArchVerse — Observability & Incident Response Playbook

ArchVerse emits structured, single-line JSON logs to `stdout`/`stderr` (`src/server/observability/logger.ts`), tracks in-process operational telemetry (`metrics.ts`), and exposes liveness/readiness HTTP probes.

---

## 1. Health & Readiness Endpoints

- **`GET /api/health` (Liveness):** Returns `200 OK` (`{ status: "ok", service: "archverse", version, uptimeSec, nodeVersion, requestId }`) without hitting SQLite or AI providers. Use for container `HEALTHCHECK`.
- **`GET /api/ready` (Readiness):** Returns `200 ready` or `503 not-ready` after verifying:
  - SQLite reachability & `PRAGMA quick_check === "ok"`
  - `schema_migrations >= 3`
  - `ARCHVERSE_SESSION_SECRET` presence and length (`>= 32` chars) when `ARCHVERSE_REQUIRE_SESSION_SECRET=true`
  - Non-sensitive configuration summary (`proxyTrust`, `aiProviders` configured flags, startup warnings)

---

## 2. Inspecting Structured Logs

Every log entry includes `timestamp`, `level` (`info|warn|error`), `event`, `requestId`, `route`, and `durationMs`, with automatic recursive redaction of passwords, session tokens, cookies, API keys, emails, and assessment answer keys.

```bash
# Docker Compose
docker compose logs -f archverse | grep -E '"level":"(warn|error)"'

# Fly.io
fly logs -a archverse-app
```

---

## 3. Common Incident Playbooks

### 3.1 `/api/ready` Returns `503` (`sessionSecretBlocking: true`)
- **Cause:** `ARCHVERSE_REQUIRE_SESSION_SECRET=true` is set, but `ARCHVERSE_SESSION_SECRET` is missing or `< 32` characters.
- **Fix:** Generate a 64-char hex secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), set it in `.env` / `fly secrets set`, and restart the service.

### 3.2 `/api/ready` Returns `503` (`database.ok: false`)
- **Cause:** Volume not mounted at `/data`, wrong `ARCHVERSE_DB_PATH`, permissions issue (`node` user UID mismatch), or corrupt SQLite file.
- **Fix:** Verify `/data` mount ownership (`chown -R node:node /data`), inspect `PRAGMA quick_check`, or restore latest verified backup using [`DATABASE_BACKUP_RESTORE.md`](./DATABASE_BACKUP_RESTORE.md).

### 3.3 `403 INVALID_ORIGIN` on Login/Mutations Behind Reverse Proxy
- **Cause:** TLS terminates at Fly/Caddy/Nginx, but `ARCHVERSE_TRUST_PROXY=true` is not set, causing `assertSameOrigin()` to compare `https://` Origin against internal `http://` URL.
- **Fix:** Set `ARCHVERSE_TRUST_PROXY=true` in runtime environment and restart.

### 3.4 AI Content Factory Jobs Stuck in `running` / `validating`
- **Cause:** Container crash/OOM mid-generation or hung external provider.
- **Built-In Mitigation:** `src/instrumentation.ts` runs startup orphan recovery on boot, and `recoverOrphanedFactoryJobsOnce` sweeps stale jobs (`> ARCHVERSE_FACTORY_ORPHAN_THRESHOLD_MS`, default 15 min) every 60s into retryable `failed` state.
- **Operator Action:** Inspect logs for `factory.job.orphan_recovered` or `factory.provider_error`, verify provider API key/endpoint, and retry or cancel the job in `/studio`.

### 3.5 `429 RATE_LIMITED` or `FACTORY_QUOTA_EXCEEDED`
- **Cause:** Client/IP exceeded sliding-window rate limits or Studio user hit 24h job/token/concurrency caps.
- **Fix:** Confirm legitimate traffic vs abuse; adjust `ARCHVERSE_RATE_LIMIT_*`, `ARCHVERSE_MAX_CONCURRENT_FACTORY_JOBS`, or `ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER` if capacity permits.
