import { randomUUID } from "node:crypto";
import type {
  AIProviderId,
  ContentBrief,
  ContentVersionRecord,
  GeneratedContentBundle,
  GenerationJobRecord,
  GenerationJobStatus,
  GenerationStageId,
  LearnerRole,
  PublishedContentRecord,
  ReviewDecisionAction,
  ReviewDecisionRecord,
  StageExecutionRecord,
  UsageMetadata,
  ValidationReport,
} from "@/engine/factory/factoryTypes";
import { getDatabase, withTransaction } from "@/server/learning/db";
import { logWarn, recordFactoryJobOutcome } from "@/server/observability";

export interface FactoryRepositoryOptions {
  readonly dbPath?: string;
}

export interface FactoryAuditLogRecord {
  readonly id: string;
  readonly actorLearnerId: string;
  readonly action: string;
  readonly jobId?: string;
  readonly versionId?: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly createdAtIso: string;
}

export interface ActivePublishedBundleRow {
  readonly publication: PublishedContentRecord;
  readonly version: ContentVersionRecord;
}

interface FactoryJobRow {
  readonly id: string;
  readonly owner_learner_id: string;
  readonly idempotency_key: string | null;
  readonly brief_json: string;
  readonly provider_id: string;
  readonly model_id: string;
  readonly status: string;
  readonly current_stage: string;
  readonly stages_json: string;
  readonly retry_count: number;
  readonly error_message: string | null;
  readonly usage_json: string;
  readonly active_version_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface FactoryVersionRow {
  readonly id: string;
  readonly job_id: string;
  readonly version_number: number;
  readonly bundle_json: string;
  readonly validation_report_json: string;
  readonly bundle_hash: string;
  readonly created_by: string;
  readonly created_at: string;
}

interface FactoryReviewDecisionRow {
  readonly id: string;
  readonly job_id: string;
  readonly version_id: string;
  readonly reviewer_id: string;
  readonly decision: ReviewDecisionAction;
  readonly notes: string;
  readonly created_at: string;
}

interface FactoryPublishedContentRow {
  readonly id: string;
  readonly job_id: string;
  readonly version_id: string;
  readonly slug: string;
  readonly target_path_id: string;
  readonly target_lesson_id: string;
  readonly status: "published" | "rolled-back";
  readonly published_by: string;
  readonly published_at: string;
  readonly rolled_back_at: string | null;
}

interface FactoryAuditLogRow {
  readonly id: string;
  readonly actor_id: string;
  readonly action: string;
  readonly job_id: string | null;
  readonly version_id: string | null;
  readonly details_json: string;
  readonly created_at: string;
}

function parseJsonColumn<T>(raw: string, columnLabel: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(
      `Failed to parse JSON column "${columnLabel}" in SQLite factory table: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

function rowToFactoryJob(row: FactoryJobRow): GenerationJobRecord {
  return {
    id: row.id,
    ownerLearnerId: row.owner_learner_id,
    ...(row.idempotency_key !== null
      ? { idempotencyKey: row.idempotency_key }
      : {}),
    brief: parseJsonColumn<ContentBrief>(row.brief_json, "brief_json"),
    providerId: row.provider_id as AIProviderId,
    modelId: row.model_id,
    status: row.status as GenerationJobStatus,
    currentStage: row.current_stage as GenerationStageId,
    stages: parseJsonColumn<readonly StageExecutionRecord[]>(
      row.stages_json,
      "stages_json"
    ),
    retryCount: Number(row.retry_count),
    ...(row.error_message !== null
      ? { errorMessage: row.error_message }
      : {}),
    usage: parseJsonColumn<UsageMetadata>(row.usage_json, "usage_json"),
    ...(row.active_version_id !== null
      ? { activeVersionId: row.active_version_id }
      : {}),
    createdAtIso: row.created_at,
    updatedAtIso: row.updated_at,
  };
}

function rowToFactoryVersion(row: FactoryVersionRow): ContentVersionRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    versionNumber: Number(row.version_number),
    bundle: parseJsonColumn<GeneratedContentBundle>(
      row.bundle_json,
      "bundle_json"
    ),
    validationReport: parseJsonColumn<ValidationReport>(
      row.validation_report_json,
      "validation_report_json"
    ),
    bundleHash: row.bundle_hash,
    createdByLearnerId: row.created_by,
    createdAtIso: row.created_at,
  };
}

function rowToReviewDecision(
  row: FactoryReviewDecisionRow
): ReviewDecisionRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    versionId: row.version_id,
    reviewerLearnerId: row.reviewer_id,
    decision: row.decision,
    notes: row.notes,
    createdAtIso: row.created_at,
  };
}

function rowToPublishedContent(
  row: FactoryPublishedContentRow
): PublishedContentRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    versionId: row.version_id,
    slug: row.slug,
    targetPathId: row.target_path_id,
    targetLessonId: row.target_lesson_id,
    status: row.status,
    publishedByLearnerId: row.published_by,
    publishedAtIso: row.published_at,
    ...(row.rolled_back_at !== null
      ? { rolledBackAtIso: row.rolled_back_at }
      : {}),
  };
}

function rowToAuditLog(row: FactoryAuditLogRow): FactoryAuditLogRecord {
  return {
    id: row.id,
    actorLearnerId: row.actor_id,
    action: row.action,
    ...(row.job_id !== null ? { jobId: row.job_id } : {}),
    ...(row.version_id !== null ? { versionId: row.version_id } : {}),
    details: parseJsonColumn<Record<string, unknown>>(
      row.details_json,
      "details_json"
    ),
    createdAtIso: row.created_at,
  };
}

export function canAccessAllFactoryJobs(role: LearnerRole): boolean {
  return role === "reviewer" || role === "admin";
}

export function insertFactoryJob(
  job: GenerationJobRecord,
  options?: FactoryRepositoryOptions
): GenerationJobRecord {
  const db = getDatabase(options?.dbPath);
  db.prepare(
    `INSERT INTO factory_jobs (
       id, owner_learner_id, idempotency_key, brief_json,
       provider_id, model_id, status, current_stage, stages_json,
       retry_count, error_message, usage_json, active_version_id,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    job.id,
    job.ownerLearnerId,
    job.idempotencyKey ?? null,
    JSON.stringify(job.brief),
    job.providerId,
    job.modelId,
    job.status,
    job.currentStage,
    JSON.stringify(job.stages),
    job.retryCount,
    job.errorMessage ?? null,
    JSON.stringify(job.usage),
    job.activeVersionId ?? null,
    job.createdAtIso,
    job.updatedAtIso
  );

  return job;
}

export function getFactoryJobById(
  jobId: string,
  options?: FactoryRepositoryOptions
): GenerationJobRecord | null {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT id, owner_learner_id, idempotency_key, brief_json,
              provider_id, model_id, status, current_stage, stages_json,
              retry_count, error_message, usage_json, active_version_id,
              created_at, updated_at
       FROM factory_jobs
       WHERE id = ?`
    )
    .get(jobId) as FactoryJobRow | undefined;

  return row ? rowToFactoryJob(row) : null;
}

export function findFactoryJobByIdempotencyKey(
  ownerLearnerId: string,
  idempotencyKey: string,
  options?: FactoryRepositoryOptions
): GenerationJobRecord | null {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT id, owner_learner_id, idempotency_key, brief_json,
              provider_id, model_id, status, current_stage, stages_json,
              retry_count, error_message, usage_json, active_version_id,
              created_at, updated_at
       FROM factory_jobs
       WHERE owner_learner_id = ? AND idempotency_key = ?`
    )
    .get(ownerLearnerId, idempotencyKey) as FactoryJobRow | undefined;

  return row ? rowToFactoryJob(row) : null;
}

export function listFactoryJobsForOwner(
  ownerLearnerId: string,
  options?: FactoryRepositoryOptions
): GenerationJobRecord[] {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT id, owner_learner_id, idempotency_key, brief_json,
              provider_id, model_id, status, current_stage, stages_json,
              retry_count, error_message, usage_json, active_version_id,
              created_at, updated_at
       FROM factory_jobs
       WHERE owner_learner_id = ?
       ORDER BY updated_at DESC, created_at DESC`
    )
    .all(ownerLearnerId) as unknown as FactoryJobRow[];

  return rows.map(rowToFactoryJob);
}

export function listAllFactoryJobs(
  options?: FactoryRepositoryOptions
): GenerationJobRecord[] {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT id, owner_learner_id, idempotency_key, brief_json,
              provider_id, model_id, status, current_stage, stages_json,
              retry_count, error_message, usage_json, active_version_id,
              created_at, updated_at
       FROM factory_jobs
       ORDER BY updated_at DESC, created_at DESC`
    )
    .all() as unknown as FactoryJobRow[];

