import { describe, expect, it } from "vitest";
import {
  REQUEST_JOURNEY_LESSON,
  validateLessonDefinition,
} from "@/engine/lessons";
import type {
  LessonChaosTrigger,
  LessonLiveControl,
} from "@/engine/lessons/lessonTypes";
import { LessonChaosTriggerSchema } from "@/engine/lessons/lessonSchema";
import {
  REQUEST_JOURNEY_SIM_CONFIG,
  type ChaosEvent,
  type LabInterventionSet,
  type SimulationFrameState,
} from "@/engine/simulation";
import {
  CHAOS_ACTION_TYPES,
  LAB_PARAMETER_KEYS,
} from "@/engine/simulation/labInterventions";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { computeTriggerStatus } from "@/components/lab/labDeckModel";
import {
  findChapterAt,
  lessonHasLabContent,
  resolveControlValues,
  selectActiveLabEvents,
  selectChapterExperiments,
  toDeckControl,
  toDeckInjection,
  toDeckTrigger,
} from "@/components/shell/workspaceLabDeckModel";

const SCENE = "lesson-request-journey";
const LESSON = REQUEST_JOURNEY_LESSON;
const CONTROLS = LESSON.liveControls ?? [];
const TRIGGERS = LESSON.chaosTriggers ?? [];
const EXPERIMENTS = LESSON.guidedExperiments ?? [];
const NODE_IDS = new Set(REQUEST_JOURNEY_SIM_CONFIG.nodes.map((n) => n.id));
const CONN_IDS = new Set(REQUEST_JOURNEY_SIM_CONFIG.connections.map((c) => c.id));
const CHAOS_START_MS = 2_000;

function frameAt(tMs: number, interventions?: LabInterventionSet): SimulationFrameState {
  return selectSceneSimulationFrame(SCENE, tMs, "nominal", interventions);
}

function fingerprint(frame: SimulationFrameState): string {
  return JSON.stringify({
    metrics: frame.networkMetrics,
    nodes: Object.values(frame.nodes).map((n) => n.metrics),
    events: frame.events.length,
  });
}

/** Extreme (non-default) value for a control, picked to stress the system. */
function stressValue(control: LessonLiveControl): number {
  switch (control.parameterKey) {
    case "rps":
      return control.max;
    default:
      return control.min;
  }
}

function overrideSet(control: LessonLiveControl, value: number): LabInterventionSet {
  return {
    overrides: [
      {
        parameterKey: control.parameterKey,
        value,
        ...(control.targetNodeId ? { targetNodeId: control.targetNodeId } : {}),
      },
    ],
    chaosEvents: [],
  };
}

function chaosSet(trigger: LessonChaosTrigger): LabInterventionSet {
  const event: ChaosEvent = {
    id: `${trigger.id}#1`,
    actionType: trigger.actionType,
    startMs: CHAOS_START_MS,
    durationMs: trigger.durationMs,
    ...(trigger.targetId ? { targetId: trigger.targetId } : {}),
    ...(trigger.payload ? { payload: trigger.payload } : {}),
  };
  return { overrides: [], chaosEvents: [event] };
}

const EMPTY_CONTEXT: LabInterventionSet = { overrides: [], chaosEvents: [] };
const DB_LATENCY = TRIGGERS.find((t) => t.id === "rj-db-latency") as LessonChaosTrigger;
const DB_PRESSURE: LabInterventionSet = {
  overrides: [{ parameterKey: "rps", value: 10 }],
  chaosEvents: chaosSet(DB_LATENCY).chaosEvents,
};

