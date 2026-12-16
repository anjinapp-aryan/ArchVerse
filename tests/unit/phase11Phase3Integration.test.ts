import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REQUEST_JOURNEY_LESSON } from "@/engine/lessons";
import type {
  LessonChaosTrigger,
  LessonLiveControl,
} from "@/engine/lessons/lessonTypes";
import { EMPTY_LAB_INTERVENTIONS } from "@/engine/simulation/labInterventions";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

/**
 * Phase 11 / Phase 3 integration: store-level lab state -> derived
 * interventions -> simulation runtime frames, plus viewport-mode isolation.
 */

const SCENE = "lesson-request-journey" as const;
const PRESET = "nominal" as const;
const CHAOS_AT_MS = 6_000;
const PROBE_AFTER_MS = 14_000;

// Prefer the lesson's own controls (Agent B); fall back to valid literals that
// target ids from lessonTopologies.ts so the test stays meaningful either way.
const FALLBACK_RPS_CONTROL: LessonLiveControl = {
  id: "e2e-rps",
  label: "Request rate",
  unit: "req/s",
  min: 1,
  max: 20,
  step: 1,
  defaultValue: 2,
  parameterKey: "rps",
};
const FALLBACK_KILL_TRIGGER: LessonChaosTrigger = {
  id: "e2e-kill-user-service",
  label: "Kill user service",
  severity: "critical",
  actionType: "KILL_NODE",
  targetId: "user-service",
  durationMs: 4_000,
};

function pickControl(): LessonLiveControl {
  const controls = REQUEST_JOURNEY_LESSON.liveControls ?? [];
  return (
    controls.find((c) => c.parameterKey === "rps") ??
    controls.find((c) => (c.max ?? 0) > (c.min ?? 0)) ??
    FALLBACK_RPS_CONTROL
  );
}

function pickTrigger(): LessonChaosTrigger {
  const triggers = REQUEST_JOURNEY_LESSON.chaosTriggers ?? [];
  return (
    triggers.find((t) => t.actionType === "KILL_NODE") ??
    triggers[0] ??
    FALLBACK_KILL_TRIGGER
  );
}

/** A value inside [min,max] that differs from the default. */
function nonDefaultValue(control: LessonLiveControl): number {
  return control.defaultValue === control.max ? control.min : control.max;
}

// `cacheHitFromSnapshot` is cache-path metadata, not simulation state.
function stripCacheMeta(frame: ReturnType<typeof selectSceneSimulationFrame>) {
  const { cacheHitFromSnapshot: _meta, ...rest } = frame;
  void _meta;
  return rest;
}
const baselineAt = (t: number) =>
  stripCacheMeta(selectSceneSimulationFrame(SCENE, t, PRESET));
const frameAt = (t: number) =>
  stripCacheMeta(
    selectSceneSimulationFrame(
      SCENE,
      t,
      PRESET,
      useWorkspaceStore.getState().labInterventions
    )
  );

