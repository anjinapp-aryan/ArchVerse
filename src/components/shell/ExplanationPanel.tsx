"use client";

import React, { useMemo } from "react";
import { resolveComponentLearningEntry } from "@/engine/lessons";
import { resolveLldBlueprintForHldComponent } from "@/engine/lld/lldCatalog";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";
import {
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { LldContextPanel } from "../lld/LldContextPanel";
import { LearningJourneyBar } from "./LearningJourneyBar";
import { LessonPlayer } from "./LessonPlayer";
import { StructuredLearningGuide } from "./StructuredLearningGuide";

const PHASE_DEFAULT_COMPONENT: Readonly<Record<number, string>> = {
  1: "api-gateway",
  2: "load-balancer",
  3: "cache-cluster",
  4: "database-node",
};

export function ExplanationPanel() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  const selectedTarget = useWorkspaceStore((s) => s.selectedTarget);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);
  const scrubTo = useWorkspaceStore((s) => s.scrubTo);
  const startRequestJourneyLesson = useWorkspaceStore(
    (s) => s.startRequestJourneyLesson
  );
  const enterLldForHldComponent = useWorkspaceStore(
    (s) => s.enterLldForHldComponent
  );
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);

  const isInsideLld =
    lldNavigation !== null &&
    getLldNavigationCurrent(lldNavigation).level === "lld";

  const phases = SHELL_BLUEPRINT_PLACEHOLDER.phases;
  const activePhase =
    phases.find(
      (p) =>
        currentTimeMs >= p.startMs &&
        (currentTimeMs < p.endMs || p.order === phases.length)
    ) ?? phases[0]!;

  const selectedPrimitive = useMemo(() => {
    if (selectedTarget?.kind !== "primitive") {
      return null;
    }
    return (
      inspectionCatalog?.primitives.find((p) => p.id === selectedTarget.id) ??
      null
    );
  }, [inspectionCatalog, selectedTarget]);

  const phaseComponentId =
    selectedPrimitive?.id ??
    PHASE_DEFAULT_COMPONENT[activePhase.order] ??
    "api-gateway";

  const learningEntry = useMemo(
    () =>
      resolveComponentLearningEntry({
        primitiveType: selectedPrimitive?.type,
        componentId: phaseComponentId,
      }),
    [selectedPrimitive?.type, phaseComponentId]
  );

  const lldResolution = useMemo(() => {
    if (activeSceneId !== "demo-distributed-web-platform") {
      return null;
    }
    return resolveLldBlueprintForHldComponent(
      phaseComponentId,
      selectedPrimitive?.type
    );
  }, [activeSceneId, phaseComponentId, selectedPrimitive?.type]);

  if (isInsideLld || isInteractiveLessonSceneId(activeSceneId)) {
    return (
      <section
        data-testid="explanation-panel"
        aria-label="Synchronized Technical Explanation"
        className="space-y-2.5 border-b border-[var(--rule)] bg-[var(--paper)] p-3.5"
      >
        <LearningJourneyBar />
        {isInsideLld ? <LldContextPanel /> : <LessonPlayer />}
      </section>
    );
  }

  return (
    <section
      data-testid="explanation-panel"
      aria-label="Synchronized Technical Explanation"
      className="space-y-3 border-b border-[var(--rule)] bg-[var(--paper)] p-3.5"
    >
      <LearningJourneyBar />
      {/* Datasheet Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <span className="atlas-phase-num text-[38px] text-[var(--ink)]">
            0{activePhase.order}
          </span>
          <div className="min-w-0">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
              Synchronized Explanation
            </span>
            <h2 className="atlas-serif-title text-[21px] leading-tight text-[var(--ink)]">
              {activePhase.title}
            </h2>
          </div>
        </div>
        <span className="shrink-0 border border-[var(--flow-sync)] bg-[#0f2547] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#7dc0ff]">
          PHASE {String(activePhase.order).padStart(2, "0")} /{" "}
          {String(phases.length).padStart(2, "0")}
        </span>
      </div>

      <p className="font-mono text-[11px] text-[var(--ink-3)]">
        Focus: {activePhase.focusArea}
      </p>

      <p
        data-testid="shell-phase-summary"
        className="border-l-2 border-[var(--ink)] pl-2.5 text-[13.5px] leading-[1.55] text-[var(--ink)]"
      >
        {activePhase.summary}
      </p>

      <div className="space-y-1">
        {phases.map((phase) => {
          const isCurrent = phase.id === activePhase.id;
          return (
            <button
              key={phase.id}
              type="button"
              onClick={() => scrubTo(phase.startMs)}
              className={`flex w-full items-center justify-between border px-2 py-1 text-left text-[11.5px] transition-colors ${
                isCurrent
                  ? "border-[var(--ink)] bg-[var(--desk)] font-semibold text-[var(--ink)]"
                  : "border-[var(--rule-soft)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--rule)] hover:text-[var(--ink)]"
              }`}
            >
              <span className="truncate">
                <span className="mr-1.5 font-mono text-[11px] text-[var(--ink-3)]">
                  0{phase.order}
                </span>
                {phase.title}
              </span>
              <span className="ml-2 shrink-0 font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
                {(phase.startMs / 1000).toFixed(0)}s
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        data-testid="launch-request-journey-lesson"
        onClick={startRequestJourneyLesson}
        className="w-full border border-[var(--flow-sync)] bg-[#0f2547] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#7dc0ff] transition-colors hover:bg-[var(--flow-sync)] hover:text-white"
      >
        Open Lesson 01: Request Journey
      </button>

      {/* Synchronized A-J Component Atlas Guide */}
      <StructuredLearningGuide
        entry={learningEntry}
        activeScenario={activeScenario}
        overrideTitle={selectedPrimitive?.displayName}
        overrideLldResolution={lldResolution}
        onDrillToLld={() =>
          enterLldForHldComponent(phaseComponentId, selectedPrimitive?.type)
        }
      />
    </section>
  );
}
