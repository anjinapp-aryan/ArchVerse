import { z } from "zod";
import { REQUEST_JOURNEY_LESSON } from "@/engine/lessons/requestJourneyLesson";
import { LLD_BLUEPRINT_CATALOGUE } from "@/engine/lld/lldCatalog";
import {
  LearningDomainIdSchema,
  ScenarioPresetIdSchema,
} from "@/engines/content/shellSchema";
import type {
  AssessmentAttemptRecord,
  AssessmentDefinition,
  AssessmentOption,
  AssessmentQuestion,
  AssessmentSourceRef,
  CurriculumChapterRef,
  CurriculumCourse,
  CurriculumLessonDefinition,
  CurriculumModule,
  CurriculumUnlockStatus,
  DashboardSummary,
  DerivedCourseProgress,
  DerivedLessonProgress,
  DerivedModuleProgress,
  DerivedPathProgress,
  DifficultyLevel,
  LearningActivity,
  LearningActivityKind,
  LearningCatalog,
  LearningCatalogValidationOptions,
  LearningPath,
  LessonCompletionThreshold,
  LessonProgressRecord,
  LessonProgressUpdateInput,
  OptionGradeFeedback,
  PathEnrollmentRecord,
  PersistedLearnerProgressState,
  ProgressStatus,
  PublicAssessmentDefinition,
  PublicAssessmentOption,
  PublicAssessmentQuestion,
  PublicationStatus,
  QuestionFormat,
  QuestionGradeResult,
  RecommendedNextItem,
  ResumeTarget,
  SubmitAssessmentInput,
} from "./learningTypes";

export const DifficultyLevelSchema: z.ZodType<DifficultyLevel> = z.enum([
  "foundational",
  "intermediate",
  "advanced",
]);

export const PublicationStatusSchema: z.ZodType<PublicationStatus> = z.enum([
  "published",
  "draft",
]);

export const ProgressStatusSchema: z.ZodType<ProgressStatus> = z.enum([
  "not-started",
  "in-progress",
  "completed",
  "locked",
]);

export const LearningActivityKindSchema: z.ZodType<LearningActivityKind> =
  z.enum([
    "interactive-3d-lesson",
    "lld-exploration",
    "simulation-experiment",
    "assessment",
    "concept-reading",
  ]);

export const QuestionFormatSchema: z.ZodType<QuestionFormat> = z.enum([
  "single-choice",
  "multiple-choice",
  "true-false",
]);

export const LearningActivitySchema: z.ZodType<LearningActivity> = z.object({
  id: z.string().min(1),
  kind: LearningActivityKindSchema,
  title: z.string().min(1),
  description: z.string().min(1),
  estimatedMinutes: z.number().positive(),
  phase5LessonId: z.string().min(1).optional(),
  phase5ChapterId: z.string().min(1).optional(),
  scenarioPresetId: ScenarioPresetIdSchema.optional(),
  lldBlueprintId: z.string().min(1).optional(),
  assessmentId: z.string().min(1).optional(),
  conceptNotes: z.array(z.string().min(1)).optional(),
});

