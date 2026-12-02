import type {
  LearningDomainId,
  ScenarioPresetId,
} from "@/engines/content/shellSchema";

export type DifficultyLevel = "foundational" | "intermediate" | "advanced";

export type PublicationStatus = "published" | "draft";

export type ProgressStatus =
  | "not-started"
  | "in-progress"
  | "completed"
  | "locked";

export type LearningActivityKind =
  | "interactive-3d-lesson"
  | "lld-exploration"
  | "simulation-experiment"
  | "assessment"
  | "concept-reading";

export type QuestionFormat =
  | "single-choice"
  | "multiple-choice"
  | "true-false";

export interface LearningActivity {
  readonly id: string;
  readonly kind: LearningActivityKind;
  readonly title: string;
  readonly description: string;
  readonly estimatedMinutes: number;
  readonly phase5LessonId?: string;
  readonly phase5ChapterId?: string;
  readonly scenarioPresetId?: ScenarioPresetId;
  readonly lldBlueprintId?: string;
  readonly assessmentId?: string;
  readonly conceptNotes?: readonly string[];
}

export interface CurriculumChapterRef {
  readonly id: string;
  readonly order: number;
  readonly title: string;
  readonly summary: string;
  readonly phase5ChapterId?: string;
  readonly startTimeMs?: number;
  readonly endTimeMs?: number;
  readonly lldBlueprintId?: string;
  readonly assessmentId?: string;
  readonly estimatedMinutes?: number;
}

export interface LessonCompletionThreshold {
  readonly minChaptersCompleted: number;
  readonly requiredAssessmentIds?: readonly string[];
}

export interface CurriculumLessonDefinition {
  readonly id: string;
  readonly moduleId: string;
  readonly courseId: string;
  readonly pathId: string;
  readonly order: number;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly status: PublicationStatus;
  readonly estimatedMinutes: number;
  readonly learningObjectives: readonly string[];
  readonly prerequisiteLessonIds: readonly string[];
  readonly phase5LessonId?: string;
  readonly lldBlueprintIds: readonly string[];
  readonly scenarioPresetIds: readonly ScenarioPresetId[];
  readonly chapterRefs: readonly CurriculumChapterRef[];
  readonly activities: readonly LearningActivity[];
  readonly assessmentIds: readonly string[];
  readonly completionThreshold: LessonCompletionThreshold;
}

export interface CurriculumModule {
  readonly id: string;
  readonly courseId: string;
  readonly pathId: string;
  readonly order: number;
  readonly title: string;
  readonly description: string;
  readonly estimatedMinutes: number;
  readonly lessons: readonly CurriculumLessonDefinition[];
  readonly assessmentIds: readonly string[];
}

export interface CurriculumCourse {
  readonly id: string;
  readonly pathId: string;
  readonly order: number;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly status: PublicationStatus;
  readonly estimatedMinutes: number;
  readonly prerequisiteCourseIds: readonly string[];
  readonly modules: readonly CurriculumModule[];
}

export interface LearningPath {
  readonly id: string;
  readonly order: number;
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly status: PublicationStatus;
  readonly estimatedMinutes: number;
  readonly learningOutcomes: readonly string[];
  readonly prerequisitePathIds: readonly string[];
  readonly courses: readonly CurriculumCourse[];
}

export interface AssessmentSourceRef {
  readonly kind: "phase5-chapter" | "phase6-lld" | "curriculum";
  readonly lessonId?: string;
  readonly chapterId?: string;
  readonly blueprintId?: string;
  readonly originalQuizId?: string;
}

export interface AssessmentOption {
  readonly id: string;
  readonly label: string;
  readonly feedback?: string;
}

export interface PublicAssessmentOption {
  readonly id: string;
  readonly label: string;
}

export interface AssessmentQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly format: QuestionFormat;
  readonly points: number;
  readonly options: readonly AssessmentOption[];
  readonly correctOptionIds: readonly string[];
  readonly explanation: string;
  readonly sourceRef?: AssessmentSourceRef;
}

