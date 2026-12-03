import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";
import {
  ContentBriefSchema,
  CreateJobInputSchema,
  GeneratedContentBundleSchema,
  GENERATION_STAGE_ORDER,
  PublishVersionInputSchema,
  RegenerateStagesInputSchema,
  ReviewDecisionInputSchema,
  validateGeneratedBundle,
} from "@/engine/factory";
import type {
  AIProviderId,
  ContentBrief,
  ContentVersionRecord,
  GeneratedContentBundle,
  GenerationJobRecord,
  GenerationStageId,
  PublishedContentRecord,
  ReviewDecisionRecord,
  StageExecutionRecord,
  UsageMetadata,
  ValidationReport,
} from "@/engine/factory";
import { LEARNING_PATHS } from "@/engine/learning";
import { LLD_BLUEPRINT_CATALOGUE } from "@/engine/lld/lldCatalog";
import { AuthError, type LearnerProfileDTO } from "@/server/learning/auth";
import { getDatabase, withTransaction } from "@/server/learning/db";
import { handleRouteError, jsonNoStore } from "@/server/learning/http";
import { ServiceError } from "@/server/learning/learningService";
import {
  canAccessAllFactoryJobs,
  claimFactoryJobRunning,
  findFactoryJobByIdempotencyKey,
  getFactoryJobById,
  getFactoryVersionById,
  getLatestFactoryVersionForJob,
  getLatestReviewDecisionForVersion,
  getNextVersionNumber,
  getPublishedContentById,
  insertFactoryAuditLog,
  insertFactoryJob,
  insertFactoryVersion,
  insertPublishedContent,
  insertReviewDecision,
  listFactoryAuditLogsForJob,
  listFactoryJobsForActor,
  listFactoryVersionsForJob,
  listPublishedContentForJob,
  listReviewDecisionsForJob,
  markActivePublicationsForLessonRolledBack,
  markPublishedContentRolledBack,
  updateFactoryJobState,
  type FactoryAuditLogRecord,
} from "./factoryRepository";
import {
  computeArtifactContentHash,
  generateStageArtifacts,
} from "./generators";
import {
  buildMockHldTopology,
  buildMockSimulationConfigAndScenarios,
} from "./mockContentFactory";
import {
  type ContentModelProvider,
  ProviderError,
  type ProviderResolutionOptions,
  resolveModelProvider,
} from "./providers";

export interface FactoryPipelineOptions {
  readonly dbPath?: string;
  readonly nowIso?: string;
  readonly providerOverride?: ContentModelProvider;
  readonly providerOptions?: ProviderResolutionOptions;
}

export interface CreateFactoryJobResult {
  readonly job: GenerationJobRecord;
  readonly deduplicated: boolean;
}

export interface ExecuteFactoryJobResult {
  readonly job: GenerationJobRecord;
  readonly version: ContentVersionRecord;
  readonly validationReport: ValidationReport;
}

export interface SubmitReviewDecisionResult {
  readonly job: GenerationJobRecord;
  readonly decision: ReviewDecisionRecord;
}

export interface PublishApprovedVersionResult {
  readonly job: GenerationJobRecord;
  readonly publication: PublishedContentRecord;
  readonly version: ContentVersionRecord;
}

export interface RollbackPublishedVersionResult {
  readonly job: GenerationJobRecord;
  readonly publication: PublishedContentRecord;
  readonly promotedPublication?: PublishedContentRecord;
}

export interface JobDetailsBundle {
  readonly job: GenerationJobRecord;
  readonly activeVersion: ContentVersionRecord | null;
  readonly versions: readonly ContentVersionRecord[];
  readonly decisions: readonly ReviewDecisionRecord[];
  readonly publications: readonly PublishedContentRecord[];
  readonly auditLogs: readonly FactoryAuditLogRecord[];
}

const STATIC_LESSON_IDS: ReadonlySet<string> = new Set(
  LEARNING_PATHS.flatMap((path) =>
    path.courses.flatMap((course) =>
      course.modules.flatMap((mod) => mod.lessons.map((lesson) => lesson.id))
    )
  )
);

const CATALOG_LLD_IDS: ReadonlySet<string> = new Set(
  LLD_BLUEPRINT_CATALOGUE.map((bp) => bp.id)
);

/**
 * Handles errors thrown inside Factory API Route Handlers, preserving
 * `ProviderError` status/codes alongside Phase 7 `AuthError` and `ServiceError`.
 */
export function handleFactoryRouteError(error: unknown): NextResponse {
  if (error instanceof ProviderError) {
    return jsonNoStore(
      {
        error: error.message,
        code: error.code,
        retryable: error.retryable,
      },
      { status: error.status }
    );
  }
  return handleRouteError(error);
}

/**
 * Reads an optional JSON request body, returning `{}` when the body is empty
 * while rejecting malformed JSON with HTTP 400.
 */
export async function readOptionalJsonBody(
  request: Request
): Promise<unknown> {
  const raw = await request.text();
  if (!raw.trim()) {
    return {};
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ServiceError(
      "Request body must be valid JSON.",
      400,
      "INVALID_JSON"
    );
  }
}

function assertStudioActor(actor: LearnerProfileDTO): void {
  if (actor.kind !== "account") {
    throw new AuthError(
      "Authentication with a registered account is required.",
      401,
      "UNAUTHORIZED"
    );
  }
  if (
    actor.role !== "author" &&
    actor.role !== "reviewer" &&
    actor.role !== "admin"
  ) {
    throw new AuthError(
      "Studio role ('author', 'reviewer', or 'admin') is required.",
      403,
      "FORBIDDEN"
    );
  }
}

