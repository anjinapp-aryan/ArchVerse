import type {
  AssessmentDefinition,
  PublicAssessmentDefinition,
  PublicAssessmentSummary,
} from "@/engine/learning/learningTypes";
import type { LessonDefinition } from "@/engine/lessons/lessonTypes";
import type { LLDBlueprint } from "@/engine/lld/lldTypes";
import type {
  SimulationConfig,
  SimulationScenario,
} from "@/engine/simulation/simulationTypes";
import type {
  ArtifactProvenance,
  ContentBrief,
  CurriculumPlanProposal,
  GeneratedContentBundle,
  GeneratedExperimentSpec,
  GeneratedGlossaryEntry,
  HldTopologySpec,
} from "./factoryTypes";
import { findUnsafeStringsInPayload } from "./sanitizer";

export type DynamicBundleMode = "preview" | "published";

export interface RegisterDynamicBundleOptions {
  readonly mode?: DynamicBundleMode;
  readonly jobId?: string;
  readonly versionId?: string;
  readonly registeredAtIso?: string;
}

export interface LookupDynamicBundleOptions {
  readonly mode?: DynamicBundleMode;
}

/**
 * Client-safe runtime representation of an active preview or published bundle.
 * All Phase 7 assessment answer keys (`correctOptionIds`, `explanation`, and
 * per-option `feedback`) are stripped prior to registration.
 */
export interface SanitizedRuntimeBundle {
  readonly schemaVersion: 1;
  readonly bundleId: string;
  readonly slug: string;
  readonly mode: DynamicBundleMode;
  readonly sceneId: string;
  readonly lessonId: string;
  readonly curriculumLessonId: string;
  readonly targetPathId: string;
  readonly jobId?: string;
  readonly versionId?: string;
  readonly runtimeRevision: number;
  readonly registeredAtIso: string;
  readonly brief: ContentBrief;
  readonly curriculumPlan: CurriculumPlanProposal;
  readonly lessonDefinition: LessonDefinition;
  readonly hldTopology: HldTopologySpec;
  readonly lldBlueprints: readonly LLDBlueprint[];
  readonly simulationConfig: SimulationConfig;
  readonly simulationScenarios: readonly SimulationScenario[];
  readonly experiments: readonly GeneratedExperimentSpec[];
  readonly publicAssessments: readonly PublicAssessmentDefinition[];
  readonly publicAssessmentSummaries: readonly PublicAssessmentSummary[];
  readonly keyConcepts: readonly string[];
  readonly architectureTradeoffs: readonly string[];
  readonly failureModes: readonly string[];
  readonly bestPractices: readonly string[];
  readonly glossary: readonly GeneratedGlossaryEntry[];
  readonly provenance: readonly ArtifactProvenance[];
}

function stripAnswersPure(
  assessment: AssessmentDefinition | PublicAssessmentDefinition
): PublicAssessmentDefinition {
  return {
    id: assessment.id,
    title: assessment.title,
    description: assessment.description,
    domain: assessment.domain,
    difficulty: assessment.difficulty,
    passingScorePct: assessment.passingScorePct,
    ...(assessment.lessonId !== undefined ? { lessonId: assessment.lessonId } : {}),
    ...(assessment.moduleId !== undefined ? { moduleId: assessment.moduleId } : {}),
    ...(assessment.courseId !== undefined ? { courseId: assessment.courseId } : {}),
    ...(assessment.pathId !== undefined ? { pathId: assessment.pathId } : {}),
    ...(assessment.sourceRef !== undefined
      ? { sourceRef: assessment.sourceRef }
      : {}),
    questions: assessment.questions.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      format: question.format,
      points: question.points,
      options: question.options.map((opt) => ({
        id: opt.id,
        label: opt.label,
      })),
      ...(question.sourceRef !== undefined
        ? { sourceRef: question.sourceRef }
        : {}),
    })),
  };
}

function buildPublicSummary(
  assessment: AssessmentDefinition | PublicAssessmentDefinition,
  plan: CurriculumPlanProposal
): PublicAssessmentSummary {
  return {
    id: assessment.id,
    title: assessment.title,
    description: assessment.description,
    domain: assessment.domain,
    difficulty: assessment.difficulty,
    passingScorePct: assessment.passingScorePct,
    questionCount: assessment.questions.length,
    estimatedMinutes: Math.max(2, assessment.questions.length * 2),
    lessonId: assessment.lessonId ?? plan.curriculumLesson.id,
    moduleId: assessment.moduleId ?? plan.moduleId,
    courseId: assessment.courseId ?? plan.courseId,
    pathId: assessment.pathId ?? plan.targetPathId,
    ...(assessment.sourceRef !== undefined
      ? { sourceRef: assessment.sourceRef }
      : {}),
  };
}

