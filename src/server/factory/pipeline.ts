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
import { getDatabaseAdapter } from "@/server/database";
import { AuthError, type LearnerProfileDTO } from "@/server/learning/auth";
import {
  handleRouteError,
  jsonNoStore,
  readOptionalJsonBody,
  type HandleRouteErrorContext,
} from "@/server/learning/http";
import { ServiceError } from "@/server/learning/learningService";
import {
  canAccessAllFactoryJobs,
  claimFactoryJobRunning,
  countActiveFactoryJobs,
  countActiveFactoryJobsForOwner,
  countFactoryJobExecutionsByActorSince,
  countFactoryJobsByOwnerSince,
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
  recoverOrphanedFactoryJobs,
  recoverOrphanedFactoryJobsOnce,
  renewFactoryJobLease,
  resetOrphanRecoveryForTests,
  sumUserFactoryTokensSince,
  updateFactoryJobState,
  type FactoryAuditLogRecord,
  type FactoryRepositoryOptions,
  type OrphanRecoveryResult,
  type RecoverOrphanedFactoryJobsOptions,
} from "./factoryRepository";
import {
  logError,
  logInfo,
  logWarn,
  recordFactoryJobOutcome,
  recordRateLimitHit,
  redactSensitiveString,
} from "@/server/observability";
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

export {
  recoverOrphanedFactoryJobs,
  recoverOrphanedFactoryJobsOnce,
  resetOrphanRecoveryForTests,
  type OrphanRecoveryResult,
  type RecoverOrphanedFactoryJobsOptions,
};

export const DEFAULT_DAILY_FACTORY_JOBS_PER_USER = 25;
export const DEFAULT_MAX_CONCURRENT_FACTORY_JOBS = 2;
export const DEFAULT_FACTORY_STAGE_TIMEOUT_MS = 120_000;

export type FactoryExecutionMode = "in-process" | "worker";

export function resolveFactoryExecutionMode(
  env: Readonly<Record<string, string | undefined>> = process.env
): FactoryExecutionMode {
  const explicit = env.ARCHVERSE_FACTORY_EXECUTION_MODE?.trim().toLowerCase();
  if (explicit === "worker") {
    return "worker";
  }
  if (explicit === "in-process") {
    return "in-process";
  }
  if (env.VERCEL === "1") {
    return "worker";
  }
  return "in-process";
}

export interface FactoryQuotaConfig {
  readonly dailyJobsPerUser: number | null;
  readonly maxConcurrentJobs: number | null;
  readonly dailyTokenBudget: number | null;
}

