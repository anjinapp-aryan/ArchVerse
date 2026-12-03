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
      viewportStatus !== "fallback" ||
      typeof window === "undefined"
    ) {
      return;
    }

    let rafId = 0;
    let lastTimeMs = performance.now();
    let accumMs = 0;

    const tick = (now: number) => {
      const state = useWorkspaceStore.getState();
      if (!state.isPlaying || state.viewportStatus !== "fallback") {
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
      className="border-t border-slate-300 bg-slate-50 px-4 py-2.5 sm:px-5"
    >
      <div className="flex flex-wrap items-center gap-3">
        {/* Playback Controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => stepBackward()}
            aria-label="Step Backward"
            title="Step Backward (-1.00s)"
            className="inline-flex h-8 w-8 items-center justify-center border border-slate-300 bg-white text-slate-700 hover:border-slate-900 hover:text-slate-950"
          >
            <StepBackIcon />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause Timeline" : "Play Timeline"}
            aria-pressed={isPlaying}
            className={`inline-flex h-8 min-w-[76px] items-center justify-center gap-1.5 border px-3 font-mono text-xs font-medium transition-colors ${
              isPlaying
                ? "border-blue-700 bg-blue-700 text-white"
                : "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
            }`}
          >
            {isPlaying ? <PauseIcon /> : <PlayIcon />}
            <span>{isPlaying ? "PAUSE" : "PLAY"}</span>
          </button>

          <button
            type="button"
            onClick={() => stepForward()}
            aria-label="Step Forward"
            title="Step Forward (+1.00s)"
            className="inline-flex h-8 w-8 items-center justify-center border border-slate-300 bg-white text-slate-700 hover:border-slate-900 hover:text-slate-950"
          >
            <StepForwardIcon />
          </button>

          <button
            type="button"
            onClick={resetTimeline}
            aria-label="Reset Timeline"
            title="Reset to 0.00s"
            className="inline-flex h-8 w-8 items-center justify-center border border-slate-300 bg-white text-slate-700 hover:border-slate-900 hover:text-slate-950"
          >
            <ResetIcon />
          </button>
        </div>

        {/* Bidirectional Scrubber & Phase Track */}
        <div className="min-w-[200px] flex-1">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-slate-500">
            <span>Deterministic Timeline</span>
            <span
              data-testid="timeline-timestamp"
              className="font-semibold tabular-nums text-slate-800"
            >
              {formatSeconds(currentTimeMs)} / {formatSeconds(durationMs)}
            </span>
          </div>

          <input
            type="range"
            aria-label="Timeline Scrubber"
            min={0}
            max={durationMs}
            step={100}
            value={currentTimeMs}
            onChange={(e) => scrubTo(Number(e.target.value))}
            className="h-2 w-full cursor-pointer appearance-none border border-slate-300 bg-white accent-slate-900"
          />

          {isLessonScene ? (
            <div
              data-testid="lesson-timeline-chapters"
              className="mt-1 grid grid-cols-6 gap-1 sm:grid-cols-11"
            >
              {chapters.map((chapter) => {
                const isActive =
                  currentTimeMs >= chapter.startMs &&
                  (currentTimeMs < chapter.endMs ||
                    (chapter.order === chapters.length &&
                      currentTimeMs <= chapter.endMs));
                const isCompleted = completedChapterIds.includes(chapter.id);
                const firstStep = chapter.steps[0];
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
                    className={`flex items-center justify-center gap-0.5 truncate border px-1 py-0.5 font-mono text-[10px] transition-colors ${
                      isActive
                        ? "border-slate-900 bg-slate-900 font-semibold text-white"
                        : isCompleted
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900 hover:border-emerald-600"
                          : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
                    }`}
                    title={`Jump to Chapter ${chapter.order}: ${chapter.title}`}
                  >
                    <span>{code}</span>
                    {isCompleted && !isActive && (
                      <span aria-hidden="true" className="text-[9px]">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-1 grid grid-cols-4 gap-1">
              {phases.map((phase) => {
                const isActive =
                  currentTimeMs >= phase.startMs &&
                  (currentTimeMs < phase.endMs ||
                    (phase.order === phases.length &&
                      currentTimeMs <= phase.endMs));
                return (
                  <button
                    key={phase.id}
                    type="button"
                    onClick={() => scrubTo(phase.startMs)}
                    className={`truncate border px-1.5 py-0.5 text-left font-mono text-[10px] transition-colors ${
                      isActive
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
                    }`}
                    title={`Jump to Phase ${phase.order}: ${phase.title}`}
                  >
                    P{phase.order} · {phase.title}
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
          className="flex h-8 border border-slate-300 bg-white font-mono text-[11px]"
        >
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              onClick={() => setPlaybackSpeed(speed)}
              aria-pressed={playbackSpeed === speed}
              className={`border-r border-slate-200 px-2.5 last:border-r-0 tabular-nums ${
                playbackSpeed === speed
                  ? "bg-slate-900 font-semibold text-white"
                  : "text-slate-600 hover:bg-slate-100"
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
