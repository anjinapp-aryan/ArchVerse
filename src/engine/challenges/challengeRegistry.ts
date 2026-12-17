import { getCurriculumLesson } from "@/engine/learning/publicCurriculum";
import { getFieldSpec } from "@/engine/workbench/componentCatalog";
import { compileFlowGraph } from "@/engine/workbench/flow/compileFlowGraph";
import { applyNodeOverrides } from "@/engine/workbench/flow/workload";
import { parseArchitectureDocument } from "@/engine/workbench/serialization";
import { instantiateTemplate } from "@/engine/workbench/templates";
import { validateArchitecture } from "@/engine/workbench/validation";
import type { ArchitectureDocument } from "@/engine/workbench/workbenchTypes";
import type { FlowWorkload } from "@/engine/simulation/flow";
import { assessChallenge as assessChallengeImpl, buildScenarioWorkload } from "./assessChallenge";
import {
  CHALLENGE_LIMITS,
  ChallengeDefinitionSchema,
  type AssessmentResult,
  type ChallengeDefinition,
  type ChallengeDefinitionInput,
  type ChallengeProgress,
  type ChallengeProgressOverview,
  type ChallengeSummary,
} from "./challengeTypes";
import { API_CACHING_CHALLENGE } from "./definitions/apiCaching";
import { ASYNC_ORDERS_CHALLENGE } from "./definitions/asyncOrders";
import { READ_REPLICAS_CHALLENGE } from "./definitions/readReplicas";
import { RESILIENT_SERVICE_CHALLENGE } from "./definitions/resilientService";
import { URL_SHORTENER_CHALLENGE } from "./definitions/urlShortener";

const RAW_DEFINITIONS: readonly ChallengeDefinitionInput[] = [
  API_CACHING_CHALLENGE,
  URL_SHORTENER_CHALLENGE,
  ASYNC_ORDERS_CHALLENGE,
  RESILIENT_SERVICE_CHALLENGE,
  READ_REPLICAS_CHALLENGE,
];

const STARTER_ID = "challenge-starter";
const STARTER_NOW = "2026-01-01T00:00:00.000Z";

function buildStarter(challenge: ChallengeDefinition, input: { id: string; nowIso: string }): ArchitectureDocument | null {
  const base = instantiateTemplate(challenge.starter.templateId, input);
  if (!base) return null;
  const withOverrides = applyNodeOverrides(base, challenge.starter.overrides);
  return { ...withOverrides, name: challenge.starter.name };
}