export interface PublicAssessmentQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly format: QuestionFormat;
  readonly points: number;
  readonly options: readonly PublicAssessmentOption[];
  readonly sourceRef?: AssessmentSourceRef;
}

export interface AssessmentDefinition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly passingScorePct: number;
  readonly lessonId?: string;
  readonly moduleId?: string;
  readonly courseId?: string;
  readonly pathId?: string;
  readonly sourceRef?: AssessmentSourceRef;
  readonly questions: readonly AssessmentQuestion[];
}

export interface PublicAssessmentDefinition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly passingScorePct: number;
  readonly lessonId?: string;
  readonly moduleId?: string;
  readonly courseId?: string;
  readonly pathId?: string;
  readonly sourceRef?: AssessmentSourceRef;
  readonly questions: readonly PublicAssessmentQuestion[];
}

export interface PublicAssessmentSummary {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly passingScorePct: number;
  readonly questionCount: number;
  readonly estimatedMinutes: number;
  readonly lessonId?: string;
  readonly moduleId?: string;
  readonly courseId?: string;
  readonly pathId?: string;
  readonly sourceRef?: AssessmentSourceRef;
}

export interface AssessmentAttemptSummary {
  readonly attemptId: string;
  readonly assessmentId: string;
  readonly submittedAtIso: string;
  readonly score: number;
  readonly maxScore: number;
  readonly scorePct: number;
  readonly passed: boolean;
}

export interface OptionGradeFeedback {
  readonly optionId: string;
  readonly label: string;
  readonly selected: boolean;
  readonly isCorrectOption: boolean;
  readonly feedback?: string;
}

export interface QuestionGradeResult {
  readonly questionId: string;
  readonly format: QuestionFormat;
  readonly selectedOptionIds: readonly string[];
  readonly correctOptionIds: readonly string[];
  readonly isCorrect: boolean;
  readonly pointsEarned: number;
  readonly pointsPossible: number;
  readonly explanation: string;
  readonly optionFeedback: readonly OptionGradeFeedback[];
}

export interface AssessmentAttemptRecord {
  readonly attemptId: string;
  readonly assessmentId: string;
  readonly submissionKey?: string;
  readonly submittedAtIso: string;
  readonly answers: Readonly<Record<string, readonly string[]>>;
  readonly score: number;
  readonly maxScore: number;
  readonly scorePct: number;
  readonly passed: boolean;
  readonly questionResults: readonly QuestionGradeResult[];
}

export interface SubmitAssessmentInput {
  readonly assessmentId: string;
  readonly answers: Readonly<Record<string, readonly string[]>>;
  readonly submissionKey?: string;
}

export interface PathEnrollmentRecord {
  readonly pathId: string;
  readonly enrolledAtIso: string;
  readonly lastAccessedAtIso: string;
}

export interface LessonProgressRecord {
  readonly lessonId: string;
  readonly pathId: string;
  readonly courseId: string;
  readonly moduleId: string;
  readonly status: Exclude<ProgressStatus, "locked">;
  readonly visitedChapterIds: readonly string[];
  readonly completedChapterIds: readonly string[];
  readonly visitedStepIds: readonly string[];
  readonly completedActivityIds: readonly string[];
  readonly visitedLldBlueprintIds: readonly string[];
  readonly lastChapterId?: string;
  readonly lastTimeMs?: number;
  readonly startedAtIso?: string;
  readonly completedAtIso?: string;
  readonly updatedAtIso: string;
}

export interface LessonProgressUpdateInput {
  readonly lessonId: string;
  readonly visitedChapterIds?: readonly string[];
  readonly completedChapterIds?: readonly string[];
  readonly visitedStepIds?: readonly string[];
  readonly completedActivityIds?: readonly string[];
  readonly visitedLldBlueprintIds?: readonly string[];
  readonly lastChapterId?: string;
  readonly lastTimeMs?: number;
  readonly timestampIso: string;
}

export interface ResumeTarget {
  readonly pathId: string;
  readonly courseId: string;
  readonly moduleId: string;
  readonly lessonId: string;
  readonly chapterId?: string;
  readonly timeMs?: number;
  readonly phase5LessonId?: string;
  readonly lldBlueprintId?: string;
  readonly updatedAtIso: string;
}

