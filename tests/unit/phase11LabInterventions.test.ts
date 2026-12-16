import { beforeEach, describe, expect, it } from "vitest";
import {
  applyLabInterventions,
  computeTelemetrySeries,
  getRequestJourneyScenario,
  REQUEST_JOURNEY_SIM_CONFIG,
  SimulationEngine,
  type ChaosEvent,
  type LabInterventionSet,
  type ParameterOverride,
  type SimulationFrameState,
} from "@/engine/simulation";
import {
  REQUEST_JOURNEY_LESSON,
  validateLessonDefinition,
} from "@/engine/lessons";
import {
  useWorkspaceStore,
  VIEWPORT_MODE_STORAGE_KEY,
} from "@/state/useWorkspaceStore";

const END_MS = REQUEST_JOURNEY_SIM_CONFIG.durationMs;

function run(
  interventions: LabInterventionSet | undefined,
  timeMs = END_MS
): SimulationFrameState {
  const { scenario, config } = applyLabInterventions(
    getRequestJourneyScenario("nominal"),
    REQUEST_JOURNEY_SIM_CONFIG,
    interventions
  );
  return new SimulationEngine().evaluateUncachedAt(timeMs, scenario, config);
}

const lab = (
  overrides: readonly ParameterOverride[] = [],
  chaosEvents: readonly ChaosEvent[] = []
): LabInterventionSet => ({ overrides, chaosEvents });

const count = (
  frame: SimulationFrameState,
  predicate: (e: SimulationFrameState["events"][number]) => boolean
) => frame.events.filter(predicate).length;

const inWindow = (t: number, start: number, end: number) => t >= start && t < end;

describe("Phase 11 lab interventions — engine determinism", () => {
  it("empty intervention set reproduces the baseline frame exactly", () => {
    expect(run(lab())).toEqual(run(undefined));
  });

  it("identical interventions produce identical frames", () => {
    const set = lab(
      [{ parameterKey: "rps", value: 6 }],
      [{ id: "k", actionType: "KILL_NODE", targetId: "user-service", startMs: 6_000, durationMs: 4_000 }]
    );
    expect(run(set)).toEqual(run(set));
  });

  it("KILL_NODE takes the node offline only inside its window and drops requests", () => {
    const set = lab([], [
      { id: "kill", actionType: "KILL_NODE", targetId: "user-service", startMs: 6_000, durationMs: 4_000 },
    ]);
    expect(run(set, 5_000).nodes["user-service"]?.metrics.health).toBe("healthy");
    expect(run(set, 8_000).nodes["user-service"]?.metrics.health).toBe("offline");
    expect(run(set, 11_000).nodes["user-service"]?.metrics.health).toBe("healthy");

    const killed = run(set);
    const baseline = run(undefined);
    const drops = (f: SimulationFrameState) =>
      count(f, (e) => e.type === "REQUEST_DROPPED" && e.nodeId === "user-service");
    expect(drops(killed)).toBeGreaterThan(drops(baseline));
    // Before the incident the two timelines are identical.
    expect(run(set, 5_900).events).toEqual(run(undefined, 5_900).events);
  });

  it("FLUSH_CACHE drops the cache hit ratio during re-warm", () => {
    const set = lab([], [{ id: "flush", actionType: "FLUSH_CACHE", startMs: 8_000, durationMs: 6_000 }]);
    const hits = (f: SimulationFrameState) =>
      count(f, (e) => e.type === "CACHE_HIT" && inWindow(e.timestampMs, 8_000, 11_000));
    expect(hits(run(set))).toBeLessThan(hits(run(undefined)));
  });

  it("SPIKE_TRAFFIC multiplies arrivals inside its window only", () => {
    const set = lab([], [
      { id: "spike", actionType: "SPIKE_TRAFFIC", startMs: 8_000, durationMs: 4_000, payload: { multiplier: 5 } },
    ]);
    const arrivals = (f: SimulationFrameState, s: number, e: number) =>
      count(f, (ev) => ev.type === "REQUEST_RECEIVED" && ev.nodeId === "client-cluster" && inWindow(ev.timestampMs, s, e));
    const spiked = run(set);
    const baseline = run(undefined);
    expect(arrivals(spiked, 8_000, 12_000)).toBeGreaterThanOrEqual(3 * arrivals(baseline, 8_000, 12_000));
    expect(arrivals(spiked, 0, 8_000)).toBe(arrivals(baseline, 0, 8_000));
  });

  it("SEVER_LINK drops forward hops with reason link-severed", () => {
    const set = lab([], [
      { id: "cut", actionType: "SEVER_LINK", targetId: "conn-gateway-lb", startMs: 5_000, durationMs: 5_000 },
    ]);
    const severed = count(run(set), (e) => e.type === "REQUEST_DROPPED" && e.reason === "link-severed");
    expect(severed).toBeGreaterThan(0);
  });

  it("INJECT_LATENCY degrades the target node", () => {
    const set = lab([], [
      { id: "lat", actionType: "INJECT_LATENCY", targetId: "database-node", startMs: 4_000, durationMs: 8_000, payload: { latencyMultiplier: 6 } },
    ]);
    expect(run(set, 6_000).nodes["database-node"]?.metrics.health).toBe("degraded");
  });
});

