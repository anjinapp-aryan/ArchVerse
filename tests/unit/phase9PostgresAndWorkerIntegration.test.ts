import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentBrief } from "@/engine/factory";
import { getAssessment, getCurriculumLesson } from "@/engine/learning";
import {
  ARCHVERSE_PERSISTED_TABLES,
  DatabaseConfigurationError,
  PGliteDatabaseAdapter,
  POSTGRES_MIGRATIONS,
  resolveDatabaseProvider,
  setDatabaseAdapterOverride,
} from "@/server/database";
import {
  ANON_COOKIE_NAME,
  getDashboardForLearner,
  getPersistedProgressState,
  loginWithPassword,
  logoutSession,
  pruneStaleAnonymousLearners,
  registerAccount,
  resolveCurrentLearner,
  SESSION_COOKIE_NAME,
  signCookieValue,
  syncLearnerLessonProgress,
  updateLearnerDisplayName,
} from "@/server/learning";
import {
  claimNextQueuedFactoryJob,
  createFactoryJob,
  getDynamicAssessment,
  getDynamicCatalogLearningPaths,
  getDynamicCurriculumLesson,
  getFactoryJobById,
  getFactoryJobDetails,
  ProviderError,
  publishApprovedVersion,
  recoverOrphanedFactoryJobs,
  renewFactoryJobLease,
  resetOrphanRecoveryForTests,
  rollbackPublishedVersion,
  submitReviewDecision,
  updateFactoryJobState,
  type ContentModelProvider,
} from "@/server/factory";
import {
  runFactoryWorkerTick,
  startFactoryWorkerLoop,
} from "@/server/worker/factoryWorker";
import { resetOperationalMetrics, resetStartupDiagnosticsForTests } from "@/server/observability";
import { GET as readyGetRoute } from "@/app/api/ready/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { POST as jobsPostRoute } from "@/app/api/factory/jobs/route";
import { POST as jobRunRoute } from "@/app/api/factory/jobs/[jobId]/run/route";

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

