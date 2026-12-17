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
  deleteArchitecture,
  getArchitecture,
  listArchitectures,
  MAX_ARCHITECTURES_PER_LEARNER,
  saveArchitecture,
} from "@/server/workbench";
import { ServiceError } from "@/server/learning/learningService";
import { resetRateLimiterForTests } from "@/server/security/rateLimiter";
import { ANON_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/server/learning/auth";
import {
  GET as listRoute,
  POST as createRoute,
} from "@/app/api/workbench/architectures/route";
import {
  DELETE as deleteRoute,
  GET as getRoute,
  PUT as putRoute,
} from "@/app/api/workbench/architectures/[architectureId]/route";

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

function makeDoc(id: string, name = "Doc " + id, nowIso = "2026-01-01T00:00:00.000Z"): ArchitectureDocument {
  let doc = createEmptyDocument({ id, name, nowIso });
  doc = addNode(doc, "ClientCluster", { x: 0, y: 0 }).doc;
  doc = addNode(doc, "ServiceNode", { x: 200, y: 0 }).doc;
  return doc;
}

async function insertLearner(adapter: DatabaseAdapter, id: string) {
  const now = "2026-01-01T00:00:00.000Z";
  await adapter.execute(
    `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, 'anonymous', NULL, NULL, 'Guest', 'learner', ?, ?)`,
    [id, now, now]
  );
}

const dialects: Array<{ name: string; make: (dir: string) => DatabaseAdapter }> = [
  { name: "sqlite", make: (dir) => new SqliteDatabaseAdapter(path.join(dir, "wb.db")) },
  { name: "postgres (pglite)", make: () => new PGliteDatabaseAdapter() },
];

describe.each(dialects)("Phase 12 workbench persistence ($name)", ({ make }) => {
  let adapter: DatabaseAdapter;
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-wb-"));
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

  it("applies migration v5 and creates the table", async () => {
    const applied = await adapter.listAppliedMigrations();
    expect(applied.some((m) => m.version === 5 && m.name === "005_phase12_workbench_architectures")).toBe(true);
    const diag = await adapter.getDiagnostics();
    expect(diag.tableRowCounts.workbench_architectures).toBe(0);
  });

  it("creates, lists, gets, updates and deletes", async () => {
    const saved = await saveArchitecture("learner-a", makeDoc("arch-one"), { nowIso: "2026-02-01T00:00:00.000Z" });
    expect(saved.updatedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(saved.nodes).toHaveLength(2);

    await saveArchitecture("learner-a", makeDoc("arch-two", "Second"), { nowIso: "2026-03-01T00:00:00.000Z" });
    const list = await listArchitectures("learner-a");
    expect(list.map((s) => s.id)).toEqual(["arch-two", "arch-one"]);
    expect(list[1]).toMatchObject({ name: "Doc arch-one", nodeCount: 2, edgeCount: 0 });

    const fetched = await getArchitecture("learner-a", "arch-one");
    expect(fetched).toEqual(saved);

    const edited = { ...fetched, name: "Renamed", createdAt: "1999-01-01T00:00:00.000Z" };
    const updated = await saveArchitecture("learner-a", edited, { mode: "update", nowIso: "2026-04-01T00:00:00.000Z" });
    expect(updated.name).toBe("Renamed");
    expect(updated.createdAt).toBe(saved.createdAt);
    expect(updated.updatedAt).toBe("2026-04-01T00:00:00.000Z");
    expect((await listArchitectures("learner-a"))[0]?.id).toBe("arch-one");

    await deleteArchitecture("learner-a", "arch-one");
    await expect(getArchitecture("learner-a", "arch-one")).rejects.toMatchObject({ status: 404 });
    await expect(deleteArchitecture("learner-a", "arch-one")).rejects.toMatchObject({ status: 404 });
  });

  it("update mode rejects unknown ids and id mismatches", async () => {
    await expect(
      saveArchitecture("learner-a", makeDoc("arch-ghost"), { mode: "update" })
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      saveArchitecture("learner-a", makeDoc("arch-x"), { expectedId: "arch-y" })
    ).rejects.toMatchObject({ status: 400, code: "ARCHITECTURE_ID_MISMATCH" });
  });

  it("isolates learners and never overwrites another learner's id", async () => {
    await saveArchitecture("learner-a", makeDoc("arch-private", "A's design"));
    await expect(getArchitecture("learner-b", "arch-private")).rejects.toMatchObject({ status: 404 });
    await expect(deleteArchitecture("learner-b", "arch-private")).rejects.toMatchObject({ status: 404 });
    await expect(
      saveArchitecture("learner-b", makeDoc("arch-private", "Hijack"), { mode: "update" })
    ).rejects.toMatchObject({ status: 409, code: "ARCHITECTURE_ID_CONFLICT" });
    await expect(
      saveArchitecture("learner-b", makeDoc("arch-private", "Hijack"))
    ).rejects.toMatchObject({ status: 409, code: "ARCHITECTURE_ID_CONFLICT" });
    expect(await listArchitectures("learner-b")).toEqual([]);
    expect((await getArchitecture("learner-a", "arch-private")).name).toBe("A's design");
  });

  it("rejects invalid documents without writing", async () => {
    const bad = { ...makeDoc("arch-bad"), nodes: [{ id: "n1", kind: "Nope" }] };
    await expect(saveArchitecture("learner-a", bad)).rejects.toMatchObject({ status: 400, code: "INVALID_ARCHITECTURE" });
    await expect(saveArchitecture("learner-a", "not-an-object")).rejects.toBeInstanceOf(ServiceError);
    await expect(saveArchitecture("learner-a", undefined)).rejects.toMatchObject({ status: 400 });
    expect(await listArchitectures("learner-a")).toEqual([]);
  });

  it("skips corrupt rows in lists and returns a safe error on get", async () => {
    await saveArchitecture("learner-a", makeDoc("arch-good"));
    const jsonValue = (text: string) => text;
    const now = "2026-05-01T00:00:00.000Z";
    await adapter.execute(
      `INSERT INTO workbench_architectures (id, learner_id, name, schema_version, document_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ["arch-corrupt", "learner-a", "Broken", 1, jsonValue(JSON.stringify({ schemaVersion: 1, id: "arch-corrupt", nodes: "x" })), now, now]
    );
    const list = await listArchitectures("learner-a");
    expect(list.map((s) => s.id)).toEqual(["arch-good"]);
    const error = await getArchitecture("learner-a", "arch-corrupt").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceError);
    expect(error).toMatchObject({ status: 500, code: "ARCHITECTURE_CORRUPT" });
    expect((error as Error).message).not.toMatch(/[\\/]|stack|at /i);
  });

  it("enforces the per-learner cap but still allows updates at the cap", async () => {
    for (let i = 0; i < MAX_ARCHITECTURES_PER_LEARNER; i += 1) {
      await saveArchitecture("learner-a", makeDoc(`arch-cap-${i}`));
    }
    await expect(saveArchitecture("learner-a", makeDoc("arch-over"))).rejects.toMatchObject({
      status: 409,
      code: "ARCHITECTURE_LIMIT_REACHED",
    });
    await expect(saveArchitecture("learner-a", makeDoc("arch-cap-3", "Edited"))).resolves.toMatchObject({ name: "Edited" });
    await saveArchitecture("learner-b", makeDoc("arch-b-first"));
  }, 60_000);

  it("cascades deletes with the learner", async () => {
    await saveArchitecture("learner-a", makeDoc("arch-cascade"));
    await adapter.execute("DELETE FROM learners WHERE id = ?", ["learner-a"]);
    const row = await adapter.queryOne("SELECT id FROM workbench_architectures WHERE id = ?", ["arch-cascade"]);
    expect(row).toBeNull();
  });
});

describe("Phase 12 workbench migrations declare v5 in both dialects", () => {
  it("has matching version and name", () => {
    expect(SQLITE_MIGRATIONS.at(-1)?.name).toBe("005_phase12_workbench_architectures");
    expect(POSTGRES_MIGRATIONS.at(-1)?.name).toBe("005_phase12_workbench_architectures");
  });
});

describe("Phase 12 workbench API routes", () => {
  let adapter: SqliteDatabaseAdapter;
  let tmpDir: string;
  const origin = "http://localhost:3000";
  const savedSecret = process.env.ARCHVERSE_SESSION_SECRET;

  /** Minimal per-client cookie jar. */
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
  const ctx = (id: string) => ({ params: Promise.resolve({ architectureId: id }) });
  const base = `${origin}/api/workbench/architectures`;

  beforeEach(async () => {
    process.env.ARCHVERSE_SESSION_SECRET = "phase12-workbench-secret-0123456789abcdef0123456789";
    resetRateLimiterForTests();
    cookieJar.clear();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-wb-api-"));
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
    expect(await empty.json()).toEqual({ architectures: [] });
    expect(a.jar.size).toBe(0);

    const created = await a.call(createRoute, base, { method: "POST", body: JSON.stringify({ document: makeDoc("arch-api") }) });
    expect(created.status).toBe(200);
    expect(a.jar.has(ANON_COOKIE_NAME)).toBe(true);
    expect(a.jar.has(SESSION_COOKIE_NAME)).toBe(false);
    const { document: saved } = (await created.json()) as { document: ArchitectureDocument };
    expect(saved.id).toBe("arch-api");

    const list = (await (await a.call(listRoute, base)).json()) as { architectures: Array<{ id: string }> };
    expect(list.architectures.map((x) => x.id)).toEqual(["arch-api"]);

    const got = await a.call(getRoute, `${base}/arch-api`, {}, ctx("arch-api"));
    expect(got.status).toBe(200);

    const put = await a.call(putRoute, `${base}/arch-api`, { method: "PUT", body: JSON.stringify({ document: { ...saved, name: "Edited" } }) }, ctx("arch-api"));
    expect(put.status).toBe(200);
    expect(((await put.json()) as { document: ArchitectureDocument }).document.name).toBe("Edited");

    const mismatch = await a.call(putRoute, `${base}/arch-other`, { method: "PUT", body: JSON.stringify({ document: saved }) }, ctx("arch-other"));
    expect(mismatch.status).toBe(400);

    // Other learner: cannot read, update, delete, or hijack via POST.
    expect((await b.call(getRoute, `${base}/arch-api`, {}, ctx("arch-api"))).status).toBe(404);
    expect((await b.call(putRoute, `${base}/arch-api`, { method: "PUT", body: JSON.stringify({ document: saved }) }, ctx("arch-api"))).status).toBe(409);
    expect((await b.call(createRoute, base, { method: "POST", body: JSON.stringify({ document: saved }) })).status).toBe(409);
    expect((await b.call(deleteRoute, `${base}/arch-api`, { method: "DELETE" }, ctx("arch-api"))).status).toBe(404);

    expect((await a.call(deleteRoute, `${base}/arch-api`, { method: "DELETE" }, ctx("arch-api"))).status).toBe(200);
    expect((await a.call(getRoute, `${base}/arch-api`, {}, ctx("arch-api"))).status).toBe(404);
  });

  it("rejects bad ids, bad bodies, oversized bodies and cross-origin writes", async () => {
    const a = client();
    expect((await a.call(getRoute, `${base}/BAD_ID`, {}, ctx("BAD_ID"))).status).toBe(400);
    expect((await a.call(createRoute, base, { method: "POST", body: JSON.stringify({}) })).status).toBe(400);
    expect((await a.call(createRoute, base, { method: "POST", body: "{nope" })).status).toBe(400);
    const huge = JSON.stringify({ document: { ...makeDoc("arch-huge"), description: "x".repeat(300 * 1024) } });
    expect((await a.call(createRoute, base, { method: "POST", body: huge })).status).toBe(413);
    cookieJar.clear();
    const cross = await createRoute(
      new Request(base, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify({ document: makeDoc("arch-evil") }) })
    );
    expect(cross.status).toBeGreaterThanOrEqual(400);
    expect(await listArchitectures("nobody")).toEqual([]);
  });
});
