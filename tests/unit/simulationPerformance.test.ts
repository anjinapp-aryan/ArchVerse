import { describe, expect, it } from "vitest";
import {
  createSeededRng,
  createSimulationEngine,
  DEFAULT_DEMO_TOPOLOGY_CONFIG,
} from "@/engine/simulation";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

interface ScenarioBenchmarkResult {
  readonly scenarioId: ScenarioPresetId;
  readonly evalCount: number;
  readonly uncachedMs: number;
  readonly cachedMs: number;
  readonly avgPerEvalMs: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
}

function buildWorkloadTimestamps(): readonly number[] {
  const timestamps: number[] = [];
  const stepMs = DEFAULT_DEMO_TOPOLOGY_CONFIG.tickResolutionMs; // 50ms -> 480 steps
  for (let i = 1; i <= 480; i++) {
    timestamps.push(i * stepMs);
  }

  // 240 deterministic forward/backward random seeks
  const rng = createSeededRng(20261201);
  for (let i = 0; i < 240; i++) {
    timestamps.push(rng.nextInt(0, DEFAULT_DEMO_TOPOLOGY_CONFIG.durationMs));
  }

  return timestamps;
}

function benchmarkScenario(
  scenarioId: ScenarioPresetId,
  workload: readonly number[]
): ScenarioBenchmarkResult {
  const uncachedEngine = createSimulationEngine();
  const cachedEngine = createSimulationEngine();

  const uncachedStart = performance.now();
  let sink = 0;
  for (let i = 0; i < workload.length; i++) {
    const frame = uncachedEngine.evaluateUncachedAt(workload[i]!, scenarioId);
    sink += frame.networkMetrics.requestCount;
  }
  const uncachedMs = performance.now() - uncachedStart;

  const cachedStart = performance.now();
  for (let i = 0; i < workload.length; i++) {
    const frame = cachedEngine.evaluateAt(workload[i]!, scenarioId);
    sink += frame.networkMetrics.requestCount;
  }
  const cachedMs = performance.now() - cachedStart;

  // Prevent dead-code elimination while keeping result clean
  if (sink < 0) {
    throw new Error("Unreachable");
  }

  const stats = cachedEngine.getCacheStats();
  const avgPerEvalMs = cachedMs / workload.length;

  return {
    scenarioId,
    evalCount: workload.length,
    uncachedMs: Number(uncachedMs.toFixed(2)),
    cachedMs: Number(cachedMs.toFixed(2)),
    avgPerEvalMs: Number(avgPerEvalMs.toFixed(4)),
    cacheHits: stats.hits,
    cacheMisses: stats.misses,
  };
}

describe("ArchVerse Phase 3 Simulation Engine Performance Benchmarks", () => {
  it("benchmarks uncached vs cached evaluateAt() over 480-step sweep + 240 random seeks within interactive CI bounds", () => {
    const workload = buildWorkloadTimestamps();
    expect(workload).toHaveLength(720);

    const scenarios: readonly ScenarioPresetId[] = ["nominal", "traffic-spike"];
    const results: ScenarioBenchmarkResult[] = [];

    for (const scenarioId of scenarios) {
      const result = benchmarkScenario(scenarioId, workload);
      results.push(result);

      console.log(
        `[ArchVerse Sim Benchmark] scenario=${result.scenarioId} evals=${result.evalCount} uncachedMs=${result.uncachedMs} cachedMs=${result.cachedMs} avgPerEvalMs=${result.avgPerEvalMs} hits=${result.cacheHits} misses=${result.cacheMisses}`
      );

      expect(result.cacheHits).toBeGreaterThan(0);
      expect(result.avgPerEvalMs).toBeLessThan(15);
      expect(result.cachedMs).toBeLessThan(result.uncachedMs);
    }

    expect(results).toHaveLength(2);
  });
});
