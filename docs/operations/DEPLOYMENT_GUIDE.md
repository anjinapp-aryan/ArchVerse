# ArchVerse — Production Deployment Guide

> **Selected Deployment Model:** **Model A / Model C — Single-Instance Persistent Node.js 24 Container (`output: "standalone"`) with Attached Persistent Block Volume (`/data`)**.  
> **Primary Targets:** Fly.io (`fly.toml`) or Self-Hosted Docker Compose + Caddy 2 (`docker-compose.yml` + `Caddyfile`).  
> **See Architecture Rationale:** [`docs/research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md`](../research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md).

---

## 1. Prerequisites & Build Architecture

- **Runtime:** `Node.js 24.14.1` (multi-stage `node:24.14.1-slim` image in [`Dockerfile`](../../Dockerfile))
- **Framework:** `Next.js 16.4.6` compiled with `next build --webpack` (`output: "standalone"`, `serverExternalPackages: ["node:sqlite"]`)
- **Persistence:** Built-in `node:sqlite` (`WAL` mode, `PRAGMA foreign_keys = ON`, `PRAGMA busy_timeout = 5000`, schema migrations `1..3`) mounted on `/data/archverse-learning.db`
- **Important Next.js Standalone Note:**
  - Because `next.config.ts` sets `output: "standalone"`, run the production server with `node .next/standalone/server.js` (after copying `.next/static` to `.next/standalone/.next/static`), **not** `next start`.
  - `nextConfig.headers()` is evaluated at **`next build` time**. For HTTPS deployments that want HSTS emitted directly by Next.js, pass `--build-arg ARCHVERSE_ENABLE_HSTS=true` (already configured in `fly.toml` `[build.args]`, and configurable via `ARCHVERSE_ENABLE_HSTS` in `docker-compose.yml`).

---

## 2. Option A: Self-Hosted Docker Compose + Caddy 2 (Recommended Zero Vendor Lock-In)

### 2.1 Initial Setup
1. Copy `.env.example` to `.env` and set required secrets:
   ```bash
   cp .env.example .env
   node -e "console.log('ARCHVERSE_SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))" >> .env
   ```
2. Set production flags in `.env`:
   ```env
   ARCHVERSE_DOMAIN=archverse.example.com
   ARCHVERSE_ENABLE_HSTS=true
   ARCHVERSE_TRUST_PROXY=true
   ARCHVERSE_REQUIRE_SESSION_SECRET=true
   ```
   *(Leave `ARCHVERSE_DOMAIN` unset for plain `:80` local/LAN smoke testing without DNS/TLS.)*
3. *(Optional)* Enable local Ollama AI generation via the `local-ai` profile:
   ```env
   OLLAMA_BASE_URL=http://ollama:11434
   OLLAMA_MODEL=qwen2.5:14b
   ```
4. Build and start:
   ```bash
   docker compose build
   docker compose up -d
   # Optional local Ollama:
   # docker compose --profile local-ai up -d
   ```
5. Verify health & readiness:
   ```bash
   curl -fsS http://127.0.0.1/api/health
   curl -fsS http://127.0.0.1/api/ready
   ```

### 2.2 Promoting a Studio Reviewer/Admin Account
Avoid keeping `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS` enabled permanently in production. After registering the operator account via `/register`, promote it inside the running container:
```bash
docker compose exec archverse node scripts/promote-studio-role.mjs --email operator@example.com --role admin
```

---

## 3. Option B: Fly.io Single-Machine Persistent Volume (`fly.toml`)

1. Install `flyctl` and authenticate (`fly auth login`).
2. Update `app = "archverse-app"` in [`fly.toml`](../../fly.toml) to a unique app name.
3. Create the persistent NVMe volume in the matching `primary_region`:
   ```bash
   fly volumes create archverse_data --region iad --size 1
   ```
4. Configure production secrets (never commit secrets into `fly.toml`):
   ```bash
   fly secrets set ARCHVERSE_SESSION_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
   # Optional AI keys:
   # fly secrets set GEMINI_API_KEY="your-key"
   ```
5. Deploy with `strategy = "immediate"` (single machine bound to the SQLite volume; `max_machines_running = 1` / `min_machines_running = 1`):
   ```bash
   fly deploy
   ```
6. Verify deployment:
   ```bash
   fly status
   curl -fsS https://<your-app>.fly.dev/api/health
   curl -fsS https://<your-app>.fly.dev/api/ready
   ```

---

## 4. Why Ephemeral Serverless (Vercel / Render Free / Cloudflare Workers) Is Not Used Currently

- `node:sqlite` requires a POSIX-compliant persistent local block volume for `WAL`/`-shm` durability.
- Ephemeral serverless disks (`/tmp` on Vercel / Render Free) wipe learner and Studio data on cold starts and risk split-brain locks across concurrent instances.
- Cloudflare Workers `nodejs_compat` stubs `node:sqlite` (throws at runtime) and caps Free CPU at `10 ms` / bundle at `3 MiB`.
- If horizontal multi-replica scaling (`replicas >= 2`) is ever required in the future, follow the documented `postgres.js` + `drizzle-orm` + Neon PostgreSQL repository migration path in [`PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md`](../research/PHASE_9_PRODUCTION_ARCHITECTURE_AUDIT.md).