function assertReviewerRole(actor: LearnerProfileDTO): void {
  if (actor.kind !== "account") {
    throw new AuthError(
      "Authentication with a registered account is required.",
      401,
      "UNAUTHORIZED"
    );
  }
  if (actor.role !== "reviewer" && actor.role !== "admin") {
    throw new AuthError(
      "Reviewer or admin role is required for this governance action.",
      403,
      "FORBIDDEN"
    );
  }
}

function assertCanAccessJob(
  job: GenerationJobRecord,
  actor: LearnerProfileDTO
): void {
  assertStudioActor(actor);
  if (
    job.ownerLearnerId !== actor.id &&
    !canAccessAllFactoryJobs(actor.role)
  ) {
    throw new AuthError(
      "You do not have permission to access this factory job.",
      403,
      "FORBIDDEN"
    );
  }
}

function createInitialStages(): StageExecutionRecord[] {
  return GENERATION_STAGE_ORDER.map((stageId) => ({
    stageId,
    status: "pending",
    attemptCount: 0,
    artifactIds: [],
  }));
}

function isStageEnabledByScope(
  stageId: GenerationStageId,
  scope: ContentBrief["scope"]
): boolean {
  switch (stageId) {
    case "hld-architecture":
      return scope.includeHld;
    case "lld-blueprint":
      return scope.includeLld;
    case "simulation-scenario":
      return scope.includeSimulation;
    case "experiments":
      return scope.includeExperiments;
    case "assessment":
      return scope.includeAssessments;
    default:
      return true;
  }
}

function mergeUsageMetadata(
  acc: UsageMetadata,
  next: UsageMetadata
): UsageMetadata {
  if (!next.available) {
    return acc;
  }
  const promptTokens = (acc.promptTokens ?? 0) + (next.promptTokens ?? 0);
  const completionTokens =
    (acc.completionTokens ?? 0) + (next.completionTokens ?? 0);
  const totalTokens = (acc.totalTokens ?? 0) + (next.totalTokens ?? 0);
  const estimatedCostUsd =
    acc.estimatedCostUsd !== undefined || next.estimatedCostUsd !== undefined
      ? (acc.estimatedCostUsd ?? 0) + (next.estimatedCostUsd ?? 0)
      : undefined;

  return {
    available: true,
    promptTokens,
    completionTokens,
    totalTokens,
    ...(estimatedCostUsd !== undefined ? { estimatedCostUsd } : {}),
    note: next.note || acc.note,
  };
}

/**
 * Ensures disabled optional artifacts in `brief.scope` do not leave dangling
 * references inside `curriculumPlan` or `lessonDefinition`, while preserving all
 * generated content intact.
 */
function reconcileBundleScopeAndLinks(
  partial: Partial<GeneratedContentBundle>,
  brief: ContentBrief,
  jobId: string
): GeneratedContentBundle {
  const hldTopology =
    partial.hldTopology ?? buildMockHldTopology(brief, jobId);

  let simulationConfig = partial.simulationConfig;
  let simulationScenarios = partial.simulationScenarios;
  if (!simulationConfig || !simulationScenarios || simulationScenarios.length === 0) {
    const baseline = buildMockSimulationConfigAndScenarios(
      brief,
      jobId,
      hldTopology
    );
    simulationConfig = simulationConfig ?? baseline.simulationConfig;
    simulationScenarios =
      simulationScenarios && simulationScenarios.length > 0
        ? simulationScenarios
        : [...baseline.simulationScenarios];
  }

  const lldBlueprints = brief.scope.includeLld
    ? (partial.lldBlueprints ?? [])
    : [];
  const experiments = brief.scope.includeExperiments
    ? (partial.experiments ?? [])
    : [];
  const assessments = brief.scope.includeAssessments
    ? (partial.assessments ?? [])
    : [];

  if (
    !partial.bundleId ||
    !partial.slug ||
    !partial.curriculumPlan ||
    !partial.lessonDefinition ||
    !partial.keyConcepts ||
    !partial.architectureTradeoffs ||
    !partial.failureModes ||
    !partial.bestPractices ||
    !partial.glossary ||
    !partial.provenance
  ) {
    throw new ServiceError(
      "Generated content bundle is incomplete after pipeline stages.",
      500,
      "INCOMPLETE_BUNDLE"
    );
  }

  const validLldIds = new Set([
    ...lldBlueprints.map((bp) => bp.id),
    ...CATALOG_LLD_IDS,
  ]);
  const validAssessmentIds = new Set(assessments.map((a) => a.id));
  const validScenarioIds = new Set(simulationScenarios.map((s) => s.id));
  const lessonChapters = new Set(
    partial.lessonDefinition.chapters.map((c) => c.id)
  );

  const rawCurr = partial.curriculumPlan.curriculumLesson;
  const cleanedChapterRefs = rawCurr.chapterRefs.map((ch) => ({
    ...ch,
    ...(ch.phase5ChapterId && !lessonChapters.has(ch.phase5ChapterId)
      ? { phase5ChapterId: undefined }
      : {}),
    ...(ch.lldBlueprintId && !validLldIds.has(ch.lldBlueprintId)
      ? { lldBlueprintId: undefined }
      : {}),
    ...(ch.assessmentId && !validAssessmentIds.has(ch.assessmentId)
      ? { assessmentId: undefined }
      : {}),
  }));

  const cleanedActivities = rawCurr.activities.filter((act) => {
    if (act.kind === "lld-exploration" && act.lldBlueprintId) {
      return validLldIds.has(act.lldBlueprintId);
    }
    if (act.kind === "assessment" && act.assessmentId) {
      return validAssessmentIds.has(act.assessmentId);
    }
    if (act.kind === "simulation-experiment" && act.scenarioPresetId) {
      return validScenarioIds.has(act.scenarioPresetId);
    }
    return true;
  });

  const safeActivities =
    cleanedActivities.length > 0
      ? cleanedActivities
      : [
          {
            id: `act-${partial.slug}-3d`,
            kind: "interactive-3d-lesson" as const,
            title: rawCurr.title,
            description: rawCurr.description,
            estimatedMinutes: rawCurr.estimatedMinutes,
            phase5LessonId: partial.lessonDefinition.id,
          },
        ];

  const filteredAssessmentIds = rawCurr.assessmentIds.filter((id) =>
    validAssessmentIds.has(id)
  );
  const filteredReqAssessmentIds =
    rawCurr.completionThreshold.requiredAssessmentIds?.filter((id) =>
      validAssessmentIds.has(id)
    );

  const filteredScenarios = rawCurr.scenarioPresetIds.filter((id) =>
    validScenarioIds.has(id)
  );

  const cleanedLesson = {
    ...rawCurr,
    pathId: partial.curriculumPlan.targetPathId,
    courseId: partial.curriculumPlan.courseId,
    moduleId: partial.curriculumPlan.moduleId,
    phase5LessonId: partial.lessonDefinition.id,
    lldBlueprintIds: rawCurr.lldBlueprintIds.filter((id) =>
      validLldIds.has(id)
    ),
    scenarioPresetIds:
      filteredScenarios.length > 0
        ? filteredScenarios
        : [simulationScenarios[0]!.id],
    chapterRefs: cleanedChapterRefs,
    activities: safeActivities,
    assessmentIds: filteredAssessmentIds,
    completionThreshold: {
      minChaptersCompleted: Math.min(
        rawCurr.completionThreshold.minChaptersCompleted,
        cleanedChapterRefs.length
      ),
      ...(filteredReqAssessmentIds && filteredReqAssessmentIds.length > 0
        ? { requiredAssessmentIds: filteredReqAssessmentIds }
        : {}),
    },
  };

  const assembled: GeneratedContentBundle = {
    schemaVersion: 1,
    bundleId: partial.bundleId,
    slug: partial.slug,
    brief,
    curriculumPlan: {
      ...partial.curriculumPlan,
      curriculumLesson: cleanedLesson,
    },
    lessonDefinition: partial.lessonDefinition,
    hldTopology,
    lldBlueprints,
    simulationConfig,
    simulationScenarios,
    experiments,
    assessments,
    keyConcepts: partial.keyConcepts,
    architectureTradeoffs: partial.architectureTradeoffs,
    failureModes: partial.failureModes,
    bestPractices: partial.bestPractices,
    glossary: partial.glossary,
    provenance: partial.provenance,
  };

  return GeneratedContentBundleSchema.parse(assembled);
}

