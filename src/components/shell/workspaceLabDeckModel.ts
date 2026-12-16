/**
 * Pure mappers between lesson lab content / workspace lab state and the
 * reusable LabControlDeck view model. No React, no store, no DOM.
 */
import type {
  LessonChaosTrigger,
  LessonChapter,
  LessonDefinition,
  LessonGuidedExperiment,
  LessonLiveControl,
} from "@/engine/lessons/lessonTypes";
import type {
  ChaosEvent,
  ParameterOverride,
} from "@/engine/simulation/labInterventions";
import type {
  DeckControl,
  DeckInjection,
  DeckTrigger,
} from "@/components/lab/labDeckModel";

/** True when the lesson exposes anything for the Poke & Break deck. */
export function lessonHasLabContent(
  lesson: Pick<LessonDefinition, "liveControls" | "chaosTriggers"> | null | undefined
): boolean {
  if (!lesson) return false;
  return (
    (lesson.liveControls?.length ?? 0) > 0 ||
    (lesson.chaosTriggers?.length ?? 0) > 0
  );
}

export function toDeckControl(control: LessonLiveControl): DeckControl {
  return {
    id: control.id,
    label: control.label,
    unit: control.unit,
    min: control.min,
    max: control.max,
    step: control.step,
    defaultValue: control.defaultValue,
  };
}

function describeTrigger(trigger: LessonChaosTrigger): string {
  const seconds = `${trigger.durationMs / 1000}s`;
  const target = trigger.targetId ? ` ${trigger.targetId}` : "";
  switch (trigger.actionType) {
    case "KILL_NODE":
      return `Takes${target} offline for ${seconds}`;
    case "INJECT_LATENCY":
      return `Slows${target} ${trigger.payload?.latencyMultiplier ?? 5}x for ${seconds}`;
    case "SEVER_LINK":
      return `Severs link${target} for ${seconds}`;
    case "FLUSH_CACHE":
      return `Empties the cache; it re-warms over ${seconds}`;
    case "SPIKE_TRAFFIC":
      return `Multiplies arrivals ${trigger.payload?.multiplier ?? 5}x for ${seconds}`;
  }
}

/** durationMs (incident length) and cooldownMs (re-arm delay) stay distinct. */
export function toDeckTrigger(trigger: LessonChaosTrigger): DeckTrigger {
  return {
    id: trigger.id,
    label: trigger.label,
    severity: trigger.severity,
    durationMs: trigger.durationMs,
    ...(trigger.cooldownMs !== undefined ? { cooldownMs: trigger.cooldownMs } : {}),
    description: describeTrigger(trigger),
  };
}

export function toDeckInjection(event: ChaosEvent): DeckInjection {
  return { id: event.id, atMs: event.startMs, durationMs: event.durationMs };
}

export function resolveControlValues(
  controls: readonly LessonLiveControl[],
  overrides: Readonly<Record<string, ParameterOverride>>
): Record<string, number> {
  const values: Record<string, number> = {};
  for (const control of controls) {
    values[control.id] = overrides[control.id]?.value ?? control.defaultValue;
  }
  return values;
}

/** Chapter whose [startMs, endMs) window contains tMs; clamps to first/last. */
export function findChapterAt(
  chapters: readonly LessonChapter[],
  tMs: number
): LessonChapter | null {
  if (chapters.length === 0) return null;
  for (const chapter of chapters) {
    if (tMs >= chapter.startMs && tMs < chapter.endMs) return chapter;
  }
  const first = chapters[0] as LessonChapter;
  const last = chapters[chapters.length - 1] as LessonChapter;
  return tMs < first.startMs ? first : last;
}

/** Experiments for the chapter, plus chapter-agnostic ones (no chapterId). */
export function selectChapterExperiments(
  experiments: readonly LessonGuidedExperiment[],
  chapterId: string | null
): LessonGuidedExperiment[] {
  return experiments.filter(
    (experiment) => !experiment.chapterId || experiment.chapterId === chapterId
  );
}

export interface ActiveLabEvent {
  readonly id: string;
  readonly label: string;
  readonly remainingMs: number;
}

/** Events whose [startMs, startMs + durationMs) window contains nowMs (sim time). */
export function selectActiveLabEvents(
  events: readonly ChaosEvent[],
  triggers: readonly LessonChaosTrigger[],
  nowMs: number
): ActiveLabEvent[] {
  const labels = new Map(triggers.map((t) => [t.id, t.label] as const));
  const active: ActiveLabEvent[] = [];
  for (const event of events) {
    const endMs = event.startMs + event.durationMs;
    if (nowMs < event.startMs || nowMs >= endMs) continue;
    const triggerId = event.id.split("#")[0] ?? event.id;
    active.push({
      id: event.id,
      label: labels.get(triggerId) ?? event.actionType,
      remainingMs: endMs - nowMs,
    });
  }
  return active;
}
