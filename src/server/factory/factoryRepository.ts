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
import {
  getDatabaseAdapter,
  parseJsonValue,
  toIsoTimestamp,
  toNullableIsoTimestamp,
  type DatabaseConnectionOptions,
} from "@/server/database";
import { logWarn, recordFactoryJobOutcome } from "@/server/observability";

export interface FactoryRepositoryOptions extends DatabaseConnectionOptions {}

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
  readonly brief_json: unknown;
  readonly provider_id: string;
  readonly model_id: string;
  readonly status: string;
  readonly current_stage: string;
  readonly stages_json: unknown;
  readonly retry_count: number;
  readonly error_message: string | null;
  readonly usage_json: unknown;
  readonly active_version_id: string | null;
  readonly worker_id?: string | null;
  readonly lease_expires_at?: unknown;
  readonly heartbeat_at?: unknown;
  readonly next_retry_at?: unknown;
  readonly created_at: unknown;
  readonly updated_at: unknown;
}

interface FactoryVersionRow {
  readonly id: string;
  readonly job_id: string;
  readonly version_number: number;
  readonly bundle_json: unknown;
  readonly validation_report_json: unknown;
  readonly bundle_hash: string;
  readonly created_by: string;
  readonly created_at: unknown;
}

interface FactoryReviewDecisionRow {
  readonly id: string;
  readonly job_id: string;
  readonly version_id: string;
  readonly reviewer_id: string;
  readonly decision: ReviewDecisionAction;
  readonly notes: string;
  readonly created_at: unknown;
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
  readonly published_at: unknown;
  readonly rolled_back_at: unknown;
}

interface FactoryAuditLogRow {
  readonly id: string;
  readonly actor_id: string;
  readonly action: string;
  readonly job_id: string | null;
  readonly version_id: string | null;
  readonly details_json: unknown;
  readonly created_at: unknown;
}

const FACTORY_JOB_SELECT_COLUMNS = `
  id, owner_learner_id, idempotency_key, brief_json,
  provider_id, model_id, status, current_stage, stages_json,
  retry_count, error_message, usage_json, active_version_id,
  worker_id, lease_expires_at, heartbeat_at, next_retry_at,
  created_at, updated_at
`;

function rowToFactoryJob(row: FactoryJobRow): GenerationJobRecord {
  return {
    id: row.id,
    ownerLearnerId: row.owner_learner_id,
    ...(row.idempotency_key !== null && row.idempotency_key !== undefined
      ? { idempotencyKey: row.idempotency_key }
      : {}),
    brief: parseJsonValue<ContentBrief>(row.brief_json, "brief_json"),
    providerId: row.provider_id as AIProviderId,
    modelId: row.model_id,
    status: row.status as GenerationJobStatus,
    currentStage: row.current_stage as GenerationStageId,
    stages: parseJsonValue<readonly StageExecutionRecord[]>(
      row.stages_json,
      "stages_json"
    ),
    retryCount: Number(row.retry_count),
    ...(row.error_message !== null && row.error_message !== undefined
      ? { errorMessage: row.error_message }
      : {}),
    usage: parseJsonValue<UsageMetadata>(row.usage_json, "usage_json"),
    ...(row.active_version_id !== null && row.active_version_id !== undefined
      ? { activeVersionId: row.active_version_id }
      : {}),
    createdAtIso: toIsoTimestamp(row.created_at),
    updatedAtIso: toIsoTimestamp(row.updated_at),
  };
}

function rowToFactoryVersion(row: FactoryVersionRow): ContentVersionRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    versionNumber: Number(row.version_number),
    bundle: parseJsonValue<GeneratedContentBundle>(
      row.bundle_json,
      "bundle_json"
    ),
    validationReport: parseJsonValue<ValidationReport>(
      row.validation_report_json,
      "validation_report_json"
    ),
    bundleHash: row.bundle_hash,
    createdByLearnerId: row.created_by,
    createdAtIso: toIsoTimestamp(row.created_at),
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
    createdAtIso: toIsoTimestamp(row.created_at),
  };
}