/**
 * Creates a new queued AI content factory job with 11 pending stages,
 * enforcing idempotency per `(ownerLearnerId, idempotencyKey)`.
 */
export function createFactoryJob(
  actor: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): CreateFactoryJobResult {
  assertStudioActor(actor);

  const parsedInput = CreateJobInputSchema.parse(input);
  const parsedBrief = ContentBriefSchema.parse(parsedInput.brief);

  if (parsedInput.idempotencyKey) {
    const existing = findFactoryJobByIdempotencyKey(
      actor.id,
      parsedInput.idempotencyKey,
      options
    );
    if (existing) {
      return {
        job: existing,
        deduplicated: true,
      };
    }
  }

  const provider =
    options?.providerOverride ??
    resolveModelProvider(parsedBrief.preferredProvider, options?.providerOptions);
  const modelId = parsedBrief.preferredModel?.trim() || provider.defaultModel;
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const jobId = `job_${randomUUID()}`;

  const job: GenerationJobRecord = {
    id: jobId,
    ownerLearnerId: actor.id,
    ...(parsedInput.idempotencyKey
      ? { idempotencyKey: parsedInput.idempotencyKey }
      : {}),
    brief: parsedBrief,
    providerId: provider.id,
    modelId,
    status: "queued",
    currentStage: "brief-analysis",
    stages: createInitialStages(),
    retryCount: 0,
    usage: {
      available: false,
      note: "Job queued; execution has not started yet.",
    },
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  const db = getDatabase(options?.dbPath);
  withTransaction(db, () => {
    insertFactoryJob(job, options);
    insertFactoryAuditLog(
      {
        id: `audit_${randomUUID()}`,
        actorLearnerId: actor.id,
        action: "job.created",
        jobId: job.id,
        details: {
          topic: parsedBrief.topic,
          domain: parsedBrief.domain,
          providerId: job.providerId,
          modelId: job.modelId,
          idempotencyKey: parsedInput.idempotencyKey ?? null,
        },
        createdAtIso: nowIso,
      },
      options
    );
  });

  return {
    job,
    deduplicated: false,
  };
}

function updateStageInList(
  stages: readonly StageExecutionRecord[],
  stageId: GenerationStageId,
  updater: (stage: StageExecutionRecord) => StageExecutionRecord
): StageExecutionRecord[] {
  return stages.map((stage) =>
    stage.stageId === stageId ? updater(stage) : stage
  );
}

async function runPipelineStages(params: {
  readonly job: GenerationJobRecord;
  readonly actor: LearnerProfileDTO;
  readonly stagesToRun: ReadonlySet<GenerationStageId>;
  readonly initialStages: StageExecutionRecord[];
  readonly initialBundle: Partial<GeneratedContentBundle>;
  readonly providerId: AIProviderId;
  readonly modelId: string;
  readonly provider: ContentModelProvider;
  readonly versionNumber: number;
  readonly retryCount: number;
  readonly options?: FactoryPipelineOptions;
  readonly auditAction: "job.executed" | "job.stages_regenerated";
}): Promise<ExecuteFactoryJobResult> {
  const { job, actor, stagesToRun, provider, providerId, modelId, options } =
    params;
  let stages = [...params.initialStages];
  let workingBundle: Partial<GeneratedContentBundle> = {
    ...params.initialBundle,
  };
  let totalUsage: UsageMetadata = {
    available: false,
    note:
      providerId === "mock"
        ? "Deterministic offline mock provider (0 API cost)."
        : "No usage metadata recorded yet.",
  };
  let validationReport: ValidationReport | null = null;
  let assembledBundle: GeneratedContentBundle | null = null;
  let activeStageId: GenerationStageId = job.currentStage;

  try {
    for (const stageId of GENERATION_STAGE_ORDER) {
      // Respect external cancellation between stages without corrupting prior versions.
      const freshJob = getFactoryJobById(job.id, options);
      if (freshJob?.status === "cancelled") {
        throw new ServiceError(
          "Job execution halted because the job was cancelled.",
          409,
          "JOB_CANCELLED"
        );
      }

      if (!stagesToRun.has(stageId)) {
        continue;
      }

      activeStageId = stageId;
      const stageStartedMs = Date.now();
      const stageStartIso = options?.nowIso ?? new Date().toISOString();

      if (!isStageEnabledByScope(stageId, job.brief.scope)) {
        if (stageId === "hld-architecture" && !workingBundle.hldTopology) {
          workingBundle = {
            ...workingBundle,
            hldTopology: buildMockHldTopology(job.brief, job.id),
          };
        } else if (stageId === "lld-blueprint") {
          workingBundle = {
            ...workingBundle,
            lldBlueprints: [],
          };
        } else if (
          stageId === "simulation-scenario" &&
          (!workingBundle.simulationConfig ||
            !workingBundle.simulationScenarios ||
            workingBundle.simulationScenarios.length === 0)
        ) {
          const baselineSim = buildMockSimulationConfigAndScenarios(
            job.brief,
            job.id,
            workingBundle.hldTopology ?? buildMockHldTopology(job.brief, job.id)
          );
          workingBundle = {
            ...workingBundle,
            simulationConfig: baselineSim.simulationConfig,
            simulationScenarios: [...baselineSim.simulationScenarios],
          };
        } else if (stageId === "experiments") {
          workingBundle = {
            ...workingBundle,
            experiments: [],
          };
        } else if (stageId === "assessment") {
          workingBundle = {
            ...workingBundle,
            assessments: [],
          };
        }

        stages = updateStageInList(stages, stageId, (prev) => ({
          ...prev,
          status: "skipped",
          completedAtIso: stageStartIso,
          durationMs: 0,
          errorMessage: undefined,
          artifactIds: [],
        }));
        updateFactoryJobState(
          job.id,
          {
            currentStage: stageId,
            stages,
            updatedAtIso: stageStartIso,
          },
          options
        );
        continue;
      }

      stages = updateStageInList(stages, stageId, (prev) => ({
        ...prev,
        status: "running",
        attemptCount: prev.attemptCount + 1,
        startedAtIso: stageStartIso,
        errorMessage: undefined,
      }));
      updateFactoryJobState(
        job.id,
        {
          status:
            stageId === "validation" || stageId === "quality-review"
              ? "validating"
              : "running",
          currentStage: stageId,
          stages,
          updatedAtIso: stageStartIso,
        },
        options
      );

      if (stageId === "validation") {
        assembledBundle = reconcileBundleScopeAndLinks(
          workingBundle,
          job.brief,
          job.id
        );
        const validatedAtIso = options?.nowIso ?? new Date().toISOString();
        validationReport = validateGeneratedBundle(assembledBundle, {
          validatedAtIso,
        });
        const stageEndIso = options?.nowIso ?? new Date().toISOString();
        stages = updateStageInList(stages, stageId, (prev) => ({
          ...prev,
          status: "completed",
          completedAtIso: stageEndIso,
          durationMs: Math.max(0, Date.now() - stageStartedMs),
          artifactIds: [assembledBundle!.bundleId],
        }));
        updateFactoryJobState(
          job.id,
          {
            currentStage: stageId,
            stages,
            updatedAtIso: stageEndIso,
          },
          options
        );
        continue;
      }

      if (stageId === "quality-review") {
        if (!assembledBundle) {
          assembledBundle = reconcileBundleScopeAndLinks(
            workingBundle,
            job.brief,
            job.id
          );
        }
        if (!validationReport) {
          validationReport = validateGeneratedBundle(assembledBundle, {
            validatedAtIso: options?.nowIso ?? new Date().toISOString(),
          });
        }
        const stageEndIso = options?.nowIso ?? new Date().toISOString();
        stages = updateStageInList(stages, stageId, (prev) => ({
          ...prev,
          status: "completed",
          completedAtIso: stageEndIso,
          durationMs: Math.max(0, Date.now() - stageStartedMs),
          artifactIds: [assembledBundle!.bundleId],
        }));
        updateFactoryJobState(
          job.id,
          {
            currentStage: stageId,
            stages,
            updatedAtIso: stageEndIso,
          },
          options
        );
        continue;
      }

      const stageResult = await generateStageArtifacts(stageId, {
        jobId: job.id,
        versionNumber: params.versionNumber,
        brief: job.brief,
        providerId,
        modelId,
        nowIso: stageStartIso,
        existingBundle: workingBundle,
        providerOverride: provider,
      });

      workingBundle = {
        ...workingBundle,
        ...stageResult.patch,
      };
      totalUsage = mergeUsageMetadata(totalUsage, stageResult.usage);

      const stageEndIso = options?.nowIso ?? new Date().toISOString();
      stages = updateStageInList(stages, stageId, (prev) => ({
        ...prev,
        status: "completed",
        completedAtIso: stageEndIso,
        durationMs: Math.max(0, Date.now() - stageStartedMs),
        artifactIds: stageResult.artifactIds,
      }));
      updateFactoryJobState(
        job.id,
        {
          currentStage: stageId,
          stages,
          usage: totalUsage,
          updatedAtIso: stageEndIso,
        },
        options
      );
    }

    if (!assembledBundle) {
      assembledBundle = reconcileBundleScopeAndLinks(
        workingBundle,
        job.brief,
        job.id
      );
    }
    if (!validationReport) {
      validationReport = validateGeneratedBundle(assembledBundle, {
        validatedAtIso: options?.nowIso ?? new Date().toISOString(),
      });
    }

    const finishedIso = options?.nowIso ?? new Date().toISOString();
    const bundleHash = computeArtifactContentHash(assembledBundle);
    const newVersion: ContentVersionRecord = {
      id: `ver_${randomUUID()}`,
      jobId: job.id,
      versionNumber: params.versionNumber,
      bundle: assembledBundle,
      validationReport,
      bundleHash,
      createdByLearnerId: actor.id,
      createdAtIso: finishedIso,
    };

    const db = getDatabase(options?.dbPath);
    const updatedJob = withTransaction(db, () => {
      insertFactoryVersion(newVersion, options);
      const nextJob = updateFactoryJobState(
        job.id,
        {
          providerId,
          modelId,
          status: "awaiting-review",
          currentStage: "quality-review",
          stages,
          retryCount: params.retryCount,
          errorMessage: null,
          usage: totalUsage,
          activeVersionId: newVersion.id,
          updatedAtIso: finishedIso,
        },
        options
      );
      insertFactoryAuditLog(
        {
          id: `audit_${randomUUID()}`,
          actorLearnerId: actor.id,
          action: params.auditAction,
          jobId: job.id,
          versionId: newVersion.id,
          details: {
            versionNumber: newVersion.versionNumber,
            bundleHash,
            publicationBlocked: validationReport!.publicationBlocked,
            overallQualityScorePct: validationReport!.overallQualityScorePct,
            stagesExecuted: Array.from(stagesToRun),
          },
          createdAtIso: finishedIso,
        },
        options
      );
      return nextJob;
    });

    return {
      job: updatedJob,
      version: newVersion,
      validationReport,
    };
  } catch (error) {
    const failedIso = options?.nowIso ?? new Date().toISOString();
    const message =
      error instanceof Error ? error.message : "Pipeline execution failed.";

    const currentJob = getFactoryJobById(job.id, options);
    if (currentJob && currentJob.status !== "cancelled") {
      const failedStages = updateStageInList(stages, activeStageId, (prev) => ({
        ...prev,
        status: "failed",
        completedAtIso: failedIso,
        errorMessage: message.slice(0, 500),
      }));

      // Preserve any existing activeVersionId so prior valid versions are never corrupted.
      updateFactoryJobState(
        job.id,
        {
          status: "failed",
          currentStage: activeStageId,
          stages: failedStages,
          retryCount: params.retryCount,
          errorMessage: message.slice(0, 600),
          usage: totalUsage,
          updatedAtIso: failedIso,
        },
        options
      );

      insertFactoryAuditLog(
        {
          id: `audit_${randomUUID()}`,
          actorLearnerId: actor.id,
          action: "job.failed",
          jobId: job.id,
          versionId: currentJob.activeVersionId,
          details: {
            stageId: activeStageId,
            error: message.slice(0, 300),
          },
          createdAtIso: failedIso,
        },
        options
      );
    }

    throw error;
  }
}

/**
 * Executes the full 11-stage generation + 4-gate validation pipeline for a
 * queued or failed factory job, producing a new immutable `ContentVersionRecord`.
 */
export async function executeFactoryJob(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<ExecuteFactoryJobResult> {
  const job = getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }
  assertCanAccessJob(job, actor);

  if (job.status === "running" || job.status === "validating") {
    throw new ServiceError(
      `Factory job "${jobId}" is already running.`,
      409,
      "JOB_ALREADY_RUNNING"
    );
  }
  if (job.status === "cancelled") {
    throw new ServiceError(
      `Factory job "${jobId}" was cancelled and cannot be executed.`,
      409,
      "JOB_CANCELLED"
    );
  }
  if (job.status === "published") {
    throw new ServiceError(
      `Factory job "${jobId}" is already published. Create a new job or regenerate draft stages explicitly.`,
      409,
      "JOB_ALREADY_PUBLISHED"
    );
  }

  const provider =
    options?.providerOverride ??
    resolveModelProvider(job.providerId, options?.providerOptions);
  const modelId = job.modelId || provider.defaultModel;
  const retryCount =
    job.status === "failed" || job.activeVersionId !== undefined
      ? job.retryCount + 1
      : job.retryCount;
  const versionNumber = getNextVersionNumber(job.id, options);
  const startedIso = options?.nowIso ?? new Date().toISOString();

  const runningJob = withTransaction(getDatabase(options?.dbPath), () =>
    claimFactoryJobRunning(
      job.id,
      {
        providerId: provider.id,
        modelId,
        currentStage: "brief-analysis",
        stages: createInitialStages(),
        retryCount,
        errorMessage: null,
        updatedAtIso: startedIso,
        disallowedStatuses: ["running", "validating", "cancelled", "published"],
      },
      options
    )
  );
  if (!runningJob) {
    throw new ServiceError(
      `Factory job "${jobId}" cannot start execution in its current state.`,
      409,
      "JOB_ALREADY_RUNNING"
    );
  }

  return runPipelineStages({
    job: runningJob,
    actor,
    stagesToRun: new Set(GENERATION_STAGE_ORDER),
    initialStages: [...runningJob.stages],
    initialBundle: {},
    providerId: provider.id,
    modelId,
    provider,
    versionNumber,
    retryCount,
    options,
    auditAction: "job.executed",
  });
}

/**
 * Regenerates specific stages of an existing job while keeping upstream valid
 * artifacts intact, invalidating and rerunning downstream validation and
 * quality-review, and saving a new immutable `ContentVersionRecord`.
 */
export async function regenerateJobStages(
  jobId: string,
  actor: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): Promise<ExecuteFactoryJobResult> {
  const job = getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }
  assertCanAccessJob(job, actor);

  if (job.status === "running" || job.status === "validating") {
    throw new ServiceError(
      `Factory job "${jobId}" is currently running.`,
      409,
      "JOB_ALREADY_RUNNING"
    );
  }
  if (job.status === "cancelled") {
    throw new ServiceError(
      `Factory job "${jobId}" is cancelled.`,
      409,
      "JOB_CANCELLED"
    );
  }

  const parsed = RegenerateStagesInputSchema.parse(input);
  const baseVersion =
    (job.activeVersionId
      ? getFactoryVersionById(job.activeVersionId, options)
      : null) ?? getLatestFactoryVersionForJob(job.id, options);

  if (!baseVersion) {
    throw new ServiceError(
      `Factory job "${jobId}" has no existing version to partially regenerate. Run the job first.`,
      409,
      "NO_ACTIVE_VERSION"
    );
  }

  const targetProviderId = parsed.preferredProvider ?? job.providerId;
  const provider =
    options?.providerOverride ??
    resolveModelProvider(targetProviderId, options?.providerOptions);
  const modelId =
    parsed.preferredModel?.trim() ||
    (parsed.preferredProvider ? provider.defaultModel : job.modelId);

  const stagesToRun = new Set<GenerationStageId>([
    ...parsed.stages,
    "validation",
    "quality-review",
  ]);

  const staleStages: StageExecutionRecord[] = job.stages.map((stage) =>
    stagesToRun.has(stage.stageId)
      ? {
          ...stage,
          status: "stale",
          errorMessage: undefined,
        }
      : stage
  );

  const retryCount = job.retryCount + 1;
  const versionNumber = getNextVersionNumber(job.id, options);
  const startedIso = options?.nowIso ?? new Date().toISOString();

  const runningJob = withTransaction(getDatabase(options?.dbPath), () =>
    claimFactoryJobRunning(
      job.id,
      {
        providerId: provider.id,
        modelId,
        stages: staleStages,
        retryCount,
        errorMessage: null,
        updatedAtIso: startedIso,
        disallowedStatuses: ["running", "validating", "cancelled"],
      },
      options
    )
  );
  if (!runningJob) {
    throw new ServiceError(
      `Factory job "${jobId}" cannot regenerate stages while running or cancelled.`,
      409,
      "JOB_ALREADY_RUNNING"
    );
  }

  return runPipelineStages({
    job: runningJob,
    actor,
    stagesToRun,
    initialStages: staleStages,
    initialBundle: baseVersion.bundle,
    providerId: provider.id,
    modelId,
    provider,
    versionNumber,
    retryCount,
    options,
    auditAction: "job.stages_regenerated",
  });
}

