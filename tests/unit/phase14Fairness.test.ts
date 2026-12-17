import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assessChallenge,
  CHALLENGE_LIMITS,
  getChallenge,
  instantiateChallengeStarter,
  writeCoverageValue,
  writeFloor,
  type AssessmentResult,
  type ChallengeDefinition,
} from "@/engine/challenges";
import { removeElements, updateEdge } from "@/engine/workbench/graphOps";
import type { ArchitectureDocument } from "@/engine/workbench/workbenchTypes";
import {
  PGliteDatabaseAdapter,
  SqliteDatabaseAdapter,
  type DatabaseAdapter,
} from "@/server/database";
import { getProgressRow, upsertProgressRow } from "@/server/challenges/challengeRepository";
import { REFERENCE_BUILDERS, add, link } from "./helpers/phase14References";

/** Phase 14 review fixes: gaming vectors and the write-coverage guarantee. */

const NOW = "2026-01-01T00:00:00.000Z";
const challenge = (id: string) => getChallenge(id) as ChallengeDefinition;
const starterOf = (id: string) => instantiateChallengeStarter(challenge(id), { id: "doc-" + id, nowIso: NOW });
const referenceOf = (id: string) => (REFERENCE_BUILDERS[id] as (d: ArchitectureDocument) => ArchitectureDocument)(starterOf(id));
const criterion = (r: AssessmentResult, id: string) => r.criteria.find((c) => c.criterionId === id)!;
const faultCriterionId = (id: string) =>
  challenge(id).criteria.find((c) => c.check.type === "metric" && c.check.metric === "fault.errorPct")!.id;

describe("kill-each cannot be gamed with decoys", () => {
  it("fails a single database even when decoy services come first in document order", () => {
    let d = referenceOf("resilient-service");
    const db2 = d.nodes.find((n) => n.label === "Database B")!.id;
    d = removeElements(d, { nodeIds: [db2] });
    for (let i = 0; i < 4; i += 1) {
      const decoy = add(d, "ServiceNode", `Decoy ${i}`, { concurrency: 2 });
      d = link(decoy.doc, "lb", decoy.id);
    }
    const r = assessChallenge(challenge("resilient-service"), d);
    // Decoy leaves answer first-success requests without storage: flagged structurally.
    const gate = criterion(r, "mandatory-storage-calls");
    expect(gate.status).toBe("failed");
    expect(gate.explanation).toContain("without ever reaching storage");
    expect(r.passed).toBe(false);
  });

  it("fails a single database when every branch reaches it (all components failure-tested)", () => {
    let d = referenceOf("resilient-service");
    const db2 = d.nodes.find((n) => n.label === "Database B")!.id;
    d = removeElements(d, { nodeIds: [db2] });
    const r = assessChallenge(challenge("resilient-service"), d);
    const c = criterion(r, faultCriterionId("resilient-service"));
    expect(c.status).toBe("failed");
    expect(c.componentIds).toEqual(["db"]);
    expect(r.passed).toBe(false);
  });

  it("fails closed when more components match than can be failure-tested", () => {
    let d = referenceOf("resilient-service");
    for (let i = 0; i < CHALLENGE_LIMITS.maxFaultTargets; i += 1) {
      const decoy = add(d, "ServiceNode", `Decoy ${i}`, { concurrency: 1 });
      d = link(decoy.doc, "lb", decoy.id);
      d = link(d, decoy.id, "db");
    }
    const r = assessChallenge(challenge("resilient-service"), d);
    const c = criterion(r, faultCriterionId("resilient-service"));
    expect(c.status).toBe("failed");
    expect(c.observed).toBeNull();
    expect(r.passed).toBe(false);
    expect(r.warnings.some((w) => w.includes("cannot be credited"))).toBe(true);
  });
});

