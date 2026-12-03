import {
  applyLessonProgressUpdate,
  applyPathEnrollment,
  buildDashboardSummary,
  createEmptyLearnerProgressState,
  gradeAssessmentSubmission,
  LessonProgressUpdateInputSchema,
  recordAssessmentAttempt,
  stripAssessmentAnswers,
  SubmitAssessmentInputSchema,
} from "@/engine/learning";
import {
  getDynamicAssessment,
  getDynamicCatalogLearningPaths,
  getDynamicCurriculumLesson,
  listDynamicCatalogAssessments,
} from "@/server/factory/publishedCatalogBridge";
import type {
  AssessmentAttemptRecord,
  AssessmentAttemptSummary,
  CurriculumLessonDefinition,
  DashboardSummary,
  LearningPath,
  LessonProgressRecord,
  PathEnrollmentRecord,
  PersistedLearnerProgressState,
  PublicAssessmentDefinition,
} from "@/engine/learning";
import { getDatabase, withTransaction } from "./db";
import {
  findAttemptBySubmissionKey,
  getPersistedProgressState,
  insertAssessmentAttempt,
  listAssessmentAttemptsForAssessment,
  upsertEnrollment,
  upsertLessonProgress,
  upsertResumeState,
} from "./learningRepository";

export interface ServiceOptions {
  readonly dbPath?: string;
}

export class ServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ServiceError";
    this.status = status;
    this.code = code;
  }
}

export interface EnrollResult {
  readonly enrollment: PathEnrollmentRecord;
  readonly state: PersistedLearnerProgressState;
  readonly dashboard: DashboardSummary;
}

export interface SyncProgressResult {
  readonly lessonProgress: LessonProgressRecord;
  readonly state: PersistedLearnerProgressState;
  readonly dashboard: DashboardSummary;
}

export interface PublicAssessmentWithHistory {
  readonly assessment: PublicAssessmentDefinition;
  readonly attempts: readonly AssessmentAttemptSummary[];
  readonly bestScorePct: number | null;
  readonly passed: boolean;
}

export interface SubmitAssessmentResult {
  readonly attempt: AssessmentAttemptRecord;
  readonly deduplicated: boolean;
  readonly dashboard: DashboardSummary;
}

export { getPersistedProgressState };

export function listPublishedCatalogPaths(
  options?: ServiceOptions
): readonly LearningPath[] {
  return getDynamicCatalogLearningPaths(options).filter(
    (path) => path.status === "published"
  );
}

function getDynamicCatalogContext(options?: ServiceOptions) {
  return {
    paths: getDynamicCatalogLearningPaths(options),
    assessments: listDynamicCatalogAssessments(options),
  };
}

function findLessonsLinkedToAssessment(
  assessmentId: string,
  primaryLessonId?: string,
  options?: ServiceOptions
): CurriculumLessonDefinition[] {
  const seen = new Set<string>();
  const lessons: CurriculumLessonDefinition[] = [];

  if (primaryLessonId) {
    const primary = getDynamicCurriculumLesson(primaryLessonId, options);
    if (primary && primary.status === "published") {
      seen.add(primary.id);
      lessons.push(primary);
    }
  }

  for (const path of getDynamicCatalogLearningPaths(options)) {
    if (path.status !== "published") continue;
    for (const course of path.courses) {
      if (course.status !== "published") continue;
      for (const mod of course.modules) {
        for (const lesson of mod.lessons) {
          if (lesson.status !== "published" || seen.has(lesson.id)) continue;
          const isRequired =
            lesson.completionThreshold.requiredAssessmentIds?.includes(
              assessmentId
            ) ?? false;
          const isListed = lesson.assessmentIds.includes(assessmentId);
          if (isRequired || isListed) {
            seen.add(lesson.id);
            lessons.push(lesson);
          }
        }
      }
    }
  }

  return lessons;
}

/**
 * Enrolls a learner idempotently into a published learning path.
 */