export const CurriculumChapterRefSchema: z.ZodType<CurriculumChapterRef> = z
  .object({
    id: z.string().min(1),
    order: z.number().int().positive(),
    title: z.string().min(1),
    summary: z.string().min(1),
    phase5ChapterId: z.string().min(1).optional(),
    startTimeMs: z.number().nonnegative().optional(),
    endTimeMs: z.number().nonnegative().optional(),
    lldBlueprintId: z.string().min(1).optional(),
    assessmentId: z.string().min(1).optional(),
    estimatedMinutes: z.number().positive().optional(),
  })
  .superRefine((chapter, ctx) => {
    if (
      chapter.startTimeMs !== undefined &&
      chapter.endTimeMs !== undefined &&
      chapter.endTimeMs < chapter.startTimeMs
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Chapter "${chapter.id}" endTimeMs must be >= startTimeMs`,
        path: ["endTimeMs"],
      });
    }
  });

export const LessonCompletionThresholdSchema: z.ZodType<LessonCompletionThreshold> =
  z.object({
    minChaptersCompleted: z.number().int().nonnegative(),
    requiredAssessmentIds: z.array(z.string().min(1)).optional(),
  });

export const CurriculumLessonDefinitionSchema: z.ZodType<CurriculumLessonDefinition> =
  z
    .object({
      id: z.string().min(1),
      moduleId: z.string().min(1),
      courseId: z.string().min(1),
      pathId: z.string().min(1),
      order: z.number().int().positive(),
      title: z.string().min(1),
      subtitle: z.string().min(1),
      description: z.string().min(1),
      domain: LearningDomainIdSchema,
      difficulty: DifficultyLevelSchema,
      status: PublicationStatusSchema,
      estimatedMinutes: z.number().positive(),
      learningObjectives: z.array(z.string().min(1)).min(1),
      prerequisiteLessonIds: z.array(z.string().min(1)),
      phase5LessonId: z.string().min(1).optional(),
      lldBlueprintIds: z.array(z.string().min(1)),
      scenarioPresetIds: z.array(ScenarioPresetIdSchema),
      chapterRefs: z.array(CurriculumChapterRefSchema),
      activities: z.array(LearningActivitySchema).min(1),
      assessmentIds: z.array(z.string().min(1)),
      completionThreshold: LessonCompletionThresholdSchema,
    })
    .superRefine((lesson, ctx) => {
      if (
        lesson.completionThreshold.minChaptersCompleted >
        lesson.chapterRefs.length
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Lesson "${lesson.id}" completionThreshold.minChaptersCompleted (${lesson.completionThreshold.minChaptersCompleted}) exceeds chapterRefs length (${lesson.chapterRefs.length})`,
          path: ["completionThreshold", "minChaptersCompleted"],
        });
      }

      const chapterIds = new Set<string>();
      lesson.chapterRefs.forEach((chapter, index) => {
        if (chapterIds.has(chapter.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate chapterRef id "${chapter.id}" in lesson "${lesson.id}"`,
            path: ["chapterRefs", index, "id"],
          });
        }
        chapterIds.add(chapter.id);
      });

      const activityIds = new Set<string>();
      lesson.activities.forEach((activity, index) => {
        if (activityIds.has(activity.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate activity id "${activity.id}" in lesson "${lesson.id}"`,
            path: ["activities", index, "id"],
          });
        }
        activityIds.add(activity.id);
      });
    });

export const CurriculumModuleSchema: z.ZodType<CurriculumModule> = z
  .object({
    id: z.string().min(1),
    courseId: z.string().min(1),
    pathId: z.string().min(1),
    order: z.number().int().positive(),
    title: z.string().min(1),
    description: z.string().min(1),
    estimatedMinutes: z.number().positive(),
    lessons: z.array(CurriculumLessonDefinitionSchema).min(1),
    assessmentIds: z.array(z.string().min(1)),
  })
  .superRefine((mod, ctx) => {
    mod.lessons.forEach((lesson, index) => {
      if (lesson.moduleId !== mod.id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Lesson "${lesson.id}" moduleId "${lesson.moduleId}" does not match parent module "${mod.id}"`,
          path: ["lessons", index, "moduleId"],
        });
      }
      if (lesson.courseId !== mod.courseId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Lesson "${lesson.id}" courseId "${lesson.courseId}" does not match module courseId "${mod.courseId}"`,
          path: ["lessons", index, "courseId"],
        });
      }
      if (lesson.pathId !== mod.pathId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Lesson "${lesson.id}" pathId "${lesson.pathId}" does not match module pathId "${mod.pathId}"`,
          path: ["lessons", index, "pathId"],
        });
      }
    });
  });

export const CurriculumCourseSchema: z.ZodType<CurriculumCourse> = z
  .object({
    id: z.string().min(1),
    pathId: z.string().min(1),
    order: z.number().int().positive(),
    title: z.string().min(1),
    subtitle: z.string().min(1),
    description: z.string().min(1),
    domain: LearningDomainIdSchema,
    difficulty: DifficultyLevelSchema,
    status: PublicationStatusSchema,
    estimatedMinutes: z.number().positive(),
    prerequisiteCourseIds: z.array(z.string().min(1)),
    modules: z.array(CurriculumModuleSchema).min(1),
  })
  .superRefine((course, ctx) => {
    course.modules.forEach((mod, index) => {
      if (mod.courseId !== course.id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Module "${mod.id}" courseId "${mod.courseId}" does not match parent course "${course.id}"`,
          path: ["modules", index, "courseId"],
        });
      }
      if (mod.pathId !== course.pathId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Module "${mod.id}" pathId "${mod.pathId}" does not match course pathId "${course.pathId}"`,
          path: ["modules", index, "pathId"],
        });
      }
    });
  });

export const LearningPathSchema: z.ZodType<LearningPath> = z
  .object({
    id: z.string().min(1),
    order: z.number().int().positive(),
    slug: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().min(1),
    description: z.string().min(1),
    domain: LearningDomainIdSchema,
    difficulty: DifficultyLevelSchema,
    status: PublicationStatusSchema,
    estimatedMinutes: z.number().positive(),
    learningOutcomes: z.array(z.string().min(1)).min(1),
    prerequisitePathIds: z.array(z.string().min(1)),
    courses: z.array(CurriculumCourseSchema).min(1),
  })
  .superRefine((path, ctx) => {
    path.courses.forEach((course, index) => {
      if (course.pathId !== path.id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Course "${course.id}" pathId "${course.pathId}" does not match parent path "${path.id}"`,
          path: ["courses", index, "pathId"],
        });
      }
    });
  });