/**
 * Cancels a queued, running, or draft job without disturbing prior immutable
 * versions or published content.
 */
export function cancelFactoryJob(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): GenerationJobRecord {
  const job = getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }
  assertCanAccessJob(job, actor);

  if (job.status === "published") {
    throw new ServiceError(
      "Published jobs cannot be cancelled; use rollback instead.",
      409,
      "CANNOT_CANCEL_PUBLISHED"
    );
  }

  if (job.status === "cancelled") {
    return job;
  }

  const nowIso = options?.nowIso ?? new Date().toISOString();
  const updatedStages: StageExecutionRecord[] = job.stages.map((stage) =>
    stage.status === "pending" || stage.status === "running"
      ? {
          ...stage,
          status: "skipped",
          completedAtIso: nowIso,
          errorMessage: "Cancelled by user.",
        }
      : stage
  );

  const db = getDatabase(options?.dbPath);
  return withTransaction(db, () => {
    const updatedJob = updateFactoryJobState(
      job.id,
      {
        status: "cancelled",
        stages: updatedStages,
        errorMessage: "Cancelled by user.",
        updatedAtIso: nowIso,
      },
      options
    );
    insertFactoryAuditLog(
      {
        id: `audit_${randomUUID()}`,
        actorLearnerId: actor.id,
        action: "job.cancelled",
        jobId: job.id,
        versionId: job.activeVersionId,
        details: {
          previousStatus: job.status,
        },
        createdAtIso: nowIso,
      },
      options
    );
    return updatedJob;
  });
}