  return rows.map(rowToFactoryJob);
}

export function listFactoryJobsForActor(
  actor: { readonly id: string; readonly role: LearnerRole },
  options?: FactoryRepositoryOptions
): GenerationJobRecord[] {
  recoverOrphanedFactoryJobsOnce(options);
  return canAccessAllFactoryJobs(actor.role)
    ? listAllFactoryJobs(options)
    : listFactoryJobsForOwner(actor.id, options);
}

export interface UpdateFactoryJobPatch {
  readonly providerId?: AIProviderId;
  readonly modelId?: string;
  readonly status?: GenerationJobStatus;
  readonly currentStage?: GenerationStageId;
  readonly stages?: readonly StageExecutionRecord[];
  readonly retryCount?: number;
  readonly errorMessage?: string | null;
  readonly usage?: UsageMetadata;
  readonly activeVersionId?: string | null;
  readonly updatedAtIso: string;
}

export function claimFactoryJobRunning(
  jobId: string,
  patch: UpdateFactoryJobPatch & {
    readonly disallowedStatuses: readonly GenerationJobStatus[];
  },
  options?: FactoryRepositoryOptions
): GenerationJobRecord | null {
  const db = getDatabase(options?.dbPath);
  const existing = getFactoryJobById(jobId, options);
  if (!existing || patch.disallowedStatuses.includes(existing.status)) {
    return null;
  }

  const nextProviderId = patch.providerId ?? existing.providerId;
  const nextModelId = patch.modelId ?? existing.modelId;
  const nextCurrentStage = patch.currentStage ?? existing.currentStage;
  const nextStages = patch.stages ?? existing.stages;
  const nextRetryCount = patch.retryCount ?? existing.retryCount;
  const nextErrorMessage =
    patch.errorMessage !== undefined
      ? patch.errorMessage
      : (existing.errorMessage ?? null);
  const nextUsage = patch.usage ?? existing.usage;
  const nextActiveVersionId =
    patch.activeVersionId !== undefined
      ? patch.activeVersionId
      : (existing.activeVersionId ?? null);

  const placeholders = patch.disallowedStatuses.map(() => "?").join(", ");
  const result = db
    .prepare(
      `UPDATE factory_jobs
       SET provider_id = ?,
           model_id = ?,
           status = 'running',
           current_stage = ?,
           stages_json = ?,
           retry_count = ?,
           error_message = ?,
           usage_json = ?,
           active_version_id = ?,
           updated_at = ?
       WHERE id = ? AND status NOT IN (${placeholders})`
    )
    .run(
      nextProviderId,
      nextModelId,
      nextCurrentStage,
      JSON.stringify(nextStages),
      nextRetryCount,
      nextErrorMessage,
      JSON.stringify(nextUsage),
      nextActiveVersionId,
      patch.updatedAtIso,
      jobId,
      ...patch.disallowedStatuses
    );

  if (result.changes !== 1) {
    return null;
  }

  return getFactoryJobById(jobId, options);
}