export const AssessmentSourceRefSchema: z.ZodType<AssessmentSourceRef> = z.object(
  {
    kind: z.enum(["phase5-chapter", "phase6-lld", "curriculum"]),
    lessonId: z.string().min(1).optional(),
    chapterId: z.string().min(1).optional(),
    blueprintId: z.string().min(1).optional(),
    originalQuizId: z.string().min(1).optional(),
  }
);

export const AssessmentOptionSchema: z.ZodType<AssessmentOption> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  feedback: z.string().min(1).optional(),
});

export const PublicAssessmentOptionSchema: z.ZodType<PublicAssessmentOption> =
  z
    .object({
      id: z.string().min(1),
      label: z.string().min(1),
    })
    .strict();

export const AssessmentQuestionSchema: z.ZodType<AssessmentQuestion> = z
  .object({
    id: z.string().min(1),
    prompt: z.string().min(1),
    format: QuestionFormatSchema,
    points: z.number().positive(),
    options: z.array(AssessmentOptionSchema).min(2),
    correctOptionIds: z.array(z.string().min(1)).min(1),
    explanation: z.string().min(1),
    sourceRef: AssessmentSourceRefSchema.optional(),
  })
  .superRefine((question, ctx) => {
    const optionIds = new Set<string>();
    question.options.forEach((opt, index) => {
      if (optionIds.has(opt.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate option id "${opt.id}" in question "${question.id}"`,
          path: ["options", index, "id"],
        });
      }
      optionIds.add(opt.id);
    });

    const correctSet = new Set<string>();
    question.correctOptionIds.forEach((correctId, index) => {
      if (!optionIds.has(correctId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `correctOptionId "${correctId}" not found in options of question "${question.id}"`,
          path: ["correctOptionIds", index],
        });
      }
      if (correctSet.has(correctId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate correctOptionId "${correctId}" in question "${question.id}"`,
          path: ["correctOptionIds", index],
        });
      }
      correctSet.add(correctId);
    });

    if (question.format === "true-false") {
      if (question.options.length !== 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `true-false question "${question.id}" must have exactly 2 options`,
          path: ["options"],
        });
      }
      if (question.correctOptionIds.length !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `true-false question "${question.id}" must have exactly 1 correctOptionId`,
          path: ["correctOptionIds"],
        });
      }
    } else if (question.format === "single-choice") {
      if (question.correctOptionIds.length !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `single-choice question "${question.id}" must have exactly 1 correctOptionId`,
          path: ["correctOptionIds"],
        });
      }
    } else if (question.format === "multiple-choice") {
      if (question.correctOptionIds.length < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `multiple-choice question "${question.id}" must have at least 1 correctOptionId`,
          path: ["correctOptionIds"],
        });
      }
    }
  });

