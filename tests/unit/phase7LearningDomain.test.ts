import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  adaptPhase5KnowledgeCheck,
  adaptPhase6LldQuiz,
  applyLessonProgressUpdate,
  applyPathEnrollment,
  buildDashboardSummary,
  computeRecommendedNextLesson,
  createEmptyLearnerProgressState,
  DashboardSummarySchema,
  deriveCourseProgress,
  deriveLessonProgress,
  deriveModuleProgress,
  derivePathProgress,
  evaluateCourseUnlock,
  evaluateLessonUnlock,
  evaluatePathUnlock,
  getAssessment,
  getCourse,
  getCurriculumLesson,
  getCurriculumLessonByPhase5Id,
  getLearningPath,
  getModule,
  gradeAssessmentSubmission,
  LEARNING_ASSESSMENTS,
  LEARNING_CATALOG,
  LEARNING_PATHS,
  listAssessmentsForLesson,
  listLearningPaths,
  PUBLIC_ASSESSMENT_SUMMARIES,
  PublicAssessmentDefinitionSchema,
  recordAssessmentAttempt,
  stripAssessmentAnswers,
  validateLearningCatalog,
} from "@/engine/learning";
import type {
  AssessmentDefinition,
  LearningCatalog,
  LearningPath,
} from "@/engine/learning";
import { REQUEST_JOURNEY_LESSON } from "@/engine/lessons/requestJourneyLesson";
import { LLD_BLUEPRINT_CATALOGUE } from "@/engine/lld/lldCatalog";

function collectTsFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.endsWith(".ts")) {
      files.push(fullPath);
    }
  }
  return files;
}

function cloneCatalog(): {
  paths: Array<{
    id: string;
    slug: string;
    prerequisitePathIds: string[];
    courses: Array<{
      id: string;
      pathId: string;
      prerequisiteCourseIds: string[];
      modules: Array<{
        id: string;
        courseId: string;
        pathId: string;
        lessons: Array<{
          id: string;
          moduleId: string;
          courseId: string;
          pathId: string;
          prerequisiteLessonIds: string[];
          phase5LessonId?: string;
          lldBlueprintIds: string[];
        }>;
      }>;
    }>;
  }>;
  assessments: Array<{
    id: string;
    questions: Array<{
      id: string;
      format: string;
      options: Array<{ id: string; label: string }>;
      correctOptionIds: string[];
    }>;
  }>;
} {
  return structuredClone(LEARNING_CATALOG) as unknown as ReturnType<
    typeof cloneCatalog
  >;
}

