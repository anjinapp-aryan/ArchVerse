import { REQUEST_JOURNEY_LESSON } from "@/engine/lessons/requestJourneyLesson";
import { LLD_BLUEPRINT_CATALOGUE, getLldBlueprint } from "@/engine/lld/lldCatalog";
import {
  adaptPhase5KnowledgeCheck,
  adaptPhase6LldQuiz,
} from "./assessmentEngine";
import { validateLearningCatalog } from "./learningSchema";
import type { AssessmentDefinition, LearningCatalog } from "./learningTypes";
import {
  LEARNING_PATHS,
  LLD_LESSON_SPECS,
  type LldLessonSpec,
  PUBLIC_ASSESSMENT_SUMMARIES,
  getCourse,
  getCurriculumLesson,
  getCurriculumLessonByPhase5Id,
  getLearningPath,
  getModule,
  getPublicAssessmentSummary,
  listLearningPaths,
  listPublicAssessmentSummariesForLesson,
} from "./publicCurriculum";
import { STANDALONE_ASSESSMENTS } from "./standaloneAssessments";

function requireBlueprint(blueprintId: string) {
  const blueprint = getLldBlueprint(blueprintId);
  if (!blueprint) {
    throw new Error(
      `Phase 6 LLD blueprint "${blueprintId}" not found in LLD_BLUEPRINT_CATALOGUE`
    );
  }
  return blueprint;
}

const PHASE5_ADAPTED_ASSESSMENTS: readonly AssessmentDefinition[] =
  REQUEST_JOURNEY_LESSON.chapters
    .filter((chapter) => chapter.knowledgeCheck !== undefined)
    .map((chapter) =>
      adaptPhase5KnowledgeCheck(REQUEST_JOURNEY_LESSON.id, chapter, {
        domain: "distributed-systems",
        difficulty: "foundational",
        pathId: "path-distributed-systems",
        courseId: "course-ds-request-lifecycle",
        moduleId: "mod-ds-request-journey",
        curriculumLessonId: "lesson-ds-request-journey",
      })
    );

function buildLldAdaptedAssessmentsForSpec(
  spec: LldLessonSpec
): readonly AssessmentDefinition[] {
  const results: AssessmentDefinition[] = [];
  for (const blueprintId of spec.blueprintIds) {
    const blueprint = requireBlueprint(blueprintId);
    for (const quiz of blueprint.knowledgeChecks) {
      results.push(
        adaptPhase6LldQuiz(blueprint.id, quiz, {
          domain: "lld",
          difficulty: "intermediate",
          pathId: "path-distributed-systems",
          courseId: "course-ds-lld-internals",
          moduleId: spec.moduleId,
          curriculumLessonId: spec.lessonId,
          blueprintTitle: blueprint.title,
        })
      );
    }
  }
  return results;
}

const PHASE6_ADAPTED_ASSESSMENTS: readonly AssessmentDefinition[] =
  LLD_LESSON_SPECS.flatMap((spec) => buildLldAdaptedAssessmentsForSpec(spec));

const RAW_LEARNING_CATALOG: LearningCatalog = {
  paths: LEARNING_PATHS,
  assessments: [
    ...PHASE5_ADAPTED_ASSESSMENTS,
    ...PHASE6_ADAPTED_ASSESSMENTS,
    ...STANDALONE_ASSESSMENTS,
  ],
};

export const LEARNING_CATALOG: LearningCatalog = validateLearningCatalog(
  RAW_LEARNING_CATALOG,
  {
    validPhase5LessonIds: new Map([
      [
        REQUEST_JOURNEY_LESSON.id,
        new Set(REQUEST_JOURNEY_LESSON.chapters.map((ch) => ch.id)),
      ],
    ]),
    validLldBlueprintIds: new Set(
      LLD_BLUEPRINT_CATALOGUE.map((blueprint) => blueprint.id)
    ),
  }
);

export const LEARNING_ASSESSMENTS: readonly AssessmentDefinition[] =
  LEARNING_CATALOG.assessments;

const ASSESSMENT_BY_ID = new Map<string, AssessmentDefinition>();
for (const assessment of LEARNING_ASSESSMENTS) {
  ASSESSMENT_BY_ID.set(assessment.id, assessment);
}

export function getAssessment(
  assessmentId: string
): AssessmentDefinition | undefined {
  return ASSESSMENT_BY_ID.get(assessmentId);
}

export function listAssessmentsForLesson(
  lessonId: string
): readonly AssessmentDefinition[] {
  const lesson = getCurriculumLesson(lessonId);
  if (!lesson) {
    return [];
  }

  const orderedIds = new Set<string>(lesson.assessmentIds);
  for (const chapter of lesson.chapterRefs) {
    if (chapter.assessmentId) {
      orderedIds.add(chapter.assessmentId);
    }
  }
  for (const activity of lesson.activities) {
    if (activity.assessmentId) {
      orderedIds.add(activity.assessmentId);
    }
  }

  const results: AssessmentDefinition[] = [];
  for (const id of orderedIds) {
    const assessment = ASSESSMENT_BY_ID.get(id);
    if (assessment) {
      results.push(assessment);
    }
  }
  return results;
}

export {
  LEARNING_PATHS,
  PUBLIC_ASSESSMENT_SUMMARIES,
  listLearningPaths,
  getLearningPath,
  getCourse,
  getModule,
  getCurriculumLesson,
  getCurriculumLessonByPhase5Id,
  getPublicAssessmentSummary,
  listPublicAssessmentSummariesForLesson,
};