describe("Phase 3 — request-journey lab content", () => {
  it("lesson validates and exposes controls, triggers and experiments", () => {
    expect(() =>
      validateLessonDefinition(LESSON, {
        validComponentIds: NODE_IDS,
        validConnectionIds: CONN_IDS,
        expectedDurationMs: REQUEST_JOURNEY_SIM_CONFIG.durationMs,
      })
    ).not.toThrow();
    expect(CONTROLS.length).toBeGreaterThanOrEqual(3);
    expect(TRIGGERS.length).toBeGreaterThanOrEqual(3);
    expect(EXPERIMENTS.length).toBeGreaterThanOrEqual(3);
    expect(lessonHasLabContent(LESSON)).toBe(true);
  });

  it("uses only valid parameter keys, action types and topology ids", () => {
    for (const c of CONTROLS) {
      expect(LAB_PARAMETER_KEYS).toContain(c.parameterKey);
      if (c.targetNodeId) expect(NODE_IDS.has(c.targetNodeId)).toBe(true);
    }
    for (const t of TRIGGERS) {
      expect(CHAOS_ACTION_TYPES).toContain(t.actionType);
      if (t.targetId) {
        const ids = t.actionType === "SEVER_LINK" ? CONN_IDS : NODE_IDS;
        expect(ids.has(t.targetId)).toBe(true);
      }
    }
  });

  it("every experiment references an existing control/trigger and chapter", () => {
    const labIds = new Set([...CONTROLS, ...TRIGGERS].map((x) => x.id));
    const chapterIds = new Set(LESSON.chapters.map((c) => c.id));
    for (const e of EXPERIMENTS) {
      expect(e.highlightControlId).toBeDefined();
      expect(labIds.has(e.highlightControlId as string)).toBe(true);
      if (e.chapterId) expect(chapterIds.has(e.chapterId)).toBe(true);
    }
  });

  it.each(CONTROLS.map((c) => [c.id, c] as const))(
    "control %s changes the simulation frame vs baseline",
    (_id, control) => {
      const value = stressValue(control);
      expect(value).not.toBe(control.defaultValue);
      // Capacity knobs only bite under load: compare inside the guided
      // experiment's context (slow DB at ~10 req/s) with vs without the override.
      const context = control.parameterKey === "workerCount" ? DB_PRESSURE : EMPTY_CONTEXT;
      const t = context === EMPTY_CONTEXT ? 12_000 : 8_000;
      const baseline = frameAt(t, context);
      const withOverride = frameAt(t, {
        overrides: [...context.overrides, ...overrideSet(control, value).overrides],
        chaosEvents: context.chaosEvents,
      });
      expect(fingerprint(withOverride)).not.toBe(fingerprint(baseline));
      if (context === DB_PRESSURE) {
        expect(withOverride.networkMetrics.p95LatencyMs).toBeGreaterThan(
          baseline.networkMetrics.p95LatencyMs
        );
      }
    }
  );

  it.each(TRIGGERS.map((t) => [t.id, t] as const))(
    "trigger %s changes the simulation frame vs baseline",
    (_id, trigger) => {
      const t = CHAOS_START_MS + trigger.durationMs;
      const baseline = fingerprint(frameAt(t));
      expect(fingerprint(frameAt(t, chaosSet(trigger)))).not.toBe(baseline);
      // Before the incident starts the system is untouched.
      expect(fingerprint(frameAt(CHAOS_START_MS - 500, chaosSet(trigger)))).toBe(
        fingerprint(frameAt(CHAOS_START_MS - 500))
      );
    }
  );

  it("cooldownMs is optional, validated, and >= durationMs", () => {
    const base = { id: "x", label: "X", severity: "warning" as const, actionType: "FLUSH_CACHE" as const, durationMs: 2_000 };
    expect(LessonChaosTriggerSchema.safeParse(base).success).toBe(true);
    expect(LessonChaosTriggerSchema.safeParse({ ...base, cooldownMs: 5_000 }).success).toBe(true);
    expect(LessonChaosTriggerSchema.safeParse({ ...base, cooldownMs: 1_000 }).success).toBe(false);
    for (const t of TRIGGERS) {
      expect(t.cooldownMs).toBeDefined();
      expect(t.cooldownMs as number).toBeGreaterThan(t.durationMs);
    }
  });
});

