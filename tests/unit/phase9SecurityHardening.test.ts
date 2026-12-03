import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDatabaseAdapter } from "@/server/database";
import {
  AuthError,
  closeAllDatabases,
  getDatabase,
  pruneStaleAnonymousLearners,
  registerAccount,
  resetDatabaseForTests,
  signCookieValue,
} from "@/server/learning";
import {
  handleRouteError,
  readJsonBody,
  readOptionalJsonBody,
} from "@/server/learning/http";
import {
  getOperationalMetricsSnapshot,
  resetOperationalMetrics,
} from "@/server/observability";
import {
  ARCHVERSE_SECURITY_HEADERS,
  buildContentSecurityPolicy,
  checkRateLimit,
  enforceRateLimit,
  extractClientIp,
  getNextSecurityHeaderRules,
  getSecurityHeaders,
  RateLimitError,
  resetRateLimiterForTests,
  shouldEnableHsts,
} from "@/server/security";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { PATCH as profilePatchRoute } from "@/app/api/auth/profile/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as factoryJobsPostRoute } from "@/app/api/factory/jobs/route";
import { POST as enrollRoute } from "@/app/api/learning/enroll/route";
import { POST as progressPostRoute } from "@/app/api/learning/progress/route";
import { POST as assessmentSubmitRoute } from "@/app/api/learning/assessments/[assessmentId]/submit/route";

const activeCookieJar = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get(name: string) {
      const value = activeCookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    getAll() {
      return [...activeCookieJar.entries()].map(([name, value]) => ({
        name,
        value,
      }));
    },
    has(name: string) {
      return activeCookieJar.has(name);
    },
  }),
}));

const ENV_KEYS = [
  "NODE_ENV",
  "ARCHVERSE_DB_PATH",
  "ARCHVERSE_SESSION_SECRET",
  "ARCHVERSE_REQUIRE_SESSION_SECRET",
  "ARCHVERSE_TRUST_PROXY",
  "VERCEL",
  "ARCHVERSE_ENABLE_HSTS",
  "ARCHVERSE_RATE_LIMIT_AUTH_MAX",
  "ARCHVERSE_RATE_LIMIT_LEARNING_MAX",
] as const;