export function updateFactoryJobState(
  jobId: string,
  patch: UpdateFactoryJobPatch,
  options?: FactoryRepositoryOptions
): GenerationJobRecord {
  const db = getDatabase(options?.dbPath);
  const existing = getFactoryJobById(jobId, options);
  if (!existing) {
    throw new Error(`Factory job "${jobId}" not found.`);
  }

  const nextProviderId = patch.providerId ?? existing.providerId;
  const nextModelId = patch.modelId ?? existing.modelId;
  const nextStatus = patch.status ?? existing.status;
  const nextCurrentStage = patch.currentStage ?? existing.currentStage;
  const nextStages = patch.stages ?? existing.stages;
  const nextRetryCount = patch.retryCount ?? existing.retryCount;
  const nextErrorMessage =
    patch.errorMessage !== undefined
      ? patch.errorMessage
      : (existing.errorMessage ?? null);
  const nextUsage = patch.usage ?? existing.usage;
  const nextActiveVersionId =
    patch.activeVersionId !== undefined
      ? patch.activeVersionId
      : (existing.activeVersionId ?? null);

  db.prepare(
    `UPDATE factory_jobs
     SET provider_id = ?,
         model_id = ?,
         status = ?,
         current_stage = ?,
         stages_json = ?,
         retry_count = ?,
         error_message = ?,
         usage_json = ?,
         active_version_id = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    nextProviderId,
    nextModelId,
    nextStatus,
    nextCurrentStage,
    JSON.stringify(nextStages),
    nextRetryCount,
    nextErrorMessage,
    JSON.stringify(nextUsage),
    nextActiveVersionId,
    patch.updatedAtIso,
    jobId
  );

  const updated = getFactoryJobById(jobId, options);
  if (!updated) {
    throw new Error(`Factory job "${jobId}" disappeared after update.`);
  }
  return updated;
}

export function getNextVersionNumber(
  jobId: string,
  options?: FactoryRepositoryOptions
): number {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT COALESCE(MAX(version_number), 0) as max_version
       FROM factory_versions
       WHERE job_id = ?`
    )
    .get(jobId) as { max_version: number } | undefined;

  return Number(row?.max_version ?? 0) + 1;
}