describe("Phase 3 — workspace deck mappers", () => {
  it("maps controls and keeps trigger duration and cooldown distinct", () => {
    const control = CONTROLS[0] as LessonLiveControl;
    expect(toDeckControl(control)).toMatchObject({
      id: control.id,
      min: control.min,
      max: control.max,
      step: control.step,
      defaultValue: control.defaultValue,
    });
    const trigger = TRIGGERS[0] as LessonChaosTrigger;
    const deck = toDeckTrigger(trigger);
    expect(deck.durationMs).toBe(trigger.durationMs);
    expect(deck.cooldownMs).toBe(trigger.cooldownMs);
    expect(deck.description).toBeTruthy();
    const { cooldownMs: _c, ...noCooldown } = trigger;
    void _c;
    expect("cooldownMs" in toDeckTrigger(noCooldown)).toBe(false);
  });

  it("trigger status uses cooldownMs (not durationMs) to re-arm", () => {
    const trigger = toDeckTrigger({
      id: "rj-k",
      label: "K",
      severity: "critical",
      actionType: "KILL_NODE",
      targetId: "user-service",
      durationMs: 4_000,
      cooldownMs: 8_000,
    });
    const event: ChaosEvent = {
      id: "rj-k#1",
      actionType: "KILL_NODE",
      targetId: "user-service",
      startMs: 1_000,
      durationMs: 4_000,
    };
    const injections = [toDeckInjection(event)];
    expect(injections[0]).toEqual({ id: "rj-k#1", atMs: 1_000, durationMs: 4_000 });
    expect(computeTriggerStatus(trigger, injections, 3_000).state).toBe("active");
    const cooling = computeTriggerStatus(trigger, injections, 6_000);
    expect(cooling.state).toBe("cooldown");
    expect(cooling.remainingMs).toBe(3_000);
    expect(computeTriggerStatus(trigger, injections, 9_000).state).toBe("ready");
  });

  it("resolves values from overrides, falling back to defaults", () => {
    const [a, b] = CONTROLS as [LessonLiveControl, LessonLiveControl];
    const values = resolveControlValues(CONTROLS, {
      [a.id]: { parameterKey: a.parameterKey, value: a.max },
    });
    expect(values[a.id]).toBe(a.max);
    expect(values[b.id]).toBe(b.defaultValue);
  });

  it("scopes experiments to the chapter containing the sim time", () => {
    const chapters = LESSON.chapters;
    expect(findChapterAt(chapters, 0)?.id).toBe(chapters[0]?.id);
    expect(findChapterAt(chapters, 13_000)?.id).toBe("ch-07-cache");
    expect(findChapterAt(chapters, 99_999)?.id).toBe(chapters[chapters.length - 1]?.id);
    expect(findChapterAt([], 0)).toBeNull();
    const scoped = selectChapterExperiments(EXPERIMENTS, "ch-07-cache");
    expect(scoped.some((e) => e.chapterId === "ch-07-cache")).toBe(true);
    expect(scoped.every((e) => !e.chapterId || e.chapterId === "ch-07-cache")).toBe(true);
    // Chapter-agnostic experiments are always shown.
    const unscoped = EXPERIMENTS.filter((e) => !e.chapterId);
    expect(unscoped.length).toBeGreaterThan(0);
    for (const e of unscoped) expect(scoped).toContain(e);
  });

  it("lists only events whose window contains the current sim time", () => {
    const events: ChaosEvent[] = [
      { id: "rj-flush-cache#1", actionType: "FLUSH_CACHE", startMs: 1_000, durationMs: 4_000 },
      { id: "rj-traffic-spike#1", actionType: "SPIKE_TRAFFIC", startMs: 6_000, durationMs: 3_000 },
    ];
    const at2 = selectActiveLabEvents(events, TRIGGERS, 2_000);
    expect(at2).toHaveLength(1);
    expect(at2[0]).toMatchObject({ id: "rj-flush-cache#1", remainingMs: 3_000, label: "Flush cache" });
    expect(selectActiveLabEvents(events, TRIGGERS, 5_500)).toHaveLength(0);
    expect(selectActiveLabEvents(events, TRIGGERS, 500)).toHaveLength(0);
    expect(selectActiveLabEvents(events, TRIGGERS, 7_000)[0]?.id).toBe("rj-traffic-spike#1");
  });

  it("reports no lab content for lessons without controls or triggers", () => {
    expect(lessonHasLabContent(null)).toBe(false);
    expect(lessonHasLabContent({ liveControls: [], chaosTriggers: [] })).toBe(false);
  });
});
