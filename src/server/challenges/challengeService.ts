import { randomUUID } from "node:crypto";
import {
  getDatabaseAdapter,
  parseJsonValue,
  toIsoTimestamp,
  toNullableIsoTimestamp,
} from "@/server/database";
import { ServiceError } from "@/server/learning/learningService";
import {
  assessChallenge,
  buildProgressOverview,
  CHALLENGE_LIMITS,
  getChallenge,
  type AssessmentResult,
  type ChallengeAttemptDetail,
  type ChallengeAttemptSummary,
  type ChallengeDefinition,
  type ChallengeProgress,
  type ChallengeProgressOverview,
  type ChallengeStatus,
} from "@/engine/challenges";
import { WORKBENCH_LIMITS } from "@/engine/workbench/workbenchTypes";
import {
  getAttemptRowById,
  getProgressRow,
  insertAttemptRow,
  insertProgressIfAbsent,
  listAttemptRows,
  listProgressRows,
  pruneAttemptRows,
  upsertProgressRow,
  type ChallengeAttemptDetailRow,
  type ChallengeAttemptRow,
  type ChallengeDbOptions,
  type ChallengeProgressRow,
} from "./challengeRepository";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;

export const MAX_ATTEMPTS_PER_CHALLENGE = CHALLENGE_LIMITS.maxAttemptsPerChallenge;
/** Largest accepted `{ document }` request body: the document cap plus envelope overhead. */
export const MAX_CHALLENGE_SUBMISSION_BYTES = WORKBENCH_LIMITS.maxDocumentBytes + 1024;

export function isValidChallengeId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export function isValidAttemptId(id: string): boolean {
  return ID_PATTERN.test(id);
}

/** Resolves a challenge from a path segment, or throws a 404. */
export function requireChallenge(challengeId: string): ChallengeDefinition {
  const challenge = isValidChallengeId(challengeId) ? getChallenge(challengeId) : null;
  if (!challenge) throw new ServiceError("Challenge not found.", 404, "CHALLENGE_NOT_FOUND");
  return challenge;
}

function notStarted(challengeId: string): ChallengeProgress {
  return {
    challengeId,
    status: "not-started",
    bestScore: null,
    attemptCount: 0,
    startedAtIso: null,
    completedAtIso: null,
    lastAttemptAtIso: null,
  };
}

function toNumberOrNull(value: number | string | null): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toStatus(value: string): ChallengeStatus {
  return value === "completed" ? "completed" : value === "not-started" ? "not-started" : "in-progress";
}

function rowToProgress(row: ChallengeProgressRow): ChallengeProgress {
  return {
    challengeId: row.challenge_id,
    status: toStatus(row.status),
    bestScore: toNumberOrNull(row.best_score),
    attemptCount: Number(row.attempt_count) || 0,
    startedAtIso: toNullableIsoTimestamp(row.started_at) ?? null,
    completedAtIso: toNullableIsoTimestamp(row.completed_at) ?? null,
    lastAttemptAtIso: toNullableIsoTimestamp(row.last_attempt_at) ?? null,
  };
}

function rowToSummary(row: ChallengeAttemptRow): ChallengeAttemptSummary {
  return {
    attemptId: row.id,
    challengeId: row.challenge_id,
    challengeVersion: Number(row.challenge_version),
    assessmentVersion: row.assessment_version,
    score: toNumberOrNull(row.score),
    passed: row.passed === true || Number(row.passed) === 1,
    status: row.status === "invalid" ? "invalid" : "assessed",
    documentFingerprint: row.document_fingerprint,
    createdAtIso: toIsoTimestamp(row.created_at),
  };
}

function rowToDetail(row: ChallengeAttemptDetailRow): ChallengeAttemptDetail {
  try {
    const result = parseJsonValue<AssessmentResult>(row.result_json, "result_json");
    const document = parseJsonValue<unknown>(row.document_json, "document_json");
    if (typeof result !== "object" || result === null || !Array.isArray(result.criteria)) {
      throw new Error("malformed result");
    }
    return { ...rowToSummary(row), result, document };
  } catch {
    throw new ServiceError("This attempt could not be read.", 500, "CHALLENGE_ATTEMPT_CORRUPT");
  }
}

export async function getChallengeProgressOverview(
  learnerId: string | null,
  options?: ChallengeDbOptions
): Promise<ChallengeProgressOverview> {
  if (!learnerId) return buildProgressOverview([]);
  const rows = await listProgressRows(learnerId, options);
  // Progress for challenges that no longer exist is ignored.
  const progress = rows.filter((r) => getChallenge(r.challenge_id) !== null).map(rowToProgress);
  return buildProgressOverview(progress);
}

export async function getChallengeProgress(
  learnerId: string | null,
  challengeId: string,
  options?: ChallengeDbOptions
): Promise<ChallengeProgress> {
  const challenge = requireChallenge(challengeId);
  if (!learnerId) return notStarted(challenge.id);
  const row = await getProgressRow(learnerId, challenge.id, getDatabaseAdapter(options));
  return row ? rowToProgress(row) : notStarted(challenge.id);
}

export interface ChallengeWriteOptions extends ChallengeDbOptions {
  readonly nowIso?: string;
}

/** Marks a challenge as started (idempotent: an existing row, completed or not, is left alone). */
export async function startChallengeForLearner(
  learnerId: string,
  challengeId: string,
  options: ChallengeWriteOptions = {}
): Promise<ChallengeProgress> {
  const challenge = requireChallenge(challengeId);
  const nowIso = options.nowIso ?? new Date().toISOString();
  const adapter = getDatabaseAdapter(options);
  return adapter.transaction(async (tx) => {
    await insertProgressIfAbsent(tx, { learnerId, challengeId: challenge.id, nowIso });
    const row = await getProgressRow(learnerId, challenge.id, tx);
    return row ? rowToProgress(row) : notStarted(challenge.id);
  });
}

