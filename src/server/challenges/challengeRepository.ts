import {
  getDatabaseAdapter,
  type DatabaseConnectionOptions,
  type DatabaseQueryRunner,
} from "@/server/database";

export type ChallengeDbOptions = DatabaseConnectionOptions;

export interface ChallengeProgressRow {
  readonly learner_id: string;
  readonly challenge_id: string;
  readonly status: string;
  readonly best_score: number | string | null;
  readonly attempt_count: number | string;
  readonly started_at: unknown;
  readonly completed_at: unknown;
  readonly last_attempt_at: unknown;
  readonly updated_at: unknown;
}

export interface ChallengeAttemptRow {
  readonly id: string;
  readonly learner_id: string;
  readonly challenge_id: string;
  readonly challenge_version: number | string;
  readonly assessment_version: string;
  readonly status: string;
  readonly score: number | string | null;
  readonly passed: number | string | boolean;
  readonly document_fingerprint: string;
  readonly created_at: unknown;
}

export interface ChallengeAttemptDetailRow extends ChallengeAttemptRow {
  readonly document_json: unknown;
  readonly result_json: unknown;
}

const PROGRESS_COLUMNS =
  "learner_id, challenge_id, status, best_score, attempt_count, started_at, completed_at, last_attempt_at, updated_at";
const ATTEMPT_COLUMNS =
  "id, learner_id, challenge_id, challenge_version, assessment_version, status, score, passed, document_fingerprint, created_at";

export async function listProgressRows(
  learnerId: string,
  options?: ChallengeDbOptions
): Promise<ChallengeProgressRow[]> {
  return getDatabaseAdapter(options).queryAll<ChallengeProgressRow>(
    `SELECT ${PROGRESS_COLUMNS} FROM challenge_progress WHERE learner_id = ? ORDER BY challenge_id ASC`,
    [learnerId]
  );
}

export async function getProgressRow(
  learnerId: string,
  challengeId: string,
  runner: DatabaseQueryRunner
): Promise<ChallengeProgressRow | null> {
  return runner.queryOne<ChallengeProgressRow>(
    `SELECT ${PROGRESS_COLUMNS} FROM challenge_progress WHERE learner_id = ? AND challenge_id = ?`,
    [learnerId, challengeId]
  );
}

/** Creates the row as in-progress when absent; never changes an existing row. */
export async function insertProgressIfAbsent(
  runner: DatabaseQueryRunner,
  input: { readonly learnerId: string; readonly challengeId: string; readonly nowIso: string }
): Promise<void> {
  await runner.execute(
    `INSERT INTO challenge_progress
       (learner_id, challenge_id, status, best_score, attempt_count, started_at, completed_at, last_attempt_at, updated_at)
     VALUES (?, ?, 'in-progress', NULL, 0, ?, NULL, NULL, ?)
     ON CONFLICT (learner_id, challenge_id) DO NOTHING`,
    [input.learnerId, input.challengeId, input.nowIso, input.nowIso]
  );
}

export async function upsertProgressRow(
  runner: DatabaseQueryRunner,
  input: {
    readonly learnerId: string;
    readonly challengeId: string;
    readonly status: string;
    readonly bestScore: number | null;
    readonly attemptCount: number;
    readonly startedAtIso: string;
    readonly completedAtIso: string | null;
    readonly lastAttemptAtIso: string | null;
    readonly nowIso: string;
  }
): Promise<void> {
  await runner.execute(
    `INSERT INTO challenge_progress
       (learner_id, challenge_id, status, best_score, attempt_count, started_at, completed_at, last_attempt_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (learner_id, challenge_id) DO UPDATE SET
       -- Merged against the stored row (not a value read earlier) so concurrent
       -- submissions cannot regress best_score, lose an attempt or un-complete.
       status = CASE
         WHEN challenge_progress.status = 'completed' OR excluded.status = 'completed' THEN 'completed'
         ELSE excluded.status
       END,
       best_score = CASE
         WHEN challenge_progress.best_score IS NULL THEN excluded.best_score
         WHEN excluded.best_score IS NULL THEN challenge_progress.best_score
         WHEN excluded.best_score > challenge_progress.best_score THEN excluded.best_score
         ELSE challenge_progress.best_score
       END,
       attempt_count = challenge_progress.attempt_count + 1,
       started_at = COALESCE(challenge_progress.started_at, excluded.started_at),
       completed_at = COALESCE(challenge_progress.completed_at, excluded.completed_at),
       last_attempt_at = excluded.last_attempt_at,
       updated_at = excluded.updated_at`,
    [
      input.learnerId,
      input.challengeId,
      input.status,
      input.bestScore,
      input.attemptCount,
      input.startedAtIso,
      input.completedAtIso,
      input.lastAttemptAtIso,
      input.nowIso,
    ]
  );
}

export async function insertAttemptRow(
  runner: DatabaseQueryRunner,
  input: {
    readonly id: string;
    readonly learnerId: string;
    readonly challengeId: string;
    readonly challengeVersion: number;
    readonly assessmentVersion: string;
    readonly status: string;
    readonly score: number | null;
    readonly passed: boolean;
    readonly documentFingerprint: string;
    readonly documentJson: string;
    readonly resultJson: string;
    readonly createdAtIso: string;
  }
): Promise<void> {
  await runner.execute(
    `INSERT INTO challenge_attempts
       (id, learner_id, challenge_id, challenge_version, assessment_version, status, score, passed,
        document_fingerprint, document_json, result_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.learnerId,
      input.challengeId,
      input.challengeVersion,
      input.assessmentVersion,
      input.status,
      input.score,
      input.passed ? 1 : 0,
      input.documentFingerprint,
      input.documentJson,
      input.resultJson,
      input.createdAtIso,
    ]
  );
}

/** Keeps the newest `keep` attempts for one learner and challenge. */
export async function pruneAttemptRows(
  runner: DatabaseQueryRunner,
  learnerId: string,
  challengeId: string,
  keep: number
): Promise<void> {
  await runner.execute(
    `DELETE FROM challenge_attempts
     WHERE learner_id = ? AND challenge_id = ?
       AND id NOT IN (
         SELECT id FROM challenge_attempts
         WHERE learner_id = ? AND challenge_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ?
       )`,
    [learnerId, challengeId, learnerId, challengeId, keep]
  );
}

export async function listAttemptRows(
  learnerId: string,
  challengeId: string,
  options?: ChallengeDbOptions
): Promise<ChallengeAttemptRow[]> {
  return getDatabaseAdapter(options).queryAll<ChallengeAttemptRow>(
    `SELECT ${ATTEMPT_COLUMNS} FROM challenge_attempts
     WHERE learner_id = ? AND challenge_id = ?
     ORDER BY created_at DESC, id DESC`,
    [learnerId, challengeId]
  );
}

/** Returns the row regardless of owner; callers MUST check `learner_id`. */
export async function getAttemptRowById(
  id: string,
  options?: ChallengeDbOptions
): Promise<ChallengeAttemptDetailRow | null> {
  return getDatabaseAdapter(options).queryOne<ChallengeAttemptDetailRow>(
    `SELECT ${ATTEMPT_COLUMNS}, document_json, result_json FROM challenge_attempts WHERE id = ?`,
    [id]
  );
}