/**
 * Persists an immutable content version snapshot. Existing versions are never
 * overwritten or deleted in place.
 */
export function insertFactoryVersion(
  version: ContentVersionRecord,
  options?: FactoryRepositoryOptions
): ContentVersionRecord {
  const db = getDatabase(options?.dbPath);
  db.prepare(
    `INSERT INTO factory_versions (
       id, job_id, version_number, bundle_json, validation_report_json,
       bundle_hash, created_by, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    version.id,
    version.jobId,
    version.versionNumber,
    JSON.stringify(version.bundle),
    JSON.stringify(version.validationReport),
    version.bundleHash,
    version.createdByLearnerId,
    version.createdAtIso
  );
  return version;
}

export function getFactoryVersionById(
  versionId: string,
  options?: FactoryRepositoryOptions
): ContentVersionRecord | null {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT id, job_id, version_number, bundle_json, validation_report_json,
              bundle_hash, created_by, created_at
       FROM factory_versions
       WHERE id = ?`
    )
    .get(versionId) as FactoryVersionRow | undefined;

  return row ? rowToFactoryVersion(row) : null;
}

export function getLatestFactoryVersionForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): ContentVersionRecord | null {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT id, job_id, version_number, bundle_json, validation_report_json,
              bundle_hash, created_by, created_at
       FROM factory_versions
       WHERE job_id = ?
       ORDER BY version_number DESC
       LIMIT 1`
    )
    .get(jobId) as FactoryVersionRow | undefined;

  return row ? rowToFactoryVersion(row) : null;
}

export function listFactoryVersionsForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): ContentVersionRecord[] {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT id, job_id, version_number, bundle_json, validation_report_json,
              bundle_hash, created_by, created_at
       FROM factory_versions
       WHERE job_id = ?
       ORDER BY version_number DESC`
    )
    .all(jobId) as unknown as FactoryVersionRow[];

  return rows.map(rowToFactoryVersion);
}

export function insertReviewDecision(
  decision: ReviewDecisionRecord,
  options?: FactoryRepositoryOptions
): ReviewDecisionRecord {
  const db = getDatabase(options?.dbPath);
  db.prepare(
    `INSERT INTO factory_review_decisions (
       id, job_id, version_id, reviewer_id, decision, notes, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    decision.id,
    decision.jobId,
    decision.versionId,
    decision.reviewerLearnerId,
    decision.decision,
    decision.notes,
    decision.createdAtIso
  );
  return decision;
}

export function listReviewDecisionsForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): ReviewDecisionRecord[] {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT id, job_id, version_id, reviewer_id, decision, notes, created_at
       FROM factory_review_decisions
       WHERE job_id = ?
       ORDER BY created_at DESC`
    )
    .all(jobId) as unknown as FactoryReviewDecisionRow[];

  return rows.map(rowToReviewDecision);
}

export function getLatestReviewDecisionForVersion(
  versionId: string,
  options?: FactoryRepositoryOptions
): ReviewDecisionRecord | null {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT id, job_id, version_id, reviewer_id, decision, notes, created_at
       FROM factory_review_decisions
       WHERE version_id = ?
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .get(versionId) as FactoryReviewDecisionRow | undefined;

  return row ? rowToReviewDecision(row) : null;
}

export function insertPublishedContent(
  record: PublishedContentRecord,
  options?: FactoryRepositoryOptions
): PublishedContentRecord {
  const db = getDatabase(options?.dbPath);
  db.prepare(
    `INSERT INTO factory_published_content (
       id, job_id, version_id, slug, target_path_id, target_lesson_id,
       status, published_by, published_at, rolled_back_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.jobId,
    record.versionId,
    record.slug,
    record.targetPathId,
    record.targetLessonId,
    record.status,
    record.publishedByLearnerId,
    record.publishedAtIso,
    record.rolledBackAtIso ?? null
  );
  return record;
}

export function getPublishedContentById(
  publishedId: string,
  options?: FactoryRepositoryOptions
): PublishedContentRecord | null {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT id, job_id, version_id, slug, target_path_id, target_lesson_id,
              status, published_by, published_at, rolled_back_at
       FROM factory_published_content
       WHERE id = ?`
    )
    .get(publishedId) as FactoryPublishedContentRow | undefined;

  return row ? rowToPublishedContent(row) : null;
}

