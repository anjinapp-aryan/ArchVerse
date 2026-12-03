# Environment Configuration Reference

Copy [`.env.example`](../../.env.example) to `.env.local` for local development. `.env*` files (except `.env.example`) are gitignored and must never be committed.

## 1. Database Persistence

| Variable | Default | Production (Vercel + Neon) | Notes |
|---|---|---|---|
| `DATABASE_PROVIDER` | Auto (`postgres` if `DATABASE_URL` starts with `postgres://` / `postgresql://`, else `sqlite`) | `postgres` | Fails fast if `sqlite` or omitted on `VERCEL=1` |
| `DATABASE_URL` | *(unset)* | Neon `-pooler` URL (`?sslmode=require`) | Used for app serverless queries (`prepare: false`, `max: 1` on `VERCEL=1`) |
| `DATABASE_URL_DIRECT` | Falls back to `DATABASE_URL` | Neon direct URL (no `-pooler`) | Used by `PostgresDatabaseAdapter` auto-migrations & `scripts/db-migrate.mjs` |
| `ARCHVERSE_PG_MAX_CONNECTIONS` | `1` on `VERCEL=1`, `5` locally | Omit (`1`) on Vercel | Clamped to `1..20` |
| `ARCHVERSE_DB_PATH` | `./data/archverse-learning.db` | Unused when `postgres` | Local SQLite WAL file path |

## 2. Authentication & HTTP Security

| Variable | Default | Production Requirement | Notes |
|---|---|---|---|
| `ARCHVERSE_SESSION_SECRET` | Ephemeral random key (non-production) | **Required (>= 32 chars)** | Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ARCHVERSE_REQUIRE_SESSION_SECRET` | `"false"` | `"true"` | Causes `/api/ready` to return `503` and rejects unsigned sessions if missing or `< 32` chars |
| `ARCHVERSE_TRUST_PROXY` | `"false"` (`VERCEL=1` implies trusted) | Set `"true"` behind reverse proxies | Governs edge IP extraction for rate limiting |
| `ARCHVERSE_ENABLE_HSTS` | `"false"` | `"true"` | Adds `Strict-Transport-Security` header in HTTPS production |
| `ARCHVERSE_RATE_LIMIT_AUTH_MAX` | `25` | `25` (or tune per traffic) | Requests per IP per 60s window on auth endpoints |
| `ARCHVERSE_RATE_LIMIT_LEARNING_MAX` | `120` | `120` | Requests per IP per 60s window on learning endpoints |

## 3. AI Content Factory & Background Worker

| Variable | Default | Production Recommendation | Notes |
|---|---|---|---|
| `ARCHVERSE_FACTORY_EXECUTION_MODE` | `"worker"` on `VERCEL=1`, else `"in-process"` | `"worker"` | `"worker"` leaves async runs queued (`202 queuedForWorker: true`) for `npm run factory:worker` |
| `ARCHVERSE_WORKER_POLL_INTERVAL_MS` | `2000` (example `4000` for free tier) | `4000` - `10000` | Poll cadence to stay well within Neon compute hours |
| `ARCHVERSE_WORKER_LEASE_MS` | `60000` | `90000` | Worker claim lease TTL |
| `ARCHVERSE_WORKER_HEARTBEAT_MS` | `15000` | `15000` | Lease renewal interval |
| `ARCHVERSE_MAX_CONCURRENT_FACTORY_JOBS` | `2` | `1` - `2` | Global active generation cap |
| `ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER` | `20` | `10` - `20` (`0` = unlimited) | Per-user 24h job creation quota |
| `ARCHVERSE_DAILY_FACTORY_TOKENS` | `250000` | Optional token cap | Summed 24h token usage ceiling |
| `ARCHVERSE_FACTORY_ORPHAN_THRESHOLD_MS` | `900000` (15 min) | `900000` | Stale job recovery threshold |
| `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS` | *(unset)* | Unset in prod (`npm run studio:promote` instead) | Comma-separated emails granted `reviewer` on registration |
| `GEMINI_API_KEY` / `OPENAI_COMPAT_*` / `OLLAMA_*` | *(unset; `mock` always available)* | Optional BYO key | Server-only; never prefixed with `NEXT_PUBLIC_` |
