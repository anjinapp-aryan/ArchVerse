import type {
  AIProviderId,
  ContentBrief,
  ContentVersionRecord,
  GenerationJobRecord,
  GenerationStageId,
  LearnerRole,
  PublishedContentRecord,
  ReviewDecisionAction,
  ReviewDecisionRecord,
  ValidationReport,
} from "@/engine/factory/factoryTypes";
import { ApiError } from "@/components/learning/learningApi";

export interface StudioActorProfile {
  readonly id: string;
  readonly kind: "anonymous" | "account";
  readonly displayName: string;
  readonly email?: string;
  readonly role: LearnerRole;
}

export interface StudioSessionResponse {
  readonly authenticated: boolean;
  readonly learner: StudioActorProfile | null;
}

export interface ProviderStatusInfo {
  readonly id: AIProviderId;
  readonly label: string;
  readonly configured: boolean;
  readonly defaultModel: string;
  readonly availableModels: readonly string[];
  readonly freeTierNote: string;
}

export interface ProvidersListResponse {
  readonly actor: StudioActorProfile;
  readonly providers: readonly ProviderStatusInfo[];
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

export interface FactoryJobsListResponse {
  readonly actor: StudioActorProfile;
  readonly jobs: readonly GenerationJobRecord[];
}

export interface CreateFactoryJobInput {
  readonly brief: ContentBrief;
  readonly idempotencyKey?: string;
  readonly autoRun?: boolean;
}

export interface CreateFactoryJobResponse {
  readonly job: GenerationJobRecord;
  readonly deduplicated: boolean;
  readonly version?: ContentVersionRecord;
  readonly validationReport?: ValidationReport;
}

export interface FactoryJobDetailsResponse {
  readonly actor: StudioActorProfile;
  readonly job: GenerationJobRecord;
  readonly activeVersion: ContentVersionRecord | null;
  readonly versions: readonly ContentVersionRecord[];
  readonly decisions: readonly ReviewDecisionRecord[];
  readonly publications: readonly PublishedContentRecord[];
  readonly auditLogs: readonly FactoryAuditLogRecord[];
}

export interface ExecuteFactoryJobResponse {
  readonly job: GenerationJobRecord;
  readonly version: ContentVersionRecord;
  readonly validationReport: ValidationReport;
}

export interface RegenerateStagesInput {
  readonly stages: readonly GenerationStageId[];
  readonly preferredProvider?: AIProviderId;
  readonly preferredModel?: string;
}

export interface RegenerateStagesResponse {
  readonly job: GenerationJobRecord;
  readonly version: ContentVersionRecord;
  readonly validationReport: ValidationReport;
}

export interface CancelFactoryJobResponse {
  readonly job: GenerationJobRecord;
}

export interface FactoryVersionsListResponse {
  readonly versions: readonly ContentVersionRecord[];
}

export interface ReviewDecisionInput {
  readonly versionId?: string;
  readonly decision: ReviewDecisionAction;
  readonly notes: string;
}

export interface ReviewDecisionResponse {
  readonly job: GenerationJobRecord;
  readonly decision: ReviewDecisionRecord;
}

export interface PublishVersionInput {
  readonly versionId?: string;
}

export interface PublishVersionResponse {
  readonly job: GenerationJobRecord;
  readonly publication: PublishedContentRecord;
  readonly version: ContentVersionRecord;
}

export interface RollbackPublicationInput {
  readonly publishedId?: string;
  readonly promoteVersionId?: string;
}

export interface RollbackPublicationResponse {
  readonly job: GenerationJobRecord;
  readonly publication: PublishedContentRecord;
  readonly promotedPublication?: PublishedContentRecord;
}

async function factoryApiRequest<T>(
  input: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(input, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    credentials: "same-origin",
  });

  let payload: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errorObj =
      payload && typeof payload === "object"
        ? (payload as { error?: unknown; message?: unknown })
        : null;
    const message =
      (typeof errorObj?.error === "string" && errorObj.error) ||
      (typeof errorObj?.message === "string" && errorObj.message) ||
      `Request failed (${response.status})`;
    throw new ApiError(response.status, message);
  }

  return payload as T;
}

export function fetchStudioSession(): Promise<StudioSessionResponse> {
  return factoryApiRequest<StudioSessionResponse>("/api/auth/session", {
    cache: "no-store",
  });
}

export function fetchFactoryProviders(): Promise<ProvidersListResponse> {
  return factoryApiRequest<ProvidersListResponse>("/api/factory/providers", {
    cache: "no-store",
  });
}

export function fetchFactoryJobs(): Promise<FactoryJobsListResponse> {
  return factoryApiRequest<FactoryJobsListResponse>("/api/factory/jobs", {
    cache: "no-store",
  });
}

export function createFactoryJob(
  input: CreateFactoryJobInput
): Promise<CreateFactoryJobResponse> {
  return factoryApiRequest<CreateFactoryJobResponse>("/api/factory/jobs", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchFactoryJobDetails(
  jobId: string
): Promise<FactoryJobDetailsResponse> {
  return factoryApiRequest<FactoryJobDetailsResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}`,
    { cache: "no-store" }
  );
}

export function runFactoryJob(jobId: string): Promise<ExecuteFactoryJobResponse> {
  return factoryApiRequest<ExecuteFactoryJobResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}/run`,
    {
      method: "POST",
    }
  );
}

export function regenerateFactoryJobStages(
  jobId: string,
  input: RegenerateStagesInput
): Promise<RegenerateStagesResponse> {
  return factoryApiRequest<RegenerateStagesResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}/regenerate`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export function cancelFactoryJob(
  jobId: string
): Promise<CancelFactoryJobResponse> {
  return factoryApiRequest<CancelFactoryJobResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: "POST",
    }
  );
}

export function fetchFactoryJobVersions(
  jobId: string
): Promise<FactoryVersionsListResponse> {
  return factoryApiRequest<FactoryVersionsListResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}/versions`,
    { cache: "no-store" }
  );
}

export function submitFactoryReview(
  jobId: string,
  input: ReviewDecisionInput
): Promise<ReviewDecisionResponse> {
  return factoryApiRequest<ReviewDecisionResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}/review`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export function publishFactoryJob(
  jobId: string,
  input?: PublishVersionInput
): Promise<PublishVersionResponse> {
  return factoryApiRequest<PublishVersionResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}/publish`,
    {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    }
  );
}

export function rollbackFactoryJob(
  jobId: string,
  input?: RollbackPublicationInput
): Promise<RollbackPublicationResponse> {
  return factoryApiRequest<RollbackPublicationResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}/rollback`,
    {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    }
  );
}

export { ApiError };
