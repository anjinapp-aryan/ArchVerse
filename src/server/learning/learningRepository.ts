import {
  AssessmentAttemptRecordSchema,
  PersistedLearnerProgressStateSchema,
} from "@/engine/learning";
import type {
  AssessmentAttemptRecord,
  LessonProgressRecord,
  PathEnrollmentRecord,
  PersistedLearnerProgressState,
  ResumeTarget,
} from "@/engine/learning";
import {
  getDatabaseAdapter,
  parseJsonValue,
  toIsoTimestamp,
  toNullableIsoTimestamp,
  type DatabaseConnectionOptions,
} from "@/server/database";

interface EnrollmentRow {
  readonly path_id: string;
  readonly enrolled_at: unknown;
  readonly last_accessed_at: unknown;
}

interface LessonProgressRow {
  readonly lesson_id: string;
  readonly path_id: string;
  readonly course_id: string;
  readonly module_id: string;
  readonly status: "not-started" | "in-progress" | "completed";
  readonly visited_chapter_ids_json: unknown;
  readonly completed_chapter_ids_json: unknown;
  readonly visited_step_ids_json: unknown;
  readonly completed_activity_ids_json: unknown;
  readonly visited_lld_blueprint_ids_json: unknown;
  readonly last_chapter_id: string | null;
  readonly last_time_ms: number | null;
  readonly started_at: unknown;
  readonly completed_at: unknown;
  readonly updated_at: unknown;
}

interface AssessmentAttemptRow {
  readonly attempt_id: string;
  readonly assessment_id: string;
  readonly submission_key: string | null;
  readonly submitted_at: unknown;
  readonly answers_json: unknown;
  readonly score: number;
  readonly max_score: number;
  readonly score_pct: number;
  readonly passed: number;
  readonly question_results_json: unknown;
}

interface ResumeStateRow {
  readonly path_id: string;
  readonly course_id: string;
  readonly module_id: string;
  readonly lesson_id: string;
  readonly chapter_id: string | null;
  readonly time_ms: number | null;
  readonly phase5_lesson_id: string | null;
  readonly lld_blueprint_id: string | null;
  readonly updated_at: unknown;
}

function toDbOptions(
  dbPathOrOptions?: string | DatabaseConnectionOptions
): DatabaseConnectionOptions | undefined {
  if (typeof dbPathOrOptions === "string") {
    return { dbPath: dbPathOrOptions };
  }
  return dbPathOrOptions;
}

function maxIso(a: string | undefined, b: string): string {
  if (!a) return b;
  return a >= b ? a : b;
}

function parseJsonStringArray(raw: unknown): string[] {
  const parsed = parseJsonValue<unknown>(raw, "string_array");
  if (!Array.isArray(parsed)) {
    throw new Error("Expected JSON array column in learning table");
  }
  return parsed.map((item) => String(item));
}

function rowToAssessmentAttempt(
  row: AssessmentAttemptRow
): AssessmentAttemptRecord {
  return AssessmentAttemptRecordSchema.parse({
    attemptId: row.attempt_id,
    assessmentId: row.assessment_id,
    ...(row.submission_key !== null
      ? { submissionKey: row.submission_key }
      : {}),
    submittedAtIso: toIsoTimestamp(row.submitted_at),
    answers: parseJsonValue<Record<string, string[]>>(
      row.answers_json,
      "answers_json"
    ),
    score: Number(row.score),
    maxScore: Number(row.max_score),
    scorePct: Number(row.score_pct),
    passed: Number(row.passed) === 1,
    questionResults: parseJsonValue<unknown[]>(
      row.question_results_json,
      "question_results_json"
    ),
  });
}

/**
 * Hydrates a learner's complete persisted progress state from SQLite or
 * PostgreSQL and validates it against `PersistedLearnerProgressStateSchema`.
 */
