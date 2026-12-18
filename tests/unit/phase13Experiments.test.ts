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
import { addNode, createEmptyDocument } from "@/engine/workbench/graphOps";
import type { ArchitectureDocument } from "@/engine/workbench/workbenchTypes";
import {
  EXPERIMENT_LIMITS,
  EXPERIMENT_SCHEMA_VERSION,
  newExperimentId,
  parseExperimentJson,
  parseExperimentRecord,
  serializeExperiment,
  toExperimentListItem,
  type ExperimentRecord,
} from "@/engine/workbench/experiments";
import {
  deleteExperiment,
  getExperiment,
  listExperiments,
  MAX_EXPERIMENTS_PER_LEARNER,
  saveExperiment,
} from "@/server/workbench";
import { ServiceError } from "@/server/learning/learningService";
import { resetRateLimiterForTests } from "@/server/security/rateLimiter";
import { ANON_COOKIE_NAME } from "@/server/learning/auth";
import {
  GET as listRoute,
  POST as createRoute,
} from "@/app/api/workbench/experiments/route";
import {
  DELETE as deleteRoute,
  GET as getRoute,
  PUT as putRoute,
} from "@/app/api/workbench/experiments/[experimentId]/route";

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

function makeDoc(id: string, name = "Doc " + id): ArchitectureDocument {
  let doc = createEmptyDocument({ id, name, nowIso: NOW });
  doc = addNode(doc, "ClientCluster", { x: 0, y: 0 }).doc;
  doc = addNode(doc, "ServiceNode", { x: 200, y: 0 }).doc;
  return doc;
}

const SUMMARY = {
  fingerprint: "fp-abc123",
  throughputRps: 120.5,
  p95Ms: 42,
  errorPct: 0.5,
  findings: 2,
  criticalFindings: 0,
};

