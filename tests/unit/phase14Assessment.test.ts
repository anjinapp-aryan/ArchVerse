import { describe, expect, it } from "vitest";
import {
  assessChallenge,
  getChallenge,
  instantiateChallengeStarter,
  listChallenges,
  type AssessmentResult,
  type ChallengeDefinition,
} from "@/engine/challenges";
import { addNode, updateNode } from "@/engine/workbench/graphOps";
import type { ArchitectureDocument } from "@/engine/workbench/workbenchTypes";
import { REFERENCE_BUILDERS } from "./helpers/phase14References";

const NOW = "2026-01-01T00:00:00.000Z";
const IDS = listChallenges().map((c) => c.id);

const challenge = (id: string) => getChallenge(id) as ChallengeDefinition;
const starterOf = (id: string) => instantiateChallengeStarter(challenge(id), { id: "doc-" + id, nowIso: NOW });
const referenceOf = (id: string) => (REFERENCE_BUILDERS[id] as (d: ArchitectureDocument) => ArchitectureDocument)(starterOf(id));
const failedIds = (r: AssessmentResult) => r.criteria.filter((c) => c.status === "failed").map((c) => c.criterionId);

describe("Phase 14 assessment: starters fail, references pass", () => {
  it.each(IDS)("%s starter fails and reference passes", (id) => {
    const starter = assessChallenge(challenge(id), starterOf(id));
    const reference = assessChallenge(challenge(id), referenceOf(id));
    expect(starter.status).toBe("assessed");
    expect(starter.passed).toBe(false);
    expect(starter.score).not.toBeNull();
    expect(reference.status).toBe("assessed");
    expect(reference.passed).toBe(true);
    expect(reference.score as number).toBeGreaterThanOrEqual(challenge(id).passScore);
    expect(reference.score as number).toBeGreaterThan(starter.score as number);
    expect(failedIds(reference)).toEqual([]);
  });

  it("versioning fields are recorded", () => {
    const r = assessChallenge(challenge("api-caching"), referenceOf("api-caching"));
    expect(r.assessmentVersion).toBe("assess-1.0.0");
    expect(r.challengeVersion).toBe(1);
    expect(r.challengeId).toBe("api-caching");
    expect(r.engineVersion).toMatch(/^flow-/);
    expect(r.intelligenceVersion).toMatch(/^intel-/);
    expect(r.documentFingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(r.passScore).toBe(70);
    expect(r.runs.length).toBeGreaterThan(0);
  });
});

describe("Phase 14 assessment: determinism and independence", () => {
  it.each(IDS)("%s gives deep-equal results on repeat", (id) => {
    const doc = referenceOf(id);
    expect(assessChallenge(challenge(id), doc)).toEqual(assessChallenge(challenge(id), JSON.parse(JSON.stringify(doc))));
  });

  it("the learner client rate and read ratio do not change the score", () => {
    const c = challenge("api-caching");
    const doc = referenceOf("api-caching");
    const tweaked = updateNode(doc, "client", { config: { rps: 400, readRatioPct: 10 } });
    const a = assessChallenge(c, doc);
    const b = assessChallenge(c, tweaked);
    expect(b.score).toBe(a.score);
    expect(b.criteria).toEqual(a.criteria);
    expect(a.warnings).toEqual([]);
    expect(b.warnings.join(" ")).toMatch(/challenge workload/);
  });

  it("fingerprint ignores name, labels, positions and timestamps but not configuration", () => {
    const c = challenge("api-caching");
    const doc = referenceOf("api-caching");
    const cosmetic: ArchitectureDocument = {
      ...doc,
      name: "Renamed",
      updatedAt: "2027-01-01T00:00:00.000Z",
      nodes: doc.nodes.map((n) => ({ ...n, label: n.label + "!", position: { x: n.position.x + 5, y: n.position.y } })),
    };
    expect(assessChallenge(c, cosmetic).documentFingerprint).toBe(assessChallenge(c, doc).documentFingerprint);
    const changed = updateNode(doc, "service", { config: { instances: 3 } });
    expect(assessChallenge(c, changed).documentFingerprint).not.toBe(assessChallenge(c, doc).documentFingerprint);
  });
});

describe("Phase 14 assessment: invalid input", () => {
  const c = challenge("async-orders");
  const cyclic = (): unknown => {
    const doc = starterOf("async-orders");
    return { ...doc, edges: [...doc.edges, { id: "e-back", source: "db", target: "lb", latencyMs: 4 }] };
  };
  const empty = (): unknown => ({ ...starterOf("async-orders"), nodes: [], edges: [] });

  it.each([
    ["null", null],
    ["a number", 42],
    ["a string", "hello"],
    ["an array", []],
    ["an empty object", {}],
    ["a wrong schema version", { ...starterOf("async-orders"), schemaVersion: 9 }],
    ["a cycle", cyclic()],
    ["an empty canvas", empty()],
  ])("%s is invalid and never throws", (_name, input) => {
    const r = assessChallenge(c, input);
    expect(r.status).toBe("invalid");
    expect(r.score).toBeNull();
    expect(r.passed).toBe(false);
    expect(r.validationIssues.length).toBeGreaterThan(0);
    expect(r.criteria).toHaveLength(c.criteria.length);
    const validation = r.criteria.find((k) => k.criterionId === "valid-design");
    expect(validation).toMatchObject({ status: "failed", basis: "structural" });
    const others = r.criteria.filter((k) => k.criterionId !== "valid-design");
    expect(others.every((k) => k.status === "unsupported" && k.basis === "unsupported")).toBe(true);
    expect(r.unsupported[0]?.reason).toBe("design could not be simulated");
    expect(r.runs).toEqual([]);
  });

  it("handles hostile values without throwing", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(assessChallenge(c, circular).status).toBe("invalid");
    expect(assessChallenge(c, undefined).status).toBe("invalid");
  });
});

