import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  validateSimulationConfig,
  validateSimulationScenario,
} from "./simulationSchema";
import type { SimulationConfig, SimulationScenario } from "./simulationTypes";

export const SCENARIO_PRESETS: Readonly<
  Record<ScenarioPresetId, SimulationScenario>
> = {
  nominal: validateSimulationScenario({
    id: "nominal",
    name: "Normal Operation",
    description:
      "Healthy baseline topology with steady request arrivals, 75% cache hit rate, and zero scheduled faults.",
    configOverrides: {
      arrivalIntervalMs: 360,
      arrivalJitterMs: 60,
      cacheHitRate: 0.75,
    },
    faults: [],
  }),
  "slow-database": validateSimulationScenario({
    id: "slow-database",
    name: "Slow Database",
    description:
      "Storage stack degrades with a 7.5x latency multiplier from 4s to 20s under elevated read misses, raising database queue depth and latency before recovering.",
    configOverrides: {
      arrivalIntervalMs: 210,
      arrivalJitterMs: 30,
      cacheHitRate: 0.35,
    },
    faults: [
      {
        id: "fault-slow-database-storage",
        targetNodeId: "storage-stack",
        kind: "slowdown",
        startMs: 4_000,
        endMs: 20_000,
        latencyMultiplier: 7.5,
      },
    ],
  }),
  "node-crash": validateSimulationScenario({
    id: "node-crash",
    name: "Node Failure & Recovery",
    description:
      "Compute rack goes offline from 7s to 15s, triggering node failure events and request drops before recovering at 15s.",
    faults: [
      {
        id: "fault-node-crash-compute",
        targetNodeId: "compute-rack",
        kind: "offline",
        startMs: 7_000,
        endMs: 15_000,
      },
    ],
  }),
  "traffic-spike": validateSimulationScenario({
    id: "traffic-spike",
    name: "High Traffic / Queue Pressure",
    description:
      "Burst arrival rate saturates downstream worker capacity, increasing queue depth, wait latency, and overflow drops.",
    configOverrides: {
      arrivalIntervalMs: 26,
      arrivalJitterMs: 6,
      cacheHitRate: 0.35,
    },
    faults: [],
  }),
  "cache-failure": validateSimulationScenario({
    id: "cache-failure",
    name: "Cache Eviction Storm",
    description:
      "Cache node goes offline from 5s to 17s, bypassing cache hits and sending all traffic to the storage stack until recovery.",
    faults: [
      {
        id: "fault-cache-failure-cache",
        targetNodeId: "cache-node",
        kind: "offline",
        startMs: 5_000,
        endMs: 17_000,
      },
    ],
  }),
};

export const SIMULATION_SCENARIO_LIST: readonly SimulationScenario[] = [
  SCENARIO_PRESETS.nominal,
  SCENARIO_PRESETS["traffic-spike"],
  SCENARIO_PRESETS["cache-failure"],
  SCENARIO_PRESETS["node-crash"],
  SCENARIO_PRESETS["slow-database"],
];

/**
 * Returns the validated scenario preset definition for a given preset ID.
 */
export function getScenarioPreset(id: ScenarioPresetId): SimulationScenario {
  return SCENARIO_PRESETS[id];
}

/**
 * Merges a scenario's configOverrides onto a base topology config and validates the result.
 */
export function resolveEffectiveConfig(
  baseConfig: SimulationConfig,
  scenario: SimulationScenario
): SimulationConfig {
  const overrides = scenario.configOverrides;
  if (!overrides) {
    return validateSimulationConfig({ ...baseConfig });
  }

  return validateSimulationConfig({
    ...baseConfig,
    ...(overrides.arrivalIntervalMs !== undefined
      ? { arrivalIntervalMs: overrides.arrivalIntervalMs }
      : {}),
    ...(overrides.arrivalJitterMs !== undefined
      ? { arrivalJitterMs: overrides.arrivalJitterMs }
      : {}),
    ...(overrides.cacheHitRate !== undefined
      ? { cacheHitRate: overrides.cacheHitRate }
      : {}),
    ...(overrides.seed !== undefined ? { seed: overrides.seed } : {}),
    ...(overrides.durationMs !== undefined
      ? { durationMs: overrides.durationMs }
      : {}),
  });
}
