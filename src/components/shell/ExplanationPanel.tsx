"use client";

import React from "react";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import {
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { LldContextPanel } from "../lld/LldContextPanel";
import { LessonPlayer } from "./LessonPlayer";

export function ExplanationPanel() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const scrubTo = useWorkspaceStore((s) => s.scrubTo);
  const startRequestJourneyLesson = useWorkspaceStore(
    (s) => s.startRequestJourneyLesson
  );
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);

  const isInsideLld =
    lldNavigation !== null &&
    getLldNavigationCurrent(lldNavigation).level === "lld";

  if (isInsideLld || isInteractiveLessonSceneId(activeSceneId)) {
    return (
      <section
        data-testid="explanation-panel"
        aria-label="Synchronized Technical Explanation"
        className="border-b border-slate-300 bg-white p-4"
      >
        {isInsideLld ? <LldContextPanel /> : <LessonPlayer />}
      </section>
    );
  }

  const phases = SHELL_BLUEPRINT_PLACEHOLDER.phases;
  const activePhase =
    phases.find(
      (p) =>
        currentTimeMs >= p.startMs &&
        (currentTimeMs < p.endMs || p.order === phases.length)
    ) ?? phases[0]!;

  return (
    <section
      data-testid="explanation-panel"
      aria-label="Synchronized Technical Explanation"
      className="border-b border-slate-300 bg-white p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          Synchronized Explanation
        </span>
        <span className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-blue-800">
          PHASE {String(activePhase.order).padStart(2, "0")} /{" "}
          {String(phases.length).padStart(2, "0")}
        </span>
      </div>

      <h2 className="mt-2 text-sm font-semibold text-slate-950">
        {activePhase.title}
      </h2>

      <p className="mt-1 font-mono text-[11px] text-slate-500">
        Focus: {activePhase.focusArea}
      </p>

      <p className="mt-2 text-xs leading-relaxed text-slate-700">
        {activePhase.summary}
      </p>

      <div className="mt-3 space-y-1">
        {phases.map((phase) => {
          const isCurrent = phase.id === activePhase.id;
          return (
            <button
              key={phase.id}
              type="button"
              onClick={() => scrubTo(phase.startMs)}
              className={`flex w-full items-center justify-between border px-2.5 py-1.5 text-left text-xs transition-colors ${
                isCurrent
                  ? "border-slate-900 bg-slate-50 font-medium text-slate-950"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
              }`}
            >
              <span className="truncate">
                <span className="mr-1.5 font-mono text-[10px] text-slate-500">
                  0{phase.order}
                </span>
                {phase.title}
              </span>
              <span className="ml-2 shrink-0 font-mono text-[10px] tabular-nums text-slate-500">
                {(phase.startMs / 1000).toFixed(0)}s
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 border-t border-slate-200 pt-2.5">
        <button
          type="button"
          data-testid="launch-request-journey-lesson"
          onClick={startRequestJourneyLesson}
          className="w-full border border-blue-700 bg-blue-50 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-blue-800 transition-colors hover:bg-blue-700 hover:text-white"
        >
          Open Lesson 01: Request Journey
        </button>
      </div>
    </section>
  );
}