function rowToPublishedContent(
  row: FactoryPublishedContentRow
): PublishedContentRecord {
  const rolledBackAtIso = toNullableIsoTimestamp(row.rolled_back_at);
  return {
    id: row.id,
    jobId: row.job_id,
    versionId: row.version_id,
    slug: row.slug,
    targetPathId: row.target_path_id,
    targetLessonId: row.target_lesson_id,
    status: row.status,
    publishedByLearnerId: row.published_by,
    publishedAtIso: toIsoTimestamp(row.published_at),
    ...(rolledBackAtIso !== undefined ? { rolledBackAtIso } : {}),
  };
}

function rowToAuditLog(row: FactoryAuditLogRow): FactoryAuditLogRecord {
  return {
    id: row.id,
    actorLearnerId: row.actor_id,
    action: row.action,
    ...(row.job_id !== null && row.job_id !== undefined
      ? { jobId: row.job_id }
      : {}),
    ...(row.version_id !== null && row.version_id !== undefined
      ? { versionId: row.version_id }
      : {}),
    details: parseJsonValue<Record<string, unknown>>(
      row.details_json,
      "details_json"
    ),
    createdAtIso: toIsoTimestamp(row.created_at),
  };
}

export function canAccessAllFactoryJobs(role: LearnerRole): boolean {
  return role === "reviewer" || role === "admin";
}

export async function insertFactoryJob(
  job: GenerationJobRecord,
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord> {
  const adapter = getDatabaseAdapter(options);
  await adapter.execute(
    `INSERT INTO factory_jobs (
       id, owner_learner_id, idempotency_key, brief_json,
       provider_id, model_id, status, current_stage, stages_json,
       retry_count, error_message, usage_json, active_version_id,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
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
      job.updatedAtIso,
    ]
  );

  return job;
}

export async function getFactoryJobById(
  jobId: string,
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord | null> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<FactoryJobRow>(
    `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
     FROM factory_jobs
     WHERE id = ?`,
    [jobId]
  );

  return row ? rowToFactoryJob(row) : null;
}

export async function findFactoryJobByIdempotencyKey(
  ownerLearnerId: string,
  idempotencyKey: string,
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord | null> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<FactoryJobRow>(
    `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
     FROM factory_jobs
     WHERE owner_learner_id = ? AND idempotency_key = ?`,
    [ownerLearnerId, idempotencyKey]
  );

  return row ? rowToFactoryJob(row) : null;
}

export async function listFactoryJobsForOwner(
  ownerLearnerId: string,
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord[]> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<FactoryJobRow>(
    `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
     FROM factory_jobs
     WHERE owner_learner_id = ?
     ORDER BY updated_at DESC, created_at DESC`,
    [ownerLearnerId]
  );

  return rows.map(rowToFactoryJob);
}

export async function listAllFactoryJobs(
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord[]> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<FactoryJobRow>(
    `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
     FROM factory_jobs
     ORDER BY updated_at DESC, created_at DESC`
  );

  return rows.map(rowToFactoryJob);
}

export async function listFactoryJobsForActor(
  actor: { readonly id: string; readonly role: LearnerRole },
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord[]> {
  await recoverOrphanedFactoryJobsOnce(options);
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
  readonly workerId?: string | null;
  readonly leaseExpiresAtIso?: string | null;
  readonly heartbeatAtIso?: string | null;
  readonly nextRetryAtIso?: string | null;
  readonly updatedAtIso: string;
}

export async function claimFactoryJobRunning(
  jobId: string,
  patch: UpdateFactoryJobPatch & {
    readonly disallowedStatuses: readonly GenerationJobStatus[];
  },
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord | null> {
  const adapter = getDatabaseAdapter(options);

  return adapter.transaction(async (tx) => {
    const existingRow = await tx.queryOne<FactoryJobRow>(
      `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
       FROM factory_jobs
       WHERE id = ?`,
      [jobId]
    );
    if (!existingRow) {
      return null;
    }
    const existing = rowToFactoryJob(existingRow);
    if (patch.disallowedStatuses.includes(existing.status)) {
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
    const nextWorkerId = patch.workerId !== undefined ? patch.workerId : null;
    const nextLeaseExpiresAt =
      patch.leaseExpiresAtIso !== undefined ? patch.leaseExpiresAtIso : null;
    const nextHeartbeatAt =
      patch.heartbeatAtIso !== undefined ? patch.heartbeatAtIso : null;
    const nextRetryAt =
      patch.nextRetryAtIso !== undefined ? patch.nextRetryAtIso : null;

    const placeholders = patch.disallowedStatuses.map(() => "?").join(", ");
    const result = await tx.execute(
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
           worker_id = ?,
           lease_expires_at = ?,
           heartbeat_at = ?,
           next_retry_at = ?,
           updated_at = ?
       WHERE id = ? AND status NOT IN (${placeholders})`,
      [
        nextProviderId,
        nextModelId,
        nextCurrentStage,
        JSON.stringify(nextStages),
        nextRetryCount,
        nextErrorMessage,
        JSON.stringify(nextUsage),
        nextActiveVersionId,
        nextWorkerId,
        nextLeaseExpiresAt,
        nextHeartbeatAt,
        nextRetryAt,
        patch.updatedAtIso,
        jobId,
        ...patch.disallowedStatuses,
      ]
    );

    if (result.changes !== 1) {
      return null;
    }

    const updatedRow = await tx.queryOne<FactoryJobRow>(
      `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
       FROM factory_jobs
       WHERE id = ?`,
      [jobId]
    );
    return updatedRow ? rowToFactoryJob(updatedRow) : null;
  });
}