class CookieClient {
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
      const expired = attrs.some((a) => {
        const lower = a.trim().toLowerCase();
        return lower === "max-age=0" || lower.startsWith("expires=thu, 01 jan 1970");
      });
      if (expired || value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async call<TArgs extends unknown[]>(
    handler: (req: Request, ...args: TArgs) => Promise<Response>,
    url: string,
    init?: RequestInit,
    ...args: TArgs
  ): Promise<Response> {
    activeCookieJar.clear();
    for (const [k, v] of this.cookies.entries()) {
      activeCookieJar.set(k, v);
    }
    const headers = new Headers(init?.headers);
    if (!headers.has("origin") && init?.method && init.method !== "GET") {
      headers.set("origin", new URL(url).origin);
    }
    const res = await handler(new Request(url, { ...init, headers }), ...args);
    this.syncFromResponse(res);
    return res;
  }
}

function buildBrief(topic: string): ContentBrief {
  return {
    topic,
    domain: "distributed-systems",
    difficulty: "intermediate",
    targetPathId: "path-distributed-systems",
    learningObjectives: [
      `Design a resilient architecture for ${topic}`,
      "Analyze latency, durability, and backpressure trade-offs",
    ],
    prerequisiteConcepts: ["HTTP", "Consensus"],
    targetDurationMinutes: 25,
    technicalDepth: "practical",
    desiredConcepts: ["Leader Election", "Quorum", "Backpressure"],
    scope: {
      includeHld: true,
      includeLld: true,
      includeSimulation: true,
      includeExperiments: true,
      includeAssessments: true,
    },
    constraints: ["Keep failure modes deterministic and verifiable"],
  };
}

describe("Phase 9 PostgreSQL Dialect (PGlite) & Standalone Background Worker Integration", () => {
  const savedEnv = {
    VERCEL: process.env.VERCEL,
    DATABASE_PROVIDER: process.env.DATABASE_PROVIDER,
    DATABASE_URL: process.env.DATABASE_URL,
    ARCHVERSE_SESSION_SECRET: process.env.ARCHVERSE_SESSION_SECRET,
    ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS:
      process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS,
    ARCHVERSE_FACTORY_EXECUTION_MODE:
      process.env.ARCHVERSE_FACTORY_EXECUTION_MODE,
  };

  let pgAdapter: PGliteDatabaseAdapter | null = null;

  beforeEach(async () => {
    activeCookieJar.clear();
    resetOperationalMetrics();
    resetStartupDiagnosticsForTests();
    resetOrphanRecoveryForTests();

    process.env.ARCHVERSE_SESSION_SECRET =
      "phase9-pg-integration-secret-0123456789abcdef0123456789";
    process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS =
      "pg-reviewer@archverse.local,pg-author@archverse.local";
    delete process.env.VERCEL;
    delete process.env.ARCHVERSE_FACTORY_EXECUTION_MODE;

    pgAdapter = new PGliteDatabaseAdapter();
    await pgAdapter.ensureMigrated();
    setDatabaseAdapterOverride(pgAdapter);
  });

  afterEach(async () => {
    setDatabaseAdapterOverride(null);
    if (pgAdapter) {
      await pgAdapter.close();
      pgAdapter = null;
    }
    activeCookieJar.clear();

    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it("enforces fail-fast Vercel + DATABASE_PROVIDER validation", () => {
    expect(() =>
      resolveDatabaseProvider(undefined, { VERCEL: "1" })
    ).toThrowError(DatabaseConfigurationError);

    expect(() =>
      resolveDatabaseProvider(undefined, {
        VERCEL: "1",
        DATABASE_PROVIDER: "sqlite",
      })
    ).toThrowError(DatabaseConfigurationError);

    expect(() =>
      resolveDatabaseProvider(undefined, {
        DATABASE_PROVIDER: "mysql",
      })
    ).toThrowError(DatabaseConfigurationError);

    expect(
      resolveDatabaseProvider(undefined, {
        VERCEL: "1",
        DATABASE_URL:
          "postgresql://user:pass@ep-demo-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require",
      })
    ).toBe("postgres");
  });

  it("applies all PostgreSQL migrations idempotently, reports diagnostics, and rolls back failed transactions", async () => {
    const adapter = pgAdapter!;
    // Re-running ensureMigrated must remain idempotent
    await adapter.ensureMigrated();

    const diagnostics = await adapter.getDiagnostics();
    expect(diagnostics.provider).toBe("postgres");
    expect(diagnostics.dialect).toBe("postgres");
    expect(diagnostics.integrityCheckOk).toBe(true);
    expect(diagnostics.appliedMigrations).toHaveLength(
      POSTGRES_MIGRATIONS.length
    );
    expect(diagnostics.appliedMigrations.map((m) => m.name)).toEqual([
      "001_initial_learning_schema",
      "002_phase8_ai_content_factory",
      "003_phase9_production_indexes_and_integrity",
      "004_phase9_worker_leases_and_postgres_readiness",
      "005_phase12_workbench_architectures",
      "006_phase13_workbench_experiments",
      "007_phase14_challenges",
    ]);

    for (const table of ARCHVERSE_PERSISTED_TABLES) {
      expect(typeof diagnostics.tableRowCounts[table]).toBe("number");
    }

    // Transaction rollback guarantee on PostgreSQL
    await expect(
      adapter.transaction(async (tx) => {
        await tx.execute(
          `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
           VALUES (?, 'account', ?, ?, ?, 'learner', ?, ?)`,
          [
            "rollback-test-id",
            "rollback@archverse.dev",
            "scrypt$aa$bb",
            "Rollback Test",
            "2026-03-01T00:00:00.000Z",
            "2026-03-01T00:00:00.000Z",
          ]
        );
        throw new Error("Simulated transaction abort");
      })
    ).rejects.toThrow("Simulated transaction abort");

    const checkRow = await adapter.queryOne<{ id: string }>(
      "SELECT id FROM learners WHERE id = ?",
      ["rollback-test-id"]
    );
    expect(checkRow).toBeNull();

    // Readiness endpoint succeeds on PostgreSQL without leaking secret URLs
    process.env.DATABASE_PROVIDER = "postgres";
    process.env.DATABASE_URL =
      "postgresql://supersecret:password123@ep-secret-pooler.aws.neon.tech/neondb?sslmode=require";
    const readyRes = await readyGetRoute(
      new Request("http://localhost:3000/api/ready")
    );
    expect(readyRes.status).toBe(200);
    const raw = await readyRes.text();
    expect(raw).not.toContain("supersecret");
    expect(raw).not.toContain("password123");
    expect(raw).not.toContain("ep-secret-pooler");
  });

  it("executes Phase 7 auth, guest progress claiming, JSONB progress sync, logout revocation, and pruning on Postgres", async () => {
    const adapter = pgAdapter!;
    const lesson = getCurriculumLesson("lesson-ds-request-journey")!;
    const nowIso = "2026-03-02T10:00:00.000Z";

    // Create an anonymous learner directly and seed progress
    await adapter.execute(
      `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
       VALUES ('anon-pg-1', 'anonymous', NULL, NULL, 'Guest Architect', 'learner', ?, ?)`,
      [nowIso, nowIso]
    );
    await syncLearnerLessonProgress("anon-pg-1", {
      lessonId: lesson.id,
      pathId: lesson.pathId,
      courseId: lesson.courseId,
      moduleId: lesson.moduleId,
      visitedChapterIds: [lesson.chapterRefs[0]!.id],
      completedChapterIds: [lesson.chapterRefs[0]!.id],
      visitedStepIds: ["step-1"],
      lastChapterId: lesson.chapterRefs[0]!.id,
      lastTimeMs: 9500,
      timestampIso: nowIso,
    });

    // Claim anonymous progress during account registration
    const reg = await registerAccount(
      {
        email: "PG.Architect@Example.com",
        password: "PostgresPassword123!",
        displayName: "Ada Lovelace",
      },
      { anonymousLearnerId: "anon-pg-1" }
    );
    expect(reg.learner.email).toBe("pg.architect@example.com");
    expect(reg.learner.kind).toBe("account");

    const state = await getPersistedProgressState(reg.learner.id);
    expect(state.lessonProgress[lesson.id]?.completedChapterIds).toEqual([
      lesson.chapterRefs[0]!.id,
    ]);
    expect(state.lessonProgress[lesson.id]?.lastTimeMs).toBe(9500);

    // Login, profile update, session resolve & logout revocation
    const loggedIn = await loginWithPassword({
      email: "pg.architect@example.com",
      password: "PostgresPassword123!",
    });
    const updated = await updateLearnerDisplayName(
      loggedIn.learner.id,
      "Ada Byron"
    );
    expect(updated.displayName).toBe("Ada Byron");

    const signedSessionCookie = signCookieValue(loggedIn.sessionToken);
    const resolvedBeforeLogout = await resolveCurrentLearner({
      get: (name) =>
        name === SESSION_COOKIE_NAME
          ? { value: signedSessionCookie }
          : undefined,
    });
    expect(resolvedBeforeLogout?.displayName).toBe("Ada Byron");

    await logoutSession({
      get: (name) =>
        name === SESSION_COOKIE_NAME
          ? { value: signedSessionCookie }
          : undefined,
    });
    const resolvedAfterLogout = await resolveCurrentLearner({
      get: (name) =>
        name === SESSION_COOKIE_NAME
          ? { value: signedSessionCookie }
          : undefined,
    });
    expect(resolvedAfterLogout).toBeNull();

    const dashboard = await getDashboardForLearner(loggedIn.learner.id);
    expect(dashboard.resumeTarget?.lessonId).toBe(lesson.id);

    // Abandoned anonymous pruning in Postgres
    const staleIso = "2025-01-01T00:00:00.000Z";
    await adapter.execute(
      `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
       VALUES ('anon-pg-stale', 'anonymous', NULL, NULL, 'Old Guest', 'learner', ?, ?)`,
      [staleIso, staleIso]
    );
    const pruned = await pruneStaleAnonymousLearners(
      adapter,
      "2026-03-02T00:00:00.000Z",
      90
    );
    expect(pruned).toBe(1);
    expect(
      ANON_COOKIE_NAME.length > 0 && SESSION_COOKIE_NAME.length > 0
    ).toBe(true);
  });

  it("supports worker mode HTTP 202 queueing, atomic concurrent SKIP LOCKED claiming, lease renewal, retry backoff, orphan recovery, and immutable publication/rollback on Postgres", async () => {
    process.env.ARCHVERSE_FACTORY_EXECUTION_MODE = "worker";

    const reviewerClient = new CookieClient();
    const regRes = await reviewerClient.call(
      registerRoute,
      "http://localhost:3000/api/auth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "pg-reviewer@archverse.local",
          password: "ReviewerPassword123!",
          displayName: "PG Reviewer",
        }),
      }
    );
    expect(regRes.status).toBe(201);
    const { learner: reviewer } = (await regRes.json()) as {
      learner: Parameters<typeof createFactoryJob>[0];
    };

    // 1. POST /api/factory/jobs with async:true + autoRun:true in worker mode -> 202 queuedForWorker
    const queueRes = await reviewerClient.call(
      jobsPostRoute,
      "http://localhost:3000/api/factory/jobs",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brief: buildBrief("Consistent Hashing Ring Dynamics"),
          idempotencyKey: "pg-worker-idem-1",
          autoRun: true,
          async: true,
        }),
      }
    );
    expect(queueRes.status).toBe(202);
    const queueJson = (await queueRes.json()) as {
      accepted: boolean;
      queuedForWorker: boolean;
      job: { id: string; status: string };
    };
    expect(queueJson.accepted).toBe(true);
    expect(queueJson.queuedForWorker).toBe(true);
    expect(queueJson.job.status).toBe("queued");

