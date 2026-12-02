import type {
  NodeMetrics,
  SimulationEvent,
  SimulationEventType,
  SimulationFrameState,
} from "@/engine/simulation/simulationTypes";
import type {
  LLDBlueprint,
  LLDEventToStageRule,
  LLDProcessingStage,
} from "../lldTypes";
import type {
  LldSimulatedNodeMetrics,
  LldSimulationProjection,
  LldSimulationProjectionInput,
  LldStageActivation,
} from "../lldSimulationTypes";

/** Default deterministic look-back window for event-derived stage activation. */
export const DEFAULT_LLD_EVENT_WINDOW_MS = 350;

/** Alias kept explicit for consumers that name the Phase 6 projection window. */
export const DEFAULT_LLD_SIMULATION_EVENT_WINDOW_MS =
  DEFAULT_LLD_EVENT_WINDOW_MS;

/**
 * Every real Phase 3 simulation event discriminator. Kept as declarative data
 * so callers can assert exhaustive mapping without switching on event shapes.
 */
export const LLD_SIMULATION_EVENT_TYPES: readonly SimulationEventType[] = [
  "REQUEST_RECEIVED",
  "REQUEST_FORWARDED",
  "PROCESSING_STARTED",
  "PROCESSING_COMPLETED",
  "CACHE_LOOKUP_STARTED",
  "CACHE_HIT",
  "CACHE_MISS",
  "DATABASE_QUERY_STARTED",
  "DATABASE_QUERY_COMPLETED",
  "RESPONSE_RECEIVED",
  "RESPONSE_RETURNED",
  "NODE_FAILURE",
  "NODE_RECOVERED",
  "QUEUE_UPDATED",
  "REQUEST_DROPPED",
];

const PROJECTION_METRICS_DISCLAIMER =
  "Internal stage activations are deterministic projections of Phase 3 HLD simulation outputs, not instrumented internals.";

export interface LldStageActivationWindowInput {
  readonly frame: SimulationFrameState;
  readonly hldNodeId: string;
  /** Defaults to `frame.time.currentMs`. */
  readonly timeMs?: number;
  /** Defaults to 350ms. */
  readonly eventWindowMs?: number;
}

