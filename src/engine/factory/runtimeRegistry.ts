import { listLearningPaths } from "@/engine/learning/publicCurriculum";
import type {
  CurriculumCourse,
  CurriculumLessonDefinition,
  CurriculumModule,
  LearningPath,
} from "@/engine/learning/learningTypes";
import type { CurriculumPlanProposal } from "./factoryTypes";
import {
  type DynamicBundleMode,
  type LookupDynamicBundleOptions,
  type RegisterDynamicBundleOptions,
  type SanitizedRuntimeBundle,
  clearDynamicBundleRegistry,
  getDynamicBundleByLessonId,
  getDynamicBundleByLldId,
  getDynamicBundleBySceneId,
  listDynamicBundles,
  registerDynamicBundle,
  setDynamicPreviewPriority,
  unregisterDynamicBundle,
} from "./dynamicBundleStore";

export {
  type DynamicBundleMode,
  type LookupDynamicBundleOptions,
  type RegisterDynamicBundleOptions,
  type SanitizedRuntimeBundle,
  clearDynamicBundleRegistry,
  getDynamicBundleByLessonId,
  getDynamicBundleByLldId,
  getDynamicBundleBySceneId,
  listDynamicBundles,
  registerDynamicBundle,
  setDynamicPreviewPriority,
  unregisterDynamicBundle,
};

export interface ListDynamicPathsOverlayOptions {
  readonly includePreview?: boolean;
  readonly basePaths?: readonly LearningPath[];
}

function upsertLessonIntoModule(
  mod: CurriculumModule,
  lesson: CurriculumLessonDefinition
): CurriculumModule {
  const existingIdx = mod.lessons.findIndex((l) => l.id === lesson.id);
  const nextLessons =
    existingIdx >= 0
      ? mod.lessons.map((l, idx) => (idx === existingIdx ? lesson : l))
      : [...mod.lessons, lesson];

  nextLessons.sort((a, b) => a.order - b.order);

  const mergedAssessments = [
    ...new Set([...mod.assessmentIds, ...lesson.assessmentIds]),
  ];

  return {
    ...mod,
    lessons: nextLessons,
    assessmentIds: mergedAssessments,
    estimatedMinutes: nextLessons.reduce(
      (sum, item) => sum + item.estimatedMinutes,
      0
    ),
  };
}

function buildDynamicModule(
  plan: CurriculumPlanProposal,
  lesson: CurriculumLessonDefinition,
  order: number
): CurriculumModule {
  return {
    id: plan.moduleId,
    courseId: plan.courseId,
    pathId: plan.targetPathId,
    order,
    title: plan.moduleTitle,
    description: plan.moduleDescription,
    estimatedMinutes: lesson.estimatedMinutes,
    lessons: [lesson],
    assessmentIds: [...lesson.assessmentIds],
  };
}

function buildDynamicCourse(
  plan: CurriculumPlanProposal,
  lesson: CurriculumLessonDefinition,
  order: number
): CurriculumCourse {
  const dynamicModule = buildDynamicModule(plan, lesson, 1);
  return {
    id: plan.courseId,
    pathId: plan.targetPathId,
    order,
    title: plan.courseTitle,
    subtitle: lesson.subtitle,
    description: plan.moduleDescription,
    domain: lesson.domain,
    difficulty: lesson.difficulty,
    status: lesson.status,
    estimatedMinutes: dynamicModule.estimatedMinutes,
    prerequisiteCourseIds: [],
    modules: [dynamicModule],
  };
}

function overlayBundleOntoPaths(
  paths: LearningPath[],
  entry: SanitizedRuntimeBundle
): void {
  const plan = entry.curriculumPlan;
  const lessonStatus = entry.mode === "published" ? "published" : "draft";
  const overlaidLesson: CurriculumLessonDefinition = {
    ...plan.curriculumLesson,
    pathId: plan.targetPathId,
    courseId: plan.courseId,
    moduleId: plan.moduleId,
    status: lessonStatus,
  };

  const pathIndex = paths.findIndex((p) => p.id === plan.targetPathId);
  if (pathIndex < 0) {
    const dynamicCourse = buildDynamicCourse(plan, overlaidLesson, 1);
    paths.push({
      id: plan.targetPathId,
      order: paths.length + 1,
      slug: entry.slug,
      title: plan.targetPathTitle,
      subtitle: plan.courseTitle,
      description: plan.moduleDescription,
      domain: overlaidLesson.domain,
      difficulty: overlaidLesson.difficulty,
      status: lessonStatus,
      estimatedMinutes: dynamicCourse.estimatedMinutes,
      learningOutcomes: [...entry.brief.learningObjectives],
      prerequisitePathIds: [],
      courses: [dynamicCourse],
    });
    return;
  }

  const targetPath = paths[pathIndex]!;
  const courseIndex = targetPath.courses.findIndex(
    (c) => c.id === plan.courseId
  );

  let nextCourses: CurriculumCourse[];
  if (courseIndex < 0) {
    const newCourse = buildDynamicCourse(
      plan,
      overlaidLesson,
      targetPath.courses.length + 1
    );
    nextCourses = [...targetPath.courses, newCourse];
  } else {
    const targetCourse = targetPath.courses[courseIndex]!;
    const modIndex = targetCourse.modules.findIndex(
      (m) => m.id === plan.moduleId
    );
    let nextModules: CurriculumModule[];
    if (modIndex < 0) {
      const newMod = buildDynamicModule(
        plan,
        overlaidLesson,
        targetCourse.modules.length + 1
      );
      nextModules = [...targetCourse.modules, newMod];
    } else {
      const targetModule = targetCourse.modules[modIndex]!;
      const updatedModule = upsertLessonIntoModule(targetModule, overlaidLesson);
      nextModules = targetCourse.modules.map((m, idx) =>
        idx === modIndex ? updatedModule : m
      );
    }

    const updatedCourse: CurriculumCourse = {
      ...targetCourse,
      modules: nextModules,
      estimatedMinutes: nextModules.reduce(
        (sum, mod) => sum + mod.estimatedMinutes,
        0
      ),
    };
    nextCourses = targetPath.courses.map((c, idx) =>
      idx === courseIndex ? updatedCourse : c
    );
  }

  paths[pathIndex] = {
    ...targetPath,
    courses: nextCourses,
    estimatedMinutes: nextCourses.reduce(
      (sum, course) => sum + course.estimatedMinutes,
      0
    ),
  };
}

/**
 * Returns an immutable `LearningPath[]` view combining the static Phase 7
 * curriculum paths with all active dynamic bundles (published by default, or
 * including preview entries when `includePreview: true`).
 */
export function listDynamicPathsOverlay(
  options?: ListDynamicPathsOverlayOptions
): readonly LearningPath[] {
  const basePaths = options?.basePaths ?? listLearningPaths();
  const mutablePaths: LearningPath[] = basePaths.map((path) => ({
    ...path,
    courses: path.courses.map((course) => ({
      ...course,
      modules: course.modules.map((mod) => ({
        ...mod,
        lessons: [...mod.lessons],
        assessmentIds: [...mod.assessmentIds],
      })),
    })),
  }));

  const activeEntries = new Map<string, SanitizedRuntimeBundle>();
  if (options?.includePreview) {
    for (const entry of listDynamicBundles("preview")) {
      activeEntries.set(entry.bundleId, entry);
    }
  }
  for (const entry of listDynamicBundles("published")) {
    activeEntries.set(entry.bundleId, entry);
  }

  for (const entry of activeEntries.values()) {
    overlayBundleOntoPaths(mutablePaths, entry);
  }

  return mutablePaths;
}
