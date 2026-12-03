"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  clearDynamicBundleRegistry,
  getDynamicBundleBySceneId,
  listDynamicBundles,
  registerDynamicBundle,
  setDynamicPreviewPriority,
} from "@/engine/factory/runtimeRegistry";
import type { PublicAssessmentSummary } from "@/engine/learning/learningTypes";
import {
  LEARNING_PATHS,
  getCurriculumLesson,
  getPublicAssessmentSummary,
} from "@/engine/learning/publicCurriculum";
import {
  type LessonDefinition,
  REQUEST_JOURNEY_LESSON,
  resolveActiveChapterAndStep,
} from "@/engine/lessons";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import {
  ScenarioPresetIdSchema,
  type ScenarioPresetId,
} from "@/engines/content/shellSchema";
import {
  type KnowledgeCheckAnswerRecord,
  type SceneId,
  getActiveLessonDefinition,
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import {
  fetchFactoryPreviewJob,
  fetchLearnerProgress,
  fetchPublishedLessonBundle,
  postLessonProgress,
  submitAssessment,
} from "./learningApi";

const PHASE5_CURRICULUM_LESSON_ID = "lesson-ds-request-journey";

function resolveCurriculumLessonForLld(
  blueprintId: string,
  preferredLessonId: string
): string {
  const preferred = getCurriculumLesson(preferredLessonId);
  if (preferred?.lldBlueprintIds.includes(blueprintId)) {
    return preferred.id;
  }
  for (const path of LEARNING_PATHS) {
    for (const course of path.courses) {
      for (const mod of course.modules) {
        for (const lesson of mod.lessons) {
          if (lesson.lldBlueprintIds.includes(blueprintId)) {
            return lesson.id;
          }
        }
      }
    }
  }
  for (const bundle of listDynamicBundles()) {
    const lesson = bundle.curriculumPlan.curriculumLesson;
    if (
      lesson.lldBlueprintIds.includes(blueprintId) ||
      bundle.lldBlueprints.some((bp) => bp.id === blueprintId)
    ) {
      return lesson.id;
    }
  }
  return preferredLessonId || PHASE5_CURRICULUM_LESSON_ID;
}

export function LessonPersistenceSync({
  initialSceneId,
}: {
  readonly initialSceneId: SceneId;
}) {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const hydratingRef = useRef<boolean>(false);
  const initializedRef = useRef<boolean>(false);
  const hydratedRef = useRef<boolean>(false);
  const isPreviewRef = useRef<boolean>(false);

  const hydrateFromServer = useCallback(
    async (
      hasExplicitPosition: boolean,
      curriculumLessonId: string = PHASE5_CURRICULUM_LESSON_ID,
      extraSummaries: readonly PublicAssessmentSummary[] = []
    ): Promise<void> => {
      if (isPreviewRef.current || hydratedRef.current || hydratingRef.current) {
        return;
      }
      hydratedRef.current = true;
      hydratingRef.current = true;

      try {
        const res = await fetchLearnerProgress();
        if (!res.state) {
          return;
        }

        const savedRecord = res.state.lessonProgress[curriculumLessonId];
        const hasSavedProgress = Boolean(
          savedRecord &&
            (savedRecord.visitedStepIds.length > 0 ||
              savedRecord.completedChapterIds.length > 0 ||
              (savedRecord.lastTimeMs !== undefined &&
                savedRecord.lastTimeMs > 0))
        );

        const extraSummaryMap = new Map(
          extraSummaries.map((item) => [item.id, item])
        );

        const knowledgeCheckAnswers: Record<
          string,
          KnowledgeCheckAnswerRecord
        > = {};
        const lldKnowledgeCheckAnswers: Record<
          string,
          KnowledgeCheckAnswerRecord
        > = {};

        for (const attempt of res.state.attempts) {
          const summary =
            getPublicAssessmentSummary(attempt.assessmentId) ??
            extraSummaryMap.get(attempt.assessmentId);
          if (!summary?.sourceRef) continue;
          if (
            summary.sourceRef.kind === "phase5-chapter" &&
            summary.sourceRef.chapterId &&
            (summary.lessonId === curriculumLessonId ||
              curriculumLessonId === PHASE5_CURRICULUM_LESSON_ID)
          ) {
            const qRes = attempt.questionResults[0];
            const selectedOptionId = qRes?.selectedOptionIds[0];
            if (selectedOptionId) {
              knowledgeCheckAnswers[summary.sourceRef.chapterId] = {
                selectedOptionId,
                isCorrect: attempt.passed,
              };
            }
          } else if (
            summary.sourceRef.kind === "phase6-lld" &&
            summary.sourceRef.blueprintId &&
            summary.sourceRef.originalQuizId
          ) {
            const qRes = attempt.questionResults[0];
            const selectedOptionId = qRes?.selectedOptionIds[0];
            if (selectedOptionId) {
              lldKnowledgeCheckAnswers[
                `${summary.sourceRef.blueprintId}:${summary.sourceRef.originalQuizId}`
              ] = {
                selectedOptionId,
                isCorrect: attempt.passed,
              };
            }
          }
        }

        const hasSavedChecks =
          Object.keys(knowledgeCheckAnswers).length > 0 ||
          Object.keys(lldKnowledgeCheckAnswers).length > 0;

        if (!hasSavedProgress && !hasSavedChecks) {
          return;
        }

        const resumeTimeMs =
          !hasExplicitPosition &&
          savedRecord?.lastTimeMs !== undefined &&
          savedRecord.lastTimeMs > 0
            ? savedRecord.lastTimeMs
            : undefined;

        useWorkspaceStore.getState().hydrateLessonProgressSnapshot({
          visitedStepIds: savedRecord?.visitedStepIds,
          completedChapterIds: savedRecord?.completedChapterIds,
          knowledgeCheckAnswers,
          lldKnowledgeCheckAnswers,
          resumeTimeMs,
        });
      } catch {
        // Non-blocking: fall back cleanly to default initial state.
      } finally {
        hydratingRef.current = false;
      }
    },
    []
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const tParam = params.get("t");
    const chapterParam = params.get("chapter");
    const lldParam = params.get("lld");
    const scenarioParam = params.get("scenario");
    const curriculumLessonParam = params.get("curriculumLessonId");
    const previewJobParam = params.get("previewJobId");
    const resumeParam = params.get("resume");
    const sceneParam = params.get("scene");

    const applyLessonNavigationParams = (lessonDef: LessonDefinition) => {
      const store = useWorkspaceStore.getState();

      if (scenarioParam) {
        const parsed = ScenarioPresetIdSchema.safeParse(scenarioParam);
        if (parsed.success) {
          store.setActiveScenario(parsed.data as ScenarioPresetId);
        }
      }

      const parsedTimeMs =
        tParam !== null && tParam.trim() !== "" ? Number(tParam) : NaN;
      const hasExplicitTime =
        Number.isFinite(parsedTimeMs) && parsedTimeMs >= 0;

      let appliedChapter = false;
      if (chapterParam) {
        const targetChapter = lessonDef.chapters.find(
          (ch) => ch.id === chapterParam
        );
        if (targetChapter) {
          const firstStep = targetChapter.steps[0];
          const targetMs = hasExplicitTime
            ? Math.round(parsedTimeMs)
            : targetChapter.startMs;
          store.jumpToLessonTime(targetMs, {
            stepId: firstStep?.id,
            chapterId: targetChapter.id,
            cameraCue: firstStep?.cameraCue,
            keepGuided: true,
          });
          appliedChapter = true;
        }
      }

      if (!appliedChapter && hasExplicitTime) {
        store.jumpToLessonTime(Math.round(parsedTimeMs), { keepGuided: true });
      }

      if (lldParam) {
        store.enterLldByBlueprintId(lldParam);
      }

      return hasExplicitTime || Boolean(chapterParam) || Boolean(lldParam);
    };

    // 1. Draft preview mode via ?previewJobId= (read-only: never writes learner progress)
    if (previewJobParam) {
      isPreviewRef.current = true;
      setDynamicPreviewPriority(true);
      void (async () => {
        try {
          const details = await fetchFactoryPreviewJob(previewJobParam);
          if (cancelled) return;
          const version = details.latestVersion ?? details.activeVersion;
          if (!version?.bundle) {
            return;
          }
          clearDynamicBundleRegistry("preview");
          const registered = registerDynamicBundle(version.bundle, {
            mode: "preview",
            jobId: details.job.id,
            versionId: version.id,
          });

          useWorkspaceStore
            .getState()
            .startDynamicLesson(
              registered.lessonDefinition,
              registered.sceneId,
              registered.curriculumLessonId
            );
          applyLessonNavigationParams(registered.lessonDefinition);
          initializedRef.current = true;
        } catch {
          initializedRef.current = true;
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    isPreviewRef.current = false;
    setDynamicPreviewPriority(false);

    // 2. Dynamic published curriculum lesson via ?curriculumLessonId=
    if (
      curriculumLessonParam &&
      !getCurriculumLesson(curriculumLessonParam)
    ) {
      clearDynamicBundleRegistry("preview");
      void (async () => {
        try {
          const res = await fetchPublishedLessonBundle(curriculumLessonParam);
          if (cancelled) return;
          const registered = registerDynamicBundle(res.item.bundle, {
            mode: "published",
          });
          useWorkspaceStore
            .getState()
            .startDynamicLesson(
              registered.lessonDefinition,
              registered.sceneId,
              registered.curriculumLessonId
            );
          const hasExplicitPosition = applyLessonNavigationParams(
            registered.lessonDefinition
          );
          initializedRef.current = true;
          void hydrateFromServer(
            hasExplicitPosition,
            registered.curriculumLessonId,
            registered.publicAssessmentSummaries
          );
        } catch {
          initializedRef.current = true;
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    // 3. Static built-in scenes & Phase 5 lesson
    clearDynamicBundleRegistry("preview");
    const store = useWorkspaceStore.getState();

    const desiredScene: SceneId =
      sceneParam === "demo-server-rack" ||
      sceneParam === "demo-distributed-web-platform" ||
      sceneParam === "lesson-request-journey"
        ? sceneParam
        : Boolean(curriculumLessonParam) || resumeParam === "1" || Boolean(lldParam)
          ? "lesson-request-journey"
          : initialSceneId;

    if (desiredScene === "lesson-request-journey") {
      if (store.activeSceneId !== "lesson-request-journey") {
        store.startRequestJourneyLesson();
      }
    } else if (store.activeSceneId !== desiredScene) {
      store.setActiveSceneId(desiredScene);
    }

    if (curriculumLessonParam) {
      store.setActiveCurriculumLessonId(curriculumLessonParam);
    }

    const hasExplicitPosition = applyLessonNavigationParams(REQUEST_JOURNEY_LESSON);
    const isLessonPage = desiredScene === "lesson-request-journey";

    initializedRef.current = true;

    if (!isLessonPage) {
      return;
    }

    void hydrateFromServer(hasExplicitPosition, PHASE5_CURRICULUM_LESSON_ID);
    return () => {
      cancelled = true;
    };
  }, [initialSceneId, hydrateFromServer]);

  useEffect(() => {
    if (
      !isPreviewRef.current &&
      initializedRef.current &&
      activeSceneId === "lesson-request-journey" &&
      !hydratedRef.current &&
      !hydratingRef.current
    ) {
      void hydrateFromServer(false, PHASE5_CURRICULUM_LESSON_ID);
    }
  }, [activeSceneId, hydrateFromServer]);

  // Background milestone & debounced scrub/pause persistence
  useEffect(() => {
    let prev = useWorkspaceStore.getState();
    let progressTimer: ReturnType<typeof setTimeout> | null = null;
    let scrubTimer: ReturnType<typeof setTimeout> | null = null;
    const submittedCheckFingerprints = new Set<string>();
    const submittedLldCheckFingerprints = new Set<string>();
    let lastSyncedLldBlueprintId: string | null = null;

    const flushLessonProgress = (keepalive = false) => {
      if (isPreviewRef.current) {
        return;
      }
      const latest = useWorkspaceStore.getState();
      if (!isInteractiveLessonSceneId(latest.activeSceneId)) {
        return;
      }
      const activeLesson = getActiveLessonDefinition(latest.activeSceneId);
      const { chapter } = resolveActiveChapterAndStep(
        activeLesson,
        latest.currentTimeMs
      );
      const ownerLessonId =
        latest.activeSceneId === "lesson-request-journey"
          ? PHASE5_CURRICULUM_LESSON_ID
          : latest.activeCurriculumLessonId || PHASE5_CURRICULUM_LESSON_ID;

      void postLessonProgress(
        {
          lessonId: ownerLessonId,
          visitedStepIds: latest.visitedStepIds,
          completedChapterIds: latest.completedChapterIds,
          visitedChapterIds: [chapter.id],
          lastChapterId: chapter.id,
          lastTimeMs: latest.currentTimeMs,
          timestampIso: new Date().toISOString(),
        },
        { keepalive }
      ).catch(() => {
        // Never block WebGL or UI on transient network errors
      });
    };

    const unsubscribe = useWorkspaceStore.subscribe((state) => {
      if (
        isPreviewRef.current ||
        hydratingRef.current ||
        !initializedRef.current
      ) {
        prev = state;
        return;
      }

      const isLessonActive = isInteractiveLessonSceneId(state.activeSceneId);

      // 1. Step / chapter progression in interactive lesson scenes
      const stepsChanged =
        state.visitedStepIds !== prev.visitedStepIds ||
        state.completedChapterIds !== prev.completedChapterIds;

      if (
        stepsChanged &&
        isLessonActive &&
        (state.visitedStepIds.length > 1 ||
          state.completedChapterIds.length > 0)
      ) {
        if (progressTimer) clearTimeout(progressTimer);
        progressTimer = setTimeout(() => {
          flushLessonProgress(false);
        }, 350);
      }

      // 2. Interactive lesson Knowledge Check submission
      if (
        isLessonActive &&
        state.knowledgeCheckAnswers !== prev.knowledgeCheckAnswers
      ) {
        const activeLesson = getActiveLessonDefinition(state.activeSceneId);
        const dynamicEntry = getDynamicBundleBySceneId(state.activeSceneId);

        for (const [chapterId, record] of Object.entries(
          state.knowledgeCheckAnswers
        )) {
          const prevRecord = prev.knowledgeCheckAnswers[chapterId];
          if (
            prevRecord?.selectedOptionId === record.selectedOptionId &&
            prevRecord?.isCorrect === record.isCorrect
          ) {
            continue;
          }
          const chapter = activeLesson.chapters.find(
            (ch) => ch.id === chapterId
          );
          const quiz = chapter?.knowledgeCheck;
          if (!chapter || !quiz) continue;

          let assessmentId = `assess-${REQUEST_JOURNEY_LESSON.id}-${chapter.id}`;
          let questionId = `q-${REQUEST_JOURNEY_LESSON.id}-${chapter.id}-${quiz.id}`;

          if (dynamicEntry) {
            const matchedAssess = dynamicEntry.publicAssessments.find(
              (a) =>
                a.sourceRef?.chapterId === chapter.id ||
                a.id.includes(chapter.id)
            );
            const matchedQuestion = matchedAssess?.questions[0];
            if (!matchedAssess || !matchedQuestion) continue;
            assessmentId = matchedAssess.id;
            questionId = matchedQuestion.id;
          }

          const fingerprint = `${assessmentId}:${record.selectedOptionId}`;
          if (submittedCheckFingerprints.has(fingerprint)) {
            continue;
          }
          submittedCheckFingerprints.add(fingerprint);

          void submitAssessment(
            assessmentId,
            {
              answers: { [questionId]: [record.selectedOptionId] },
              submissionKey: `ws:${fingerprint}:${Date.now()}`,
            },
            { keepalive: true }
          ).catch(() => {
            submittedCheckFingerprints.delete(fingerprint);
          });
        }
      }

      // 3. Phase 6 / dynamic LLD blueprint entry
      const currentLld = state.lldNavigation
        ? getLldNavigationCurrent(state.lldNavigation)
        : null;
      const blueprintId =
        currentLld?.level === "lld" ? currentLld.blueprintId ?? null : null;

      if (blueprintId && blueprintId !== lastSyncedLldBlueprintId) {
        lastSyncedLldBlueprintId = blueprintId;
        const ownerLessonId = resolveCurriculumLessonForLld(
          blueprintId,
          state.activeCurriculumLessonId
        );
        void postLessonProgress(
          {
            lessonId: ownerLessonId,
            visitedLldBlueprintIds: [blueprintId],
            lastTimeMs: state.currentTimeMs,
            timestampIso: new Date().toISOString(),
          },
          { keepalive: true }
        ).catch(() => {
          // Ignore background sync failures
        });
      } else if (!blueprintId) {
        lastSyncedLldBlueprintId = null;
      }

      // 4. LLD quiz answer submission
      if (state.lldKnowledgeCheckAnswers !== prev.lldKnowledgeCheckAnswers) {
        const dynamicEntry = getDynamicBundleBySceneId(state.activeSceneId);

        for (const [key, record] of Object.entries(
          state.lldKnowledgeCheckAnswers
        )) {
          const prevRecord = prev.lldKnowledgeCheckAnswers[key];
          if (
            prevRecord?.selectedOptionId === record.selectedOptionId &&
            prevRecord?.isCorrect === record.isCorrect
          ) {
            continue;
          }
          const [bpId, quizId] = key.split(":");
          if (!bpId || !quizId) continue;

          let assessmentId = `assess-${bpId}-${quizId}`;
          let questionId = `q-${bpId}-${quizId}`;

          if (dynamicEntry) {
            const matchedAssess = dynamicEntry.publicAssessments.find(
              (a) =>
                a.sourceRef?.kind === "phase6-lld" &&
                a.sourceRef.blueprintId === bpId &&
                (a.sourceRef.originalQuizId === quizId || a.id.includes(quizId))
            );
            const matchedQuestion = matchedAssess?.questions[0];
            if (!matchedAssess || !matchedQuestion) {
              continue;
            }
            assessmentId = matchedAssess.id;
            questionId = matchedQuestion.id;
          }

          const fingerprint = `${assessmentId}:${record.selectedOptionId}`;
          if (submittedLldCheckFingerprints.has(fingerprint)) {
            continue;
          }
          submittedLldCheckFingerprints.add(fingerprint);

          void submitAssessment(
            assessmentId,
            {
              answers: { [questionId]: [record.selectedOptionId] },
              submissionKey: `ws:${fingerprint}:${Date.now()}`,
            },
            { keepalive: true }
          ).catch(() => {
            submittedLldCheckFingerprints.delete(fingerprint);
          });
        }
      }

      // 5. Debounced pause / scrub sync (never fires while playing at 60 FPS)
      const pausedJustNow = prev.isPlaying && !state.isPlaying;
      const scrubbedWhilePaused =
        !state.isPlaying &&
        state.currentTimeMs !== prev.currentTimeMs &&
        state.currentTimeMs > 0;

      if (isLessonActive && (pausedJustNow || scrubbedWhilePaused)) {
        if (scrubTimer) clearTimeout(scrubTimer);
        scrubTimer = setTimeout(() => {
          flushLessonProgress(true);
        }, 650);
      }

      prev = state;
    });

    return () => {
      unsubscribe();
      if (progressTimer) clearTimeout(progressTimer);
      if (scrubTimer) clearTimeout(scrubTimer);
    };
  }, []);

  return null;
}
