import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PGliteDatabaseAdapter,
  POSTGRES_MIGRATIONS,
  SQLITE_MIGRATIONS,
  SqliteDatabaseAdapter,
  setDatabaseAdapterOverride,
  type DatabaseAdapter,
} from "@/server/database";
import { getChallenge, instantiateChallengeStarter, type ChallengeDefinition } from "@/engine/challenges";
import {
  getChallengeAttemptForLearner,
  getChallengeProgressOverview,
  listChallengeAttemptsForLearner,
  MAX_ATTEMPTS_PER_CHALLENGE,
  startChallengeForLearner,
  submitChallengeAttemptForLearner,
} from "@/server/challenges";
import { resetRateLimiterForTests } from "@/server/security/rateLimiter";
import { ANON_COOKIE_NAME } from "@/server/learning/auth";
import { GET as progressRoute } from "@/app/api/challenges/progress/route";
import { POST as startRoute } from "@/app/api/challenges/[challengeId]/start/route";
import { GET as attemptsRoute, POST as submitRoute } from "@/app/api/challenges/[challengeId]/attempts/route";
import { GET as attemptRoute } from "@/app/api/challenges/[challengeId]/attempts/[attemptId]/route";
import { REFERENCE_BUILDERS } from "./helpers/phase14References";

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get(name: string) {
      const value = cookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    getAll: () => [...cookieJar.entries()].map(([name, value]) => ({ name, value })),
    has: (name: string) => cookieJar.has(name),
  }),
}));

const NOW = "2026-01-01T00:00:00.000Z";
const challenge = getChallenge("api-caching") as ChallengeDefinition;
const starter = instantiateChallengeStarter(challenge, { id: "doc-a", nowIso: NOW });
const reference = REFERENCE_BUILDERS["api-caching"]!(starter);
const at = (n: number) => new Date(Date.UTC(2026, 1, 1, 0, n, 0)).toISOString();

async function insertLearner(adapter: DatabaseAdapter, id: string) {
  await adapter.execute(
    `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, 'anonymous', NULL, NULL, 'Guest', 'learner', ?, ?)`,
    [id, NOW, NOW]
  );
}

const dialects: Array<{ name: string; make: (dir: string) => DatabaseAdapter }> = [
  { name: "sqlite", make: (dir) => new SqliteDatabaseAdapter(path.join(dir, "c.db")) },
  { name: "postgres (pglite)", make: () => new PGliteDatabaseAdapter() },
];