/**
 * Atomically claims the oldest queued job whose `next_retry_at` is due using
 * PostgreSQL `FOR UPDATE SKIP LOCKED` (or serialized SQLite transaction) and
 * assigns a worker lease.
 */
export async function claimNextQueuedFactoryJob(
  workerId: string,
  leaseDurationMs: number,
  options?: FactoryRepositoryOptions & { readonly nowIso?: string }
): Promise<GenerationJobRecord | null> {
  const adapter = getDatabaseAdapter(options);
  const parsedNowMs = options?.nowIso ? Date.parse(options.nowIso) : Date.now();
  const effectiveNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const nowIso = options?.nowIso ?? new Date(effectiveNowMs).toISOString();
  const effectiveLeaseMs =
    Number.isFinite(leaseDurationMs) && leaseDurationMs > 0
      ? Math.floor(leaseDurationMs)
      : 60_000;
  const leaseExpiresAtIso = new Date(
    effectiveNowMs + effectiveLeaseMs
  ).toISOString();

  return adapter.transaction(async (tx) => {
    const selectSql =
      adapter.dialect === "postgres"
        ? `SELECT id
           FROM factory_jobs
           WHERE status = 'queued'
             AND (next_retry_at IS NULL OR next_retry_at <= ?)
           ORDER BY created_at ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED`
        : `SELECT id
           FROM factory_jobs
           WHERE status = 'queued'
             AND (next_retry_at IS NULL OR next_retry_at <= ?)
           ORDER BY created_at ASC
           LIMIT 1`;

    const candidate = await tx.queryOne<{ readonly id: string }>(selectSql, [
      nowIso,
    ]);
    if (!candidate) {
      return null;
    }

    const updateRes = await tx.execute(
      `UPDATE factory_jobs
       SET status = 'running',
           worker_id = ?,
           lease_expires_at = ?,
           heartbeat_at = ?,
           next_retry_at = NULL,
           updated_at = ?
       WHERE id = ? AND status = 'queued'`,
      [workerId, leaseExpiresAtIso, nowIso, nowIso, candidate.id]
    );

    if (updateRes.changes !== 1) {
      return null;
    }

    const claimedRow = await tx.queryOne<FactoryJobRow>(
      `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
       FROM factory_jobs
       WHERE id = ?`,
      [candidate.id]
    );
    return claimedRow ? rowToFactoryJob(claimedRow) : null;
  });
}

/**
 * Extends an active worker's lease & heartbeat timestamp while the job remains
 * owned by `workerId` in `'running'` or `'validating'` status.
 */
