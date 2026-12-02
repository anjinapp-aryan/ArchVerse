import { z } from "zod";
import type { LessonChapter } from "@/engine/lessons/lessonTypes";
import type { LLDKnowledgeCheck } from "@/engine/lld/lldTypes";
import type { LearningDomainId } from "@/engines/content/shellSchema";
import {
  AssessmentAttemptRecordSchema,
  AssessmentDefinitionSchema,
  PublicAssessmentDefinitionSchema,
} from "./learningSchema";
import type {
  AssessmentAttemptRecord,
  AssessmentDefinition,
  DifficultyLevel,
  OptionGradeFeedback,
  PersistedLearnerProgressState,
  PublicAssessmentDefinition,
  QuestionGradeResult,
} from "./learningTypes";

export interface Phase5AdapterMetadata {
  readonly domain?: LearningDomainId;
  readonly difficulty?: DifficultyLevel;
  readonly pathId?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly curriculumLessonId?: string;
}

export interface Phase6AdapterMetadata {
  readonly domain?: LearningDomainId;
  readonly difficulty?: DifficultyLevel;
  readonly pathId?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly curriculumLessonId?: string;
  readonly blueprintTitle?: string;
}

export interface GradeAssessmentOptions {
  readonly submissionKey?: string;
  readonly submittedAtIso?: string;
  readonly attemptId?: string;
}

export interface RecordAssessmentAttemptResult {
  readonly state: PersistedLearnerProgressState;
  readonly attempt: AssessmentAttemptRecord;
  readonly deduplicated: boolean;
}

const AnswersMapSchema = z.record(
  z.string().min(1),
  z.array(z.string().min(1))
);

/**
 * Adapts an embedded Phase 5 chapter `knowledgeCheck` into a first-class
 * Phase 7 `AssessmentDefinition` without duplicating lesson prose.
 */
export function adaptPhase5KnowledgeCheck(
  lessonId: string,
  chapter: LessonChapter,
  meta?: Phase5AdapterMetadata
): AssessmentDefinition {
  const quiz = chapter.knowledgeCheck;
  if (!quiz) {
    throw new Error(
      `Phase 5 chapter "${chapter.id}" in lesson "${lessonId}" does not define a knowledgeCheck`
    );
  }

  const assessmentId = `assess-${lessonId}-${chapter.id}`;
  const sourceRef = {
    kind: "phase5-chapter" as const,
    lessonId,
    chapterId: chapter.id,
    originalQuizId: quiz.id,
  };

  return AssessmentDefinitionSchema.parse({
    id: assessmentId,
    title: `${chapter.title} — Knowledge Check`,
    description: chapter.summary,
    domain: meta?.domain ?? "distributed-systems",
    difficulty: meta?.difficulty ?? "foundational",
    passingScorePct: 100,
    ...(meta?.curriculumLessonId ? { lessonId: meta.curriculumLessonId } : {}),
    ...(meta?.moduleId ? { moduleId: meta.moduleId } : {}),
    ...(meta?.courseId ? { courseId: meta.courseId } : {}),
    ...(meta?.pathId ? { pathId: meta.pathId } : {}),
    sourceRef,
    questions: [
      {
        id: `q-${lessonId}-${chapter.id}-${quiz.id}`,
        prompt: quiz.question,
        format: "single-choice",
        points: 1,
        options: quiz.options.map((opt) => ({
          id: opt.id,
          label: opt.label,
          feedback: opt.feedback,
        })),
        correctOptionIds: [quiz.correctOptionId],
        explanation: quiz.explanation,
        sourceRef,
      },
    ],
  });
}

/**
 * Adapts a Phase 6 LLD blueprint `knowledgeCheck` into a first-class
 * Phase 7 `AssessmentDefinition`.
 */
export function adaptPhase6LldQuiz(
  blueprintId: string,
  quiz: LLDKnowledgeCheck,
  meta?: Phase6AdapterMetadata
): AssessmentDefinition {
  const assessmentId = `assess-${blueprintId}-${quiz.id}`;
  const sourceRef = {
    kind: "phase6-lld" as const,
    blueprintId,
    originalQuizId: quiz.id,
  };

  return AssessmentDefinitionSchema.parse({
    id: assessmentId,
    title: meta?.blueprintTitle
      ? `${meta.blueprintTitle} — Concept Check (${quiz.id})`
      : `LLD Concept Check (${quiz.id})`,
    description: quiz.question,
    domain: meta?.domain ?? "lld",
    difficulty: meta?.difficulty ?? "intermediate",
    passingScorePct: 100,
    ...(meta?.curriculumLessonId ? { lessonId: meta.curriculumLessonId } : {}),
    ...(meta?.moduleId ? { moduleId: meta.moduleId } : {}),
    ...(meta?.courseId ? { courseId: meta.courseId } : {}),
    ...(meta?.pathId ? { pathId: meta.pathId } : {}),
    sourceRef,
    questions: [
      {
        id: `q-${blueprintId}-${quiz.id}`,
        prompt: quiz.question,
        format: "single-choice",
        points: 1,
        options: quiz.options.map((opt) => ({
          id: opt.id,
          label: opt.label,
          feedback: opt.feedback,
        })),
        correctOptionIds: [quiz.correctOptionId],
        explanation: quiz.explanation,
        sourceRef,
      },
    ],
  });
}

/**
 * Produces an anti-spoiler public assessment payload safe to send to a client
 * before submission: strips `correctOptionIds`, `explanation`, and per-option
 * `feedback`.
 */