export async function getPersistedProgressState(
  learnerId: string,
  dbPathOrOptions?: string | DatabaseConnectionOptions
): Promise<PersistedLearnerProgressState> {
  if (!learnerId || learnerId.trim().length === 0) {
    throw new Error("learnerId must be a non-empty string");
  }

  const adapter = getDatabaseAdapter(toDbOptions(dbPathOrOptions));
  let latestUpdatedAt: string | undefined;

  const enrollmentRows = await adapter.queryAll<EnrollmentRow>(
    `SELECT path_id, enrolled_at, last_accessed_at
     FROM enrollments
     WHERE learner_id = ?
     ORDER BY enrolled_at ASC`,
    [learnerId]
  );

  const enrollments: Record<string, PathEnrollmentRecord> = {};
  for (const row of enrollmentRows) {
    const enrolledAtIso = toIsoTimestamp(row.enrolled_at);
    const lastAccessedAtIso = toIsoTimestamp(row.last_accessed_at);
    enrollments[row.path_id] = {
      pathId: row.path_id,
      enrolledAtIso,
      lastAccessedAtIso,
    };
    latestUpdatedAt = maxIso(latestUpdatedAt, lastAccessedAtIso);
  }

  const progressRows = await adapter.queryAll<LessonProgressRow>(
    `SELECT lesson_id, path_id, course_id, module_id, status,
            visited_chapter_ids_json, completed_chapter_ids_json,
            visited_step_ids_json, completed_activity_ids_json,
            visited_lld_blueprint_ids_json,
            last_chapter_id, last_time_ms, started_at, completed_at, updated_at
     FROM lesson_progress
     WHERE learner_id = ?`,
    [learnerId]
  );

  const lessonProgress: Record<string, LessonProgressRecord> = {};
  for (const row of progressRows) {
    const startedAtIso = toNullableIsoTimestamp(row.started_at);
    const completedAtIso = toNullableIsoTimestamp(row.completed_at);
    const updatedAtIso = toIsoTimestamp(row.updated_at);
    lessonProgress[row.lesson_id] = {
      lessonId: row.lesson_id,
      pathId: row.path_id,
      courseId: row.course_id,
      moduleId: row.module_id,
      status: row.status,
      visitedChapterIds: parseJsonStringArray(row.visited_chapter_ids_json),
      completedChapterIds: parseJsonStringArray(row.completed_chapter_ids_json),
      visitedStepIds: parseJsonStringArray(row.visited_step_ids_json),
      completedActivityIds: parseJsonStringArray(
        row.completed_activity_ids_json
      ),
      visitedLldBlueprintIds: parseJsonStringArray(
        row.visited_lld_blueprint_ids_json
      ),
      ...(row.last_chapter_id !== null
        ? { lastChapterId: row.last_chapter_id }
        : {}),
      ...(row.last_time_ms !== null
        ? { lastTimeMs: Number(row.last_time_ms) }
        : {}),
      ...(startedAtIso !== undefined ? { startedAtIso } : {}),
      ...(completedAtIso !== undefined ? { completedAtIso } : {}),
      updatedAtIso,
    };
    latestUpdatedAt = maxIso(latestUpdatedAt, updatedAtIso);
  }

  const attemptOrderBy =
    adapter.dialect === "postgres"
      ? "submitted_at ASC, seq_num ASC"
      : "submitted_at ASC, rowid ASC";
  const attemptRows = await adapter.queryAll<AssessmentAttemptRow>(
    `SELECT attempt_id, assessment_id, submission_key, submitted_at,
            answers_json, score, max_score, score_pct, passed, question_results_json
     FROM assessment_attempts
     WHERE learner_id = ?
     ORDER BY ${attemptOrderBy}`,
    [learnerId]
  );

  const attempts = attemptRows.map((row) => {
    const attempt = rowToAssessmentAttempt(row);
    latestUpdatedAt = maxIso(latestUpdatedAt, attempt.submittedAtIso);
    return attempt;
  });

  const resumeRow = await adapter.queryOne<ResumeStateRow>(
    `SELECT path_id, course_id, module_id, lesson_id,
            chapter_id, time_ms, phase5_lesson_id, lld_blueprint_id, updated_at
     FROM resume_state
     WHERE learner_id = ?`,
    [learnerId]
  );

  let lastResumeTarget: ResumeTarget | undefined;
  if (resumeRow) {
    const resumeUpdatedAtIso = toIsoTimestamp(resumeRow.updated_at);
    lastResumeTarget = {
      pathId: resumeRow.path_id,
      courseId: resumeRow.course_id,
      moduleId: resumeRow.module_id,
      lessonId: resumeRow.lesson_id,
      ...(resumeRow.chapter_id !== null
        ? { chapterId: resumeRow.chapter_id }
        : {}),
      ...(resumeRow.time_ms !== null
        ? { timeMs: Number(resumeRow.time_ms) }
        : {}),
      ...(resumeRow.phase5_lesson_id !== null
        ? { phase5LessonId: resumeRow.phase5_lesson_id }
        : {}),
      ...(resumeRow.lld_blueprint_id !== null
        ? { lldBlueprintId: resumeRow.lld_blueprint_id }
        : {}),
      updatedAtIso: resumeUpdatedAtIso,
    };
    latestUpdatedAt = maxIso(latestUpdatedAt, resumeUpdatedAtIso);
  }

  return PersistedLearnerProgressStateSchema.parse({
    learnerId,
    schemaVersion: 1,
    enrollments,
    lessonProgress,
    attempts,
    ...(lastResumeTarget !== undefined ? { lastResumeTarget } : {}),
    ...(latestUpdatedAt !== undefined ? { updatedAtIso: latestUpdatedAt } : {}),
  });
}