describe("Phase 11 lab interventions — parameter overrides", () => {
  it("rps override changes the arrival rate", () => {
    const arrivals = (f: SimulationFrameState) =>
      count(f, (e) => e.type === "REQUEST_RECEIVED" && e.nodeId === "client-cluster");
    expect(arrivals(run(lab([{ parameterKey: "rps", value: 8 }])))).toBeGreaterThan(arrivals(run(undefined)));
  });

  it("cache sliders at reference values keep the base hit rate; low TTL lowers it", () => {
    const base = applyLabInterventions(getRequestJourneyScenario("nominal"), REQUEST_JOURNEY_SIM_CONFIG, lab([{ parameterKey: "cacheTtlMs", value: 60_000 }]));
    expect(base.config.cacheHitRate).toBeCloseTo(REQUEST_JOURNEY_SIM_CONFIG.cacheHitRate, 6);
    const low = applyLabInterventions(getRequestJourneyScenario("nominal"), REQUEST_JOURNEY_SIM_CONFIG, lab([{ parameterKey: "cacheTtlMs", value: 5_000 }]));
    expect(low.config.cacheHitRate).toBeLessThan(base.config.cacheHitRate);
  });

  it("scenario configOverrides are folded once, not re-applied over sliders", () => {
    const spike = getRequestJourneyScenario("traffic-spike");
    const { scenario, config } = applyLabInterventions(spike, REQUEST_JOURNEY_SIM_CONFIG, lab([{ parameterKey: "rps", value: 2 }]));
    expect(scenario.configOverrides).toBeUndefined();
    expect(config.arrivalIntervalMs).toBe(500);
  });

  it("workerCount override sets node concurrency", () => {
    const { config } = applyLabInterventions(getRequestJourneyScenario("nominal"), REQUEST_JOURNEY_SIM_CONFIG, lab([{ parameterKey: "workerCount", targetNodeId: "worker-pool", value: 12 }]));
    expect(config.nodes.find((n) => n.id === "worker-pool")?.maxConcurrency).toBe(12);
  });

  it("timeoutMs converts slow responses into timeout drops", () => {
    const f = run(lab([{ parameterKey: "timeoutMs", value: 50 }]));
    expect(count(f, (e) => e.type === "REQUEST_DROPPED" && e.reason === "timeout")).toBeGreaterThan(0);
  });
});