export function listPublishedContentForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): PublishedContentRecord[] {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT id, job_id, version_id, slug, target_path_id, target_lesson_id,
              status, published_by, published_at, rolled_back_at
       FROM factory_published_content
       WHERE job_id = ?
       ORDER BY published_at DESC`
    )
    .all(jobId) as unknown as FactoryPublishedContentRow[];

  return rows.map(rowToPublishedContent);
}

export function markPublishedContentRolledBack(
  publishedId: string,
  rolledBackAtIso: string,
  options?: FactoryRepositoryOptions
): PublishedContentRecord | null {
  const db = getDatabase(options?.dbPath);
  db.prepare(
    `UPDATE factory_published_content
     SET status = 'rolled-back',
         rolled_back_at = ?
     WHERE id = ? AND status = 'published'`
  ).run(rolledBackAtIso, publishedId);

  return getPublishedContentById(publishedId, options);
}

export function markActivePublicationsForLessonRolledBack(
  targetLessonId: string,
  rolledBackAtIso: string,
  excludePublicationId?: string,
  options?: FactoryRepositoryOptions
): number {
  const db = getDatabase(options?.dbPath);
  if (excludePublicationId) {
    const result = db
      .prepare(
        `UPDATE factory_published_content
         SET status = 'rolled-back',
             rolled_back_at = ?
         WHERE target_lesson_id = ?
           AND status = 'published'
           AND id != ?`
      )
      .run(rolledBackAtIso, targetLessonId, excludePublicationId);
    return Number(result.changes);
  }

  const result = db
    .prepare(
      `UPDATE factory_published_content
       SET status = 'rolled-back',
           rolled_back_at = ?
       WHERE target_lesson_id = ?
         AND status = 'published'`
    )
    .run(rolledBackAtIso, targetLessonId);
  return Number(result.changes);
}

export function listActivePublishedContent(
  options?: FactoryRepositoryOptions
): ActivePublishedBundleRow[] {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT
         p.id as p_id,
         p.job_id as p_job_id,
         p.version_id as p_version_id,
         p.slug as p_slug,
         p.target_path_id as p_target_path_id,
         p.target_lesson_id as p_target_lesson_id,
         p.status as p_status,
         p.published_by as p_published_by,
         p.published_at as p_published_at,
         p.rolled_back_at as p_rolled_back_at,
         v.id as v_id,
         v.job_id as v_job_id,
         v.version_number as v_version_number,
         v.bundle_json as v_bundle_json,
         v.validation_report_json as v_validation_report_json,
         v.bundle_hash as v_bundle_hash,
         v.created_by as v_created_by,
         v.created_at as v_created_at
       FROM factory_published_content p
       JOIN factory_versions v ON v.id = p.version_id
       WHERE p.status = 'published'
       ORDER BY p.published_at ASC`
    )
    .all() as Array<{
    p_id: string;
    p_job_id: string;
    p_version_id: string;
    p_slug: string;
    p_target_path_id: string;
    p_target_lesson_id: string;
    p_status: "published" | "rolled-back";
    p_published_by: string;
    p_published_at: string;
    p_rolled_back_at: string | null;
    v_id: string;
    v_job_id: string;
    v_version_number: number;
    v_bundle_json: string;
    v_validation_report_json: string;
    v_bundle_hash: string;
    v_created_by: string;
    v_created_at: string;
  }>;

  return rows.map((row) => ({
    publication: rowToPublishedContent({
      id: row.p_id,
      job_id: row.p_job_id,
      version_id: row.p_version_id,
      slug: row.p_slug,
      target_path_id: row.p_target_path_id,
      target_lesson_id: row.p_target_lesson_id,
      status: row.p_status,
      published_by: row.p_published_by,
      published_at: row.p_published_at,
      rolled_back_at: row.p_rolled_back_at,
    }),
    version: rowToFactoryVersion({
      id: row.v_id,
      job_id: row.v_job_id,
      version_number: row.v_version_number,
      bundle_json: row.v_bundle_json,
      validation_report_json: row.v_validation_report_json,
      bundle_hash: row.v_bundle_hash,
      created_by: row.v_created_by,
      created_at: row.v_created_at,
    }),
  }));
}