describe("Phase 9 Security Hardening, Rate Limiting, CSP Headers & Auth Boundaries", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
    }
    activeCookieJar.clear();
    process.env.ARCHVERSE_DB_PATH = ":memory:";
    process.env.ARCHVERSE_SESSION_SECRET =
      "phase9-security-test-secret-0123456789abcdef";
    delete process.env.ARCHVERSE_REQUIRE_SESSION_SECRET;
    delete process.env.ARCHVERSE_TRUST_PROXY;
    delete process.env.VERCEL;
    delete process.env.ARCHVERSE_ENABLE_HSTS;
    delete process.env.ARCHVERSE_RATE_LIMIT_AUTH_MAX;
    delete process.env.ARCHVERSE_RATE_LIMIT_LEARNING_MAX;

    await resetDatabaseForTests(":memory:");
    resetRateLimiterForTests();
    resetOperationalMetrics();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllDatabases();
    resetRateLimiterForTests();
    resetOperationalMetrics();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete (process.env as Record<string, string | undefined>)[key];
      } else {
        (process.env as Record<string, string | undefined>)[key] =
          savedEnv[key];
      }
    }
  });

  describe("1. HTTP Security & WebGL-Compatible CSP Headers", () => {
    it("provides strict baseline headers with WebGL/Three.js-compatible CSP and no HSTS by default", () => {
      const headers = getSecurityHeaders({ isDevelopment: false });
      const byKey = new Map(headers.map((h) => [h.key, h.value]));

      expect(byKey.get("X-Content-Type-Options")).toBe("nosniff");
      expect(byKey.get("X-Frame-Options")).toBe("DENY");
      expect(byKey.get("Referrer-Policy")).toBe(
        "strict-origin-when-cross-origin"
      );
      expect(byKey.get("Permissions-Policy")).toBe(
        "camera=(), microphone=(), geolocation=()"
      );
      expect(byKey.get("X-DNS-Prefetch-Control")).toBe("off");
      expect(byKey.has("Strict-Transport-Security")).toBe(false);

      const csp = byKey.get("Content-Security-Policy") ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self' 'unsafe-inline'");
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).toContain("style-src 'self' 'unsafe-inline'");
      expect(csp).toContain("img-src 'self' data: blob:");
      expect(csp).toContain("worker-src 'self' blob:");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'self'");
      expect(csp).toContain("form-action 'self'");

      expect(ARCHVERSE_SECURITY_HEADERS.length).toBeGreaterThanOrEqual(6);
      const rules = getNextSecurityHeaderRules({ enableHsts: false });
      expect(rules).toHaveLength(1);
      expect(rules[0]?.source).toBe("/(.*)");
    });

    it("enables HSTS only when production and ARCHVERSE_ENABLE_HSTS=true", () => {
      expect(
        shouldEnableHsts({ NODE_ENV: "production" })
      ).toBe(false);
      expect(
        shouldEnableHsts({
          NODE_ENV: "development",
          ARCHVERSE_ENABLE_HSTS: "true",
        })
      ).toBe(false);
      expect(
        shouldEnableHsts({
          NODE_ENV: "production",
          ARCHVERSE_ENABLE_HSTS: "true",
        })
      ).toBe(true);

      const withoutHsts = getSecurityHeaders({ enableHsts: false });
      expect(
        withoutHsts.some((h) => h.key === "Strict-Transport-Security")
      ).toBe(false);

      const withHsts = getSecurityHeaders({ enableHsts: true });
      const hsts = withHsts.find((h) => h.key === "Strict-Transport-Security");
      expect(hsts?.value).toBe("max-age=31536000; includeSubDomains");

      const devCsp = buildContentSecurityPolicy({ isDevelopment: true });
      expect(devCsp).toContain("'unsafe-eval'");
    });
  });

  describe("2. Sliding-Window Rate Limiter & Proxy Spoofing Immunity", () => {
    it("enforces deterministic sliding-window limits and recovers after window elapses", () => {
      const t0 = 1_700_000_000_000;

      const d1 = checkRateLimit({
        scope: "test_scope",
        key: "client-1",
        maxRequests: 2,
        windowMs: 10_000,
        nowMs: t0,
      });
      expect(d1.allowed).toBe(true);
      expect(d1.remaining).toBe(1);

      const d2 = checkRateLimit({
        scope: "test_scope",
        key: "client-1",
        maxRequests: 2,
        windowMs: 10_000,
        nowMs: t0 + 2_000,
      });
      expect(d2.allowed).toBe(true);
      expect(d2.remaining).toBe(0);

      expect(() =>
        enforceRateLimit({
          scope: "test_scope",
          key: "client-1",
          maxRequests: 2,
          windowMs: 10_000,
          nowMs: t0 + 5_000,
        })
      ).toThrowError(RateLimitError);

      try {
        enforceRateLimit({
          scope: "test_scope",
          key: "client-1",
          maxRequests: 2,
          windowMs: 10_000,
          nowMs: t0 + 5_000,
        });
      } catch (err) {
        expect(err).toBeInstanceOf(RateLimitError);
        const rlErr = err as RateLimitError;
        expect(rlErr.status).toBe(429);
        expect(rlErr.code).toBe("RATE_LIMITED");
        expect(rlErr.retryAfterSec).toBe(5);
      }

      // After t0 + 10_001, first request expires from the sliding window
      const d3 = checkRateLimit({
        scope: "test_scope",
        key: "client-1",
        maxRequests: 2,
        windowMs: 10_000,
        nowMs: t0 + 10_001,
      });
      expect(d3.allowed).toBe(true);
    });

    it("ignores x-forwarded-for and x-real-ip unless proxy trust is explicitly enabled", () => {
      const req = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "x-forwarded-for": "198.51.100.42, 10.0.0.1",
          "x-real-ip": "198.51.100.99",
        },
      });

      expect(extractClientIp(req)).toBe("local");

      process.env.ARCHVERSE_TRUST_PROXY = "true";
      expect(extractClientIp(req)).toBe("198.51.100.42");

      delete process.env.ARCHVERSE_TRUST_PROXY;
      process.env.VERCEL = "1";
      expect(extractClientIp(req)).toBe("198.51.100.42");
    });

    it("returns 429 + Retry-After on /api/auth/login and resists untrusted x-forwarded-for rotation", async () => {
      await registerAccount({
        email: "ratelimit@archverse.dev",
        password: "StrongPassword123!",
        displayName: "Rate Test",
      });

      process.env.ARCHVERSE_RATE_LIMIT_AUTH_MAX = "3";

      // Rotating x-forwarded-for must NOT bypass the limit when ARCHVERSE_TRUST_PROXY !== "true"
      for (let i = 0; i < 3; i += 1) {
        const res = await loginRoute(
          new Request("http://localhost:3000/api/auth/login", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              "x-forwarded-for": `203.0.113.${i + 1}`,
            },
            body: JSON.stringify({
              email: "ratelimit@archverse.dev",
              password: "WrongPassword!",
            }),
          })
        );
        expect(res.status).toBe(401);
      }

      const blockedRes = await loginRoute(
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": "203.0.113.250",
          },
          body: JSON.stringify({
            email: "ratelimit@archverse.dev",
            password: "StrongPassword123!",
          }),
        })
      );

      expect(blockedRes.status).toBe(429);
      expect(blockedRes.headers.get("Cache-Control")).toBe("no-store");
      const retryAfter = Number(blockedRes.headers.get("Retry-After"));
      expect(Number.isFinite(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThanOrEqual(1);

      const blockedJson = (await blockedRes.json()) as {
        code: string;
        retryAfterSec: number;
      };
      expect(blockedJson.code).toBe("RATE_LIMITED");
      expect(blockedJson.retryAfterSec).toBeGreaterThanOrEqual(1);

      const metrics = getOperationalMetricsSnapshot();
      expect(metrics.authFailures.total).toBe(3);
      expect(metrics.rateLimitHits.total).toBe(1);
      expect(metrics.rateLimitHits.byScope.auth_login).toBe(1);
    });

    it("enforces 429 + Retry-After on /api/learning/progress and other mutation routes while preserving CSRF 403", async () => {
      process.env.ARCHVERSE_RATE_LIMIT_LEARNING_MAX = "2";
      process.env.ARCHVERSE_RATE_LIMIT_AUTH_MAX = "2";

      // Cross-origin request must still fail 403 first
      const csrfRes = await progressPostRoute(
        new Request("http://localhost:3000/api/learning/progress", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://evil.example",
          },
          body: JSON.stringify({ lessonId: "lesson-ds-request-journey" }),
        })
      );
      expect(csrfRes.status).toBe(403);

      // 2 valid-origin writes consume the quota
      for (let i = 0; i < 2; i += 1) {
        const okRes = await progressPostRoute(
          new Request("http://localhost:3000/api/learning/progress", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
            },
            body: JSON.stringify({
              lessonId: "lesson-ds-request-journey",
              completedChapterIds: [],
            }),
          })
        );
        expect(okRes.status).toBe(200);
      }

      const throttledProgress = await progressPostRoute(
        new Request("http://localhost:3000/api/learning/progress", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            lessonId: "lesson-ds-request-journey",
            completedChapterIds: [],
          }),
        })
      );
      expect(throttledProgress.status).toBe(429);
      expect(Number(throttledProgress.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
      expect(throttledProgress.headers.get("Cache-Control")).toBe("no-store");

      // Also verify /api/auth/register, /api/learning/enroll, and assessment submit rate limits
      for (let i = 0; i < 2; i += 1) {
        await enrollRoute(
          new Request("http://localhost:3000/api/learning/enroll", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
            },
            body: JSON.stringify({ pathId: "path-distributed-systems" }),
          })
        );
      }
      const throttledEnroll = await enrollRoute(
        new Request("http://localhost:3000/api/learning/enroll", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ pathId: "path-distributed-systems" }),
        })
      );
      expect(throttledEnroll.status).toBe(429);

      for (let i = 0; i < 2; i += 1) {
        await registerRoute(
          new Request("http://localhost:3000/api/auth/register", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
            },
            body: JSON.stringify({
              email: `rl-${i}@archverse.dev`,
              password: "StrongPassword123!",
            }),
          })
        );
      }
      const throttledRegister = await registerRoute(
        new Request("http://localhost:3000/api/auth/register", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "rl-blocked@archverse.dev",
            password: "StrongPassword123!",
          }),
        })
      );
      expect(throttledRegister.status).toBe(429);

      for (let i = 0; i < 2; i += 1) {
        await assessmentSubmitRoute(
          new Request(
            "http://localhost:3000/api/learning/assessments/assess-sdf-fundamentals-check/submit",
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                origin: "http://localhost:3000",
              },
              body: JSON.stringify({ answers: {} }),
            }
          ),
          { params: Promise.resolve({ assessmentId: "assess-sdf-fundamentals-check" }) }
        );
      }
      const throttledSubmit = await assessmentSubmitRoute(
        new Request(
          "http://localhost:3000/api/learning/assessments/assess-sdf-fundamentals-check/submit",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
            },
            body: JSON.stringify({ answers: {} }),
          }
        ),
        { params: Promise.resolve({ assessmentId: "assess-sdf-fundamentals-check" }) }
      );
      expect(throttledSubmit.status).toBe(429);
    });
  });

  describe("3. Bounded JSON Payloads (413) & Sanitized Error Handling", () => {
    it("rejects oversized Content-Length and oversized streamed JSON bodies with 413 PAYLOAD_TOO_LARGE", async () => {
      const headerOversizedReq = new Request("http://localhost:3000/api/test", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(500 * 1024),
        },
        body: JSON.stringify({ small: true }),
      });

      await expect(readJsonBody(headerOversizedReq, 1024)).rejects.toMatchObject({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
      });

      const oversizedPayload = JSON.stringify({
        lessonId: "lesson-ds-request-journey",
        padding: "x".repeat(270 * 1024),
      });

      const routeRes = await progressPostRoute(
        new Request("http://localhost:3000/api/learning/progress", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: oversizedPayload,
        })
      );

      expect(routeRes.status).toBe(413);
      expect(routeRes.headers.get("Cache-Control")).toBe("no-store");
      const json = (await routeRes.json()) as { code: string };
      expect(json.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("logs unexpected 500 errors through sanitized structured logError without leaking stack traces or secrets", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      process.env.ARCHVERSE_SESSION_SECRET =
        "super-secret-value-never-print-0123456789";

      const res = handleRouteError(
        new Error(
          `Database crash with secret=${process.env.ARCHVERSE_SESSION_SECRET} for admin@archverse.dev`
        ),
        {
          route: "/api/learning/progress",
          requestId: "req_test_sanitized_500",
        }
      );

      expect(res.status).toBe(500);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const body = (await res.json()) as { error: string; code: string };
      expect(body).toEqual({
        error: "Internal server error.",
        code: "INTERNAL_ERROR",
      });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const loggedLine = String(errorSpy.mock.calls[0]?.[0] ?? "");
      expect(loggedLine).not.toContain(
        "super-secret-value-never-print-0123456789"
      );
      expect(loggedLine).not.toContain("admin@archverse.dev");
      expect(loggedLine).toContain("unhandled_route_error");
      expect(loggedLine).toContain("req_test_sanitized_500");
    });
  });

  describe("4. Strict Session Secret Validation & Stale Anonymous Learner Pruning", () => {
    it("rejects missing or < 32-char ARCHVERSE_SESSION_SECRET when ARCHVERSE_REQUIRE_SESSION_SECRET=true", () => {
      process.env.ARCHVERSE_REQUIRE_SESSION_SECRET = "true";

      delete process.env.ARCHVERSE_SESSION_SECRET;
      expect(() => signCookieValue("payload")).toThrowError(AuthError);
      try {
        signCookieValue("payload");
      } catch (err) {
        expect((err as AuthError).status).toBe(500);
        expect((err as AuthError).code).toBe("MISCONFIGURED_SESSION_SECRET");
      }

      process.env.ARCHVERSE_SESSION_SECRET = "too-short-31-chars-012345678901";
      expect(process.env.ARCHVERSE_SESSION_SECRET.length).toBe(31);
      try {
        signCookieValue("payload");
        expect.unreachable("Expected AuthError for < 32-char secret");
      } catch (err) {
        expect(err).toBeInstanceOf(AuthError);
        expect((err as AuthError).status).toBe(500);
        expect((err as AuthError).code).toBe("MISCONFIGURED_SESSION_SECRET");
      }

      process.env.ARCHVERSE_SESSION_SECRET =
        "exactly-32-chars-secret-01234567";
      expect(process.env.ARCHVERSE_SESSION_SECRET.length).toBe(32);
      expect(signCookieValue("payload")).toContain("payload.");
    });

    it("prunes abandoned anonymous learners older than maxAgeDays while preserving active guests and account learners", async () => {
      const db = getDatabase(":memory:");
      const nowIso = "2026-12-01T00:00:00.000Z";
      const staleIso = "2026-01-01T00:00:00.000Z"; // > 300 days old
      const recentIso = "2026-11-15T00:00:00.000Z"; // 16 days old

      // 1. Stale anonymous learner with old enrollment -> should be pruned + cascaded
      db.prepare(
        `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
         VALUES ('anon_stale', 'anonymous', NULL, NULL, 'Guest Architect', 'learner', ?, ?)`
      ).run(staleIso, staleIso);
      db.prepare(
        `INSERT INTO enrollments (learner_id, path_id, enrolled_at, last_accessed_at)
         VALUES ('anon_stale', 'path-distributed-systems', ?, ?)`
      ).run(staleIso, staleIso);

      // 2. Old anonymous row whose enrollment was recently accessed -> should be preserved
      db.prepare(
        `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
         VALUES ('anon_active_child', 'anonymous', NULL, NULL, 'Guest Architect', 'learner', ?, ?)`
      ).run(staleIso, staleIso);
      db.prepare(
        `INSERT INTO enrollments (learner_id, path_id, enrolled_at, last_accessed_at)
         VALUES ('anon_active_child', 'path-distributed-systems', ?, ?)`
      ).run(staleIso, recentIso);

      // 3. Recent anonymous learner -> should be preserved
      db.prepare(
        `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
         VALUES ('anon_recent', 'anonymous', NULL, NULL, 'Guest Architect', 'learner', ?, ?)`
      ).run(recentIso, recentIso);

      // 4. Old account learner -> must NEVER be pruned
      db.prepare(
        `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
         VALUES ('acct_old', 'account', 'veteran@archverse.dev', 'scrypt$00$00', 'Veteran', 'learner', ?, ?)`
      ).run(staleIso, staleIso);

      const deletedCount = await pruneStaleAnonymousLearners(
        getDatabaseAdapter({ dbPath: ":memory:" }),
        nowIso,
        90
      );
      expect(deletedCount).toBe(1);

      const remainingIds = (
        db.prepare("SELECT id FROM learners ORDER BY id ASC").all() as Array<{
          id: string;
        }>
      ).map((row) => row.id);

      expect(remainingIds).toEqual([
        "acct_old",
        "anon_active_child",
        "anon_recent",
      ]);

      const staleEnrollments = db
        .prepare(
          "SELECT COUNT(*) AS count FROM enrollments WHERE learner_id = 'anon_stale'"
        )
        .get() as { count: number };
      expect(staleEnrollments.count).toBe(0);
    });
  });

  describe("5. Independent Review Remediation Regressions", () => {
    it("prioritizes trusted single-value edge IP headers (fly-client-ip) over spoofable x-forwarded-for", () => {
      process.env.ARCHVERSE_TRUST_PROXY = "true";
      const req = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "x-forwarded-for": "198.51.100.1, 10.0.0.2",
          "fly-client-ip": "203.0.113.77",
        },
      });
      expect(extractClientIp(req)).toBe("203.0.113.77");
    });

    it("bounds readOptionalJsonBody to 256 KiB (413) while accepting empty request bodies", async () => {
      const emptyReq = new Request("http://localhost:3000/api/factory/jobs/1/run", {
        method: "POST",
      });
      await expect(readOptionalJsonBody(emptyReq)).resolves.toEqual({});

      const hugeReq = new Request("http://localhost:3000/api/factory/jobs/1/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pad: "a".repeat(270 * 1024) }),
      });
      await expect(readOptionalJsonBody(hugeReq)).rejects.toMatchObject({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
      });
    });

    it("enforces rate limiting (429) on /api/auth/profile, /api/auth/logout, and /api/factory/jobs", async () => {
      process.env.ARCHVERSE_RATE_LIMIT_AUTH_MAX = "1";
      process.env.ARCHVERSE_RATE_LIMIT_FACTORY_MAX = "1";

      const p1 = await profilePatchRoute(
        new Request("http://localhost:3000/api/auth/profile", {
          method: "PATCH",
          headers: { origin: "http://localhost:3000" },
        })
      );
      expect(p1.status).toBe(401);

      const p2 = await profilePatchRoute(
        new Request("http://localhost:3000/api/auth/profile", {
          method: "PATCH",
          headers: { origin: "http://localhost:3000" },
        })
      );
      expect(p2.status).toBe(429);

      const l1 = await logoutRoute(
        new Request("http://localhost:3000/api/auth/logout", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        })
      );
      expect(l1.status).toBe(200);

      const l2 = await logoutRoute(
        new Request("http://localhost:3000/api/auth/logout", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        })
      );
      expect(l2.status).toBe(429);

      const f1 = await factoryJobsPostRoute(
        new Request("http://localhost:3000/api/factory/jobs", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        })
      );
      expect(f1.status).toBe(401);

      const f2 = await factoryJobsPostRoute(
        new Request("http://localhost:3000/api/factory/jobs", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        })
      );
      expect(f2.status).toBe(429);
    });
  });
});