describe("Phase 14 assessment: scoring semantics", () => {
  it("unsupported criteria are excluded from the denominator", () => {
    const base = challenge("api-caching");
    const lenient: ChallengeDefinition = {
      ...base,
      criteria: base.criteria.map((k) =>
        k.check.type === "metric" && k.check.metric === "cache.hitRatePct" ? { ...k, check: { ...k.check, onNull: "unsupported" as const } } : k
      ),
    };
    const strict = assessChallenge(base, starterOf("api-caching"));
    const r = assessChallenge(lenient, starterOf("api-caching"));
    const hit = r.criteria.find((k) => k.criterionId === "cache-hit-rate");
    expect(hit?.status).toBe("unsupported");
    expect(r.unsupported.map((u) => u.criterionId)).toEqual(["cache-hit-rate"]);
    const scorable = r.criteria.filter((k) => k.status !== "unsupported");
    const possible = scorable.reduce((s, k) => s + k.weight, 0);
    const earned = scorable.reduce((s, k) => s + k.earned, 0);
    expect(r.score).toBe(Math.round((100 * earned) / possible));
    expect(possible).toBe(base.criteria.reduce((s, k) => s + k.weight, 0) - 20);
    expect(r.score).toBeGreaterThanOrEqual(strict.score as number);
  });

  it("a required criterion that fails blocks passing even with a high score", () => {
    const r = assessChallenge(challenge("async-orders"), (() => {
      // Reference minus the broker: the gate must fail and the design must not pass.
      const doc = referenceOf("async-orders");
      const q = doc.nodes.find((n) => n.kind === "QueueNode")!.id;
      return { ...doc, nodes: doc.nodes.filter((n) => n.id !== q), edges: doc.edges.filter((e) => e.source !== q && e.target !== q) };
    })());
    expect(r.criteria.find((k) => k.criterionId === "has-messaging")?.status).toBe("failed");
    expect(r.passed).toBe(false);
  });

  it("dimension scores only cover dimensions with criteria", () => {
    const r = assessChallenge(challenge("api-caching"), referenceOf("api-caching"));
    expect(r.dimensions.map((d) => d.dimension).sort()).toEqual(["correctness", "efficiency", "performance", "scalability"]);
    for (const d of r.dimensions.filter((x) => x.possible > 0)) expect(d.score).toBe(Math.round((100 * d.earned) / d.possible));
  });

  it("failed and unsupported criteria carry suggestions, passed ones do not", () => {
    const r = assessChallenge(challenge("api-caching"), starterOf("api-caching"));
    for (const k of r.criteria) {
      if (k.status === "passed") expect(k.suggestion).toBeUndefined();
      else expect(k.suggestion).toBeTruthy();
    }
    const withLesson = r.criteria.find((k) => k.criterionId === "fast-p95");
    expect(withLesson?.lessonRef?.lessonId).toBe("lesson-sr-caching-backpressure");
  });

  it("kill-each with nothing to fail cannot pass resilience", () => {
    const c = challenge("resilient-service");
    const doc = starterOf("resilient-service");
    // Replace service and database with kinds that are not failed in this scenario.
    const swapped: ArchitectureDocument = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.kind === "ServiceNode" ? { ...n, kind: "WorkerPool" as const, config: {} } : n)),
    };
    const r = assessChallenge(c, { ...swapped, nodes: swapped.nodes.map((n) => n.kind === "DatabaseNode" ? { ...n, kind: "ShardRing" as const, config: {} } : n) });
    if (r.status === "assessed") {
      const k = r.criteria.find((x) => x.criterionId === "survives-outage");
      expect(k?.status).toBe("failed");
      expect(k?.observed).toBeNull();
      expect(k?.explanation).toMatch(/nothing to fail/);
    } else {
      expect(r.passed).toBe(false);
    }
  });

  it("fault runs are recorded per killed component", () => {
    const r = assessChallenge(challenge("resilient-service"), referenceOf("resilient-service"));
    const targets = r.runs.filter((x) => x.faultTargetId).map((x) => x.faultTargetId);
    expect(targets).toHaveLength(4);
    expect(r.criteria.find((k) => k.criterionId === "survives-outage")?.evidence.some((e) => e.componentId === "service")).toBe(true);
  });
});

