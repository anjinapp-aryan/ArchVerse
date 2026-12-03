"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import {
  type FlowKind,
  deriveLessonState,
} from "@/engine/lessons";
import { getDynamicBundleBySceneId } from "@/engine/factory/dynamicBundleStore";
import { getCurriculumLesson } from "@/engine/learning/publicCurriculum";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import {
  getActiveLessonDefinition,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";

const FLOW_KIND_META: Readonly<
  Record<FlowKind, { readonly label: string; readonly className: string }>
> = {
  "synchronous-request": {
    label: "SYNC REQUEST",
    className: "border-blue-700 bg-blue-50 text-blue-800",
  },
  "synchronous-response": {
    label: "SYNC RESPONSE",
    className: "border-emerald-700 bg-emerald-50 text-emerald-800",
  },
  "asynchronous-background": {
    label: "ASYNC BACKGROUND",
    className: "border-violet-700 bg-violet-50 text-violet-800",
  },
  mixed: {
    label: "MIXED",
    className: "border-slate-700 bg-slate-100 text-slate-800",
  },
};

function formatEventTime(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export function LessonPlayer() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const activeCurriculumLessonId = useWorkspaceStore(
    (s) => s.activeCurriculumLessonId
  );
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  const lessonMode = useWorkspaceStore((s) => s.lessonMode);
  const completedChapterIds = useWorkspaceStore((s) => s.completedChapterIds);
  const knowledgeCheckAnswers = useWorkspaceStore(
    (s) => s.knowledgeCheckAnswers
  );
  const showLessonDetails = useWorkspaceStore((s) => s.showLessonDetails);

  const jumpToLessonTime = useWorkspaceStore((s) => s.jumpToLessonTime);
  const nextLessonStep = useWorkspaceStore((s) => s.nextLessonStep);
  const prevLessonStep = useWorkspaceStore((s) => s.prevLessonStep);
  const restartLesson = useWorkspaceStore((s) => s.restartLesson);
  const answerKnowledgeCheck = useWorkspaceStore((s) => s.answerKnowledgeCheck);
  const toggleLessonDetails = useWorkspaceStore((s) => s.toggleLessonDetails);
  const requestCameraFocus = useWorkspaceStore((s) => s.requestCameraFocus);
  const returnToGuidedMode = useWorkspaceStore((s) => s.returnToGuidedMode);
  const setSelectedTarget = useWorkspaceStore((s) => s.setSelectedTarget);

  const activeLesson = useMemo(
    () => getActiveLessonDefinition(activeSceneId),
    [activeSceneId]
  );

  const simFrame = useMemo(
    () =>
      selectSceneSimulationFrame(
        activeSceneId,
        currentTimeMs,
        activeScenario
      ),
    [activeSceneId, currentTimeMs, activeScenario]
  );

  const curriculumHref = useMemo(() => {
    const dynamicEntry = getDynamicBundleBySceneId(activeSceneId);
    if (dynamicEntry) {
      return `/learn/${dynamicEntry.curriculumPlan.targetPathId}/${dynamicEntry.curriculumPlan.courseId}/${dynamicEntry.curriculumLessonId}`;
    }
    const staticLesson = getCurriculumLesson(activeCurriculumLessonId);
    if (staticLesson) {
      return `/learn/${staticLesson.pathId}/${staticLesson.courseId}/${staticLesson.id}`;
    }
    return "/learn/path-distributed-systems/course-ds-request-lifecycle/lesson-ds-request-journey";
  }, [activeSceneId, activeCurriculumLessonId]);

  const completedSet = useMemo(
    () => new Set(completedChapterIds),
    [completedChapterIds]
  );

  const answeredChecks = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [chapterOrQuizId, record] of Object.entries(
      knowledgeCheckAnswers
    )) {
      map[chapterOrQuizId] = record.selectedOptionId;
    }
    return map;
  }, [knowledgeCheckAnswers]);

  const lessonState = useMemo(
    () =>
      deriveLessonState(activeLesson, simFrame, {
        completedChapterIds: completedSet,
        answeredChecks,
        mode: lessonMode,
      }),
    [activeLesson, simFrame, completedSet, answeredChecks, lessonMode]
  );

  const { activeChapter, activeStep, globalStepIndex, totalSteps } =
    lessonState;
  const totalChapters = activeLesson.chapters.length;
  const flowMeta = FLOW_KIND_META[activeStep.flowKind];
  const quiz = activeChapter.knowledgeCheck;
  const quizAnswer = quiz
    ? knowledgeCheckAnswers[activeChapter.id] ?? knowledgeCheckAnswers[quiz.id]
    : undefined;
  const isChapterCompleted = completedSet.has(activeChapter.id);
  const primaryConnectionId = activeStep.highlightConnectionIds[0];

  return (
    <div data-testid="lesson-player" className="space-y-3">
      {/* Header Progress & Mode Badges */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid="lesson-chapter-badge"
            className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-blue-800"
          >
            CH {String(activeChapter.order).padStart(2, "0")} /{" "}
            {String(totalChapters).padStart(2, "0")}
          </span>
          <span
            data-testid="lesson-step-badge"
            className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-slate-700"
          >
            STEP {String(globalStepIndex + 1).padStart(2, "0")} /{" "}
            {String(totalSteps).padStart(2, "0")}
          </span>
          <span
            data-testid="lesson-completion-progress"
            className="font-mono text-[10px] tabular-nums text-slate-500"
          >
            {completedChapterIds.length} / {totalChapters} chapters
          </span>
          {lessonState.isLessonCompleted && (
            <span
              data-testid="lesson-complete-badge"
              className="border border-emerald-700 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-800"
            >
              COMPLETE
            </span>
          )}
        </div>

        <span
          data-testid="lesson-mode-badge"
          className={`border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
            lessonMode === "guided"
              ? "border-emerald-700 bg-emerald-50 text-emerald-800"
              : "border-amber-700 bg-amber-50 text-amber-800"
          }`}
        >
          {lessonMode === "guided" ? "GUIDED" : "EXPLORATION"}
        </span>
      </div>

      {/* Explicit Return to Guided Mode Banner */}
      {lessonMode === "exploration" && (
        <div className="flex items-center justify-between gap-2 border border-amber-300 bg-amber-50/80 px-2.5 py-1.5">
          <span className="font-mono text-[10px] text-amber-900">
            Free camera exploration active
          </span>
          <button
            type="button"
            data-testid="return-to-guided-btn"
            onClick={returnToGuidedMode}
            className="shrink-0 border border-amber-800 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900 hover:bg-amber-900 hover:text-white"
          >
            Return to Guided Mode
          </button>
        </div>
      )}

      {/* Active Chapter & Step Card */}
      <div className="border border-slate-200 bg-slate-50/60 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {activeChapter.order}. {activeChapter.title}
          </span>
          <span
            data-testid="lesson-flow-badge"
            className={`border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${flowMeta.className}`}
          >
            {flowMeta.label}
          </span>
        </div>

        <h2 className="mt-1 text-sm font-semibold text-slate-950">
          {activeStep.title}
        </h2>

        <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
          {activeStep.summary}
        </p>

        {activeStep.inspectHint && (
          <p className="mt-1.5 border-l-2 border-blue-600 pl-2 font-mono text-[10px] text-slate-600">
            {activeStep.inspectHint}
          </p>
        )}

        {/* Step Navigation Controls */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2">
          <button
            type="button"
            aria-label="Previous Lesson Step"
            disabled={!lessonState.prevStep}
            onClick={prevLessonStep}
            className="border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] font-medium text-slate-800 hover:border-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← Prev Step
          </button>
          <button
            type="button"
            aria-label="Next Lesson Step"
            disabled={!lessonState.nextStep}
            onClick={nextLessonStep}
            className="border border-slate-900 bg-slate-900 px-2.5 py-1 font-mono text-[11px] font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next Step →
          </button>
          <button
            type="button"
            aria-label="Restart Lesson"
            onClick={restartLesson}
            className="ml-auto border border-slate-300 bg-white px-2 py-1 font-mono text-[10px] text-slate-700 hover:border-slate-900"
          >
            Restart
          </button>
        </div>

        {/* Camera Focus Controls */}
        <div
          role="group"
          aria-label="Lesson Camera Focus Controls"
          className="mt-1.5 flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            onClick={() =>
              requestCameraFocus("focus-component", activeStep.primaryComponentId)
            }
            className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-700 hover:text-blue-800"
          >
            Focus Component
          </button>
          <button
            type="button"
            disabled={!primaryConnectionId}
            onClick={() => {
              if (primaryConnectionId) {
                requestCameraFocus("focus-connection", primaryConnectionId);
              }
            }}
            className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-700 hover:text-blue-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Focus Path
          </button>
          <button
            type="button"
            onClick={() => requestCameraFocus("overview")}
            className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-700 hover:text-blue-800"
          >
            Fit Architecture
          </button>
        </div>
      </div>

      {/* Progressive Disclosure: Deep Dive + Takeaways + Matched Simulation Events */}
      <div className="border border-slate-200 bg-white">
        <button
          type="button"
          data-testid="lesson-deep-dive-toggle"
          aria-expanded={showLessonDetails}
          aria-controls="lesson-deep-dive-content"
          onClick={toggleLessonDetails}
          className="flex w-full items-center justify-between px-2.5 py-1.5 text-left font-mono text-[11px] font-medium text-slate-800 hover:bg-slate-50"
        >
          <span>
            {showLessonDetails
              ? "Hide Technical Deep Dive"
              : "Show Technical Deep Dive"}
          </span>
          <span className="text-[10px] text-slate-500">
            {showLessonDetails ? "▲" : "▼"}
          </span>
        </button>

        {showLessonDetails && (
          <div
            id="lesson-deep-dive-content"
            data-testid="lesson-deep-dive-content"
            className="space-y-2.5 border-t border-slate-200 p-2.5 text-xs"
          >
            <p className="leading-relaxed text-slate-700">
              {activeStep.deepDive}
            </p>

            {activeStep.keyTakeaways.length > 0 && (
              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Key Takeaways
                </div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700">
                  {activeStep.keyTakeaways.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-100 pt-2">
              <span className="font-mono text-[10px] text-slate-500">
                Primary Node:{" "}
                <strong className="text-slate-800">
                  {activeStep.primaryComponentId}
                </strong>
              </span>
              <button
                type="button"
                onClick={() =>
                  setSelectedTarget({
                    kind: "primitive",
                    id: activeStep.primaryComponentId,
                  })
                }
                className="border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-800 hover:border-blue-700 hover:text-blue-800"
              >
                Inspect Node
              </button>
            </div>

            {lessonState.matchedEvents.length > 0 && (
              <div className="border-t border-slate-100 pt-2">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Live Step Events ({lessonState.matchedEvents.length})
                </div>
                <ul className="mt-1 max-h-28 space-y-1 overflow-y-auto font-mono text-[10px]">
                  {lessonState.matchedEvents.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-center justify-between gap-2 border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-slate-700"
                    >
                      <span className="truncate">
                        <span className="font-semibold text-slate-900">
                          {ev.type}
                        </span>{" "}
                        · {ev.nodeId}
                      </span>
                      <span className="shrink-0 tabular-nums text-slate-500">
                        {formatEventTime(ev.timestampMs)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Interactive Knowledge Check Card */}
      {quiz && (
        <div
          data-testid="lesson-knowledge-check"
          className="border border-slate-300 bg-slate-50/70 p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-800">
              Knowledge Check
            </span>
            {isChapterCompleted && (
              <span className="border border-emerald-700 bg-emerald-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-emerald-800">
                ✓ Chapter Completed
              </span>
            )}
          </div>

          <p className="mt-1.5 text-xs font-medium text-slate-900">
            {quiz.question}
          </p>

          <div
            role="group"
            aria-label="Knowledge Check Options"
            className="mt-2 space-y-1"
          >
            {quiz.options.map((opt, optIdx) => {
              const isSelected = quizAnswer?.selectedOptionId === opt.id;
              const isCorrectOption = opt.id === quiz.correctOptionId;
              const optionBadge =
                opt.id.length <= 3
                  ? opt.id
                  : String.fromCharCode(65 + (optIdx % 26));
              let optionStyle =
                "border-slate-300 bg-white text-slate-700 hover:border-slate-500";
              if (isSelected) {
                optionStyle = isCorrectOption
                  ? "border-emerald-700 bg-emerald-50 font-medium text-emerald-950"
                  : "border-red-700 bg-red-50 font-medium text-red-950";
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  data-option-id={opt.id}
                  aria-pressed={isSelected}
                  onClick={() => answerKnowledgeCheck(activeChapter.id, opt.id)}
                  className={`flex w-full items-start gap-2 border px-2 py-1.5 text-left text-[11px] transition-colors ${optionStyle}`}
                >
                  <span className="font-mono text-[10px] font-semibold uppercase">
                    {optionBadge}.
                  </span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {quizAnswer && (
            <div
              data-testid="knowledge-check-feedback"
              aria-live="polite"
              className={`mt-2 border px-2 py-1.5 text-[11px] leading-relaxed ${
                quizAnswer.isCorrect
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-amber-300 bg-amber-50 text-amber-900"
              }`}
            >
              <div className="font-semibold">
                {
                  quiz.options.find(
                    (opt) => opt.id === quizAnswer.selectedOptionId
                  )?.feedback
                }
              </div>
              <p className="mt-1 text-slate-700">{quiz.explanation}</p>
            </div>
          )}
        </div>
      )}

      {/* Chapter Syllabus Strip */}
      <div>
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {totalChapters}-Chapter Syllabus
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            {activeLesson.sheetCode}
          </span>
        </div>

        <div
          data-testid="lesson-syllabus-list"
          className="mt-1.5 max-h-48 space-y-1 overflow-y-auto pr-0.5"
        >
          {activeLesson.chapters.map((chapter) => {
            const isCurrent = chapter.id === activeChapter.id;
            const completed = completedSet.has(chapter.id);
            const firstStep = chapter.steps[0];
            return (
              <button
                key={chapter.id}
                type="button"
                data-chapter-id={chapter.id}
                aria-current={isCurrent ? "step" : undefined}
                onClick={() =>
                  jumpToLessonTime(chapter.startMs, {
                    stepId: firstStep?.id,
                    chapterId: chapter.id,
                    cameraCue:
                      lessonMode === "guided" ? firstStep?.cameraCue : undefined,
                  })
                }
                className={`flex w-full items-center justify-between border px-2 py-1 text-left text-[11px] transition-colors ${
                  isCurrent
                    ? "border-slate-900 bg-slate-100 font-semibold text-slate-950"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <span className="font-mono text-[10px] tabular-nums text-slate-500">
                    {String(chapter.order).padStart(2, "0")}
                  </span>
                  <span className="truncate">{chapter.title}</span>
                </span>
                <span className="ml-2 flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                  {completed && (
                    <span
                      aria-label={`Chapter ${chapter.order} completed`}
                      className="text-emerald-700"
                    >
                      ✓
                    </span>
                  )}
                  <span className="tabular-nums text-slate-500">
                    {(chapter.startMs / 1000).toFixed(1)}s
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Subtle Curriculum & Dashboard Return Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 font-mono text-[10px] text-slate-600">
        <Link
          href={curriculumHref}
          data-testid="lesson-curriculum-link"
          className="font-medium text-blue-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        >
          Save / Resume in Curriculum
        </Link>
        <Link
          href="/dashboard"
          data-testid="lesson-dashboard-link"
          className="hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        >
          Dashboard →
        </Link>
      </div>
    </div>
  );
}
