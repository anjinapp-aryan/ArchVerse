import {
  getAssessment,
  getCurriculumLesson,
  LEARNING_ASSESSMENTS,
  LEARNING_PATHS,
  stripAssessmentAnswers,
} from "@/engine/learning";
import type {
  AssessmentDefinition,
  CurriculumCourse,
  CurriculumLessonDefinition,
  CurriculumModule,
  LearningPath,
  PublicAssessmentDefinition,
} from "@/engine/learning";
import type {
  GeneratedContentBundle,
  PublishedContentRecord,
} from "@/engine/factory/factoryTypes";
import {
  getActivePublishedContentByLessonId,
  listActivePublishedContent,
  type FactoryRepositoryOptions,
} from "./factoryRepository";

export type PublicGeneratedContentBundle = Omit<
  GeneratedContentBundle,
  "assessments"
> & {
  readonly assessments: readonly PublicAssessmentDefinition[];
};

export interface DynamicPublishedLessonBundle {
  readonly publication: PublishedContentRecord;
  readonly versionNumber: number;
  readonly bundleHash: string;
  readonly validationScorePct: number;
  readonly bundle: PublicGeneratedContentBundle;
}

const STATIC_LESSON_IDS: ReadonlySet<string> = new Set(
  LEARNING_PATHS.flatMap((path) =>
    path.courses.flatMap((course) =>
      course.modules.flatMap((mod) => mod.lessons.map((lesson) => lesson.id))
    )
  )
);

/**
 * Strips all answer keys (`correctOptionIds`, `explanation`, per-option `feedback`)
 * from every assessment inside a generated content bundle before exposing it to
 * learner or preview APIs.
 */
export function stripBundleAssessmentAnswers(
  bundle: GeneratedContentBundle
): PublicGeneratedContentBundle {
  return {
    ...bundle,
    assessments: bundle.assessments.map((assessment) =>
      stripAssessmentAnswers(assessment)
    ),
  };
}

interface MutableModule {
  id: string;
  courseId: string;
  pathId: string;
  order: number;
  title: string;
  description: string;
  estimatedMinutes: number;
  lessons: CurriculumLessonDefinition[];
  assessmentIds: string[];
}

interface MutableCourse {
  id: string;
  pathId: string;
  order: number;
  title: string;
  subtitle: string;
  description: string;
  domain: CurriculumCourse["domain"];
  difficulty: CurriculumCourse["difficulty"];
  status: CurriculumCourse["status"];
  estimatedMinutes: number;
  prerequisiteCourseIds: string[];
  modules: MutableModule[];
}

interface MutablePath {
  id: string;
  order: number;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  domain: LearningPath["domain"];
  difficulty: LearningPath["difficulty"];
  status: LearningPath["status"];
  estimatedMinutes: number;
  learningOutcomes: string[];
  prerequisitePathIds: string[];
  courses: MutableCourse[];
}

function cloneStaticPublishedPaths(): MutablePath[] {
  return LEARNING_PATHS.filter((path) => path.status === "published").map(
    (path) => ({
      ...path,
      learningOutcomes: [...path.learningOutcomes],
      prerequisitePathIds: [...path.prerequisitePathIds],
      courses: path.courses
        .filter((course) => course.status === "published")
        .map((course) => ({
          ...course,
          prerequisiteCourseIds: [...course.prerequisiteCourseIds],
          modules: course.modules.map((mod) => ({
            ...mod,
            lessons: mod.lessons
              .filter((lesson) => lesson.status === "published")
              .map((lesson) => ({ ...lesson })),
            assessmentIds: [...mod.assessmentIds],
          })),
        })),
    })
  );
}

/**
 * Merges active `factory_published_content` rows cleanly with static published
 * `LEARNING_PATHS` without ever mutating built-in paths or Phase 5
 * `lesson-ds-request-journey`.
 */