    // 2. Concurrent claim race between 2 workers: strictly ONE worker wins the single queued job
    const [claimA, claimB] = await Promise.all([
      claimNextQueuedFactoryJob("worker-alpha", 30_000),
      claimNextQueuedFactoryJob("worker-beta", 30_000),
    ]);
    const winners = [claimA, claimB].filter((j) => j !== null);
    expect(winners).toHaveLength(1);
    const claimed = winners[0]!;
    expect(claimed.status).toBe("running");

    // 3. Lease renewal succeeds only for owning worker
    const wrongRenew = await renewFactoryJobLease(
      claimed.id,
      claimed.id === claimA?.id ? "worker-beta" : "worker-alpha",
      30_000
    );
    expect(wrongRenew).toBe(false);
    const ownerId = claimA ? "worker-alpha" : "worker-beta";
    expect(await renewFactoryJobLease(claimed.id, ownerId, 30_000)).toBe(true);

    // Reset back to queued so the worker tick processes it cleanly end-to-end
    await updateFactoryJobState(claimed.id, {
      status: "queued",
      workerId: null,
      leaseExpiresAtIso: null,
      heartbeatAtIso: null,
      updatedAtIso: new Date().toISOString(),
    });

    const tickResult = await runFactoryWorkerTick({
      workerId: "worker-e2e-pg",
      maxConcurrentJobs: 2,
      leaseDurationMs: 30_000,
    });
    expect(tickResult.claimedJobIds).toEqual([claimed.id]);
    expect(tickResult.completedJobIds).toEqual([claimed.id]);