/**
 * Records a governance review decision (`approved | rejected | changes-requested`).
 * Strictly requires `'reviewer'` or `'admin'` role.
 */
export function submitReviewDecision(
  jobId: string,
  reviewer: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): SubmitReviewDecisionResult {
  assertReviewerRole(reviewer);

  const parsed = ReviewDecisionInputSchema.parse(input);
  const job = getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }

  if (job.status === "running" || job.status === "validating") {
    throw new ServiceError(
      "Cannot review a job while pipeline execution is in progress.",
      409,
      "JOB_IN_PROGRESS"
    );
  }
  if (job.status === "cancelled") {
    throw new ServiceError(
      "Cannot review a cancelled job.",
      409,
      "JOB_CANCELLED"
    );
  }

  const targetVersion =
    (parsed.versionId
      ? getFactoryVersionById(parsed.versionId, options)
      : job.activeVersionId
        ? getFactoryVersionById(job.activeVersionId, options)
        : getLatestFactoryVersionForJob(job.id, options)) ?? null;

  if (!targetVersion || targetVersion.jobId !== job.id) {
    throw new ServiceError(
      "Target content version not found for this job.",
      404,
      "VERSION_NOT_FOUND"
    );
  }

  const nowIso = options?.nowIso ?? new Date().toISOString();
  const decisionRecord: ReviewDecisionRecord = {
    id: `rev_${randomUUID()}`,
    jobId: job.id,
    versionId: targetVersion.id,
    reviewerLearnerId: reviewer.id,
    decision: parsed.decision,
    notes: parsed.notes,
    createdAtIso: nowIso,
  };

  const nextStatus =
    parsed.decision === "approved"
      ? "approved"
      : parsed.decision === "rejected"
        ? "rejected"
        : "awaiting-review";

  const db = getDatabase(options?.dbPath);
  const updatedJob = withTransaction(db, () => {
    insertReviewDecision(decisionRecord, options);
    const savedJob = updateFactoryJobState(
      job.id,
      {
        status: nextStatus,
        activeVersionId: targetVersion.id,
        updatedAtIso: nowIso,
      },
      options
    );
    insertFactoryAuditLog(
      {
        id: `audit_${randomUUID()}`,
        actorLearnerId: reviewer.id,
        action: `review.${parsed.decision}`,
        jobId: job.id,
        versionId: targetVersion.id,
        details: {
          decisionId: decisionRecord.id,
          decision: parsed.decision,
          notes: parsed.notes,
        },
        createdAtIso: nowIso,
      },
      options
    );
    return savedJob;
  });

  return {
    job: updatedJob,
    decision: decisionRecord,
  };
}

