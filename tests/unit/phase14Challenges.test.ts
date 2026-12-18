import { describe, expect, it } from "vitest";
import {
  ChallengeDefinitionSchema,
  buildProgressOverview,
  challengesForLesson,
  getChallenge,
  instantiateChallengeStarter,
  listChallenges,
  primaryScenarioWorkload,
  recommendNextChallenge,
  validateChallengeDefinitions,
  type ChallengeDefinition,
  type ChallengeProgress,
} from "@/engine/challenges";
import { getCurriculumLesson } from "@/engine/learning/publicCurriculum";
import { validateArchitecture } from "@/engine/workbench/validation";
import { compileFlowGraph } from "@/engine/workbench/flow/compileFlowGraph";

const NOW = "2026-01-01T00:00:00.000Z";
const IDS = ["api-caching", "url-shortener", "async-orders", "resilient-service", "read-replicas"];

function progress(id: string, status: ChallengeProgress["status"]): ChallengeProgress {
  return { challengeId: id, status, bestScore: status === "completed" ? 90 : null, attemptCount: 1, startedAtIso: NOW, completedAtIso: status === "completed" ? NOW : null, lastAttemptAtIso: NOW };
}

describe("Phase 14 challenge registry", () => {
  it("lists the five challenges in order with unique ids", () => {
    const list = listChallenges();
    expect(list.map((c) => c.id)).toEqual(IDS);
    expect(list.map((c) => c.order)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(list.map((c) => c.id)).size).toBe(5);
    expect(getChallenge("nope")).toBeNull();
    expect(getChallenge("api-caching")?.difficulty).toBe("foundation");
  });

  it("every definition is schema-valid, cross-valid and references real lessons", () => {
    for (const s of listChallenges()) {
      const c = getChallenge(s.id) as ChallengeDefinition;
      expect(ChallengeDefinitionSchema.safeParse(c).success).toBe(true);
      expect(c.hints.length).toBeGreaterThanOrEqual(3);
      expect(c.hints.length).toBeLessThanOrEqual(5);
      expect(c.lessonRefs.length).toBeGreaterThanOrEqual(1);
      for (const ref of c.lessonRefs) {
        const lesson = getCurriculumLesson(ref.lessonId);
        expect(lesson?.courseId).toBe(ref.courseId);
        expect(lesson?.pathId).toBe(ref.pathId);
        expect(ref.why.length).toBeGreaterThan(20);
      }
      for (const k of c.criteria) {
        if (k.lessonRefIndex !== undefined) expect(k.lessonRefIndex).toBeLessThan(c.lessonRefs.length);
        if ("scenario" in k.check) expect(c.scenarios.some((sc) => sc.id === (k.check as { scenario: string }).scenario)).toBe(true);
      }
      expect(c.criteria.some((k) => k.check.type === "metric" && k.check.metric === "topology.capacitySlots")).toBe(true);
      expect(c.scenarios.every((sc) => sc.durationMs >= 8_000 && sc.durationMs <= 15_000)).toBe(true);
      
    }
  });

  it("the shipped set passes cross-validation", () => {
    const all = listChallenges().map((s) => getChallenge(s.id) as ChallengeDefinition);
    expect(() => validateChallengeDefinitions(all)).not.toThrow();
  });

  it("rejects inconsistent definitions", () => {
    const base = getChallenge("api-caching") as ChallengeDefinition;
    const bad = (patch: Partial<ChallengeDefinition>) => () => validateChallengeDefinitions([{ ...base, ...patch }]);
    expect(bad({ criteria: [{ ...base.criteria[1]!, check: { type: "metric", scenario: "ghost", metric: "arch.errorPct", op: "<=", value: 1, onNull: "fail" } }] })).toThrow(/unknown scenario/);
    expect(bad({ lessonRefs: base.lessonRefs.map((r) => ({ ...r, lessonId: "lesson-does-not-exist" })) })).toThrow(/curriculum/);
    expect(bad({ prerequisites: ["ghost"] })).toThrow(/prerequisite/);
    expect(bad({ starter: { ...base.starter, templateId: "ghost" } })).toThrow(/template/);
    expect(bad({ starter: { ...base.starter, overrides: [{ nodeId: "ghost", key: "rps", value: 1 }] } })).toThrow(/unknown node/);
    expect(bad({ criteria: [{ ...base.criteria[0]!, lessonRefIndex: 9 }] })).toThrow(/lessonRefIndex/);
    expect(() => validateChallengeDefinitions([base, base])).toThrow(/duplicate/);
    expect(ChallengeDefinitionSchema.safeParse({ ...base, passScore: 0 }).success).toBe(false);
  });

  it("starters validate and compile, keep the template id and are named", () => {
    for (const s of listChallenges()) {
      const c = getChallenge(s.id) as ChallengeDefinition;
      const doc = instantiateChallengeStarter(c, { id: "starter-doc", nowIso: NOW });
      expect(doc.templateId).toBe(c.starter.templateId);
      expect(doc.name).toBe(c.starter.name);
      expect(doc.id).toBe("starter-doc");
      expect(validateArchitecture(doc).canSimulate).toBe(true);
      expect(compileFlowGraph(doc).ok).toBe(true);
    }
  });

  it("overrides are applied to the starter and the primary workload mirrors the first scenario", () => {
    const c = getChallenge("api-caching") as ChallengeDefinition;
    const doc = instantiateChallengeStarter(c, { id: "s", nowIso: NOW });
    expect(doc.nodes.find((n) => n.id === "db")?.config.concurrency).toBe(2);
    expect(doc.nodes.find((n) => n.id === "client")?.config.rps).toBe(100);
    const w = primaryScenarioWorkload(c);
    expect(w).toMatchObject({ rps: 100, durationMs: 10_000, readRatio: 0.9, seed: 14_101 });
  });

  it("finds challenges by lesson", () => {
    expect(challengesForLesson("lesson-sdf-storage-partitioning").map((c) => c.id)).toEqual(["api-caching", "url-shortener", "read-replicas"]);
    expect(challengesForLesson("lesson-adv-event-driven-platforms").map((c) => c.id)).toEqual(["async-orders"]);
    expect(challengesForLesson("lesson-unknown")).toEqual([]);
  });
});

