import { LEARNING_PATHS } from "./publicCurriculum";
import { PersistedLearnerProgressStateSchema } from "./learningSchema";
import type {
  AssessmentAttemptRecord,
  AssessmentDefinition,
  CurriculumCourse,
  CurriculumLessonDefinition,
  CurriculumModule,
  CurriculumUnlockStatus,
  DashboardSummary,
  DerivedCourseProgress,
  DerivedLessonProgress,
  DerivedModuleProgress,
  DerivedPathProgress,
  LearningPath,
  LessonProgressRecord,
  LessonProgressUpdateInput,
  PersistedLearnerProgressState,
  ProgressStatus,
  RecommendedNextItem,
} from "./learningTypes";

export interface LessonProgressUpdateOptions {
  readonly paths?: readonly LearningPath[];
  readonly lesson?: CurriculumLessonDefinition;
  readonly assessments?: readonly AssessmentDefinition[];
}

function mergeUniqueStrings(
  ...lists: readonly (readonly string[] | undefined)[]
): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const item of list) {
      if (!seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }
  return result;
}

function maxIsoTimestamp(a: string | undefined, b: string): string {
  if (!a) return b;
  return a >= b ? a : b;
}

function hasPassedAssessment(
  attempts: readonly AssessmentAttemptRecord[],
  assessmentId: string
): boolean {
  return attempts.some(
    (attempt) => attempt.assessmentId === assessmentId && attempt.passed
  );
}

function hasAnyAttempt(
  attempts: readonly AssessmentAttemptRecord[],
  assessmentId: string
): boolean {
  return attempts.some((attempt) => attempt.assessmentId === assessmentId);
}

function getBestScorePctByAssessment(
  assessmentIds: readonly string[],
  attempts: readonly AssessmentAttemptRecord[]
): Readonly<Record<string, number>> {
  const allowed = new Set(assessmentIds);
  const best: Record<string, number> = {};
  for (const attempt of attempts) {
    if (!allowed.has(attempt.assessmentId)) continue;
    const prev = best[attempt.assessmentId];
    if (prev === undefined || attempt.scorePct > prev) {
      best[attempt.assessmentId] = attempt.scorePct;
    }
  }
  return best;
}

function findPath(
  paths: readonly LearningPath[],
  pathId: string
): LearningPath | undefined {
  return paths.find((path) => path.id === pathId);
}

function findCourseWithPath(
  paths: readonly LearningPath[],
  courseId: string
): { readonly path: LearningPath; readonly course: CurriculumCourse } | undefined {
  for (const path of paths) {
    const course = path.courses.find((c) => c.id === courseId);
    if (course) {
      return { path, course };
    }
  }
  return undefined;
}

function findLessonWithParents(
  paths: readonly LearningPath[],
  lessonId: string
):
  | {
      readonly path: LearningPath;
      readonly course: CurriculumCourse;
      readonly module: CurriculumModule;
      readonly lesson: CurriculumLessonDefinition;
    }
  | undefined {
  for (const path of paths) {
    for (const course of path.courses) {
      for (const mod of course.modules) {
        const lesson = mod.lessons.find((l) => l.id === lessonId);
        if (lesson) {
          return { path, course, module: mod, lesson };
        }
      }
    }
  }
  return undefined;
}

function getLessonUniqueAssessmentIds(
  lesson: CurriculumLessonDefinition
): readonly string[] {
  const ids = new Set<string>(lesson.assessmentIds);
  for (const chapter of lesson.chapterRefs) {
    if (chapter.assessmentId) {
      ids.add(chapter.assessmentId);
    }
  }
  for (const activity of lesson.activities) {
    if (activity.assessmentId) {
      ids.add(activity.assessmentId);
    }
  }
  return [...ids];
}

function isLessonEffectivelyCompleted(
  lesson: CurriculumLessonDefinition,
  state: PersistedLearnerProgressState
): boolean {
  const record = state.lessonProgress[lesson.id];
  if (record?.status === "completed") {
    return true;
  }
  if (!record) {
    return false;
  }

  const validChapterIds = new Set(lesson.chapterRefs.map((c) => c.id));
  const completedCount =
    validChapterIds.size > 0
      ? record.completedChapterIds.filter((id) => validChapterIds.has(id)).length
      : record.completedChapterIds.length;

  if (completedCount < lesson.completionThreshold.minChaptersCompleted) {
    return false;
  }

  const requiredAssessments =
    lesson.completionThreshold.requiredAssessmentIds ?? [];
  return requiredAssessments.every((assessmentId) =>
    hasPassedAssessment(state.attempts, assessmentId)
  );
}