export function getActivePublishedContentByLessonId(
  lessonId: string,
  options?: FactoryRepositoryOptions
): ActivePublishedBundleRow | null {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT
         p.id as p_id,
         p.job_id as p_job_id,
         p.version_id as p_version_id,
         p.slug as p_slug,
         p.target_path_id as p_target_path_id,
         p.target_lesson_id as p_target_lesson_id,
         p.status as p_status,
         p.published_by as p_published_by,
         p.published_at as p_published_at,
         p.rolled_back_at as p_rolled_back_at,
         v.id as v_id,
         v.job_id as v_job_id,
         v.version_number as v_version_number,
         v.bundle_json as v_bundle_json,
         v.validation_report_json as v_validation_report_json,
         v.bundle_hash as v_bundle_hash,
         v.created_by as v_created_by,
         v.created_at as v_created_at
       FROM factory_published_content p
       JOIN factory_versions v ON v.id = p.version_id
       WHERE p.target_lesson_id = ? AND p.status = 'published'
       ORDER BY p.published_at DESC
       LIMIT 1`
    )
    .get(lessonId) as
    | {
        p_id: string;
        p_job_id: string;
        p_version_id: string;
        p_slug: string;
        p_target_path_id: string;
        p_target_lesson_id: string;
        p_status: "published" | "rolled-back";
        p_published_by: string;
        p_published_at: string;
        p_rolled_back_at: string | null;
        v_id: string;
        v_job_id: string;
        v_version_number: number;
        v_bundle_json: string;
        v_validation_report_json: string;
        v_bundle_hash: string;
        v_created_by: string;
        v_created_at: string;
      }
    | undefined;

  if (!row) {
    return null;
  }

  return {
    publication: rowToPublishedContent({
      id: row.p_id,
      job_id: row.p_job_id,
      version_id: row.p_version_id,
      slug: row.p_slug,
      target_path_id: row.p_target_path_id,
      target_lesson_id: row.p_target_lesson_id,
      status: row.p_status,
      published_by: row.p_published_by,
      published_at: row.p_published_at,
      rolled_back_at: row.p_rolled_back_at,
    }),
    version: rowToFactoryVersion({
      id: row.v_id,
      job_id: row.v_job_id,
      version_number: row.v_version_number,
      bundle_json: row.v_bundle_json,
      validation_report_json: row.v_validation_report_json,
      bundle_hash: row.v_bundle_hash,
      created_by: row.v_created_by,
      created_at: row.v_created_at,
    }),
  };
}

export function insertFactoryAuditLog(
  entry: FactoryAuditLogRecord,
  options?: FactoryRepositoryOptions
): FactoryAuditLogRecord {
  const db = getDatabase(options?.dbPath);
  db.prepare(
    `INSERT INTO factory_audit_logs (
       id, actor_id, action, job_id, version_id, details_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.actorLearnerId,
    entry.action,
    entry.jobId ?? null,
    entry.versionId ?? null,
    JSON.stringify(entry.details),
    entry.createdAtIso
  );
  return entry;
}

export function listFactoryAuditLogsForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): FactoryAuditLogRecord[] {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT id, actor_id, action, job_id, version_id, details_json, created_at
       FROM factory_audit_logs
       WHERE job_id = ?
       ORDER BY created_at DESC`
    )
    .all(jobId) as unknown as FactoryAuditLogRow[];

  return rows.map(rowToAuditLog);
}

/**
 * Counts factory jobs created by `ownerLearnerId` since `sinceIso` (inclusive).
 */
export function countFactoryJobsByOwnerSince(
  ownerLearnerId: string,
  sinceIso: string,
  options?: FactoryRepositoryOptions
): number {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT COUNT(*) as count
       FROM factory_jobs
       WHERE owner_learner_id = ? AND created_at >= ?`
    )
    .get(ownerLearnerId, sinceIso) as { count: number } | undefined;

  return Number(row?.count ?? 0);
}

/**
 * Counts pipeline executions (`job.executed`, `job.stages_regenerated`, `job.failed`)
 * recorded for `actorLearnerId` since `sinceIso` (inclusive).
 */
