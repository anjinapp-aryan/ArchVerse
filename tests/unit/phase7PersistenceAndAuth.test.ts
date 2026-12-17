import { SQLITE_MIGRATIONS } from "@/server/database/migrations/sqliteMigrations";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAssessment,
  getCurriculumLesson,
  PublicAssessmentDefinitionSchema,
} from "@/engine/learning";
import {
  ANON_COOKIE_NAME,
  assertSameOrigin,
  closeAllDatabases,
  getDatabase,
  getPersistedProgressState,
  listAppliedMigrations,
  loginWithPassword,
  logoutSession,
  registerAccount,
  resetDatabaseForTests,
  resolveCurrentLearner,
  runLearningMigrations,
  SESSION_COOKIE_NAME,
  signCookieValue,
  updateLearnerDisplayName,
  verifyPassword,
  verifySignedCookieValue,
} from "@/server/learning";
import { GET as getSessionRoute } from "@/app/api/auth/session/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { PATCH as profilePatchRoute } from "@/app/api/auth/profile/route";
import { GET as dashboardRoute } from "@/app/api/learning/dashboard/route";
import { GET as pathsRoute } from "@/app/api/learning/paths/route";
import { POST as enrollRoute } from "@/app/api/learning/enroll/route";
import {
  GET as progressGetRoute,
  POST as progressPostRoute,
} from "@/app/api/learning/progress/route";
import { GET as assessmentGetRoute } from "@/app/api/learning/assessments/[assessmentId]/route";
import { POST as assessmentSubmitRoute } from "@/app/api/learning/assessments/[assessmentId]/submit/route";

// In-memory cookie jar used to simulate per-client browser cookies across Route Handlers.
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

class CookieJarClient {
  private readonly cookies = new Map<string, string>();