let nextRuntimeRevision = 1;
let previewPriorityActive = false;

export function setDynamicPreviewPriority(enabled: boolean): void {
  previewPriorityActive = enabled;
}

function createSanitizedRuntimeBundle(
  bundle:
    | GeneratedContentBundle
    | (Omit<GeneratedContentBundle, "assessments"> & {
        readonly assessments: readonly (
          | AssessmentDefinition
          | PublicAssessmentDefinition
        )[];
      }),
  options?: RegisterDynamicBundleOptions
): SanitizedRuntimeBundle {
  const unsafePaths = findUnsafeStringsInPayload(bundle);
  if (unsafePaths.length > 0) {
    throw new Error(
      `Cannot register dynamic bundle "${bundle.bundleId}": unsafe markup or URI detected at ${unsafePaths[0]}`
    );
  }

  const mode: DynamicBundleMode = options?.mode ?? "published";
  const registeredAtIso =
    options?.registeredAtIso ?? new Date().toISOString();

  const publicAssessments: PublicAssessmentDefinition[] =
    bundle.assessments.map((assessment) => stripAnswersPure(assessment));
  const publicAssessmentSummaries = bundle.assessments.map((assessment) =>
    buildPublicSummary(assessment, bundle.curriculumPlan)
  );

  return {
    schemaVersion: 1,
    bundleId: bundle.bundleId,
    slug: bundle.slug,
    mode,
    sceneId: bundle.hldTopology.id,
    lessonId: bundle.lessonDefinition.id,
    curriculumLessonId: bundle.curriculumPlan.curriculumLesson.id,
    targetPathId: bundle.curriculumPlan.targetPathId,
    ...(options?.jobId !== undefined ? { jobId: options.jobId } : {}),
    ...(options?.versionId !== undefined
      ? { versionId: options.versionId }
      : {}),
    runtimeRevision: nextRuntimeRevision++,
    registeredAtIso,
    brief: bundle.brief,
    curriculumPlan: bundle.curriculumPlan,
    lessonDefinition: bundle.lessonDefinition,
    hldTopology: bundle.hldTopology,
    lldBlueprints: bundle.lldBlueprints,
    simulationConfig: bundle.simulationConfig,
    simulationScenarios: bundle.simulationScenarios,
    experiments: bundle.experiments,
    publicAssessments,
    publicAssessmentSummaries,
    keyConcepts: bundle.keyConcepts,
    architectureTradeoffs: bundle.architectureTradeoffs,
    failureModes: bundle.failureModes,
    bestPractices: bundle.bestPractices,
    glossary: bundle.glossary,
    provenance: bundle.provenance,
  };
}

interface ModeStore {
  readonly entriesByBundleId: Map<string, SanitizedRuntimeBundle>;
  readonly bySceneId: Map<string, SanitizedRuntimeBundle>;
  readonly byLessonId: Map<string, SanitizedRuntimeBundle>;
  readonly byLldId: Map<string, SanitizedRuntimeBundle>;
}

function createModeStore(): ModeStore {
  return {
    entriesByBundleId: new Map(),
    bySceneId: new Map(),
    byLessonId: new Map(),
    byLldId: new Map(),
  };
}

const REGISTRY_BY_MODE: Readonly<Record<DynamicBundleMode, ModeStore>> = {
  published: createModeStore(),
  preview: createModeStore(),
};

function rebuildModeIndexes(store: ModeStore): void {
  store.bySceneId.clear();
  store.byLessonId.clear();
  store.byLldId.clear();

  for (const entry of store.entriesByBundleId.values()) {
    store.bySceneId.set(entry.sceneId, entry);
    store.bySceneId.set(entry.simulationConfig.id, entry);
    store.bySceneId.set(entry.slug, entry);
    store.bySceneId.set(entry.bundleId, entry);

    store.byLessonId.set(entry.lessonId, entry);
    store.byLessonId.set(entry.curriculumLessonId, entry);

    for (const bp of entry.lldBlueprints) {
      store.byLldId.set(bp.id, entry);
    }
  }
}