export async function renewFactoryJobLease(
  jobId: string,
  workerId: string,
  leaseDurationMs: number,
  options?: FactoryRepositoryOptions & { readonly nowIso?: string }
): Promise<boolean> {
  const adapter = getDatabaseAdapter(options);
  const parsedNowMs = options?.nowIso ? Date.parse(options.nowIso) : Date.now();
  const effectiveNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const nowIso = options?.nowIso ?? new Date(effectiveNowMs).toISOString();
  const effectiveLeaseMs =
    Number.isFinite(leaseDurationMs) && leaseDurationMs > 0
      ? Math.floor(leaseDurationMs)
      : 60_000;
  const leaseExpiresAtIso = new Date(
    effectiveNowMs + effectiveLeaseMs
  ).toISOString();

  const result = await adapter.execute(
    `UPDATE factory_jobs
     SET lease_expires_at = ?,
         heartbeat_at = ?,
         updated_at = ?
     WHERE id = ?
       AND worker_id = ?
       AND status IN ('running', 'validating')`,
    [leaseExpiresAtIso, nowIso, nowIso, jobId, workerId]
  );

  return result.changes === 1;
}

export async function updateFactoryJobState(
  jobId: string,
  patch: UpdateFactoryJobPatch,
  options?: FactoryRepositoryOptions
): Promise<GenerationJobRecord> {
  const adapter = getDatabaseAdapter(options);
  const existingRow = await adapter.queryOne<FactoryJobRow>(
    `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
     FROM factory_jobs
     WHERE id = ?`,
    [jobId]
  );
  if (!existingRow) {
    throw new Error(`Factory job "${jobId}" not found.`);
  }
  const existing = rowToFactoryJob(existingRow);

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

  const releasingLease =
    nextStatus === "awaiting-review" ||
    nextStatus === "failed" ||
    nextStatus === "cancelled" ||
    nextStatus === "queued";

  const existingLeaseExpires = toNullableIsoTimestamp(existingRow.lease_expires_at);
  const existingHeartbeat = toNullableIsoTimestamp(existingRow.heartbeat_at);
  const existingNextRetry = toNullableIsoTimestamp(existingRow.next_retry_at);

  const nextWorkerId =
    patch.workerId !== undefined
      ? patch.workerId
      : releasingLease
        ? null
        : (existingRow.worker_id ?? null);
  const nextLeaseExpiresAt =
    patch.leaseExpiresAtIso !== undefined
      ? patch.leaseExpiresAtIso
      : releasingLease
        ? null
        : (existingLeaseExpires ?? null);
  const nextHeartbeatAt =
    patch.heartbeatAtIso !== undefined
      ? patch.heartbeatAtIso
      : releasingLease
        ? null
        : (existingHeartbeat ?? null);
  const nextRetryAt =
    patch.nextRetryAtIso !== undefined
      ? patch.nextRetryAtIso
      : (existingNextRetry ?? null);

  await adapter.execute(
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
         worker_id = ?,
         lease_expires_at = ?,
         heartbeat_at = ?,
         next_retry_at = ?,
         updated_at = ?
     WHERE id = ?`,
    [
      nextProviderId,
      nextModelId,
      nextStatus,
      nextCurrentStage,
      JSON.stringify(nextStages),
      nextRetryCount,
      nextErrorMessage,
      JSON.stringify(nextUsage),
      nextActiveVersionId,
      nextWorkerId,
      nextLeaseExpiresAt,
      nextHeartbeatAt,
      nextRetryAt,
      patch.updatedAtIso,
      jobId,
    ]
  );

  const updated = await getFactoryJobById(jobId, options);
  if (!updated) {
    throw new Error(`Factory job "${jobId}" disappeared after update.`);
  }
  return updated;
}

export async function getNextVersionNumber(
  jobId: string,
  options?: FactoryRepositoryOptions
): Promise<number> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<{ readonly max_version: number | string }>(
    `SELECT COALESCE(MAX(version_number), 0) as max_version
     FROM factory_versions
     WHERE job_id = ?`,
    [jobId]
  );

  return Number(row?.max_version ?? 0) + 1;
}

/**
 * Persists an immutable content version snapshot. Existing versions are never
 * overwritten or deleted in place.
 */
export async function insertFactoryVersion(
  version: ContentVersionRecord,
  options?: FactoryRepositoryOptions
): Promise<ContentVersionRecord> {
  const adapter = getDatabaseAdapter(options);
  await adapter.execute(
    `INSERT INTO factory_versions (
       id, job_id, version_number, bundle_json, validation_report_json,
       bundle_hash, created_by, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      version.id,
      version.jobId,
      version.versionNumber,
      JSON.stringify(version.bundle),
      JSON.stringify(version.validationReport),
      version.bundleHash,
      version.createdByLearnerId,
      version.createdAtIso,
    ]
  );
  return version;
}