export interface PersistedLearnerProgressState {
  readonly learnerId: string;
  readonly schemaVersion: 1;
  readonly enrollments: Readonly<Record<string, PathEnrollmentRecord>>;
  readonly lessonProgress: Readonly<Record<string, LessonProgressRecord>>;
  readonly attempts: readonly AssessmentAttemptRecord[];
  readonly lastResumeTarget?: ResumeTarget;
  readonly updatedAtIso?: string;
}

export interface CurriculumUnlockStatus {
  readonly unlocked: boolean;
  readonly statusHint?: "locked";
  readonly unmetPrerequisiteIds: readonly string[];
  readonly reason?: string;
}

export interface DerivedLessonProgress {
  readonly lessonId: string;
  readonly status: ProgressStatus;
  readonly unlockStatus: CurriculumUnlockStatus;
  readonly completionPct: number;
  readonly chaptersTotal: number;
  readonly chaptersCompleted: number;
  readonly chaptersVisited: number;
  readonly activitiesTotal: number;
  readonly activitiesCompleted: number;
  readonly assessmentsTotal: number;
  readonly assessmentsPassed: number;
  readonly bestScorePctByAssessment: Readonly<Record<string, number>>;
  readonly lastChapterId?: string;
  readonly lastTimeMs?: number;
  readonly completedAtIso?: string;
}

export interface DerivedModuleProgress {
  readonly moduleId: string;
  readonly status: ProgressStatus;
  readonly completionPct: number;
  readonly lessonsTotal: number;
  readonly lessonsCompleted: number;
  readonly assessmentsTotal: number;
  readonly assessmentsPassed: number;
  readonly lessons: readonly DerivedLessonProgress[];
}

export interface DerivedCourseProgress {
  readonly courseId: string;
  readonly status: ProgressStatus;
  readonly unlockStatus: CurriculumUnlockStatus;
  readonly completionPct: number;
  readonly lessonsTotal: number;
  readonly lessonsCompleted: number;
  readonly modules: readonly DerivedModuleProgress[];
}

export interface DerivedPathProgress {
  readonly pathId: string;
  readonly enrolled: boolean;
  readonly enrolledAtIso?: string;
  readonly status: ProgressStatus;
  readonly unlockStatus: CurriculumUnlockStatus;
  readonly completionPct: number;
  readonly coursesTotal: number;
  readonly coursesCompleted: number;
  readonly lessonsTotal: number;
  readonly lessonsCompleted: number;
  readonly courses: readonly DerivedCourseProgress[];
}

export interface RecommendedNextItem {
  readonly kind: "resume-lesson" | "start-lesson" | "explore-path";
  readonly pathId: string;
  readonly pathTitle: string;
  readonly courseId: string;
  readonly courseTitle: string;
  readonly moduleId: string;
  readonly lessonId: string;
  readonly lessonTitle: string;
  readonly chapterId?: string;
  readonly timeMs?: number;
  readonly reason: string;
}

export interface DashboardSummary {
  readonly learnerId: string;
  readonly enrolledPathCount: number;
  readonly completedPathCount: number;
  readonly completedLessonCount: number;
  readonly inProgressLessonCount: number;
  readonly totalPublishedLessons: number;
  readonly assessmentAttemptsCount: number;
  readonly passedAssessmentsCount: number;
  readonly averageAssessmentScorePct: number | null;
  readonly overallCompletionPct: number;
  readonly resumeTarget?: ResumeTarget;
  readonly recommendedNext?: RecommendedNextItem;
  readonly paths: readonly DerivedPathProgress[];
  readonly recentAttempts: readonly AssessmentAttemptRecord[];
}

export interface LearningCatalog {
  readonly paths: readonly LearningPath[];
  readonly assessments: readonly AssessmentDefinition[];
}

export interface LearningCatalogValidationOptions {
  readonly validPhase5LessonIds?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly validLldBlueprintIds?: ReadonlySet<string>;
}