function lookupFromRegistry(
  selector: (store: ModeStore) => SanitizedRuntimeBundle | undefined,
  options?: LookupDynamicBundleOptions
): SanitizedRuntimeBundle | undefined {
  if (options?.mode !== undefined) {
    return selector(REGISTRY_BY_MODE[options.mode]);
  }
  if (previewPriorityActive) {
    return (
      selector(REGISTRY_BY_MODE.preview) ?? selector(REGISTRY_BY_MODE.published)
    );
  }
  return (
    selector(REGISTRY_BY_MODE.published) ?? selector(REGISTRY_BY_MODE.preview)
  );
}

/**
 * Sanitizes a generated content bundle (stripping all Phase 7 assessment
 * answers) and registers it in the in-memory runtime registry under `"preview"`
 * or `"published"` mode.
 */
export function registerDynamicBundle(
  bundle:
    | GeneratedContentBundle
    | (Omit<GeneratedContentBundle, "assessments"> & {
        readonly assessments: readonly (
          | AssessmentDefinition
          | PublicAssessmentDefinition
        )[];
      }),
  options?: RegisterDynamicBundleOptions
): SanitizedRuntimeBundle {
  const sanitized = createSanitizedRuntimeBundle(bundle, options);
  const store = REGISTRY_BY_MODE[sanitized.mode];

  for (const [existingId, existing] of store.entriesByBundleId.entries()) {
    if (
      existingId === sanitized.bundleId ||
      existing.slug === sanitized.slug
    ) {
      store.entriesByBundleId.delete(existingId);
    }
  }

  store.entriesByBundleId.set(sanitized.bundleId, sanitized);
  rebuildModeIndexes(store);
  return sanitized;
}

/**
 * Unregisters an active dynamic bundle by `bundleId` or `slug`. If `mode` is
 * omitted, removes matching entries from both `"published"` and `"preview"`.
 */
export function unregisterDynamicBundle(
  bundleIdOrSlug: string,
  mode?: DynamicBundleMode
): boolean {
  const modes: readonly DynamicBundleMode[] =
    mode !== undefined ? [mode] : ["published", "preview"];

  let removedAny = false;
  for (const targetMode of modes) {
    const store = REGISTRY_BY_MODE[targetMode];
    let removedInMode = false;

    for (const [id, entry] of store.entriesByBundleId.entries()) {
      if (id === bundleIdOrSlug || entry.slug === bundleIdOrSlug) {
        store.entriesByBundleId.delete(id);
        removedInMode = true;
        removedAny = true;
      }
    }

    if (removedInMode) {
      rebuildModeIndexes(store);
    }
  }

  return removedAny;
}

export function clearDynamicBundleRegistry(mode?: DynamicBundleMode): void {
  const modes: readonly DynamicBundleMode[] =
    mode !== undefined ? [mode] : ["published", "preview"];
  for (const targetMode of modes) {
    const store = REGISTRY_BY_MODE[targetMode];
    store.entriesByBundleId.clear();
    rebuildModeIndexes(store);
  }
}

export function listDynamicBundles(
  mode?: DynamicBundleMode
): readonly SanitizedRuntimeBundle[] {
  if (mode !== undefined) {
    return [...REGISTRY_BY_MODE[mode].entriesByBundleId.values()];
  }
  return [
    ...REGISTRY_BY_MODE.published.entriesByBundleId.values(),
    ...REGISTRY_BY_MODE.preview.entriesByBundleId.values(),
  ];
}

export function getDynamicBundleBySceneId(
  sceneId: string,
  options?: LookupDynamicBundleOptions
): SanitizedRuntimeBundle | undefined {
  return lookupFromRegistry((store) => store.bySceneId.get(sceneId), options);
}

export function getDynamicBundleByLessonId(
  lessonId: string,
  options?: LookupDynamicBundleOptions
): SanitizedRuntimeBundle | undefined {
  return lookupFromRegistry((store) => store.byLessonId.get(lessonId), options);
}

export function getDynamicBundleByLldId(
  lldId: string,
  options?: LookupDynamicBundleOptions
): SanitizedRuntimeBundle | undefined {
  return lookupFromRegistry((store) => store.byLldId.get(lldId), options);
}