export function enrollLearnerInPath(
  learnerId: string,
  pathId: string,
  options?: ServiceOptions & { readonly timestampIso?: string }
): EnrollResult {
  const catalog = getDynamicCatalogContext(options);
  const path = catalog.paths.find((item) => item.id === pathId);
  if (!path) {
    throw new ServiceError(
      `Learning path "${pathId}" not found.`,
      404,
      "PATH_NOT_FOUND"
    );
  }
  if (path.status !== "published") {
    throw new ServiceError(
      `Learning path "${pathId}" is not published.`,
      400,
      "PATH_NOT_PUBLISHED"
    );
  }

  const timestampIso = options?.timestampIso ?? new Date().toISOString();
  const db = getDatabase(options?.dbPath);

  return withTransaction(db, () => {
    const state = getPersistedProgressState(learnerId, options?.dbPath);
    const nextState = applyPathEnrollment(state, pathId, timestampIso);
    const enrollment = nextState.enrollments[pathId];
    if (!enrollment) {
      throw new ServiceError(
        "Failed to compute enrollment record.",
        500,
        "INTERNAL"
      );
    }

    upsertEnrollment(learnerId, enrollment, options?.dbPath);

    return {
      enrollment,
      state: nextState,
      dashboard: buildDashboardSummary(
        nextState,
        catalog.paths,
        catalog.assessments
      ),
    };
  });
}

/**
 * Validates and transactionally merges lesson progress updates and resume
 * state for a learner.
 */
export function syncLearnerLessonProgress(
  learnerId: string,
  updateInput: unknown,
  options?: ServiceOptions
): SyncProgressResult {
  if (
    typeof updateInput === "object" &&
    updateInput !== null &&
    !Array.isArray(updateInput) &&
    "markCompleted" in updateInput &&
    (updateInput as Record<string, unknown>).markCompleted !== undefined
  ) {
    throw new ServiceError(
      "Client-controlled markCompleted is not permitted; lesson completion is derived from server-verified thresholds.",
      400,
      "FORBIDDEN_FIELD"
    );
  }

  const parsed = LessonProgressUpdateInputSchema.safeParse(updateInput);
  if (!parsed.success) {
    throw new ServiceError(
      parsed.error.issues[0]?.message ?? "Invalid lesson progress update.",
      400,
      "INVALID_PROGRESS_UPDATE"
    );
  }

  const catalog = getDynamicCatalogContext(options);
  const lesson = getDynamicCurriculumLesson(parsed.data.lessonId, options);
  if (!lesson) {
    throw new ServiceError(
      `Lesson "${parsed.data.lessonId}" not found.`,
      404,
      "LESSON_NOT_FOUND"
    );
  }
  if (lesson.status !== "published") {
    throw new ServiceError(
      `Lesson "${parsed.data.lessonId}" is not published.`,
      400,
      "LESSON_NOT_PUBLISHED"
    );
  }

  const validChapterIds = new Set(lesson.chapterRefs.map((c) => c.id));
  const validActivityIds = new Set(lesson.activities.map((a) => a.id));
  const validLldIds = new Set<string>(lesson.lldBlueprintIds);
  for (const ch of lesson.chapterRefs) {
    if (ch.lldBlueprintId) validLldIds.add(ch.lldBlueprintId);
  }
  for (const act of lesson.activities) {
    if (act.lldBlueprintId) validLldIds.add(act.lldBlueprintId);
  }

  const sanitizedUpdate = {
    ...parsed.data,
    ...(parsed.data.visitedChapterIds !== undefined
      ? {
          visitedChapterIds: parsed.data.visitedChapterIds.filter((id) =>
            validChapterIds.has(id)
          ),
        }
      : {}),
    ...(parsed.data.completedChapterIds !== undefined
      ? {
          completedChapterIds: parsed.data.completedChapterIds.filter((id) =>
            validChapterIds.has(id)
          ),
        }
      : {}),
    ...(parsed.data.completedActivityIds !== undefined
      ? {
          completedActivityIds: parsed.data.completedActivityIds.filter((id) =>
            validActivityIds.has(id)
          ),
        }
      : {}),
    ...(parsed.data.visitedLldBlueprintIds !== undefined
      ? {
          visitedLldBlueprintIds: parsed.data.visitedLldBlueprintIds.filter(
            (id) => validLldIds.has(id)
          ),
        }
      : {}),
    ...(parsed.data.lastChapterId !== undefined &&
    !validChapterIds.has(parsed.data.lastChapterId)
      ? { lastChapterId: undefined }
      : {}),
  };

  const db = getDatabase(options?.dbPath);

  return withTransaction(db, () => {
    const state = getPersistedProgressState(learnerId, options?.dbPath);
    const nextState = applyLessonProgressUpdate(state, sanitizedUpdate, {
      lesson,
      paths: catalog.paths,
      assessments: catalog.assessments,
    });
    const record = nextState.lessonProgress[lesson.id];
    if (!record) {
      throw new ServiceError(
        "Failed to compute lesson progress record.",
        500,
        "INTERNAL"
      );
    }

    upsertLessonProgress(learnerId, record, options?.dbPath);

    if (nextState.lastResumeTarget) {
      upsertResumeState(learnerId, nextState.lastResumeTarget, options?.dbPath);
    }

    const updatedEnrollment = nextState.enrollments[lesson.pathId];
    if (updatedEnrollment) {
      upsertEnrollment(learnerId, updatedEnrollment, options?.dbPath);
    }

    return {
      lessonProgress: record,
      state: nextState,
      dashboard: buildDashboardSummary(
        nextState,
        catalog.paths,
        catalog.assessments
      ),
    };
  });
}