function makeRecord(id: string, overrides: Record<string, unknown> = {}): ExperimentRecord {
  return {
    schemaVersion: EXPERIMENT_SCHEMA_VERSION,
    id,
    name: "Experiment " + id,
    notes: "",
    engineVersion: "flow-1",
    workload: { rps: 100, durationMs: 10_000, seed: 7, readRatio: 0.8, keySpace: 1000, zipfSkew: 1, arrival: "poisson" },
    faults: [{ id: "f1", kind: "kill-node", startMs: 1000, durationMs: 2000, targetId: "n1" }],
    baseline: makeDoc("base-" + id),
    variant: makeDoc("var-" + id),
    baselineSummary: SUMMARY,
    variantSummary: { ...SUMMARY, p95Ms: null },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as ExperimentRecord;
}

describe("Phase 13 experiment schema and serialization", () => {
  it("accepts a valid record and round-trips deterministically", () => {
    const parsed = parseExperimentRecord(makeRecord("exp-one"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const text = serializeExperiment(parsed.record);
    const again = parseExperimentJson(text);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(serializeExperiment(again.record)).toBe(text);
    expect(again.record).toEqual(parsed.record);
    expect(text.indexOf('"schemaVersion"')).toBeLessThan(text.indexOf('"baseline"'));
  });

  it("rejects unknown keys, bad versions and non-objects", () => {
    expect(parseExperimentRecord({ ...makeRecord("exp-a"), extra: 1 }).ok).toBe(false);
    expect(parseExperimentRecord({ ...makeRecord("exp-a"), workload: { ...makeRecord("x").workload, bogus: 1 } }).ok).toBe(false);
    const v2 = parseExperimentRecord({ ...makeRecord("exp-a"), schemaVersion: 2 });
    expect(v2.ok).toBe(false);
    if (!v2.ok) expect(v2.errors[0]).toMatch(/Unsupported schema version 2/);
    const missing = parseExperimentRecord({ id: "exp-a" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors[0]).toMatch(/\(missing\)/);
    expect(parseExperimentRecord(null).ok).toBe(false);
    expect(parseExperimentRecord([]).ok).toBe(false);
    expect(parseExperimentRecord(makeRecord("Bad_ID")).ok).toBe(false);
  });

  it("rejects bad fault kinds, bad workload bounds and fault extras", () => {
    const base = makeRecord("exp-b");
    const withFault = (fault: unknown) => parseExperimentRecord({ ...base, faults: [fault] }).ok;
    expect(withFault({ id: "f", kind: "explode", startMs: 0, durationMs: 10, targetId: "n1" })).toBe(false);
    expect(withFault({ id: "f", kind: "kill-node", startMs: 0, durationMs: 10 })).toBe(false);
    expect(withFault({ id: "f", kind: "cache-flush", startMs: 0, targetId: "n1", durationMs: 5 })).toBe(false);
    expect(withFault({ id: "f", kind: "cache-flush", startMs: 0, targetId: "n1" })).toBe(true);
    expect(withFault({ id: "f", kind: "latency", startMs: 0, durationMs: 10, targetId: "n1", multiplier: 0.5 })).toBe(false);
    expect(parseExperimentRecord({ ...base, faults: Array.from({ length: 21 }, (_, i) => ({ id: `f${i}`, kind: "cache-flush", startMs: 0, targetId: "n" })) }).ok).toBe(false);
    const dup = parseExperimentRecord({ ...base, faults: [base.faults[0], base.faults[0]] });
    expect(dup.ok).toBe(false);
    for (const bad of [{ rps: 0 }, { rps: 2001 }, { durationMs: 500 }, { durationMs: 200_000 }, { seed: -1 }, { seed: 1.5 }, { readRatio: 1.1 }, { keySpace: 0 }, { zipfSkew: 4 }, { arrival: "burst" }, { rps: Number.NaN }]) {
      expect(parseExperimentRecord({ ...base, workload: { ...base.workload, ...bad } }).ok).toBe(false);
    }
  });

  it("re-validates architectures semantically (dangling edge, variantSummary without variant)", () => {
    const base = makeRecord("exp-c");
    const broken = { ...base.baseline, edges: [{ id: "e1", source: "nope", target: "also-nope", latencyMs: 1 }] };
    const r = parseExperimentRecord({ ...base, baseline: broken });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/baseline: .*unknown component/);
    const noVariant = { ...base } as Record<string, unknown>;
    delete noVariant.variant;
    expect(parseExperimentRecord(noVariant).ok).toBe(false);
    delete noVariant.variantSummary;
    expect(parseExperimentRecord(noVariant).ok).toBe(true);
  });

  it("import rejects oversize and invalid JSON text", () => {
    const big = JSON.stringify({ ...makeRecord("exp-d"), notes: "x".repeat(EXPERIMENT_LIMITS.maxRecordBytes) });
    const r = parseExperimentJson(big);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/too large/);
    expect(parseExperimentJson("{nope").ok).toBe(false);
    expect(parseExperimentJson(JSON.stringify({ ...makeRecord("exp-d"), schemaVersion: 2 })).ok).toBe(false);
  });

  it("builds list items and valid deterministic ids", () => {
    const record = makeRecord("exp-e");
    expect(toExperimentListItem(record)).toMatchObject({ id: "exp-e", hasVariant: true, seed: 7, baselineName: "Doc base-exp-e" });
    const { variant: _v, variantSummary: _s, ...rest } = record;
    expect(toExperimentListItem(rest as ExperimentRecord).hasVariant).toBe(false);
    for (const seed of ["", "Hello World!", "###", "x".repeat(500), "ÄÖ ünï"]) {
      const id = newExperimentId(seed);
      expect(id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
      expect(newExperimentId(seed)).toBe(id);
    }
    expect(newExperimentId("a")).not.toBe(newExperimentId("b"));
  });
});

async function insertLearner(adapter: DatabaseAdapter, id: string) {
  await adapter.execute(
    `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, 'anonymous', NULL, NULL, 'Guest', 'learner', ?, ?)`,
    [id, NOW, NOW]
  );
}

const dialects: Array<{ name: string; make: (dir: string) => DatabaseAdapter }> = [
  { name: "sqlite", make: (dir) => new SqliteDatabaseAdapter(path.join(dir, "exp.db")) },
  { name: "postgres (pglite)", make: () => new PGliteDatabaseAdapter() },
];

describe.each(dialects)("Phase 13 experiment persistence ($name)", ({ make }) => {
  let adapter: DatabaseAdapter;
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-exp-"));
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

  it("applies migration v6 and creates the table", async () => {
    const applied = await adapter.listAppliedMigrations();
    expect(applied.some((m) => m.version === 6 && m.name === "006_phase13_workbench_experiments")).toBe(true);
    expect((await adapter.getDiagnostics()).tableRowCounts.workbench_experiments).toBe(0);
  });

  it("creates, lists, gets, updates (keeps createdAt) and deletes", async () => {
    const saved = await saveExperiment("learner-a", makeRecord("exp-one"), { nowIso: "2026-02-01T00:00:00.000Z" });
    expect(saved.updatedAt).toBe("2026-02-01T00:00:00.000Z");
    await saveExperiment("learner-a", makeRecord("exp-two"), { nowIso: "2026-03-01T00:00:00.000Z" });
    const list = await listExperiments("learner-a");
    expect(list.map((s) => s.id)).toEqual(["exp-two", "exp-one"]);
    expect(list[1]).toMatchObject({ hasVariant: true, seed: 7, engineVersion: "flow-1" });

    const fetched = await getExperiment("learner-a", "exp-one");
    expect(fetched).toEqual(saved);

    const updated = await saveExperiment(
      "learner-a",
      { ...fetched, name: "Renamed", createdAt: "1999-01-01T00:00:00.000Z" },
      { mode: "update", expectedId: "exp-one", nowIso: "2026-04-01T00:00:00.000Z" }
    );
    expect(updated.name).toBe("Renamed");
    expect(updated.createdAt).toBe(saved.createdAt);
    expect(updated.updatedAt).toBe("2026-04-01T00:00:00.000Z");
    expect((await listExperiments("learner-a"))[0]?.id).toBe("exp-one");

    await deleteExperiment("learner-a", "exp-one");
    await expect(getExperiment("learner-a", "exp-one")).rejects.toMatchObject({ status: 404 });
    await expect(deleteExperiment("learner-a", "exp-one")).rejects.toMatchObject({ status: 404 });
  });

  it("update mode rejects unknown ids and id mismatches", async () => {
    await expect(saveExperiment("learner-a", makeRecord("exp-ghost"), { mode: "update" })).rejects.toMatchObject({ status: 404 });
    await expect(saveExperiment("learner-a", makeRecord("exp-x"), { expectedId: "exp-y" })).rejects.toMatchObject({ status: 400, code: "EXPERIMENT_ID_MISMATCH" });
  });

  it("isolates learners and never overwrites another learner's id", async () => {
    await saveExperiment("learner-a", makeRecord("exp-private", { name: "A's" }));
    await expect(getExperiment("learner-b", "exp-private")).rejects.toMatchObject({ status: 404 });
    await expect(deleteExperiment("learner-b", "exp-private")).rejects.toMatchObject({ status: 404 });
    await expect(saveExperiment("learner-b", makeRecord("exp-private"), { mode: "update" })).rejects.toMatchObject({ status: 409, code: "EXPERIMENT_ID_CONFLICT" });
    await expect(saveExperiment("learner-b", makeRecord("exp-private"))).rejects.toMatchObject({ status: 409, code: "EXPERIMENT_ID_CONFLICT" });
    expect(await listExperiments("learner-b")).toEqual([]);
    expect((await getExperiment("learner-a", "exp-private")).name).toBe("A's");
  });

  it("rejects invalid records and oversize records without writing", async () => {
    await expect(saveExperiment("learner-a", { ...makeRecord("exp-bad"), schemaVersion: 2 })).rejects.toMatchObject({ status: 400, code: "INVALID_EXPERIMENT" });
    await expect(saveExperiment("learner-a", "nope")).rejects.toBeInstanceOf(ServiceError);
    await expect(saveExperiment("learner-a", undefined)).rejects.toMatchObject({ status: 400 });
    expect(await listExperiments("learner-a")).toEqual([]);
  });

  it("skips corrupt rows in lists and returns a safe error on get", async () => {
    await saveExperiment("learner-a", makeRecord("exp-good"));
    const insert = (id: string, body: string) =>
      adapter.execute(
        `INSERT INTO workbench_experiments (id, learner_id, name, engine_version, record, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, "learner-a", "Broken", "flow-1", body, "2026-05-01T00:00:00.000Z", "2026-05-01T00:00:00.000Z"]
      );
    await insert("exp-corrupt", JSON.stringify({ schemaVersion: 1, id: "exp-corrupt", baseline: "x" }));
    // Valid schema but id mismatch with the row.
    await insert("exp-mismatch", JSON.stringify(makeRecord("exp-other")));
    expect((await listExperiments("learner-a")).map((s) => s.id)).toEqual(["exp-good"]);
    const error = await getExperiment("learner-a", "exp-corrupt").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceError);
    expect(error).toMatchObject({ status: 500, code: "EXPERIMENT_CORRUPT" });
    expect((error as Error).message).not.toMatch(/[\\/]|stack|at /i);
  });

  it("enforces the per-learner cap but still allows updates at the cap", async () => {
    for (let i = 0; i < MAX_EXPERIMENTS_PER_LEARNER; i += 1) {
      await saveExperiment("learner-a", makeRecord(`exp-cap-${i}`));
    }
    await expect(saveExperiment("learner-a", makeRecord("exp-over"))).rejects.toMatchObject({ status: 409, code: "EXPERIMENT_LIMIT_REACHED" });
    await expect(saveExperiment("learner-a", makeRecord("exp-cap-3", { name: "Edited" }))).resolves.toMatchObject({ name: "Edited" });
    await saveExperiment("learner-b", makeRecord("exp-b-first"));
  }, 120_000);

  it("cascades deletes with the learner", async () => {
    await saveExperiment("learner-a", makeRecord("exp-cascade"));
    await adapter.execute("DELETE FROM learners WHERE id = ?", ["learner-a"]);
    expect(await adapter.queryOne("SELECT id FROM workbench_experiments WHERE id = ?", ["exp-cascade"])).toBeNull();
  });
});

describe("Phase 13 experiment migrations declare v6 in both dialects", () => {
  it("has matching version and name", () => {
    expect(SQLITE_MIGRATIONS.find((m) => m.version === 6)).toMatchObject({ version: 6, name: "006_phase13_workbench_experiments" });
    expect(POSTGRES_MIGRATIONS.find((m) => m.version === 6)).toMatchObject({ version: 6, name: "006_phase13_workbench_experiments" });
  });
});

describe("Phase 13 experiment API routes", () => {
  let adapter: SqliteDatabaseAdapter;
  let tmpDir: string;
  const origin = "http://localhost:3000";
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
        const res = await (handler as (r: Request, ...a: unknown[]) => Promise<Response>)(
          new Request(url, { ...init, headers }),
          ...rest
        );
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
  const ctx = (id: string) => ({ params: Promise.resolve({ experimentId: id }) });
  const base = `${origin}/api/workbench/experiments`;
  const body = (record: unknown) => JSON.stringify({ record });

  beforeEach(async () => {
    process.env.ARCHVERSE_SESSION_SECRET = "phase13-experiment-secret-0123456789abcdef0123456789";
    resetRateLimiterForTests();
    cookieJar.clear();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-exp-api-"));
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

  it("anonymous create sets the cookie; list/get/put/delete work for the owner only", async () => {
    const a = client();
    const b = client();

    const empty = await a.call(listRoute, base);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ experiments: [] });
    expect(a.jar.size).toBe(0);

    const created = await a.call(createRoute, base, { method: "POST", body: body(makeRecord("exp-api")) });
    expect(created.status).toBe(200);
    expect(a.jar.has(ANON_COOKIE_NAME)).toBe(true);
    const { record: saved } = (await created.json()) as { record: ExperimentRecord };
    expect(saved.id).toBe("exp-api");

    const list = (await (await a.call(listRoute, base)).json()) as { experiments: Array<{ id: string }> };
    expect(list.experiments.map((x) => x.id)).toEqual(["exp-api"]);
    expect((await a.call(getRoute, `${base}/exp-api`, {}, ctx("exp-api"))).status).toBe(200);

    const put = await a.call(putRoute, `${base}/exp-api`, { method: "PUT", body: body({ ...saved, name: "Edited" }) }, ctx("exp-api"));
    expect(put.status).toBe(200);
    expect(((await put.json()) as { record: ExperimentRecord }).record.name).toBe("Edited");
    expect((await a.call(putRoute, `${base}/exp-other`, { method: "PUT", body: body(saved) }, ctx("exp-other"))).status).toBe(400);

    expect((await b.call(getRoute, `${base}/exp-api`, {}, ctx("exp-api"))).status).toBe(404);
    expect((await b.call(putRoute, `${base}/exp-api`, { method: "PUT", body: body(saved) }, ctx("exp-api"))).status).toBe(409);
    expect((await b.call(createRoute, base, { method: "POST", body: body(saved) })).status).toBe(409);
    expect((await b.call(deleteRoute, `${base}/exp-api`, { method: "DELETE" }, ctx("exp-api"))).status).toBe(404);

    expect((await a.call(deleteRoute, `${base}/exp-api`, { method: "DELETE" }, ctx("exp-api"))).status).toBe(200);
    expect((await a.call(getRoute, `${base}/exp-api`, {}, ctx("exp-api"))).status).toBe(404);
  });

  it("rejects bad ids, bad bodies, oversized bodies, bad versions and cross-origin writes", async () => {
    const a = client();
    expect((await a.call(getRoute, `${base}/BAD_ID`, {}, ctx("BAD_ID"))).status).toBe(400);
    expect((await a.call(createRoute, base, { method: "POST", body: JSON.stringify({}) })).status).toBe(400);
    expect((await a.call(createRoute, base, { method: "POST", body: "{nope" })).status).toBe(400);
    expect((await a.call(createRoute, base, { method: "POST", body: body({ ...makeRecord("exp-v2"), schemaVersion: 2 }) })).status).toBe(400);
    const huge = body({ ...makeRecord("exp-huge"), notes: "x".repeat(EXPERIMENT_LIMITS.maxRecordBytes + 2048) });
    expect((await a.call(createRoute, base, { method: "POST", body: huge })).status).toBe(413);
    cookieJar.clear();
    const cross = await createRoute(
      new Request(base, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: body(makeRecord("exp-evil")) })
    );
    expect(cross.status).toBeGreaterThanOrEqual(400);
    expect(await listExperiments("nobody")).toEqual([]);
  });
});
