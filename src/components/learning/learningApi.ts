import type {
  GeneratedContentBundle,
  GenerationJobRecord,
  ContentVersionRecord,
} from "@/engine/factory/factoryTypes";
import type {
  AssessmentAttemptRecord,
  AssessmentAttemptSummary,
  DashboardSummary,
  DerivedPathProgress,
  LearningPath,
  LessonProgressRecord,
  LessonProgressUpdateInput,
  PathEnrollmentRecord,
  PersistedLearnerProgressState,
  PublicAssessmentDefinition,
} from "@/engine/learning/learningTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

export type PublicGeneratedContentBundle = Omit<
  GeneratedContentBundle,
  "assessments"
> & {
  readonly assessments: readonly PublicAssessmentDefinition[];
};

export interface DynamicPublishedLessonItem {
  readonly versionNumber: number;
  readonly bundleHash: string;
  readonly validationScorePct: number;
  readonly bundle: PublicGeneratedContentBundle;
}

export interface PublishedFactoryCatalogResponse {
  readonly learner: LearnerSummary | null;
  readonly published: readonly DynamicPublishedLessonItem[];
  readonly paths: readonly LearningPath[];
}

export interface FactoryPreviewJobResponse {
  readonly job: GenerationJobRecord;
  readonly activeVersion: ContentVersionRecord | null;
  readonly latestVersion: ContentVersionRecord | null;
}

export interface LearnerSummary {
  readonly id: string;
  readonly kind: "anonymous" | "account";
  readonly displayName: string;
  readonly email?: string;
}

export interface AuthSessionResponse {
  readonly authenticated: boolean;
  readonly learner: LearnerSummary | null;
}

export interface AuthMutationResponse {
  readonly learner: LearnerSummary;
}

export interface PathsCatalogResponse {
  readonly learner: LearnerSummary | null;
  readonly paths: readonly LearningPath[];
  readonly pathProgress: readonly DerivedPathProgress[];
}

export interface DashboardResponse {
  readonly learner: LearnerSummary | null;
  readonly dashboard: DashboardSummary;
}

export interface EnrollPathResponse {
  readonly learner: LearnerSummary;
  readonly enrollment: PathEnrollmentRecord;
  readonly dashboard: DashboardSummary;
}

export interface LearnerProgressResponse {
  readonly learner: LearnerSummary | null;
  readonly state: PersistedLearnerProgressState | null;
}

export interface LessonProgressMutationResponse {
  readonly learner: LearnerSummary;
  readonly lessonProgress: LessonProgressRecord;
  readonly dashboard: DashboardSummary;
}

export interface AssessmentGetResponse {
  readonly assessment: PublicAssessmentDefinition;
  readonly attempts: readonly AssessmentAttemptSummary[];
  readonly bestScorePct: number | null;
  readonly passed: boolean;
}

