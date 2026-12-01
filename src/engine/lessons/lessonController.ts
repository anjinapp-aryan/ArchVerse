import type {
  NodeSimulationState,
  SimulationEvent,
  SimulationFrameState,
  SimulationHealth,
  SimulationNodeRole,
} from "@/engine/simulation/simulationTypes";
import type {
  LessonChapter,
  LessonDefinition,
  LessonMode,
  LessonStep,
} from "./lessonTypes";

export const MAX_MATCHED_EVENTS = 12;

export interface ActiveChapterAndStep {
  readonly chapter: LessonChapter;
  readonly step: LessonStep;
  readonly globalStepIndex: number;
  readonly totalSteps: number;
}

export interface AdjacentStepsResult {
  readonly prevStep: LessonStep | null;
  readonly nextStep: LessonStep | null;
  readonly currentIndex: number;
  readonly totalSteps: number;
}

export interface DeriveLessonStateOptions {
  readonly completedChapterIds?: ReadonlySet<string>;
  readonly answeredChecks?: Readonly<Record<string, string>>;
  readonly mode?: LessonMode;
}

export interface ComponentHealthSummary {
  readonly nodeId: string;
  readonly label: string;
  readonly role: SimulationNodeRole;
  readonly health: SimulationHealth;
  readonly latencyMs: number;
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly activeCount: number;
  readonly requestCount: number;
  readonly errorCount: number;
  readonly utilization: number;
}

export interface DerivedLessonState {
  readonly activeChapter: LessonChapter;
  readonly activeStep: LessonStep;
  readonly globalStepIndex: number;
  readonly totalSteps: number;
  readonly progressRatio: number;
  readonly matchedEvents: readonly SimulationEvent[];
  readonly activeComponentHealth: readonly ComponentHealthSummary[];
  readonly isLessonCompleted: boolean;
  readonly mode: LessonMode;
  readonly prevStep: LessonStep | null;
  readonly nextStep: LessonStep | null;
}

export interface InstantaneousMetrics {
  readonly activePackets: number;
  readonly totalQueueDepth: number;
  readonly totalQueueCapacity: number;
  readonly healthyNodes: number;
  readonly degradedNodes: number;
  readonly offlineNodes: number;
}

export interface WindowedMetrics {
  readonly throughputRps: number;
  readonly endToEndLatencyMs: number;
  readonly windowMs: number;
}

export interface AverageMetrics {
  readonly p95LatencyMs: number;
  readonly avgNodeLatencyMs: number;
}

export interface CumulativeMetrics {
  readonly requestCount: number;
  readonly successfulCount: number;
  readonly failedCount: number;
  readonly inFlightCount: number;
}

export interface TelemetryMetricsBreakdown {
  readonly instantaneous: InstantaneousMetrics;
  readonly windowed3s: WindowedMetrics;
  readonly average: AverageMetrics;
  readonly cumulative: CumulativeMetrics;
}

export interface DegradedNodeSummary {
  readonly nodeId: string;
  readonly label: string;
  readonly health: SimulationHealth;
  readonly latencyMs: number;
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly errorCount: number;
}

export interface BottleneckNodeSummary {
  readonly nodeId: string;
  readonly label: string;
  readonly health: SimulationHealth;
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly queueSaturation: number;
  readonly latencyMs: number;
  readonly utilization: number;
}

export interface ExperimentComparisonResult {
  readonly baselineScenarioId: SimulationFrameState["scenarioId"];
  readonly baselineScenarioName: string;
  readonly experimentScenarioId: SimulationFrameState["scenarioId"];
  readonly experimentScenarioName: string;
  readonly endToEndLatencyDeltaMs: number;
  readonly p95LatencyDeltaMs: number;
  readonly throughputDeltaRps: number;
  readonly queueDepthDelta: number;
  readonly failedCountDelta: number;
  readonly degradedOrOfflineNodes: readonly DegradedNodeSummary[];
  readonly bottleneckNode: BottleneckNodeSummary | null;
  readonly summaryText: string;
}

interface FlattenedStepEntry {
  readonly chapter: LessonChapter;
  readonly step: LessonStep;
  readonly globalStepIndex: number;
}