describe.each(dialects)("Phase 14 challenge persistence ($name)", ({ make }) => {
  let adapter: DatabaseAdapter;
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-ch-"));
    adapter = make(tmpDir);
    await adapter.ensureMigrated();
    setDatabaseAdapterOverride(adapter);
    await insertLearner(adapter, "learner-a");
    await insertLearner(adapter, "learner-b");
  });

  afterEach(async () => {
    setDatabaseAdapterOverride(null);
    await adapter.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("applies migration 007 and creates both tables", async () => {
    const applied = await adapter.listAppliedMigrations();
    expect(applied.filter((m) => m.version === 7 && m.name === "007_phase14_challenges")).toHaveLength(1);
    const counts = (await adapter.getDiagnostics()).tableRowCounts;
    expect(counts.challenge_progress).toBe(0);
    expect(counts.challenge_attempts).toBe(0);
  });

  it("start marks in-progress and is idempotent", async () => {
    const first = await startChallengeForLearner("learner-a", "api-caching", { nowIso: at(1) });
    expect(first).toMatchObject({ challengeId: "api-caching", status: "in-progress", attemptCount: 0, bestScore: null, completedAtIso: null });
    expect(first.startedAtIso).toBe(at(1));
    const again = await startChallengeForLearner("learner-a", "api-caching", { nowIso: at(9) });
    expect(again.startedAtIso).toBe(at(1));
    await expect(startChallengeForLearner("learner-a", "ghost")).rejects.toMatchObject({ status: 404 });
  });

  it("records fail then pass: history, best score, sticky completion, attempt count", async () => {
    const failed = await submitChallengeAttemptForLearner("learner-a", "api-caching", starter, { nowIso: at(1) });
    expect(failed.attempt.passed).toBe(false);
    expect(failed.progress).toMatchObject({ status: "in-progress", attemptCount: 1, completedAtIso: null });
    const failedScore = failed.attempt.score as number;
    expect(failed.progress.bestScore).toBe(failedScore);

    const passed = await submitChallengeAttemptForLearner("learner-a", "api-caching", reference, { nowIso: at(2) });
    expect(passed.attempt.passed).toBe(true);
    expect(passed.progress).toMatchObject({ status: "completed", attemptCount: 2, completedAtIso: at(2), startedAtIso: at(1) });
    const best = passed.attempt.score as number;
    expect(best).toBeGreaterThan(failedScore);
    expect(passed.progress.bestScore).toBe(best);

    const worse = await submitChallengeAttemptForLearner("learner-a", "api-caching", starter, { nowIso: at(3) });
    expect(worse.progress).toMatchObject({ status: "completed", attemptCount: 3, bestScore: best, completedAtIso: at(2) });

    const history = await listChallengeAttemptsForLearner("learner-a", "api-caching");
    expect(history.attempts.map((a) => a.createdAtIso)).toEqual([at(3), at(2), at(1)]);
    expect(history.attempts.map((a) => a.passed)).toEqual([false, true, false]);
    expect(history.attempts[0]).toMatchObject({ challengeVersion: 1, assessmentVersion: "assess-1.0.0", status: "assessed" });
    expect(history.progress.attemptCount).toBe(3);

    const detail = await getChallengeAttemptForLearner("learner-a", "api-caching", passed.attempt.attemptId);
    expect(detail.result.passed).toBe(true);
    expect(detail.result.criteria.length).toBeGreaterThan(0);
    expect((detail.document as { id: string }).id).toBe("doc-a");
    expect(detail.documentFingerprint).toBe(detail.result.documentFingerprint);

    const overview = await getChallengeProgressOverview("learner-a");
    expect(overview.recommendedNextChallengeId).toBe("url-shortener");
    expect(overview.objectivesCompleted).toEqual([challenge.objective]);
  });

  it("stores invalid designs as attempts that never complete", async () => {
    const cyclic = { ...starter, edges: [...starter.edges, { id: "e-back", source: "db", target: "lb", latencyMs: 4 }] };
    const r = await submitChallengeAttemptForLearner("learner-a", "api-caching", cyclic, { nowIso: at(1) });
    expect(r.attempt).toMatchObject({ status: "invalid", score: null, passed: false });
    expect(r.progress).toMatchObject({ status: "in-progress", bestScore: null, attemptCount: 1 });
    const list = await listChallengeAttemptsForLearner("learner-a", "api-caching");
    expect(list.attempts[0]).toMatchObject({ status: "invalid", score: null });
  });

  it("rejects non-object and oversized documents", async () => {
    await expect(submitChallengeAttemptForLearner("learner-a", "api-caching", "text")).rejects.toMatchObject({ status: 400 });
    await expect(submitChallengeAttemptForLearner("learner-a", "api-caching", undefined)).rejects.toMatchObject({ status: 400 });
    const huge = { ...starter, description: "x".repeat(300 * 1024) };
    await expect(submitChallengeAttemptForLearner("learner-a", "api-caching", huge)).rejects.toMatchObject({ status: 413 });
    await expect(submitChallengeAttemptForLearner("learner-a", "ghost", starter)).rejects.toMatchObject({ status: 404 });
  });

  it("another learner cannot read attempts or see progress", async () => {
    const r = await submitChallengeAttemptForLearner("learner-a", "api-caching", reference, { nowIso: at(1) });
    await expect(getChallengeAttemptForLearner("learner-b", "api-caching", r.attempt.attemptId)).rejects.toMatchObject({ status: 404 });
    await expect(getChallengeAttemptForLearner(null, "api-caching", r.attempt.attemptId)).rejects.toMatchObject({ status: 404 });
    await expect(getChallengeAttemptForLearner("learner-a", "url-shortener", r.attempt.attemptId)).rejects.toMatchObject({ status: 404 });
    expect((await listChallengeAttemptsForLearner("learner-b", "api-caching")).attempts).toEqual([]);
    const overview = await getChallengeProgressOverview("learner-b");
    expect(overview.challenges.every((c) => c.status === "not-started")).toBe(true);
    expect((await getChallengeProgressOverview(null)).recommendedNextChallengeId).toBe("api-caching");
  });

  it("prunes the oldest attempts beyond the retention limit", async () => {
    expect(MAX_ATTEMPTS_PER_CHALLENGE).toBe(50);
    for (let i = 1; i <= 5; i += 1) {
      await submitChallengeAttemptForLearner("learner-a", "api-caching", starter, { nowIso: at(i), maxAttempts: 3 });
    }
    await submitChallengeAttemptForLearner("learner-b", "api-caching", starter, { nowIso: at(1), maxAttempts: 3 });
    const a = await listChallengeAttemptsForLearner("learner-a", "api-caching");
    expect(a.attempts.map((x) => x.createdAtIso)).toEqual([at(5), at(4), at(3)]);
    expect(a.progress.attemptCount).toBe(5);
    expect((await listChallengeAttemptsForLearner("learner-b", "api-caching")).attempts).toHaveLength(1);
  });

  it("cascades with the learner", async () => {
    await submitChallengeAttemptForLearner("learner-a", "api-caching", starter, { nowIso: at(1) });
    await adapter.execute("DELETE FROM learners WHERE id = ?", ["learner-a"]);
    expect(await adapter.queryOne("SELECT 1 FROM challenge_attempts WHERE learner_id = ?", ["learner-a"])).toBeNull();
    expect(await adapter.queryOne("SELECT 1 FROM challenge_progress WHERE learner_id = ?", ["learner-a"])).toBeNull();
  });
});