export async function getFactoryVersionById(
  versionId: string,
  options?: FactoryRepositoryOptions
): Promise<ContentVersionRecord | null> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<FactoryVersionRow>(
    `SELECT id, job_id, version_number, bundle_json, validation_report_json,
            bundle_hash, created_by, created_at
     FROM factory_versions
     WHERE id = ?`,
    [versionId]
  );

  return row ? rowToFactoryVersion(row) : null;
}

export async function getLatestFactoryVersionForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): Promise<ContentVersionRecord | null> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<FactoryVersionRow>(
    `SELECT id, job_id, version_number, bundle_json, validation_report_json,
            bundle_hash, created_by, created_at
     FROM factory_versions
     WHERE job_id = ?
     ORDER BY version_number DESC
     LIMIT 1`,
    [jobId]
  );

  return row ? rowToFactoryVersion(row) : null;
}

export async function listFactoryVersionsForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): Promise<ContentVersionRecord[]> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<FactoryVersionRow>(
    `SELECT id, job_id, version_number, bundle_json, validation_report_json,
            bundle_hash, created_by, created_at
     FROM factory_versions
     WHERE job_id = ?
     ORDER BY version_number DESC`,
    [jobId]
  );

  return rows.map(rowToFactoryVersion);
}

export async function insertReviewDecision(
  decision: ReviewDecisionRecord,
  options?: FactoryRepositoryOptions
): Promise<ReviewDecisionRecord> {
  const adapter = getDatabaseAdapter(options);
  await adapter.execute(
    `INSERT INTO factory_review_decisions (
       id, job_id, version_id, reviewer_id, decision, notes, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      decision.id,
      decision.jobId,
      decision.versionId,
      decision.reviewerLearnerId,
      decision.decision,
      decision.notes,
      decision.createdAtIso,
    ]
  );
  return decision;
}

export async function listReviewDecisionsForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): Promise<ReviewDecisionRecord[]> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<FactoryReviewDecisionRow>(
    `SELECT id, job_id, version_id, reviewer_id, decision, notes, created_at
     FROM factory_review_decisions
     WHERE job_id = ?
     ORDER BY created_at DESC`,
    [jobId]
  );

  return rows.map(rowToReviewDecision);
}

export async function getLatestReviewDecisionForVersion(
  versionId: string,
  options?: FactoryRepositoryOptions
): Promise<ReviewDecisionRecord | null> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<FactoryReviewDecisionRow>(
    `SELECT id, job_id, version_id, reviewer_id, decision, notes, created_at
     FROM factory_review_decisions
     WHERE version_id = ?
     ORDER BY created_at DESC
     LIMIT 1`,
    [versionId]
  );

  return row ? rowToReviewDecision(row) : null;
}

export async function insertPublishedContent(
  record: PublishedContentRecord,
  options?: FactoryRepositoryOptions
): Promise<PublishedContentRecord> {
  const adapter = getDatabaseAdapter(options);
  await adapter.execute(
    `INSERT INTO factory_published_content (
       id, job_id, version_id, slug, target_path_id, target_lesson_id,
       status, published_by, published_at, rolled_back_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      record.id,
      record.jobId,
      record.versionId,
      record.slug,
      record.targetPathId,
      record.targetLessonId,
      record.status,
      record.publishedByLearnerId,
      record.publishedAtIso,
      record.rolledBackAtIso ?? null,
    ]
  );
  return record;
}