/**
 * Publishes an approved and validation-passing content version into
 * `factory_published_content` without modifying static Phase 7 paths or Phase 5
 * `lesson-ds-request-journey`.
 */
export function publishApprovedVersion(
  jobId: string,
  reviewer: LearnerProfileDTO,
  input: unknown = {},
  options?: FactoryPipelineOptions
): PublishApprovedVersionResult {
  assertReviewerRole(reviewer);

  const parsed = PublishVersionInputSchema.parse(input ?? {});
  const job = getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }

  const targetVersion =
    (parsed.versionId
      ? getFactoryVersionById(parsed.versionId, options)
      : job.activeVersionId
        ? getFactoryVersionById(job.activeVersionId, options)
        : getLatestFactoryVersionForJob(job.id, options)) ?? null;

  if (!targetVersion || targetVersion.jobId !== job.id) {
    throw new ServiceError(
      "Target content version not found for publication.",
      404,
      "VERSION_NOT_FOUND"
    );
  }

  const latestDecision = getLatestReviewDecisionForVersion(
    targetVersion.id,
    options
  );
  if (!latestDecision || latestDecision.decision !== "approved") {
    throw new ServiceError(
      "Publication requires an explicit 'approved' reviewer decision on the target version.",
      409,
      "REVIEW_APPROVAL_REQUIRED"
    );
  }

  if (targetVersion.validationReport.publicationBlocked) {
    throw new ServiceError(
      `Publication blocked by validation gates: ${targetVersion.validationReport.blockingReasons.join("; ")}`,
      422,
      "PUBLICATION_VALIDATION_BLOCKED"
    );
  }

  const targetLessonId = targetVersion.bundle.curriculumPlan.curriculumLesson.id;
  if (STATIC_LESSON_IDS.has(targetLessonId)) {
    throw new ServiceError(
      `Target lesson ID "${targetLessonId}" collides with a protected static curriculum lesson.`,
      409,
      "STATIC_LESSON_PROTECTED"
    );
  }

  const nowIso = options?.nowIso ?? new Date().toISOString();
  const publication: PublishedContentRecord = {
    id: `pub_${randomUUID()}`,
    jobId: job.id,
    versionId: targetVersion.id,
    slug: targetVersion.bundle.slug,
    targetPathId: targetVersion.bundle.curriculumPlan.targetPathId,
    targetLessonId,
    status: "published",
    publishedByLearnerId: reviewer.id,
    publishedAtIso: nowIso,
  };

  const db = getDatabase(options?.dbPath);
  const updatedJob = withTransaction(db, () => {
    markActivePublicationsForLessonRolledBack(
      targetLessonId,
      nowIso,
      undefined,
      options
    );
    insertPublishedContent(publication, options);
    const nextJob = updateFactoryJobState(
      job.id,
      {
        status: "published",
        activeVersionId: targetVersion.id,
        updatedAtIso: nowIso,
      },
      options
    );
    insertFactoryAuditLog(
      {
        id: `audit_${randomUUID()}`,
        actorLearnerId: reviewer.id,
        action: "content.published",
        jobId: job.id,
        versionId: targetVersion.id,
        details: {
          publishedId: publication.id,
          slug: publication.slug,
          targetPathId: publication.targetPathId,
          targetLessonId: publication.targetLessonId,
          versionNumber: targetVersion.versionNumber,
        },
        createdAtIso: nowIso,
      },
      options
    );
    return nextJob;
  });

  return {
    job: updatedJob,
    publication,
    version: targetVersion,
  };
}

