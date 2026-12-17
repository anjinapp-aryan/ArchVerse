import { z } from "zod";
import { resolveEffectiveConfig } from "./scenarios";
import { validateSimulationConfig } from "./simulationSchema";
import type {
  SimulationConfig,
  SimulationNode,
  SimulationScenario,
} from "./simulationTypes";

/**
 * Phase 11 lab interventions: pure, deterministic transforms that turn learner
 * slider overrides and chaos triggers into a derived (scenario, config) pair.
 *
 * Parameter overrides describe system configuration and apply to the whole
 * timeline; chaos events are timed incidents that start at `startMs`, so
 * scrubbing before them shows the pre-incident system.
 */

export const LAB_PARAMETER_KEYS = [
  "rps",
  "cacheTtlMs",
  "cacheCapacity",
  "workerCount",
  "rateLimitBurst",
  "timeoutMs",
] as const;
export type LabParameterKey = (typeof LAB_PARAMETER_KEYS)[number];

export const CHAOS_ACTION_TYPES = [
  "SPIKE_TRAFFIC",
  "FLUSH_CACHE",
  "KILL_NODE",
  "SEVER_LINK",
  "INJECT_LATENCY",
] as const;
export type ChaosActionType = (typeof CHAOS_ACTION_TYPES)[number];

/** Reference values at which cache sliders reproduce the topology's base hit rate. */
export const REFERENCE_CACHE_TTL_MS = 60_000;
export const REFERENCE_CACHE_CAPACITY = 10_000;
const MAX_CACHE_HIT_RATE = 0.98;

export interface ParameterOverride {
  readonly parameterKey: LabParameterKey;
  /** Node the override applies to; required for workerCount, optional for rateLimitBurst. */
  readonly targetNodeId?: string;
  readonly value: number;
}

export interface ChaosEventPayload {
  /** SPIKE_TRAFFIC arrival multiplier (default 5). */
  readonly multiplier?: number;
  /** INJECT_LATENCY processing multiplier (default 5). */
  readonly latencyMultiplier?: number;
}

export interface ChaosEvent {
  readonly id: string;
  readonly actionType: ChaosActionType;
  /** Node id (KILL_NODE, INJECT_LATENCY) or connection id (SEVER_LINK). */
  readonly targetId?: string;
  readonly startMs: number;
  readonly durationMs: number;
  readonly payload?: ChaosEventPayload;
}

export interface LabInterventionSet {
  readonly overrides: readonly ParameterOverride[];
  readonly chaosEvents: readonly ChaosEvent[];
}

export const EMPTY_LAB_INTERVENTIONS: LabInterventionSet = Object.freeze({
  overrides: Object.freeze([]) as readonly ParameterOverride[],
  chaosEvents: Object.freeze([]) as readonly ChaosEvent[],
});

export const LabParameterKeySchema = z.enum(LAB_PARAMETER_KEYS);
export const ChaosActionTypeSchema = z.enum(CHAOS_ACTION_TYPES);

export const ParameterOverrideSchema: z.ZodType<ParameterOverride> = z.object({
  parameterKey: LabParameterKeySchema,
  targetNodeId: z.string().min(1).optional(),
  value: z.number().finite().nonnegative(),
});

export const ChaosEventPayloadSchema: z.ZodType<ChaosEventPayload> = z.object({
  multiplier: z.number().finite().positive().max(50).optional(),
  latencyMultiplier: z.number().finite().positive().max(100).optional(),
});

export const ChaosEventSchema: z.ZodType<ChaosEvent> = z
  .object({
    id: z.string().min(1),
    actionType: ChaosActionTypeSchema,
    targetId: z.string().min(1).optional(),
    startMs: z.number().finite().nonnegative(),
    durationMs: z.number().finite().positive(),
    payload: ChaosEventPayloadSchema.optional(),
  })
  .superRefine((event, ctx) => {
    const needsTarget =
      event.actionType === "KILL_NODE" ||
      event.actionType === "INJECT_LATENCY" ||
      event.actionType === "SEVER_LINK";
    if (needsTarget && !event.targetId) {
      ctx.addIssue({
        code: "custom",
        message: `Chaos action "${event.actionType}" requires a targetId`,
        path: ["targetId"],
      });
    }
  });

function saturatingFactor(value: number, reference: number): number {
  const k = reference / 2;
  const at = (x: number) => Math.max(0, x) / (Math.max(0, x) + k);
  return at(value) / at(reference);
}

function findOverride(
  overrides: readonly ParameterOverride[],
  key: LabParameterKey
): ParameterOverride | undefined {
  // Last write wins so repeated slider commits stay order-deterministic.
  for (let i = overrides.length - 1; i >= 0; i--) {
    const override = overrides[i];
    if (override !== undefined && override.parameterKey === key) {
      return override;
    }
  }
  return undefined;
}

/**
 * Applies one parameter override to a fully-resolved config (scenario
 * configOverrides already merged). Pure; returns a validated config.
 */
