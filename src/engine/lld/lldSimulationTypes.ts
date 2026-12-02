import type { SimulationEventType } from "@/engine/simulation/simulationTypes";
import type { LLDBlueprint } from "./lldTypes";

/** A single deterministic stage activation projected from a simulation frame. */
export interface LldStageActivation {
  readonly stageId: string;
  readonly stageName: string;
  readonly componentIds: readonly string[];
  readonly connectionIds: readonly string[];
  readonly eventTypes: readonly SimulationEventType[];
  /** 0..1 activation strength derived only from actual simulation outputs. */
  readonly intensity: number;
  /** Source of the activation, used to keep derived vs simulated data distinct. */
  readonly source: "simulation-event" | "node-metrics" | "idle";
  readonly note: string;
}

/** Metrics copied verbatim from the mapped HLD simulation node; never fabricated. */
export interface LldSimulatedNodeMetrics {
  readonly activeCount: number;
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly utilization: number;
  readonly processingLatencyMs: number;
  readonly errorCount: number;
  readonly health: string;
}

/**
 * Pure projection of a Phase 3 `SimulationFrameState` onto a Phase 6 blueprint.
 * No Three.js or React types are permitted in this module family.
 */
export interface LldSimulationProjection {
  readonly blueprintId: string;
  readonly hldNodeId: string;
  readonly timeMs: number;
  readonly activeStageId: string | null;
  readonly activeStageIds: readonly string[];
  readonly activeComponentIds: readonly string[];
  readonly activeConnectionIds: readonly string[];
  readonly stageActivations: readonly LldStageActivation[];
  readonly nodeMetrics: LldSimulatedNodeMetrics | null;
  readonly simulatedMetricsAvailable: boolean;
  readonly note: string;
}

export interface LldSimulationProjectionInput {
  readonly blueprint: LLDBlueprint;
  readonly frame: import("@/engine/simulation/simulationTypes").SimulationFrameState;
  readonly hldNodeId: string;
  /** Deterministic look-back window in simulation milliseconds. Defaults to 350ms. */
  readonly eventWindowMs?: number;
}
