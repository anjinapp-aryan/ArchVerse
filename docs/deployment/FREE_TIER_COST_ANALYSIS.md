# Vercel Hobby + Neon Free Tier Cost & Scale Analysis ($0/month Prototype)

ArchVerse is engineered to run end-to-end as a working prototype at **$0/month** on Vercel Hobby + Neon Free Tier.

## Cost Breakdown

| Component | Tier | Estimated Cost | ArchVerse Safeguards |
|---|---|---|---|
| Web Frontend & API Routes | Vercel Hobby | **$0/month** | Static pages prerendered (`/`, `/learn`, `/dashboard`, `/studio`, etc.); SSR/API strictly Node.js serverless |
| Managed PostgreSQL | Neon Free Tier | **$0/month** | Pooled `-pooler` endpoint with `max: 1` per serverless isolate; `idle_timeout: 20s` lets Neon scale-to-zero cleanly |
| Auth & Progress | Built-in `scrypt` + signed HMAC cookies | **$0/month** | Zero external paid Auth/SaaS dependencies |
| AI Generation (Testing/Dev) | Built-in `mock` provider | **$0/month** | Deterministic 11-stage generator works completely offline |
| AI Generation (Optional LLM) | BYO Gemini Free Tier / Groq / Local Ollama | **$0/month** (or usage-billed if paid key used) | Protected by `ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER`, `ARCHVERSE_DAILY_FACTORY_TOKENS`, `ARCHVERSE_MAX_CONCURRENT_FACTORY_JOBS` |

## Preventing Free-Tier Quota Exhaustion

1. **Neon Compute Hours / Active Time**:
   - No background timers run inside Next.js API routes. When idle, `PostgresDatabaseAdapter` (`idle_timeout: 20` seconds) closes idle connections so Neon suspends compute cleanly.
   - When running the standalone worker continuously against Neon Free Tier, configure `--poll-ms 10000` (or `60000`) or trigger `scripts/factory-worker.mjs --once` on demand so the worker does not keep Neon compute continuously awake 24/7.
2. **Connection Limits**:
   - On `VERCEL=1`, `resolveMaxPoolSize()` locks `PostgresDatabaseAdapter` pool `max` to `1` per serverless function instance and routes queries through Neon's `-pooler` (`PgBouncer`, `prepare: false`).
3. **Egress & Storage**:
   - Static lesson blueprints remain in TypeScript (`src/engine/**`), so only dynamic generated lessons and learner state live in PostgreSQL.
   - `pruneStaleAnonymousLearners()` cleans abandoned guest accounts and cascaded progress rows.
   - Handle Neon quota/suspension errors (`SQLSTATE 53000` / HTTP `402`) without crashing via structured error handling in `/api/ready` and `handleRouteError()`.
