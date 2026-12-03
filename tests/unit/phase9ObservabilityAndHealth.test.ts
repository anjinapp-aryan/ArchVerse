import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeAllDatabases,
  getDatabase,
  LEARNING_MIGRATIONS,
} from "@/server/learning/db";
import {
  createRequestLogger,
  getOperationalMetricsSnapshot,
  getOrCreateRequestId,
  getStartupDiagnostics,
  inspectRuntimeEnvironment,
  logError,
  logInfo,
  logStartupDiagnosticsOnce,
  logWarn,
  recordAiProviderCall,
  recordAuthFailure,
  recordFactoryJobOutcome,
  recordHttpRequest,
  recordRateLimitHit,
  resetOperationalMetrics,
  resetStartupDiagnosticsForTests,
} from "@/server/observability";
import { GET as healthGetRoute } from "@/app/api/health/route";
import { GET as readyGetRoute } from "@/app/api/ready/route";

describe("Phase 9 Observability, Environment Diagnostics & Health/Readiness Probes", () => {
  const originalEnv = { ...process.env };
  const tempDirs: string[] = [];

  beforeEach(() => {
    resetOperationalMetrics();
    resetStartupDiagnosticsForTests();
    closeAllDatabases();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllDatabases();
    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  });

  describe("1. Structured Logger & Deep Secret/PII Redaction", () => {
    it("outputs structured JSON with canonical fields and handles request IDs safely", () => {
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const validReq = new Request("http://localhost:3000/api/learning/paths", {
        headers: { "x-request-id": "trace-abc_123.xyz" },
      });
      expect(getOrCreateRequestId(validReq)).toBe("trace-abc_123.xyz");

      const maliciousReq = new Request("http://localhost:3000/api/health", {
        headers: { "x-request-id": "bad request id with spaces!@#" },
      });
      const generatedId = getOrCreateRequestId(maliciousReq);
      expect(generatedId).toMatch(/^req_[0-9a-f-]+$/i);

      const reqLogger = createRequestLogger(validReq);
      const entry = reqLogger.info("learning.paths.listed", {
        pathCount: 4,
        promptTokens: 120,
        emailCount: 2,
      });

      expect(infoSpy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(infoSpy.mock.calls[0]?.[0] as string) as Record<
        string,
        unknown
      >;
      expect(parsed).toMatchObject({
        level: "info",
        event: "learning.paths.listed",
        requestId: "trace-abc_123.xyz",
        route: "/api/learning/paths",
        method: "GET",
        pathCount: 4,
        promptTokens: 120,
        emailCount: 2,
      });
      expect(typeof parsed.timestamp).toBe("string");
      expect(typeof parsed.durationMs).toBe("number");
      expect(entry.requestId).toBe("trace-abc_123.xyz");

      logWarn("cache.degraded", { route: "/api/ready" });
      logError("provider.failed", { route: "/api/factory/jobs" });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    it("deeply redacts nested passwords, tokens, API keys, auth headers, emails, and assessment answer keys", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      process.env.GEMINI_API_KEY = "AIzaSyRuntimeSecretKeyForTest12345";
      process.env.OPENAI_COMPAT_API_KEY = "sk-runtime-openai-secret-987654";
      process.env.ARCHVERSE_SESSION_SECRET =
        "super-secret-session-signing-key-value";
      process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS =
        "reviewer-one@archverse.dev, admin-two@archverse.dev";

      const headers = new Headers({
        Authorization: "Bearer header-jwt-secret-token",
        Cookie: "archverse_session=signed.cookie.value",
        "x-goog-api-key": "AIzaSyHeaderGeminiKey1234567890",
        "x-request-id": "req-redaction-test",
      });

      const circular: Record<string, unknown> = { label: "cycle" };
      circular.self = circular;

      const leakedError = new Error(
        "Upstream failed for alice.smith@example.com with Bearer secret-bearer-123 and https://generativelanguage.googleapis.com/v1beta?key=AIzaSyInlineUrlKey1234567890"
      );

      logError("security.audit.test", {
        requestId: "req-redaction-test",
        route: "/api/auth/login",
        payload: {
          password: "PlaintextPassword123!",
          nested: {
            passwordHash: "scrypt$abcdef123456$deadbeefcafebabe",
            sessionToken: "raw-session-token-xyz",
            GEMINI_API_KEY: "AIzaSyExplicitEnvKey123456789",
            OPENAI_COMPAT_API_KEY: "gsk-explicit-compat-secret-1234",
            email: "learner@archverse.dev",
            assessment: {
              id: "assess-1",
              questions: [
                {
                  id: "q1",
                  correctOptionIds: ["opt-a", "opt-b"],
                  explanation: "Because write-ahead logging preserves durability.",
                },
              ],
            },
          },
        },
        headers,
        error: leakedError,
        inlineRuntimeSecret:
          "leaked super-secret-session-signing-key-value and reviewer-one@archverse.dev",
        circular,
      });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const serialized = errorSpy.mock.calls[0]?.[0] as string;

      // None of the sensitive literals may survive anywhere in the log line
      const forbiddenSubstrings = [
        "PlaintextPassword123!",
        "scrypt$abcdef123456$deadbeefcafebabe",
        "raw-session-token-xyz",
        "AIzaSyRuntimeSecretKeyForTest12345",
        "AIzaSyHeaderGeminiKey1234567890",
        "AIzaSyInlineUrlKey1234567890",
        "AIzaSyExplicitEnvKey123456789",
        "sk-runtime-openai-secret-987654",
        "gsk-explicit-compat-secret-1234",
        "header-jwt-secret-token",
        "secret-bearer-123",
        "signed.cookie.value",
        "super-secret-session-signing-key-value",
        "learner@archverse.dev",
        "alice.smith@example.com",
        "reviewer-one@archverse.dev",
        "opt-a",
        "opt-b",
        "Because write-ahead logging preserves durability.",
      ];

      for (const secret of forbiddenSubstrings) {
        expect(serialized).not.toContain(secret);
      }

      const parsed = JSON.parse(serialized) as {
        payload: {
          password: string;
          nested: {
            passwordHash: string;
            sessionToken: string;
            email: string;
            assessment: {
              id: string;
              questions: Array<{
                id: string;
                correctOptionIds: string;
                explanation: string;
              }>;
            };
          };
        };
        headers: Record<string, string>;
        circular: { label: string; self: string };
      };

      expect(parsed.payload.password).toBe("[REDACTED]");
      expect(parsed.payload.nested.passwordHash).toBe("[REDACTED]");
      expect(parsed.payload.nested.sessionToken).toBe("[REDACTED]");
      expect(parsed.payload.nested.email).toBe("[REDACTED]");
      expect(parsed.payload.nested.assessment.id).toBe("assess-1");
      expect(
        parsed.payload.nested.assessment.questions[0]?.correctOptionIds
      ).toBe("[REDACTED]");
      expect(parsed.payload.nested.assessment.questions[0]?.explanation).toBe(
        "[REDACTED]"
      );
      expect(parsed.headers["authorization"]).toBe("[REDACTED]");
      expect(parsed.headers["cookie"]).toBe("[REDACTED]");
      expect(parsed.headers["x-goog-api-key"]).toBe("[REDACTED]");
      expect(parsed.headers["x-request-id"]).toBe("req-redaction-test");
      expect(parsed.circular.self).toBe("[Circular]");
    });
  });

  describe("2. Operational Telemetry Metrics & Reset", () => {
    it("aggregates HTTP, auth, rate-limit, AI provider, and factory job metrics and resets cleanly", () => {
      recordHttpRequest({
        route: "/api/learning/paths?ignore=query",
        method: "GET",
        status: 200,
        durationMs: 10,
      });
      recordHttpRequest({
        route: "/api/learning/paths",
        method: "GET",
        status: 503,
        durationMs: 30,
      });
      recordHttpRequest({
        route: "/api/auth/login",
        method: "POST",
        status: 401,
        durationMs: 20,
      });

      recordAuthFailure({ reason: "INVALID_CREDENTIALS" });
      recordAuthFailure({ reason: "INVALID_CREDENTIALS" });
      recordAuthFailure({ reason: "UNAUTHORIZED" });

      recordRateLimitHit({ scope: "auth_login" });
      recordRateLimitHit({ scope: "factory_run" });

      recordAiProviderCall({
        providerId: "mock",
        durationMs: 4,
        success: true,
      });
      recordAiProviderCall({
        providerId: "gemini",
        durationMs: 120,
        success: false,
        errorCode: "PROVIDER_RATE_LIMITED",
      });

      recordFactoryJobOutcome({ status: "completed", durationMs: 250 });
      recordFactoryJobOutcome({ status: "failed", durationMs: 150 });

      const snap = getOperationalMetricsSnapshot();
      expect(snap.http.totalRequests).toBe(3);
      expect(snap.http.status2xx).toBe(1);
      expect(snap.http.status4xx).toBe(1);
      expect(snap.http.status5xx).toBe(1);
      expect(snap.http.avgDurationMs).toBe(20);
      expect(snap.http.byRoute["GET /api/learning/paths"]).toEqual({
        count: 2,
        errorCount: 1,
        status2xx: 1,
        status3xx: 0,
        status4xx: 0,
        status5xx: 1,
        avgDurationMs: 20,
        maxDurationMs: 30,
      });

      expect(snap.authFailures).toEqual({
        total: 3,
        byReason: {
          INVALID_CREDENTIALS: 2,
          UNAUTHORIZED: 1,
        },
      });
      expect(snap.rateLimitHits).toEqual({
        total: 2,
        byScope: {
          auth_login: 1,
          factory_run: 1,
        },
      });
      expect(snap.aiProviderCalls.total).toBe(2);
      expect(snap.aiProviderCalls.succeeded).toBe(1);
      expect(snap.aiProviderCalls.failed).toBe(1);
      expect(snap.aiProviderCalls.avgDurationMs).toBe(62);
      expect(snap.aiProviderCalls.byProvider["gemini"]).toEqual({
        count: 1,
        succeeded: 0,
        failed: 1,
        avgDurationMs: 120,
        errorCodes: { PROVIDER_RATE_LIMITED: 1 },
      });
      expect(snap.factoryJobs).toEqual({
        total: 2,
        byStatus: { completed: 1, failed: 1 },
        avgDurationMs: 200,
      });

      resetOperationalMetrics();
      const afterReset = getOperationalMetricsSnapshot();
      expect(afterReset.http.totalRequests).toBe(0);
      expect(afterReset.http.byRoute).toEqual({});
      expect(afterReset.authFailures.total).toBe(0);
      expect(afterReset.rateLimitHits.total).toBe(0);
      expect(afterReset.aiProviderCalls.total).toBe(0);
      expect(afterReset.factoryJobs.total).toBe(0);
    });
  });

  describe("3. Runtime Environment Inspection & Startup Diagnostics", () => {
    it("inspects configuration safely without leaking secrets, URLs, paths, or emails", () => {
      const env = {
        NODE_ENV: "production",
        ARCHVERSE_DB_PATH: "/var/lib/archverse/secret-dir/learning.db",
        ARCHVERSE_TRUST_PROXY: "true",
        ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS:
          "lead@archverse.dev, reviewer@archverse.dev",
        GEMINI_API_KEY: "AIzaSyFakeKeyNeverLeak12345678",
        OPENAI_COMPAT_BASE_URL: "https://internal-llm.private.local/v1",
        OPENAI_COMPAT_API_KEY: "sk-private-compat-key-12345",
      };

      const report = inspectRuntimeEnvironment(env);
      const diagnostics = getStartupDiagnostics(env);
      const serialized = JSON.stringify(diagnostics);

      expect(report.nodeEnv).toBe("production");
      expect(report.nodeVersion).toBe(process.version);
      expect(report.database).toEqual({
        provider: "sqlite",
        configured: true,
        source: "env",
        mode: "file",
      });
      expect(report.sessionSecret).toEqual({
        configured: false,
        requiredInProduction: false,
      });
      expect(report.proxyTrust).toEqual({
        trusted: true,
        source: "ARCHVERSE_TRUST_PROXY",
      });
      expect(report.studioBootstrapEmails).toEqual({
        configured: true,
        count: 2,
      });

      const geminiStatus = report.aiProviders.find((p) => p.id === "gemini");
      const mockStatus = report.aiProviders.find((p) => p.id === "mock");
      expect(mockStatus?.configured).toBe(true);
      expect(geminiStatus?.configured).toBe(true);

      // Production warning when ARCHVERSE_SESSION_SECRET is omitted
      expect(diagnostics.hasWarnings).toBe(true);
      expect(
        diagnostics.warnings.some((w) =>
          w.includes("ARCHVERSE_SESSION_SECRET")
        )
      ).toBe(true);

      // Zero sensitive values may appear anywhere
      expect(serialized).not.toContain("/var/lib/archverse");
      expect(serialized).not.toContain("lead@archverse.dev");
      expect(serialized).not.toContain("reviewer@archverse.dev");
      expect(serialized).not.toContain("AIzaSyFakeKeyNeverLeak12345678");
      expect(serialized).not.toContain("https://internal-llm.private.local");
      expect(serialized).not.toContain("sk-private-compat-key-12345");
    });

    it("emits logStartupDiagnosticsOnce idempotently only once per process", () => {
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const env = {
        NODE_ENV: "production",
      };

      logStartupDiagnosticsOnce({ env });
      logStartupDiagnosticsOnce({ env });
      logStartupDiagnosticsOnce({ env });

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(infoSpy).toHaveBeenCalledTimes(0);
    });
  });

  describe("4. GET /api/health Liveness Probe", () => {
    it("returns 200 with no-store, X-Request-Id, and remains resilient even when DB path is invalid", async () => {
      process.env.ARCHVERSE_DB_PATH = "\0invalid-path";

      const req = new Request("http://localhost:3000/api/health", {
        headers: { "x-request-id": "health-probe-001" },
      });
      const res = await healthGetRoute(req);

      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("X-Request-Id")).toBe("health-probe-001");

      const body = (await res.json()) as {
        status: string;
        service: string;
        version: string;
        uptimeSec: number;
        nodeVersion: string;
        requestId: string;
        timestampIso: string;
      };

      expect(body.status).toBe("ok");
      expect(body.service).toBe("archverse");
      expect(typeof body.version).toBe("string");
      expect(body.uptimeSec).toBeGreaterThanOrEqual(0);
      expect(body.nodeVersion).toBe(process.version);
      expect(body.requestId).toBe("health-probe-001");
      expect(Number.isNaN(Date.parse(body.timestampIso))).toBe(false);
    });
  });

  describe("5. GET /api/ready Readiness Probe", () => {
    it("returns 200 against a temp SQLite DB with applied migrations and ignores untrusted ?dbPath= query param", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-p9-"));
      tempDirs.push(tmpDir);
      const tempDbPath = path.join(tmpDir, "ready-check.db");
      const probeBlockerFile = path.join(tmpDir, "not-a-dir");
      fs.writeFileSync(probeBlockerFile, "blocker");

      process.env.ARCHVERSE_DB_PATH = tempDbPath;
      process.env.ARCHVERSE_SESSION_SECRET = "test-ready-secret-0123456789";
      process.env.GEMINI_API_KEY = "AIzaSyReadyTestKey123456789012";
      process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS = "studio@archverse.dev";

      // Even if a caller passes ?dbPath= pointing to an invalid location, /api/ready ignores it
      const req = new Request(
        `http://localhost:3000/api/ready?dbPath=${encodeURIComponent(
          path.join(probeBlockerFile, "evil.db")
        )}`
      );
      const res = await readyGetRoute(req);

      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const reqId = res.headers.get("X-Request-Id");
      expect(reqId).toMatch(/^req_[0-9a-f-]+$/i);

      const rawText = await res.text();
      expect(rawText).not.toContain("test-ready-secret-0123456789");
      expect(rawText).not.toContain("AIzaSyReadyTestKey123456789012");
      expect(rawText).not.toContain("studio@archverse.dev");
      expect(rawText).not.toContain(tempDbPath);

      const body = JSON.parse(rawText) as {
        status: string;
        service: string;
        requestId: string;
        checks: {
          database: {
            ok: boolean;
            migrationsApplied: number;
            requiredMigrations: number;
            quickCheck: string;
          };
          environment: {
            databaseConfigured: boolean;
            sessionSecretConfigured: boolean;
            studioBootstrapConfigured: boolean;
          };
          aiProviders: Array<{ id: string; configured: boolean }>;
        };
        warnings: string[];
      };

      expect(body.status).toBe("ready");
      expect(body.service).toBe("archverse");
      expect(body.requestId).toBe(reqId);
      expect(body.checks.database).toEqual({
        ok: true,
        migrationsApplied: LEARNING_MIGRATIONS.length,
        requiredMigrations: LEARNING_MIGRATIONS.length,
        quickCheck: "ok",
      });
      expect(body.checks.environment.databaseConfigured).toBe(true);
      expect(body.checks.environment.sessionSecretConfigured).toBe(true);
      expect(body.checks.environment.studioBootstrapConfigured).toBe(true);
      expect(body.checks.aiProviders).toEqual(
        expect.arrayContaining([
          { id: "mock", configured: true },
          { id: "gemini", configured: true },
        ])
      );
    });

    it("returns 503 cleanly when DB path is invalid/unreadable without leaking stack traces or secret values", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-p9-bad-"));
      tempDirs.push(tmpDir);
      const regularFile = path.join(tmpDir, "existing-file");
      fs.writeFileSync(regularFile, "not-a-directory");

      // Placing the DB inside a regular file guarantees mkdirSync/open failure
      process.env.ARCHVERSE_DB_PATH = path.join(regularFile, "broken.db");
      process.env.ARCHVERSE_SESSION_SECRET = "ultra-secret-value-never-leak";
      process.env.GEMINI_API_KEY = "AIzaSyNeverLeakOnError12345678";

      const res = await readyGetRoute(
        new Request("http://localhost:3000/api/ready")
      );

      expect(res.status).toBe(503);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("X-Request-Id")).toBeTruthy();

      const rawText = await res.text();
      expect(rawText).not.toContain("ultra-secret-value-never-leak");
      expect(rawText).not.toContain("AIzaSyNeverLeakOnError12345678");
      expect(rawText).not.toContain(regularFile);
      expect(rawText).not.toContain("at checkDatabaseReadiness");
      expect(rawText).not.toContain("EEXIST");

      const body = JSON.parse(rawText) as {
        status: string;
        checks: {
          database: {
            ok: boolean;
            quickCheck: string;
            error?: string;
          };
        };
      };

      expect(body.status).toBe("not-ready");
      expect(body.checks.database.ok).toBe(false);
      expect(body.checks.database.quickCheck).toBe("failed");
      expect(body.checks.database.error).toBe("Database readiness check failed.");

      // Verify logged error also contains zero secrets or stack traces
      expect(errorSpy).toHaveBeenCalled();
      const loggedLine = errorSpy.mock.calls[0]?.[0] as string;
      expect(loggedLine).not.toContain("ultra-secret-value-never-leak");
      expect(loggedLine).not.toContain("AIzaSyNeverLeakOnError12345678");
      expect(loggedLine).not.toContain('"stack"');
    });

    it("returns 503 when schema_migrations has fewer than required migrations", async () => {
      const tmpDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "archverse-p9-mig-")
      );
      tempDirs.push(tmpDir);
      const tempDbPath = path.join(tmpDir, "incomplete-migrations.db");
      process.env.ARCHVERSE_DB_PATH = tempDbPath;

      const db = getDatabase();
      const latestVersion =
        LEARNING_MIGRATIONS[LEARNING_MIGRATIONS.length - 1]!.version;
      db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(
        latestVersion
      );

      const res = await readyGetRoute(
        new Request("http://localhost:3000/api/ready")
      );
      expect(res.status).toBe(503);
      const body = (await res.json()) as {
        status: string;
        checks: {
          database: {
            ok: boolean;
            migrationsApplied: number;
            requiredMigrations: number;
          };
        };
      };
      expect(body.status).toBe("not-ready");
      expect(body.checks.database.ok).toBe(false);
      expect(body.checks.database.migrationsApplied).toBe(
        LEARNING_MIGRATIONS.length - 1
      );
      expect(body.checks.database.requiredMigrations).toBe(
        LEARNING_MIGRATIONS.length
      );
    });

    it("surfaces a production warning on /api/ready when ARCHVERSE_SESSION_SECRET is omitted", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const tmpDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "archverse-p9-prod-")
      );
      tempDirs.push(tmpDir);
      process.env.ARCHVERSE_DB_PATH = path.join(tmpDir, "prod-ready.db");
      (process.env as Record<string, string | undefined>).NODE_ENV =
        "production";
      delete process.env.ARCHVERSE_SESSION_SECRET;
      delete process.env.ARCHVERSE_REQUIRE_SESSION_SECRET;

      const res = await readyGetRoute(
        new Request("http://localhost:3000/api/ready")
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        status: string;
        checks: {
          environment: {
            nodeEnv: string;
            sessionSecretConfigured: boolean;
          };
        };
        warnings: string[];
      };

      expect(body.status).toBe("ready");
      expect(body.checks.environment.nodeEnv).toBe("production");
      expect(body.checks.environment.sessionSecretConfigured).toBe(false);
      expect(
        body.warnings.some((w) => w.includes("ARCHVERSE_SESSION_SECRET"))
      ).toBe(true);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it("returns 503 not-ready when ARCHVERSE_REQUIRE_SESSION_SECRET=true and secret is shorter than 32 chars", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const tmpDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "archverse-p9-short-secret-")
      );
      tempDirs.push(tmpDir);
      process.env.ARCHVERSE_DB_PATH = path.join(tmpDir, "short-secret.db");
      (process.env as Record<string, string | undefined>).NODE_ENV =
        "production";
      process.env.ARCHVERSE_REQUIRE_SESSION_SECRET = "true";
      process.env.ARCHVERSE_SESSION_SECRET = "too-short-secret";

      const res = await readyGetRoute(
        new Request("http://localhost:3000/api/ready")
      );
      expect(res.status).toBe(503);
      const body = (await res.json()) as {
        status: string;
        warnings: string[];
      };
      expect(body.status).toBe("not-ready");
      expect(
        body.warnings.some((w) => w.includes("shorter than 32 characters"))
      ).toBe(true);
      expect(errorSpy).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    });
  });
});
