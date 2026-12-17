import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import { getDynamicBundleBySceneId } from "@/engine/factory/runtimeRegistry";
import { applyLabInterventions, type LabInterventionSet } from "./labInterventions";
import { getScenarioPreset } from "./scenarios";
import { SimulationEngine } from "./simulationEngine";
import { DEFAULT_DEMO_TOPOLOGY_CONFIG } from "./simulationSchema";
import type {
  SimulationConfig,
  SimulationFrameState,
  SimulationScenario,
} from "./simulationTypes";
import {
  DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  getDistributedWebPlatformScenario,
} from "./topologies";
import {
  getRequestJourneyScenario,
  REQUEST_JOURNEY_SIM_CONFIG,
} from "./lessonTopologies";

export interface SceneSimulationProfile {
  readonly scenario: SimulationScenario;
  readonly config: SimulationConfig;
}

/**
 * Shared deterministic simulation runtime singleton used across UI telemetry,
 * timeline playback, and the 3D viewport adapter.
 */
export const sharedSimulationEngine = new SimulationEngine();

/**
 * Resolves the topology `SimulationConfig` and `SimulationScenario` profile for
 * a given blueprint `sceneId` and `presetId`.
 */
export function getSceneSimulationProfile(
  sceneId: string | null | undefined,
  presetId: ScenarioPresetId
): SceneSimulationProfile {
  if (sceneId === "demo-distributed-web-platform") {
    return {
      scenario: getDistributedWebPlatformScenario(presetId),
      config: DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
    };
  }

  if (sceneId === "lesson-request-journey") {
    return {
      scenario: getRequestJourneyScenario(presetId),
      config: REQUEST_JOURNEY_SIM_CONFIG,
    };
  }

  if (sceneId) {
    const dynamicEntry = getDynamicBundleBySceneId(sceneId);
    if (dynamicEntry) {
      const scenario =
        dynamicEntry.simulationScenarios.find((s) => s.id === presetId) ??
        dynamicEntry.simulationScenarios[0] ??
        getScenarioPreset(presetId);
      return {
        scenario,
        config: dynamicEntry.simulationConfig,
      };
    }
  }

  return {
    scenario: getScenarioPreset(presetId),
    config: DEFAULT_DEMO_TOPOLOGY_CONFIG,
  };
}

/**
 * Evaluates the deterministic simulation state for the given timestamp and
 * scenario preset (or custom scenario/config) against the shared bounded
 * snapshot cache.
 */
export function selectSimulationFrame(
  currentTimeMs: number,
  scenarioOrPreset: SimulationScenario | ScenarioPresetId,
  baseConfig?: SimulationConfig
): SimulationFrameState {
  return sharedSimulationEngine.evaluateAt(
    currentTimeMs,
    scenarioOrPreset,
    baseConfig
  );
}

/**
 * Evaluates the deterministic simulation state for a specific scene topology
 * and preset ID against the shared bounded snapshot cache.
 */
export function selectSceneSimulationFrame(
  sceneId: string | null | undefined,
  currentTimeMs: number,
  presetId: ScenarioPresetId,
  interventions?: LabInterventionSet
): SimulationFrameState {
  const profile = getSceneSimulationProfile(sceneId, presetId);
  const { scenario, config } = applyLabInterventions(
    profile.scenario,
    profile.config,
    interventions
  );
  return sharedSimulationEngine.evaluateAt(currentTimeMs, scenario, config);
}
