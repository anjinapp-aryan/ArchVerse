import { describe, expect, it } from "vitest";
import {
  buildExperimentRunInput,
  buildLabRunInput,
  compareLabRuns,
  createChaosInjection,
  LabSession,
  resolveLabParameters,
  sweepLabParameter,
  validateLabDefinition,
  type LabKernel,
} from "@/engine/labs";
import { createSeededRng } from "@/engine/simulation/prng";
import { validateSchematicFrame } from "@/engine/schematic/schematicTypes";

interface ToyState {
  readonly rngState: number;
  readonly served: number;
  readonly failed: number;
}

/** Minimal deterministic kernel: serves `rate` requests/tick, fails while "outage" is active. */
const toyKernel: LabKernel<ToyState, { served: number }> = {
  id: "toy",
  parameterIds: ["rate"],
  chaosActions: ["OUTAGE"],
  metricIds: ["served", "errorPct"],
  init: (input) => ({ rngState: input.seed, served: 0, failed: 0 }),
  step: (state, _tick, timeMs, input) => {
    const rng = createSeededRng(state.rngState);
    const n = Math.round((input.parameters.rate ?? 1) * (0.5 + rng.next()));
    const outage = input.chaos.some((c) => c.actionId === "OUTAGE" && timeMs >= c.atMs && timeMs < c.atMs + c.durationMs);
    return {
      rngState: Math.floor(rng.next() * 2 ** 31),
      served: state.served + (outage ? 0 : n),
      failed: state.failed + (outage ? n : 0),
    };
  },
  snapshot: (state, tickIndex, timeMs) => ({
    timeMs,
    tickIndex,
    metrics: {
      served: state.served,
      errorPct: state.served + state.failed > 0 ? (100 * state.failed) / (state.served + state.failed) : 0,
    },
    schematic: { timeMs, nodes: [], edges: [], packets: [] },
    recentEvents: [],
    detail: { served: state.served },
  }),
};

const LAB = validateLabDefinition(
  {
    id: "toy-lab",
    title: "Toy",
    subtitle: "Toy",
    summary: "Toy lab",
    kernelId: "toy",
    seed: 7,
    durationMs: 2_000,
    tickMs: 100,
    parameters: [{ id: "rate", label: "Rate", unit: "rps", min: 1, max: 10, step: 1, defaultValue: 2 }],
    chaosTriggers: [{ id: "outage", label: "Outage", severity: "critical", actionId: "OUTAGE", durationMs: 500 }],
    metrics: [
      { id: "served", label: "Served", unit: "req", betterWhen: "higher" },
      { id: "errorPct", label: "Errors", unit: "%", betterWhen: "lower" },
    ],
    guidedExperiments: [
      { id: "e1", title: "Break it", instruction: "Fire outage", expectedOutcome: "Errors rise", highlightControlId: "outage", setup: { chaos: [{ chaosId: "outage", atMs: 500 }] } },
    ],
    sweeps: [{ parameterId: "rate", values: [1, 5, 10], metricIds: ["served"] }],
  },
  toyKernel
);

describe("Phase 11 lab framework", () => {
  it("applies Zod defaults for optional collections", () => {
    expect(LAB.historyLimit).toBe(240);
    expect(LAB.knowledgeChecks).toEqual([]);
    expect(LAB.explanations).toEqual([]);
  });

  it("rejects unknown kernel ids, highlights and parameters", () => {
    expect(() => validateLabDefinition({ ...LAB, kernelId: "other" }, toyKernel)).toThrow(/expects kernel/);
    expect(() =>
      validateLabDefinition({ ...LAB, guidedExperiments: [{ id: "x", title: "t", instruction: "i", expectedOutcome: "o", highlightControlId: "nope" }] })
    ).toThrow(/unknown control/);
    expect(() =>
      validateLabDefinition({ ...LAB, sweeps: [], parameters: [{ id: "speed", label: "S", unit: "", min: 0, max: 1, step: 1, defaultValue: 0 }] }, toyKernel)
    ).toThrow(/not supported/);
  });

  it("clamps and defaults parameters", () => {
    expect(resolveLabParameters(LAB, { rate: 99 })).toEqual({ rate: 10 });
    expect(resolveLabParameters(LAB)).toEqual({ rate: 2 });
  });

  it("is reproducible regardless of seek order", () => {
    const input = buildLabRunInput(LAB);
    const forward = new LabSession(toyKernel, input);
    const a = [500, 1_000, 2_000].map((t) => forward.snapshotAt(t).metrics);
    const backward = new LabSession(toyKernel, input);
    const b = [2_000, 1_000, 500].map((t) => backward.snapshotAt(t).metrics).reverse();
    expect(a).toEqual(b);
  });

  it("keeps telemetry history bounded and identical to per-tick snapshots", () => {
    const session = new LabSession(toyKernel, buildLabRunInput(LAB));
    const history = session.historyUpTo(1_500, 5);
    expect(history).toHaveLength(5);
    expect(history.at(-1)?.metrics).toEqual(new LabSession(toyKernel, buildLabRunInput(LAB)).snapshotAt(1_500).metrics);
  });

  it("compares experiment against baseline with betterWhen verdicts", () => {
    const experiment = buildExperimentRunInput(LAB, LAB.guidedExperiments[0]!);
    expect(experiment.chaos[0]).toMatchObject({ id: "outage#1", atMs: 500, actionId: "OUTAGE" });
    const comparison = compareLabRuns(LAB, toyKernel, experiment);
    expect(comparison.find((c) => c.metricId === "errorPct")?.verdict).toBe("regressed");
    expect(comparison.find((c) => c.metricId === "served")?.verdict).toBe("regressed");
  });

  it("sweeps a parameter deterministically", () => {
    const a = sweepLabParameter(LAB, toyKernel, "rate", [1, 5, 10]);
    expect(a).toEqual(sweepLabParameter(LAB, toyKernel, "rate", [1, 5, 10]));
    expect(a[2]!.metrics.served).toBeGreaterThan(a[0]!.metrics.served!);
  });

  it("numbers repeated chaos injections deterministically", () => {
    const trigger = LAB.chaosTriggers[0]!;
    const first = createChaosInjection(trigger, 100);
    expect(createChaosInjection(trigger, 300, [first]).id).toBe("outage#2");
  });

  it("validates schematic frames", () => {
    expect(() =>
      validateSchematicFrame({ timeMs: 0, nodes: [], edges: [{ id: "e", sourceId: "a", targetId: "b", state: "idle" }], packets: [] })
    ).toThrow(/unknown node/);
  });
});