/** Throws a descriptive error when a definition is inconsistent. Runs at module load. */
export function validateChallengeDefinitions(definitions: readonly ChallengeDefinition[]): void {
  const fail = (id: string, message: string): never => {
    throw new Error(`Challenge "${id}": ${message}`);
  };
  const ids = new Set<string>();
  const orders = new Set<number>();
  for (const challenge of definitions) {
    if (ids.has(challenge.id)) fail(challenge.id, "duplicate challenge id");
    ids.add(challenge.id);
    if (orders.has(challenge.order)) fail(challenge.id, `duplicate order ${challenge.order}`);
    orders.add(challenge.order);
  }
  for (const challenge of definitions) {
    const scenarioIds = new Set<string>();
    for (const s of challenge.scenarios) {
      if (scenarioIds.has(s.id)) fail(challenge.id, `duplicate scenario id ${s.id}`);
      scenarioIds.add(s.id);
      const f = s.fault;
      if (f) {
        if (f.startMs + f.durationMs > s.durationMs) fail(challenge.id, `scenario ${s.id}: fault window exceeds the duration`);
        if (f.startMs % 500 !== 0 || f.durationMs % 500 !== 0) fail(challenge.id, `scenario ${s.id}: fault window must align to 500 ms buckets`);
      }
    }
    const criterionIds = new Set<string>();
    let totalWeight = 0;
    for (const c of challenge.criteria) {
      if (criterionIds.has(c.id)) fail(challenge.id, `duplicate criterion id ${c.id}`);
      criterionIds.add(c.id);
      totalWeight += c.weight;
      if ((c.check.type === "metric" || c.check.type === "no-finding") && !scenarioIds.has(c.check.scenario)) fail(challenge.id, `criterion ${c.id}: unknown scenario ${c.check.scenario}`);
      if (c.lessonRefIndex !== undefined && c.lessonRefIndex >= challenge.lessonRefs.length) fail(challenge.id, `criterion ${c.id}: lessonRefIndex out of range`);
      if (c.check.type === "integrity" && (c.weight !== 0 || !c.required)) fail(challenge.id, `criterion ${c.id}: integrity must have weight 0 and required=true`);
      if (c.check.type === "requires-kinds" && (c.weight !== 0 || !c.required)) fail(challenge.id, `criterion ${c.id}: requires-kinds must have weight 0 and required=true`);
      if (c.check.type === "metric" && c.check.metric === "fault.errorPct") {
        const scenarioId = c.check.scenario;
        const s = challenge.scenarios.find((x) => x.id === scenarioId);
        if (!s?.fault) fail(challenge.id, `criterion ${c.id}: fault.errorPct needs a scenario with a fault`);
      }
    }
    if (totalWeight <= 0) fail(challenge.id, "criteria weights sum to 0");
    if (challenge.passScore > 100) fail(challenge.id, "passScore above 100");
    for (const ref of challenge.lessonRefs) {
      const lesson = getCurriculumLesson(ref.lessonId);
      if (!lesson) fail(challenge.id, `lesson ${ref.lessonId} does not exist in the curriculum`);
      else if (lesson.courseId !== ref.courseId || lesson.pathId !== ref.pathId) {
        fail(challenge.id, `lesson ${ref.lessonId} belongs to ${lesson.pathId}/${lesson.courseId}, not ${ref.pathId}/${ref.courseId}`);
      }
    }
    for (const pre of challenge.prerequisites) {
      const target = definitions.find((d) => d.id === pre);
      if (!target) fail(challenge.id, `unknown prerequisite ${pre}`);
      else if (target.order >= challenge.order) fail(challenge.id, `prerequisite ${pre} must have a lower order`);
    }
    if (!instantiateTemplate(challenge.starter.templateId, { id: STARTER_ID, nowIso: STARTER_NOW })) {
      fail(challenge.id, `unknown starter template ${challenge.starter.templateId}`);
    }
    for (const o of challenge.starter.overrides) {
      const node = instantiateTemplate(challenge.starter.templateId, { id: STARTER_ID, nowIso: STARTER_NOW })?.nodes.find((n) => n.id === o.nodeId);
      if (!node) fail(challenge.id, `starter override targets unknown node ${o.nodeId}`);
      else if (!getFieldSpec(node.kind, o.key)) fail(challenge.id, `starter override ${o.nodeId}.${o.key} is not a field of ${node.kind}`);
    }
    const starter = buildStarter(challenge, { id: STARTER_ID, nowIso: STARTER_NOW });
    if (!starter) fail(challenge.id, `unknown starter template ${challenge.starter.templateId}`);
    else {
      const parsed = parseArchitectureDocument(starter);
      if (!parsed.ok) fail(challenge.id, `starter does not parse: ${parsed.errors.join(" ")}`);
      else if (!validateArchitecture(parsed.doc).canSimulate) fail(challenge.id, "starter does not validate");
      else if (!compileFlowGraph(parsed.doc).ok) fail(challenge.id, "starter does not compile");
    }
    if (challenge.criteria.length > CHALLENGE_LIMITS.maxCriteria) fail(challenge.id, "too many criteria");
  }
}

function parseAll(raw: readonly ChallengeDefinitionInput[]): readonly ChallengeDefinition[] {
  const parsed = raw.map((definition) => {
    const result = ChallengeDefinitionSchema.safeParse(definition);
    if (!result.success) {
      throw new Error(
        `Challenge "${(definition as { id?: string }).id ?? "?"}" is invalid: ${result.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`
      );
    }
    return Object.freeze(result.data);
  });
  validateChallengeDefinitions(parsed);
  return Object.freeze([...parsed].sort((a, b) => a.order - b.order));
}