function isCourseEffectivelyCompleted(
  course: CurriculumCourse,
  state: PersistedLearnerProgressState
): boolean {
  const lessons = course.modules.flatMap((mod) => mod.lessons);
  if (lessons.length === 0) return false;
  return lessons.every((lesson) => isLessonEffectivelyCompleted(lesson, state));
}

function isPathEffectivelyCompleted(
  path: LearningPath,
  state: PersistedLearnerProgressState
): boolean {
  if (path.courses.length === 0) return false;
  return path.courses.every((course) =>
    isCourseEffectivelyCompleted(course, state)
  );
}

/**
 * Creates a clean, honest empty learner progress state with zero fabricated
 * enrollments, completions, or assessment scores.
 */
export function createEmptyLearnerProgressState(
  learnerId: string
): PersistedLearnerProgressState {
  if (!learnerId || learnerId.trim().length === 0) {
    throw new Error("learnerId must be a non-empty string");
  }
  return PersistedLearnerProgressStateSchema.parse({
    learnerId,
    schemaVersion: 1,
    enrollments: {},
    lessonProgress: {},
    attempts: [],
  });
}

/**
 * Evaluates whether a learning path is unlocked based on its prerequisite paths.
 */
export function evaluatePathUnlock(
  state: PersistedLearnerProgressState,
  pathId: string,
  paths: readonly LearningPath[] = LEARNING_PATHS
): CurriculumUnlockStatus {
  const path = findPath(paths, pathId);
  if (!path) {
    return {
      unlocked: false,
      statusHint: "locked",
      unmetPrerequisiteIds: [],
      reason: `Learning path "${pathId}" not found in catalog.`,
    };
  }

  const unmet: string[] = [];
  for (const prereqId of path.prerequisitePathIds) {
    const prereqPath = findPath(paths, prereqId);
    if (!prereqPath || !isPathEffectivelyCompleted(prereqPath, state)) {
      unmet.push(prereqId);
    }
  }

  if (unmet.length > 0) {
    const prereqTitles = unmet
      .map((id) => findPath(paths, id)?.title ?? id)
      .join(", ");
    return {
      unlocked: false,
      statusHint: "locked",
      unmetPrerequisiteIds: unmet,
      reason: `Complete prerequisite learning path(s): ${prereqTitles}.`,
    };
  }

  return {
    unlocked: true,
    unmetPrerequisiteIds: [],
  };
}

/**
 * Evaluates whether a course is unlocked based on its parent path unlock status
 * and its own prerequisite courses.
 */
export function evaluateCourseUnlock(
  state: PersistedLearnerProgressState,
  courseId: string,
  paths: readonly LearningPath[] = LEARNING_PATHS
): CurriculumUnlockStatus {
  const match = findCourseWithPath(paths, courseId);
  if (!match) {
    return {
      unlocked: false,
      statusHint: "locked",
      unmetPrerequisiteIds: [],
      reason: `Course "${courseId}" not found in catalog.`,
    };
  }

  const pathUnlock = evaluatePathUnlock(state, match.path.id, paths);
  const unmetCoursePrereqs: string[] = [];

  for (const prereqCourseId of match.course.prerequisiteCourseIds) {
    const prereqCourse = findCourseWithPath(paths, prereqCourseId)?.course;
    if (
      !prereqCourse ||
      !isCourseEffectivelyCompleted(prereqCourse, state)
    ) {
      unmetCoursePrereqs.push(prereqCourseId);
    }
  }

  const combinedUnmet = mergeUniqueStrings(
    pathUnlock.unmetPrerequisiteIds,
    unmetCoursePrereqs
  );

  if (!pathUnlock.unlocked || unmetCoursePrereqs.length > 0) {
    const reasons: string[] = [];
    if (pathUnlock.reason) {
      reasons.push(pathUnlock.reason);
    }
    if (unmetCoursePrereqs.length > 0) {
      const courseTitles = unmetCoursePrereqs
        .map((id) => findCourseWithPath(paths, id)?.course.title ?? id)
        .join(", ");
      reasons.push(`Complete prerequisite course(s): ${courseTitles}.`);
    }
    return {
      unlocked: false,
      statusHint: "locked",
      unmetPrerequisiteIds: combinedUnmet,
      reason: reasons.join(" "),
    };
  }

  return {
    unlocked: true,
    unmetPrerequisiteIds: [],
  };
}