export interface LldStageActivationWindow {
  readonly nodeId: string;
  readonly timeMs: number;
  readonly windowMs: number;
  readonly minTimeMs: number;
  readonly maxTimeMs: number;
  /** Real frame events on `nodeId` inside the inclusive window, de-duplicated. */
  readonly events: readonly SimulationEvent[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareEvents(a: SimulationEvent, b: SimulationEvent): number {
  return (
    a.timestampMs - b.timestampMs ||
    a.sequenceId - b.sequenceId ||
    compareText(a.id, b.id)
  );
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function normalizeActiveFractionRange(
  range: readonly [number, number]
): readonly [number, number] {
  const rawStart = range[0];
  const rawEnd = range[1];
  const start = Number.isFinite(rawStart) ? clamp01(rawStart) : 0;
  const end = Number.isFinite(rawEnd) ? clamp01(rawEnd) : 1;
  return start <= end ? [start, end] : [end, start];
}

function resolveFrameTimeMs(frame: SimulationFrameState): number {
  const candidate = frame.time?.currentMs;
  return typeof candidate === "number" && Number.isFinite(candidate)
    ? candidate
    : 0;
}

/** Resolves the deterministic stage-activation look-back window. */
export function getLldStageActivationWindowMs(eventWindowMs?: number): number {
  if (eventWindowMs === undefined || !Number.isFinite(eventWindowMs)) {
    return DEFAULT_LLD_EVENT_WINDOW_MS;
  }
  return Math.max(0, eventWindowMs);
}

/** True when a real event timestamp falls inside the inclusive activation window. */
export function isEventInLldActivationWindow(
  event: SimulationEvent,
  timeMs: number,
  eventWindowMs?: number
): boolean {
  const resolvedTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
  const windowMs = getLldStageActivationWindowMs(eventWindowMs);
  const minTimeMs = Math.max(0, resolvedTimeMs - windowMs);
  return (
    Number.isFinite(event.timestampMs) &&
    event.timestampMs >= minTimeMs &&
    event.timestampMs <= resolvedTimeMs
  );
}

/**
 * Collects real frame events for `hldNodeId` inside `[timeMs - windowMs, timeMs]`.
 *
 * `frame.recentEvents` is a convenience slice produced by the simulation engine,
 * but this helper re-applies the window against both `recentEvents` and `events`
 * so projecting backwards in time never depends on how the frame was reached.
 */
export function getLldStageActivationWindow(
  input: LldStageActivationWindowInput
): LldStageActivationWindow {
  const timeMs = Number.isFinite(input.timeMs)
    ? (input.timeMs as number)
    : resolveFrameTimeMs(input.frame);
  const windowMs = getLldStageActivationWindowMs(input.eventWindowMs);
  const minTimeMs = Math.max(0, timeMs - windowMs);

  const seen = new Set<string>();
  const events: SimulationEvent[] = [];
  const candidates: readonly SimulationEvent[] = [
    ...(input.frame.recentEvents ?? []),
    ...(input.frame.events ?? []),
  ];

  for (const event of candidates) {
    if (event === undefined || event === null) {
      continue;
    }
    if (event.nodeId !== input.hldNodeId) {
      continue;
    }
    if (
      !Number.isFinite(event.timestampMs) ||
      event.timestampMs < minTimeMs ||
      event.timestampMs > timeMs
    ) {
      continue;
    }
    const dedupeKey = `${event.id}\u0000${event.sequenceId}\u0000${event.type}\u0000${event.timestampMs}\u0000${event.nodeId}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    events.push(event);
  }

  events.sort(compareEvents);

  return {
    nodeId: input.hldNodeId,
    timeMs,
    windowMs,
    minTimeMs,
    maxTimeMs: timeMs,
    events,
  };
}

function buildStageLookup(
  blueprint: LLDBlueprint
): ReadonlyMap<string, LLDProcessingStage> {
  const lookup = new Map<string, LLDProcessingStage>();
  for (const stage of blueprint.processingStages) {
    lookup.set(stage.id, stage);
  }
  return lookup;
}

/** Returns the first declared stage rule for `eventType`, or `undefined`. */
export function getLldStageForEventType(
  blueprint: LLDBlueprint,
  eventType: SimulationEventType
): LLDProcessingStage | undefined {
  const stageById = buildStageLookup(blueprint);
  for (const rule of blueprint.simulationMapping.eventToStageRules) {
    if (rule.eventType === eventType) {
      const stage = stageById.get(rule.stageId);
      if (stage !== undefined) {
        return stage;
      }
    }
  }
  return undefined;
}

/** Returns every declared rule matching `eventType`, in blueprint order. */
export function getLldStageRulesForEventType(
  blueprint: LLDBlueprint,
  eventType: SimulationEventType
): readonly LLDEventToStageRule[] {
  return blueprint.simulationMapping.eventToStageRules.filter(
    (rule) => rule.eventType === eventType
  );
}

/** Returns every distinct stage mapped to `eventType`, in declaration order. */
export function getLldStagesForEventType(
  blueprint: LLDBlueprint,
  eventType: SimulationEventType
): readonly LLDProcessingStage[] {
  const stageById = buildStageLookup(blueprint);
  const stages: LLDProcessingStage[] = [];
  const seen = new Set<string>();
  for (const rule of blueprint.simulationMapping.eventToStageRules) {
    if (rule.eventType !== eventType) {
      continue;
    }
    const stage = stageById.get(rule.stageId);
    if (stage !== undefined && !seen.has(stage.id)) {
      seen.add(stage.id);
      stages.push(stage);
    }
  }
  return stages;
}

function toLldNodeMetrics(metrics: NodeMetrics): LldSimulatedNodeMetrics {
  return {
    activeCount: metrics.activeCount,
    queueDepth: metrics.queueDepth,
    maxQueueCapacity: metrics.maxQueueCapacity,
    utilization: metrics.utilization,
    processingLatencyMs: metrics.processingLatencyMs,
    errorCount: metrics.errorCount,
    health: metrics.health,
  };
}

function readNodeMetrics(
  frame: SimulationFrameState,
  hldNodeId: string
): LldSimulatedNodeMetrics | null {
  const nodeState = frame.nodes?.[hldNodeId];
  if (
    nodeState === undefined ||
    nodeState === null ||
    nodeState.metrics === undefined ||
    nodeState.metrics === null
  ) {
    return null;
  }
  return toLldNodeMetrics(nodeState.metrics);
}

function hasActiveNodeMetrics(
  metrics: LldSimulatedNodeMetrics | null
): boolean {
  if (metrics === null) {
    return false;
  }
  return (
    (Number.isFinite(metrics.activeCount) && metrics.activeCount > 0) ||
    (Number.isFinite(metrics.queueDepth) && metrics.queueDepth > 0)
  );
}

function getNodeActivityDemand(metrics: LldSimulatedNodeMetrics): number {
  const utilization = clamp01(metrics.utilization);
  const queueFraction =
    Number.isFinite(metrics.maxQueueCapacity) &&
    metrics.maxQueueCapacity > 0 &&
    Number.isFinite(metrics.queueDepth)
      ? clamp01(metrics.queueDepth / metrics.maxQueueCapacity)
      : 0;
  return Math.max(utilization, queueFraction);
}

interface EventStageAccumulator {
  readonly stage: LLDProcessingStage;
  readonly eventTypes: SimulationEventType[];
  readonly eventTypeSet: Set<SimulationEventType>;
  readonly eventIds: Set<string>;
  latestTimestampMs: number;
  latestSequenceId: number;
  latestEventId: string;
}

interface DerivedStageActivation {
  readonly stage: LLDProcessingStage;
  readonly intensity: number;
}

function isMoreRecentEventStage(
  candidate: EventStageAccumulator,
  current: EventStageAccumulator
): boolean {
  if (candidate.latestTimestampMs !== current.latestTimestampMs) {
    return candidate.latestTimestampMs > current.latestTimestampMs;
  }
  if (candidate.latestSequenceId !== current.latestSequenceId) {
    return candidate.latestSequenceId > current.latestSequenceId;
  }
  if (candidate.latestEventId !== current.latestEventId) {
    return compareText(candidate.latestEventId, current.latestEventId) < 0;
  }
  if (candidate.stage.order !== current.stage.order) {
    return candidate.stage.order < current.stage.order;
  }
  return compareText(candidate.stage.id, current.stage.id) < 0;
}

function eventActivationIntensity(
  latestTimestampMs: number,
  timeMs: number,
  windowMs: number
): number {
  if (windowMs <= 0) {
    return latestTimestampMs === timeMs ? 1 : 0;
  }
  const ageMs = Math.max(0, timeMs - latestTimestampMs);
  return clamp01(1 - ageMs / windowMs);
}

/**
 * Selects a deterministic subset of stages to project from real node activity.
 *
 * `activeFractionRange` is used only as a selection/weighting heuristic: stages
 * whose declared range contains the derived demand are candidates, otherwise
 * the nearest declared range wins. This never fabricates an internal metric.
 */
function selectDerivedStages(
  orderedStages: readonly LLDProcessingStage[],
  demand: number
): readonly LLDProcessingStage[] {
  const candidates = orderedStages.filter(
    (stage) => stage.componentIds.length > 0 || stage.connectionIds.length > 0
  );
  if (candidates.length === 0) {
    return [];
  }

  const withinRange: LLDProcessingStage[] = [];
  for (const stage of candidates) {
    const [start, end] = normalizeActiveFractionRange(
      stage.activeFractionRange
    );
    if (demand >= start && demand <= end) {
      withinRange.push(stage);
    }
  }
  if (withinRange.length > 0) {
    return withinRange;
  }

  let bestStage: LLDProcessingStage | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const stage of candidates) {
    const [start, end] = normalizeActiveFractionRange(
      stage.activeFractionRange
    );
    const midpoint = (start + end) / 2;
    const distance = Math.abs(midpoint - demand);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestStage = stage;
    }
  }
  return bestStage !== undefined ? [bestStage] : [];
}

function buildEventStageNote(
  accumulator: EventStageAccumulator,
  hldNodeId: string,
  timeMs: number,
  windowMs: number
): string {
  const latestAgeMs = Math.max(0, timeMs - accumulator.latestTimestampMs);
  const eventTypes = accumulator.eventTypes.join(", ");
  return `Activated by ${accumulator.eventIds.size} actual HLD simulation event(s) on node "${hldNodeId}" (types: ${eventTypes}; latest at ${String(
    accumulator.latestTimestampMs
  )}ms, ${String(latestAgeMs)}ms ago within the ${String(
    windowMs
  )}ms window). Intensity is derived from real event recency, not an instrumented internal metric.`;
}

function buildDerivedStageNote(
  stage: LLDProcessingStage,
  metrics: LldSimulatedNodeMetrics
): string {
  const [start, end] = normalizeActiveFractionRange(
    stage.activeFractionRange
  );
  return `Derived from mapped HLD node activity (activeCount=${String(
    metrics.activeCount
  )}, queueDepth=${String(metrics.queueDepth)}/${String(
    metrics.maxQueueCapacity
  )}, utilization=${String(
    metrics.utilization
  )}). The declared activeFractionRange [${String(start)}, ${String(
    end
  )}] is used only as a deterministic weighting heuristic; this stage is a projection, not an instrumented internal metric.`;
}

function collectOrderedIds(
  requestedIds: readonly string[],
  declarationOrder: readonly string[]
): string[] {
  const requested = new Set(requestedIds);
  const emitted = new Set<string>();
  const result: string[] = [];

  for (const id of declarationOrder) {
    if (requested.has(id) && !emitted.has(id)) {
      emitted.add(id);
      result.push(id);
    }
  }
  // Include any referenced id that is absent from the declaration list so a
  // malformed fixture cannot silently lose activation information.
  for (const id of requestedIds) {
    if (!emitted.has(id)) {
      emitted.add(id);
      result.push(id);
    }
  }
  return result;
}

function buildProjectionNote(args: {
  readonly hldNodeId: string;
  readonly windowMs: number;
  readonly matchingEventCount: number;
  readonly eventStageCount: number;
  readonly derivedStageCount: number;
  readonly nodeActivityObserved: boolean;
  readonly metrics: LldSimulatedNodeMetrics | null;
}): string {
  const parts: string[] = [];

  if (args.eventStageCount > 0) {
    parts.push(
      `Active stages come from ${String(
        args.matchingEventCount
      )} actual HLD simulation event(s) on node "${args.hldNodeId}" inside the ${String(
        args.windowMs
      )}ms look-back window.`
    );
  } else if (args.derivedStageCount > 0 && args.metrics !== null) {
    parts.push(
      `Active stages are derived from mapped HLD node activity (activeCount=${String(
        args.metrics.activeCount
      )}, queueDepth=${String(args.metrics.queueDepth)}/${String(
        args.metrics.maxQueueCapacity
      )}); this is a projection of real node metrics, not an instrumented internal stage trace.`
    );
  } else if (args.nodeActivityObserved) {
    parts.push(
      `Mapped HLD node activity was observed on node "${args.hldNodeId}", but no blueprint stage declares components or connections to project it onto; no stage is active.`
    );
  } else {
    parts.push(
      `No stage is active: no matching HLD simulation events on node "${args.hldNodeId}" and no mapped-node activity inside the ${String(
        args.windowMs
      )}ms look-back window.`
    );
  }

  if (args.metrics !== null) {
    parts.push(
      `Node metrics are copied verbatim from the mapped HLD simulation node "${args.hldNodeId}".`
    );
  } else {
    parts.push(
      `Mapped HLD simulation node "${args.hldNodeId}" is absent from this frame, so no node metrics are reported.`
    );
  }

  parts.push(PROJECTION_METRICS_DISCLAIMER);
  return parts.join(" ");
}

/**
 * Deterministically projects a Phase 3 simulation frame onto an LLD blueprint.
 *
 * Only real simulation outputs are consumed:
 * - Node metrics are copied verbatim from `frame.nodes[hldNodeId]`.
 * - Stage activation comes from real events on `hldNodeId` in the inclusive
 *   `[timeMs - eventWindowMs, timeMs]` window, or (when no event-derived stage
 *   exists) from real `activeCount` / `queueDepth` activity.
 *
 * The function has no clocks, randomness, caches, or mutation. The same frame and
 * inputs always produce a deeply equal projection, including after backward scrubbing.
 */
export function projectLldSimulation(
  input: LldSimulationProjectionInput
): LldSimulationProjection {
  const { blueprint, frame, hldNodeId } = input;
  const windowMs = getLldStageActivationWindowMs(input.eventWindowMs);
  const timeMs = resolveFrameTimeMs(frame);

  const orderedStages = blueprint.processingStages
    .slice()
    .sort(
      (a, b) => a.order - b.order || compareText(a.id, b.id)
    );
  const stageById = buildStageLookup(blueprint);
  const metrics = readNodeMetrics(frame, hldNodeId);
  const nodeActivityObserved = hasActiveNodeMetrics(metrics);

  const activationWindow = getLldStageActivationWindow({
    frame,
    hldNodeId,
    timeMs,
    eventWindowMs: windowMs,
  });

  const eventAccumulators = new Map<string, EventStageAccumulator>();
  for (const event of activationWindow.events) {
    for (const rule of blueprint.simulationMapping.eventToStageRules) {
      if (rule.eventType !== event.type) {
        continue;
      }
      const stage = stageById.get(rule.stageId);
      if (stage === undefined) {
        continue;
      }

      let accumulator = eventAccumulators.get(stage.id);
      if (accumulator === undefined) {
        accumulator = {
          stage,
          eventTypes: [],
          eventTypeSet: new Set<SimulationEventType>(),
          eventIds: new Set<string>(),
          latestTimestampMs: event.timestampMs,
          latestSequenceId: event.sequenceId,
          latestEventId: event.id,
        };
        eventAccumulators.set(stage.id, accumulator);
      }

      if (!accumulator.eventTypeSet.has(event.type)) {
        accumulator.eventTypeSet.add(event.type);
        accumulator.eventTypes.push(event.type);
      }
      accumulator.eventIds.add(event.id);

      if (
        event.timestampMs > accumulator.latestTimestampMs ||
        (event.timestampMs === accumulator.latestTimestampMs &&
          (event.sequenceId > accumulator.latestSequenceId ||
            (event.sequenceId === accumulator.latestSequenceId &&
              compareText(event.id, accumulator.latestEventId) < 0)))
      ) {
        accumulator.latestTimestampMs = event.timestampMs;
        accumulator.latestSequenceId = event.sequenceId;
        accumulator.latestEventId = event.id;
      }
    }
  }

  // Derived node-metric activation is a fallback for frames with real node
  // activity but no event-derived stage, keeping event evidence authoritative.
  const derivedActivations: DerivedStageActivation[] = [];
  if (
    eventAccumulators.size === 0 &&
    nodeActivityObserved &&
    metrics !== null
  ) {
    const demand = getNodeActivityDemand(metrics);
    for (const stage of selectDerivedStages(orderedStages, demand)) {
      const [start, end] = normalizeActiveFractionRange(
        stage.activeFractionRange
      );
      derivedActivations.push({
        stage,
        intensity: clamp01(start + (end - start) * demand),
      });
    }
  }

  let activeStageId: string | null = null;
  if (eventAccumulators.size > 0) {
    let best: EventStageAccumulator | undefined;
    for (const accumulator of eventAccumulators.values()) {
      if (best === undefined || isMoreRecentEventStage(accumulator, best)) {
        best = accumulator;
      }
    }
    activeStageId = best !== undefined ? best.stage.id : null;
  } else if (derivedActivations.length > 0) {
    activeStageId = derivedActivations[0]?.stage.id ?? null;
  }

  const activationByStageId = new Map<string, LldStageActivation>();
  for (const accumulator of eventAccumulators.values()) {
    activationByStageId.set(accumulator.stage.id, {
      stageId: accumulator.stage.id,
      stageName: accumulator.stage.name,
      componentIds: accumulator.stage.componentIds.slice(),
      connectionIds: accumulator.stage.connectionIds.slice(),
      eventTypes: accumulator.eventTypes.slice(),
      intensity: eventActivationIntensity(
        accumulator.latestTimestampMs,
        timeMs,
        windowMs
      ),
      source: "simulation-event",
      note: buildEventStageNote(
        accumulator,
        hldNodeId,
        timeMs,
        windowMs
      ),
    });
  }
  for (const derived of derivedActivations) {
    if (activationByStageId.has(derived.stage.id) || metrics === null) {
      continue;
    }
    activationByStageId.set(derived.stage.id, {
      stageId: derived.stage.id,
      stageName: derived.stage.name,
      componentIds: derived.stage.componentIds.slice(),
      connectionIds: derived.stage.connectionIds.slice(),
      eventTypes: [],
      intensity: clamp01(derived.intensity),
      source: "node-metrics",
      note: buildDerivedStageNote(derived.stage, metrics),
    });
  }

  const stageActivations: LldStageActivation[] = [];
  for (const stage of orderedStages) {
    const activation = activationByStageId.get(stage.id);
    if (activation !== undefined) {
      stageActivations.push(activation);
    }
  }

  const requestedComponentIds: string[] = [];
  const requestedConnectionIds: string[] = [];
  for (const activation of stageActivations) {
    requestedComponentIds.push(...activation.componentIds);
    requestedConnectionIds.push(...activation.connectionIds);
  }

  const activeComponentIds = collectOrderedIds(
    requestedComponentIds,
    blueprint.internalComponents.map((component) => component.id)
  );
  const activeConnectionIds = collectOrderedIds(
    requestedConnectionIds,
    blueprint.internalConnections.map((connection) => connection.id)
  );

  return {
    blueprintId: blueprint.id,
    hldNodeId,
    timeMs,
    activeStageId,
    activeStageIds: stageActivations.map((activation) => activation.stageId),
    activeComponentIds,
    activeConnectionIds,
    stageActivations,
    nodeMetrics: metrics,
    simulatedMetricsAvailable: metrics !== null,
    note: buildProjectionNote({
      hldNodeId,
      windowMs,
      matchingEventCount: activationWindow.events.length,
      eventStageCount: eventAccumulators.size,
      derivedStageCount: derivedActivations.length,
      nodeActivityObserved,
      metrics,
    }),
  };
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (
    typeof left !== "object" ||
    left === null ||
    typeof right !== "object" ||
    right === null
  ) {
    return false;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) {
      return false;
    }
    if (left.length !== right.length) {
      return false;
    }
    for (let i = 0; i < left.length; i++) {
      if (!deepEqual(left[i], right[i])) {
        return false;
      }
    }
    return true;
  }

  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) {
      return false;
    }
    if (!deepEqual(leftRecord[key], rightRecord[key])) {
      return false;
    }
  }
  return true;
}

/** Structural deep equality for two deterministic LLD simulation projections. */
export function compareLldProjections(
  a: LldSimulationProjection,
  b: LldSimulationProjection
): boolean {
  return deepEqual(a, b);
}