/**
 * Rolls back a published content record (preserving the immutable version
 * snapshot), optionally promoting an approved prior version if `promoteVersionId`
 * is provided.
 */
export function rollbackPublishedVersion(
  publishedId: string,
  reviewer: LearnerProfileDTO,
  options?: FactoryPipelineOptions & { readonly promoteVersionId?: string }
): RollbackPublishedVersionResult {
  assertReviewerRole(reviewer);

  const publication = getPublishedContentById(publishedId, options);
  if (!publication) {
    throw new ServiceError(
      `Published content "${publishedId}" not found.`,
      404,
      "PUBLICATION_NOT_FOUND"
    );
  }
  if (publication.status === "rolled-back") {
    throw new ServiceError(
      `Published content "${publishedId}" is already rolled back.`,
      409,
      "ALREADY_ROLLED_BACK"
    );
  }

  const job = getFactoryJobById(publication.jobId, options);
  if (!job) {
    throw new ServiceError(
      `Parent factory job "${publication.jobId}" not found.`,
      404,
      "JOB_NOT_FOUND"
    );
  }

  let promotedVersion: ContentVersionRecord | null = null;
  if (options?.promoteVersionId) {
    const candidate = getFactoryVersionById(options.promoteVersionId, options);
    if (!candidate || candidate.jobId !== job.id) {
      throw new ServiceError(
        `Promotion version "${options.promoteVersionId}" not found for job "${job.id}".`,
        404,
        "VERSION_NOT_FOUND"
      );
    }
    const candidateDecision = getLatestReviewDecisionForVersion(
      candidate.id,
      options
    );
    if (!candidateDecision || candidateDecision.decision !== "approved") {
      throw new ServiceError(
        "Promoted version must have an 'approved' reviewer decision.",
        409,
        "REVIEW_APPROVAL_REQUIRED"
      );
    }
    if (candidate.validationReport.publicationBlocked) {
      throw new ServiceError(
        "Promoted version is blocked by validation gates.",
        422,
        "PUBLICATION_VALIDATION_BLOCKED"
      );
    }
    promotedVersion = candidate;
  }

  const nowIso = options?.nowIso ?? new Date().toISOString();
  const db = getDatabase(options?.dbPath);

  return withTransaction(db, () => {
    const rolledBack = markPublishedContentRolledBack(
      publication.id,
      nowIso,
      options
    );
    if (!rolledBack) {
      throw new ServiceError(
        `Failed to roll back publication "${publishedId}".`,
        500,
        "ROLLBACK_FAILED"
      );
    }

    let promotedPublication: PublishedContentRecord | undefined;
    if (promotedVersion) {
      markActivePublicationsForLessonRolledBack(
        promotedVersion.bundle.curriculumPlan.curriculumLesson.id,
        nowIso,
        undefined,
        options
      );
      promotedPublication = insertPublishedContent(
        {
          id: `pub_${randomUUID()}`,
          jobId: job.id,
          versionId: promotedVersion.id,
          slug: promotedVersion.bundle.slug,
          targetPathId: promotedVersion.bundle.curriculumPlan.targetPathId,
          targetLessonId:
            promotedVersion.bundle.curriculumPlan.curriculumLesson.id,
          status: "published",
          publishedByLearnerId: reviewer.id,
          publishedAtIso: nowIso,
        },
        options
      );
    }

    const updatedJob = updateFactoryJobState(
      job.id,
      {
        status: promotedPublication ? "published" : "approved",
        ...(promotedVersion ? { activeVersionId: promotedVersion.id } : {}),
        updatedAtIso: nowIso,
      },
      options
    );

    insertFactoryAuditLog(
      {
        id: `audit_${randomUUID()}`,
        actorLearnerId: reviewer.id,
        action: "content.rolled_back",
        jobId: job.id,
        versionId: publication.versionId,
        details: {
          rolledBackPublicationId: publication.id,
          promotedPublicationId: promotedPublication?.id ?? null,
          promotedVersionId: promotedVersion?.id ?? null,
        },
        createdAtIso: nowIso,
      },
      options
    );

    return {
      job: updatedJob,
      publication: rolledBack,
      ...(promotedPublication ? { promotedPublication } : {}),
    };
  });
}