export function stripAssessmentAnswers(
  def: AssessmentDefinition
): PublicAssessmentDefinition {
  const validated = AssessmentDefinitionSchema.parse(def);

  return PublicAssessmentDefinitionSchema.parse({
    id: validated.id,
    title: validated.title,
    description: validated.description,
    domain: validated.domain,
    difficulty: validated.difficulty,
    passingScorePct: validated.passingScorePct,
    ...(validated.lessonId !== undefined ? { lessonId: validated.lessonId } : {}),
    ...(validated.moduleId !== undefined ? { moduleId: validated.moduleId } : {}),
    ...(validated.courseId !== undefined ? { courseId: validated.courseId } : {}),
    ...(validated.pathId !== undefined ? { pathId: validated.pathId } : {}),
    ...(validated.sourceRef !== undefined
      ? { sourceRef: validated.sourceRef }
      : {}),
    questions: validated.questions.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      format: question.format,
      points: question.points,
      options: question.options.map((opt) => ({
        id: opt.id,
        label: opt.label,
      })),
      ...(question.sourceRef !== undefined
        ? { sourceRef: question.sourceRef }
        : {}),
    })),
  });
}

function isQuestionSelectionCorrect(
  format: AssessmentDefinition["questions"][number]["format"],
  selectedSet: ReadonlySet<string>,
  correctSet: ReadonlySet<string>
): boolean {
  if (format === "single-choice" || format === "true-false") {
    if (selectedSet.size !== 1 || correctSet.size !== 1) {
      return false;
    }
    const [selected] = selectedSet;
    return selected !== undefined && correctSet.has(selected);
  }

  // multiple-choice: exact set match (all-or-nothing, 0 partial credit)
  if (selectedSet.size !== correctSet.size) {
    return false;
  }
  for (const correctId of correctSet) {
    if (!selectedSet.has(correctId)) {
      return false;
    }
  }
  return true;
}

/**
 * Deterministically grades an assessment submission against an `AssessmentDefinition`,
 * returning full explanations and per-option feedback only after grading.
 */
export function gradeAssessmentSubmission(
  def: AssessmentDefinition,
  answers: Readonly<Record<string, readonly string[]>>,
  options?: GradeAssessmentOptions
): AssessmentAttemptRecord {
  const validatedDef = AssessmentDefinitionSchema.parse(def);
  const validatedAnswers = AnswersMapSchema.parse(answers);

  const normalizedAnswers: Record<string, readonly string[]> = {};
  const questionResults: QuestionGradeResult[] = [];

  let score = 0;
  let maxScore = 0;

  for (const question of validatedDef.questions) {
    const rawSelected = validatedAnswers[question.id] ?? [];
    const selectedOptionIds = [...new Set(rawSelected)];
    normalizedAnswers[question.id] = selectedOptionIds;

    const selectedSet = new Set(selectedOptionIds);
    const correctSet = new Set(question.correctOptionIds);

    const isCorrect = isQuestionSelectionCorrect(
      question.format,
      selectedSet,
      correctSet
    );
    const pointsEarned = isCorrect ? question.points : 0;

    score += pointsEarned;
    maxScore += question.points;

    const optionFeedback: OptionGradeFeedback[] = question.options.map(
      (opt) => ({
        optionId: opt.id,
        label: opt.label,
        selected: selectedSet.has(opt.id),
        isCorrectOption: correctSet.has(opt.id),
        ...(opt.feedback !== undefined ? { feedback: opt.feedback } : {}),
      })
    );

    questionResults.push({
      questionId: question.id,
      format: question.format,
      selectedOptionIds,
      correctOptionIds: [...question.correctOptionIds],
      isCorrect,
      pointsEarned,
      pointsPossible: question.points,
      explanation: question.explanation,
      optionFeedback,
    });
  }

  const scorePct =
    maxScore > 0 ? Math.round((score / maxScore) * 10_000) / 100 : 0;
  const passed = scorePct >= validatedDef.passingScorePct;
  const submittedAtIso = options?.submittedAtIso ?? new Date().toISOString();
  const suffix = options?.submissionKey
    ? options.submissionKey
    : typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const attemptId = options?.attemptId ?? `attempt-${validatedDef.id}-${suffix}`;

  return AssessmentAttemptRecordSchema.parse({
    attemptId,
    assessmentId: validatedDef.id,
    ...(options?.submissionKey !== undefined
      ? { submissionKey: options.submissionKey }
      : {}),
    submittedAtIso,
    answers: normalizedAnswers,
    score,
    maxScore,
    scorePct,
    passed,
    questionResults,
  });
}

/**
 * Records a graded attempt into `PersistedLearnerProgressState` idempotently.
 * Duplicate calls with the same `submissionKey` return the previously stored
 * attempt with `deduplicated: true` and do not mutate or append to `attempts`.
 */
export function recordAssessmentAttempt(
  state: PersistedLearnerProgressState,
  attempt: AssessmentAttemptRecord
): RecordAssessmentAttemptResult {
  const validatedAttempt = AssessmentAttemptRecordSchema.parse(attempt);

  if (validatedAttempt.submissionKey !== undefined) {
    const existing = state.attempts.find(
      (candidate) =>
        candidate.submissionKey !== undefined &&
        candidate.submissionKey === validatedAttempt.submissionKey
    );
    if (existing) {
      return {
        state,
        attempt: existing,
        deduplicated: true,
      };
    }
  }

  const nextUpdatedAtIso =
    state.updatedAtIso && state.updatedAtIso > validatedAttempt.submittedAtIso
      ? state.updatedAtIso
      : validatedAttempt.submittedAtIso;

  return {
    state: {
      ...state,
      attempts: [...state.attempts, validatedAttempt],
      updatedAtIso: nextUpdatedAtIso,
    },
    attempt: validatedAttempt,
    deduplicated: false,
  };
}