export async function getPublishedContentById(
  publishedId: string,
  options?: FactoryRepositoryOptions
): Promise<PublishedContentRecord | null> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<FactoryPublishedContentRow>(
    `SELECT id, job_id, version_id, slug, target_path_id, target_lesson_id,
            status, published_by, published_at, rolled_back_at
     FROM factory_published_content
     WHERE id = ?`,
    [publishedId]
  );

  return row ? rowToPublishedContent(row) : null;
}

export async function listPublishedContentForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): Promise<PublishedContentRecord[]> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<FactoryPublishedContentRow>(
    `SELECT id, job_id, version_id, slug, target_path_id, target_lesson_id,
            status, published_by, published_at, rolled_back_at
     FROM factory_published_content
     WHERE job_id = ?
     ORDER BY published_at DESC`,
    [jobId]
  );

  return rows.map(rowToPublishedContent);
}

export async function markPublishedContentRolledBack(
  publishedId: string,
  rolledBackAtIso: string,
  options?: FactoryRepositoryOptions
): Promise<PublishedContentRecord | null> {
  const adapter = getDatabaseAdapter(options);
  await adapter.execute(
    `UPDATE factory_published_content
     SET status = 'rolled-back',
         rolled_back_at = ?
     WHERE id = ? AND status = 'published'`,
    [rolledBackAtIso, publishedId]
  );

  return getPublishedContentById(publishedId, options);
}

export async function markActivePublicationsForLessonRolledBack(
  targetLessonId: string,
  rolledBackAtIso: string,
  excludePublicationId?: string,
  options?: FactoryRepositoryOptions
): Promise<number> {
  const adapter = getDatabaseAdapter(options);
  if (excludePublicationId) {
    const result = await adapter.execute(
      `UPDATE factory_published_content
       SET status = 'rolled-back',
           rolled_back_at = ?
       WHERE target_lesson_id = ?
         AND status = 'published'
         AND id != ?`,
      [rolledBackAtIso, targetLessonId, excludePublicationId]
    );
    return Number(result.changes);
  }

  const result = await adapter.execute(
    `UPDATE factory_published_content
     SET status = 'rolled-back',
         rolled_back_at = ?
     WHERE target_lesson_id = ?
       AND status = 'published'`,
    [rolledBackAtIso, targetLessonId]
  );
  return Number(result.changes);
}

interface JoinedPublishedRow {
  readonly p_id: string;
  readonly p_job_id: string;
  readonly p_version_id: string;
  readonly p_slug: string;
  readonly p_target_path_id: string;
  readonly p_target_lesson_id: string;
  readonly p_status: "published" | "rolled-back";
  readonly p_published_by: string;
  readonly p_published_at: unknown;
  readonly p_rolled_back_at: unknown;
  readonly v_id: string;
  readonly v_job_id: string;
  readonly v_version_number: number;
  readonly v_bundle_json: unknown;
  readonly v_validation_report_json: unknown;
  readonly v_bundle_hash: string;
  readonly v_created_by: string;
  readonly v_created_at: unknown;
}

export async function listActivePublishedContent(
  options?: FactoryRepositoryOptions
): Promise<ActivePublishedBundleRow[]> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<JoinedPublishedRow>(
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
  );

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

export async function getActivePublishedContentByLessonId(
  lessonId: string,
  options?: FactoryRepositoryOptions
): Promise<ActivePublishedBundleRow | null> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<JoinedPublishedRow>(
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
     LIMIT 1`,
    [lessonId]
  );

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

export async function insertFactoryAuditLog(
  entry: FactoryAuditLogRecord,
  options?: FactoryRepositoryOptions
): Promise<FactoryAuditLogRecord> {
  const adapter = getDatabaseAdapter(options);
  await adapter.execute(
    `INSERT INTO factory_audit_logs (
       id, actor_id, action, job_id, version_id, details_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.actorLearnerId,
      entry.action,
      entry.jobId ?? null,
      entry.versionId ?? null,
      JSON.stringify(entry.details),
      entry.createdAtIso,
    ]
  );
  return entry;
}