/**
 * Returns an anti-spoiler public assessment definition along with the
 * authenticated/anonymous learner's prior attempt history (if any).
 */
export function getPublicAssessmentWithHistory(
  learnerId: string | null,
  assessmentId: string,
  options?: ServiceOptions
): PublicAssessmentWithHistory {
  const def = getDynamicAssessment(assessmentId, options);
  if (!def) {
    throw new ServiceError(
      `Assessment "${assessmentId}" not found.`,
      404,
      "ASSESSMENT_NOT_FOUND"
    );
  }

  const assessment = stripAssessmentAnswers(def);

  if (!learnerId) {
    return {
      assessment,
      attempts: [],
      bestScorePct: null,
      passed: false,
    };
  }

  const fullAttempts = listAssessmentAttemptsForAssessment(
    learnerId,
    assessmentId,
    options?.dbPath
  );
  const attempts: AssessmentAttemptSummary[] = fullAttempts.map((attempt) => ({
    attemptId: attempt.attemptId,
    assessmentId: attempt.assessmentId,
    submittedAtIso: attempt.submittedAtIso,
    score: attempt.score,
    maxScore: attempt.maxScore,
    scorePct: attempt.scorePct,
    passed: attempt.passed,
  }));
  const bestScorePct =
    attempts.length > 0
      ? Math.max(...attempts.map((attempt) => attempt.scorePct))
      : null;
  const passed = attempts.some((attempt) => attempt.passed);

  return {
    assessment,
    attempts,
    bestScorePct,
    passed,
  };
}

/**
 * Grades an assessment submission authoritatively on the server, persists it
 * idempotently (by `(learnerId, submissionKey)`), and promotes linked lesson
 * completion if the passing threshold is now met.
 */