/**
 * Evaluates whether a lesson is unlocked based on its parent course/path unlock
 * status and its own prerequisite lessons.
 */
export function evaluateLessonUnlock(
  state: PersistedLearnerProgressState,
  lessonId: string,
  paths: readonly LearningPath[] = LEARNING_PATHS
): CurriculumUnlockStatus {
  const match = findLessonWithParents(paths, lessonId);
  if (!match) {
    return {
      unlocked: false,
      statusHint: "locked",
      unmetPrerequisiteIds: [],
      reason: `Lesson "${lessonId}" not found in catalog.`,
    };
  }

  const courseUnlock = evaluateCourseUnlock(state, match.course.id, paths);
  const unmetLessonPrereqs: string[] = [];

  for (const prereqLessonId of match.lesson.prerequisiteLessonIds) {
    const prereqLesson = findLessonWithParents(paths, prereqLessonId)?.lesson;
    if (
      !prereqLesson ||
      !isLessonEffectivelyCompleted(prereqLesson, state)
    ) {
      unmetLessonPrereqs.push(prereqLessonId);
    }
  }

  const combinedUnmet = mergeUniqueStrings(
    courseUnlock.unmetPrerequisiteIds,
    unmetLessonPrereqs
  );

  if (!courseUnlock.unlocked || unmetLessonPrereqs.length > 0) {
    const reasons: string[] = [];
    if (courseUnlock.reason) {
      reasons.push(courseUnlock.reason);
    }
    if (unmetLessonPrereqs.length > 0) {
      const lessonTitles = unmetLessonPrereqs
        .map((id) => findLessonWithParents(paths, id)?.lesson.title ?? id)
        .join(", ");
      reasons.push(`Complete prerequisite lesson(s): ${lessonTitles}.`);
    }
    return {
      unlocked: false,
      statusHint: "locked",
      unmetPrerequisiteIds: combinedUnmet,
      reason: reasons.join(" "),
    };
  }

  return {
    unlocked: true,
    unmetPrerequisiteIds: [],
  };
}

/**
 * Idempotently enrolls a learner into a learning path, preserving original
 * `enrolledAtIso` while advancing `lastAccessedAtIso`.
 */
export function applyPathEnrollment(
  state: PersistedLearnerProgressState,
  pathId: string,
  timestampIso: string
): PersistedLearnerProgressState {
  const existing = state.enrollments[pathId];
  const nextRecord = existing
    ? {
        pathId,
        enrolledAtIso: existing.enrolledAtIso,
        lastAccessedAtIso: maxIsoTimestamp(
          existing.lastAccessedAtIso,
          timestampIso
        ),
      }
    : {
        pathId,
        enrolledAtIso: timestampIso,
        lastAccessedAtIso: timestampIso,
      };

  return {
    ...state,
    enrollments: {
      ...state.enrollments,
      [pathId]: nextRecord,
    },
    updatedAtIso: maxIsoTimestamp(state.updatedAtIso, timestampIso),
  };
}

/**
 * Idempotently union-merges lesson progress and evaluates monotonic completion.
 * Never downgrades an already completed lesson back to `"in-progress"`.
 */