describe("Phase 14 progress overview and recommendation", () => {
  it("recommends the lowest-order challenge whose prerequisites are complete", () => {
    expect(recommendNextChallenge([])).toBe("api-caching");
    expect(recommendNextChallenge([progress("api-caching", "in-progress")])).toBe("api-caching");
    expect(recommendNextChallenge([progress("api-caching", "completed")])).toBe("url-shortener");
    expect(recommendNextChallenge([progress("api-caching", "completed"), progress("url-shortener", "completed")])).toBe("async-orders");
    expect(recommendNextChallenge(IDS.map((id) => progress(id, "completed")))).toBeNull();
  });

  it("builds per-path counts and completed objectives", () => {
    const empty = buildProgressOverview([]);
    expect(empty.challenges).toHaveLength(5);
    expect(empty.challenges.every((c) => c.status === "not-started" && c.attemptCount === 0)).toBe(true);
    expect(empty.objectivesCompleted).toEqual([]);
    const sdf = empty.byPath.find((p) => p.pathId === "path-system-design-fundamentals");
    expect(sdf).toEqual({ pathId: "path-system-design-fundamentals", completed: 0, total: 4 });

    const o = buildProgressOverview([progress("api-caching", "completed"), progress("async-orders", "in-progress")]);
    expect(o.objectivesCompleted).toEqual([(getChallenge("api-caching") as ChallengeDefinition).objective]);
    expect(o.byPath.find((p) => p.pathId === "path-system-design-fundamentals")?.completed).toBe(1);
    expect(o.byPath.find((p) => p.pathId === "path-advanced-system-design")?.completed).toBe(0);
    expect(o.recommendedNextChallengeId).toBe("url-shortener");
    expect(o.challenges.find((c) => c.challengeId === "async-orders")?.status).toBe("in-progress");
  });
});