describe("Phase 14 migrations", () => {
  it("declares 007 exactly once per dialect", () => {
    for (const list of [SQLITE_MIGRATIONS, POSTGRES_MIGRATIONS]) {
      expect(list.filter((m) => m.version === 7)).toHaveLength(1);
      expect(list.find((m) => m.version === 7)?.name).toBe("007_phase14_challenges");
      expect(new Set(list.map((m) => m.version)).size).toBe(list.length);
    }
  });
});

describe("Phase 14 challenge API routes", () => {
  let adapter: SqliteDatabaseAdapter;
  let tmpDir: string;
  const origin = "http://localhost:3000";
  const base = `${origin}/api/challenges`;
  const savedSecret = process.env.ARCHVERSE_SESSION_SECRET;

  function client() {
    const jar = new Map<string, string>();
    return {
      jar,
      async call(handler: (req: Request, ...a: never[]) => Promise<Response>, url: string, init: RequestInit = {}, ...rest: unknown[]) {
        cookieJar.clear();
        for (const [k, v] of jar) cookieJar.set(k, v);
        const headers = new Headers(init.headers);
        if (init.method && init.method !== "GET") headers.set("origin", origin);
        if (init.body) headers.set("content-type", "application/json");
        const res = await (handler as (r: Request, ...a: unknown[]) => Promise<Response>)(new Request(url, { ...init, headers }), ...rest);
        const setCookies = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
        for (const raw of setCookies) {
          const [pair] = raw.split(";");
          const eq = pair!.indexOf("=");
          jar.set(pair!.slice(0, eq).trim(), decodeURIComponent(pair!.slice(eq + 1).trim()));
        }
        return res;
      },
    };
  }
  const idCtx = (challengeId: string, attemptId?: string) => ({ params: Promise.resolve({ challengeId, attemptId }) });

  beforeEach(async () => {
    process.env.ARCHVERSE_SESSION_SECRET = "phase14-challenge-secret-0123456789abcdef0123456789";
    resetRateLimiterForTests();
    cookieJar.clear();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-ch-api-"));
    adapter = new SqliteDatabaseAdapter(path.join(tmpDir, "api.db"));
    await adapter.ensureMigrated();
    setDatabaseAdapterOverride(adapter);
  });

  afterEach(async () => {
    setDatabaseAdapterOverride(null);
    await adapter.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (savedSecret === undefined) delete process.env.ARCHVERSE_SESSION_SECRET;
    else process.env.ARCHVERSE_SESSION_SECRET = savedSecret;
  });

  it("anonymous learners can start, submit, list and read; others get 404; client scores are ignored", async () => {
    const a = client();
    const b = client();

    const empty = await a.call(progressRoute, `${base}/progress`);
    expect(empty.status).toBe(200);
    expect(((await empty.json()) as { progress: { challenges: unknown[] } }).progress.challenges).toHaveLength(5);
    expect(a.jar.size).toBe(0);

    const started = await a.call(startRoute, `${base}/api-caching/start`, { method: "POST" }, idCtx("api-caching"));
    expect(started.status).toBe(200);
    expect(a.jar.has(ANON_COOKIE_NAME)).toBe(true);
    expect(((await started.json()) as { progress: { status: string } }).progress.status).toBe("in-progress");

    const submitted = await a.call(
      submitRoute,
      `${base}/api-caching/attempts`,
      { method: "POST", body: JSON.stringify({ document: reference, score: 100, passed: true, result: { passed: true } }) },
      idCtx("api-caching")
    );
    expect(submitted.status).toBe(200);
    const payload = (await submitted.json()) as { attempt: { attemptId: string; passed: boolean; score: number }; progress: { status: string; attemptCount: number } };
    expect(payload.attempt.passed).toBe(true);
    expect(payload.progress).toMatchObject({ status: "completed", attemptCount: 1 });

    const bad = await a.call(submitRoute, `${base}/api-caching/attempts`, { method: "POST", body: JSON.stringify({ document: starter, score: 100, passed: true }) }, idCtx("api-caching"));
    const badPayload = (await bad.json()) as { attempt: { passed: boolean; score: number } };
    expect(badPayload.attempt.passed).toBe(false);
    expect(badPayload.attempt.score).toBeLessThan(70);

    const list = (await (await a.call(attemptsRoute, `${base}/api-caching/attempts`, {}, idCtx("api-caching"))).json()) as { attempts: unknown[] };
    expect(list.attempts).toHaveLength(2);
    const attemptId = payload.attempt.attemptId;
    expect((await a.call(attemptRoute, `${base}/api-caching/attempts/${attemptId}`, {}, idCtx("api-caching", attemptId))).status).toBe(200);

    expect((await b.call(attemptRoute, `${base}/api-caching/attempts/${attemptId}`, {}, idCtx("api-caching", attemptId))).status).toBe(404);
    const bList = (await (await b.call(attemptsRoute, `${base}/api-caching/attempts`, {}, idCtx("api-caching"))).json()) as { attempts: unknown[] };
    expect(bList.attempts).toEqual([]);
    const overview = (await (await a.call(progressRoute, `${base}/progress`)).json()) as { progress: { recommendedNextChallengeId: string } };
    expect(overview.progress.recommendedNextChallengeId).toBe("url-shortener");
  });

  it("rejects bad ids, missing documents, bad json, oversized bodies and cross-origin writes", async () => {
    const a = client();
    expect((await a.call(attemptsRoute, `${base}/GHOST/attempts`, {}, idCtx("GHOST"))).status).toBeGreaterThanOrEqual(400);
    expect((await a.call(attemptsRoute, `${base}/ghost/attempts`, {}, idCtx("ghost"))).status).toBe(404);
    expect((await a.call(submitRoute, `${base}/api-caching/attempts`, { method: "POST", body: JSON.stringify({}) }, idCtx("api-caching"))).status).toBe(400);
    expect((await a.call(submitRoute, `${base}/api-caching/attempts`, { method: "POST", body: "{nope" }, idCtx("api-caching"))).status).toBe(400);
    const huge = JSON.stringify({ document: { ...starter, description: "x".repeat(400 * 1024) } });
    expect((await a.call(submitRoute, `${base}/api-caching/attempts`, { method: "POST", body: huge }, idCtx("api-caching"))).status).toBe(413);
    cookieJar.clear();
    const cross = await submitRoute(
      new Request(`${base}/api-caching/attempts`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify({ document: starter }) }),
      idCtx("api-caching")
    );
    expect(cross.status).toBeGreaterThanOrEqual(400);
    expect((await a.call(attemptRoute, `${base}/api-caching/attempts/att-missing`, {}, idCtx("api-caching", "att-missing"))).status).toBe(404);
  });
});