    const afterWorker = await getFactoryJobById(claimed.id);
    expect(afterWorker?.status).toBe("awaiting-review");
    expect(afterWorker?.activeVersionId).toBeTruthy();
    const afterWorkerLeaseRow = await pgAdapter!.queryOne<{
      worker_id: string | null;
      lease_expires_at: string | null;
    }>("SELECT worker_id, lease_expires_at FROM factory_jobs WHERE id = ?", [
      claimed.id,
    ]);
    expect(afterWorkerLeaseRow?.worker_id).toBeNull();
    expect(afterWorkerLeaseRow?.lease_expires_at).toBeNull();

    // 4. Review, publish, dynamic bridge resolution, and rollback
    const details = await getFactoryJobDetails(claimed.id, reviewer);
    const version1 = details.activeVersion!;
    await submitReviewDecision(claimed.id, reviewer, {
      versionId: version1.id,
      decision: "approved",
      notes: "Verified under Postgres dialect.",
    });
    const pub = await publishApprovedVersion(claimed.id, reviewer);
    expect(pub.publication.status).toBe("published");

    const dynamicPaths = await getDynamicCatalogLearningPaths();
    const targetLessonId = version1.bundle.lessonDefinition.id;
    const targetAssessmentId = version1.bundle.assessments[0]!.id;
    expect(
      dynamicPaths.some((p) =>
        p.courses.some((c) =>
          c.modules.some((m) => m.lessons.some((l) => l.id === targetLessonId))
        )
      )
    ).toBe(true);
    expect(
      (await getDynamicCurriculumLesson(targetLessonId))?.id ??
        getCurriculumLesson(targetLessonId)?.id
    ).toBe(targetLessonId);
    expect(
      (await getDynamicAssessment(targetAssessmentId))?.id ??
        getAssessment(targetAssessmentId)?.id
    ).toBe(targetAssessmentId);