export async function upsertEnrollment(
  learnerId: string,
  enrollment: PathEnrollmentRecord,
  dbPathOrOptions?: string | DatabaseConnectionOptions
): Promise<void> {
  const adapter = getDatabaseAdapter(toDbOptions(dbPathOrOptions));
  await adapter.execute(
    `INSERT INTO enrollments (learner_id, path_id, enrolled_at, last_accessed_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (learner_id, path_id) DO UPDATE SET
       enrolled_at = CASE
         WHEN excluded.enrolled_at < enrollments.enrolled_at
         THEN excluded.enrolled_at
         ELSE enrollments.enrolled_at
       END,
       last_accessed_at = CASE
         WHEN excluded.last_accessed_at > enrollments.last_accessed_at
         THEN excluded.last_accessed_at
         ELSE enrollments.last_accessed_at
       END`,
    [
      learnerId,
      enrollment.pathId,
      enrollment.enrolledAtIso,
      enrollment.lastAccessedAtIso,
    ]
  );
}

export async function upsertLessonProgress(
  learnerId: string,
  record: LessonProgressRecord,
  dbPathOrOptions?: string | DatabaseConnectionOptions
): Promise<void> {
  const adapter = getDatabaseAdapter(toDbOptions(dbPathOrOptions));
  await adapter.execute(
    `INSERT INTO lesson_progress (
       learner_id, lesson_id, path_id, course_id, module_id, status,
       visited_chapter_ids_json, completed_chapter_ids_json,
       visited_step_ids_json, completed_activity_ids_json,
       visited_lld_blueprint_ids_json,
       last_chapter_id, last_time_ms, started_at, completed_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (learner_id, lesson_id) DO UPDATE SET
       path_id = excluded.path_id,
       course_id = excluded.course_id,
       module_id = excluded.module_id,
       status = excluded.status,
       visited_chapter_ids_json = excluded.visited_chapter_ids_json,
       completed_chapter_ids_json = excluded.completed_chapter_ids_json,
       visited_step_ids_json = excluded.visited_step_ids_json,
       completed_activity_ids_json = excluded.completed_activity_ids_json,
       visited_lld_blueprint_ids_json = excluded.visited_lld_blueprint_ids_json,
       last_chapter_id = excluded.last_chapter_id,
       last_time_ms = excluded.last_time_ms,
       started_at = excluded.started_at,
       completed_at = excluded.completed_at,
       updated_at = excluded.updated_at`,
    [
      learnerId,
      record.lessonId,
      record.pathId,
      record.courseId,
      record.moduleId,
      record.status,
      JSON.stringify(record.visitedChapterIds),
      JSON.stringify(record.completedChapterIds),
      JSON.stringify(record.visitedStepIds),
      JSON.stringify(record.completedActivityIds),
      JSON.stringify(record.visitedLldBlueprintIds),
      record.lastChapterId ?? null,
      record.lastTimeMs ?? null,
      record.startedAtIso ?? null,
      record.completedAtIso ?? null,
      record.updatedAtIso,
    ]
  );
}