describe("masked or dropped writes cannot pass", () => {
  it("an optional edge into the database fails the integrity gate", () => {
    const ref = referenceOf("api-caching");
    const edge = ref.edges.find((e) => e.target === "db")!;
    const r = assessChallenge(challenge("api-caching"), updateEdge(ref, edge.id, { optional: true }));
    const gate = criterion(r, "mandatory-storage-calls");
    expect(gate.status).toBe("failed");
    expect(gate.basis).toBe("structural");
    expect(gate.componentIds).toContain("db");
    expect(r.passed).toBe(false);
  });

  it("a read-only database edge (writes never stored) fails the challenge", () => {
    const ref = referenceOf("api-caching");
    const edge = ref.edges.find((e) => e.target === "db")!;
    const r = assessChallenge(challenge("api-caching"), updateEdge(ref, edge.id, { condition: "read" }));
    const writes = criterion(r, "writes-applied");
    expect(writes.status).toBe("failed");
    expect(writes.observed).toBe(0);
    expect(r.passed).toBe(false);
  });

  it("every challenge requires write coverage, request completion and the integrity gate", () => {
    for (const id of ["api-caching", "url-shortener", "async-orders", "resilient-service", "read-replicas"]) {
      const c = challenge(id).criteria;
      expect(c.find((x) => x.check.type === "integrity")?.required).toBe(true);
      expect(c.find((x) => x.check.type === "metric" && x.check.metric === "arch.successRatio")?.required).toBe(true);
      expect(c.find((x) => x.check.type === "metric" && x.check.metric === "storage.writeCoverage")?.required).toBe(true);
    }
  });
});

describe("write-coverage guarantee (no exact offered-write count exists without changing Phase 13 fingerprints)", () => {
  const n = 400;
  const p = 0.3;
  const expected = n * p;
  it("documents the sampling slack", () => {
    const ratio = writeFloor(n, p) / expected;
    expect(ratio).toBeGreaterThan(0.84);
    expect(ratio).toBeLessThan(0.86);
  });
  it("always detects total loss and losses of 50% or more", () => {
    expect(writeCoverageValue(0, n, p)).toBe(0);
    expect(writeCoverageValue(0.5 * expected, n, p)).toBeLessThan(0.9);
  });
  it("pins the known blind spot: 20% loss can pass a 0.9 threshold", () => {
    // Tightening this is a deliberate change that must bump ASSESSMENT_ENGINE_VERSION.
    expect(writeCoverageValue(0.8 * expected, n, p)).toBeGreaterThanOrEqual(0.9);
  });
});

const dialects: Array<{ name: string; make: (dir: string) => DatabaseAdapter }> = [
  { name: "sqlite", make: (dir) => new SqliteDatabaseAdapter(path.join(dir, "f.db")) },
  { name: "postgres (pglite)", make: () => new PGliteDatabaseAdapter() },
];

describe.each(dialects)("progress upsert merges against the stored row ($name)", ({ make }) => {
  let adapter: DatabaseAdapter;
  let tmpDir: string;
  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "archverse-fair-"));
    adapter = make(tmpDir);
    await adapter.ensureMigrated();
    await adapter.execute(
      `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
       VALUES ('learner-a', 'anonymous', NULL, NULL, 'Guest', 'learner', ?, ?)`,
      [NOW, NOW]
    );
  });
  afterEach(async () => {
    await adapter.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("a stale concurrent write cannot regress best score, lose an attempt or un-complete", async () => {
    const base = { learnerId: "learner-a", challengeId: "api-caching", startedAtIso: NOW, nowIso: NOW };
    await upsertProgressRow(adapter, { ...base, status: "completed", bestScore: 90, attemptCount: 1, completedAtIso: NOW, lastAttemptAtIso: NOW });
    // A second submission that read the row before the first committed.
    await upsertProgressRow(adapter, { ...base, status: "in-progress", bestScore: 40, attemptCount: 1, completedAtIso: null, lastAttemptAtIso: NOW });
    const row = await getProgressRow("learner-a", "api-caching", adapter);
    expect(row).toMatchObject({ status: "completed", best_score: 90, attempt_count: 2 });
    expect(row?.completed_at).not.toBeNull();
  });
});
