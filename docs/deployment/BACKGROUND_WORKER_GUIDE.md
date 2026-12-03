# Standalone AI Content Factory Background Worker Guide

ArchVerse separates HTTP request handling from multi-stage AI generation so Vercel serverless functions never hold open long-running generation loops.

## Architecture

- **Implementation**: [`src/server/worker/factoryWorker.ts`](../../src/server/worker/factoryWorker.ts)
- **CLI Entrypoint**: [`scripts/factory-worker.mjs`](../../scripts/factory-worker.mjs) (uses Node 24 native TypeScript `registerHooks` — zero extra build step)
- **NPM Script**: `npm run factory:worker`

## Execution Flow

1. **HTTP Queueing (`ARCHVERSE_FACTORY_EXECUTION_MODE=worker`)**:
   - `POST /api/factory/jobs` (`autoRun: true, async: true`), `POST /api/factory/jobs/[jobId]/run?async=true`, and `POST /api/factory/jobs/[jobId]/regenerate?async=true` leave jobs queued in PostgreSQL/SQLite and return HTTP `202` with `{ accepted: true, queuedForWorker: true, job }`.
2. **Atomic Claiming (`claimNextQueuedFactoryJob`)**:
   - **PostgreSQL**: Uses `FOR UPDATE SKIP LOCKED` with `LIMIT 1` inside a transaction (`WHERE status = 'queued' AND (next_retry_at IS NULL OR next_retry_at <= ?)`), setting `status = 'running'`, `worker_id`, `lease_expires_at`, and `heartbeat_at`. Zero duplicate claims even across concurrent workers.
   - **SQLite**: Uses a serialized `BEGIN IMMEDIATE` transaction.
3. **Heartbeat Leases & Execution (`executeClaimedFactoryJobForWorker`)**:
   - Periodic `setInterval` heartbeats + stage-boundary callbacks invoke `renewFactoryJobLease()` while active.
   - On completion, `worker_id`, `lease_expires_at`, and `heartbeat_at` are cleared and `active_version_id` is linked atomically.
4. **Transient Retries & Expired Lease Recovery**:
   - Retryable errors (`ProviderError.retryable`, HTTP `408`/`429`/`5xx`, timeouts, transient network errors) schedule `next_retry_at` with bounded exponential backoff + jitter up to `--max-retries` (default `3`).
   - Periodic `recoverOrphanedFactoryJobs()` recovers both stale `updated_at` and expired `lease_expires_at` jobs into retryable `failed` state.
5. **Graceful Shutdown**:
   - On `SIGTERM`/`SIGINT`/`AbortSignal`, the worker stops claiming new jobs, drains active jobs up to `--shutdown-timeout-ms` (default `30000`), and calls `closeAllDatabaseAdapters()`.

## Operator CLI Usage

```bash
# Drain currently queued jobs once and exit (ideal for scheduled cron/GitHub Actions)
node --env-file=.env.local scripts/factory-worker.mjs --once

# Run continuous worker loop with Neon-friendly 4s poll cadence
node --env-file=.env.local scripts/factory-worker.mjs --poll-ms 4000 --concurrency 2 --lease-ms 90000
```
