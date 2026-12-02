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
import { getDatabase } from "./db";

interface EnrollmentRow {
  readonly path_id: string;
  readonly enrolled_at: string;
  readonly last_accessed_at: string;
}

interface LessonProgressRow {
  readonly lesson_id: string;
  readonly path_id: string;
  readonly course_id: string;
  readonly module_id: string;
  readonly status: "not-started" | "in-progress" | "completed";
  readonly visited_chapter_ids_json: string;
  readonly completed_chapter_ids_json: string;
  readonly visited_step_ids_json: string;
  readonly completed_activity_ids_json: string;
  readonly visited_lld_blueprint_ids_json: string;
  readonly last_chapter_id: string | null;
  readonly last_time_ms: number | null;
  readonly started_at: string | null;
  readonly completed_at: string | null;
  readonly updated_at: string;
}

interface AssessmentAttemptRow {
  readonly attempt_id: string;
  readonly assessment_id: string;
  readonly submission_key: string | null;
  readonly submitted_at: string;
  readonly answers_json: string;
  readonly score: number;
  readonly max_score: number;
  readonly score_pct: number;
  readonly passed: number;
  readonly question_results_json: string;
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
  readonly updated_at: string;
}

function maxIso(a: string | undefined, b: string): string {
  if (!a) return b;
  return a >= b ? a : b;
}

function parseJsonStringArray(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Expected JSON array column in SQLite learning table");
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
    submittedAtIso: row.submitted_at,
    answers: JSON.parse(row.answers_json) as Record<string, string[]>,
    score: row.score,
    maxScore: row.max_score,
    scorePct: row.score_pct,
    passed: row.passed === 1,
    questionResults: JSON.parse(row.question_results_json) as unknown[],
  });
}

/**
 * Hydrates a learner's complete persisted progress state from SQLite tables
 * and validates it against `PersistedLearnerProgressStateSchema`.
 */