export async function listFactoryAuditLogsForJob(
  jobId: string,
  options?: FactoryRepositoryOptions
): Promise<FactoryAuditLogRecord[]> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<FactoryAuditLogRow>(
    `SELECT id, actor_id, action, job_id, version_id, details_json, created_at
     FROM factory_audit_logs
     WHERE job_id = ?
     ORDER BY created_at DESC`,
    [jobId]
  );

  return rows.map(rowToAuditLog);
}

/**
 * Counts factory jobs created by `ownerLearnerId` since `sinceIso` (inclusive).
 */
export async function countFactoryJobsByOwnerSince(
  ownerLearnerId: string,
  sinceIso: string,
  options?: FactoryRepositoryOptions
): Promise<number> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<{ readonly count: number | string }>(
    `SELECT COUNT(*) as count
     FROM factory_jobs
     WHERE owner_learner_id = ? AND created_at >= ?`,
    [ownerLearnerId, sinceIso]
  );

  return Number(row?.count ?? 0);
}

/**
 * Counts pipeline executions (`job.executed`, `job.stages_regenerated`, `job.failed`)
 * recorded for `actorLearnerId` since `sinceIso` (inclusive).
 */
export async function countFactoryJobExecutionsByActorSince(
  actorLearnerId: string,
  sinceIso: string,
  options?: FactoryRepositoryOptions
): Promise<number> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<{ readonly count: number | string }>(
    `SELECT COUNT(*) as count
     FROM factory_audit_logs
     WHERE actor_id = ?
       AND action IN ('job.executed', 'job.stages_regenerated', 'job.failed')
       AND created_at >= ?`,
    [actorLearnerId, sinceIso]
  );

  return Number(row?.count ?? 0);
}

/**
 * Counts currently active (`running` or `validating`) factory jobs globally.
 */
export async function countActiveFactoryJobs(
  options?: FactoryRepositoryOptions
): Promise<number> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<{ readonly count: number | string }>(
    `SELECT COUNT(*) as count
     FROM factory_jobs
     WHERE status IN ('running', 'validating')`
  );

  return Number(row?.count ?? 0);
}

/**
 * Counts currently active (`running` or `validating`) factory jobs for a single owner.
 */
export async function countActiveFactoryJobsForOwner(
  ownerLearnerId: string,
  options?: FactoryRepositoryOptions
): Promise<number> {
  const adapter = getDatabaseAdapter(options);
  const row = await adapter.queryOne<{ readonly count: number | string }>(
    `SELECT COUNT(*) as count
     FROM factory_jobs
     WHERE owner_learner_id = ? AND status IN ('running', 'validating')`,
    [ownerLearnerId]
  );

  return Number(row?.count ?? 0);
}

/**
 * Sums reported AI tokens consumed by `ownerLearnerId`'s factory jobs updated
 * since `sinceIso` (inclusive).
 */