export async function getDynamicCatalogLearningPaths(
  options?: FactoryRepositoryOptions
): Promise<LearningPath[]> {
  const paths = cloneStaticPublishedPaths();
  const activeRows = await listActivePublishedContent(options);

  for (const { publication, version } of activeRows) {
    const bundle = version.bundle;
    const plan = bundle.curriculumPlan;
    const rawLesson = plan.curriculumLesson;

    // Never override a built-in static curriculum lesson (including Phase 5 request-journey).
    if (STATIC_LESSON_IDS.has(rawLesson.id)) {
      continue;
    }

    const targetPathId = plan.targetPathId || publication.targetPathId;
    let targetPath = paths.find((p) => p.id === targetPathId);
    if (!targetPath) {
      targetPath = {
        id: targetPathId,
        order: paths.length + 1,
        slug: targetPathId.replace(/^path-/, "") || bundle.slug,
        title: plan.targetPathTitle,
        subtitle: bundle.brief.topic,
        description: bundle.lessonDefinition.description,
        domain: bundle.brief.domain,
        difficulty: bundle.brief.difficulty,
        status: "published",
        estimatedMinutes: 0,
        learningOutcomes: [...bundle.brief.learningObjectives],
        prerequisitePathIds: [],
        courses: [],
      };
      paths.push(targetPath);
    }

    let targetCourse = targetPath.courses.find((c) => c.id === plan.courseId);
    if (!targetCourse) {
      targetCourse = {
        id: plan.courseId,
        pathId: targetPath.id,
        order: targetPath.courses.length + 1,
        title: plan.courseTitle,
        subtitle: bundle.lessonDefinition.subtitle,
        description: plan.moduleDescription,
        domain: bundle.brief.domain,
        difficulty: bundle.brief.difficulty,
        status: "published",
        estimatedMinutes: 0,
        prerequisiteCourseIds: [],
        modules: [],
      };
      targetPath.courses.push(targetCourse);
    }

    let targetModule = targetCourse.modules.find((m) => m.id === plan.moduleId);
    if (!targetModule) {
      targetModule = {
        id: plan.moduleId,
        courseId: targetCourse.id,
        pathId: targetPath.id,
        order: targetCourse.modules.length + 1,
        title: plan.moduleTitle,
        description: plan.moduleDescription,
        estimatedMinutes: 0,
        lessons: [],
        assessmentIds: [],
      };
      targetCourse.modules.push(targetModule);
    }

    const publishedLesson: CurriculumLessonDefinition = {
      ...rawLesson,
      pathId: targetPath.id,
      courseId: targetCourse.id,
      moduleId: targetModule.id,
      status: "published",
    };

    const existingIndex = targetModule.lessons.findIndex(
      (l) => l.id === publishedLesson.id
    );
    if (existingIndex >= 0) {
      targetModule.lessons[existingIndex] = publishedLesson;
    } else {
      targetModule.lessons.push(publishedLesson);
    }
    targetModule.lessons.sort((a, b) => a.order - b.order);

    for (const assessmentId of publishedLesson.assessmentIds) {
      if (!targetModule.assessmentIds.includes(assessmentId)) {
        targetModule.assessmentIds.push(assessmentId);
      }
    }

    targetModule.estimatedMinutes = targetModule.lessons.reduce(
      (sum, lesson) => sum + lesson.estimatedMinutes,
      0
    );
    targetCourse.estimatedMinutes = targetCourse.modules.reduce(
      (sum, mod) => sum + mod.estimatedMinutes,
      0
    );
    targetPath.estimatedMinutes = targetPath.courses.reduce(
      (sum, course) => sum + course.estimatedMinutes,
      0
    );
  }

  return paths;
}

/**
 * Resolves a curriculum lesson from either static built-in catalog or active
 * published AI content.
 */
export async function getDynamicCurriculumLesson(
  lessonId: string,
  options?: FactoryRepositoryOptions
): Promise<CurriculumLessonDefinition | null> {
  const staticLesson = getCurriculumLesson(lessonId);
  if (staticLesson) {
    return staticLesson;
  }

  const active = await getActivePublishedContentByLessonId(lessonId, options);
  if (active) {
    const lesson = active.version.bundle.curriculumPlan.curriculumLesson;
    return {
      ...lesson,
      status: "published",
    };
  }

  const dynamicPaths = await getDynamicCatalogLearningPaths(options);
  for (const path of dynamicPaths) {
    for (const course of path.courses) {
      for (const mod of course.modules) {
        const match = mod.lessons.find((l) => l.id === lessonId);
        if (match) {
          return match;
        }
      }
    }
  }

  return null;
}

/**
 * Resolves an `AssessmentDefinition` (with answer keys for server-side grading)
 * from either static `LEARNING_ASSESSMENTS` or active published AI bundles.
 */
export async function getDynamicAssessment(
  assessmentId: string,
  options?: FactoryRepositoryOptions
): Promise<AssessmentDefinition | null> {
  const staticAssessment = getAssessment(assessmentId);
  if (staticAssessment) {
    return staticAssessment;
  }

  const activeRows = await listActivePublishedContent(options);
  for (let i = activeRows.length - 1; i >= 0; i--) {
    const row = activeRows[i];
    if (!row) continue;
    const match = row.version.bundle.assessments.find(
      (assessment) => assessment.id === assessmentId
    );
    if (match) {
      return match;
    }
  }

  return null;
}

/**
 * Returns the active published AI content bundle for a given lesson ID with
 * all assessment answer keys stripped for safe learner consumption.
 */
export async function getDynamicPublishedBundleForLesson(
  lessonId: string,
  options?: FactoryRepositoryOptions
): Promise<DynamicPublishedLessonBundle | null> {
  const active = await getActivePublishedContentByLessonId(lessonId, options);
  if (!active) {
    return null;
  }

  return {
    publication: active.publication,
    versionNumber: active.version.versionNumber,
    bundleHash: active.version.bundleHash,
    validationScorePct: active.version.validationReport.overallQualityScorePct,
    bundle: stripBundleAssessmentAnswers(active.version.bundle),
  };
}

/**
 * Lists all currently active published AI content bundles with assessment
 * answer keys stripped.
 */
export async function listDynamicPublishedBundles(
  options?: FactoryRepositoryOptions
): Promise<DynamicPublishedLessonBundle[]> {
  const rows = await listActivePublishedContent(options);
  return rows.map((row) => ({
    publication: row.publication,
    versionNumber: row.version.versionNumber,
    bundleHash: row.version.bundleHash,
    validationScorePct: row.version.validationReport.overallQualityScorePct,
    bundle: stripBundleAssessmentAnswers(row.version.bundle),
  }));
}

/**
 * Combines static built-in assessments with all active published AI bundle
 * assessments for server-side grading and progress computation.
 */
export async function listDynamicCatalogAssessments(
  options?: FactoryRepositoryOptions
): Promise<AssessmentDefinition[]> {
  const byId = new Map<string, AssessmentDefinition>();
  for (const assessment of LEARNING_ASSESSMENTS) {
    byId.set(assessment.id, assessment);
  }
  const rows = await listActivePublishedContent(options);
  for (const row of rows) {
    for (const assessment of row.version.bundle.assessments) {
      byId.set(assessment.id, assessment);
    }
  }
  return Array.from(byId.values());
}
