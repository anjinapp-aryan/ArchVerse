import type {
  ChallengeAttemptDetail,
  ChallengeAttemptSummary,
  ChallengeProgress,
  ChallengeProgressOverview,
} from "@/engine/challenges/challengeTypes";

export class ChallengeApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ChallengeApiError";
    this.status = status;
    this.code = code;
  }
}

const BASE = "/api/challenges";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    });
  } catch {
    throw new ChallengeApiError("Network error. Check your connection and try again.", 0);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const obj = (payload ?? {}) as { error?: unknown; code?: unknown };
    const fallback =
      response.status === 429
        ? "Too many submissions. Wait a moment and try again."
        : response.status === 413
          ? "This architecture is too large to submit."
          : `Request failed (${response.status}).`;
    throw new ChallengeApiError(
      typeof obj.error === "string" ? obj.error : fallback,
      response.status,
      typeof obj.code === "string" ? obj.code : undefined
    );
  }
  return payload as T;
}

const enc = encodeURIComponent;

export async function fetchChallengeProgress(): Promise<ChallengeProgressOverview> {
  return (await request<{ progress: ChallengeProgressOverview }>(`${BASE}/progress`)).progress;
}

export async function startChallenge(challengeId: string): Promise<ChallengeProgress> {
  return (await request<{ progress: ChallengeProgress }>(`${BASE}/${enc(challengeId)}/start`, { method: "POST", body: "{}" })).progress;
}

export async function listChallengeAttempts(
  challengeId: string
): Promise<{ attempts: ChallengeAttemptSummary[]; progress: ChallengeProgress }> {
  return request(`${BASE}/${enc(challengeId)}/attempts`);
}

export async function submitChallengeAttempt(
  challengeId: string,
  document: unknown
): Promise<{ attempt: ChallengeAttemptDetail; progress: ChallengeProgress }> {
  return request(`${BASE}/${enc(challengeId)}/attempts`, { method: "POST", body: JSON.stringify({ document }) });
}

export async function getChallengeAttempt(challengeId: string, attemptId: string): Promise<ChallengeAttemptDetail> {
  return (await request<{ attempt: ChallengeAttemptDetail }>(`${BASE}/${enc(challengeId)}/attempts/${enc(attemptId)}`)).attempt;
}