describe("Phase 11 telemetry series", () => {
  it("is deterministic, bounded and tick-aligned", () => {
    const frame = run(undefined, 12_345);
    const a = computeTelemetrySeries(frame, { bucketMs: 500, bucketCount: 20 });
    const b = computeTelemetrySeries(run(undefined, 12_345), { bucketMs: 500, bucketCount: 20 });
    expect(a).toEqual(b);
    expect(a.samples).toHaveLength(20);
    expect(a.samples.at(-1)?.endMs).toBe(12_000);
    expect(a.samples.some((s) => s.rps > 0)).toBe(true);
  });

  it("reflects a node kill in the error rate", () => {
    const kill = lab([], [{ id: "k", actionType: "KILL_NODE", targetId: "user-service", startMs: 6_000, durationMs: 6_000 }]);
    const peak = (f: SimulationFrameState) =>
      Math.max(...computeTelemetrySeries(f).samples.map((s) => s.errorRatePct));
    expect(peak(run(kill, 11_000))).toBeGreaterThan(peak(run(undefined, 11_000)));
  });
});

describe("Phase 11 lesson schema", () => {
  it("defaults lab arrays for legacy lessons", () => {
    const parsed = validateLessonDefinition(REQUEST_JOURNEY_LESSON);
    expect(Array.isArray(parsed.liveControls)).toBe(true);
    expect(Array.isArray(parsed.chaosTriggers)).toBe(true);
    expect(Array.isArray(parsed.guidedExperiments)).toBe(true);
  });

  it("rejects experiments that highlight unknown controls", () => {
    expect(() =>
      validateLessonDefinition({
        ...REQUEST_JOURNEY_LESSON,
        guidedExperiments: [{ id: "x", title: "t", instruction: "i", expectedOutcome: "o", highlightControlId: "missing" }],
      })
    ).toThrow(/unknown control/);
  });

  it("requires targetId for KILL_NODE triggers", () => {
    expect(() =>
      validateLessonDefinition({
        ...REQUEST_JOURNEY_LESSON,
        chaosTriggers: [{ id: "c", label: "Crash", severity: "critical", actionType: "KILL_NODE", durationMs: 1000 }],
      })
    ).toThrow(/targetId/);
  });
});

describe("Phase 11 store", () => {
  beforeEach(() => {
    useWorkspaceStore.getState().resetLab();
  });

  it("tracks overrides and chaos events with deterministic ids", () => {
    const store = useWorkspaceStore.getState();
    store.setLiveControlValue(
      { id: "rps", label: "RPS", unit: "req/s", min: 1, max: 20, step: 1, defaultValue: 2, parameterKey: "rps" },
      30
    );
    const trigger = { id: "crash", label: "Crash", severity: "critical" as const, actionType: "KILL_NODE" as const, targetId: "user-service", durationMs: 3_000 };
    store.triggerChaos(trigger);
    store.triggerChaos(trigger);
    const s = useWorkspaceStore.getState();
    expect(s.activeOverrides.rps?.value).toBe(20);
    expect(s.activeChaosEvents.map((e) => e.id)).toEqual(["crash#1", "crash#2"]);
    expect(s.labInterventions.overrides).toHaveLength(1);
    s.resetLab();
    expect(useWorkspaceStore.getState().labInterventions.chaosEvents).toHaveLength(0);
  });

  it("persists viewportMode when storage exists", () => {
    const mem = new Map<string, string>();
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = "window" in g;
    const prev = g.window;
    g.window = { localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) } };
    try {
      useWorkspaceStore.getState().setViewportMode("2d");
      expect(mem.get(VIEWPORT_MODE_STORAGE_KEY)).toBe("2d");
      useWorkspaceStore.setState({ viewportMode: "3d" });
      useWorkspaceStore.getState().hydrateViewportMode();
      expect(useWorkspaceStore.getState().viewportMode).toBe("2d");
    } finally {
      if (hadWindow) g.window = prev;
      else delete g.window;
      useWorkspaceStore.setState({ viewportMode: "3d" });
    }
  });
});
