"use client";

import React, { useEffect } from "react";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";
import {
  type PlaybackSpeed,
  getActiveLessonDefinition,
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import {
  PauseIcon,
  PlayIcon,
  ResetIcon,
  StepBackIcon,
  StepForwardIcon,
} from "./DraftingIcons";

const SPEEDS: ReadonlyArray<PlaybackSpeed> = [0.5, 1, 2];

const SHORT_TITLE_STOP_WORDS = new Set(["the", "a", "an", "and", "of", "to", "&"]);

/** Compact chip caption: drops filler words ("The User Sends a Request" -> "User Sends Request"). */
export function shortChapterTitle(title: string): string {
  const words = title
    .split(/\s+/)
    .filter((word) => word && !SHORT_TITLE_STOP_WORDS.has(word.toLowerCase()));
  return (words.length > 0 ? words : [title]).join(" ");
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export function TimelineTransport() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const isPlaying = useWorkspaceStore((s) => s.isPlaying);
  const viewportStatus = useWorkspaceStore((s) => s.viewportStatus);
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const durationMs = useWorkspaceStore((s) => s.durationMs);
  const playbackSpeed = useWorkspaceStore((s) => s.playbackSpeed);
  const lessonMode = useWorkspaceStore((s) => s.lessonMode);
  const completedChapterIds = useWorkspaceStore((s) => s.completedChapterIds);

  const togglePlay = useWorkspaceStore((s) => s.togglePlay);
  const advancePlayback = useWorkspaceStore((s) => s.advancePlayback);
  const scrubTo = useWorkspaceStore((s) => s.scrubTo);
  const stepForward = useWorkspaceStore((s) => s.stepForward);
  const stepBackward = useWorkspaceStore((s) => s.stepBackward);
  const resetTimeline = useWorkspaceStore((s) => s.resetTimeline);
  const setPlaybackSpeed = useWorkspaceStore((s) => s.setPlaybackSpeed);
  const jumpToLessonTime = useWorkspaceStore((s) => s.jumpToLessonTime);

  useEffect(() => {
    if (
      !isPlaying ||
      // The viewport controller advances the clock only while "ready" (render
      // loop in 3D, draw-free clock loop in 2D). Own it in every non-WebGL
      // state so playback never freezes, and never double-advances.
      (viewportStatus !== "fallback" && viewportStatus !== "context-lost") ||
      typeof window === "undefined"
    ) {
      return;
    }

    let rafId = 0;
    let lastTimeMs = performance.now();
    let accumMs = 0;

    const tick = (now: number) => {
      const state = useWorkspaceStore.getState();
      if (
        !state.isPlaying ||
        (state.viewportStatus !== "fallback" && state.viewportStatus !== "context-lost")
      ) {
        return;
      }
      const rawDelta = Math.min(Math.max(now - lastTimeMs, 0), 100);
      lastTimeMs = now;
      accumMs += rawDelta;

      if (accumMs >= 60) {
        advancePlayback(accumMs);
        accumMs = 0;
      }

      if (useWorkspaceStore.getState().isPlaying) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isPlaying, viewportStatus, advancePlayback]);

  const phases = SHELL_BLUEPRINT_PLACEHOLDER.phases;
  const isLessonScene = isInteractiveLessonSceneId(activeSceneId);
  const chapters = getActiveLessonDefinition(activeSceneId).chapters;

  return (
    <div
      data-testid="timeline-transport"
      className="atlas-short-compact border-t border-[var(--rule)] bg-[var(--desk)] px-3 py-1.5 sm:px-4"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 sm:gap-2.5">
        {/* Playback Controls */}
        <div className="order-1 flex items-center gap-1">
          <button
            type="button"
            onClick={() => stepBackward()}
            aria-label="Step Backward"
            title="Step Backward (-1.00s)"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
          >
            <StepBackIcon className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause Timeline" : "Play Timeline"}
            aria-pressed={isPlaying}
            className={`inline-flex h-7 min-w-[68px] items-center justify-center gap-1 rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors ${
              isPlaying
                ? "border-[var(--flow-sync)] bg-[var(--flow-sync)] text-white"
                : "border-[var(--ink)] bg-[var(--ink)] text-white hover:bg-[#232938]"
            }`}
          >
            {isPlaying ? (
              <PauseIcon className="h-3.5 w-3.5" />
            ) : (
              <PlayIcon className="h-3.5 w-3.5" />
            )}
            <span>{isPlaying ? "PAUSE" : "PLAY"}</span>
          </button>

          <button
            type="button"
            onClick={() => stepForward()}
            aria-label="Step Forward"
            title="Step Forward (+1.00s)"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
          >
            <StepForwardIcon className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={resetTimeline}
            aria-label="Reset Timeline"
            title="Reset to 0.00s"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
          >
            <ResetIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Scrubber + Chapter / Phase Pills */}
        {/* basis-0 so chip captions never inflate the flex basis and wrap the bar */}
        <div className="order-3 min-w-0 w-full basis-full sm:order-2 sm:w-auto sm:basis-0 sm:flex-1 sm:min-w-[180px]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
            <input
              type="range"
              aria-label="Timeline Scrubber"
              min={0}
              max={durationMs}
              step={100}
              value={currentTimeMs}
              onChange={(e) => scrubTo(Number(e.target.value))}
              className="h-1.5 min-w-[120px] flex-1 cursor-pointer appearance-none border border-[var(--rule)] bg-[var(--paper)] accent-[var(--ink)]"
            />
            <span
              data-testid="timeline-timestamp"
              className="ml-auto shrink-0 font-mono text-[11px] font-semibold tabular-nums text-[var(--ink)]"
            >
              {formatSeconds(currentTimeMs)} / {formatSeconds(durationMs)}
            </span>
          </div>

          {isLessonScene ? (
            <div
              data-testid="lesson-timeline-chapters"
              className="mt-1 grid grid-cols-6 gap-1 min-[1400px]:grid-cols-11"
            >
              {chapters.map((chapter) => {
                const isActive =
                  currentTimeMs >= chapter.startMs &&
                  (currentTimeMs < chapter.endMs ||
                    (chapter.order === chapters.length &&
                      currentTimeMs <= chapter.endMs));
                const isCompleted = completedChapterIds.includes(chapter.id);
                const firstStep = chapter.steps[0];
                const flowKind = firstStep?.flowKind ?? "synchronous-request";
                const dotColor =
                  flowKind === "synchronous-response"
                    ? "bg-[var(--flow-response)]"
                    : flowKind === "asynchronous-background"
                      ? "bg-[var(--flow-async)]"
                      : flowKind === "mixed"
                        ? "bg-[var(--flow-alert)]"
                        : "bg-[var(--flow-sync)]";
                const code = `C${String(chapter.order).padStart(2, "0")}`;
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    aria-label={`${code}: ${chapter.title}`}
                    aria-pressed={isActive}
                    onClick={() =>
                      jumpToLessonTime(chapter.startMs, {
                        stepId: firstStep?.id,
                        chapterId: chapter.id,
                        cameraCue:
                          lessonMode === "guided"
                            ? firstStep?.cameraCue
                            : undefined,
                      })
                    }
                    className={`flex min-w-0 w-full flex-col items-stretch justify-center overflow-hidden border px-0.5 py-0.5 font-mono text-[11px] leading-tight transition-colors sm:px-1 ${
                      isActive
                        ? "border-[var(--ink)] bg-[var(--ink)] font-semibold text-white"
                        : isCompleted
                          ? "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7] hover:border-[var(--ink)]"
                          : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)]"
                    }`}
                    title={`Chapter ${chapter.order}: ${chapter.title}`}
                  >
                    <span className="flex items-center justify-center gap-0.5 sm:gap-1">
                      <span
                        aria-hidden="true"
                        className={`hidden h-1.5 w-1.5 shrink-0 rounded-full sm:inline-block ${
                          isActive ? "bg-white" : dotColor
                        }`}
                      />
                      <span className="shrink-0">{code}</span>
                      {isCompleted && !isActive && (
                        <span aria-hidden="true" className="hidden sm:inline">
                          ✓
                        </span>
                      )}
                    </span>
                    <span
                      aria-hidden="true"
                      data-testid="timeline-chapter-short-title"
                      className={`hidden truncate text-center font-sans text-[11px] font-medium lg:block ${
                        isActive ? "text-white/90" : "text-[var(--ink-2)]"
                      }`}
                    >
                      {shortChapterTitle(chapter.title)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-1 grid grid-cols-2 gap-1 sm:grid-cols-4">
              {phases.map((phase) => {
                const isActive =
                  currentTimeMs >= phase.startMs &&
                  (currentTimeMs < phase.endMs ||
                    (phase.order === phases.length &&
                      currentTimeMs <= phase.endMs));
                const dotColor =
                  phase.order === 1
                    ? "bg-[var(--flow-sync)]"
                    : phase.order === 2
                      ? "bg-[var(--flow-sync)]"
                      : phase.order === 3
                        ? "bg-[var(--flow-alert)]"
                        : "bg-[var(--flow-response)]";
                return (
                  <button
                    key={phase.id}
                    type="button"
                    onClick={() => scrubTo(phase.startMs)}
                    className={`flex min-w-0 w-full items-center gap-1.5 overflow-hidden truncate border px-1.5 py-0.5 text-left font-mono text-[11px] transition-colors ${
                      isActive
                        ? "border-[var(--ink)] bg-[var(--ink)] font-medium text-white"
                        : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)]"
                    }`}
                    title={`Jump to Phase ${phase.order}: ${phase.title}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isActive ? "bg-white" : dotColor
                      }`}
                    />
                    <span className="truncate">
                      P{phase.order} · {phase.title}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Playback Speed Selector */}
        <div
          role="group"
          aria-label="Playback Speed"
          className="order-2 ml-auto flex h-7 border border-[var(--rule)] bg-[var(--paper)] font-mono text-[11px] sm:order-3 sm:ml-0"
        >
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              onClick={() => setPlaybackSpeed(speed)}
              aria-pressed={playbackSpeed === speed}
              className={`border-r border-[var(--rule-soft)] px-2 last:border-r-0 tabular-nums transition-colors ${
                playbackSpeed === speed
                  ? "bg-[var(--ink)] font-semibold text-white"
                  : "text-[var(--ink-2)] hover:bg-[var(--desk)]"
              }`}
            >
              {speed}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