export function getPersistedProgressState(
  learnerId: string,
  dbPath?: string
): PersistedLearnerProgressState {
  if (!learnerId || learnerId.trim().length === 0) {
    throw new Error("learnerId must be a non-empty string");
  }

  const db = getDatabase(dbPath);
  let latestUpdatedAt: string | undefined;

  const enrollmentRows = db
    .prepare(
      `SELECT path_id, enrolled_at, last_accessed_at
       FROM enrollments
       WHERE learner_id = ?
       ORDER BY enrolled_at ASC`
    )
    .all(learnerId) as unknown as EnrollmentRow[];

  const enrollments: Record<string, PathEnrollmentRecord> = {};
  for (const row of enrollmentRows) {
    enrollments[row.path_id] = {
      pathId: row.path_id,
      enrolledAtIso: row.enrolled_at,
      lastAccessedAtIso: row.last_accessed_at,
    };
    latestUpdatedAt = maxIso(latestUpdatedAt, row.last_accessed_at);
  }

  const progressRows = db
    .prepare(
      `SELECT lesson_id, path_id, course_id, module_id, status,
              visited_chapter_ids_json, completed_chapter_ids_json,
              visited_step_ids_json, completed_activity_ids_json,
              visited_lld_blueprint_ids_json,
              last_chapter_id, last_time_ms, started_at, completed_at, updated_at
       FROM lesson_progress
       WHERE learner_id = ?`
    )
    .all(learnerId) as unknown as LessonProgressRow[];

  const lessonProgress: Record<string, LessonProgressRecord> = {};
  for (const row of progressRows) {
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
      ...(row.last_time_ms !== null ? { lastTimeMs: row.last_time_ms } : {}),
      ...(row.started_at !== null ? { startedAtIso: row.started_at } : {}),
      ...(row.completed_at !== null
        ? { completedAtIso: row.completed_at }
        : {}),
      updatedAtIso: row.updated_at,
    };
    latestUpdatedAt = maxIso(latestUpdatedAt, row.updated_at);
  }

  const attemptRows = db
    .prepare(
      `SELECT attempt_id, assessment_id, submission_key, submitted_at,
              answers_json, score, max_score, score_pct, passed, question_results_json
       FROM assessment_attempts
       WHERE learner_id = ?
       ORDER BY submitted_at ASC, rowid ASC`
    )
    .all(learnerId) as unknown as AssessmentAttemptRow[];

  const attempts = attemptRows.map((row) => {
    latestUpdatedAt = maxIso(latestUpdatedAt, row.submitted_at);
    return rowToAssessmentAttempt(row);
  });

  const resumeRow = db
    .prepare(
      `SELECT path_id, course_id, module_id, lesson_id,
              chapter_id, time_ms, phase5_lesson_id, lld_blueprint_id, updated_at
       FROM resume_state
       WHERE learner_id = ?`
    )
    .get(learnerId) as ResumeStateRow | undefined;

  let lastResumeTarget: ResumeTarget | undefined;
  if (resumeRow) {
    lastResumeTarget = {
      pathId: resumeRow.path_id,
      courseId: resumeRow.course_id,
      moduleId: resumeRow.module_id,
      lessonId: resumeRow.lesson_id,
      ...(resumeRow.chapter_id !== null
        ? { chapterId: resumeRow.chapter_id }
        : {}),
      ...(resumeRow.time_ms !== null ? { timeMs: resumeRow.time_ms } : {}),
      ...(resumeRow.phase5_lesson_id !== null
        ? { phase5LessonId: resumeRow.phase5_lesson_id }
        : {}),
      ...(resumeRow.lld_blueprint_id !== null
        ? { lldBlueprintId: resumeRow.lld_blueprint_id }
        : {}),
      updatedAtIso: resumeRow.updated_at,
    };
    latestUpdatedAt = maxIso(latestUpdatedAt, resumeRow.updated_at);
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

export function upsertEnrollment(
  learnerId: string,
  enrollment: PathEnrollmentRecord,
  dbPath?: string
): void {
  const db = getDatabase(dbPath);
  db.prepare(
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
       END`
  ).run(
    learnerId,
    enrollment.pathId,
    enrollment.enrolledAtIso,
    enrollment.lastAccessedAtIso
  );
}

export function upsertLessonProgress(
  learnerId: string,
  record: LessonProgressRecord,
  dbPath?: string
): void {
  const db = getDatabase(dbPath);
  db.prepare(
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
       updated_at = excluded.updated_at`
  ).run(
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
    record.updatedAtIso
  );
}

export function upsertResumeState(
  learnerId: string,
  target: ResumeTarget,
  dbPath?: string
): void {
  const db = getDatabase(dbPath);
  db.prepare(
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
       updated_at = excluded.updated_at`
  ).run(
    learnerId,
    target.pathId,
    target.courseId,
    target.moduleId,
    target.lessonId,
    target.chapterId ?? null,
    target.timeMs ?? null,
    target.phase5LessonId ?? null,
    target.lldBlueprintId ?? null,
    target.updatedAtIso
  );
}

export function findAttemptBySubmissionKey(
  learnerId: string,
  submissionKey: string,
  dbPath?: string
): AssessmentAttemptRecord | null {
  const db = getDatabase(dbPath);
  const row = db
    .prepare(
      `SELECT attempt_id, assessment_id, submission_key, submitted_at,
              answers_json, score, max_score, score_pct, passed, question_results_json
       FROM assessment_attempts
       WHERE learner_id = ? AND submission_key = ?`
    )
    .get(learnerId, submissionKey) as AssessmentAttemptRow | undefined;

  return row ? rowToAssessmentAttempt(row) : null;
}

export function listAssessmentAttemptsForAssessment(
  learnerId: string,
  assessmentId: string,
  dbPath?: string
): AssessmentAttemptRecord[] {
  const db = getDatabase(dbPath);
  const rows = db
    .prepare(
      `SELECT attempt_id, assessment_id, submission_key, submitted_at,
              answers_json, score, max_score, score_pct, passed, question_results_json
       FROM assessment_attempts
       WHERE learner_id = ? AND assessment_id = ?
       ORDER BY submitted_at DESC, rowid DESC`
    )
    .all(learnerId, assessmentId) as unknown as AssessmentAttemptRow[];

  return rows.map(rowToAssessmentAttempt);
}

export function insertAssessmentAttempt(
  learnerId: string,
  attempt: AssessmentAttemptRecord,
  dbPath?: string
): void {
  const db = getDatabase(dbPath);
  db.prepare(
    `INSERT INTO assessment_attempts (
       attempt_id, learner_id, assessment_id, submission_key, submitted_at,
       answers_json, score, max_score, score_pct, passed, question_results_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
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
    JSON.stringify(attempt.questionResults)
  );
}