export const PublicAssessmentQuestionSchema: z.ZodType<PublicAssessmentQuestion> =
  z
    .object({
      id: z.string().min(1),
      prompt: z.string().min(1),
      format: QuestionFormatSchema,
      points: z.number().positive(),
      options: z.array(PublicAssessmentOptionSchema).min(2),
      sourceRef: AssessmentSourceRefSchema.optional(),
    })
    .strict();

export const AssessmentDefinitionSchema: z.ZodType<AssessmentDefinition> = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    domain: LearningDomainIdSchema,
    difficulty: DifficultyLevelSchema,
    passingScorePct: z.number().min(0).max(100),
    lessonId: z.string().min(1).optional(),
    moduleId: z.string().min(1).optional(),
    courseId: z.string().min(1).optional(),
    pathId: z.string().min(1).optional(),
    sourceRef: AssessmentSourceRefSchema.optional(),
    questions: z.array(AssessmentQuestionSchema).min(1),
  })
  .superRefine((assessment, ctx) => {
    const questionIds = new Set<string>();
    assessment.questions.forEach((question, index) => {
      if (questionIds.has(question.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate question id "${question.id}" in assessment "${assessment.id}"`,
          path: ["questions", index, "id"],
        });
      }
      questionIds.add(question.id);
    });
  });

export const PublicAssessmentDefinitionSchema: z.ZodType<PublicAssessmentDefinition> =
  z
    .object({
      id: z.string().min(1),
      title: z.string().min(1),
      description: z.string().min(1),
      domain: LearningDomainIdSchema,
      difficulty: DifficultyLevelSchema,
      passingScorePct: z.number().min(0).max(100),
      lessonId: z.string().min(1).optional(),
      moduleId: z.string().min(1).optional(),
      courseId: z.string().min(1).optional(),
      pathId: z.string().min(1).optional(),
      sourceRef: AssessmentSourceRefSchema.optional(),
      questions: z.array(PublicAssessmentQuestionSchema).min(1),
    })
    .strict();

export const OptionGradeFeedbackSchema: z.ZodType<OptionGradeFeedback> =
  z.object({
    optionId: z.string().min(1),
    label: z.string().min(1),
    selected: z.boolean(),
    isCorrectOption: z.boolean(),
    feedback: z.string().min(1).optional(),
  });

export const QuestionGradeResultSchema: z.ZodType<QuestionGradeResult> =
  z.object({
    questionId: z.string().min(1),
    format: QuestionFormatSchema,
    selectedOptionIds: z.array(z.string().min(1)),
    correctOptionIds: z.array(z.string().min(1)).min(1),
    isCorrect: z.boolean(),
    pointsEarned: z.number().nonnegative(),
    pointsPossible: z.number().positive(),
    explanation: z.string().min(1),
    optionFeedback: z.array(OptionGradeFeedbackSchema).min(2),
  });

export const AssessmentAttemptRecordSchema: z.ZodType<AssessmentAttemptRecord> =
  z.object({
    attemptId: z.string().min(1),
    assessmentId: z.string().min(1),
    submissionKey: z.string().min(1).optional(),
    submittedAtIso: z.string().min(1),
    answers: z.record(z.string().min(1), z.array(z.string().min(1))),
    score: z.number().nonnegative(),
    maxScore: z.number().positive(),
    scorePct: z.number().min(0).max(100),
    passed: z.boolean(),
    questionResults: z.array(QuestionGradeResultSchema).min(1),
  });

export const IsoDatetimeStringSchema = z.iso.datetime({
  offset: true,
  message: "Timestamp must be a valid ISO-8601 datetime string.",
});

export const SubmitAssessmentInputSchema: z.ZodType<SubmitAssessmentInput> =
  z.object({
    assessmentId: z.string().min(1),
    answers: z.record(z.string().min(1), z.array(z.string().min(1))),
    submissionKey: z.string().min(1).optional(),
  });

export const PathEnrollmentRecordSchema: z.ZodType<PathEnrollmentRecord> =
  z.object({
    pathId: z.string().min(1),
    enrolledAtIso: IsoDatetimeStringSchema,
    lastAccessedAtIso: IsoDatetimeStringSchema,
  });

export const LessonProgressRecordSchema: z.ZodType<LessonProgressRecord> =
  z.object({
    lessonId: z.string().min(1),
    pathId: z.string().min(1),
    courseId: z.string().min(1),
    moduleId: z.string().min(1),
    status: z.enum(["not-started", "in-progress", "completed"]),
    visitedChapterIds: z.array(z.string().min(1)),
    completedChapterIds: z.array(z.string().min(1)),
    visitedStepIds: z.array(z.string().min(1)),
    completedActivityIds: z.array(z.string().min(1)),
    visitedLldBlueprintIds: z.array(z.string().min(1)),
    lastChapterId: z.string().min(1).optional(),
    lastTimeMs: z.number().nonnegative().optional(),
    startedAtIso: IsoDatetimeStringSchema.optional(),
    completedAtIso: IsoDatetimeStringSchema.optional(),
    updatedAtIso: IsoDatetimeStringSchema,
  });

export const LessonProgressUpdateInputSchema: z.ZodType<LessonProgressUpdateInput> =
  z.object({
    lessonId: z.string().min(1),
    visitedChapterIds: z.array(z.string().min(1)).optional(),
    completedChapterIds: z.array(z.string().min(1)).optional(),
    visitedStepIds: z.array(z.string().min(1)).optional(),
    completedActivityIds: z.array(z.string().min(1)).optional(),
    visitedLldBlueprintIds: z.array(z.string().min(1)).optional(),
    lastChapterId: z.string().min(1).optional(),
    lastTimeMs: z.number().nonnegative().optional(),
    timestampIso: IsoDatetimeStringSchema,
  });

export const ResumeTargetSchema: z.ZodType<ResumeTarget> = z.object({
  pathId: z.string().min(1),
  courseId: z.string().min(1),
  moduleId: z.string().min(1),
  lessonId: z.string().min(1),
  chapterId: z.string().min(1).optional(),
  timeMs: z.number().nonnegative().optional(),
  phase5LessonId: z.string().min(1).optional(),
  lldBlueprintId: z.string().min(1).optional(),
  updatedAtIso: IsoDatetimeStringSchema,
});

export const PersistedLearnerProgressStateSchema: z.ZodType<PersistedLearnerProgressState> =
  z.object({
    learnerId: z.string().min(1),
    schemaVersion: z.literal(1),
    enrollments: z.record(z.string().min(1), PathEnrollmentRecordSchema),
    lessonProgress: z.record(z.string().min(1), LessonProgressRecordSchema),
    attempts: z.array(AssessmentAttemptRecordSchema),
    lastResumeTarget: ResumeTargetSchema.optional(),
    updatedAtIso: z.string().min(1).optional(),
  });

export const CurriculumUnlockStatusSchema: z.ZodType<CurriculumUnlockStatus> =
  z.object({
    unlocked: z.boolean(),
    statusHint: z.literal("locked").optional(),
    unmetPrerequisiteIds: z.array(z.string().min(1)),
    reason: z.string().min(1).optional(),
  });

export const DerivedLessonProgressSchema: z.ZodType<DerivedLessonProgress> =
  z.object({
    lessonId: z.string().min(1),
    status: ProgressStatusSchema,
    unlockStatus: CurriculumUnlockStatusSchema,
    completionPct: z.number().min(0).max(100),
    chaptersTotal: z.number().int().nonnegative(),
    chaptersCompleted: z.number().int().nonnegative(),
    chaptersVisited: z.number().int().nonnegative(),
    activitiesTotal: z.number().int().nonnegative(),
    activitiesCompleted: z.number().int().nonnegative(),
    assessmentsTotal: z.number().int().nonnegative(),
    assessmentsPassed: z.number().int().nonnegative(),
    bestScorePctByAssessment: z.record(
      z.string().min(1),
      z.number().min(0).max(100)
    ),
    lastChapterId: z.string().min(1).optional(),
    lastTimeMs: z.number().nonnegative().optional(),
    completedAtIso: z.string().min(1).optional(),
  });

export const DerivedModuleProgressSchema: z.ZodType<DerivedModuleProgress> =
  z.object({
    moduleId: z.string().min(1),
    status: ProgressStatusSchema,
    completionPct: z.number().min(0).max(100),
    lessonsTotal: z.number().int().nonnegative(),
    lessonsCompleted: z.number().int().nonnegative(),
    assessmentsTotal: z.number().int().nonnegative(),
    assessmentsPassed: z.number().int().nonnegative(),
    lessons: z.array(DerivedLessonProgressSchema),
  });

export const DerivedCourseProgressSchema: z.ZodType<DerivedCourseProgress> =
  z.object({
    courseId: z.string().min(1),
    status: ProgressStatusSchema,
    unlockStatus: CurriculumUnlockStatusSchema,
    completionPct: z.number().min(0).max(100),
    lessonsTotal: z.number().int().nonnegative(),
    lessonsCompleted: z.number().int().nonnegative(),
    modules: z.array(DerivedModuleProgressSchema),
  });

export const DerivedPathProgressSchema: z.ZodType<DerivedPathProgress> =
  z.object({
    pathId: z.string().min(1),
    enrolled: z.boolean(),
    enrolledAtIso: z.string().min(1).optional(),
    status: ProgressStatusSchema,
    unlockStatus: CurriculumUnlockStatusSchema,
    completionPct: z.number().min(0).max(100),
    coursesTotal: z.number().int().nonnegative(),
    coursesCompleted: z.number().int().nonnegative(),
    lessonsTotal: z.number().int().nonnegative(),
    lessonsCompleted: z.number().int().nonnegative(),
    courses: z.array(DerivedCourseProgressSchema),
  });

export const RecommendedNextItemSchema: z.ZodType<RecommendedNextItem> =
  z.object({
    kind: z.enum(["resume-lesson", "start-lesson", "explore-path"]),
    pathId: z.string().min(1),
    pathTitle: z.string().min(1),
    courseId: z.string().min(1),
    courseTitle: z.string().min(1),
    moduleId: z.string().min(1),
    lessonId: z.string().min(1),
    lessonTitle: z.string().min(1),
    chapterId: z.string().min(1).optional(),
    timeMs: z.number().nonnegative().optional(),
    reason: z.string().min(1),
  });

export const DashboardSummarySchema: z.ZodType<DashboardSummary> = z.object({
  learnerId: z.string().min(1),
  enrolledPathCount: z.number().int().nonnegative(),
  completedPathCount: z.number().int().nonnegative(),
  completedLessonCount: z.number().int().nonnegative(),
  inProgressLessonCount: z.number().int().nonnegative(),
  totalPublishedLessons: z.number().int().nonnegative(),
  assessmentAttemptsCount: z.number().int().nonnegative(),
  passedAssessmentsCount: z.number().int().nonnegative(),
  averageAssessmentScorePct: z.number().min(0).max(100).nullable(),
  overallCompletionPct: z.number().min(0).max(100),
  resumeTarget: ResumeTargetSchema.optional(),
  recommendedNext: RecommendedNextItemSchema.optional(),
  paths: z.array(DerivedPathProgressSchema),
  recentAttempts: z.array(AssessmentAttemptRecordSchema),
});

export const LearningCatalogSchema: z.ZodType<LearningCatalog> = z.object({
  paths: z.array(LearningPathSchema).min(1),
  assessments: z.array(AssessmentDefinitionSchema),
});

function assertAcyclicPrerequisites(
  kind: "path" | "course" | "lesson",
  adjacency: ReadonlyMap<string, readonly string[]>
): void {
  const visitState = new Map<string, "visiting" | "visited">();

  const dfs = (nodeId: string, stack: string[]): void => {
    const state = visitState.get(nodeId);
    if (state === "visited") {
      return;
    }
    if (state === "visiting") {
      const cycleStart = stack.indexOf(nodeId);
      const cyclePath = [...stack.slice(cycleStart), nodeId].join(" -> ");
      throw new Error(
        `Prerequisite cycle detected in ${kind} graph: ${cyclePath}`
      );
    }

    visitState.set(nodeId, "visiting");
    const prerequisites = adjacency.get(nodeId) ?? [];
    for (const prereqId of prerequisites) {
      if (!adjacency.has(prereqId)) {
        throw new Error(
          `Unknown ${kind} prerequisite "${prereqId}" referenced by "${nodeId}"`
        );
      }
      if (prereqId === nodeId) {
        throw new Error(
          `Prerequisite cycle detected in ${kind} graph: ${nodeId} -> ${nodeId}`
        );
      }
      dfs(prereqId, [...stack, nodeId]);
    }
    visitState.set(nodeId, "visited");
  };

  for (const nodeId of adjacency.keys()) {
    dfs(nodeId, []);
  }
}

function getDefaultPhase5Registry(): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map<string, ReadonlySet<string>>([
    [
      REQUEST_JOURNEY_LESSON.id,
      new Set(REQUEST_JOURNEY_LESSON.chapters.map((chapter) => chapter.id)),
    ],
  ]);
}

function getDefaultLldBlueprintIds(): ReadonlySet<string> {
  return new Set(LLD_BLUEPRINT_CATALOGUE.map((blueprint) => blueprint.id));
}

/**
 * Validates the full Phase 7 curriculum and assessment catalog:
 * - Zod contract validation on every path, course, module, lesson, and assessment
 * - Unique IDs across paths, slugs, courses, modules, lessons, assessments, and questions
 * - Valid prerequisite references with DAG cycle detection across paths, courses, and lessons
 * - Valid Phase 5 lesson/chapter IDs and Phase 6 LLD blueprint IDs
 */
export function validateLearningCatalog(
  catalog: LearningCatalog,
  options?: LearningCatalogValidationOptions
): LearningCatalog {
  const parsed = LearningCatalogSchema.parse(catalog);

  const validPhase5 = options?.validPhase5LessonIds ?? getDefaultPhase5Registry();
  const validLldIds = options?.validLldBlueprintIds ?? getDefaultLldBlueprintIds();

  const pathIds = new Set<string>();
  const pathSlugs = new Set<string>();
  const courseIds = new Set<string>();
  const moduleIds = new Set<string>();
  const lessonIds = new Set<string>();
  const assessmentIds = new Set<string>();
  const questionIds = new Set<string>();

  const pathPrereqs = new Map<string, readonly string[]>();
  const coursePrereqs = new Map<string, readonly string[]>();
  const lessonPrereqs = new Map<string, readonly string[]>();

  for (const assessment of parsed.assessments) {
    if (assessmentIds.has(assessment.id)) {
      throw new Error(`Duplicate assessment id "${assessment.id}"`);
    }
    assessmentIds.add(assessment.id);

    for (const question of assessment.questions) {
      if (questionIds.has(question.id)) {
        throw new Error(
          `Duplicate question id "${question.id}" across assessments`
        );
      }
      questionIds.add(question.id);
    }
  }

  for (const path of parsed.paths) {
    if (pathIds.has(path.id)) {
      throw new Error(`Duplicate path id "${path.id}"`);
    }
    if (pathSlugs.has(path.slug)) {
      throw new Error(`Duplicate path slug "${path.slug}"`);
    }
    pathIds.add(path.id);
    pathSlugs.add(path.slug);
    pathPrereqs.set(path.id, path.prerequisitePathIds);

    for (const course of path.courses) {
      if (courseIds.has(course.id)) {
        throw new Error(`Duplicate course id "${course.id}"`);
      }
      courseIds.add(course.id);
      coursePrereqs.set(course.id, course.prerequisiteCourseIds);

      for (const mod of course.modules) {
        if (moduleIds.has(mod.id)) {
          throw new Error(`Duplicate module id "${mod.id}"`);
        }
        moduleIds.add(mod.id);

        for (const assessId of mod.assessmentIds) {
          if (!assessmentIds.has(assessId)) {
            throw new Error(
              `Module "${mod.id}" references unknown assessment "${assessId}"`
            );
          }
        }

        for (const lesson of mod.lessons) {
          if (lessonIds.has(lesson.id)) {
            throw new Error(`Duplicate lesson id "${lesson.id}"`);
          }
          lessonIds.add(lesson.id);
          lessonPrereqs.set(lesson.id, lesson.prerequisiteLessonIds);

          if (lesson.phase5LessonId) {
            const validChapters = validPhase5.get(lesson.phase5LessonId);
            if (!validChapters) {
              throw new Error(
                `Lesson "${lesson.id}" references unknown phase5LessonId "${lesson.phase5LessonId}"`
              );
            }
            for (const chapterRef of lesson.chapterRefs) {
              if (
                chapterRef.phase5ChapterId &&
                !validChapters.has(chapterRef.phase5ChapterId)
              ) {
                throw new Error(
                  `Lesson "${lesson.id}" chapterRef "${chapterRef.id}" references unknown phase5ChapterId "${chapterRef.phase5ChapterId}"`
                );
              }
            }
            for (const activity of lesson.activities) {
              if (
                activity.phase5LessonId &&
                !validPhase5.has(activity.phase5LessonId)
              ) {
                throw new Error(
                  `Activity "${activity.id}" references unknown phase5LessonId "${activity.phase5LessonId}"`
                );
              }
              if (activity.phase5ChapterId) {
                const targetLessonId =
                  activity.phase5LessonId ?? lesson.phase5LessonId;
                const activityChapters = validPhase5.get(targetLessonId);
                if (!activityChapters?.has(activity.phase5ChapterId)) {
                  throw new Error(
                    `Activity "${activity.id}" references unknown phase5ChapterId "${activity.phase5ChapterId}"`
                  );
                }
              }
            }
          } else {
            for (const activity of lesson.activities) {
              if (
                activity.phase5LessonId &&
                !validPhase5.has(activity.phase5LessonId)
              ) {
                throw new Error(
                  `Activity "${activity.id}" references unknown phase5LessonId "${activity.phase5LessonId}"`
                );
              }
            }
          }

          for (const blueprintId of lesson.lldBlueprintIds) {
            if (!validLldIds.has(blueprintId)) {
              throw new Error(
                `Lesson "${lesson.id}" references unknown lldBlueprintId "${blueprintId}"`
              );
            }
          }

          for (const chapterRef of lesson.chapterRefs) {
            if (
              chapterRef.lldBlueprintId &&
              !validLldIds.has(chapterRef.lldBlueprintId)
            ) {
              throw new Error(
                `ChapterRef "${chapterRef.id}" references unknown lldBlueprintId "${chapterRef.lldBlueprintId}"`
              );
            }
            if (
              chapterRef.assessmentId &&
              !assessmentIds.has(chapterRef.assessmentId)
            ) {
              throw new Error(
                `ChapterRef "${chapterRef.id}" references unknown assessmentId "${chapterRef.assessmentId}"`
              );
            }
          }

          for (const activity of lesson.activities) {
            if (
              activity.lldBlueprintId &&
              !validLldIds.has(activity.lldBlueprintId)
            ) {
              throw new Error(
                `Activity "${activity.id}" references unknown lldBlueprintId "${activity.lldBlueprintId}"`
              );
            }
            if (
              activity.assessmentId &&
              !assessmentIds.has(activity.assessmentId)
            ) {
              throw new Error(
                `Activity "${activity.id}" references unknown assessmentId "${activity.assessmentId}"`
              );
            }
          }

          for (const assessId of lesson.assessmentIds) {
            if (!assessmentIds.has(assessId)) {
              throw new Error(
                `Lesson "${lesson.id}" references unknown assessmentId "${assessId}"`
              );
            }
          }

          for (const reqAssessId of lesson.completionThreshold
            .requiredAssessmentIds ?? []) {
            if (!assessmentIds.has(reqAssessId)) {
              throw new Error(
                `Lesson "${lesson.id}" requiredAssessmentIds references unknown assessment "${reqAssessId}"`
              );
            }
          }
        }
      }
    }
  }

  assertAcyclicPrerequisites("path", pathPrereqs);
  assertAcyclicPrerequisites("course", coursePrereqs);
  assertAcyclicPrerequisites("lesson", lessonPrereqs);

  return parsed;
}