export function applyLessonProgressUpdate(
  state: PersistedLearnerProgressState,
  update: LessonProgressUpdateInput,
  options?: LessonProgressUpdateOptions
): PersistedLearnerProgressState {
  const paths = options?.paths ?? LEARNING_PATHS;
  const lesson =
    options?.lesson ?? findLessonWithParents(paths, update.lessonId)?.lesson;

  if (!lesson) {
    throw new Error(`Unknown curriculum lessonId "${update.lessonId}"`);
  }

  const existing = state.lessonProgress[lesson.id];

  const completedChapterIds = mergeUniqueStrings(
    existing?.completedChapterIds,
    update.completedChapterIds
  );
  const visitedChapterIds = mergeUniqueStrings(
    existing?.visitedChapterIds,
    update.visitedChapterIds,
    update.completedChapterIds,
    update.lastChapterId ? [update.lastChapterId] : undefined
  );
  const visitedStepIds = mergeUniqueStrings(
    existing?.visitedStepIds,
    update.visitedStepIds
  );
  const completedActivityIds = mergeUniqueStrings(
    existing?.completedActivityIds,
    update.completedActivityIds
  );
  const visitedLldBlueprintIds = mergeUniqueStrings(
    existing?.visitedLldBlueprintIds,
    update.visitedLldBlueprintIds
  );

  const lastChapterId = update.lastChapterId ?? existing?.lastChapterId;
  const lastTimeMs = update.lastTimeMs ?? existing?.lastTimeMs;

  const validChapterIds = new Set(lesson.chapterRefs.map((c) => c.id));
  const completedValidChaptersCount =
    validChapterIds.size > 0
      ? completedChapterIds.filter((id) => validChapterIds.has(id)).length
      : completedChapterIds.length;

  const requiredAssessments =
    lesson.completionThreshold.requiredAssessmentIds ?? [];
  const allRequiredAssessmentsPassed = requiredAssessments.every(
    (assessmentId) => hasPassedAssessment(state.attempts, assessmentId)
  );

  const meetsThreshold =
    completedValidChaptersCount >=
      lesson.completionThreshold.minChaptersCompleted &&
    allRequiredAssessmentsPassed;

  const wasAlreadyCompleted = existing?.status === "completed";
  const isNowCompleted = wasAlreadyCompleted || meetsThreshold;

  const hasAnyProgress =
    visitedChapterIds.length > 0 ||
    completedChapterIds.length > 0 ||
    visitedStepIds.length > 0 ||
    completedActivityIds.length > 0 ||
    visitedLldBlueprintIds.length > 0 ||
    lastChapterId !== undefined ||
    lastTimeMs !== undefined;

  const status: LessonProgressRecord["status"] = isNowCompleted
    ? "completed"
    : hasAnyProgress
      ? "in-progress"
      : (existing?.status ?? "not-started");

  const startedAtIso =
    existing?.startedAtIso ??
    (status !== "not-started" ? update.timestampIso : undefined);
  const completedAtIso = isNowCompleted
    ? (existing?.completedAtIso ?? update.timestampIso)
    : undefined;

  const nextRecord: LessonProgressRecord = {
    lessonId: lesson.id,
    pathId: lesson.pathId,
    courseId: lesson.courseId,
    moduleId: lesson.moduleId,
    status,
    visitedChapterIds,
    completedChapterIds,
    visitedStepIds,
    completedActivityIds,
    visitedLldBlueprintIds,
    ...(lastChapterId !== undefined ? { lastChapterId } : {}),
    ...(lastTimeMs !== undefined ? { lastTimeMs } : {}),
    ...(startedAtIso !== undefined ? { startedAtIso } : {}),
    ...(completedAtIso !== undefined ? { completedAtIso } : {}),
    updatedAtIso: maxIsoTimestamp(existing?.updatedAtIso, update.timestampIso),
  };

  const existingEnrollment = state.enrollments[lesson.pathId];
  const nextEnrollments = existingEnrollment
    ? {
        ...state.enrollments,
        [lesson.pathId]: {
          ...existingEnrollment,
          lastAccessedAtIso: maxIsoTimestamp(
            existingEnrollment.lastAccessedAtIso,
            update.timestampIso
          ),
        },
      }
    : state.enrollments;

  const nextResumeTarget = {
    pathId: lesson.pathId,
    courseId: lesson.courseId,
    moduleId: lesson.moduleId,
    lessonId: lesson.id,
    ...(lastChapterId !== undefined ? { chapterId: lastChapterId } : {}),
    ...(lastTimeMs !== undefined ? { timeMs: lastTimeMs } : {}),
    ...(lesson.phase5LessonId !== undefined
      ? { phase5LessonId: lesson.phase5LessonId }
      : {}),
    ...(lesson.lldBlueprintIds[0] !== undefined
      ? { lldBlueprintId: lesson.lldBlueprintIds[0] }
      : {}),
    updatedAtIso: update.timestampIso,
  };

  return {
    ...state,
    enrollments: nextEnrollments,
    lessonProgress: {
      ...state.lessonProgress,
      [lesson.id]: nextRecord,
    },
    lastResumeTarget: nextResumeTarget,
    updatedAtIso: maxIsoTimestamp(state.updatedAtIso, update.timestampIso),
  };
}