export async function upsertResumeState(
  learnerId: string,
  target: ResumeTarget,
  dbPathOrOptions?: string | DatabaseConnectionOptions
): Promise<void> {
  const adapter = getDatabaseAdapter(toDbOptions(dbPathOrOptions));
  await adapter.execute(
    `INSERT INTO resume_state (
       learner_id, path_id, course_id, module_id, lesson_id,
       chapter_id, time_ms, phase5_lesson_id, lld_blueprint_id, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (learner_id) DO UPDATE SET
       path_id = excluded.path_id,
       course_id = excluded.course_id,
       module_id = excluded.module_id,
       lesson_id = excluded.lesson_id,
       chapter_id = excluded.chapter_id,
       time_ms = excluded.time_ms,
       phase5_lesson_id = excluded.phase5_lesson_id,
       lld_blueprint_id = excluded.lld_blueprint_id,
       updated_at = excluded.updated_at`,
    [
      learnerId,
      target.pathId,
      target.courseId,
      target.moduleId,
      target.lessonId,
      target.chapterId ?? null,
      target.timeMs ?? null,
      target.phase5LessonId ?? null,
      target.lldBlueprintId ?? null,
      target.updatedAtIso,
    ]
  );
}

export async function findAttemptBySubmissionKey(
  learnerId: string,
  submissionKey: string,
  dbPathOrOptions?: string | DatabaseConnectionOptions
): Promise<AssessmentAttemptRecord | null> {
  const adapter = getDatabaseAdapter(toDbOptions(dbPathOrOptions));
  const row = await adapter.queryOne<AssessmentAttemptRow>(
    `SELECT attempt_id, assessment_id, submission_key, submitted_at,
            answers_json, score, max_score, score_pct, passed, question_results_json
     FROM assessment_attempts
     WHERE learner_id = ? AND submission_key = ?`,
    [learnerId, submissionKey]
  );

  return row ? rowToAssessmentAttempt(row) : null;
}

export async function listAssessmentAttemptsForAssessment(
  learnerId: string,
  assessmentId: string,
  dbPathOrOptions?: string | DatabaseConnectionOptions
): Promise<AssessmentAttemptRecord[]> {
  const adapter = getDatabaseAdapter(toDbOptions(dbPathOrOptions));
  const orderBy =
    adapter.dialect === "postgres"
      ? "submitted_at DESC, seq_num DESC"
      : "submitted_at DESC, rowid DESC";
  const rows = await adapter.queryAll<AssessmentAttemptRow>(
    `SELECT attempt_id, assessment_id, submission_key, submitted_at,
            answers_json, score, max_score, score_pct, passed, question_results_json
     FROM assessment_attempts
     WHERE learner_id = ? AND assessment_id = ?
     ORDER BY ${orderBy}`,
    [learnerId, assessmentId]
  );

  return rows.map(rowToAssessmentAttempt);
}

export async function insertAssessmentAttempt(
  learnerId: string,
  attempt: AssessmentAttemptRecord,
  dbPathOrOptions?: string | DatabaseConnectionOptions
): Promise<void> {
  const adapter = getDatabaseAdapter(toDbOptions(dbPathOrOptions));
  await adapter.execute(
    `INSERT INTO assessment_attempts (
       attempt_id, learner_id, assessment_id, submission_key, submitted_at,
       answers_json, score, max_score, score_pct, passed, question_results_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      attempt.attemptId,
      learnerId,
      attempt.assessmentId,
      attempt.submissionKey ?? null,
      attempt.submittedAtIso,
      JSON.stringify(attempt.answers),
      attempt.score,
      attempt.maxScore,
      attempt.scorePct,
      attempt.passed ? 1 : 0,
      JSON.stringify(attempt.questionResults),
    ]
  );
}