export async function listChallengeAttemptsForLearner(
  learnerId: string | null,
  challengeId: string,
  options?: ChallengeDbOptions
): Promise<{ attempts: ChallengeAttemptSummary[]; progress: ChallengeProgress }> {
  const challenge = requireChallenge(challengeId);
  if (!learnerId) return { attempts: [], progress: notStarted(challenge.id) };
  const [rows, progress] = await Promise.all([
    listAttemptRows(learnerId, challenge.id, options),
    getChallengeProgress(learnerId, challenge.id, options),
  ]);
  return { attempts: rows.map(rowToSummary), progress };
}

export async function getChallengeAttemptForLearner(
  learnerId: string | null,
  challengeId: string,
  attemptId: string,
  options?: ChallengeDbOptions
): Promise<ChallengeAttemptDetail> {
  const challenge = requireChallenge(challengeId);
  const notFound = new ServiceError("Attempt not found.", 404, "CHALLENGE_ATTEMPT_NOT_FOUND");
  if (!learnerId || !isValidAttemptId(attemptId)) throw notFound;
  const row = await getAttemptRowById(attemptId, options);
  // Another learner's attempt, or one for a different challenge, is indistinguishable from a missing one.
  if (!row || row.learner_id !== learnerId || row.challenge_id !== challenge.id) throw notFound;
  return rowToDetail(row);
}

export interface SubmitAttemptOptions extends ChallengeWriteOptions {
  /** Overrides the generated attempt id (tests). */
  readonly attemptId?: string;
  /** Overrides the per-challenge attempt retention (tests). */
  readonly maxAttempts?: number;
}

/**
 * Server-authoritative submission: the assessment is recomputed here from the
 * submitted document; nothing score-like from the client is read.
 */
export async function submitChallengeAttemptForLearner(
  learnerId: string,
  challengeId: string,
  document: unknown,
  options: SubmitAttemptOptions = {}
): Promise<{ attempt: ChallengeAttemptDetail; progress: ChallengeProgress }> {
  const challenge = requireChallenge(challengeId);
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    throw new ServiceError("Submit an architecture document.", 400, "INVALID_DOCUMENT");
  }
  const documentJson = JSON.stringify(document);
  if (new TextEncoder().encode(documentJson).length > WORKBENCH_LIMITS.maxDocumentBytes) {
    throw new ServiceError("This architecture is too large to submit.", 413, "DOCUMENT_TOO_LARGE");
  }

  const result = assessChallenge(challenge, JSON.parse(documentJson) as unknown);
  const resultJson = JSON.stringify(result);
  const nowIso = options.nowIso ?? new Date().toISOString();
  const attemptId = options.attemptId ?? `att-${randomUUID()}`;
  if (!isValidAttemptId(attemptId)) {
    throw new ServiceError("Invalid attempt id.", 400, "INVALID_ATTEMPT_ID");
  }
  const adapter = getDatabaseAdapter(options);

  const progress = await adapter.transaction(async (tx) => {
    await insertAttemptRow(tx, {
      id: attemptId,
      learnerId,
      challengeId: challenge.id,
      challengeVersion: result.challengeVersion,
      assessmentVersion: result.assessmentVersion,
      status: result.status,
      score: result.score,
      passed: result.passed,
      documentFingerprint: result.documentFingerprint,
      documentJson,
      resultJson,
      createdAtIso: nowIso,
    });
    await pruneAttemptRows(tx, learnerId, challenge.id, options.maxAttempts ?? MAX_ATTEMPTS_PER_CHALLENGE);

    const existing = await getProgressRow(learnerId, challenge.id, tx);
    const prior = existing ? rowToProgress(existing) : notStarted(challenge.id);
    // Completion is sticky: a later failed attempt never un-completes a challenge.
    const completed = prior.status === "completed" || result.passed;
    const bestScore =
      result.score === null
        ? prior.bestScore
        : prior.bestScore === null
          ? result.score
          : Math.max(prior.bestScore, result.score);
    const next: ChallengeProgress = {
      challengeId: challenge.id,
      status: completed ? "completed" : "in-progress",
      bestScore,
      attemptCount: prior.attemptCount + 1,
      startedAtIso: prior.startedAtIso ?? nowIso,
      completedAtIso: prior.completedAtIso ?? (result.passed ? nowIso : null),
      lastAttemptAtIso: nowIso,
    };
    await upsertProgressRow(tx, {
      learnerId,
      challengeId: challenge.id,
      status: next.status,
      bestScore: next.bestScore,
      attemptCount: next.attemptCount,
      startedAtIso: next.startedAtIso ?? nowIso,
      completedAtIso: next.completedAtIso,
      lastAttemptAtIso: next.lastAttemptAtIso,
      nowIso,
    });
    // The upsert merges against the stored row; report what was actually stored.
    const stored = await getProgressRow(learnerId, challenge.id, tx);
    return stored ? rowToProgress(stored) : next;
  });

  return {
    attempt: {
      attemptId,
      challengeId: challenge.id,
      challengeVersion: result.challengeVersion,
      assessmentVersion: result.assessmentVersion,
      score: result.score,
      passed: result.passed,
      status: result.status,
      documentFingerprint: result.documentFingerprint,
      createdAtIso: nowIso,
      result,
      document: JSON.parse(documentJson) as unknown,
    },
    progress,
  };
}