export async function sumUserFactoryTokensSince(
  ownerLearnerId: string,
  sinceIso: string,
  options?: FactoryRepositoryOptions
): Promise<number> {
  const adapter = getDatabaseAdapter(options);
  const rows = await adapter.queryAll<{ readonly usage_json: unknown }>(
    `SELECT usage_json
     FROM factory_jobs
     WHERE owner_learner_id = ? AND updated_at >= ?`,
    [ownerLearnerId, sinceIso]
  );

  let total = 0;
  for (const row of rows) {
    const usage = parseJsonValue<UsageMetadata>(row.usage_json, "usage_json");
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
 * Transitions stale `running` / `validating` jobs (either `updated_at` older
 * than `staleThresholdMs` or expired worker `lease_expires_at <= nowIso`) into
 * retryable `failed` state with a non-sensitive error message and audit log.
 */
export async function recoverOrphanedFactoryJobs(
  options?: RecoverOrphanedFactoryJobsOptions
): Promise<OrphanRecoveryResult> {
  const staleThresholdMs = resolveOrphanStaleThresholdMs(
    options?.staleThresholdMs
  );
  const parsedNowMs = options?.nowIso ? Date.parse(options.nowIso) : Date.now();
  const effectiveNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const nowIso = options?.nowIso ?? new Date(effectiveNowMs).toISOString();
  const cutoffMs = effectiveNowMs - staleThresholdMs;

  const adapter = getDatabaseAdapter(options);
  const recoveredEntries: Array<{
    readonly job: GenerationJobRecord;
    readonly previousStatus: GenerationJobStatus;
  }> = [];

  await adapter.transaction(async (tx) => {
    const activeRows = await tx.queryAll<FactoryJobRow>(
      `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
       FROM factory_jobs
       WHERE status IN ('running', 'validating')
       ORDER BY updated_at ASC`
    );

    for (const row of activeRows) {
      const updatedMs = Date.parse(toIsoTimestamp(row.updated_at));
      const isStale = !Number.isFinite(updatedMs) || updatedMs <= cutoffMs;
      const leaseExpiresIso = toNullableIsoTimestamp(row.lease_expires_at);
      const leaseExpiresMs = leaseExpiresIso ? Date.parse(leaseExpiresIso) : NaN;
      const isLeaseExpired =
        leaseExpiresIso !== undefined &&
        (!Number.isFinite(leaseExpiresMs) || leaseExpiresMs <= effectiveNowMs);

      if (!isStale && !isLeaseExpired) {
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

      const updateResult = await tx.execute(
        `UPDATE factory_jobs
         SET status = 'failed',
             stages_json = ?,
             error_message = ?,
             worker_id = NULL,
             lease_expires_at = NULL,
             heartbeat_at = NULL,
             updated_at = ?
         WHERE id = ? AND status IN ('running', 'validating')`,
        [
          JSON.stringify(nextStages),
          ORPHAN_RECOVERY_ERROR_MESSAGE,
          nowIso,
          job.id,
        ]
      );

      if (updateResult.changes === 1) {
        await tx.execute(
          `INSERT INTO factory_audit_logs (
             id, actor_id, action, job_id, version_id, details_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            `audit_${randomUUID()}`,
            "system",
            "job.orphan_recovered",
            job.id,
            job.activeVersionId ?? null,
            JSON.stringify({
              previousStatus: job.status,
              stageId: job.currentStage,
              staleThresholdMs,
              leaseExpired: isLeaseExpired,
              stale: isStale,
              previousWorkerId: row.worker_id ?? null,
              reason: ORPHAN_RECOVERY_ERROR_MESSAGE,
            }),
            nowIso,
          ]
        );
        const updatedRow = await tx.queryOne<FactoryJobRow>(
          `SELECT ${FACTORY_JOB_SELECT_COLUMNS}
           FROM factory_jobs
           WHERE id = ?`,
          [job.id]
        );
        if (updatedRow) {
          recoveredEntries.push({
            job: rowToFactoryJob(updatedRow),
            previousStatus: job.status,
          });
        }
      }
    }
  });

  getOrphanRecoveredDbMap().set(adapter, Date.now());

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
 * Triggers `recoverOrphanedFactoryJobs` with a per-adapter cooldown (60s)
 * so startup orphan recovery runs immediately and subsequent stale/wedged
 * jobs continue to be recovered periodically without scanning on every call.
 */
export async function recoverOrphanedFactoryJobsOnce(
  options?: RecoverOrphanedFactoryJobsOptions
): Promise<OrphanRecoveryResult | null> {
  const adapter = getDatabaseAdapter(options);
  const recoveredMap = getOrphanRecoveredDbMap();
  const lastSweepMs = recoveredMap.get(adapter);
  const nowMs = Date.now();
  if (
    lastSweepMs !== undefined &&
    nowMs - lastSweepMs < DEFAULT_ORPHAN_SWEEP_COOLDOWN_MS
  ) {
    return null;
  }
  recoveredMap.set(adapter, nowMs);
  return recoverOrphanedFactoryJobs(options);
}

/**
 * Resets the one-time orphan recovery guard (primarily for unit tests).
 */
export function resetOrphanRecoveryForTests(): void {
  const globalObj = globalThis as GlobalWithOrphanRecovery;
  delete globalObj[ORPHAN_RECOVERED_DBS_KEY];
}