export function countFactoryJobExecutionsByActorSince(
  actorLearnerId: string,
  sinceIso: string,
  options?: FactoryRepositoryOptions
): number {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT COUNT(*) as count
       FROM factory_audit_logs
       WHERE actor_id = ?
         AND action IN ('job.executed', 'job.stages_regenerated', 'job.failed')
         AND created_at >= ?`
    )
    .get(actorLearnerId, sinceIso) as { count: number } | undefined;

  return Number(row?.count ?? 0);
}

/**
 * Counts currently active (`running` or `validating`) factory jobs globally.
 */
export function countActiveFactoryJobs(
  options?: FactoryRepositoryOptions
): number {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT COUNT(*) as count
       FROM factory_jobs
       WHERE status IN ('running', 'validating')`
    )
    .get() as { count: number } | undefined;

  return Number(row?.count ?? 0);
}

/**
 * Counts currently active (`running` or `validating`) factory jobs for a single owner.
 */
export function countActiveFactoryJobsForOwner(
  ownerLearnerId: string,
  options?: FactoryRepositoryOptions
): number {
  const db = getDatabase(options?.dbPath);
  const row = db
    .prepare(
      `SELECT COUNT(*) as count
       FROM factory_jobs
       WHERE owner_learner_id = ? AND status IN ('running', 'validating')`
    )
    .get(ownerLearnerId) as { count: number } | undefined;

  return Number(row?.count ?? 0);
}

/**
 * Sums reported AI tokens consumed by `ownerLearnerId`'s factory jobs updated
 * since `sinceIso` (inclusive).
 */
export function sumUserFactoryTokensSince(
  ownerLearnerId: string,
  sinceIso: string,
  options?: FactoryRepositoryOptions
): number {
  const db = getDatabase(options?.dbPath);
  const rows = db
    .prepare(
      `SELECT usage_json
       FROM factory_jobs
       WHERE owner_learner_id = ? AND updated_at >= ?`
    )
    .all(ownerLearnerId, sinceIso) as Array<{ usage_json: string }>;

  let total = 0;
  for (const row of rows) {
    const usage = parseJsonColumn<UsageMetadata>(row.usage_json, "usage_json");
    if (!usage.available) {
      continue;
    }
    const jobTokens =
      typeof usage.totalTokens === "number" && Number.isFinite(usage.totalTokens)
        ? usage.totalTokens
        : (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0);
    if (Number.isFinite(jobTokens) && jobTokens > 0) {
      total += jobTokens;
    }
  }
  return total;
}

export const DEFAULT_ORPHAN_STALE_THRESHOLD_MS = 15 * 60 * 1000;
export const DEFAULT_ORPHAN_SWEEP_COOLDOWN_MS = 60_000;
export const ORPHAN_RECOVERY_ERROR_MESSAGE =
  "Interrupted by server restart or timeout; safe to resume or retry.";

const ORPHAN_RECOVERED_DBS_KEY = Symbol.for(
  "archverse.factory.orphanRecoveredDbs"
);

type GlobalWithOrphanRecovery = typeof globalThis & {
  [ORPHAN_RECOVERED_DBS_KEY]?: WeakMap<object, number>;
};

function getOrphanRecoveredDbMap(): WeakMap<object, number> {
  const globalObj = globalThis as GlobalWithOrphanRecovery;
  if (!globalObj[ORPHAN_RECOVERED_DBS_KEY]) {
    globalObj[ORPHAN_RECOVERED_DBS_KEY] = new WeakMap<object, number>();
  }
  return globalObj[ORPHAN_RECOVERED_DBS_KEY];
}

export interface RecoverOrphanedFactoryJobsOptions
  extends FactoryRepositoryOptions {
  readonly staleThresholdMs?: number;
  readonly nowIso?: string;
}

export interface OrphanRecoveryResult {
  readonly recoveredCount: number;
  readonly recoveredJobIds: readonly string[];
  readonly recoveredJobs: readonly GenerationJobRecord[];
}