export interface AssessmentSubmitResponse {
  readonly attempt: AssessmentAttemptRecord;
  readonly deduplicated: boolean;
  readonly dashboard: DashboardSummary;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function apiRequest<T>(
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

export function fetchSession(): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>("/api/auth/session", {
    cache: "no-store",
  });
}

export function registerLearner(payload: {
  readonly email: string;
  readonly displayName: string;
  readonly password: string;
  readonly claimAnonymousProgress?: boolean;
}): Promise<AuthMutationResponse> {
  return apiRequest<AuthMutationResponse>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function loginLearner(payload: {
  readonly email: string;
  readonly password: string;
}): Promise<AuthMutationResponse> {
  return apiRequest<AuthMutationResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function logoutLearner(): Promise<{
  readonly authenticated: boolean;
  readonly learner: null;
}> {
  return apiRequest<{
    readonly authenticated: boolean;
    readonly learner: null;
  }>("/api/auth/logout", {
    method: "POST",
  });
}

export function updateProfile(payload: {
  readonly displayName: string;
}): Promise<AuthMutationResponse> {
  return apiRequest<AuthMutationResponse>("/api/auth/profile", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function fetchDashboard(): Promise<DashboardResponse> {
  return apiRequest<DashboardResponse>("/api/learning/dashboard", {
    cache: "no-store",
  });
}

export function fetchLearningPaths(): Promise<PathsCatalogResponse> {
  return apiRequest<PathsCatalogResponse>("/api/learning/paths", {
    cache: "no-store",
  });
}

export function enrollInPath(pathId: string): Promise<EnrollPathResponse> {
  return apiRequest<EnrollPathResponse>("/api/learning/enroll", {
    method: "POST",
    body: JSON.stringify({ pathId }),
  });
}

export function fetchLearnerProgress(): Promise<LearnerProgressResponse> {
  return apiRequest<LearnerProgressResponse>("/api/learning/progress", {
    cache: "no-store",
  });
}

export function postLessonProgress(
  input: LessonProgressUpdateInput,
  options?: { readonly keepalive?: boolean }
): Promise<LessonProgressMutationResponse> {
  return apiRequest<LessonProgressMutationResponse>("/api/learning/progress", {
    method: "POST",
    body: JSON.stringify(input),
    ...(options?.keepalive ? { keepalive: true } : {}),
  });
}

export function fetchAssessment(
  assessmentId: string
): Promise<AssessmentGetResponse> {
  return apiRequest<AssessmentGetResponse>(
    `/api/learning/assessments/${encodeURIComponent(assessmentId)}`,
    { cache: "no-store" }
  );
}

export function submitAssessment(
  assessmentId: string,
  payload: {
    readonly answers: Readonly<Record<string, readonly string[]>>;
    readonly submissionKey?: string;
  },
  options?: { readonly keepalive?: boolean }
): Promise<AssessmentSubmitResponse> {
  return apiRequest<AssessmentSubmitResponse>(
    `/api/learning/assessments/${encodeURIComponent(assessmentId)}/submit`,
    {
      method: "POST",
      body: JSON.stringify(payload),
      ...(options?.keepalive ? { keepalive: true } : {}),
    }
  );
}

export function fetchPublishedFactoryCatalog(): Promise<PublishedFactoryCatalogResponse> {
  return apiRequest<PublishedFactoryCatalogResponse>("/api/factory/published", {
    cache: "no-store",
  });
}

export function fetchPublishedLessonBundle(lessonId: string): Promise<{
  readonly learner: LearnerSummary | null;
  readonly item: DynamicPublishedLessonItem;
}> {
  return apiRequest<{
    readonly learner: LearnerSummary | null;
    readonly item: DynamicPublishedLessonItem;
  }>(`/api/factory/published?lessonId=${encodeURIComponent(lessonId)}`, {
    cache: "no-store",
  });
}

export function fetchFactoryPreviewJob(
  jobId: string
): Promise<FactoryPreviewJobResponse> {
  return apiRequest<FactoryPreviewJobResponse>(
    `/api/factory/jobs/${encodeURIComponent(jobId)}`,
    { cache: "no-store" }
  );
}

export interface LessonWorkspaceLinkParams {
  readonly curriculumLessonId?: string;
  readonly chapterId?: string;
  readonly timeMs?: number;
  readonly lldBlueprintId?: string;
  readonly scenario?: ScenarioPresetId;
  readonly resume?: boolean;
}

export function buildLessonWorkspaceHref(
  params: LessonWorkspaceLinkParams
): string {
  const search = new URLSearchParams();
  if (params.curriculumLessonId) {
    search.set("curriculumLessonId", params.curriculumLessonId);
  }
  if (params.chapterId) {
    search.set("chapter", params.chapterId);
  }
  if (typeof params.timeMs === "number" && Number.isFinite(params.timeMs)) {
    search.set("t", String(Math.max(0, Math.round(params.timeMs))));
  }
  if (params.lldBlueprintId) {
    search.set("lld", params.lldBlueprintId);
  }
  if (params.scenario) {
    search.set("scenario", params.scenario);
  }
  if (params.resume) {
    search.set("resume", "1");
  }
  const query = search.toString();
  return query ? `/lesson?${query}` : "/lesson";
}