export function deriveLessonProgress(
  lesson: CurriculumLessonDefinition,
  state: PersistedLearnerProgressState,
  paths: readonly LearningPath[] = LEARNING_PATHS,
  _assessments?: readonly AssessmentDefinition[]
): DerivedLessonProgress {
  const unlockStatus = evaluateLessonUnlock(state, lesson.id, paths);
  const record = state.lessonProgress[lesson.id];

  const validChapterIds = new Set(lesson.chapterRefs.map((c) => c.id));
  const validActivityIds = new Set(lesson.activities.map((a) => a.id));

  const chaptersTotal = lesson.chapterRefs.length;
  const chaptersCompleted = record
    ? record.completedChapterIds.filter((id) => validChapterIds.has(id)).length
    : 0;
  const chaptersVisited = record
    ? record.visitedChapterIds.filter((id) => validChapterIds.has(id)).length
    : 0;

  const activitiesTotal = lesson.activities.length;
  const activitiesCompleted = record
    ? record.completedActivityIds.filter((id) => validActivityIds.has(id)).length
    : 0;

  const lessonAssessmentIds = getLessonUniqueAssessmentIds(lesson);
  const bestScorePctByAssessment = getBestScorePctByAssessment(
    lessonAssessmentIds,
    state.attempts
  );
  const assessmentsTotal = lessonAssessmentIds.length;
  const assessmentsPassed = lessonAssessmentIds.filter((id) =>
    hasPassedAssessment(state.attempts, id)
  ).length;

  const requiredAssessments =
    lesson.completionThreshold.requiredAssessmentIds ?? [];
  const allRequiredPassed = requiredAssessments.every((id) =>
    hasPassedAssessment(state.attempts, id)
  );
  const effectivelyCompleted = isLessonEffectivelyCompleted(lesson, state);

  const hasAssessmentActivity = lessonAssessmentIds.some((id) =>
    hasAnyAttempt(state.attempts, id)
  );

  let status: ProgressStatus;
  if (effectivelyCompleted) {
    status = "completed";
  } else if (!unlockStatus.unlocked) {
    status = "locked";
  } else if (
    record?.status === "in-progress" ||
    chaptersVisited > 0 ||
    chaptersCompleted > 0 ||
    activitiesCompleted > 0 ||
    hasAssessmentActivity
  ) {
    status = "in-progress";
  } else {
    status = "not-started";
  }

  let completionPct: number;
  if (status === "completed") {
    completionPct = 100;
  } else if (chaptersTotal > 0) {
    const rawPct = Math.round((chaptersCompleted / chaptersTotal) * 100);
    completionPct = !allRequiredPassed && rawPct >= 100 ? 99 : rawPct;
  } else if (activitiesTotal > 0) {
    completionPct = Math.round((activitiesCompleted / activitiesTotal) * 100);
  } else {
    completionPct = 0;
  }

  return {
    lessonId: lesson.id,
    status,
    unlockStatus,
    completionPct,
    chaptersTotal,
    chaptersCompleted,
    chaptersVisited,
    activitiesTotal,
    activitiesCompleted,
    assessmentsTotal,
    assessmentsPassed,
    bestScorePctByAssessment,
    ...(record?.lastChapterId !== undefined
      ? { lastChapterId: record.lastChapterId }
      : {}),
    ...(record?.lastTimeMs !== undefined
      ? { lastTimeMs: record.lastTimeMs }
      : {}),
    ...(record?.completedAtIso !== undefined
      ? { completedAtIso: record.completedAtIso }
      : {}),
  };
}