export function applyParameterOverride(
  config: SimulationConfig,
  override: ParameterOverride
): SimulationConfig {
  const value = override.value;
  const patchNode = (
    nodeId: string | undefined,
    patch: (node: SimulationNode) => SimulationNode
  ): SimulationConfig => {
    if (nodeId === undefined) {
      return config;
    }
    return {
      ...config,
      nodes: config.nodes.map((node) => (node.id === nodeId ? patch(node) : node)),
    };
  };

  let next: SimulationConfig;
  switch (override.parameterKey) {
    case "rps": {
      const interval = Math.max(1, Math.round(1_000 / Math.max(0.1, value)));
      next = {
        ...config,
        arrivalIntervalMs: interval,
        arrivalJitterMs: Math.min(config.arrivalJitterMs, Math.floor(interval / 4)),
      };
      break;
    }
    case "cacheTtlMs":
      next = {
        ...config,
        cacheHitRate: Math.min(
          MAX_CACHE_HIT_RATE,
          config.cacheHitRate * saturatingFactor(value, REFERENCE_CACHE_TTL_MS)
        ),
      };
      break;
    case "cacheCapacity":
      next = {
        ...config,
        cacheHitRate: Math.min(
          MAX_CACHE_HIT_RATE,
          config.cacheHitRate * saturatingFactor(value, REFERENCE_CACHE_CAPACITY)
        ),
      };
      break;
    case "workerCount":
      next = patchNode(override.targetNodeId, (node) => ({
        ...node,
        maxConcurrency: Math.max(1, Math.round(value)),
      }));
      break;
    case "rateLimitBurst": {
      const entryId =
        override.targetNodeId ??
        (config.nodes.find((node) => node.role === "gateway") ?? config.nodes[0])
          ?.id;
      next = patchNode(entryId, (node) => ({
        ...node,
        maxQueueCapacity: Math.max(0, Math.round(value)),
      }));
      break;
    }
    case "timeoutMs":
      next = { ...config, requestTimeoutMs: Math.max(1, Math.round(value)) };
      break;
  }
  return validateSimulationConfig(next);
}

/**
 * Converts one chaos event into scenario fault/window rules. Pure; unknown
 * targets produce rules that simply match nothing.
 */
export function triggerChaosEvent(
  scenario: SimulationScenario,
  event: ChaosEvent
): SimulationScenario {
  const startMs = Math.max(0, Math.round(event.startMs));
  const endMs = startMs + Math.max(1, Math.round(event.durationMs));
  const id = `chaos-${event.id}`;

  switch (event.actionType) {
    case "SPIKE_TRAFFIC":
      return {
        ...scenario,
        trafficWindows: [
          ...(scenario.trafficWindows ?? []),
          { id, startMs, endMs, multiplier: event.payload?.multiplier ?? 5 },
        ],
      };
    case "FLUSH_CACHE":
      return {
        ...scenario,
        cacheFlushes: [
          ...(scenario.cacheFlushes ?? []),
          { id, startMs, warmupMs: endMs - startMs },
        ],
      };
    case "KILL_NODE":
    case "INJECT_LATENCY":
      if (!event.targetId) return scenario;
      return {
        ...scenario,
        faults: [
          ...scenario.faults,
          event.actionType === "KILL_NODE"
            ? { id, targetNodeId: event.targetId, kind: "offline", startMs, endMs }
            : {
                id,
                targetNodeId: event.targetId,
                kind: "slowdown",
                startMs,
                endMs,
                latencyMultiplier: event.payload?.latencyMultiplier ?? 5,
              },
        ],
      };
    case "SEVER_LINK":
      if (!event.targetId) return scenario;
      return {
        ...scenario,
        linkFaults: [
          ...(scenario.linkFaults ?? []),
          { id, connectionId: event.targetId, startMs, endMs },
        ],
      };
  }
}

/**
 * Applies a full intervention set. Cache overrides combine multiplicatively
 * (TTL x capacity) against the scenario-resolved base hit rate, so slider order
 * never changes the outcome. Returns the inputs unchanged when the set is empty.
 */
export function applyLabInterventions(
  scenario: SimulationScenario,
  baseConfig: SimulationConfig,
  interventions: LabInterventionSet | undefined
): { readonly scenario: SimulationScenario; readonly config: SimulationConfig } {
  if (
    !interventions ||
    (interventions.overrides.length === 0 &&
      interventions.chaosEvents.length === 0)
  ) {
    return { scenario, config: baseConfig };
  }

  // Fold scenario configOverrides into the config first and drop them from the
  // scenario, so the engine cannot re-apply them on top of slider overrides.
  let config = resolveEffectiveConfig(baseConfig, scenario);
  const { configOverrides: _folded, ...scenarioWithoutOverrides } = scenario;
  void _folded;
  for (const key of LAB_PARAMETER_KEYS) {
    if (key === "workerCount" || key === "rateLimitBurst") continue;
    const override = findOverride(interventions.overrides, key);
    if (override) config = applyParameterOverride(config, override);
  }
  // Node-scoped overrides: last write per (key, node) wins.
  const nodeScoped = new Map<string, ParameterOverride>();
  for (const override of interventions.overrides) {
    if (
      override.parameterKey === "workerCount" ||
      override.parameterKey === "rateLimitBurst"
    ) {
      nodeScoped.set(
        `${override.parameterKey}::${override.targetNodeId ?? ""}`,
        override
      );
    }
  }
  for (const key of [...nodeScoped.keys()].sort()) {
    const override = nodeScoped.get(key);
    if (override) config = applyParameterOverride(config, override);
  }

  let nextScenario: SimulationScenario = scenarioWithoutOverrides;
  const events = [...interventions.chaosEvents].sort(
    (a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id)
  );
  for (const event of events) {
    nextScenario = triggerChaosEvent(nextScenario, event);
  }

  return { scenario: nextScenario, config };
}