describe("Phase 14 assessment: no inflation", () => {
  it("an unconnected cache does not raise the api-caching score", () => {
    const c = challenge("api-caching");
    const starter = starterOf("api-caching");
    const added = addNode(starter, "CacheNode", { x: 500, y: 400 });
    const r = assessChallenge(c, added.doc);
    expect(r.status).toBe("assessed");
    expect(r.score).toBeLessThanOrEqual(assessChallenge(c, starter).score as number);
    expect(r.criteria.find((k) => k.criterionId === "cache-hit-rate")?.status).toBe("failed");
  });

  it("a cache that is wired but never looked up (after storage) does not count as caching", () => {
    const c = challenge("api-caching");
    const starter = starterOf("api-caching");
    const added = addNode(starter, "CacheNode", { x: 500, y: 400 });
    const withEdge: ArchitectureDocument = {
      ...added.doc,
      edges: [...added.doc.edges, { id: "e-svc-cache", source: "service", target: added.nodeId as string, latencyMs: 4 }],
    };
    const r = assessChallenge(c, withEdge);
    expect(r.criteria.find((k) => k.criterionId === "db-read-offload")?.status).toBe("failed");
    expect(r.passed).toBe(false);
  });

  it("extra instances on the starter do not make it pass", () => {
    const c = challenge("api-caching");
    const bigger = updateNode(starterOf("api-caching"), "service", { config: { instances: 16 } });
    const r = assessChallenge(c, bigger);
    expect(r.passed).toBe(false);
    expect(r.score as number).toBeLessThanOrEqual(assessChallenge(c, starterOf("api-caching")).score as number);
  });

  it.each(["api-caching", "url-shortener", "read-replicas", "async-orders", "resilient-service"])("%s: over-provisioning fails the efficiency criterion and lowers the score", (id) => {
    const c = challenge(id);
    const ref = referenceOf(id);
    const fat = updateNode(ref, "service", { config: { instances: 64, concurrency: 64 } });
    const base = assessChallenge(c, ref);
    const r = assessChallenge(c, fat);
    expect(r.criteria.find((k) => k.criterionId === "capacity-budget")?.status).toBe("failed");
    expect(r.score as number).toBeLessThan(base.score as number);
  });
});

describe("Phase 14 assessment: evidence traceability", () => {
  it.each(IDS)("%s: every criterion explains itself with evidence", (id) => {
    for (const doc of [starterOf(id), referenceOf(id)]) {
      const c = challenge(id);
      const r = assessChallenge(c, doc);
      for (const k of r.criteria) {
        const def = c.criteria.find((x) => x.id === k.criterionId);
        expect(k.rule.length).toBeGreaterThan(10);
        expect(k.explanation.length).toBeGreaterThan(10);
        expect(k.earned).toBe(k.status === "passed" ? k.weight : 0);
        if (k.status === "unsupported") continue;
        expect(k.evidence.length).toBeGreaterThanOrEqual(1);
        const head = k.evidence[0];
        expect(head?.metric).toBeTruthy();
        if (def?.check.type === "metric") {
          expect(head?.metric).toBe(def.check.metric);
          expect(head?.threshold).toBe(def.check.value);
          expect(k.basis).toBe(def.check.metric === "topology.capacitySlots" ? "structural" : "measured");
          expect(k.observed === null ? head?.value === null : head?.value === k.observed).toBe(true);
        }
        if (def?.check.type === "no-finding") {
          expect(k.basis).toBe("inferred");
          expect(head?.threshold).toBe(0);
        }
      }
    }
  });

  it("failed metric criteria name the components involved", () => {
    const r = assessChallenge(challenge("api-caching"), starterOf("api-caching"));
    expect(r.criteria.find((k) => k.criterionId === "db-read-offload")?.componentIds).toContain("db");
    expect(r.criteria.find((k) => k.criterionId === "no-hotspot")?.componentIds).toContain("db");
    expect(r.findings.length).toBeGreaterThan(0);
  });
});

describe("Phase 14 assessment: performance budget", () => {
  it.each(IDS)("%s assesses in under 3000 ms", (id) => {
    const doc = referenceOf(id);
    const t0 = performance.now();
    assessChallenge(challenge(id), doc);
    assessChallenge(challenge(id), starterOf(id));
    expect(performance.now() - t0).toBeLessThan(3_000);
  });
});