export function submitLearnerAssessment(
  learnerId: string,
  input: unknown,
  options?: ServiceOptions
): SubmitAssessmentResult {
  const parsed = SubmitAssessmentInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(
      parsed.error.issues[0]?.message ?? "Invalid assessment submission.",
      400,
      "INVALID_ASSESSMENT_SUBMISSION"
    );
  }

  const catalog = getDynamicCatalogContext(options);
  const def = getDynamicAssessment(parsed.data.assessmentId, options);
  if (!def) {
    throw new ServiceError(
      `Assessment "${parsed.data.assessmentId}" not found.`,
      404,
      "ASSESSMENT_NOT_FOUND"
    );
  }

  const db = getDatabase(options?.dbPath);

  return withTransaction(db, () => {
    if (parsed.data.submissionKey !== undefined) {
      const existing = findAttemptBySubmissionKey(
        learnerId,
        parsed.data.submissionKey,
        options?.dbPath
      );
      if (existing) {
        if (existing.assessmentId !== def.id) {
          throw new ServiceError(
            "submissionKey was already used for a different assessment.",
            409,
            "SUBMISSION_KEY_CONFLICT"
          );
        }
        const state = getPersistedProgressState(learnerId, options?.dbPath);
        return {
          attempt: existing,
          deduplicated: true,
          dashboard: buildDashboardSummary(
            state,
            catalog.paths,
            catalog.assessments
          ),
        };
      }
    }

    const submittedAtIso = new Date().toISOString();
    const gradedAttempt = gradeAssessmentSubmission(def, parsed.data.answers, {
      submissionKey: parsed.data.submissionKey,
      submittedAtIso,
    });

    const initialState = getPersistedProgressState(learnerId, options?.dbPath);
    const recorded = recordAssessmentAttempt(initialState, gradedAttempt);
    if (recorded.deduplicated) {
      return {
        attempt: recorded.attempt,
        deduplicated: true,
        dashboard: buildDashboardSummary(
          recorded.state,
          catalog.paths,
          catalog.assessments
        ),
      };
    }

    insertAssessmentAttempt(learnerId, recorded.attempt, options?.dbPath);

    let nextState = recorded.state;
    const linkedLessons = findLessonsLinkedToAssessment(
      def.id,
      def.lessonId,
      options
    );

    for (const lesson of linkedLessons) {
      const hasExistingProgress = Boolean(nextState.lessonProgress[lesson.id]);
      const requiresThisAssessment =
        lesson.completionThreshold.requiredAssessmentIds?.includes(def.id) ??
        false;
      const canCompleteFromAssessmentAlone =
        requiresThisAssessment &&
        recorded.attempt.passed &&
        lesson.completionThreshold.minChaptersCompleted === 0;

      if (!hasExistingProgress && !canCompleteFromAssessmentAlone) {
        continue;
      }

      const prevRecord = nextState.lessonProgress[lesson.id];
      const updatedState = applyLessonProgressUpdate(
        nextState,
        {
          lessonId: lesson.id,
          timestampIso: recorded.attempt.submittedAtIso,
        },
        {
          lesson,
          paths: catalog.paths,
          assessments: catalog.assessments,
        }
      );
      const updatedRecord = updatedState.lessonProgress[lesson.id];

      if (
        updatedRecord &&
        (!prevRecord ||
          updatedRecord.status !== prevRecord.status ||
          updatedRecord.completedAtIso !== prevRecord.completedAtIso ||
          updatedRecord.updatedAtIso !== prevRecord.updatedAtIso)
      ) {
        upsertLessonProgress(learnerId, updatedRecord, options?.dbPath);
        if (updatedState.lastResumeTarget) {
          upsertResumeState(
            learnerId,
            updatedState.lastResumeTarget,
            options?.dbPath
          );
        }
        const updatedEnrollment = updatedState.enrollments[lesson.pathId];
        if (updatedEnrollment) {
          upsertEnrollment(learnerId, updatedEnrollment, options?.dbPath);
        }
        nextState = updatedState;
      }
    }

    return {
      attempt: recorded.attempt,
      deduplicated: false,
      dashboard: buildDashboardSummary(
        nextState,
        catalog.paths,
        catalog.assessments
      ),
    };
  });
}

/**
 * Computes the complete learner dashboard summary from persisted SQLite state
 * (or an honest empty `"guest"` state when `learnerId` is `null`).
 */
export function getDashboardForLearner(
  learnerId: string | null,
  options?: ServiceOptions
): DashboardSummary {
  const catalog = getDynamicCatalogContext(options);
  if (!learnerId) {
    return buildDashboardSummary(
      createEmptyLearnerProgressState("guest"),
      catalog.paths,
      catalog.assessments
    );
  }
  const state = getPersistedProgressState(learnerId, options?.dbPath);
  return buildDashboardSummary(state, catalog.paths, catalog.assessments);
}