function resolveOrphanStaleThresholdMs(explicitMs?: number): number {
  if (typeof explicitMs === "number" && Number.isFinite(explicitMs)) {
    return Math.max(0, explicitMs);
  }
  const envRaw = process.env.ARCHVERSE_FACTORY_ORPHAN_THRESHOLD_MS?.trim();
  if (envRaw) {
    const parsed = Number.parseInt(envRaw, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return DEFAULT_ORPHAN_STALE_THRESHOLD_MS;
}

/**
 * Transitions stale `running` / `validating` jobs older than `staleThresholdMs`
 * into retryable `failed` state with a non-sensitive error message and audit log.
 */
export function recoverOrphanedFactoryJobs(
  options?: RecoverOrphanedFactoryJobsOptions
): OrphanRecoveryResult {
  const staleThresholdMs = resolveOrphanStaleThresholdMs(
    options?.staleThresholdMs
  );
  const parsedNowMs = options?.nowIso ? Date.parse(options.nowIso) : Date.now();
  const effectiveNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const nowIso = options?.nowIso ?? new Date(effectiveNowMs).toISOString();
  const cutoffMs = effectiveNowMs - staleThresholdMs;

  const db = getDatabase(options?.dbPath);
  const recoveredEntries: Array<{
    readonly job: GenerationJobRecord;
    readonly previousStatus: GenerationJobStatus;
  }> = [];

  withTransaction(db, () => {
    const activeRows = db
      .prepare(
        `SELECT id, owner_learner_id, idempotency_key, brief_json,
                provider_id, model_id, status, current_stage, stages_json,
                retry_count, error_message, usage_json, active_version_id,
                created_at, updated_at
         FROM factory_jobs
         WHERE status IN ('running', 'validating')
         ORDER BY updated_at ASC`
      )
      .all() as unknown as FactoryJobRow[];

    for (const row of activeRows) {
      const updatedMs = Date.parse(row.updated_at);
      const isStale = !Number.isFinite(updatedMs) || updatedMs <= cutoffMs;
      if (!isStale) {
        continue;
      }

      const job = rowToFactoryJob(row);
      const nextStages = job.stages.map((stage) =>
        stage.status === "running"
          ? {
              ...stage,
              status: "failed" as const,
              completedAtIso: nowIso,
              errorMessage: ORPHAN_RECOVERY_ERROR_MESSAGE,
            }
          : stage
      );

      const updateResult = db
        .prepare(
          `UPDATE factory_jobs
           SET status = 'failed',
               stages_json = ?,
               error_message = ?,
               updated_at = ?
           WHERE id = ? AND status IN ('running', 'validating')`
        )
        .run(
          JSON.stringify(nextStages),
          ORPHAN_RECOVERY_ERROR_MESSAGE,
          nowIso,
          job.id
        );

      if (updateResult.changes === 1) {
        insertFactoryAuditLog(
          {
            id: `audit_${randomUUID()}`,
            actorLearnerId: "system",
            action: "job.orphan_recovered",
            jobId: job.id,
            ...(job.activeVersionId ? { versionId: job.activeVersionId } : {}),
            details: {
              previousStatus: job.status,
              stageId: job.currentStage,
              staleThresholdMs,
              reason: ORPHAN_RECOVERY_ERROR_MESSAGE,
            },
            createdAtIso: nowIso,
          },
          options
        );
        const updated = getFactoryJobById(job.id, options);
        if (updated) {
          recoveredEntries.push({
            job: updated,
            previousStatus: job.status,
          });
        }
      }
    }
  });

  getOrphanRecoveredDbMap().set(db, Date.now());

  for (const entry of recoveredEntries) {
    recordFactoryJobOutcome({
      status: "failed",
      providerId: entry.job.providerId,
    });
    logWarn("factory.job.orphan_recovered", {
      jobId: entry.job.id,
      previousStatus: entry.previousStatus,
      stageId: entry.job.currentStage,
      staleThresholdMs,
    });
  }

  const recoveredJobs = recoveredEntries.map((e) => e.job);
  return {
    recoveredCount: recoveredJobs.length,
    recoveredJobIds: recoveredJobs.map((j) => j.id),
    recoveredJobs,
  };
}

/**
 * Triggers `recoverOrphanedFactoryJobs` with a per-database cooldown (60s)
 * so startup orphan recovery runs immediately and subsequent stale/wedged
 * jobs continue to be recovered periodically without scanning on every call.
 */
export function recoverOrphanedFactoryJobsOnce(
  options?: RecoverOrphanedFactoryJobsOptions
): OrphanRecoveryResult | null {
  const db = getDatabase(options?.dbPath);
  const recoveredMap = getOrphanRecoveredDbMap();
  const lastSweepMs = recoveredMap.get(db);
  const nowMs = Date.now();
  if (
    lastSweepMs !== undefined &&
    nowMs - lastSweepMs < DEFAULT_ORPHAN_SWEEP_COOLDOWN_MS
  ) {
    return null;
  }
  recoveredMap.set(db, nowMs);
  return recoverOrphanedFactoryJobs(options);
}

/**
 * Resets the one-time orphan recovery guard (primarily for unit tests).
 */
export function resetOrphanRecoveryForTests(): void {
  const globalObj = globalThis as GlobalWithOrphanRecovery;
  delete globalObj[ORPHAN_RECOVERED_DBS_KEY];
}
