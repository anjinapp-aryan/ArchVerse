# ArchVerse — Production Release Checklist

Execute every gate below before promoting a release to production.

---

## 1. Pre-Release Code & CI Verification
- [ ] `npm run typecheck` (`tsc --noEmit`) exits `0`.
- [ ] `npm test` (`vitest run`, `maxWorkers: 4`) passes all unit & integration tests (Phases 1–9).
- [ ] `npm audit --omit=dev --audit-level=moderate` reports `0` high/critical production vulnerabilities (or documented remediation).
- [ ] `npm run build` (`next build --webpack` with `output: "standalone"`) succeeds cleanly.
- [ ] Client bundle secret scan confirms zero matches for `STANDALONE_ASSESSMENTS`, `GEMINI_API_KEY`, `OPENAI_COMPAT_API_KEY`, or `ARCHVERSE_SESSION_SECRET` in `.next/static/chunks/`.
- [ ] `npm run test:e2e` passes all Playwright Chromium specs (Phases 2–9, including responsive `1440`/`1280`/`768`/`390`/`360` and WebGL QA).

## 2. Configuration & Secrets Hygiene
- [ ] `ARCHVERSE_SESSION_SECRET` is a unique, randomly generated `>= 32`-character secret (never `.env.example` placeholder).
- [ ] `ARCHVERSE_REQUIRE_SESSION_SECRET=true` is enabled.
- [ ] `ARCHVERSE_TRUST_PROXY=true` is enabled when behind Caddy, Fly.io, or Nginx TLS termination.
- [ ] `ARCHVERSE_ENABLE_HSTS=true` is passed at build time (`--build-arg ARCHVERSE_ENABLE_HSTS=true` or `fly.toml` `[build.args]`) for HTTPS production builds.
- [ ] `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS` is unset in production (use `scripts/promote-studio-role.mjs` for explicit role promotion).
- [ ] Persistent block volume is mounted at `/data` and `ARCHVERSE_DB_PATH=/data/archverse-learning.db`.

## 3. Pre-Deploy Backup & Post-Deploy Smoke Checks
- [ ] Take a pre-deploy SQLite backup (`node scripts/db-backup-restore.mjs backup ...`) and verify it (`verify`).
- [ ] Deploy single-instance container (`strategy = "immediate"` / `docker compose up -d --build`).
- [ ] Confirm `GET /api/health` returns `200 {"status":"ok"}`.
- [ ] Confirm `GET /api/ready` returns `200 {"status":"ready"}` with `migrationsApplied >= 3` and zero unexpected warnings.
- [ ] Confirm `/`, `/learn`, `/lesson`, `/login`, `/studio` load cleanly with security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy`).
