# Production Security Review — Vercel + Neon PostgreSQL

## Verified Controls

1. **Zero Client-Side Secret Leakage**:
   - `DATABASE_URL`, `DATABASE_URL_DIRECT`, `ARCHVERSE_SESSION_SECRET`, `GEMINI_API_KEY`, and `OPENAI_COMPAT_API_KEY` are strictly server-only environment variables (`src/server/**`).
   - Built `.next/static/` client bundles contain zero connection strings, passwords, API keys, session secrets, or assessment answer keys (`STANDALONE_ASSESSMENTS`).
2. **Credential & Error Redaction**:
   - `redactDatabaseUrl()` strips userinfo (`user:password`) from PostgreSQL URLs before storing adapter identifiers or logging errors.
   - `src/server/observability/logger.ts` and `scripts/db-migrate.mjs` / `scripts/promote-studio-role.mjs` redact URL credentials, bearer tokens, session cookies, and answer keys in structured JSON logs.
3. **SQL Injection Resistance**:
   - Every repository query (`auth.ts`, `learningRepository.ts`, `factoryRepository.ts`) uses parameterized placeholders (`?` translated sequentially to `$1, $2, ...` on PostgreSQL, with `?` inside quoted SQL literals preserved cleanly by `translateSqlitePlaceholdersToPostgres`).
   - Diagnostic table counting strictly validates against `DIAGNOSTIC_TABLE_ALLOWLIST`.
4. **Authentication & Authorization**:
   - Password hashing uses per-user random salt + async `crypto.scrypt` + constant-time `crypto.timingSafeEqual`.
   - Cookies (`archverse_session`, `archverse_anon`) are `HttpOnly`, `SameSite=Lax`, `Secure` behind HTTPS/`VERCEL=1`, and HMAC-SHA256 signed with `ARCHVERSE_SESSION_SECRET`.
   - `ARCHVERSE_REQUIRE_SESSION_SECRET=true` enforces >= 32-char secrets and flips `/api/ready` to `503` if misconfigured.
   - Mutating routes enforce `assertSameOrigin()` CSRF origin checks and sliding-window per-IP rate limiting (`rateLimiter.ts` with `x-vercel-forwarded-for` / `fly-client-ip` / `cf-connecting-ip` trust).
   - Studio RBAC (`author`, `reviewer`, `admin`) restricts all `/api/factory/**` endpoints server-side; published content strips answer keys (`stripBundleAssessmentAnswers`) for public learner APIs.
5. **Transport Security (Neon TLS & Headers)**:
   - `PostgresDatabaseAdapter` enforces `ssl: "require"` for `.neon.tech` hosts and `?sslmode=require`.
   - `next.config.ts` applies CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and optional `ARCHVERSE_ENABLE_HSTS=true`.
