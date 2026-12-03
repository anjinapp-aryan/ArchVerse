"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import {
  type FlowKind,
  deriveLessonState,
  resolveComponentLearningEntry,
} from "@/engine/lessons";
import { getDynamicBundleBySceneId } from "@/engine/factory/dynamicBundleStore";
import { getCurriculumLesson } from "@/engine/learning/publicCurriculum";
import { resolveLldBlueprintForHldComponent } from "@/engine/lld/lldCatalog";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import {
  getActiveLessonDefinition,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { StructuredLearningGuide } from "./StructuredLearningGuide";

const FLOW_KIND_META: Readonly<
  Record<FlowKind, { readonly label: string; readonly className: string }>
> = {
  "synchronous-request": {
    label: "SYNC REQUEST",
    className: "border-[var(--flow-sync)] bg-[#eff6ff] text-[#1e40af]",
  },
  "synchronous-response": {
    label: "SYNC RESPONSE",
    className: "border-[var(--flow-response)] bg-[#ecfdf5] text-[#065f46]",
  },
  "asynchronous-background": {
    label: "ASYNC BACKGROUND",
    className: "border-[var(--flow-async)] bg-[#f5f3ff] text-[#5b21b6]",
  },
  mixed: {
    label: "MIXED",
    className: "border-[var(--ink-2)] bg-[var(--desk)] text-[var(--ink)]",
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
  const selectedTarget = useWorkspaceStore((s) => s.selectedTarget);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);

  const jumpToLessonTime = useWorkspaceStore((s) => s.jumpToLessonTime);
  const nextLessonStep = useWorkspaceStore((s) => s.nextLessonStep);
  const prevLessonStep = useWorkspaceStore((s) => s.prevLessonStep);
  const restartLesson = useWorkspaceStore((s) => s.restartLesson);
  const answerKnowledgeCheck = useWorkspaceStore((s) => s.answerKnowledgeCheck);
  const toggleLessonDetails = useWorkspaceStore((s) => s.toggleLessonDetails);
  const requestCameraFocus = useWorkspaceStore((s) => s.requestCameraFocus);
  const returnToGuidedMode = useWorkspaceStore((s) => s.returnToGuidedMode);
  const setSelectedTarget = useWorkspaceStore((s) => s.setSelectedTarget);
  const enterLldForHldComponent = useWorkspaceStore(
    (s) => s.enterLldForHldComponent
  );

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

  const syncedComponentId =
    selectedTarget?.kind === "primitive"
      ? selectedTarget.id
      : activeStep.primaryComponentId;

  const syncedPrimitiveMeta = useMemo(
    () =>
      inspectionCatalog?.primitives.find((p) => p.id === syncedComponentId) ??
      null,
    [inspectionCatalog, syncedComponentId]
  );

  const componentGuideEntry = useMemo(
    () =>
      resolveComponentLearningEntry({
        primitiveType: syncedPrimitiveMeta?.type,
        componentId: syncedComponentId,
      }),
    [syncedPrimitiveMeta?.type, syncedComponentId]
  );

  const lldResolution = useMemo(
    () =>
      resolveLldBlueprintForHldComponent(
        syncedComponentId,
        syncedPrimitiveMeta?.type
      ),
    [syncedComponentId, syncedPrimitiveMeta?.type]
  );

  return (
    <div data-testid="lesson-player" className="space-y-3">
      {/* Header Progress & Mode Badges */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <span
            data-testid="lesson-chapter-badge"
            className="border border-[var(--flow-sync)] bg-[#eff6ff] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tabular-nums text-[#1e40af]"
          >
            CH {String(activeChapter.order).padStart(2, "0")} /{" "}
            {String(totalChapters).padStart(2, "0")}
          </span>
          <span
            data-testid="lesson-step-badge"
            className="border border-[var(--rule)] bg-[var(--desk)] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tabular-nums text-[var(--ink)]"
          >
            STEP {String(globalStepIndex + 1).padStart(2, "0")} /{" "}
            {String(totalSteps).padStart(2, "0")}
          </span>
          <span
            data-testid="lesson-completion-progress"
            className="font-mono text-[9.5px] tabular-nums text-[var(--ink-3)]"
          >
            {completedChapterIds.length} / {totalChapters} chapters
          </span>
          {lessonState.isLessonCompleted && (
            <span
              data-testid="lesson-complete-badge"
              className="border border-[var(--flow-response)] bg-[#ecfdf5] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase text-[#065f46]"
            >
              COMPLETE
            </span>
          )}
        </div>

        <span
          data-testid="lesson-mode-badge"
          className={`border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${
            lessonMode === "guided"
              ? "border-[var(--flow-response)] bg-[#ecfdf5] text-[#065f46]"
              : "border-[var(--flow-alert)] bg-[#fffbeb] text-[#92400e]"
          }`}
        >
          {lessonMode === "guided" ? "GUIDED" : "EXPLORATION"}
        </span>
      </div>

      {/* Explicit Return to Guided Mode Banner */}
      {lessonMode === "exploration" && (
        <div className="flex items-center justify-between gap-2 border border-[var(--flow-alert)] bg-[#fffbeb] px-2.5 py-1.5">
          <span className="font-mono text-[10px] text-[#92400e]">
            Free camera exploration active
          </span>
          <button
            type="button"
            data-testid="return-to-guided-btn"
            onClick={returnToGuidedMode}
            className="shrink-0 border border-[#92400e] bg-[var(--paper)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#92400e] hover:bg-[#92400e] hover:text-white"
          >
            Return to Guided Mode
          </button>
        </div>
      )}

      {/* Editorial Chapter & Active Step Hero Block */}
      <div className="border border-[var(--rule)] bg-[var(--desk)] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[var(--ink-2)]">
            {activeChapter.order}. {activeChapter.title}
          </span>
          <span
            data-testid="lesson-flow-badge"
            className={`border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${flowMeta.className}`}
          >
            {flowMeta.label}
          </span>
        </div>

        <div className="mt-1 flex items-baseline gap-2.5">
          <span className="atlas-phase-num text-[34px] text-[var(--ink)]">
            {String(activeChapter.order).padStart(2, "0")}
          </span>
          <h2 className="atlas-serif-title text-[22px] leading-[1.1] text-[var(--ink)]">
            {activeStep.title}
          </h2>
        </div>

        <p className="mt-1.5 text-[12.5px] leading-[1.45] text-[var(--ink-2)]">
          {activeStep.summary}
        </p>

        {activeStep.inspectHint && (
          <p className="mt-1.5 border-l-2 border-[var(--flow-sync)] pl-2 font-mono text-[10px] text-[var(--ink-2)]">
            {activeStep.inspectHint}
          </p>
        )}

        {/* Step Navigation Controls */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--rule)] pt-2">
          <button
            type="button"
            aria-label="Previous Lesson Step"
            disabled={!lessonState.prevStep}
            onClick={prevLessonStep}
            className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1 font-mono text-[10.5px] font-medium text-[var(--ink)] hover:border-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← Prev Step
          </button>
          <button
            type="button"
            aria-label="Next Lesson Step"
            disabled={!lessonState.nextStep}
            onClick={nextLessonStep}
            className="border border-[var(--ink)] bg-[var(--ink)] px-2.5 py-1 font-mono text-[10.5px] font-medium text-white hover:bg-[#232938] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next Step →
          </button>
          <button
            type="button"
            aria-label="Restart Lesson"
            onClick={restartLesson}
            className="ml-auto border border-[var(--rule)] bg-[var(--paper)] px-2 py-1 font-mono text-[10px] text-[var(--ink-2)] hover:border-[var(--ink)] hover:text-[var(--ink)]"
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
            className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[9.5px] text-[var(--ink-2)] hover:border-[var(--flow-sync)] hover:text-[#1e40af]"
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
            className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[9.5px] text-[var(--ink-2)] hover:border-[var(--flow-sync)] hover:text-[#1e40af] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Focus Path
          </button>
          <button
            type="button"
            onClick={() => requestCameraFocus("overview")}
            className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[9.5px] text-[var(--ink-2)] hover:border-[var(--flow-sync)] hover:text-[#1e40af]"
          >
            Fit Architecture
          </button>
        </div>
      </div>

      {/* Progressive Disclosure: Deep Dive + Takeaways + Matched Simulation Events */}
      <div className="border border-[var(--rule)] bg-[var(--paper)]">
        <button
          type="button"
          data-testid="lesson-deep-dive-toggle"
          aria-expanded={showLessonDetails}
          aria-controls="lesson-deep-dive-content"
          onClick={toggleLessonDetails}
          className="flex w-full items-center justify-between px-2.5 py-1.5 text-left font-mono text-[10.5px] font-medium text-[var(--ink)] hover:bg-[var(--desk)]"
        >
          <span>
            {showLessonDetails
              ? "Hide Technical Deep Dive"
              : "Show Technical Deep Dive"}
          </span>
          <span className="text-[10px] text-[var(--ink-3)]">
            {showLessonDetails ? "▲" : "▼"}
          </span>
        </button>

        {showLessonDetails && (
          <div
            id="lesson-deep-dive-content"
            data-testid="lesson-deep-dive-content"
            className="space-y-2.5 border-t border-[var(--rule)] p-2.5 text-xs"
          >
            <p className="leading-relaxed text-[var(--ink-2)]">
              {activeStep.deepDive}
            </p>

            {activeStep.keyTakeaways.length > 0 && (
              <div>
                <div className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                  Key Takeaways
                </div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[var(--ink-2)]">
                  {activeStep.keyTakeaways.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-[var(--rule-soft)] pt-2">
              <span className="font-mono text-[10px] text-[var(--ink-3)]">
                Primary Node:{" "}
                <strong className="text-[var(--ink)]">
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
                className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-0.5 font-mono text-[10px] text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#1e40af]"
              >
                Inspect Node
              </button>
            </div>

            {lessonState.matchedEvents.length > 0 && (
              <div className="border-t border-[var(--rule-soft)] pt-2">
                <div className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                  Live Step Events ({lessonState.matchedEvents.length})
                </div>
                <ul className="mt-1 max-h-28 space-y-1 overflow-y-auto font-mono text-[10px]">
                  {lessonState.matchedEvents.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-center justify-between gap-2 border border-[var(--rule-soft)] bg-[var(--desk)] px-1.5 py-0.5 text-[var(--ink-2)]"
                    >
                      <span className="truncate">
                        <span className="font-semibold text-[var(--ink)]">
                          {ev.type}
                        </span>{" "}
                        · {ev.nodeId}
                      </span>
                      <span className="shrink-0 tabular-nums text-[var(--ink-3)]">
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

      {/* Sync Indicator when User Inspects a Different Node */}
      {selectedTarget?.kind === "primitive" &&
        selectedTarget.id !== activeStep.primaryComponentId && (
          <div className="flex items-center justify-between gap-2 border border-[var(--flow-sync)] bg-[#eff6ff] px-2.5 py-1 font-mono text-[10px] text-[#1e40af]">
            <span className="truncate">
              Atlas synced to selected node:{" "}
              <strong>
                {syncedPrimitiveMeta?.displayName ?? selectedTarget.id}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setSelectedTarget(null)}
              className="shrink-0 underline hover:text-[var(--ink)]"
            >
              Sync to Step
            </button>
          </div>
        )}

      {/* Structured A–J Component Learning Guide + Chapter Knowledge Check (Section J) */}
      <StructuredLearningGuide
        entry={componentGuideEntry}
        activeScenario={activeScenario}
        overrideTitle={syncedPrimitiveMeta?.displayName}
        overrideLldResolution={lldResolution}
        onDrillToLld={() =>
          enterLldForHldComponent(syncedComponentId, syncedPrimitiveMeta?.type)
        }
        chapterQuiz={quiz}
        chapterQuizAnswer={quizAnswer}
        isChapterCompleted={isChapterCompleted}
        onAnswerChapterQuiz={(optionId) =>
          answerKnowledgeCheck(activeChapter.id, optionId)
        }
      />

      {/* Chapter Syllabus Strip */}
      <div className="border-t border-[var(--rule)] pt-2.5">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
            {totalChapters}-Chapter Syllabus
          </span>
          <span className="font-mono text-[9.5px] text-[var(--ink-3)]">
            {activeLesson.sheetCode}
          </span>
        </div>

        <div
          data-testid="lesson-syllabus-list"
          className="mt-1.5 max-h-44 space-y-1 overflow-y-auto pr-0.5"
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
                    ? "border-[var(--ink)] bg-[var(--desk)] font-semibold text-[var(--ink)]"
                    : "border-[var(--rule-soft)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--rule)]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <span className="font-mono text-[9.5px] tabular-nums text-[var(--ink-3)]">
                    {String(chapter.order).padStart(2, "0")}
                  </span>
                  <span className="truncate">{chapter.title}</span>
                </span>
                <span className="ml-2 flex shrink-0 items-center gap-1.5 font-mono text-[9.5px]">
                  {completed && (
                    <span
                      aria-label={`Chapter ${chapter.order} completed`}
                      className="text-[var(--flow-response)]"
                    >
                      ✓
                    </span>
                  )}
                  <span className="tabular-nums text-[var(--ink-3)]">
                    {(chapter.startMs / 1000).toFixed(1)}s
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Curriculum & Dashboard Return Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rule-soft)] pt-2 font-mono text-[10px] text-[var(--ink-2)]">
        <Link
          href={curriculumHref}
          data-testid="lesson-curriculum-link"
          className="font-medium text-[#1e40af] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
        >
          Save / Resume in Curriculum
        </Link>
        <Link
          href="/dashboard"
          data-testid="lesson-dashboard-link"
          className="hover:text-[var(--ink)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
        >
          Dashboard →
        </Link>
      </div>
    </div>
  );
}