    const rolledBack = await rollbackPublishedVersion(
      pub.publication.id,
      reviewer
    );
    expect(rolledBack.publication.status).toBe("rolled-back");

    // 5. Transient worker retry backoff -> scheduled next_retry_at -> recovers when elapsed
    const transientJob = (
      await createFactoryJob(reviewer, {
        brief: buildBrief("Distributed Locks & Fencing Tokens"),
      })
    ).job;

    let attempts = 0;
    const flakyProvider: ContentModelProvider = {
      id: "gemini",
      label: "Transient Flaky Gemini",
      defaultModel: "gemini-2.5-flash",
      async generateJson() {
        attempts += 1;
        throw new ProviderError("Temporary 503 overload", 503, "UPSTREAM_503", true);
      },
    };

    const failTick = await runFactoryWorkerTick({
      workerId: "worker-retry-1",
      maxRetries: 2,
      baseBackoffMs: 10_000,
      pipelineOptions: { providerOverride: flakyProvider, stageTimeoutMs: 5_000 },
    });
    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(failTick.retriedJobIds).toEqual([transientJob.id]);
    const queuedForRetry = await getFactoryJobById(transientJob.id);
    expect(queuedForRetry?.status).toBe("queued");
    const retryRow = await pgAdapter!.queryOne<{ next_retry_at: unknown }>(
      "SELECT next_retry_at FROM factory_jobs WHERE id = ?",
      [transientJob.id]
    );
    expect(retryRow?.next_retry_at).toBeTruthy();

    // Immediate tick does NOT claim because nextRetryAtIso is in the future
    const skippedTick = await runFactoryWorkerTick({
      workerId: "worker-retry-2",
    });
    expect(skippedTick.claimedJobIds).toEqual([]);

    // Fast-forward nextRetryAtIso to past and verify run via mock provider succeeds
    await updateFactoryJobState(transientJob.id, {
      nextRetryAtIso: new Date(Date.now() - 5_000).toISOString(),
      updatedAtIso: new Date().toISOString(),
    });
    const loopRecovered: string[] = [];
    const handle = startFactoryWorkerLoop({
      workerId: "worker-loop-pg",
      pollIntervalMs: 30,
      leaseDurationMs: 20_000,
      closeAdaptersOnStop: false,
      registerSignalHandlers: false,
    });
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const check = await getFactoryJobById(transientJob.id);
      if (check?.status === "awaiting-review") {
        loopRecovered.push(check.id);
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    await handle.stop("test-complete");
    expect(loopRecovered).toEqual([transientJob.id]);

    // 6. Expired lease orphan recovery
    const orphanJob = (
      await createFactoryJob(reviewer, {
        brief: buildBrief("Geo-Replicated Write Quorum"),
      })
    ).job;
    await updateFactoryJobState(orphanJob.id, {
      status: "running",
      workerId: "dead-worker-99",
      leaseExpiresAtIso: new Date(Date.now() - 60_000).toISOString(),
      updatedAtIso: new Date().toISOString(),
    });

    const recovery = await recoverOrphanedFactoryJobs();
    expect(recovery.recoveredJobIds).toContain(orphanJob.id);
    const recoveredJob = await getFactoryJobById(orphanJob.id);
    expect(recoveredJob?.status).toBe("failed");
    const recoveredLeaseRow = await pgAdapter!.queryOne<{
      worker_id: string | null;
      lease_expires_at: string | null;
    }>("SELECT worker_id, lease_expires_at FROM factory_jobs WHERE id = ?", [
      orphanJob.id,
    ]);
    expect(recoveredLeaseRow?.worker_id).toBeNull();
    expect(recoveredLeaseRow?.lease_expires_at).toBeNull();

    // 7. Re-queue failed job via /run?async=true in worker mode -> 202
    const rerunRes = await reviewerClient.call(
      jobRunRoute,
      `http://localhost:3000/api/factory/jobs/${orphanJob.id}/run?async=true`,
      { method: "POST" },
      { params: Promise.resolve({ jobId: orphanJob.id }) }
    );
    expect(rerunRes.status).toBe(202);
    const rerunJson = (await rerunRes.json()) as {
      queuedForWorker: boolean;
      job: { status: string };
    };
    expect(rerunJson.queuedForWorker).toBe(true);
    expect(rerunJson.job.status).toBe("queued");
  }, 20_000);
});