export function deriveModuleProgress(
  mod: CurriculumModule,
  state: PersistedLearnerProgressState,
  paths: readonly LearningPath[] = LEARNING_PATHS,
  assessments?: readonly AssessmentDefinition[]
): DerivedModuleProgress {
  const lessons = mod.lessons.map((lesson) =>
    deriveLessonProgress(lesson, state, paths, assessments)
  );

  const lessonsTotal = lessons.length;
  const lessonsCompleted = lessons.filter(
    (lesson) => lesson.status === "completed"
  ).length;

  const moduleAssessmentIds = mergeUniqueStrings(
    mod.assessmentIds,
    ...mod.lessons.map((l) => getLessonUniqueAssessmentIds(l))
  );
  const assessmentsTotal = moduleAssessmentIds.length;
  const assessmentsPassed = moduleAssessmentIds.filter((id) =>
    hasPassedAssessment(state.attempts, id)
  ).length;

  const allModuleAssessmentsPassed = mod.assessmentIds.every((id) =>
    hasPassedAssessment(state.attempts, id)
  );

  let status: ProgressStatus;
  if (
    lessonsTotal > 0 &&
    lessonsCompleted === lessonsTotal &&
    allModuleAssessmentsPassed
  ) {
    status = "completed";
  } else if (lessonsTotal > 0 && lessons.every((l) => l.status === "locked")) {
    status = "locked";
  } else if (
    lessons.some(
      (l) => l.status === "in-progress" || l.status === "completed"
    ) ||
    mod.assessmentIds.some((id) => hasAnyAttempt(state.attempts, id))
  ) {
    status = "in-progress";
  } else {
    status = "not-started";
  }

  const completionPct =
    lessonsTotal > 0
      ? Math.round(
          lessons.reduce((sum, l) => sum + l.completionPct, 0) / lessonsTotal
        )
      : 0;

  return {
    moduleId: mod.id,
    status,
    completionPct,
    lessonsTotal,
    lessonsCompleted,
    assessmentsTotal,
    assessmentsPassed,
    lessons,
  };
}

export function deriveCourseProgress(
  course: CurriculumCourse,
  state: PersistedLearnerProgressState,
  paths: readonly LearningPath[] = LEARNING_PATHS,
  assessments?: readonly AssessmentDefinition[]
): DerivedCourseProgress {
  const unlockStatus = evaluateCourseUnlock(state, course.id, paths);
  const modules = course.modules.map((mod) =>
    deriveModuleProgress(mod, state, paths, assessments)
  );

  const allLessons = modules.flatMap((m) => m.lessons);
  const lessonsTotal = allLessons.length;
  const lessonsCompleted = allLessons.filter(
    (l) => l.status === "completed"
  ).length;

  let status: ProgressStatus;
  if (
    lessonsTotal > 0 &&
    lessonsCompleted === lessonsTotal &&
    modules.every((m) => m.status === "completed")
  ) {
    status = "completed";
  } else if (!unlockStatus.unlocked) {
    status = "locked";
  } else if (
    modules.some((m) => m.status === "in-progress" || m.status === "completed")
  ) {
    status = "in-progress";
  } else {
    status = "not-started";
  }

  const completionPct =
    lessonsTotal > 0
      ? Math.round(
          allLessons.reduce((sum, l) => sum + l.completionPct, 0) / lessonsTotal
        )
      : 0;

  return {
    courseId: course.id,
    status,
    unlockStatus,
    completionPct,
    lessonsTotal,
    lessonsCompleted,
    modules,
  };
}