describe("Phase 7 Learning Domain — Pure TypeScript Isolation & Catalog Integrity", () => {
  it("keeps all src/engine/learning modules pure with zero React, Next, Three.js, Zustand, sqlite, or DOM imports", () => {
    const learningRoot = path.resolve(process.cwd(), "src/engine/learning");
    const files = collectTsFiles(learningRoot);

    expect(files.length).toBeGreaterThanOrEqual(6);

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content).not.toMatch(/from\s+["']react["']/);
      expect(content).not.toMatch(/from\s+["']react-dom["']/);
      expect(content).not.toMatch(/from\s+["']next(?:\/[^"']*)?["']/);
      expect(content).not.toMatch(/from\s+["']three["']/);
      expect(content).not.toMatch(/from\s+["']zustand["']/);
      expect(content).not.toMatch(/from\s+["']node:sqlite["']/);
      expect(content).not.toMatch(/\b(window|document)\b/);
    }
  });

  it("seeds all 5 canonical learning paths and validates cleanly against Phase 5 & Phase 6 catalogs", () => {
    const paths = listLearningPaths();
    expect(paths).toHaveLength(5);
    expect(paths.map((p) => p.id)).toEqual([
      "path-distributed-systems",
      "path-system-design-fundamentals",
      "path-backend-microservices",
      "path-scalability-reliability",
      "path-advanced-system-design",
    ]);

    expect(() =>
      validateLearningCatalog(LEARNING_CATALOG as LearningCatalog)
    ).not.toThrow();

    // Path 5 declares prerequisite on Path 1
    const advPath = getLearningPath("path-advanced-system-design");
    expect(advPath?.prerequisitePathIds).toEqual(["path-distributed-systems"]);
  });

  it("reuses Phase 5 REQUEST_JOURNEY_LESSON cleanly without duplicating chapters or experiments", () => {
    const dsLesson = getCurriculumLesson("lesson-ds-request-journey");
    expect(dsLesson).toBeDefined();
    expect(dsLesson?.phase5LessonId).toBe(REQUEST_JOURNEY_LESSON.id);
    expect(getCurriculumLessonByPhase5Id(REQUEST_JOURNEY_LESSON.id)?.id).toBe(
      "lesson-ds-request-journey"
    );

    // All 11 chapters mapped with exact start/end times and phase5ChapterId
    expect(dsLesson?.chapterRefs).toHaveLength(
      REQUEST_JOURNEY_LESSON.chapters.length
    );
    REQUEST_JOURNEY_LESSON.chapters.forEach((p5Chapter, index) => {
      const ref = dsLesson?.chapterRefs[index];
      expect(ref?.phase5ChapterId).toBe(p5Chapter.id);
      expect(ref?.startTimeMs).toBe(p5Chapter.startMs);
      expect(ref?.endTimeMs).toBe(p5Chapter.endMs);
      if (p5Chapter.knowledgeCheck) {
        expect(ref?.assessmentId).toBe(
          `assess-${REQUEST_JOURNEY_LESSON.id}-${p5Chapter.id}`
        );
      }
    });

    // All 5 simulation scenarios included
    expect(dsLesson?.scenarioPresetIds).toEqual([
      "nominal",
      "slow-database",
      "cache-failure",
      "traffic-spike",
      "node-crash",
    ]);

    // Synthesis module & assessment exist in Course 1
    const synthesisMod = getModule("mod-ds-lifecycle-synthesis");
    expect(synthesisMod?.assessmentIds).toContain(
      "assess-ds-request-lifecycle-synthesis"
    );
    expect(
      getAssessment("assess-ds-request-lifecycle-synthesis")
    ).toBeDefined();
  });

  it("reuses all 8 Phase 6 LLD blueprints and their knowledgeChecks in Course 2", () => {
    const course2 = getCourse("course-ds-lld-internals");
    expect(course2).toBeDefined();

    const edgeLesson = getCurriculumLesson("lesson-ds-edge-gateway-lld");
    const computeLesson = getCurriculumLesson("lesson-ds-compute-cache-lld");
    const asyncLesson = getCurriculumLesson("lesson-ds-async-storage-lld");

    expect(edgeLesson?.lldBlueprintIds).toEqual([
      "lld-api-gateway",
      "lld-request-router-internals",
      "lld-load-balancer",
    ]);
    expect(computeLesson?.lldBlueprintIds).toEqual([
      "lld-microservice",
      "lld-cache-cluster",
      "lld-worker-pool",
    ]);
    expect(asyncLesson?.lldBlueprintIds).toEqual([
      "lld-message-broker",
      "lld-database",
    ]);

    const coveredBlueprints = new Set([
      ...(edgeLesson?.lldBlueprintIds ?? []),
      ...(computeLesson?.lldBlueprintIds ?? []),
      ...(asyncLesson?.lldBlueprintIds ?? []),
    ]);

    for (const bp of LLD_BLUEPRINT_CATALOGUE) {
      expect(coveredBlueprints.has(bp.id)).toBe(true);
      for (const quiz of bp.knowledgeChecks) {
        const adapted = getAssessment(`assess-${bp.id}-${quiz.id}`);
        expect(adapted).toBeDefined();
        expect(adapted?.sourceRef).toEqual({
          kind: "phase6-lld",
          blueprintId: bp.id,
          originalQuizId: quiz.id,
        });
      }
    }

    expect(
      listAssessmentsForLesson("lesson-ds-edge-gateway-lld").length
    ).toBe(7);
  });
});

describe("Phase 7 Schema & DAG Validation", () => {
  it("rejects duplicate IDs across paths, courses, modules, lessons, assessments, and questions", () => {
    // Duplicate path ID (with aligned child pathId)
    const dupPath = cloneCatalog();
    const targetPathId = dupPath.paths[0]!.id;
    dupPath.paths[1]!.id = targetPathId;
    dupPath.paths[1]!.slug = "unique-slug-for-dup-test";
    for (const c of dupPath.paths[1]!.courses) {
      c.pathId = targetPathId;
      for (const m of c.modules) {
        m.pathId = targetPathId;
        for (const l of m.lessons) {
          l.pathId = targetPathId;
        }
      }
    }
    expect(() =>
      validateLearningCatalog(dupPath as unknown as LearningCatalog)
    ).toThrow(/duplicate path id/i);

    // Duplicate course ID
    const dupCourse = cloneCatalog();
    const targetCourseId = dupCourse.paths[0]!.courses[0]!.id;
    dupCourse.paths[1]!.courses[0]!.id = targetCourseId;
    for (const m of dupCourse.paths[1]!.courses[0]!.modules) {
      m.courseId = targetCourseId;
      for (const l of m.lessons) {
        l.courseId = targetCourseId;
      }
    }
    expect(() =>
      validateLearningCatalog(dupCourse as unknown as LearningCatalog)
    ).toThrow(/duplicate course id/i);

    // Duplicate module ID
    const dupModule = cloneCatalog();
    const targetModId = dupModule.paths[0]!.courses[0]!.modules[0]!.id;
    dupModule.paths[1]!.courses[0]!.modules[0]!.id = targetModId;
    for (const l of dupModule.paths[1]!.courses[0]!.modules[0]!.lessons) {
      l.moduleId = targetModId;
    }
    expect(() =>
      validateLearningCatalog(dupModule as unknown as LearningCatalog)
    ).toThrow(/duplicate module id/i);

    // Duplicate lesson ID
    const dupLesson = cloneCatalog();
    dupLesson.paths[1]!.courses[0]!.modules[0]!.lessons[0]!.id =
      dupLesson.paths[0]!.courses[0]!.modules[0]!.lessons[0]!.id;
    expect(() =>
      validateLearningCatalog(dupLesson as unknown as LearningCatalog)
    ).toThrow(/duplicate lesson id/i);

    // Duplicate question ID across assessments
    const dupQuestion = cloneCatalog();
    const firstQId = dupQuestion.assessments[0]!.questions[0]!.id;
    dupQuestion.assessments[1]!.questions[0]!.id = firstQId;
    expect(() =>
      validateLearningCatalog(dupQuestion as unknown as LearningCatalog)
    ).toThrow(/duplicate question/i);

    // Duplicate assessment ID
    const dupAssess = cloneCatalog();
    dupAssess.assessments[1]!.id = dupAssess.assessments[0]!.id;
    expect(() =>
      validateLearningCatalog(dupAssess as unknown as LearningCatalog)
    ).toThrow(/duplicate assessment/i);
  });

  it("detects and rejects prerequisite cycles across paths, courses, and lessons", () => {
    // Path cycle: path 0 <-> path 4
    const pathCycle = cloneCatalog();
    pathCycle.paths[0]!.prerequisitePathIds = ["path-advanced-system-design"];
    expect(() =>
      validateLearningCatalog(pathCycle as unknown as LearningCatalog)
    ).toThrow(/cycle/i);

    // Course cycle: course 0 <-> course 1 in Path 1
    const courseCycle = cloneCatalog();
    courseCycle.paths[0]!.courses[0]!.prerequisiteCourseIds = [
      "course-ds-lld-internals",
    ];
    courseCycle.paths[0]!.courses[1]!.prerequisiteCourseIds = [
      "course-ds-request-lifecycle",
    ];
    expect(() =>
      validateLearningCatalog(courseCycle as unknown as LearningCatalog)
    ).toThrow(/cycle/i);

    // Lesson cycle: 2-node cycle
    const lessonCycle = cloneCatalog();
    lessonCycle.paths[0]!.courses[0]!.modules[0]!.lessons[0]!.prerequisiteLessonIds =
      ["lesson-ds-lifecycle-synthesis"];
    expect(() =>
      validateLearningCatalog(lessonCycle as unknown as LearningCatalog)
    ).toThrow(/cycle/i);
  });

  it("rejects invalid Phase 5 IDs, invalid LLD blueprint IDs, and unknown prerequisites", () => {
    const badPhase5 = cloneCatalog();
    badPhase5.paths[0]!.courses[0]!.modules[0]!.lessons[0]!.phase5LessonId =
      "lesson-nonexistent";
    expect(() =>
      validateLearningCatalog(badPhase5 as unknown as LearningCatalog)
    ).toThrow(/phase5LessonId/i);

    const badLld = cloneCatalog();
    badLld.paths[0]!.courses[1]!.modules[0]!.lessons[0]!.lldBlueprintIds = [
      "lld-does-not-exist",
    ];
    expect(() =>
      validateLearningCatalog(badLld as unknown as LearningCatalog)
    ).toThrow(/lldBlueprintId/i);

    const unknownPrereq = cloneCatalog();
    unknownPrereq.paths[0]!.prerequisitePathIds = ["path-ghost"];
    expect(() =>
      validateLearningCatalog(unknownPrereq as unknown as LearningCatalog)
    ).toThrow(/unknown path prerequisite/i);
  });

  it("enforces question format invariants for true-false, single-choice, and multiple-choice", () => {
    const targetId = "assess-ds-request-lifecycle-synthesis";

    // true-false with 3 options -> invalid
    const badTrueFalse = cloneCatalog();
    const tfAssessment = badTrueFalse.assessments.find(
      (a) => a.id === targetId
    )!;
    const tfQuestion = tfAssessment.questions.find(
      (q) => q.format === "true-false"
    )!;
    tfQuestion.options.push({
      id: "opt-maybe",
      label: "Maybe",
    });
    expect(() =>
      validateLearningCatalog(badTrueFalse as unknown as LearningCatalog)
    ).toThrow(/exactly 2/i);

    // single-choice with 2 correct answers -> invalid
    const badSingleChoice = cloneCatalog();
    const scAssessment = badSingleChoice.assessments.find(
      (a) => a.id === targetId
    )!;
    const scQuestion = scAssessment.questions.find(
      (q) => q.format === "single-choice"
    )!;
    scQuestion.correctOptionIds.push(scQuestion.options[1]!.id);
    expect(() =>
      validateLearningCatalog(badSingleChoice as unknown as LearningCatalog)
    ).toThrow(/exactly 1 correctOptionId/i);

    // multiple-choice with 0 correct answers -> invalid
    const badMultiChoice = cloneCatalog();
    const mcAssessment = badMultiChoice.assessments.find(
      (a) => a.id === targetId
    )!;
    const mcQuestion = mcAssessment.questions.find(
      (q) => q.format === "multiple-choice"
    )!;
    mcQuestion.correctOptionIds.length = 0;
    expect(() =>
      validateLearningCatalog(badMultiChoice as unknown as LearningCatalog)
    ).toThrow();
  });
});

describe("Phase 7 Assessment Engine — Anti-Spoiler, Grading & Idempotency", () => {
  it("adapts Phase 5 chapters and Phase 6 LLD quizzes deterministically", () => {
    const chapterWithoutQuiz = REQUEST_JOURNEY_LESSON.chapters[0]!;
    expect(() =>
      adaptPhase5KnowledgeCheck(REQUEST_JOURNEY_LESSON.id, chapterWithoutQuiz)
    ).toThrow(/knowledgeCheck/i);

    const dnsChapter = REQUEST_JOURNEY_LESSON.chapters[1]!;
    const adaptedP5 = adaptPhase5KnowledgeCheck(
      REQUEST_JOURNEY_LESSON.id,
      dnsChapter
    );
    expect(adaptedP5.id).toBe("assess-lesson-request-journey-ch-02-dns-resolution");
    expect(adaptedP5.questions).toHaveLength(1);
    expect(adaptedP5.questions[0]?.correctOptionIds).toEqual([
      dnsChapter.knowledgeCheck?.correctOptionId,
    ]);

    const gwBlueprint = LLD_BLUEPRINT_CATALOGUE.find(
      (b) => b.id === "lld-api-gateway"
    )!;
    const adaptedP6 = adaptPhase6LldQuiz(
      gwBlueprint.id,
      gwBlueprint.knowledgeChecks[0]!
    );
    expect(adaptedP6.id).toBe(
      `assess-lld-api-gateway-${gwBlueprint.knowledgeChecks[0]!.id}`
    );
  });

  it("strips correctOptionIds, explanation, and option feedback before submission", () => {
    const assessment = getAssessment("assess-ds-request-lifecycle-synthesis")!;
    const publicPayload = stripAssessmentAnswers(assessment);

    expect(() =>
      PublicAssessmentDefinitionSchema.parse(publicPayload)
    ).not.toThrow();

    const serialized = JSON.stringify(publicPayload);
    expect(serialized).not.toContain("correctOptionIds");
    expect(serialized).not.toContain("explanation");
    expect(serialized).not.toContain("feedback");

    for (const q of publicPayload.questions) {
      expect("correctOptionIds" in q).toBe(false);
      expect("explanation" in q).toBe(false);
      for (const opt of q.options) {
        expect("feedback" in opt).toBe(false);
      }
    }
  });

  it("grades single-choice, multiple-choice (exact set match), and true-false deterministically", () => {
    const synthesis = getAssessment("assess-ds-request-lifecycle-synthesis")!;
    // Questions: q-ds-synth-1 (multiple-choice, 2 pts), q-ds-synth-2 (true-false, 1 pt), q-ds-synth-3 (single-choice, 1 pt)

    // 1. All correct (even with reversed order on multiple-choice & duplicate click)
    const perfect = gradeAssessmentSubmission(
      synthesis,
      {
        "q-ds-synth-1": ["opt-worker", "opt-broker", "opt-worker"],
        "q-ds-synth-2": ["opt-true"],
        "q-ds-synth-3": ["opt-queue"],
      },
      {
        submissionKey: "sub-perfect-1",
        submittedAtIso: "2026-12-02T10:00:00.000Z",
      }
    );

    expect(perfect.score).toBe(4);
    expect(perfect.maxScore).toBe(4);
    expect(perfect.scorePct).toBe(100);
    expect(perfect.passed).toBe(true);
    expect(perfect.questionResults[0]?.explanation.length).toBeGreaterThan(10);
    expect(perfect.questionResults[0]?.optionFeedback.some((o) => o.feedback)).toBe(
      true
    );

    // 2. Partial selection on multiple-choice earns 0 (all-or-nothing), plus wrong single-choice
    const partial = gradeAssessmentSubmission(synthesis, {
      "q-ds-synth-1": ["opt-broker"], // missing opt-worker -> 0 pts
      "q-ds-synth-2": ["opt-true"], // 1 pt
      "q-ds-synth-3": ["opt-dns"], // 0 pts
    });
    expect(partial.score).toBe(1);
    expect(partial.maxScore).toBe(4);
    expect(partial.scorePct).toBe(25);
    expect(partial.passed).toBe(false);
    expect(partial.questionResults[0]?.isCorrect).toBe(false);
    expect(partial.questionResults[0]?.pointsEarned).toBe(0);

    // 3. Superset selection on multiple-choice earns 0
    const superset = gradeAssessmentSubmission(synthesis, {
      "q-ds-synth-1": ["opt-broker", "opt-worker", "opt-gateway"],
      "q-ds-synth-2": ["opt-true"],
      "q-ds-synth-3": ["opt-queue"],
    });
    expect(superset.score).toBe(2);
    expect(superset.scorePct).toBe(50);
    expect(superset.passed).toBe(false);
  });

  it("deduplicates repeated attempt recordings with the same submissionKey", () => {
    const emptyState = createEmptyLearnerProgressState("learner-01");
    const assessment = LEARNING_ASSESSMENTS[0]!;
    const correctId = assessment.questions[0]!.correctOptionIds[0]!;

    const attempt = gradeAssessmentSubmission(
      assessment,
      { [assessment.questions[0]!.id]: [correctId] },
      {
        submissionKey: "idem-key-123",
        submittedAtIso: "2026-12-02T10:05:00.000Z",
      }
    );

    const first = recordAssessmentAttempt(emptyState, attempt);
    expect(first.deduplicated).toBe(false);
    expect(first.state.attempts).toHaveLength(1);

    const duplicate = gradeAssessmentSubmission(
      assessment,
      { [assessment.questions[0]!.id]: [correctId] },
      {
        submissionKey: "idem-key-123",
        submittedAtIso: "2026-12-02T10:06:00.000Z",
      }
    );

    const second = recordAssessmentAttempt(first.state, duplicate);
    expect(second.deduplicated).toBe(true);
    expect(second.state.attempts).toHaveLength(1);
    expect(second.attempt.submittedAtIso).toBe("2026-12-02T10:05:00.000Z");
  });
});

describe("Phase 7 Progress Engine — Honest Empty State, Monotonic Updates & Prerequisites", () => {
  it("produces an honest empty dashboard state with zero fabricated metrics", () => {
    const state = createEmptyLearnerProgressState("learner-fresh");
    const summary = buildDashboardSummary(state);

    expect(() => DashboardSummarySchema.parse(summary)).not.toThrow();
    expect(summary.enrolledPathCount).toBe(0);
    expect(summary.completedPathCount).toBe(0);
    expect(summary.completedLessonCount).toBe(0);
    expect(summary.inProgressLessonCount).toBe(0);
    expect(summary.assessmentAttemptsCount).toBe(0);
    expect(summary.passedAssessmentsCount).toBe(0);
    expect(summary.averageAssessmentScorePct).toBeNull();
    expect(summary.overallCompletionPct).toBe(0);
    expect(summary.resumeTarget).toBeUndefined();
    expect(summary.recentAttempts).toEqual([]);
    expect(summary.recommendedNext?.lessonId).toBe("lesson-ds-request-journey");
    expect(summary.recommendedNext?.kind).toBe("explore-path");
  });

  it("enforces idempotent path enrollment and monotonic union-merge lesson progress", () => {
    let state = createEmptyLearnerProgressState("learner-02");

    state = applyPathEnrollment(
      state,
      "path-distributed-systems",
      "2026-12-02T09:00:00.000Z"
    );
    state = applyPathEnrollment(
      state,
      "path-distributed-systems",
      "2026-12-02T09:30:00.000Z"
    );
    expect(state.enrollments["path-distributed-systems"]).toEqual({
      pathId: "path-distributed-systems",
      enrolledAtIso: "2026-12-02T09:00:00.000Z",
      lastAccessedAtIso: "2026-12-02T09:30:00.000Z",
    });

    const dsLesson = getCurriculumLesson("lesson-ds-request-journey")!;
    const first5Chapters = dsLesson.chapterRefs.slice(0, 5).map((c) => c.id);
    const all11Chapters = dsLesson.chapterRefs.map((c) => c.id);

    state = applyLessonProgressUpdate(state, {
      lessonId: dsLesson.id,
      visitedChapterIds: first5Chapters,
      completedChapterIds: first5Chapters.slice(0, 3),
      visitedStepIds: ["step-01-http-intent"],
      completedActivityIds: ["act-ds-rj-exp-nominal"],
      lastChapterId: first5Chapters[4],
      lastTimeMs: 9_200,
      timestampIso: "2026-12-02T09:35:00.000Z",
    });

    expect(state.lessonProgress[dsLesson.id]?.status).toBe("in-progress");
    expect(state.lastResumeTarget?.chapterId).toBe("ch-05-load-balancer");
    expect(state.lastResumeTarget?.timeMs).toBe(9_200);

    // Synthesis lesson should still be locked until lesson-ds-request-journey is completed
    const lockedSynth = evaluateLessonUnlock(
      state,
      "lesson-ds-lifecycle-synthesis"
    );
    expect(lockedSynth.unlocked).toBe(false);
    expect(lockedSynth.statusHint).toBe("locked");
    expect(lockedSynth.unmetPrerequisiteIds).toEqual([
      "lesson-ds-request-journey",
    ]);

    // Complete all 11 chapters
    state = applyLessonProgressUpdate(state, {
      lessonId: dsLesson.id,
      completedChapterIds: all11Chapters,
      lastChapterId: "ch-11-arch-recap",
      lastTimeMs: 24_000,
      timestampIso: "2026-12-02T09:45:00.000Z",
    });

    expect(state.lessonProgress[dsLesson.id]?.status).toBe("completed");
    expect(state.lessonProgress[dsLesson.id]?.completedAtIso).toBe(
      "2026-12-02T09:45:00.000Z"
    );

    // Replaying an earlier chapter must NEVER downgrade completed status
    state = applyLessonProgressUpdate(state, {
      lessonId: dsLesson.id,
      visitedChapterIds: ["ch-01-user-request"],
      lastChapterId: "ch-01-user-request",
      lastTimeMs: 500,
      timestampIso: "2026-12-02T09:50:00.000Z",
    });

    expect(state.lessonProgress[dsLesson.id]?.status).toBe("completed");
    expect(state.lessonProgress[dsLesson.id]?.completedAtIso).toBe(
      "2026-12-02T09:45:00.000Z"
    );
    expect(state.lessonProgress[dsLesson.id]?.completedChapterIds).toHaveLength(
      11
    );

    // Synthesis lesson is now unlocked!
    const unlockedSynth = evaluateLessonUnlock(
      state,
      "lesson-ds-lifecycle-synthesis"
    );
    expect(unlockedSynth.unlocked).toBe(true);
    expect(unlockedSynth.unmetPrerequisiteIds).toEqual([]);
  });

  it("locks Path 5 behind Path 1 and unlocks Path 5 once all Path 1 lessons and required assessments pass", () => {
    let state = createEmptyLearnerProgressState("learner-03");

    // Path 5 starts locked at path, course, and lesson level
    const initialPath5Unlock = evaluatePathUnlock(
      state,
      "path-advanced-system-design"
    );
    expect(initialPath5Unlock.unlocked).toBe(false);
    expect(initialPath5Unlock.statusHint).toBe("locked");
    expect(initialPath5Unlock.unmetPrerequisiteIds).toEqual([
      "path-distributed-systems",
    ]);

    expect(
      evaluateCourseUnlock(state, "course-adv-global-systems").unlocked
    ).toBe(false);
    expect(
      evaluateLessonUnlock(state, "lesson-adv-multi-region-routing").unlocked
    ).toBe(false);

    // Complete synthesis assessment first, then complete all Path 1 lessons
    const synthAssess = getAssessment("assess-ds-request-lifecycle-synthesis")!;
    const synthAttempt = gradeAssessmentSubmission(
      synthAssess,
      {
        "q-ds-synth-1": ["opt-broker", "opt-worker"],
        "q-ds-synth-2": ["opt-true"],
        "q-ds-synth-3": ["opt-queue"],
      },
      {
        submissionKey: "synth-pass-1",
        submittedAtIso: "2026-12-02T11:00:00.000Z",
      }
    );
    state = recordAssessmentAttempt(state, synthAttempt).state;

    const path1 = getLearningPath("path-distributed-systems")!;
    for (const course of path1.courses) {
      for (const mod of course.modules) {
        for (const lesson of mod.lessons) {
          state = applyLessonProgressUpdate(state, {
            lessonId: lesson.id,
            completedChapterIds: lesson.chapterRefs.map((c) => c.id),
            completedActivityIds: lesson.activities.map((a) => a.id),
            timestampIso: "2026-12-02T11:10:00.000Z",
          });
        }
      }
    }

    const derivedPath1 = derivePathProgress(path1, state);
    expect(derivedPath1.status).toBe("completed");
    expect(derivedPath1.completionPct).toBe(100);

    // Now Path 5 and its course/lesson are unlocked
    expect(
      evaluatePathUnlock(state, "path-advanced-system-design").unlocked
    ).toBe(true);
    expect(
      evaluateCourseUnlock(state, "course-adv-global-systems").unlocked
    ).toBe(true);
    expect(
      evaluateLessonUnlock(state, "lesson-adv-multi-region-routing").unlocked
    ).toBe(true);

    // While lesson-adv-event-driven-platforms remains locked behind lesson-adv-multi-region-routing
    const advSecondLessonUnlock = evaluateLessonUnlock(
      state,
      "lesson-adv-event-driven-platforms"
    );
    expect(advSecondLessonUnlock.unlocked).toBe(false);
    expect(advSecondLessonUnlock.unmetPrerequisiteIds).toEqual([
      "lesson-adv-multi-region-routing",
    ]);

    const summary = buildDashboardSummary(state);
    expect(() => DashboardSummarySchema.parse(summary)).not.toThrow();
    expect(summary.completedPathCount).toBe(1);
    expect(summary.passedAssessmentsCount).toBe(1);
    expect(summary.averageAssessmentScorePct).toBe(100);
    expect(summary.recommendedNext?.pathId).toBe(
      "path-system-design-fundamentals"
    );

    const modProgress = deriveModuleProgress(
      path1.courses[0]!.modules[1]!,
      state
    );
    expect(modProgress.status).toBe("completed");

    const courseProgress = deriveCourseProgress(path1.courses[0]!, state);
    expect(courseProgress.status).toBe("completed");
  });

  it("derives requiredAssessmentIds blocking lesson completion until passed", () => {
    let state = createEmptyLearnerProgressState("learner-04");
    const dsLesson = getCurriculumLesson("lesson-ds-request-journey")!;
    state = applyLessonProgressUpdate(state, {
      lessonId: dsLesson.id,
      completedChapterIds: dsLesson.chapterRefs.map((c) => c.id),
      timestampIso: "2026-12-02T12:00:00.000Z",
    });

    const synthLesson = getCurriculumLesson("lesson-ds-lifecycle-synthesis")!;
    state = applyLessonProgressUpdate(state, {
      lessonId: synthLesson.id,
      completedChapterIds: synthLesson.chapterRefs.map((c) => c.id),
      timestampIso: "2026-12-02T12:05:00.000Z",
    });

    // Chapters done, but required assessment not passed -> still in-progress (99%)
    const beforePass = deriveLessonProgress(synthLesson, state);
    expect(beforePass.status).toBe("in-progress");
    expect(beforePass.completionPct).toBe(99);

    // Pass required assessment
    const synthAssess = getAssessment("assess-ds-request-lifecycle-synthesis")!;
    const passAttempt = gradeAssessmentSubmission(
      synthAssess,
      {
        "q-ds-synth-1": ["opt-broker", "opt-worker"],
        "q-ds-synth-2": ["opt-true"],
        "q-ds-synth-3": ["opt-queue"],
      },
      { submittedAtIso: "2026-12-02T12:10:00.000Z" }
    );
    state = recordAssessmentAttempt(state, passAttempt).state;

    const afterPass = deriveLessonProgress(synthLesson, state);
    expect(afterPass.status).toBe("completed");
    expect(afterPass.completionPct).toBe(100);
    expect(afterPass.assessmentsPassed).toBe(1);

    const rec = computeRecommendedNextLesson(state);
    expect(rec?.lessonId).not.toBe("lesson-ds-lifecycle-synthesis");
  });

  it("isolates answer keys from publicCurriculum and prevents client modules from importing learningCatalog or standaloneAssessments", () => {
    // 1. PUBLIC_ASSESSMENT_SUMMARIES stays 1:1 with authoritative LEARNING_ASSESSMENTS without answer keys
    expect(PUBLIC_ASSESSMENT_SUMMARIES).toHaveLength(
      LEARNING_ASSESSMENTS.length
    );
    for (const def of LEARNING_ASSESSMENTS) {
      const summary = PUBLIC_ASSESSMENT_SUMMARIES.find((s) => s.id === def.id);
      expect(summary).toBeDefined();
      expect(summary?.title).toBe(def.title);
      expect(summary?.questionCount).toBe(def.questions.length);
      expect(summary?.passingScorePct).toBe(def.passingScorePct);
      expect(summary?.lessonId).toBe(def.lessonId);
      expect(summary?.sourceRef).toEqual(def.sourceRef);
      expect("questions" in (summary as unknown as Record<string, unknown>)).toBe(
        false
      );
    }

    // 2. Verify no "use client" module imports @/engine/learning barrel, learningCatalog, or standaloneAssessments
    const srcRoot = path.resolve(process.cwd(), "src");
    const allUiFiles = collectTsFiles(path.join(srcRoot, "components"))
      .concat(
        readdirSync(path.join(srcRoot, "components", "learning")).map((f) =>
          path.join(srcRoot, "components", "learning", f)
        )
      )
      .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));

    const forbiddenPattern =
      /@\/engine\/learning(?:\/learningCatalog|\/standaloneAssessments)?["']/;
    for (const filePath of allUiFiles) {
      const content = readFileSync(filePath, "utf8");
      if (content.includes('"use client"') || filePath.includes("learningApi")) {
        expect(
          content,
          `${filePath} must import client-safe learning modules instead of answer-key catalog`
        ).not.toMatch(forbiddenPattern);
      }
    }
  });
});