const CHALLENGES: readonly ChallengeDefinition[] = parseAll(RAW_DEFINITIONS);
const BY_ID: ReadonlyMap<string, ChallengeDefinition> = new Map(CHALLENGES.map((c) => [c.id, c] as const));

function toSummary(c: ChallengeDefinition): ChallengeSummary {
  return {
    id: c.id,
    version: c.version,
    order: c.order,
    title: c.title,
    summary: c.summary,
    difficulty: c.difficulty,
    estimatedMinutes: c.estimatedMinutes,
    lessonRefs: c.lessonRefs,
    prerequisites: c.prerequisites,
  };
}

const SUMMARIES: readonly ChallengeSummary[] = Object.freeze(CHALLENGES.map(toSummary));

export function listChallenges(): readonly ChallengeSummary[] {
  return SUMMARIES;
}

export function getChallenge(id: string): ChallengeDefinition | null {
  return BY_ID.get(id) ?? null;
}

export function challengesForLesson(lessonId: string): readonly ChallengeSummary[] {
  return SUMMARIES.filter((c) => c.lessonRefs.some((r) => r.lessonId === lessonId));
}

/** Starter document: the template with the challenge overrides and name applied. `templateId` stays the template id. */
export function instantiateChallengeStarter(
  challenge: ChallengeDefinition,
  input: { readonly id: string; readonly nowIso: string }
): ArchitectureDocument {
  const doc = buildStarter(challenge, input);
  if (!doc) throw new Error(`Challenge "${challenge.id}" references unknown template ${challenge.starter.templateId}`);
  return doc;
}

export function assessChallenge(challenge: ChallengeDefinition, document: unknown): AssessmentResult {
  return assessChallengeImpl(challenge, document);
}

/** The first scenario's workload, so the Workbench simulation dock can mirror the assessment. */
export function primaryScenarioWorkload(challenge: ChallengeDefinition): FlowWorkload {
  return buildScenarioWorkload(challenge.scenarios[0]!);
}

const NOT_STARTED = (challengeId: string): ChallengeProgress => ({
  challengeId,
  status: "not-started",
  bestScore: null,
  attemptCount: 0,
  startedAtIso: null,
  completedAtIso: null,
  lastAttemptAtIso: null,
});

function isCompleted(progress: readonly ChallengeProgress[], id: string): boolean {
  return progress.some((p) => p.challengeId === id && p.status === "completed");
}

/** Lowest-order challenge that is not completed and whose prerequisites are all completed; null when none. */
export function recommendNextChallenge(progress: readonly ChallengeProgress[]): string | null {
  for (const challenge of CHALLENGES) {
    if (isCompleted(progress, challenge.id)) continue;
    if (challenge.prerequisites.every((pre) => isCompleted(progress, pre))) return challenge.id;
  }
  return null;
}

export function buildProgressOverview(progress: readonly ChallengeProgress[]): ChallengeProgressOverview {
  const byId = new Map(progress.map((p) => [p.challengeId, p] as const));
  const challenges = CHALLENGES.map((c) => byId.get(c.id) ?? NOT_STARTED(c.id));
  const pathTotals = new Map<string, { completed: number; total: number }>();
  for (const c of CHALLENGES) {
    const done = isCompleted(progress, c.id);
    for (const pathId of new Set(c.lessonRefs.map((r) => r.pathId))) {
      const entry = pathTotals.get(pathId) ?? { completed: 0, total: 0 };
      entry.total += 1;
      if (done) entry.completed += 1;
      pathTotals.set(pathId, entry);
    }
  }
  return {
    challenges,
    byPath: [...pathTotals.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([pathId, v]) => ({ pathId, completed: v.completed, total: v.total })),
    objectivesCompleted: CHALLENGES.filter((c) => isCompleted(progress, c.id)).map((c) => c.objective),
    recommendedNextChallengeId: recommendNextChallenge(progress),
  };
}