describe("Phase 11 Phase 3 — store/runtime integration", () => {
  beforeEach(() => {
    const store = useWorkspaceStore.getState();
    if (store.activeSceneId !== SCENE) store.setActiveSceneId(SCENE);
    store.resetLab();
    useWorkspaceStore.setState({
      currentTimeMs: 0,
      isPlaying: false,
      selectedTarget: null,
      viewportMode: "3d",
      highlightedControlId: null,
    });
  });

  afterEach(() => {
    useWorkspaceStore.getState().resetLab();
    useWorkspaceStore.setState({ viewportMode: "3d" });
  });

  it("setViewportMode / toggleViewportMode update state", () => {
    const store = useWorkspaceStore.getState();
    store.setViewportMode("2d");
    expect(useWorkspaceStore.getState().viewportMode).toBe("2d");
    useWorkspaceStore.getState().toggleViewportMode();
    expect(useWorkspaceStore.getState().viewportMode).toBe("3d");
    useWorkspaceStore.getState().toggleViewportMode();
    expect(useWorkspaceStore.getState().viewportMode).toBe("2d");
  });

  it("viewport mode changes never touch selection, clock or lab interventions", () => {
    const target = { kind: "primitive" as const, id: "user-service" };
    useWorkspaceStore.getState().setSelectedTarget(target);
    useWorkspaceStore.getState().setLiveControlValue(pickControl(), nonDefaultValue(pickControl()));
    useWorkspaceStore.setState({ currentTimeMs: 4_200 });
    const before = useWorkspaceStore.getState();

    useWorkspaceStore.getState().setViewportMode("2d");
    useWorkspaceStore.getState().toggleViewportMode();
    useWorkspaceStore.getState().toggleViewportMode();

    const after = useWorkspaceStore.getState();
    expect(after.viewportMode).toBe("2d");
    expect(after.selectedTarget).toEqual(target);
    expect(after.selectedTarget).toBe(before.selectedTarget);
    expect(after.currentTimeMs).toBe(4_200);
    expect(after.labInterventions).toBe(before.labInterventions);
  });

  it("baseline store state yields the EMPTY_LAB_INTERVENTIONS reference and baseline frames", () => {
    const s = useWorkspaceStore.getState();
    expect(s.labInterventions).toBe(EMPTY_LAB_INTERVENTIONS);
    expect(frameAt(PROBE_AFTER_MS)).toEqual(baselineAt(PROBE_AFTER_MS));
  });

  it("a live control override changes the frame; resetting to default restores baseline", () => {
    const control = pickControl();
    useWorkspaceStore.getState().setLiveControlValue(control, nonDefaultValue(control));
    const s = useWorkspaceStore.getState();
    expect(s.labInterventions).not.toBe(EMPTY_LAB_INTERVENTIONS);
    expect(s.labInterventions.overrides).toHaveLength(1);
    expect(frameAt(PROBE_AFTER_MS)).not.toEqual(baselineAt(PROBE_AFTER_MS));

    useWorkspaceStore.getState().setLiveControlValue(control, control.defaultValue);
    expect(useWorkspaceStore.getState().labInterventions).toBe(EMPTY_LAB_INTERVENTIONS);
    expect(frameAt(PROBE_AFTER_MS)).toEqual(baselineAt(PROBE_AFTER_MS));
  });

  it("triggerChaos stamps startMs from the clock; frames before startMs equal baseline, after differ", () => {
    const trigger = pickTrigger();
    useWorkspaceStore.setState({ currentTimeMs: CHAOS_AT_MS + 0.4 });
    useWorkspaceStore.getState().triggerChaos(trigger);
    const s = useWorkspaceStore.getState();
    expect(s.activeChaosEvents).toHaveLength(1);
    expect(s.activeChaosEvents[0]?.id).toBe(`${trigger.id}#1`);
    expect(s.activeChaosEvents[0]?.startMs).toBe(CHAOS_AT_MS);

    // Seeking before the incident shows the pre-incident system.
    for (const t of [0, 2_000, CHAOS_AT_MS - 500]) {
      expect(frameAt(t)).toEqual(baselineAt(t));
    }
    // Inside / after the incident window the frame diverges.
    const probe = Math.min(
      CHAOS_AT_MS + trigger.durationMs,
      REQUEST_JOURNEY_LESSON.durationMs
    );
    expect(frameAt(probe)).not.toEqual(baselineAt(probe));
  });

  it("resetLab restores the EMPTY_LAB_INTERVENTIONS reference and a baseline-equal frame", () => {
    const control = pickControl();
    useWorkspaceStore.setState({ currentTimeMs: CHAOS_AT_MS });
    useWorkspaceStore.getState().setLiveControlValue(control, nonDefaultValue(control));
    useWorkspaceStore.getState().triggerChaos(pickTrigger());
    expect(frameAt(PROBE_AFTER_MS)).not.toEqual(baselineAt(PROBE_AFTER_MS));

    useWorkspaceStore.getState().resetLab();
    const s = useWorkspaceStore.getState();
    expect(s.labInterventions).toBe(EMPTY_LAB_INTERVENTIONS);
    expect(s.activeChaosEvents).toHaveLength(0);
    expect(Object.keys(s.activeOverrides)).toHaveLength(0);
    expect(frameAt(PROBE_AFTER_MS)).toEqual(baselineAt(PROBE_AFTER_MS));
  });

  it("identical intervention sequences produce identical frames (deterministic)", () => {
    const control = pickControl();
    const apply = () => {
      useWorkspaceStore.getState().resetLab();
      useWorkspaceStore.setState({ currentTimeMs: CHAOS_AT_MS });
      useWorkspaceStore.getState().setLiveControlValue(control, nonDefaultValue(control));
      useWorkspaceStore.getState().triggerChaos(pickTrigger());
      return frameAt(PROBE_AFTER_MS);
    };
    expect(apply()).toEqual(apply());
  });

  it("changing the active scene clears all lab state", () => {
    useWorkspaceStore.setState({ currentTimeMs: CHAOS_AT_MS });
    useWorkspaceStore.getState().setLiveControlValue(pickControl(), nonDefaultValue(pickControl()));
    useWorkspaceStore.getState().triggerChaos(pickTrigger());
    useWorkspaceStore.getState().setHighlightedControlId(pickControl().id);

    useWorkspaceStore.getState().setActiveSceneId("demo-server-rack");
    const s = useWorkspaceStore.getState();
    expect(s.activeSceneId).toBe("demo-server-rack");
    expect(s.activeChaosEvents).toHaveLength(0);
    expect(Object.keys(s.activeOverrides)).toHaveLength(0);
    expect(s.labInterventions).toBe(EMPTY_LAB_INTERVENTIONS);
    expect(s.highlightedControlId).toBeNull();

    useWorkspaceStore.getState().setActiveSceneId(SCENE);
  });

  it("lesson lab content (when present) references valid controls for its guided experiments", () => {
    const controls = REQUEST_JOURNEY_LESSON.liveControls ?? [];
    const triggers = REQUEST_JOURNEY_LESSON.chaosTriggers ?? [];
    const ids = new Set([...controls.map((c) => c.id), ...triggers.map((t) => t.id)]);
    for (const exp of REQUEST_JOURNEY_LESSON.guidedExperiments ?? []) {
      if (exp.highlightControlId) expect(ids.has(exp.highlightControlId)).toBe(true);
    }
    for (const c of controls) {
      expect(c.min).toBeLessThanOrEqual(c.defaultValue);
      expect(c.defaultValue).toBeLessThanOrEqual(c.max);
    }
  });
});