  private syncFromResponse(response: Response): void {
    const getSetCookie = (
      response.headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie;
    const rawCookies =
      typeof getSetCookie === "function"
        ? getSetCookie.call(response.headers)
        : response.headers.get("set-cookie")
          ? [response.headers.get("set-cookie") as string]
          : [];

    for (const raw of rawCookies) {
      const [nameVal, ...attrs] = raw.split(";");
      if (!nameVal) continue;
      const eqIdx = nameVal.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = nameVal.slice(0, eqIdx).trim();
      const value = decodeURIComponent(nameVal.slice(eqIdx + 1).trim());
      const isExpired = attrs.some((attr) => {
        const lower = attr.trim().toLowerCase();
        return (
          lower === "max-age=0" ||
          lower.startsWith("expires=thu, 01 jan 1970")
        );
      });

      if (isExpired || value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  getCookie(name: string): string | undefined {
    return this.cookies.get(name);
  }

  setCookie(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  clearCookies(): void {
    this.cookies.clear();
  }

  private withActiveCookies<T>(fn: () => Promise<T>): Promise<T> {
    activeCookieJar.clear();
    for (const [k, v] of this.cookies.entries()) {
      activeCookieJar.set(k, v);
    }
    return fn();
  }

  async call(
    handler: (request: Request) => Promise<Response>,
    url: string,
    init?: RequestInit
  ): Promise<Response>;
  async call<TParams extends Record<string, string>>(
    handler: (
      request: Request,
      context: { params: Promise<TParams> }
    ) => Promise<Response>,
    url: string,
    init: RequestInit | undefined,
    params: TParams
  ): Promise<Response>;
  async call<TParams extends Record<string, string>>(
    handler:
      | ((request: Request) => Promise<Response>)
      | ((
          request: Request,
          context: { params: Promise<TParams> }
        ) => Promise<Response>),
    url: string,
    init?: RequestInit,
    params?: TParams
  ): Promise<Response> {
    const req = new Request(url, init);
    const res = await this.withActiveCookies(() =>
      params
        ? (
            handler as (
              request: Request,
              context: { params: Promise<TParams> }
            ) => Promise<Response>
          )(req, { params: Promise.resolve(params) })
        : (handler as (request: Request) => Promise<Response>)(req)
    );
    this.syncFromResponse(res);
    return res;
  }
}

function buildPassingAnswers(assessmentId: string): Record<string, string[]> {
  const def = getAssessment(assessmentId);
  if (!def) {
    throw new Error(`Assessment "${assessmentId}" not found in catalog`);
  }
  const answers: Record<string, string[]> = {};
  for (const q of def.questions) {
    answers[q.id] = [...q.correctOptionIds];
  }
  return answers;
}

function buildWrongAnswers(assessmentId: string): Record<string, string[]> {
  const def = getAssessment(assessmentId);
  if (!def) {
    throw new Error(`Assessment "${assessmentId}" not found in catalog`);
  }
  const answers: Record<string, string[]> = {};
  for (const q of def.questions) {
    const wrong = q.options.find(
      (opt) => !q.correctOptionIds.includes(opt.id)
    );
    answers[q.id] = wrong ? [wrong.id] : [];
  }
  return answers;
}

/** Migration expectations derive from the registry, not from a hand-maintained count. */
const EXPECTED_VERSIONS = SQLITE_MIGRATIONS.map((m) => m.version);
const LATEST_VERSION = EXPECTED_VERSIONS[EXPECTED_VERSIONS.length - 1];

describe("Phase 7 Server Persistence, Schema Migrations, Authentication & API Routes", () => {
  const originalDbPath = process.env.ARCHVERSE_DB_PATH;
  const originalSecret = process.env.ARCHVERSE_SESSION_SECRET;
  const tempDirs: string[] = [];

  beforeEach(async () => {
    activeCookieJar.clear();
    process.env.ARCHVERSE_DB_PATH = ":memory:";
    process.env.ARCHVERSE_SESSION_SECRET =
      "test-secret-0123456789abcdef0123456789abcdef";
    await resetDatabaseForTests(":memory:");
  });

  afterEach(() => {
    closeAllDatabases();
    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    if (originalDbPath === undefined) {
      delete process.env.ARCHVERSE_DB_PATH;
    } else {
      process.env.ARCHVERSE_DB_PATH = originalDbPath;
    }
    if (originalSecret === undefined) {
      delete process.env.ARCHVERSE_SESSION_SECRET;
    } else {
      process.env.ARCHVERSE_SESSION_SECRET = originalSecret;
    }
  });

  describe("1. SQLite Schema Migrations & Reconnect Durability", () => {
    it("applies versioned migrations idempotently on :memory: with foreign keys enabled", () => {
      const db = getDatabase(":memory:");
      runLearningMigrations(db);
      runLearningMigrations(db);

      const migrations = listAppliedMigrations(":memory:");
      expect(migrations.map((m) => m.version)).toEqual(EXPECTED_VERSIONS);
      expect(migrations[0]?.version).toBe(1);
      expect(migrations[0]?.name).toBe("001_initial_learning_schema");
      expect(migrations[1]?.version).toBe(2);
      expect(migrations[1]?.name).toBe("002_phase8_ai_content_factory");
      expect(migrations[2]?.version).toBe(3);
      expect(migrations[2]?.name).toBe("003_phase9_production_indexes_and_integrity");
      expect(migrations[3]?.version).toBe(4);
      expect(migrations[3]?.name).toBe("004_phase9_worker_leases_and_postgres_readiness");
      expect(migrations[4]?.version).toBe(5);
      expect(migrations[4]?.name).toBe("005_phase12_workbench_architectures");
      expect(migrations[5]?.version).toBe(6);
      expect(migrations[5]?.name).toBe("006_phase13_workbench_experiments");
      expect(migrations[6]?.version).toBe(7);
      expect(migrations[6]?.name).toBe("007_phase14_challenges");

      const fkPragma = db.prepare("PRAGMA foreign_keys;").get() as {
        foreign_keys: number;
      };
      expect(fkPragma.foreign_keys).toBe(1);

      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC"
        )
        .all() as Array<{ name: string }>;
      expect(tables.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          "schema_migrations",
          "learners",
          "sessions",
          "enrollments",
          "lesson_progress",
          "assessment_attempts",
          "resume_state",
        ])
      );
    });

    it("creates parent directory, enables WAL mode, and preserves progress & scores across DB close/reopen", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-p7-"));
      tempDirs.push(tmpDir);
      const nestedDbPath = path.join(tmpDir, "nested", "dir", "learning.db");
      process.env.ARCHVERSE_DB_PATH = nestedDbPath;
      closeAllDatabases();

      const db = getDatabase();
      expect(fs.existsSync(path.dirname(nestedDbPath))).toBe(true);
      const journalPragma = db.prepare("PRAGMA journal_mode;").get() as {
        journal_mode: string;
      };
      expect(journalPragma.journal_mode.toLowerCase()).toBe("wal");

      const client = new CookieJarClient();
      const regRes = await client.call(
        registerRoute,
        "http://localhost:3000/api/auth/register",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "Durability@ArchVerse.dev",
            password: "StrongPassword123!",
            displayName: "Ada Lovelace",
          }),
        }
      );
      expect(regRes.status).toBe(201);
      const regJson = (await regRes.json()) as {
        learner: { id: string; email: string };
      };

      const enrollRes = await client.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            pathId: "path-distributed-systems",
            timestampIso: "2026-01-01T10:00:00.000Z",
          }),
        }
      );
      expect(enrollRes.status).toBe(200);

      const lesson = getCurriculumLesson("lesson-ds-lifecycle-synthesis")!;
      const chapterIds = lesson.chapterRefs.map((c) => c.id);
      const progRes = await client.call(
        progressPostRoute,
        "http://localhost:3000/api/learning/progress",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            lessonId: lesson.id,
            completedChapterIds: chapterIds,
            lastChapterId: chapterIds[1],
            lastTimeMs: 42000,
            timestampIso: "2026-01-01T10:05:00.000Z",
          }),
        }
      );
      expect(progRes.status).toBe(200);

      const submitRes = await client.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-ds-request-lifecycle-synthesis/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: buildPassingAnswers("assess-ds-request-lifecycle-synthesis"),
            submissionKey: "persist-sub-1",
            submittedAtIso: "2026-01-01T10:10:00.000Z",
          }),
        },
        { assessmentId: "assess-ds-request-lifecycle-synthesis" }
      );
      expect(submitRes.status).toBe(200);

      // Simulate full process restart / DB close & reopen
      closeAllDatabases();

      const reopenedDb = getDatabase(nestedDbPath);
      expect(reopenedDb.isOpen).toBe(true);
      expect(listAppliedMigrations(nestedDbPath).map((m) => m.version)).toEqual(EXPECTED_VERSIONS);

      const dashRes = await client.call(
        dashboardRoute,
        "http://localhost:3000/api/learning/dashboard"
      );
      expect(dashRes.status).toBe(200);
      const dashJson = (await dashRes.json()) as {
        learner: { id: string; email: string; displayName: string };
        dashboard: {
          enrolledPathCount: number;
          completedLessonCount: number;
          passedAssessmentsCount: number;
          averageAssessmentScorePct: number | null;
          resumeTarget?: { lessonId: string; lastTimeMs?: number; timeMs?: number };
        };
      };

      expect(dashJson.learner.id).toBe(regJson.learner.id);
      expect(dashJson.learner.email).toBe("durability@archverse.dev");
      expect(dashJson.dashboard.enrolledPathCount).toBe(1);
      expect(dashJson.dashboard.completedLessonCount).toBe(1);
      expect(dashJson.dashboard.passedAssessmentsCount).toBe(1);
      expect(dashJson.dashboard.averageAssessmentScorePct).toBe(100);
      expect(dashJson.dashboard.resumeTarget?.lessonId).toBe(lesson.id);
      expect(dashJson.dashboard.resumeTarget?.timeMs).toBe(42000);
    });
  });

  describe("2. Authentication, scrypt Hashing, Cookies, Logout Revocation & Anon Claim", () => {
    it("hashes passwords with scrypt + timingSafeEqual, signs cookies with HMAC-SHA256, and never leaks hashes", async () => {
      const reg = await registerAccount({
        email: "  Architect@Example.COM ",
        password: "SuperSecretPassword!",
        displayName: "Grace Hopper",
      });

      expect(reg.learner.email).toBe("architect@example.com");
      expect(reg.learner.kind).toBe("account");
      expect(reg.learner.displayName).toBe("Grace Hopper");
      expect("passwordHash" in reg.learner).toBe(false);
      expect("password_hash" in reg.learner).toBe(false);

      const db = getDatabase();
      const row = db
        .prepare("SELECT password_hash FROM learners WHERE id = ?")
        .get(reg.learner.id) as { password_hash: string };
      expect(row.password_hash).toMatch(/^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
      expect(verifyPassword("SuperSecretPassword!", row.password_hash)).toBe(
        true
      );
      expect(verifyPassword("WrongPassword!", row.password_hash)).toBe(false);

      const signed = signCookieValue("hello-learner");
      expect(verifySignedCookieValue(signed)).toBe("hello-learner");
      expect(verifySignedCookieValue(`${signed}tamper`)).toBeNull();
      expect(verifySignedCookieValue("tampered.signature")).toBeNull();
    });

    it("rejects wrong passwords, supports case-insensitive login, profile updates, and revokes tokens on logout", async () => {
      const client = new CookieJarClient();

      const regRes = await client.call(
        registerRoute,
        "http://localhost:3000/api/auth/register",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "UserOne@ArchVerse.dev",
            password: "CorrectHorseBattery99",
            displayName: "User One",
          }),
        }
      );
      expect(regRes.status).toBe(201);
      const setCookieHeader = regRes.headers.get("set-cookie") ?? "";
      expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(setCookieHeader.toLowerCase()).toContain("httponly");
      expect(setCookieHeader.toLowerCase()).toContain("samesite=lax");

      // Duplicate registration rejected
      const dupClient = new CookieJarClient();
      const dupRes = await dupClient.call(
        registerRoute,
        "http://localhost:3000/api/auth/register",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "userone@archverse.dev",
            password: "AnotherPassword123!",
          }),
        }
      );
      expect(dupRes.status).toBe(409);

      // Wrong password rejected
      const wrongLoginRes = await dupClient.call(
        loginRoute,
        "http://localhost:3000/api/auth/login",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "userone@archverse.dev",
            password: "WrongPassword123",
          }),
        }
      );
      expect(wrongLoginRes.status).toBe(401);

      // Profile update
      const patchRes = await client.call(
        profilePatchRoute,
        "http://localhost:3000/api/auth/profile",
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ displayName: "Principal Architect" }),
        }
      );
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as {
        learner: { displayName: string };
      };
      expect(patchJson.learner.displayName).toBe("Principal Architect");

      // Save raw session cookie to test server-side revocation even if replayed
      const capturedSessionCookie = client.getCookie(SESSION_COOKIE_NAME)!;
      expect(capturedSessionCookie).toBeTruthy();

      const logoutRes = await client.call(
        logoutRoute,
        "http://localhost:3000/api/auth/logout",
        {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        }
      );
      expect(logoutRes.status).toBe(200);
      expect(client.getCookie(SESSION_COOKIE_NAME)).toBeUndefined();

      // Replaying revoked session cookie must fail authentication
      client.setCookie(SESSION_COOKIE_NAME, capturedSessionCookie);
      const replaySessionRes = await client.call(
        getSessionRoute,
        "http://localhost:3000/api/auth/session"
      );
      expect(replaySessionRes.status).toBe(200);
      const replayJson = (await replaySessionRes.json()) as {
        authenticated: boolean;
        learner: unknown;
      };
      expect(replayJson.authenticated).toBe(false);
      expect(replayJson.learner).toBeNull();

      // Re-login with mixed-case email succeeds
      client.clearCookies();
      const loginRes = await client.call(
        loginRoute,
        "http://localhost:3000/api/auth/login",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "  USERONE@archverse.dev ",
            password: "CorrectHorseBattery99",
          }),
        }
      );
      expect(loginRes.status).toBe(200);
      const loginJson = (await loginRes.json()) as {
        authenticated: boolean;
        learner: { displayName: string; email: string };
      };
      expect(loginJson.authenticated).toBe(true);
      expect(loginJson.learner.displayName).toBe("Principal Architect");
    });

    it("claims anonymous progress seamlessly when an anonymous learner registers an account", async () => {
      const client = new CookieJarClient();

      // Anonymous enroll creates archverse_anon cookie
      const enrollRes = await client.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ pathId: "path-distributed-systems" }),
        }
      );
      expect(enrollRes.status).toBe(200);
      const anonCookie = client.getCookie(ANON_COOKIE_NAME);
      expect(anonCookie).toBeTruthy();

      const lesson = getCurriculumLesson("lesson-ds-request-journey")!;
      await client.call(
        progressPostRoute,
        "http://localhost:3000/api/learning/progress",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            lessonId: lesson.id,
            completedChapterIds: [lesson.chapterRefs[0]!.id],
            lastChapterId: lesson.chapterRefs[0]!.id,
            lastTimeMs: 12000,
          }),
        }
      );

      // Register while carrying archverse_anon cookie
      const regRes = await client.call(
        registerRoute,
        "http://localhost:3000/api/auth/register",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "claimed@archverse.dev",
            password: "ClaimPassword123!",
            displayName: "Claimed Learner",
          }),
        }
      );
      expect(regRes.status).toBe(201);
      expect(client.getCookie(SESSION_COOKIE_NAME)).toBeTruthy();
      expect(client.getCookie(ANON_COOKIE_NAME)).toBeUndefined();

      // Account now owns the previously anonymous progress
      const stateRes = await client.call(
        progressGetRoute,
        "http://localhost:3000/api/learning/progress"
      );
      const stateJson = (await stateRes.json()) as {
        learner: { kind: string; email: string };
        state: {
          enrollments: Record<string, unknown>;
          lessonProgress: Record<string, { completedChapterIds: string[] }>;
        };
      };
      expect(stateJson.learner.kind).toBe("account");
      expect(stateJson.learner.email).toBe("claimed@archverse.dev");
      expect(stateJson.state.enrollments["path-distributed-systems"]).toBeDefined();
      expect(
        stateJson.state.lessonProgress[lesson.id]?.completedChapterIds
      ).toEqual([lesson.chapterRefs[0]!.id]);

      // Old anon cookie cannot be used to impersonate the upgraded account after logout
      await client.call(logoutRoute, "http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      });
      client.setCookie(ANON_COOKIE_NAME, anonCookie!);
      const resolved = await resolveCurrentLearner({
        get: (name) => {
          const val = client.getCookie(name);
          return val ? { value: val } : undefined;
        },
      });
      expect(resolved).toBeNull();
    });
  });

  describe("3. Strict User Data Isolation, 401 Auth Guard & 403 CSRF Origin Check", () => {
    it("isolates User A and User B progress and assessment attempts", async () => {
      const userA = new CookieJarClient();
      const userB = new CookieJarClient();

      await userA.call(registerRoute, "http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: "usera@archverse.dev",
          password: "PasswordA123!",
          displayName: "User A",
        }),
      });

      await userB.call(registerRoute, "http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: "userb@archverse.dev",
          password: "PasswordB123!",
          displayName: "User B",
        }),
      });

      // User A enrolls, makes progress, and passes an assessment
      await userA.call(enrollRoute, "http://localhost:3000/api/learning/enroll", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ pathId: "path-distributed-systems" }),
      });

      const lesson = getCurriculumLesson("lesson-ds-request-journey")!;
      await userA.call(
        progressPostRoute,
        "http://localhost:3000/api/learning/progress",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            lessonId: lesson.id,
            completedChapterIds: lesson.chapterRefs.map((c) => c.id),
          }),
        }
      );

      await userA.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-ds-request-lifecycle-synthesis/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: buildPassingAnswers("assess-ds-request-lifecycle-synthesis"),
            submissionKey: "shared-key-test",
          }),
        },
        { assessmentId: "assess-ds-request-lifecycle-synthesis" }
      );

      // User B sees completely clean empty progress & attempts, and can even use same submissionKey independently
      const userBDashRes = await userB.call(
        dashboardRoute,
        "http://localhost:3000/api/learning/dashboard"
      );
      const userBDash = (await userBDashRes.json()) as {
        dashboard: {
          enrolledPathCount: number;
          completedLessonCount: number;
          assessmentAttemptsCount: number;
        };
      };
      expect(userBDash.dashboard.enrolledPathCount).toBe(0);
      expect(userBDash.dashboard.completedLessonCount).toBe(0);
      expect(userBDash.dashboard.assessmentAttemptsCount).toBe(0);

      const userBAssessRes = await userB.call(
        assessmentGetRoute,
        "http://localhost:3000/api/learning/assessments/assess-ds-request-lifecycle-synthesis",
        undefined,
        { assessmentId: "assess-ds-request-lifecycle-synthesis" }
      );
      const userBAssess = (await userBAssessRes.json()) as {
        attempts: unknown[];
        passed: boolean;
      };
      expect(userBAssess.attempts).toHaveLength(0);
      expect(userBAssess.passed).toBe(false);

      // User B submitting with the same submissionKey is NOT blocked or deduplicated against User A
      const userBSubmitRes = await userB.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-ds-request-lifecycle-synthesis/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: buildWrongAnswers("assess-ds-request-lifecycle-synthesis"),
            submissionKey: "shared-key-test",
          }),
        },
        { assessmentId: "assess-ds-request-lifecycle-synthesis" }
      );
      expect(userBSubmitRes.status).toBe(200);
      const userBSubmitJson = (await userBSubmitRes.json()) as {
        deduplicated: boolean;
        attempt: { passed: boolean };
      };
      expect(userBSubmitJson.deduplicated).toBe(false);
      expect(userBSubmitJson.attempt.passed).toBe(false);
    });

    it("rejects unauthenticated PATCH /api/auth/profile with 401 and cross-origin requests with 403", async () => {
      const guest = new CookieJarClient();

      // Unauthenticated PATCH rejected 401
      const unauthPatch = await guest.call(
        profilePatchRoute,
        "http://localhost:3000/api/auth/profile",
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ displayName: "Hacker" }),
        }
      );
      expect(unauthPatch.status).toBe(401);

      // Anonymous cookie PATCH also rejected 401
      await guest.call(enrollRoute, "http://localhost:3000/api/learning/enroll", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ pathId: "path-distributed-systems" }),
      });
      const anonPatch = await guest.call(
        profilePatchRoute,
        "http://localhost:3000/api/auth/profile",
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ displayName: "Anon" }),
        }
      );
      expect(anonPatch.status).toBe(401);

      // Invalid origin rejected 403 across mutating routes
      const badOriginEnroll = await guest.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://evil.attacker.example",
          },
          body: JSON.stringify({ pathId: "path-distributed-systems" }),
        }
      );
      expect(badOriginEnroll.status).toBe(403);

      const badRefererLogin = await guest.call(
        loginRoute,
        "http://localhost:3000/api/auth/login",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            referer: "https://evil.attacker.example/phish",
          },
          body: JSON.stringify({
            email: "a@b.com",
            password: "password123",
          }),
        }
      );
      expect(badRefererLogin.status).toBe(403);

      expect(() =>
        assertSameOrigin(
          new Request("http://localhost:3000/api/learning/progress", {
            method: "POST",
            headers: { "sec-fetch-site": "cross-site" },
          })
        )
      ).toThrow();
    });
  });

  describe("4. Assessment Anti-Spoiler, Idempotent submissionKey & Lesson Auto-Completion", () => {
    it("strips correctOptionIds, explanation, and option feedback from GET assessment responses", async () => {
      const client = new CookieJarClient();
      const res = await client.call(
        assessmentGetRoute,
        "http://localhost:3000/api/learning/assessments/assess-ds-request-lifecycle-synthesis",
        undefined,
        { assessmentId: "assess-ds-request-lifecycle-synthesis" }
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        assessment: Record<string, unknown>;
        attempts: unknown[];
      };

      const validated = PublicAssessmentDefinitionSchema.parse(json.assessment);
      expect(validated.questions.length).toBeGreaterThan(0);

      const serialized = JSON.stringify(json.assessment);
      expect(serialized).not.toContain("correctOptionIds");
      expect(serialized).not.toContain("explanation");
      expect(serialized).not.toContain("feedback");
    });

    it("deduplicates repeated submissions with the same submissionKey and auto-completes lesson when threshold is met", async () => {
      const client = new CookieJarClient();
      const lesson = getCurriculumLesson("lesson-ds-lifecycle-synthesis")!;
      const twoChapters = lesson.chapterRefs.map((c) => c.id);

      // Step 1: Complete minChaptersCompleted (2), but required assessment is not passed yet
      const progRes = await client.call(
        progressPostRoute,
        "http://localhost:3000/api/learning/progress",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            lessonId: lesson.id,
            completedChapterIds: twoChapters,
            timestampIso: "2026-02-01T12:00:00.000Z",
          }),
        }
      );
      expect(progRes.status).toBe(200);
      const progJson = (await progRes.json()) as {
        learner: { id: string };
        lessonProgress: { status: string };
        dashboard: { completedLessonCount: number };
      };
      expect(progJson.lessonProgress.status).toBe("in-progress");
      expect(progJson.dashboard.completedLessonCount).toBe(0);

      // Step 2: Submit passing assessment with submissionKey
      const sub1Res = await client.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-ds-request-lifecycle-synthesis/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: buildPassingAnswers("assess-ds-request-lifecycle-synthesis"),
            submissionKey: "idemp-key-001",
            submittedAtIso: "2026-02-01T12:05:00.000Z",
          }),
        },
        { assessmentId: "assess-ds-request-lifecycle-synthesis" }
      );
      expect(sub1Res.status).toBe(200);
      const sub1Json = (await sub1Res.json()) as {
        deduplicated: boolean;
        attempt: { attemptId: string; passed: boolean; scorePct: number };
        dashboard: {
          completedLessonCount: number;
          assessmentAttemptsCount: number;
        };
      };
      expect(sub1Json.deduplicated).toBe(false);
      expect(sub1Json.attempt.passed).toBe(true);
      expect(sub1Json.attempt.scorePct).toBe(100);
      expect(sub1Json.dashboard.completedLessonCount).toBe(1);
      expect(sub1Json.dashboard.assessmentAttemptsCount).toBe(1);

      // Step 3: Repeat exact submissionKey -> deduplicated=true, 1 row in SQLite
      const sub2Res = await client.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-ds-request-lifecycle-synthesis/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: buildPassingAnswers("assess-ds-request-lifecycle-synthesis"),
            submissionKey: "idemp-key-001",
            submittedAtIso: "2026-02-01T12:06:00.000Z",
          }),
        },
        { assessmentId: "assess-ds-request-lifecycle-synthesis" }
      );
      expect(sub2Res.status).toBe(200);
      const sub2Json = (await sub2Res.json()) as {
        deduplicated: boolean;
        attempt: { attemptId: string };
        dashboard: { assessmentAttemptsCount: number };
      };
      expect(sub2Json.deduplicated).toBe(true);
      expect(sub2Json.attempt.attemptId).toBe(sub1Json.attempt.attemptId);
      expect(sub2Json.dashboard.assessmentAttemptsCount).toBe(1);

      // Verify persisted lesson_progress row is now "completed"
      const persisted = await getPersistedProgressState(progJson.learner.id);
      expect(persisted.lessonProgress[lesson.id]?.status).toBe("completed");
      expect(persisted.lessonProgress[lesson.id]?.completedAtIso).toBeDefined();
      expect(persisted.attempts).toHaveLength(1);

      // Paths route returns published paths and derived progress
      const pathsRes = await client.call(
        pathsRoute,
        "http://localhost:3000/api/learning/paths"
      );
      expect(pathsRes.status).toBe(200);
      const pathsJson = (await pathsRes.json()) as {
        paths: Array<{ id: string }>;
        pathProgress: Array<{ pathId: string; lessonsCompleted: number }>;
      };
      expect(pathsJson.paths.length).toBeGreaterThanOrEqual(5);
      const dsProgress = pathsJson.pathProgress.find(
        (p) => p.pathId === "path-distributed-systems"
      );
      expect(dsProgress?.lessonsCompleted).toBe(1);
    });

    it("rejects markCompleted abuse, prevents attemptId collisions, strips prior GET answer keys, enforces CSRF/expired sessions, and honors claimAnonymousProgress=false", async () => {
      const attackerClient = new CookieJarClient();

      // 1. Reject client-controlled markCompleted: true with HTTP 400
      const cheatRes = await attackerClient.call(
        progressPostRoute,
        "http://localhost:3000/api/learning/progress",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            lessonId: "lesson-ds-lifecycle-synthesis",
            completedChapterIds: [
              "ch-ds-sync-vs-async-review",
              "ch-ds-failure-attribution-review",
            ],
            markCompleted: true,
          }),
        }
      );
      expect(cheatRes.status).toBe(400);
      const cheatJson = (await cheatRes.json()) as { code?: string };
      expect(cheatJson.code).toBe("FORBIDDEN_FIELD");

      // 2. Spoofed timestampIso & attemptId are ignored; repeated unkeyed submits never cause PK 500
      const spoof1 = await attackerClient.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-sdf-fundamentals-check/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: { "q-sdf-1": ["opt-drop-wal"], "q-sdf-2": ["opt-false"] },
            attemptId: "attacker-fixed-id",
            submittedAtIso: "zzzz-not-iso",
          }),
        },
        { assessmentId: "assess-sdf-fundamentals-check" }
      );
      expect(spoof1.status).toBe(200);
      const spoof1Json = (await spoof1.json()) as {
        attempt: { attemptId: string; submittedAtIso: string; passed: boolean };
      };
      expect(spoof1Json.attempt.attemptId).not.toBe("attacker-fixed-id");
      expect(Number.isNaN(Date.parse(spoof1Json.attempt.submittedAtIso))).toBe(
        false
      );

      const spoof2 = await attackerClient.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-sdf-fundamentals-check/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: { "q-sdf-1": ["opt-drop-wal"], "q-sdf-2": ["opt-false"] },
            attemptId: "attacker-fixed-id",
            submittedAtIso: "zzzz-not-iso",
          }),
        },
        { assessmentId: "assess-sdf-fundamentals-check" }
      );
      expect(spoof2.status).toBe(200);
      const spoof2Json = (await spoof2.json()) as {
        attempt: { attemptId: string };
      };
      expect(spoof2Json.attempt.attemptId).not.toBe(
        spoof1Json.attempt.attemptId
      );

      // 3. GET assessment must NOT leak questionResults / correctOptionIds across reloads
      const getAssessRes = await attackerClient.call(
        assessmentGetRoute,
        "http://localhost:3000/api/learning/assessments/assess-sdf-fundamentals-check",
        undefined,
        { assessmentId: "assess-sdf-fundamentals-check" }
      );
      expect(getAssessRes.status).toBe(200);
      const getAssessText = await getAssessRes.text();
      expect(getAssessText).not.toContain("questionResults");
      expect(getAssessText).not.toContain("correctOptionIds");
      expect(getAssessText).not.toContain(
        "Read replicas and in-memory caching absorb read volume"
      );

      // 4. Same submissionKey on a different assessment returns 409 SUBMISSION_KEY_CONFLICT
      const conflictSetup = await attackerClient.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-sdf-fundamentals-check/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: { "q-sdf-1": ["opt-drop-wal"], "q-sdf-2": ["opt-false"] },
            submissionKey: "shared-key-conflict",
          }),
        },
        { assessmentId: "assess-sdf-fundamentals-check" }
      );
      expect(conflictSetup.status).toBe(200);

      const conflictHit = await attackerClient.call(
        assessmentSubmitRoute,
        "http://localhost:3000/api/learning/assessments/assess-sr-resilience-check/submit",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            answers: { "q-sr-1": ["opt-timeouts", "opt-pool-caps"] },
            submissionKey: "shared-key-conflict",
          }),
        },
        { assessmentId: "assess-sr-resilience-check" }
      );
      expect(conflictHit.status).toBe(409);

      // 5. CSRF Origin: null and untrusted x-forwarded-host spoofing fail 403; malformed JSON fails 400; missing route resource fails 404
      const nullOriginRes = await attackerClient.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          headers: { "content-type": "application/json", origin: "null" },
          body: JSON.stringify({ pathId: "path-distributed-systems" }),
        }
      );
      expect(nullOriginRes.status).toBe(403);

      const spoofedForwardedRes = await attackerClient.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://evil.example",
            "x-forwarded-host": "evil.example",
            "x-forwarded-proto": "https",
          },
          body: JSON.stringify({ pathId: "path-distributed-systems" }),
        }
      );
      expect(spoofedForwardedRes.status).toBe(403);

      const badJsonRes = await attackerClient.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: "{not-json",
        }
      );
      expect(badJsonRes.status).toBe(400);

      const notFoundAssessRes = await attackerClient.call(
        assessmentGetRoute,
        "http://localhost:3000/api/learning/assessments/assess-does-not-exist",
        undefined,
        { assessmentId: "assess-does-not-exist" }
      );
      expect(notFoundAssessRes.status).toBe(404);

      // 6. Opting out via claimAnonymousProgress: false leaves guest progress unclaimed + expired sessions fail cleanly
      const guestClient = new CookieJarClient();
      const guestEnroll = await guestClient.call(
        enrollRoute,
        "http://localhost:3000/api/learning/enroll",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ pathId: "path-distributed-systems" }),
        }
      );
      expect(guestEnroll.status).toBe(200);

      const optOutReg = await guestClient.call(
        registerRoute,
        "http://localhost:3000/api/auth/register",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({
            email: "optout@archverse.dev",
            password: "OptOutPassword123!",
            displayName: "Clean Slate",
            claimAnonymousProgress: false,
          }),
        }
      );
      expect(optOutReg.status).toBe(201);

      const optOutDash = await guestClient.call(
        dashboardRoute,
        "http://localhost:3000/api/learning/dashboard"
      );
      const optOutDashJson = (await optOutDash.json()) as {
        dashboard: { enrolledPathCount: number; assessmentAttemptsCount: number };
      };
      expect(optOutDashJson.dashboard.enrolledPathCount).toBe(0);
      expect(optOutDashJson.dashboard.assessmentAttemptsCount).toBe(0);

      // Expire the active session directly in SQLite and verify session check drops back to unauthenticated
      const db = getDatabase();
      db.prepare(`UPDATE sessions SET expires_at = ?`).run(
        "2020-01-01T00:00:00.000Z"
      );
      const expiredSessionRes = await guestClient.call(
        getSessionRoute,
        "http://localhost:3000/api/auth/session"
      );
      const expiredJson = (await expiredSessionRes.json()) as {
        authenticated: boolean;
        learner: unknown;
      };
      expect(expiredJson.authenticated).toBe(false);
      expect(expiredJson.learner).toBeNull();
    });
  });
});