export function derivePathProgress(
  path: LearningPath,
  state: PersistedLearnerProgressState,
  paths: readonly LearningPath[] = LEARNING_PATHS,
  assessments?: readonly AssessmentDefinition[]
): DerivedPathProgress {
  const unlockStatus = evaluatePathUnlock(state, path.id, paths);
  const enrollment = state.enrollments[path.id];
  const courses = path.courses.map((course) =>
    deriveCourseProgress(course, state, paths, assessments)
  );

  const coursesTotal = courses.length;
  const coursesCompleted = courses.filter(
    (c) => c.status === "completed"
  ).length;

  const allLessons = courses.flatMap((c) => c.modules.flatMap((m) => m.lessons));
  const lessonsTotal = allLessons.length;
  const lessonsCompleted = allLessons.filter(
    (l) => l.status === "completed"
  ).length;

  let status: ProgressStatus;
  if (coursesTotal > 0 && coursesCompleted === coursesTotal) {
    status = "completed";
  } else if (!unlockStatus.unlocked) {
    status = "locked";
  } else if (
    courses.some((c) => c.status === "in-progress" || c.status === "completed")
  ) {
    status = "in-progress";
  } else {
    status = "not-started";
  }

  const completionPct =
    lessonsTotal > 0
      ? Math.round(
          allLessons.reduce((sum, l) => sum + l.completionPct, 0) / lessonsTotal
        )
      : 0;

  return {
    pathId: path.id,
    enrolled: Boolean(enrollment),
    ...(enrollment ? { enrolledAtIso: enrollment.enrolledAtIso } : {}),
    status,
    unlockStatus,
    completionPct,
    coursesTotal,
    coursesCompleted,
    lessonsTotal,
    lessonsCompleted,
    courses,
  };
}

/**
 * Recommends the highest-priority unlocked next lesson strictly from persisted
 * learner progress and curriculum prerequisite order.
 */
export function computeRecommendedNextLesson(
  state: PersistedLearnerProgressState,
  paths: readonly LearningPath[] = LEARNING_PATHS,
  assessments?: readonly AssessmentDefinition[]
): RecommendedNextItem | undefined {
  if (state.lastResumeTarget) {
    const match = findLessonWithParents(paths, state.lastResumeTarget.lessonId);
    if (match && match.lesson.status === "published") {
      const derived = deriveLessonProgress(
        match.lesson,
        state,
        paths,
        assessments
      );
      if (derived.unlockStatus.unlocked && derived.status !== "completed") {
        return {
          kind: "resume-lesson",
          pathId: match.path.id,
          pathTitle: match.path.title,
          courseId: match.course.id,
          courseTitle: match.course.title,
          moduleId: match.module.id,
          lessonId: match.lesson.id,
          lessonTitle: match.lesson.title,
          ...(state.lastResumeTarget.chapterId !== undefined
            ? { chapterId: state.lastResumeTarget.chapterId }
            : {}),
          ...(state.lastResumeTarget.timeMs !== undefined
            ? { timeMs: state.lastResumeTarget.timeMs }
            : {}),
          reason: `Resume "${match.lesson.title}" where you left off.`,
        };
      }
    }
  }

  const publishedPaths = paths.filter((p) => p.status === "published");
  const enrolledFirst = [
    ...publishedPaths.filter((p) => Boolean(state.enrollments[p.id])),
    ...publishedPaths.filter((p) => !state.enrollments[p.id]),
  ];

  // Pass 1: look for any unlocked in-progress lesson
  for (const path of enrolledFirst) {
    for (const course of path.courses) {
      if (course.status !== "published") continue;
      for (const mod of course.modules) {
        for (const lesson of mod.lessons) {
          if (lesson.status !== "published") continue;
          const derived = deriveLessonProgress(
            lesson,
            state,
            paths,
            assessments
          );
          if (derived.status === "in-progress" && derived.unlockStatus.unlocked) {
            return {
              kind: "resume-lesson",
              pathId: path.id,
              pathTitle: path.title,
              courseId: course.id,
              courseTitle: course.title,
              moduleId: mod.id,
              lessonId: lesson.id,
              lessonTitle: lesson.title,
              ...(derived.lastChapterId !== undefined
                ? { chapterId: derived.lastChapterId }
                : {}),
              ...(derived.lastTimeMs !== undefined
                ? { timeMs: derived.lastTimeMs }
                : {}),
              reason: `Continue "${lesson.title}" in ${path.title}.`,
            };
          }
        }
      }
    }
  }

  // Pass 2: look for first unlocked not-started lesson (enrolled paths prioritized)
  for (const path of enrolledFirst) {
    const isEnrolled = Boolean(state.enrollments[path.id]);
    for (const course of path.courses) {
      if (course.status !== "published") continue;
      for (const mod of course.modules) {
        for (const lesson of mod.lessons) {
          if (lesson.status !== "published") continue;
          const derived = deriveLessonProgress(
            lesson,
            state,
            paths,
            assessments
          );
          if (derived.status === "not-started" && derived.unlockStatus.unlocked) {
            return {
              kind: isEnrolled ? "start-lesson" : "explore-path",
              pathId: path.id,
              pathTitle: path.title,
              courseId: course.id,
              courseTitle: course.title,
              moduleId: mod.id,
              lessonId: lesson.id,
              lessonTitle: lesson.title,
              reason: isEnrolled
                ? `Start next lesson "${lesson.title}" in ${path.title}.`
                : `Begin with "${lesson.title}" in ${path.title}.`,
            };
          }
        }
      }
    }
  }

  return undefined;
}

