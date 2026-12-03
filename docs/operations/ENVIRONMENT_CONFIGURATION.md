# ArchVerse — Environment Configuration Reference

All configuration variables are read from process environment variables. Never commit `.env` or secret keys into Git. See [`.env.example`](../../.env.example) for a safe template.

---

## 1. Core Runtime & Persistence

| Variable | Default | Required in Prod | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | Yes (`production`) | Enables production optimizations, strict cookie/CSP posture, and production readiness warnings. |
| `PORT` | `3000` | No | Listening HTTP port for standalone server (`node server.js`). |
| `HOSTNAME` | `0.0.0.0` (Docker/Fly) | No | Bind interface inside containers. |
| `ARCHVERSE_DB_PATH` | `./data/archverse-learning.db` | Recommended (`/data/archverse-learning.db`) | SQLite database file path (or `:memory:` for unit tests only—never use `:memory:` in production). |
| `ARCHVERSE_VERSION` | `0.1.0` | No | Optional release identifier surfaced by `GET /api/health`. |

---

## 2. Authentication, Session & Proxy Security

| Variable | Default | Required in Prod | Description |
| --- | --- | --- | --- |
| `ARCHVERSE_SESSION_SECRET` | Ephemeral per-process random hex (dev only) | **Yes (`>= 32` chars)** | HMAC-SHA256 signing secret for `archverse_session` and `archverse_anon` `HttpOnly` cookies. |
| `ARCHVERSE_REQUIRE_SESSION_SECRET` | `false` | **Yes (`true`)** | Causes `auth.ts` and `GET /api/ready` (`503`) to fail fast when `ARCHVERSE_SESSION_SECRET` is missing or `< 32` characters. |
| `ARCHVERSE_TRUST_PROXY` | `false` | **Yes (`true` behind TLS proxy)** | Honors `X-Forwarded-Proto`, `X-Forwarded-Host`, `Fly-Client-IP`, `CF-Connecting-IP`, and `X-Forwarded-For` for HTTPS `Secure` cookies, CSRF origin validation, and rate limiting. |
| `ARCHVERSE_ENABLE_HSTS` | `false` | Build-time (`true` for HTTPS) | Evaluated by `next.config.ts` `headers()` during `next build` (pass via Docker `--build-arg ARCHVERSE_ENABLE_HSTS=true` for HTTPS builds; omit for plain HTTP E2E). |

---

## 3. Rate Limiting & Abuse Protection

| Variable | Default | Description |
| --- | --- | --- |
| `ARCHVERSE_RATE_LIMIT_AUTH_MAX` | `25` | Max requests per 60s sliding window per IP on `/api/auth/login`, `/api/auth/register`, `/api/auth/profile`, `/api/auth/logout`. |
| `ARCHVERSE_RATE_LIMIT_LEARNING_MAX` | `120` | Max requests per 60s sliding window per IP on `/api/learning/enroll`, `/api/learning/progress`, and `/api/learning/assessments/[assessmentId]/submit`. |
| `ARCHVERSE_RATE_LIMIT_FACTORY_MAX` | `30` | Max requests per 60s sliding window per IP on `/api/factory/jobs/**` mutations. |

---

## 4. AI Content Factory & Studio RBAC

| Variable | Default | Description |
| --- | --- | --- |
| `ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS` | *(unset)* | Comma-separated emails auto-promoted to `reviewer` upon registration. Use for staging/CI only; in production prefer `npm run studio:promote` (`scripts/promote-studio-role.mjs`) and keep this unset. |
| `ARCHVERSE_MAX_CONCURRENT_FACTORY_JOBS` | `2` | Global cap on active (`running` / `validating`) factory jobs (`0` = unlimited). |
| `ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER` | `20` | Max jobs created/executed per Studio user in a rolling 24h window (`0` = unlimited). |
| `ARCHVERSE_DAILY_FACTORY_TOKENS` | *(unlimited)* | Optional 24h reported-token budget per Studio user (`0` or unset = unlimited). |
| `ARCHVERSE_FACTORY_ORPHAN_THRESHOLD_MS` | `900000` (15m) | Stale threshold after which `running`/`validating` jobs are recovered into retryable `failed` state. |
| `OLLAMA_BASE_URL` | *(unset)* | Base URL for local/private Ollama (e.g. `http://127.0.0.1:11434` or `http://ollama:11434`). |
| `OLLAMA_MODEL` | `qwen2.5:14b` | Default Ollama model ID. |
| `OPENAI_COMPAT_BASE_URL` | *(unset)* | OpenAI-compatible `/v1` base URL (LM Studio, vLLM, Groq, OpenRouter). |
| `OPENAI_COMPAT_API_KEY` | *(unset)* | Bearer API key for OpenAI-compatible provider (server-only, never logged). |
| `OPENAI_COMPAT_MODEL` | `llama-3.3-70b-versatile` | Default OpenAI-compatible model ID. |
| `GEMINI_API_KEY` | *(unset)* | Google Gemini REST API key (`x-goog-api-key`, server-only, never logged). |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Default Gemini model ID. |
