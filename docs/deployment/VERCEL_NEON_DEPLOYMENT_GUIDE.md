# Vercel + Neon PostgreSQL Deployment Guide

Target architecture for `$0/month` prototype hosting on **Vercel Hobby + Neon Free Tier**:

1. **GitHub** holds source code (`main` branch).
2. **Vercel** builds and serves the Next.js App Router frontend and Node.js API Route Handlers (`export const runtime = "nodejs"`).
3. **Neon PostgreSQL** persists all Phase 7 learning/auth state and Phase 8/9 AI Content Factory jobs, immutable versions, and published lessons.
4. **Standalone Worker** (`npm run factory:worker`) polls `factory_jobs` from any Node 22/24 host (GitHub Actions schedule, free container VM, or local operator machine) when async Content Studio generation is used, keeping Vercel serverless functions fast and within execution limits.

## Step 1: Provision Neon PostgreSQL

1. Create a Neon project and obtain both:
   - Pooled connection string (`-pooler` hostname) -> `DATABASE_URL`
   - Direct connection string (standard hostname without `-pooler`) -> `DATABASE_URL_DIRECT`
2. Apply schema migrations `001`..`004` from your workstation or CI:

```bash
node --env-file=.env.local scripts/db-migrate.mjs status
node --env-file=.env.local scripts/db-migrate.mjs apply
```

## Step 2: Configure Vercel Project Environment Variables

In the Vercel Dashboard (**Settings -> Environment Variables**), configure:

- `DATABASE_PROVIDER=postgres`
- `DATABASE_URL=<Neon pooled connection string>` (Sensitive)
- `DATABASE_URL_DIRECT=<Neon direct connection string>` (Sensitive)
- `ARCHVERSE_SESSION_SECRET=<64-char hex secret>` (Sensitive)
- `ARCHVERSE_REQUIRE_SESSION_SECRET=true`
- `ARCHVERSE_ENABLE_HSTS=true`
- `ARCHVERSE_FACTORY_EXECUTION_MODE=worker`
- Optional AI provider credentials (`GEMINI_API_KEY`, `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`) if using real LLM generation instead of the built-in `mock` provider.

Note: `next.config.ts` automatically skips `output: "standalone"` when `VERCEL=1` and keeps `serverExternalPackages: ["postgres", "node:sqlite"]`.

## Step 3: Deploy & Verify Readiness

1. Trigger a Vercel deployment from GitHub (or `vercel deploy`).
2. Verify runtime health & database schema readiness:
   - `GET /api/health` -> HTTP `200` (`status: "ok"`)
   - `GET /api/ready` -> HTTP `200` (`status: "ready"`, `migrationsApplied: 4`, `databaseProvider: "postgres"`)
3. Promote the first Studio admin via direct PostgreSQL connection:

```bash
DATABASE_PROVIDER=postgres DATABASE_URL_DIRECT="<direct-url>" \
  node scripts/promote-studio-role.mjs --email admin@yourdomain.com --role admin
```

4. Start a background worker whenever running asynchronous AI generation jobs:

```bash
node --env-file=.env.local scripts/factory-worker.mjs --poll-ms 4000
```
