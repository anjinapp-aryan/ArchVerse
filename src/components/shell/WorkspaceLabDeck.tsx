"use client";

import React, { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { LabControlDeck } from "@/components/lab/LabControlDeck";
import { COMPACT_MEDIA_QUERY, resolveCompact } from "@/components/lab/labDeckModel";
import { GuidedExperimentCards } from "@/components/lab/GuidedExperimentCards";
import {
  getActiveLessonDefinition,
  isInteractiveLessonSceneId,
  selectIsLldActive,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import {
  findChapterAt,
  lessonHasLabContent,
  resolveControlValues,
  selectActiveLabEvents,
  selectChapterExperiments,
  toDeckControl,
  toDeckInjection,
  toDeckTrigger,
} from "./workspaceLabDeckModel";

/** Countdown granularity: the deck re-renders at most every 100ms of sim time. */
const NOW_QUANTUM_MS = 100;

function subscribeShortViewport(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia(COMPACT_MEDIA_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
function getShortViewportSnapshot(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(COMPACT_MEDIA_QUERY).matches;
}
function getShortViewportServerSnapshot(): boolean {
  return false;
}

/**
 * Poke & Break deck for the 3D/2D workspace. Binds the active lesson's
 * liveControls / chaosTriggers / guidedExperiments to the workspace store's
 * lab state. Countdowns use simulation time (currentTimeMs), not wall clock.
 */
export function WorkspaceLabDeck() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const isLldActive = useWorkspaceStore(selectIsLldActive);
  const activeOverrides = useWorkspaceStore((s) => s.activeOverrides);
  const activeChaosEvents = useWorkspaceStore((s) => s.activeChaosEvents);
  const highlightedControlId = useWorkspaceStore((s) => s.highlightedControlId);
  // While playing, quantize to cap re-renders at ~10/s; round UP so an event
  // stamped at the exact clock (triggerChaos) is never "in the future" for the
  // deck. While paused the clock is static, so use the exact time.
  const nowMs = useWorkspaceStore((s) =>
    s.isPlaying
      ? Math.ceil(s.currentTimeMs / NOW_QUANTUM_MS) * NOW_QUANTUM_MS
      : Math.ceil(s.currentTimeMs) // triggerChaos stamps Math.round(t) <= ceil(t)
  );
  const setLiveControlValue = useWorkspaceStore((s) => s.setLiveControlValue);
  const triggerChaos = useWorkspaceStore((s) => s.triggerChaos);
  const resetLab = useWorkspaceStore((s) => s.resetLab);
  const setHighlightedControlId = useWorkspaceStore(
    (s) => s.setHighlightedControlId
  );
  // Auto-compact on short viewports; once the learner toggles, their choice wins.
  const autoCompact = useSyncExternalStore(
    subscribeShortViewport,
    getShortViewportSnapshot,
    getShortViewportServerSnapshot
  );
  const [userCollapsed, setUserCollapsed] = useState<boolean | null>(null);
  const collapsed = resolveCompact(userCollapsed, autoCompact);

  const lesson = useMemo(
    () =>
      activeSceneId && isInteractiveLessonSceneId(activeSceneId)
        ? getActiveLessonDefinition(activeSceneId)
        : null,
    [activeSceneId]
  );
  const liveControls = useMemo(() => lesson?.liveControls ?? [], [lesson]);
  const chaosTriggers = useMemo(() => lesson?.chaosTriggers ?? [], [lesson]);
  const guidedExperiments = useMemo(
    () => lesson?.guidedExperiments ?? [],
    [lesson]
  );

  const deckControls = useMemo(() => liveControls.map(toDeckControl), [liveControls]);
  const deckTriggers = useMemo(() => chaosTriggers.map(toDeckTrigger), [chaosTriggers]);
  const injections = useMemo(
    () => activeChaosEvents.map(toDeckInjection),
    [activeChaosEvents]
  );
  const values = useMemo(
    () => resolveControlValues(liveControls, activeOverrides),
    [liveControls, activeOverrides]
  );

  const chapterId = useMemo(
    () => (lesson ? findChapterAt(lesson.chapters, nowMs)?.id ?? null : null),
    [lesson, nowMs]
  );
  const chapterExperiments = useMemo(
    () => selectChapterExperiments(guidedExperiments, chapterId),
    [guidedExperiments, chapterId]
  );
  const activeEvents = useMemo(
    () => selectActiveLabEvents(activeChaosEvents, chaosTriggers, nowMs),
    [activeChaosEvents, chaosTriggers, nowMs]
  );
  const activeExperimentId = useMemo(
    () =>
      highlightedControlId
        ? chapterExperiments.find((e) => e.highlightControlId === highlightedControlId)
            ?.id ?? null
        : null,
    [chapterExperiments, highlightedControlId]
  );

  const handleChange = useCallback(
    (id: string, value: number) => {
      const control = liveControls.find((c) => c.id === id);
      if (control) setLiveControlValue(control, value);
    },
    [liveControls, setLiveControlValue]
  );
  const handleTrigger = useCallback(
    (id: string) => {
      const trigger = chaosTriggers.find((t) => t.id === id);
      if (trigger) triggerChaos(trigger);
    },
    [chaosTriggers, triggerChaos]
  );
  const handleSelectExperiment = useCallback(
    (id: string) => {
      const experiment = guidedExperiments.find((e) => e.id === id);
      if (!experiment) return;
      const target = experiment.highlightControlId ?? null;
      setHighlightedControlId(target === highlightedControlId ? null : target);
    },
    [guidedExperiments, highlightedControlId, setHighlightedControlId]
  );
  const toggleCollapsed = useCallback(
    () => setUserCollapsed(!resolveCompact(userCollapsed, autoCompact)),
    [userCollapsed, autoCompact]
  );

  if (isLldActive || !lessonHasLabContent(lesson)) {
    return null;
  }

  return (
    <section
      data-testid="workspace-lab-deck"
      aria-label="Lesson lab controls"
      data-collapsed={collapsed ? "true" : "false"}
      className="min-w-0 shrink-0 border-t border-[var(--rule)] bg-[var(--desk)] p-2 lg:max-h-[30vh] lg:overflow-y-auto lg:scroll-pt-[4.5rem]"
    >
      <LabControlDeck
        controls={deckControls}
        values={values}
        onChange={handleChange}
        triggers={deckTriggers}
        injections={injections}
        nowMs={nowMs}
        onTrigger={handleTrigger}
        onReset={resetLab}
        highlightedControlId={highlightedControlId}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
      />
      {collapsed ? null : (
        <div className="mt-2 grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
          {chapterExperiments.length > 0 ? (
            <GuidedExperimentCards
              experiments={chapterExperiments}
              activeExperimentId={activeExperimentId}
              onSelect={handleSelectExperiment}
            />
          ) : (
            <div />
          )}
          <section aria-label="Active incidents" className="min-w-0">
            <h3 className="lab-deck-group-title" style={{ margin: 0 }}>
              Active incidents
            </h3>
            {activeEvents.length === 0 ? (
              <p className="mt-1 text-[12px] text-[var(--ink-2)]">None at this point in the timeline.</p>
            ) : (
              <ul className="mt-1 grid gap-1">
                {activeEvents.map((event) => (
                  <li
                    key={event.id}
                    data-testid={`lab-active-event-${event.id}`}
                    className="flex items-center justify-between gap-2 border border-[var(--rule-soft)] bg-[var(--paper)] px-2 py-1 text-[12px]"
                  >
                    <span className="min-w-0 truncate text-[var(--ink)]">{event.label}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--ink-2)]">
                      {(event.remainingMs / 1000).toFixed(1)}s left
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
