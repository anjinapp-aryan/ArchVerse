import { describe, expect, it } from "vitest";
import {
  EMPTY_LAB_INTERVENTIONS,
  type ChaosEvent,
  type LabInterventionSet,
  type ParameterOverride,
} from "@/engine/simulation/labInterventions";
import {
  getSceneSimulationProfile,
  selectSceneSimulationFrame,
} from "@/engine/simulation/simulationRuntime";
import { computeTelemetrySeries } from "@/engine/simulation/telemetrySeries";
import type { SimulationFrameState } from "@/engine/simulation/simulationTypes";

/**
 * Phase 11 / Phase 3: telemetry series derived from the shared runtime must
 * honour lab interventions deterministically (seek, replay, reset).
 */

const SCENES = [
  { sceneId: "lesson-request-journey", killNodeId: "database-node" },
  { sceneId: "demo-distributed-web-platform", killNodeId: "database-node" },
] as const;

const CHAOS_START_MS = 8_000;

const lab = (
  overrides: readonly ParameterOverride[] = [],
  chaosEvents: readonly ChaosEvent[] = []
): LabInterventionSet => ({ overrides, chaosEvents });

/** Strips the cache-provenance flag, which legitimately differs on memo hits. */
function stripProvenance(frame: SimulationFrameState) {
  const { cacheHitFromSnapshot: _ignored, ...rest } = frame;
  void _ignored;
  return rest;
}

const seriesOf = (frame: SimulationFrameState) =>
  computeTelemetrySeries(frame).samples;

describe.each(SCENES)("telemetry with lab interventions: $sceneId", ({ sceneId, killNodeId }) => {
  const durationMs = getSceneSimulationProfile(sceneId, "nominal").config.durationMs;
  const frameAt = (t: number, interventions?: LabInterventionSet) =>
    selectSceneSimulationFrame(sceneId, t, "nominal", interventions);

  const rpsOverride = lab([{ parameterKey: "rps", value: 25 }]);
  const killChaos = lab(
    [],
    [
      {
        id: "kill-db#1",
        actionType: "KILL_NODE",
        targetId: killNodeId,
        startMs: CHAOS_START_MS,
        durationMs: 8_000,
      },
    ]
  );

  it("(a) empty interventions are identical to omitting the argument", () => {
    for (const t of [0, 3_000, 12_000, durationMs]) {
      const without = frameAt(t);
      const withEmpty = frameAt(t, EMPTY_LAB_INTERVENTIONS);
      expect(stripProvenance(withEmpty)).toEqual(stripProvenance(without));
      expect(seriesOf(withEmpty)).toEqual(seriesOf(without));
    }
  });

  it("(b) a parameter override changes the telemetry series", () => {
    const t = 12_000;
    const baseline = seriesOf(frameAt(t));
    const overridden = seriesOf(frameAt(t, rpsOverride));
    expect(overridden).not.toEqual(baseline);
    const baseRps = baseline.reduce((sum, s) => sum + s.rps, 0);
    const overRps = overridden.reduce((sum, s) => sum + s.rps, 0);
    expect(overRps).not.toBe(baseRps);
  });

  it("(c) a chaos event only changes the series at/after its startMs", () => {
    const before = CHAOS_START_MS - 1_000;
    expect(seriesOf(frameAt(before, killChaos))).toEqual(seriesOf(frameAt(before)));
    expect(stripProvenance(frameAt(before, killChaos)).networkMetrics).toEqual(
      stripProvenance(frameAt(before)).networkMetrics
    );

    const after = CHAOS_START_MS + 4_000;
    expect(seriesOf(frameAt(after, killChaos))).not.toEqual(seriesOf(frameAt(after)));
  });

  it("(d) seeking is deterministic (t2 -> t1 -> t2)", () => {
    const interventions = lab(rpsOverride.overrides, killChaos.chaosEvents);
    const t1 = 5_000;
    const t2 = 14_000;
    const first = seriesOf(frameAt(t2, interventions));
    const middle = seriesOf(frameAt(t1, interventions));
    const again = seriesOf(frameAt(t2, interventions));
    expect(again).toEqual(first);
    expect(middle).not.toEqual(first);
    // Structurally-equal (but freshly built) intervention sets hit the same result.
    const cloned = JSON.parse(JSON.stringify(interventions)) as LabInterventionSet;
    expect(seriesOf(frameAt(t2, cloned))).toEqual(first);
  });

  it("(e) resetting to EMPTY_LAB_INTERVENTIONS reproduces the baseline", () => {
    const t = 16_000;
    const baseline = seriesOf(frameAt(t));
    const perturbed = seriesOf(
      frameAt(t, lab(rpsOverride.overrides, killChaos.chaosEvents))
    );
    expect(perturbed).not.toEqual(baseline);
    expect(seriesOf(frameAt(t, EMPTY_LAB_INTERVENTIONS))).toEqual(baseline);
  });

  it("(f) series length stays bounded at max duration", () => {
    for (const interventions of [undefined, rpsOverride, killChaos]) {
      const series = computeTelemetrySeries(frameAt(durationMs, interventions));
      expect(series.samples.length).toBeGreaterThan(0);
      expect(series.samples.length).toBeLessThanOrEqual(24);
      // Buckets are absolutely aligned and end at/before the frame time.
      const last = series.samples[series.samples.length - 1];
      expect(last?.endMs).toBeLessThanOrEqual(durationMs);
    }
    // Even absurd seek times clamp to the configured duration.
    const clamped = computeTelemetrySeries(frameAt(Number.MAX_SAFE_INTEGER));
    expect(clamped.samples.length).toBeLessThanOrEqual(24);
  });
});

describe("telemetry series bucket cap", () => {
  it("clamps caller-requested bucketCount to MAX_TELEMETRY_BUCKETS", async () => {
    const { MAX_TELEMETRY_BUCKETS } = await import("@/engine/simulation/telemetrySeries");
    const frame = selectSceneSimulationFrame("lesson-request-journey", 24_000, "nominal");
    const series = computeTelemetrySeries(frame, { bucketMs: 1, bucketCount: 1e9 });
    expect(series.samples.length).toBe(MAX_TELEMETRY_BUCKETS);
  });
});