export interface FactoryPipelineOptions extends FactoryRepositoryOptions {
  readonly nowIso?: string;
  readonly providerOverride?: ContentModelProvider;
  readonly providerOptions?: ProviderResolutionOptions;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly stageTimeoutMs?: number;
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
export function handleFactoryRouteError(
  error: unknown,
  context?: HandleRouteErrorContext
): NextResponse {
  if (error instanceof ProviderError) {
    const route = context?.route;
    if (error.status >= 500) {
      logError("factory.provider_error", {
        route,
        status: error.status,
        code: error.code,
        retryable: error.retryable,
        error,
      });
    } else if (error.status === 429) {
      logWarn("factory.provider_rate_limited", {
        route,
        status: error.status,
        code: error.code,
      });
    }
    return jsonNoStore(
      {
        error: error.message,
        code: error.code,
        retryable: error.retryable,
      },
      { status: error.status }
    );
  }
  return handleRouteError(error, context);
}

export { readOptionalJsonBody };

/**
 * Returns `true` when the caller opted into non-blocking background execution
 * via `{ async: true }` in the JSON body or `?async=true` in the URL query.
 */
export function isAsyncExecutionRequested(
  request: Request,
  body?: unknown
): boolean {
  if (
    body !== null &&
    typeof body === "object" &&
    (body as { async?: unknown }).async === true
  ) {
    return true;
  }
  try {
    const url = new URL(request.url, "http://localhost");
    return url.searchParams.get("async") === "true";
  } catch {
    return false;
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

function parseQuotaLimit(
  raw: string | undefined,
  fallback: number | null
): number | null {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed === 0 ? null : parsed;
}

export function resolveFactoryQuotaConfig(
  options?: FactoryPipelineOptions
): FactoryQuotaConfig {
  const env = options?.env ?? options?.providerOptions?.env ?? process.env;
  return {
    dailyJobsPerUser: parseQuotaLimit(
      env.ARCHVERSE_DAILY_FACTORY_JOBS_PER_USER,
      DEFAULT_DAILY_FACTORY_JOBS_PER_USER
    ),
    maxConcurrentJobs: parseQuotaLimit(
      env.ARCHVERSE_MAX_CONCURRENT_FACTORY_JOBS,
      DEFAULT_MAX_CONCURRENT_FACTORY_JOBS
    ),
    dailyTokenBudget: parseQuotaLimit(env.ARCHVERSE_DAILY_FACTORY_TOKENS, null),
  };
}

function compute24hWindowStartIso(nowIso?: string): string {
  const parsed = nowIso ? Date.parse(nowIso) : Date.now();
  const effectiveNowMs = Number.isFinite(parsed) ? parsed : Date.now();
  return new Date(effectiveNowMs - 24 * 60 * 60 * 1000).toISOString();
}

async function assertDailyTokenBudget(
  actorId: string,
  sinceIso: string,
  dailyTokenBudget: number | null,
  options?: FactoryPipelineOptions
): Promise<void> {
  if (dailyTokenBudget === null) {
    return;
  }
  const usedTokens = await sumUserFactoryTokensSince(actorId, sinceIso, options);
  if (usedTokens >= dailyTokenBudget) {
    recordRateLimitHit({
      scope: "factory_token_budget",
      route: "/api/factory/jobs",
    });
    logWarn("factory.quota.daily_tokens_exceeded", {
      actorId,
      usedTokens,
      limit: dailyTokenBudget,
    });
    throw new ServiceError(
      `Daily factory token budget exceeded (${usedTokens}/${dailyTokenBudget} tokens used in the last 24 hours).`,
      429,
      "FACTORY_QUOTA_EXCEEDED"
    );
  }
}

async function assertFactoryConcurrencyLimit(
  actorId: string,
  maxConcurrentJobs: number | null,
  options?: FactoryPipelineOptions
): Promise<void> {
  if (maxConcurrentJobs === null) {
    return;
  }
  const activeCount = await countActiveFactoryJobs(options);
  if (activeCount >= maxConcurrentJobs) {
    recordRateLimitHit({
      scope: "factory_concurrency",
      route: "/api/factory/jobs",
    });
    logWarn("factory.quota.concurrency_exceeded", {
      actorId,
      activeCount,
      limit: maxConcurrentJobs,
    });
    throw new ServiceError(
      `Active factory concurrency limit reached (${activeCount}/${maxConcurrentJobs} active jobs). Retry after an active job finishes.`,
      429,
      "FACTORY_CONCURRENCY_LIMIT"
    );
  }
}

async function assertFactoryCreationQuotas(
  actorId: string,
  checkConcurrency: boolean,
  options?: FactoryPipelineOptions
): Promise<void> {
  const quotas = resolveFactoryQuotaConfig(options);
  const sinceIso = compute24hWindowStartIso(options?.nowIso);

  if (quotas.dailyJobsPerUser !== null) {
    const createdCount = await countFactoryJobsByOwnerSince(
      actorId,
      sinceIso,
      options
    );
    if (createdCount >= quotas.dailyJobsPerUser) {
      recordRateLimitHit({
        scope: "factory_daily_jobs",
        route: "/api/factory/jobs",
      });
      logWarn("factory.quota.daily_jobs_exceeded", {
        actorId,
        createdCount,
        limit: quotas.dailyJobsPerUser,
      });
      throw new ServiceError(
        `Daily factory job quota exceeded (${createdCount}/${quotas.dailyJobsPerUser} jobs created in the last 24 hours).`,
        429,
        "FACTORY_QUOTA_EXCEEDED"
      );
    }
  }

  await assertDailyTokenBudget(actorId, sinceIso, quotas.dailyTokenBudget, options);

  if (checkConcurrency) {
    await recoverOrphanedFactoryJobsOnce(options);
    await assertFactoryConcurrencyLimit(actorId, quotas.maxConcurrentJobs, options);
  }
}

async function assertFactoryExecutionQuotas(
  actorId: string,
  options?: FactoryPipelineOptions
): Promise<void> {
  const quotas = resolveFactoryQuotaConfig(options);
  const sinceIso = compute24hWindowStartIso(options?.nowIso);

  await assertFactoryConcurrencyLimit(actorId, quotas.maxConcurrentJobs, options);

  if (quotas.dailyJobsPerUser !== null) {
    const [executedSince, activeForOwner] = await Promise.all([
      countFactoryJobExecutionsByActorSince(actorId, sinceIso, options),
      countActiveFactoryJobsForOwner(actorId, options),
    ]);
    const executionCount = executedSince + activeForOwner;
    if (executionCount >= quotas.dailyJobsPerUser) {
      recordRateLimitHit({
        scope: "factory_daily_jobs",
        route: "/api/factory/jobs",
      });
      logWarn("factory.quota.daily_executions_exceeded", {
        actorId,
        executionCount,
        limit: quotas.dailyJobsPerUser,
      });
      throw new ServiceError(
        `Daily factory job execution limit exceeded (${executionCount}/${quotas.dailyJobsPerUser} executions in the last 24 hours).`,
        429,
        "FACTORY_QUOTA_EXCEEDED"
      );
    }
  }

  await assertDailyTokenBudget(actorId, sinceIso, quotas.dailyTokenBudget, options);
}

/**
 * Creates a new queued AI content factory job with 11 pending stages,
 * enforcing idempotency per `(ownerLearnerId, idempotencyKey)` and quotas.
 */
export async function createFactoryJob(
  actor: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): Promise<CreateFactoryJobResult> {
  assertStudioActor(actor);

  const parsedInput = CreateJobInputSchema.parse(input);
  const parsedBrief = ContentBriefSchema.parse(parsedInput.brief);

  const provider =
    options?.providerOverride ??
    resolveModelProvider(parsedBrief.preferredProvider, options?.providerOptions);
  const modelId = parsedBrief.preferredModel?.trim() || provider.defaultModel;
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const jobId = `job_${randomUUID()}`;

  const adapter = getDatabaseAdapter(options);
  return adapter.transaction(async () => {
    if (parsedInput.idempotencyKey) {
      const existing = await findFactoryJobByIdempotencyKey(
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

    await assertFactoryCreationQuotas(
      actor.id,
      Boolean(parsedInput.autoRun),
      options
    );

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

    await insertFactoryJob(job, options);
    await insertFactoryAuditLog(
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

    return {
      job,
      deduplicated: false,
    };
  });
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

const ABORT_CONTROLLERS_KEY = Symbol.for("archverse.factory.abortControllers");

type GlobalWithAbortControllers = typeof globalThis & {
  [ABORT_CONTROLLERS_KEY]?: Map<string, AbortController>;
};

function getAbortControllersMap(): Map<string, AbortController> {
  const globalObj = globalThis as GlobalWithAbortControllers;
  if (!globalObj[ABORT_CONTROLLERS_KEY]) {
    globalObj[ABORT_CONTROLLERS_KEY] = new Map<string, AbortController>();
  }
  return globalObj[ABORT_CONTROLLERS_KEY];
}

async function runWithStageTimeout<T>(
  stageId: GenerationStageId,
  timeoutMs: number,
  jobSignal: AbortSignal | undefined,
  fn: (stageSignal: AbortSignal) => Promise<T>
): Promise<T> {
  const stageController = new AbortController();
  const onJobAbort = () => stageController.abort();
  if (jobSignal) {
    if (jobSignal.aborted) {
      stageController.abort();
    } else {
      jobSignal.addEventListener("abort", onJobAbort, { once: true });
    }
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    try {
      return await fn(stageController.signal);
    } finally {
      jobSignal?.removeEventListener("abort", onJobAbort);
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(stageController.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          stageController.abort();
          reject(
            new ProviderError(
              `Stage "${stageId}" timed out after ${timeoutMs}ms.`,
              504,
              "STAGE_TIMEOUT",
              true
            )
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    jobSignal?.removeEventListener("abort", onJobAbort);
  }
}

interface RunPipelineStagesParams {
  readonly job: GenerationJobRecord;
  readonly actor: LearnerProfileDTO;
  readonly stagesToRun: ReadonlySet<GenerationStageId>;
  readonly initialStages: StageExecutionRecord[];
  readonly initialBundle: Partial<GeneratedContentBundle>;
  readonly initialUsage?: UsageMetadata;
  readonly providerId: AIProviderId;
  readonly modelId: string;
  readonly provider: ContentModelProvider;
  readonly versionNumber: number;
  readonly retryCount: number;
  readonly options?: FactoryPipelineOptions;
  readonly auditAction: "job.executed" | "job.stages_regenerated";
  readonly workerId?: string;
  readonly leaseDurationMs?: number;
  readonly onHeartbeat?: () => Promise<void>;
}

async function emitPipelineHeartbeat(
  params: RunPipelineStagesParams
): Promise<void> {
  if (params.onHeartbeat) {
    await params.onHeartbeat();
    return;
  }
  if (params.workerId) {
    await renewFactoryJobLease(
      params.job.id,
      params.workerId,
      params.leaseDurationMs ?? 60_000,
      params.options
    );
  }
}

async function runPipelineStages(
  params: RunPipelineStagesParams
): Promise<ExecuteFactoryJobResult> {
  const { job, actor, stagesToRun, provider, providerId, modelId, options } =
    params;
  const pipelineStartedMs = Date.now();
  const stageTimeoutMs =
    options?.stageTimeoutMs ?? DEFAULT_FACTORY_STAGE_TIMEOUT_MS;
  let stages = [...params.initialStages];
  let workingBundle: Partial<GeneratedContentBundle> = {
    ...params.initialBundle,
  };
  let totalUsage: UsageMetadata = params.initialUsage?.available
    ? params.initialUsage
    : {
        available: false,
        note:
          providerId === "mock"
            ? "Deterministic offline mock provider (0 API cost)."
            : "No usage metadata recorded yet.",
      };
  let validationReport: ValidationReport | null = null;
  let assembledBundle: GeneratedContentBundle | null = null;
  let activeStageId: GenerationStageId = job.currentStage;

  const jobController = new AbortController();
  getAbortControllersMap().set(job.id, jobController);

  try {
    for (const stageId of GENERATION_STAGE_ORDER) {
      // Respect external cancellation between stages without corrupting prior versions.
      const freshJob = await getFactoryJobById(job.id, options);
      if (freshJob?.status === "cancelled") {
        throw new ServiceError(
          "Job execution halted because the job was cancelled.",
          409,
          "JOB_CANCELLED"
        );
      }

      await emitPipelineHeartbeat(params);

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
        await updateFactoryJobState(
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
      await updateFactoryJobState(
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
        await updateFactoryJobState(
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
        await updateFactoryJobState(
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

      const stageResult = await runWithStageTimeout(
        stageId,
        stageTimeoutMs,
        jobController.signal,
        (stageSignal) =>
          generateStageArtifacts(stageId, {
            jobId: job.id,
            versionNumber: params.versionNumber,
            brief: job.brief,
            providerId,
            modelId,
            nowIso: stageStartIso,
            existingBundle: workingBundle,
            providerOverride: provider,
            signal: stageSignal,
          })
      );

      // Guard against writing stage results after cancellation while LLM call was in flight.
      const postStageJob = await getFactoryJobById(job.id, options);
      if (postStageJob?.status === "cancelled" || jobController.signal.aborted) {
        throw new ServiceError(
          "Job execution halted because the job was cancelled.",
          409,
          "JOB_CANCELLED"
        );
      }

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
      await updateFactoryJobState(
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

    const adapter = getDatabaseAdapter(options);
    const updatedJob = await adapter.transaction(async () => {
      await insertFactoryVersion(newVersion, options);
      const nextJob = await updateFactoryJobState(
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
          workerId: null,
          leaseExpiresAtIso: null,
          heartbeatAtIso: null,
          nextRetryAtIso: null,
          updatedAtIso: finishedIso,
        },
        options
      );
      await insertFactoryAuditLog(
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

    const totalDurationMs = Math.max(0, Date.now() - pipelineStartedMs);
    recordFactoryJobOutcome({
      status: "awaiting-review",
      providerId,
      durationMs: totalDurationMs,
    });
    logInfo("factory.job.completed", {
      jobId: job.id,
      providerId,
      modelId,
      versionNumber: newVersion.versionNumber,
      durationMs: totalDurationMs,
    });

    return {
      job: updatedJob,
      version: newVersion,
      validationReport,
    };
  } catch (error) {
    const totalDurationMs = Math.max(0, Date.now() - pipelineStartedMs);
    const failedIso = options?.nowIso ?? new Date().toISOString();
    const rawMessage =
      error instanceof Error ? error.message : "Pipeline execution failed.";
    const safeMessage = redactSensitiveString(rawMessage).slice(0, 600);
    const errorCode =
      error instanceof ProviderError || error instanceof ServiceError
        ? error.code
        : "PIPELINE_FAILED";

    const currentJob = await getFactoryJobById(job.id, options);
    if (currentJob && currentJob.status === "cancelled") {
      recordFactoryJobOutcome({
        status: "cancelled",
        providerId,
        durationMs: totalDurationMs,
      });
    } else if (currentJob) {
      const failedStages = updateStageInList(stages, activeStageId, (prev) => ({
        ...prev,
        status: "failed",
        completedAtIso: failedIso,
        errorMessage: safeMessage.slice(0, 500),
      }));

      // Preserve any existing activeVersionId so prior valid versions are never corrupted.
      await updateFactoryJobState(
        job.id,
        {
          status: "failed",
          currentStage: activeStageId,
          stages: failedStages,
          retryCount: params.retryCount,
          errorMessage: safeMessage,
          usage: totalUsage,
          workerId: null,
          leaseExpiresAtIso: null,
          heartbeatAtIso: null,
          updatedAtIso: failedIso,
        },
        options
      );

      await insertFactoryAuditLog(
        {
          id: `audit_${randomUUID()}`,
          actorLearnerId: actor.id,
          action: "job.failed",
          jobId: job.id,
          versionId: currentJob.activeVersionId,
          details: {
            stageId: activeStageId,
            errorCode,
            error: safeMessage.slice(0, 300),
          },
          createdAtIso: failedIso,
        },
        options
      );

      recordFactoryJobOutcome({
        status: "failed",
        providerId,
        durationMs: totalDurationMs,
      });
      logError("factory.job.failed", {
        jobId: job.id,
        providerId,
        modelId,
        stageId: activeStageId,
        errorCode,
        errorMessage: safeMessage,
        durationMs: totalDurationMs,
      });
    }

    throw error;
  } finally {
    const controllers = getAbortControllersMap();
    if (controllers.get(job.id) === jobController) {
      controllers.delete(job.id);
    }
  }
}

const BACKGROUND_TASKS_KEY = Symbol.for("archverse.factory.backgroundTasks");

type GlobalWithBackgroundTasks = typeof globalThis & {
  [BACKGROUND_TASKS_KEY]?: Map<string, Promise<void>>;
};

function getBackgroundTasksMap(): Map<string, Promise<void>> {
  const globalObj = globalThis as GlobalWithBackgroundTasks;
  if (!globalObj[BACKGROUND_TASKS_KEY]) {
    globalObj[BACKGROUND_TASKS_KEY] = new Map<string, Promise<void>>();
  }
  return globalObj[BACKGROUND_TASKS_KEY];
}

/**
 * Waits for a specific background factory job (if currently active) to settle.
 */
export async function waitForBackgroundFactoryJob(jobId: string): Promise<void> {
  const pending = getBackgroundTasksMap().get(jobId);
  if (pending) {
    await pending;
  }
}

/**
 * Waits for all active background factory jobs in this process to settle.
 */
export async function waitForAllBackgroundFactoryJobs(): Promise<void> {
  const pending = Array.from(getBackgroundTasksMap().values());
  if (pending.length > 0) {
    await Promise.allSettled(pending);
  }
}

function schedulePipelineStagesInBackground(
  stageParams: RunPipelineStagesParams
): GenerationJobRecord {
  const jobId = stageParams.job.id;
  const options = stageParams.options;

  const task = Promise.resolve()
    .then(async () => {
      await runPipelineStages(stageParams);
    })
    .catch(async (error) => {
      // runPipelineStages already transitions the job to 'failed' and emits
      // telemetry; catch here so background errors are isolated and never
      // crash Node.js with an unhandled rejection.
      try {
        const current = await getFactoryJobById(jobId, options);
        if (current && current.status !== "failed" && current.status !== "cancelled") {
          const failedIso = options?.nowIso ?? new Date().toISOString();
          const safeErr = redactSensitiveString(
            error instanceof Error ? error.message : String(error)
          ).slice(0, 600);
          await updateFactoryJobState(
            jobId,
            {
              status: "failed",
              errorMessage: safeErr,
              workerId: null,
              leaseExpiresAtIso: null,
              heartbeatAtIso: null,
              updatedAtIso: failedIso,
            },
            options
          );
          recordFactoryJobOutcome({
            status: "failed",
            providerId: stageParams.providerId,
          });
          logError("factory.job.background_failed", {
            jobId,
            providerId: stageParams.providerId,
            errorMessage: safeErr,
          });
        }
      } catch {
        // Database may already be closed during test teardown; ignore safely.
      }
    })
    .finally(() => {
      const map = getBackgroundTasksMap();
      if (map.get(jobId) === task) {
        map.delete(jobId);
      }
    });

  getBackgroundTasksMap().set(jobId, task);
  return stageParams.job;
}

async function prepareFactoryJobExecution(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<RunPipelineStagesParams> {
  await recoverOrphanedFactoryJobsOnce(options);

  const adapter = getDatabaseAdapter(options);
  return adapter.transaction(async () => {
    const job = await getFactoryJobById(jobId, options);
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

    await assertFactoryExecutionQuotas(actor.id, options);

    const provider =
      options?.providerOverride ??
      resolveModelProvider(job.providerId, options?.providerOptions);
    const modelId = job.modelId || provider.defaultModel;
    const retryCount =
      job.status === "failed" || job.activeVersionId !== undefined
        ? job.retryCount + 1
        : job.retryCount;
    const versionNumber = await getNextVersionNumber(job.id, options);
    const startedIso = options?.nowIso ?? new Date().toISOString();

    const runningJob = await claimFactoryJobRunning(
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
    );
    if (!runningJob) {
      throw new ServiceError(
        `Factory job "${jobId}" cannot start execution in its current state.`,
        409,
        "JOB_ALREADY_RUNNING"
      );
    }

    return {
      job: runningJob,
      actor,
      stagesToRun: new Set(GENERATION_STAGE_ORDER),
      initialStages: [...runningJob.stages],
      initialBundle: {},
      initialUsage: job.usage,
      providerId: provider.id,
      modelId,
      provider,
      versionNumber,
      retryCount,
      options,
      auditAction: "job.executed",
    };
  });
}

/**
 * Queues a job for asynchronous pickup by an external worker process
 * (`executionMode === "worker"`), verifying permissions and quotas first.
 */
export async function queueFactoryJobForWorker(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<GenerationJobRecord> {
  await recoverOrphanedFactoryJobsOnce(options);

  const adapter = getDatabaseAdapter(options);
  return adapter.transaction(async () => {
    const job = await getFactoryJobById(jobId, options);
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

    await assertFactoryExecutionQuotas(actor.id, options);

    const provider =
      options?.providerOverride ??
      resolveModelProvider(job.providerId, options?.providerOptions);
    const modelId = job.modelId || provider.defaultModel;
    const nowIso = options?.nowIso ?? new Date().toISOString();

    const queuedJob = await updateFactoryJobState(
      job.id,
      {
        providerId: provider.id,
        modelId,
        status: "queued",
        currentStage: "brief-analysis",
        stages: createInitialStages(),
        errorMessage: null,
        workerId: null,
        leaseExpiresAtIso: null,
        heartbeatAtIso: null,
        nextRetryAtIso: null,
        updatedAtIso: nowIso,
      },
      options
    );

    await insertFactoryAuditLog(
      {
        id: `audit_${randomUUID()}`,
        actorLearnerId: actor.id,
        action: "job.queued_for_worker",
        jobId: job.id,
        versionId: job.activeVersionId,
        details: {
          previousStatus: job.status,
          providerId: provider.id,
          modelId,
        },
        createdAtIso: nowIso,
      },
      options
    );

    return queuedJob;
  });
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
  const stageParams = await prepareFactoryJobExecution(jobId, actor, options);
  return runPipelineStages(stageParams);
}

/**
 * Validates quotas/permissions, claims the job as `'running'`, schedules the
 * 11-stage pipeline asynchronously in the background, and returns immediately
 * for HTTP `202 Accepted` non-blocking execution.
 */
export async function startFactoryJobInBackground(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<GenerationJobRecord> {
  const stageParams = await prepareFactoryJobExecution(jobId, actor, options);
  return schedulePipelineStagesInBackground(stageParams);
}

/**
 * Executes a job previously claimed by a background worker (e.g. via
 * `claimNextQueuedFactoryJob`) through the 11-stage pipeline with optional
 * stage-boundary lease heartbeats.
 */
export async function executeClaimedFactoryJobForWorker(
  jobId: string,
  options?: FactoryPipelineOptions & {
    readonly workerId?: string;
    readonly leaseDurationMs?: number;
    readonly onHeartbeat?: () => Promise<void>;
  }
): Promise<ExecuteFactoryJobResult> {
  const job = await getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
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
      `Factory job "${jobId}" is already published.`,
      409,
      "JOB_ALREADY_PUBLISHED"
    );
  }
  if (job.status !== "running" && job.status !== "queued") {
    throw new ServiceError(
      `Factory job "${jobId}" cannot be executed by worker in status "${job.status}".`,
      409,
      "JOB_NOT_RUNNABLE"
    );
  }

  const adapter = getDatabaseAdapter(options);
  const ownerRow = await adapter.queryOne<{
    readonly id: string;
    readonly kind: "anonymous" | "account";
    readonly email: string | null;
    readonly display_name: string;
    readonly role: string | null;
  }>(
    `SELECT id, kind, email, display_name, COALESCE(role, 'learner') as role
     FROM learners
     WHERE id = ?`,
    [job.ownerLearnerId]
  );

  const actor: LearnerProfileDTO = ownerRow
    ? {
        id: ownerRow.id,
        kind: ownerRow.kind,
        displayName: ownerRow.display_name,
        ...(ownerRow.kind === "account" && ownerRow.email
          ? { email: ownerRow.email }
          : {}),
        role:
          ownerRow.role === "author" ||
          ownerRow.role === "reviewer" ||
          ownerRow.role === "admin"
            ? ownerRow.role
            : "learner",
      }
    : {
        id: job.ownerLearnerId,
        kind: "account",
        displayName: "Factory Worker",
        role: "author",
      };

  const staleStageIds = job.stages
    .filter((stage) => stage.status === "stale")
    .map((stage) => stage.stageId);

  let stagesToRun: Set<GenerationStageId>;
  let initialStages: StageExecutionRecord[];
  let initialBundle: Partial<GeneratedContentBundle>;
  let auditAction: "job.executed" | "job.stages_regenerated";
  let retryCount: number;

  if (staleStageIds.length > 0) {
    const baseVersion =
      (job.activeVersionId
        ? await getFactoryVersionById(job.activeVersionId, options)
        : null) ?? (await getLatestFactoryVersionForJob(job.id, options));
    if (!baseVersion) {
      throw new ServiceError(
        `Factory job "${jobId}" has stale stages but no existing version to regenerate.`,
        409,
        "NO_ACTIVE_VERSION"
      );
    }
    stagesToRun = new Set<GenerationStageId>([
      ...staleStageIds,
      "validation",
      "quality-review",
    ]);
    initialStages = [...job.stages];
    initialBundle = baseVersion.bundle;
    auditAction = "job.stages_regenerated";
    retryCount = job.retryCount + 1;
  } else {
    stagesToRun = new Set(GENERATION_STAGE_ORDER);
    initialStages = createInitialStages();
    initialBundle = {};
    auditAction = "job.executed";
    retryCount =
      job.activeVersionId !== undefined ? job.retryCount + 1 : job.retryCount;
  }

  const provider =
    options?.providerOverride ??
    resolveModelProvider(job.providerId, options?.providerOptions);
  const modelId = job.modelId || provider.defaultModel;
  const versionNumber = await getNextVersionNumber(job.id, options);

  let activeJob = job;
  if (job.status === "queued") {
    const startedIso = options?.nowIso ?? new Date().toISOString();
    const leaseDurationMs = options?.leaseDurationMs ?? 60_000;
    const leaseExpiresAtIso = options?.workerId
      ? new Date(Date.parse(startedIso) + leaseDurationMs).toISOString()
      : null;
    const claimed = await claimFactoryJobRunning(
      job.id,
      {
        providerId: provider.id,
        modelId,
        currentStage: staleStageIds[0] ?? "brief-analysis",
        stages: initialStages,
        retryCount,
        errorMessage: null,
        workerId: options?.workerId ?? null,
        leaseExpiresAtIso,
        heartbeatAtIso: options?.workerId ? startedIso : null,
        updatedAtIso: startedIso,
        disallowedStatuses: ["running", "validating", "cancelled", "published"],
      },
      options
    );
    if (!claimed) {
      throw new ServiceError(
        `Factory job "${jobId}" cannot start worker execution in its current state.`,
        409,
        "JOB_ALREADY_RUNNING"
      );
    }
    activeJob = claimed;
  }

  return runPipelineStages({
    job: activeJob,
    actor,
    stagesToRun,
    initialStages,
    initialBundle,
    initialUsage: activeJob.usage,
    providerId: provider.id,
    modelId,
    provider,
    versionNumber,
    retryCount,
    options,
    auditAction,
    workerId: options?.workerId,
    leaseDurationMs: options?.leaseDurationMs,
    onHeartbeat: options?.onHeartbeat,
  });
}

async function prepareFactoryStageRegeneration(
  jobId: string,
  actor: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): Promise<RunPipelineStagesParams> {
  await recoverOrphanedFactoryJobsOnce(options);

  const parsed = RegenerateStagesInputSchema.parse(input);
  const adapter = getDatabaseAdapter(options);

  return adapter.transaction(async () => {
    const job = await getFactoryJobById(jobId, options);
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

    const baseVersion =
      (job.activeVersionId
        ? await getFactoryVersionById(job.activeVersionId, options)
        : null) ?? (await getLatestFactoryVersionForJob(job.id, options));

    if (!baseVersion) {
      throw new ServiceError(
        `Factory job "${jobId}" has no existing version to partially regenerate. Run the job first.`,
        409,
        "NO_ACTIVE_VERSION"
      );
    }

    await assertFactoryExecutionQuotas(actor.id, options);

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
    const versionNumber = await getNextVersionNumber(job.id, options);
    const startedIso = options?.nowIso ?? new Date().toISOString();

    const runningJob = await claimFactoryJobRunning(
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
    );
    if (!runningJob) {
      throw new ServiceError(
        `Factory job "${jobId}" cannot regenerate stages while running or cancelled.`,
        409,
        "JOB_ALREADY_RUNNING"
      );
    }

    return {
      job: runningJob,
      actor,
      stagesToRun,
      initialStages: staleStages,
      initialBundle: baseVersion.bundle,
      initialUsage: job.usage,
      providerId: provider.id,
      modelId,
      provider,
      versionNumber,
      retryCount,
      options,
      auditAction: "job.stages_regenerated",
    };
  });
}

/**
 * Marks target stages as `'stale'` and queues the job in `'queued'` status so
 * an external worker picks up the partial regeneration cleanly.
 */
export async function queueFactoryRegenerationForWorker(
  jobId: string,
  actor: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): Promise<GenerationJobRecord> {
  await recoverOrphanedFactoryJobsOnce(options);

  const parsed = RegenerateStagesInputSchema.parse(input);
  const adapter = getDatabaseAdapter(options);

  return adapter.transaction(async () => {
    const job = await getFactoryJobById(jobId, options);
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

    const baseVersion =
      (job.activeVersionId
        ? await getFactoryVersionById(job.activeVersionId, options)
        : null) ?? (await getLatestFactoryVersionForJob(job.id, options));

    if (!baseVersion) {
      throw new ServiceError(
        `Factory job "${jobId}" has no existing version to partially regenerate. Run the job first.`,
        409,
        "NO_ACTIVE_VERSION"
      );
    }

    await assertFactoryExecutionQuotas(actor.id, options);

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

    const nowIso = options?.nowIso ?? new Date().toISOString();
    const queuedJob = await updateFactoryJobState(
      job.id,
      {
        providerId: provider.id,
        modelId,
        status: "queued",
        stages: staleStages,
        errorMessage: null,
        workerId: null,
        leaseExpiresAtIso: null,
        heartbeatAtIso: null,
        nextRetryAtIso: null,
        updatedAtIso: nowIso,
      },
      options
    );

    await insertFactoryAuditLog(
      {
        id: `audit_${randomUUID()}`,
        actorLearnerId: actor.id,
        action: "job.regeneration_queued_for_worker",
        jobId: job.id,
        versionId: baseVersion.id,
        details: {
          stagesRequested: parsed.stages,
          providerId: provider.id,
          modelId,
        },
        createdAtIso: nowIso,
      },
      options
    );

    return queuedJob;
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
  const stageParams = await prepareFactoryStageRegeneration(
    jobId,
    actor,
    input,
    options
  );
  return runPipelineStages(stageParams);
}

/**
 * Claims the job for targeted stage regeneration, schedules execution in the
 * background, and returns immediately for HTTP `202 Accepted` execution.
 */
export async function startFactoryRegenerationInBackground(
  jobId: string,
  actor: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): Promise<GenerationJobRecord> {
  const stageParams = await prepareFactoryStageRegeneration(
    jobId,
    actor,
    input,
    options
  );
  return schedulePipelineStagesInBackground(stageParams);
}

/**
 * Cancels a queued, running, or draft job without disturbing prior immutable
 * versions or published content.
 */
export async function cancelFactoryJob(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<GenerationJobRecord> {
  const job = await getFactoryJobById(jobId, options);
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

  const adapter = getDatabaseAdapter(options);
  const cancelledJob = await adapter.transaction(async () => {
    const updatedJob = await updateFactoryJobState(
      job.id,
      {
        status: "cancelled",
        stages: updatedStages,
        errorMessage: "Cancelled by user.",
        workerId: null,
        leaseExpiresAtIso: null,
        heartbeatAtIso: null,
        nextRetryAtIso: null,
        updatedAtIso: nowIso,
      },
      options
    );
    await insertFactoryAuditLog(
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
  getAbortControllersMap().get(job.id)?.abort();
  return cancelledJob;
}

/**
 * Records a governance review decision (`approved | rejected | changes-requested`).
 * Strictly requires `'reviewer'` or `'admin'` role.
 */
export async function submitReviewDecision(
  jobId: string,
  reviewer: LearnerProfileDTO,
  input: unknown,
  options?: FactoryPipelineOptions
): Promise<SubmitReviewDecisionResult> {
  assertReviewerRole(reviewer);

  const parsed = ReviewDecisionInputSchema.parse(input);
  const job = await getFactoryJobById(jobId, options);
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
      ? await getFactoryVersionById(parsed.versionId, options)
      : job.activeVersionId
        ? await getFactoryVersionById(job.activeVersionId, options)
        : await getLatestFactoryVersionForJob(job.id, options)) ?? null;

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

  const adapter = getDatabaseAdapter(options);
  const updatedJob = await adapter.transaction(async () => {
    await insertReviewDecision(decisionRecord, options);
    const savedJob = await updateFactoryJobState(
      job.id,
      {
        status: nextStatus,
        activeVersionId: targetVersion.id,
        updatedAtIso: nowIso,
      },
      options
    );
    await insertFactoryAuditLog(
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
export async function publishApprovedVersion(
  jobId: string,
  reviewer: LearnerProfileDTO,
  input: unknown = {},
  options?: FactoryPipelineOptions
): Promise<PublishApprovedVersionResult> {
  assertReviewerRole(reviewer);

  const parsed = PublishVersionInputSchema.parse(input ?? {});
  const job = await getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }

  const targetVersion =
    (parsed.versionId
      ? await getFactoryVersionById(parsed.versionId, options)
      : job.activeVersionId
        ? await getFactoryVersionById(job.activeVersionId, options)
        : await getLatestFactoryVersionForJob(job.id, options)) ?? null;

  if (!targetVersion || targetVersion.jobId !== job.id) {
    throw new ServiceError(
      "Target content version not found for publication.",
      404,
      "VERSION_NOT_FOUND"
    );
  }

  const latestDecision = await getLatestReviewDecisionForVersion(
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

  const adapter = getDatabaseAdapter(options);
  const updatedJob = await adapter.transaction(async () => {
    await markActivePublicationsForLessonRolledBack(
      targetLessonId,
      nowIso,
      undefined,
      options
    );
    await insertPublishedContent(publication, options);
    const nextJob = await updateFactoryJobState(
      job.id,
      {
        status: "published",
        activeVersionId: targetVersion.id,
        updatedAtIso: nowIso,
      },
      options
    );
    await insertFactoryAuditLog(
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
export async function rollbackPublishedVersion(
  publishedId: string,
  reviewer: LearnerProfileDTO,
  options?: FactoryPipelineOptions & { readonly promoteVersionId?: string }
): Promise<RollbackPublishedVersionResult> {
  assertReviewerRole(reviewer);

  const publication = await getPublishedContentById(publishedId, options);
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

  const job = await getFactoryJobById(publication.jobId, options);
  if (!job) {
    throw new ServiceError(
      `Parent factory job "${publication.jobId}" not found.`,
      404,
      "JOB_NOT_FOUND"
    );
  }

  let promotedVersion: ContentVersionRecord | null = null;
  if (options?.promoteVersionId) {
    const candidate = await getFactoryVersionById(
      options.promoteVersionId,
      options
    );
    if (!candidate || candidate.jobId !== job.id) {
      throw new ServiceError(
        `Promotion version "${options.promoteVersionId}" not found for job "${job.id}".`,
        404,
        "VERSION_NOT_FOUND"
      );
    }
    const candidateDecision = await getLatestReviewDecisionForVersion(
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
    const promotedLessonId = candidate.bundle.curriculumPlan.curriculumLesson.id;
    if (STATIC_LESSON_IDS.has(promotedLessonId)) {
      throw new ServiceError(
        `Cannot promote version targeting static built-in lesson ID "${promotedLessonId}".`,
        409,
        "STATIC_CATALOG_COLLISION"
      );
    }
    promotedVersion = candidate;
  }

  const nowIso = options?.nowIso ?? new Date().toISOString();
  const adapter = getDatabaseAdapter(options);

  return adapter.transaction(async () => {
    const rolledBack = await markPublishedContentRolledBack(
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
      await markActivePublicationsForLessonRolledBack(
        promotedVersion.bundle.curriculumPlan.curriculumLesson.id,
        nowIso,
        undefined,
        options
      );
      promotedPublication = await insertPublishedContent(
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

    const updatedJob = await updateFactoryJobState(
      job.id,
      {
        status: promotedPublication ? "published" : "approved",
        ...(promotedVersion ? { activeVersionId: promotedVersion.id } : {}),
        updatedAtIso: nowIso,
      },
      options
    );

    await insertFactoryAuditLog(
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
export async function rollbackLatestPublishedForJob(
  jobId: string,
  reviewer: LearnerProfileDTO,
  options?: FactoryPipelineOptions & {
    readonly publishedId?: string;
    readonly promoteVersionId?: string;
  }
): Promise<RollbackPublishedVersionResult> {
  assertReviewerRole(reviewer);

  if (options?.publishedId) {
    const target = await getPublishedContentById(options.publishedId, options);
    if (!target || target.jobId !== jobId) {
      throw new ServiceError(
        `Published content "${options.publishedId}" not found for job "${jobId}".`,
        404,
        "PUBLICATION_NOT_FOUND"
      );
    }
    return rollbackPublishedVersion(target.id, reviewer, options);
  }

  const publications = await listPublishedContentForJob(jobId, options);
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
export async function listFactoryJobsForStudioActor(
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<GenerationJobRecord[]> {
  assertStudioActor(actor);
  return listFactoryJobsForActor(actor, options);
}

/**
 * Retrieves full job inspection details (job + versions + decisions +
 * publications + audit logs) after enforcing owner/reviewer scoping.
 */
export async function getFactoryJobDetails(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<JobDetailsBundle> {
  const job = await getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }
  assertCanAccessJob(job, actor);

  const [versions, decisions, publications, auditLogs] = await Promise.all([
    listFactoryVersionsForJob(job.id, options),
    listReviewDecisionsForJob(job.id, options),
    listPublishedContentForJob(job.id, options),
    listFactoryAuditLogsForJob(job.id, options),
  ]);

  const activeVersion =
    (job.activeVersionId
      ? versions.find((v) => v.id === job.activeVersionId) ??
        (await getFactoryVersionById(job.activeVersionId, options))
      : null) ??
    versions[0] ??
    null;

  return {
    job,
    activeVersion,
    versions,
    decisions,
    publications,
    auditLogs,
  };
}

/**
 * Lists all immutable versions for a job after enforcing owner/reviewer scoping.
 */
export async function listFactoryVersionsForStudioActor(
  jobId: string,
  actor: LearnerProfileDTO,
  options?: FactoryPipelineOptions
): Promise<ContentVersionRecord[]> {
  const job = await getFactoryJobById(jobId, options);
  if (!job) {
    throw new ServiceError(`Factory job "${jobId}" not found.`, 404, "JOB_NOT_FOUND");
  }
  assertCanAccessJob(job, actor);
  return listFactoryVersionsForJob(job.id, options);
}