function roundTo1Decimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function roundTo2Decimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundTo3Decimals(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clampTimeMs(timeMs: number, durationMs: number): number {
  if (!Number.isFinite(timeMs) || timeMs <= 0) {
    return 0;
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }
  return Math.min(timeMs, durationMs);
}

function flattenLessonSteps(lesson: LessonDefinition): readonly FlattenedStepEntry[] {
  const entries: FlattenedStepEntry[] = [];
  let globalStepIndex = 0;

  for (const chapter of lesson.chapters) {
    for (const step of chapter.steps) {
      entries.push({
        chapter,
        step,
        globalStepIndex,
      });
      globalStepIndex += 1;
    }
  }

  return entries;
}

function compareEventsNewestFirst(a: SimulationEvent, b: SimulationEvent): number {
  return (
    b.timestampMs - a.timestampMs ||
    b.sequenceId - a.sequenceId ||
    b.id.localeCompare(a.id)
  );
}

function eventTouchesComponent(
  event: SimulationEvent,
  componentSet: ReadonlySet<string>
): boolean {
  if (componentSet.has(event.nodeId)) {
    return true;
  }
  if (
    "targetNodeId" in event &&
    typeof event.targetNodeId === "string" &&
    componentSet.has(event.targetNodeId)
  ) {
    return true;
  }
  if (
    "sourceNodeId" in event &&
    typeof event.sourceNodeId === "string" &&
    componentSet.has(event.sourceNodeId)
  ) {
    return true;
  }
  if (
    "fromNodeId" in event &&
    typeof event.fromNodeId === "string" &&
    componentSet.has(event.fromNodeId)
  ) {
    return true;
  }
  return false;
}

function evaluateLessonCompletion(
  lesson: LessonDefinition,
  completedChapterIds?: ReadonlySet<string>,
  answeredChecks?: Readonly<Record<string, string>>
): boolean {
  const effectiveCompleted = new Set<string>(completedChapterIds ?? []);
  const validChapterIds = new Set<string>();

  for (const chapter of lesson.chapters) {
    validChapterIds.add(chapter.id);
    const quiz = chapter.knowledgeCheck;

    if (quiz && answeredChecks) {
      const selectedOption =
        answeredChecks[quiz.id] ?? answeredChecks[chapter.id];
      const quizPassed = selectedOption === quiz.correctOptionId;

      if (chapter.completionCondition.kind === "steps-or-quiz" && quizPassed) {
        effectiveCompleted.add(chapter.id);
      }
      if (chapter.completionCondition.requiresKnowledgeCheck && !quizPassed) {
        effectiveCompleted.delete(chapter.id);
      }
    }
  }

  let completedValidCount = 0;
  for (const chapterId of effectiveCompleted) {
    if (validChapterIds.has(chapterId)) {
      completedValidCount += 1;
    }
  }

  if (completedValidCount < lesson.completionCondition.minimumChaptersCompleted) {
    return false;
  }

  return lesson.completionCondition.requiredChapterIds.every((requiredId) =>
    effectiveCompleted.has(requiredId)
  );
}

function formatSignedNumber(value: number, decimals: number): string {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const sign = normalized > 0 ? "+" : "";
  return `${sign}${normalized.toFixed(decimals)}`;
}

function formatSignedInteger(value: number): string {
  const truncated = Math.trunc(value);
  const normalized = Object.is(truncated, -0) ? 0 : truncated;
  const sign = normalized > 0 ? "+" : "";
  return `${sign}${normalized}`;
}

/**
 * Deterministically maps any `timeMs` in `[0, lesson.durationMs]` to its
 * active `LessonChapter` and `LessonStep`, selecting the final step of the
 * final chapter when `timeMs >= lesson.durationMs`.
 */
export function resolveActiveChapterAndStep(
  lesson: LessonDefinition,
  timeMs: number
): ActiveChapterAndStep {
  const flatSteps = flattenLessonSteps(lesson);
  const totalSteps = flatSteps.length;

  if (totalSteps === 0) {
    throw new Error(`Lesson "${lesson.id}" contains no chapters or steps`);
  }

  const clampedTimeMs = clampTimeMs(timeMs, lesson.durationMs);
  const lastEntry = flatSteps[totalSteps - 1]!;

  if (clampedTimeMs >= lesson.durationMs) {
    return {
      chapter: lastEntry.chapter,
      step: lastEntry.step,
      globalStepIndex: lastEntry.globalStepIndex,
      totalSteps,
    };
  }

  for (const entry of flatSteps) {
    if (
      clampedTimeMs >= entry.step.startMs &&
      clampedTimeMs < entry.step.endMs
    ) {
      return {
        chapter: entry.chapter,
        step: entry.step,
        globalStepIndex: entry.globalStepIndex,
        totalSteps,
      };
    }
  }

  // Fallback for non-contiguous boundaries: pick the latest step whose startMs <= clampedTimeMs.
  let fallback = flatSteps[0]!;
  for (const entry of flatSteps) {
    if (entry.step.startMs <= clampedTimeMs) {
      fallback = entry;
    } else {
      break;
    }
  }

  return {
    chapter: fallback.chapter,
    step: fallback.step,
    globalStepIndex: fallback.globalStepIndex,
    totalSteps,
  };
}

/**
 * Resolves ordered previous/next step navigation across all chapters in `lesson`.
 */
export function getAdjacentSteps(
  lesson: LessonDefinition,
  stepId: string
): AdjacentStepsResult {
  const flatSteps = flattenLessonSteps(lesson);
  const totalSteps = flatSteps.length;
  const currentIndex = flatSteps.findIndex((entry) => entry.step.id === stepId);

  if (currentIndex === -1) {
    return {
      prevStep: null,
      nextStep: null,
      currentIndex: -1,
      totalSteps,
    };
  }

  const prevEntry = currentIndex > 0 ? flatSteps[currentIndex - 1] : undefined;
  const nextEntry =
    currentIndex < totalSteps - 1 ? flatSteps[currentIndex + 1] : undefined;

  return {
    prevStep: prevEntry?.step ?? null,
    nextStep: nextEntry?.step ?? null,
    currentIndex,
    totalSteps,
  };
}

/**
 * Derives the full guided/exploration lesson state strictly from `LessonDefinition`
 * and live Phase 3 `SimulationFrameState` at `simFrame.time.currentMs`.
 */
export function deriveLessonState(
  lesson: LessonDefinition,
  simFrame: SimulationFrameState,
  options?: DeriveLessonStateOptions
): DerivedLessonState {
  const currentTimeMs = clampTimeMs(simFrame.time.currentMs, lesson.durationMs);
  const {
    chapter: activeChapter,
    step: activeStep,
    globalStepIndex,
    totalSteps,
  } = resolveActiveChapterAndStep(lesson, currentTimeMs);

  const { prevStep, nextStep } = getAdjacentSteps(lesson, activeStep.id);

  const progressRatio =
    lesson.durationMs > 0
      ? Math.min(1, Math.max(0, currentTimeMs / lesson.durationMs))
      : 0;

  const stepEventTypeSet = new Set(activeStep.eventTypes);
  const stepComponentSet = new Set(activeStep.highlightComponentIds);
  const frameTimeLimitMs = Number.isFinite(simFrame.time.currentMs)
    ? simFrame.time.currentMs
    : currentTimeMs;

  const matchedEvents = simFrame.events
    .filter(
      (event) =>
        event.timestampMs <= frameTimeLimitMs &&
        (stepEventTypeSet.has(event.type) ||
          eventTouchesComponent(event, stepComponentSet))
    )
    .sort(compareEventsNewestFirst)
    .slice(0, MAX_MATCHED_EVENTS);

  const activeComponentHealth: ComponentHealthSummary[] = [];
  const seenComponents = new Set<string>();

  for (const componentId of activeStep.highlightComponentIds) {
    if (seenComponents.has(componentId)) {
      continue;
    }
    seenComponents.add(componentId);

    const nodeState = simFrame.nodes[componentId];
    if (nodeState !== undefined) {
      activeComponentHealth.push({
        nodeId: nodeState.nodeId,
        label: nodeState.label,
        role: nodeState.role,
        health: nodeState.metrics.health,
        latencyMs: nodeState.metrics.processingLatencyMs,
        queueDepth: nodeState.metrics.queueDepth,
        maxQueueCapacity: nodeState.metrics.maxQueueCapacity,
        activeCount: nodeState.metrics.activeCount,
        requestCount: nodeState.metrics.requestCount,
        errorCount: nodeState.metrics.errorCount,
        utilization: nodeState.metrics.utilization,
      });
    }
  }

  const isLessonCompleted = evaluateLessonCompletion(
    lesson,
    options?.completedChapterIds,
    options?.answeredChecks
  );

  return {
    activeChapter,
    activeStep,
    globalStepIndex,
    totalSteps,
    progressRatio,
    matchedEvents,
    activeComponentHealth,
    isLessonCompleted,
    mode: options?.mode ?? "guided",
    prevStep,
    nextStep,
  };
}

/**
 * Categorizes live `SimulationFrameState` metrics into instantaneous,
 * sliding-window, average/tail, and cumulative buckets without hardcoding values.
 */
export function extractMetricsBreakdown(
  frame: SimulationFrameState
): TelemetryMetricsBreakdown {
  const nodeStates = Object.values(frame.nodes);

  let totalQueueDepth = 0;
  let totalQueueCapacity = 0;
  let healthyNodes = 0;
  let degradedNodes = 0;
  let offlineNodes = 0;
  let nonOfflineLatencySum = 0;
  let nonOfflineNodeCount = 0;

  for (const node of nodeStates) {
    totalQueueDepth += node.metrics.queueDepth;
    totalQueueCapacity += node.metrics.maxQueueCapacity;

    if (node.metrics.health === "healthy") {
      healthyNodes += 1;
    } else if (node.metrics.health === "degraded") {
      degradedNodes += 1;
    } else {
      offlineNodes += 1;
    }

    if (node.metrics.health !== "offline") {
      nonOfflineLatencySum += node.metrics.processingLatencyMs;
      nonOfflineNodeCount += 1;
    }
  }

  const avgNodeLatencyMs =
    nonOfflineNodeCount > 0
      ? roundTo1Decimal(nonOfflineLatencySum / nonOfflineNodeCount)
      : 0;

  const { networkMetrics } = frame;
  const inFlightCount = Math.max(
    0,
    networkMetrics.requestCount -
      networkMetrics.successfulCount -
      networkMetrics.failedCount
  );

  return {
    instantaneous: {
      activePackets: networkMetrics.activePackets,
      totalQueueDepth,
      totalQueueCapacity,
      healthyNodes,
      degradedNodes,
      offlineNodes,
    },
    windowed3s: {
      throughputRps: networkMetrics.throughputRps,
      endToEndLatencyMs: networkMetrics.endToEndLatencyMs,
      windowMs: networkMetrics.metricsWindowMs,
    },
    average: {
      p95LatencyMs: networkMetrics.p95LatencyMs,
      avgNodeLatencyMs,
    },
    cumulative: {
      requestCount: networkMetrics.requestCount,
      successfulCount: networkMetrics.successfulCount,
      failedCount: networkMetrics.failedCount,
      inFlightCount,
    },
  };
}

function computeQueueSaturation(node: NodeSimulationState): number {
  if (node.metrics.maxQueueCapacity <= 0) {
    return 0;
  }
  return node.metrics.queueDepth / node.metrics.maxQueueCapacity;
}

function selectBottleneckNode(
  nodeStates: readonly NodeSimulationState[]
): BottleneckNodeSummary | null {
  if (nodeStates.length === 0) {
    return null;
  }

  let best = nodeStates[0]!;
  let bestSaturation = computeQueueSaturation(best);

  for (let i = 1; i < nodeStates.length; i++) {
    const candidate = nodeStates[i]!;
    const candidateSaturation = computeQueueSaturation(candidate);

    const isHigherSaturation = candidateSaturation > bestSaturation;
    const isSameSaturation = candidateSaturation === bestSaturation;
    const isHigherLatency =
      candidate.metrics.processingLatencyMs > best.metrics.processingLatencyMs;
    const isSameLatency =
      candidate.metrics.processingLatencyMs === best.metrics.processingLatencyMs;
    const isHigherUtilization =
      candidate.metrics.utilization > best.metrics.utilization;
    const isSameUtilization =
      candidate.metrics.utilization === best.metrics.utilization;
    const isHigherErrorCount =
      candidate.metrics.errorCount > best.metrics.errorCount;
    const isSameErrorCount =
      candidate.metrics.errorCount === best.metrics.errorCount;

    if (
      isHigherSaturation ||
      (isSameSaturation && isHigherLatency) ||
      (isSameSaturation && isSameLatency && isHigherUtilization) ||
      (isSameSaturation &&
        isSameLatency &&
        isSameUtilization &&
        isHigherErrorCount) ||
      (isSameSaturation &&
        isSameLatency &&
        isSameUtilization &&
        isSameErrorCount &&
        candidate.nodeId.localeCompare(best.nodeId) < 0)
    ) {
      best = candidate;
      bestSaturation = candidateSaturation;
    }
  }

  return {
    nodeId: best.nodeId,
    label: best.label,
    health: best.metrics.health,
    queueDepth: best.metrics.queueDepth,
    maxQueueCapacity: best.metrics.maxQueueCapacity,
    queueSaturation: roundTo3Decimals(bestSaturation),
    latencyMs: best.metrics.processingLatencyMs,
    utilization: best.metrics.utilization,
  };
}

/**
 * Computes exact quantitative deltas between a baseline `SimulationFrameState`
 * and an experiment `SimulationFrameState`, identifying degraded/offline nodes,
 * the primary bottleneck node, and a factual summary derived strictly from deltas.
 */
export function compareExperimentFrames(
  baseline: SimulationFrameState,
  experiment: SimulationFrameState
): ExperimentComparisonResult {
  const baseBreakdown = extractMetricsBreakdown(baseline);
  const expBreakdown = extractMetricsBreakdown(experiment);

  const endToEndLatencyDeltaMs = roundTo1Decimal(
    experiment.networkMetrics.endToEndLatencyMs -
      baseline.networkMetrics.endToEndLatencyMs
  );
  const p95LatencyDeltaMs = roundTo1Decimal(
    experiment.networkMetrics.p95LatencyMs -
      baseline.networkMetrics.p95LatencyMs
  );
  const throughputDeltaRps = roundTo2Decimals(
    experiment.networkMetrics.throughputRps -
      baseline.networkMetrics.throughputRps
  );
  const queueDepthDelta =
    expBreakdown.instantaneous.totalQueueDepth -
    baseBreakdown.instantaneous.totalQueueDepth;
  const failedCountDelta =
    experiment.networkMetrics.failedCount - baseline.networkMetrics.failedCount;

  const experimentNodes = Object.values(experiment.nodes);

  const degradedOrOfflineNodes: DegradedNodeSummary[] = experimentNodes
    .filter(
      (node) =>
        node.metrics.health === "degraded" || node.metrics.health === "offline"
    )
    .sort((a, b) => {
      if (a.metrics.health !== b.metrics.health) {
        return a.metrics.health === "offline" ? -1 : 1;
      }
      return a.nodeId.localeCompare(b.nodeId);
    })
    .map((node) => ({
      nodeId: node.nodeId,
      label: node.label,
      health: node.metrics.health,
      latencyMs: node.metrics.processingLatencyMs,
      queueDepth: node.metrics.queueDepth,
      maxQueueCapacity: node.metrics.maxQueueCapacity,
      errorCount: node.metrics.errorCount,
    }));

  const bottleneckNode = selectBottleneckNode(experimentNodes);

  const deltaParts = [
    `end-to-end latency ${formatSignedNumber(endToEndLatencyDeltaMs, 1)} ms`,
    `p95 latency ${formatSignedNumber(p95LatencyDeltaMs, 1)} ms`,
    `throughput ${formatSignedNumber(throughputDeltaRps, 2)} req/s`,
    `queue depth ${formatSignedInteger(queueDepthDelta)}`,
    `failed requests ${formatSignedInteger(failedCountDelta)}`,
  ];

  let summaryText = `${experiment.scenarioName} vs ${baseline.scenarioName}: ${deltaParts.join(", ")}.`;

  if (degradedOrOfflineNodes.length > 0) {
    const affectedText = degradedOrOfflineNodes
      .map((node) => `${node.label} (${node.health})`)
      .join(", ");
    summaryText += ` Unhealthy nodes: ${affectedText}.`;
  }

  if (bottleneckNode !== null) {
    const saturationPct = Math.round(bottleneckNode.queueSaturation * 100);
    summaryText += ` Bottleneck: ${bottleneckNode.label} (${saturationPct}% queue saturation, ${bottleneckNode.latencyMs.toFixed(1)} ms latency).`;
  }

  return {
    baselineScenarioId: baseline.scenarioId,
    baselineScenarioName: baseline.scenarioName,
    experimentScenarioId: experiment.scenarioId,
    experimentScenarioName: experiment.scenarioName,
    endToEndLatencyDeltaMs,
    p95LatencyDeltaMs,
    throughputDeltaRps,
    queueDepthDelta,
    failedCountDelta,
    degradedOrOfflineNodes,
    bottleneckNode,
    summaryText,
  };
}