/**
 * Convenience wrapper for rolling back the currently active publication of a job.
 */
export function rollbackLatestPublishedForJob(
  jobId: string,
  reviewer: LearnerProfileDTO,
  options?: FactoryPipelineOptions & {
    readonly publishedId?: string;
    readonly promoteVersionId?: string;
  }
): RollbackPublishedVersionResult {
  assertReviewerRole(reviewer);

  if (options?.publishedId) {
    const target = getPublishedContentById(options.publishedId, options);
    if (!target || target.jobId !== jobId) {
      throw new ServiceError(
        `Published content "${options.publishedId}" not found for job "${jobId}".`,
        404,
        "PUBLICATION_NOT_FOUND"
      );
    }
    return rollbackPublishedVersion(target.id, reviewer, options);
  }

  const publications = listPublishedContentForJob(jobId, options);
  const active = publications.find((p) => p.status === "published");
  if (!active) {
    throw new ServiceError(
      `No active published content found for job "${jobId}".`,
      404,
      "NO_ACTIVE_PUBLICATION"
    );
  }

  return rollbackPublishedVersion(active.id, reviewer, options);
}

/**
 * Lists jobs scoped to the calling studio actor (own jobs for `'author'`, all
 * jobs for `'reviewer'` / `'admin'`).
 */
export function listFactoryJobsForStudioActor(
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): GenerationJobRecord[] {
  assertStudioActor(actor);
  return listFactoryJobsForActor(actor, options);
}

/**
 * Retrieves full job inspection details (job + versions + decisions +
 * publications + audit logs) after enforcing owner/reviewer scoping.
 */
export function getFactoryJobDetails(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): JobDetailsBundle {
  const job = getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }
  assertCanAccessJob(job, actor);

  const versions = listFactoryVersionsForJob(job.id, options);
  const activeVersion =
    (job.activeVersionId
      ? versions.find((v) => v.id === job.activeVersionId) ??
        getFactoryVersionById(job.activeVersionId, options)
      : null) ??
    versions[0] ??
    null;

  return {
    job,
    activeVersion,
    versions,
    decisions: listReviewDecisionsForJob(job.id, options),
    publications: listPublishedContentForJob(job.id, options),
    auditLogs: listFactoryAuditLogsForJob(job.id, options),
  };
}

/**
 * Lists all immutable versions for a job after enforcing owner/reviewer scoping.
 */
export function listFactoryVersionsForStudioActor(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): ContentVersionRecord[] {
  const job = getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }
  assertCanAccessJob(job, actor);
  return listFactoryVersionsForJob(job.id, options);
}