/**
 * Builds the 100% derived learner dashboard summary from persisted state and
 * the canonical curriculum catalog. Zero fabricated analytics.
 */
export function buildDashboardSummary(
  state: PersistedLearnerProgressState,
  paths: readonly LearningPath[] = LEARNING_PATHS,
  assessments?: readonly AssessmentDefinition[]
): DashboardSummary {
  const derivedPaths = paths.map((path) =>
    derivePathProgress(path, state, paths, assessments)
  );

  const publishedLessonProgresses: DerivedLessonProgress[] = [];
  for (const path of paths) {
    if (path.status !== "published") continue;
    const derivedPath = derivedPaths.find((dp) => dp.pathId === path.id);
    if (!derivedPath) continue;
    for (const course of path.courses) {
      if (course.status !== "published") continue;
      const derivedCourse = derivedPath.courses.find(
        (dc) => dc.courseId === course.id
      );
      if (!derivedCourse) continue;
      for (const mod of course.modules) {
        const derivedMod = derivedCourse.modules.find(
          (dm) => dm.moduleId === mod.id
        );
        if (!derivedMod) continue;
        for (const lesson of mod.lessons) {
          if (lesson.status !== "published") continue;
          const derivedLesson = derivedMod.lessons.find(
            (dl) => dl.lessonId === lesson.id
          );
          if (derivedLesson) {
            publishedLessonProgresses.push(derivedLesson);
          }
        }
      }
    }
  }

  const enrolledPathCount = derivedPaths.filter((p) => p.enrolled).length;
  const completedPathCount = derivedPaths.filter(
    (p) => p.status === "completed"
  ).length;
  const completedLessonCount = publishedLessonProgresses.filter(
    (l) => l.status === "completed"
  ).length;
  const inProgressLessonCount = publishedLessonProgresses.filter(
    (l) => l.status === "in-progress"
  ).length;
  const totalPublishedLessons = publishedLessonProgresses.length;

  const overallCompletionPct =
    totalPublishedLessons > 0
      ? Math.round(
          publishedLessonProgresses.reduce(
            (sum, l) => sum + l.completionPct,
            0
          ) / totalPublishedLessons
        )
      : 0;

  const assessmentAttemptsCount = state.attempts.length;
  const passedAssessmentIds = new Set(
    state.attempts.filter((a) => a.passed).map((a) => a.assessmentId)
  );
  const passedAssessmentsCount = passedAssessmentIds.size;

  const averageAssessmentScorePct =
    assessmentAttemptsCount > 0
      ? Math.round(
          (state.attempts.reduce((sum, a) => sum + a.scorePct, 0) /
            assessmentAttemptsCount) *
            100
        ) / 100
      : null;

  const recentAttempts = [...state.attempts]
    .sort((a, b) => b.submittedAtIso.localeCompare(a.submittedAtIso))
    .slice(0, 10);

  const recommendedNext = computeRecommendedNextLesson(
    state,
    paths,
    assessments
  );

  return {
    learnerId: state.learnerId,
    enrolledPathCount,
    completedPathCount,
    completedLessonCount,
    inProgressLessonCount,
    totalPublishedLessons,
    assessmentAttemptsCount,
    passedAssessmentsCount,
    averageAssessmentScorePct,
    overallCompletionPct,
    ...(state.lastResumeTarget !== undefined
      ? { resumeTarget: state.lastResumeTarget }
      : {}),
    ...(recommendedNext !== undefined ? { recommendedNext } : {}),
    paths: derivedPaths,
    recentAttempts,
  };
}
