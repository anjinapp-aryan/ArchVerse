import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  EventLogBuilder,
  getEventsUpTo,
  getRecentEvents,
  type EventLogSnapshot,
} from "./eventScheduler";
import {
  computeNetworkMetrics,
  computeNodeMetrics,
  type NodeMetricAccumulator,
} from "./metricsEngine";
import {
  evaluateActivePackets,
  type PacketTransitSpan,
} from "./packetTrajectory";
import { createSeededRng, quantizeMs } from "./prng";
import { getScenarioPreset, resolveEffectiveConfig } from "./scenarios";
import { DEFAULT_DEMO_TOPOLOGY_CONFIG } from "./simulationSchema";
import type {
  CacheFlushRule,
  FaultScheduleRule,
  LinkFaultRule,
  TrafficWindowRule,
  NodeSimulationState,
  SimulationConfig,
  SimulationConnection,
  SimulationHealth,
  SimulationNode,
  SimulationRequest,
  SimulationScenario,
  SimulationFrameState,
} from "./simulationTypes";
import {
  buildSimulationCacheKey,
  SnapshotCache,
  type SnapshotCacheStats,
} from "./snapshotCache";

const FIRST_ARRIVAL_MS = 100;
const PHASE_COUNT = 4;

const STANDARD_NODE_IDS = {
  gateway: "ingress-gateway",
  compute: "compute-rack",
  cache: "cache-node",
  storage: "storage-stack",
} as const;

const REQUEST_JOURNEY_TOPOLOGY_ID = "lesson-request-journey";

const REQUEST_JOURNEY_BACKENDS = [
  "user-service",
  "product-service",
  "order-service",
] as const;

type RequestJourneyBackendId = (typeof REQUEST_JOURNEY_BACKENDS)[number];

type ReturnHopAction =
  | "complete"
  | "dns-to-cdn"
  | "cache-miss-to-replica"
  | "order-verify-to-db";

type ProcessingStage =
  | { readonly kind: "standard-gateway" }
  | { readonly kind: "standard-compute" }
  | { readonly kind: "standard-cache" }
  | { readonly kind: "standard-storage" }
  | { readonly kind: "generic-node"; readonly chainIndex: number }
  | { readonly kind: "rj-client" }
  | { readonly kind: "rj-dns" }
  | { readonly kind: "rj-cdn" }
  | { readonly kind: "rj-gateway" }
  | { readonly kind: "rj-lb" }
  | { readonly kind: "rj-user-service" }
  | { readonly kind: "rj-product-service" }
  | { readonly kind: "rj-order-service" }
  | { readonly kind: "rj-order-verify" }
  | {
      readonly kind: "rj-cache";
      readonly caller: "user-service" | "product-service";
    }
  | {
      readonly kind: "rj-db";
      readonly returnVia: "user-service" | "order-service";
    }
  | { readonly kind: "rj-replica-read" }
  | { readonly kind: "rj-db-replica" }
  | { readonly kind: "rj-broker" }
  | { readonly kind: "rj-queue" }
  | { readonly kind: "rj-worker" }
  | { readonly kind: "rj-worker-replica" };

function isAsyncStage(stage: ProcessingStage): boolean {
  return (
    stage.kind === "rj-db-replica" ||
    stage.kind === "rj-broker" ||
    stage.kind === "rj-queue" ||
    stage.kind === "rj-worker" ||
    stage.kind === "rj-worker-replica"
  );
}

interface ScheduledArrival {
  readonly requestId: string;
  readonly sequence: number;
  readonly arrivalTimeMs: number;
  readonly willHitCache: boolean;
}

interface WorkerTask {
  readonly requestId: string;
  readonly requestSequence: number;
  readonly stage: ProcessingStage;
  readonly arrivedAtNodeMs: number;
  readonly startedAtMs: number;
  readonly processingDurationMs: number;
  readonly completesAtMs: number;
}

interface QueuedTask {
  readonly requestId: string;
  readonly requestSequence: number;
  readonly stage: ProcessingStage;
  readonly arrivedAtNodeMs: number;
}

interface InternalNodeState {
  readonly node: SimulationNode;
  health: SimulationHealth;
  effectiveProcessingMs: number;
  requestCount: number;
  completedCount: number;
  errorCount: number;
  latencySumMs: number;
  latencySamples: number;
  queueEventCounter: number;
  activeFaultIds: string[];
  workers: WorkerTask[];
  queue: QueuedTask[];
}

interface InternalRequestRecord {
  request: SimulationRequest;
  readonly willHitCache: boolean;
  nextHopIndex: number;
}

interface InFlightHop {
  readonly packetId: string;
  readonly requestId: string;
  readonly requestSequence: number;
  readonly connectionId: string;
  readonly sourceNodeId: string;
  readonly targetNodeId: string;
  readonly arrivalTimeMs: number;
  readonly direction: "forward" | "return";
  readonly forwardStage?: ProcessingStage;
  readonly returnRemainingPath?: readonly string[];
  readonly isFinalReturn?: boolean;
  readonly returnAction?: ReturnHopAction;
  readonly isAsync?: boolean;
}

interface SimulationSnapshot {
  readonly tickIndex: number;
  readonly tickTimeMs: number;
  readonly nextArrivalIndex: number;
  readonly nodeStates: Record<string, InternalNodeState>;
  readonly requestRecords: Record<string, InternalRequestRecord>;
  readonly requestOrder: string[];
  readonly inFlightHops: InFlightHop[];
  readonly packetSpans: PacketTransitSpan[];
  readonly eventLog: EventLogSnapshot;
}

interface WorkingSimulationState {
  tickIndex: number;
  tickTimeMs: number;
  nextArrivalIndex: number;
  nodeStates: Record<string, InternalNodeState>;
  requestRecords: Record<string, InternalRequestRecord>;
  requestOrder: string[];
  inFlightHops: InFlightHop[];
  packetSpans: PacketTransitSpan[];
  eventLog: EventLogBuilder;
}

interface TopologyPlan {
  readonly isStandard4Node: boolean;
  readonly isRequestJourney: boolean;
  readonly entryNodeId: string;
  readonly genericChainNodeIds: readonly string[];
  readonly genericChainConnections: readonly SimulationConnection[];
}

function findConnection(
  connections: readonly SimulationConnection[],
  sourceNodeId: string,
  targetNodeId: string
): SimulationConnection | undefined {
  for (let i = 0; i < connections.length; i++) {
    const conn = connections[i];
    if (
      conn !== undefined &&
      conn.sourceNodeId === sourceNodeId &&
      conn.targetNodeId === targetNodeId
    ) {
      return conn;
    }
  }
  return undefined;
}

function buildTopologyPlan(config: SimulationConfig): TopologyPlan {
  const nodeMap = new Map<string, SimulationNode>();
  for (const node of config.nodes) {
    nodeMap.set(node.id, node);
  }

  const hasStandardNodes =
    nodeMap.has(STANDARD_NODE_IDS.gateway) &&
    nodeMap.has(STANDARD_NODE_IDS.compute) &&
    nodeMap.has(STANDARD_NODE_IDS.cache) &&
    nodeMap.has(STANDARD_NODE_IDS.storage);

  const hasStandardConnections =
    findConnection(
      config.connections,
      STANDARD_NODE_IDS.gateway,
      STANDARD_NODE_IDS.compute
    ) !== undefined &&
    findConnection(
      config.connections,
      STANDARD_NODE_IDS.compute,
      STANDARD_NODE_IDS.cache
    ) !== undefined &&
    findConnection(
      config.connections,
      STANDARD_NODE_IDS.compute,
      STANDARD_NODE_IDS.storage
    ) !== undefined &&
    findConnection(
      config.connections,
      STANDARD_NODE_IDS.cache,
      STANDARD_NODE_IDS.storage
    ) !== undefined;

  if (hasStandardNodes && hasStandardConnections) {
    return {
      isStandard4Node: true,
      isRequestJourney: false,
      entryNodeId: STANDARD_NODE_IDS.gateway,
      genericChainNodeIds: [
        STANDARD_NODE_IDS.gateway,
        STANDARD_NODE_IDS.compute,
        STANDARD_NODE_IDS.cache,
        STANDARD_NODE_IDS.storage,
      ],
      genericChainConnections: [],
    };
  }

  if (
    config.id === REQUEST_JOURNEY_TOPOLOGY_ID &&
    nodeMap.has("client-cluster")
  ) {
    return {
      isStandard4Node: false,
      isRequestJourney: true,
      entryNodeId: "client-cluster",
      genericChainNodeIds: [],
      genericChainConnections: [],
    };
  }

  const gatewayNode =
    config.nodes.find((node) => node.role === "gateway") ?? config.nodes[0];
  const entryNodeId = gatewayNode ? gatewayNode.id : "";

  const chainNodeIds: string[] = [];
  const chainConnections: SimulationConnection[] = [];
  const visited = new Set<string>();

  if (entryNodeId.length > 0) {
    let currentId = entryNodeId;
    chainNodeIds.push(currentId);
    visited.add(currentId);

    while (true) {
      const nextConn = config.connections.find(
        (conn) =>
          conn.sourceNodeId === currentId && !visited.has(conn.targetNodeId)
      );
      if (nextConn === undefined) {
        break;
      }
      chainConnections.push(nextConn);
      chainNodeIds.push(nextConn.targetNodeId);
      visited.add(nextConn.targetNodeId);
      currentId = nextConn.targetNodeId;
    }
  }

  return {
    isStandard4Node: false,
    isRequestJourney: false,
    entryNodeId,
    genericChainNodeIds: chainNodeIds,
    genericChainConnections: chainConnections,
  };
}

/** Arrival-rate multiplier at `timeMs` (max of overlapping windows, 1 when none). */
export function trafficMultiplierAt(
  windows: readonly TrafficWindowRule[],
  timeMs: number
): number {
  let multiplier = 1;
  for (const span of windows) {
    if (timeMs >= span.startMs && timeMs < span.endMs) {
      multiplier = Math.max(multiplier, span.multiplier);
    }
  }
  return multiplier;
}

/**
 * Effective cache hit probability at `timeMs`: a flush empties the cache at
 * startMs and it re-warms linearly over warmupMs (most recent flush wins).
 */
export function cacheHitRateAt(
  baseHitRate: number,
  flushes: readonly CacheFlushRule[],
  timeMs: number
): number {
  let warmFraction = 1;
  for (const flush of flushes) {
    if (timeMs >= flush.startMs && timeMs < flush.startMs + flush.warmupMs) {
      warmFraction = Math.min(
        warmFraction,
        (timeMs - flush.startMs) / flush.warmupMs
      );
    }
  }
  return baseHitRate * warmFraction;
}

function isLinkSevered(
  linkFaults: readonly LinkFaultRule[],
  connectionId: string,
  timeMs: number
): boolean {
  for (const fault of linkFaults) {
    if (
      fault.connectionId === connectionId &&
      timeMs >= fault.startMs &&
      timeMs < fault.endMs
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Builds the deterministic arrival schedule. With no traffic windows or cache
 * flushes the RNG call sequence (and so every existing schedule) is unchanged.
 */
function generateArrivalSchedule(
  config: SimulationConfig,
  trafficWindows: readonly TrafficWindowRule[] = [],
  cacheFlushes: readonly CacheFlushRule[] = []
): readonly ScheduledArrival[] {
  if (config.durationMs < FIRST_ARRIVAL_MS) {
    return [];
  }

  const rng = createSeededRng(config.seed);
  const arrivals: ScheduledArrival[] = [];

  let sequence = 1;
  let nominalMs = FIRST_ARRIVAL_MS;
  let prevArrivalMs = FIRST_ARRIVAL_MS - 1;

  // Request #1 starts deterministically at t = 100ms.
  arrivals.push({
    requestId: `req-${String(sequence).padStart(4, "0")}`,
    sequence,
    arrivalTimeMs: FIRST_ARRIVAL_MS,
    willHitCache:
      rng.next() <
      cacheHitRateAt(config.cacheHitRate, cacheFlushes, FIRST_ARRIVAL_MS),
  });
  prevArrivalMs = FIRST_ARRIVAL_MS;
  sequence += 1;

  while (true) {
    nominalMs +=
      config.arrivalIntervalMs / trafficMultiplierAt(trafficWindows, nominalMs);
    if (nominalMs - config.arrivalJitterMs > config.durationMs) {
      break;
    }

    const jitterMs =
      config.arrivalJitterMs > 0
        ? rng.nextRange(-config.arrivalJitterMs, config.arrivalJitterMs)
        : 0;
    const candidateMs = Math.max(
      prevArrivalMs + 1,
      quantizeMs(nominalMs + jitterMs, 1)
    );
    const willHitCache =
      rng.next() <
      cacheHitRateAt(config.cacheHitRate, cacheFlushes, candidateMs);

    if (candidateMs <= config.durationMs) {
      arrivals.push({
        requestId: `req-${String(sequence).padStart(4, "0")}`,
        sequence,
        arrivalTimeMs: candidateMs,
        willHitCache,
      });
      prevArrivalMs = candidateMs;
      sequence += 1;
    } else if (nominalMs > config.durationMs) {
      break;
    }
  }

  return arrivals;
}

function sortFaults(
  faults: readonly FaultScheduleRule[]
): readonly FaultScheduleRule[] {
  return [...faults].sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.endMs - b.endMs ||
      a.targetNodeId.localeCompare(b.targetNodeId) ||
      a.kind.localeCompare(b.kind) ||
      a.id.localeCompare(b.id)
  );
}

function cloneNodeState(source: InternalNodeState): InternalNodeState {
  return {
    node: source.node,
    health: source.health,
    effectiveProcessingMs: source.effectiveProcessingMs,
    requestCount: source.requestCount,
    completedCount: source.completedCount,
    errorCount: source.errorCount,
    latencySumMs: source.latencySumMs,
    latencySamples: source.latencySamples,
    queueEventCounter: source.queueEventCounter,
    activeFaultIds: source.activeFaultIds.slice(),
    workers: source.workers.map((w) => ({ ...w })),
    queue: source.queue.map((q) => ({ ...q })),
  };
}

function cloneRequestRecord(
  record: InternalRequestRecord
): InternalRequestRecord {
  return {
    request: { ...record.request },
    willHitCache: record.willHitCache,
    nextHopIndex: record.nextHopIndex,
  };
}

function cloneWorkingToSnapshot(
  state: WorkingSimulationState
): SimulationSnapshot {
  const nodeStates: Record<string, InternalNodeState> = {};
  for (const nodeId of Object.keys(state.nodeStates)) {
    const nodeState = state.nodeStates[nodeId];
    if (nodeState !== undefined) {
      nodeStates[nodeId] = cloneNodeState(nodeState);
    }
  }

  const requestRecords: Record<string, InternalRequestRecord> = {};
  for (const reqId of state.requestOrder) {
    const rec = state.requestRecords[reqId];
    if (rec !== undefined) {
      requestRecords[reqId] = cloneRequestRecord(rec);
    }
  }

  return {
    tickIndex: state.tickIndex,
    tickTimeMs: state.tickTimeMs,
    nextArrivalIndex: state.nextArrivalIndex,
    nodeStates,
    requestRecords,
    requestOrder: state.requestOrder.slice(),
    inFlightHops: state.inFlightHops.map((h) => ({ ...h })),
    packetSpans: state.packetSpans.slice(),
    eventLog: state.eventLog.toSnapshot(),
  };
}

function restoreSnapshotToWorking(
  snapshot: SimulationSnapshot
): WorkingSimulationState {
  const nodeStates: Record<string, InternalNodeState> = {};
  for (const nodeId of Object.keys(snapshot.nodeStates)) {
    const nodeState = snapshot.nodeStates[nodeId];
    if (nodeState !== undefined) {
      nodeStates[nodeId] = cloneNodeState(nodeState);
    }
  }

  const requestRecords: Record<string, InternalRequestRecord> = {};
  for (const reqId of snapshot.requestOrder) {
    const rec = snapshot.requestRecords[reqId];
    if (rec !== undefined) {
      requestRecords[reqId] = cloneRequestRecord(rec);
    }
  }

  return {
    tickIndex: snapshot.tickIndex,
    tickTimeMs: snapshot.tickTimeMs,
    nextArrivalIndex: snapshot.nextArrivalIndex,
    nodeStates,
    requestRecords,
    requestOrder: snapshot.requestOrder.slice(),
    inFlightHops: snapshot.inFlightHops.map((h) => ({ ...h })),
    packetSpans: snapshot.packetSpans.slice(),
    eventLog: new EventLogBuilder(snapshot.eventLog),
  };
}

function createInitialWorkingState(
  config: SimulationConfig
): WorkingSimulationState {
  const nodeStates: Record<string, InternalNodeState> = {};
  for (const node of config.nodes) {
    nodeStates[node.id] = {
      node,
      health: "healthy",
      effectiveProcessingMs: node.baseProcessingMs,
      requestCount: 0,
      completedCount: 0,
      errorCount: 0,
      latencySumMs: 0,
      latencySamples: 0,
      queueEventCounter: 1,
      activeFaultIds: [],
      workers: [],
      queue: [],
    };
  }

  return {
    tickIndex: 0,
    tickTimeMs: 0,
    nextArrivalIndex: 0,
    nodeStates,
    requestRecords: {},
    requestOrder: [],
    inFlightHops: [],
    packetSpans: [],
    eventLog: new EventLogBuilder(),
  };
}

function computeActivePhaseIndex(timeMs: number, durationMs: number): number {
  if (durationMs <= 0 || timeMs <= 0) {
    return 0;
  }
  const phaseDurationMs = durationMs / PHASE_COUNT;
  const rawIndex = Math.floor(timeMs / phaseDurationMs);
  return Math.max(0, Math.min(PHASE_COUNT - 1, rawIndex));
}

function resolveScenarioInput(
  scenarioOrId?: SimulationScenario | ScenarioPresetId
): SimulationScenario {
  if (scenarioOrId === undefined) {
    return getScenarioPreset("nominal");
  }
  if (typeof scenarioOrId === "string") {
    return getScenarioPreset(scenarioOrId);
  }
  return scenarioOrId;
}

interface PreparedSimulationPlan {
  readonly scenario: SimulationScenario;
  readonly effectiveConfig: SimulationConfig;
  readonly sortedFaults: readonly FaultScheduleRule[];
  readonly topologyPlan: TopologyPlan;
  readonly arrivalSchedule: readonly ScheduledArrival[];
  readonly linkFaults: readonly LinkFaultRule[];
  readonly cacheKey: string;
}

const MAX_PREPARED_PLANS = 16;

function buildPreparedLookupKey(
  scenarioOrId: SimulationScenario | ScenarioPresetId | undefined,
  baseConfig: SimulationConfig
): string {
  const scenarioKey =
    typeof scenarioOrId === "string" || scenarioOrId === undefined
      ? (scenarioOrId ?? "nominal")
      : JSON.stringify(scenarioOrId);
  return `${scenarioKey}::${JSON.stringify(baseConfig)}`;
}

const MAX_FRAME_MEMO = 32;

/**
 * Deterministic discrete-tick simulation engine supporting forward/backward
 * scrubbing via bounded LRU snapshot checkpoints.
 */
export class SimulationEngine {
  private readonly snapshotCache: SnapshotCache<SimulationSnapshot>;
  private readonly preparedPlans = new Map<string, PreparedSimulationPlan>();
  private readonly frameMemoCache = new Map<string, SimulationFrameState>();
  /** Per-evaluation context; evaluation is synchronous so this is never shared. */
  private activeLinkFaults: readonly LinkFaultRule[] = [];
  private activeRequestTimeoutMs: number | undefined;

  constructor(
    maxCachedSnapshots = DEFAULT_DEMO_TOPOLOGY_CONFIG.maxCachedSnapshots
  ) {
    this.snapshotCache = new SnapshotCache<SimulationSnapshot>(
      maxCachedSnapshots
    );
  }

  evaluateAt(
    timeMs: number,
    scenarioOrId?: SimulationScenario | ScenarioPresetId,
    baseConfig: SimulationConfig = DEFAULT_DEMO_TOPOLOGY_CONFIG
  ): SimulationFrameState {
    return this.runEvaluation(timeMs, scenarioOrId, baseConfig, true);
  }

  evaluateUncachedAt(
    timeMs: number,
    scenarioOrId?: SimulationScenario | ScenarioPresetId,
    baseConfig: SimulationConfig = DEFAULT_DEMO_TOPOLOGY_CONFIG
  ): SimulationFrameState {
    return this.runEvaluation(timeMs, scenarioOrId, baseConfig, false);
  }

  clearCache(cacheKey?: string): void {
    this.snapshotCache.invalidate(cacheKey);
    if (!cacheKey) {
      this.preparedPlans.clear();
      this.frameMemoCache.clear();
    } else {
      const prefix = `${cacheKey}::`;
      for (const memoKey of this.frameMemoCache.keys()) {
        if (memoKey.startsWith(prefix)) {
          this.frameMemoCache.delete(memoKey);
        }
      }
    }
  }

  getCacheStats(): SnapshotCacheStats {
    return this.snapshotCache.getStats();
  }

  private getPreparedPlan(
    scenarioOrId: SimulationScenario | ScenarioPresetId | undefined,
    baseConfig: SimulationConfig,
    useCache: boolean
  ): PreparedSimulationPlan {
    const lookupKey = useCache
      ? buildPreparedLookupKey(scenarioOrId, baseConfig)
      : "";
    if (useCache) {
      const cached = this.preparedPlans.get(lookupKey);
      if (cached) {
        return cached;
      }
    }

    const scenario = resolveScenarioInput(scenarioOrId);
    const effectiveConfig = resolveEffectiveConfig(baseConfig, scenario);
    const plan: PreparedSimulationPlan = {
      scenario,
      effectiveConfig,
      sortedFaults: sortFaults(scenario.faults),
      topologyPlan: buildTopologyPlan(effectiveConfig),
      arrivalSchedule: generateArrivalSchedule(
        effectiveConfig,
        scenario.trafficWindows ?? [],
        scenario.cacheFlushes ?? []
      ),
      linkFaults: scenario.linkFaults ?? [],
      cacheKey: buildSimulationCacheKey(effectiveConfig, scenario),
    };

    if (useCache) {
      if (this.preparedPlans.size >= MAX_PREPARED_PLANS) {
        const oldestKey = this.preparedPlans.keys().next().value;
        if (oldestKey !== undefined) {
          this.preparedPlans.delete(oldestKey);
        }
      }
      this.preparedPlans.set(lookupKey, plan);
    }

    return plan;
  }

  private runEvaluation(
    timeMs: number,
    scenarioOrId: SimulationScenario | ScenarioPresetId | undefined,
    baseConfig: SimulationConfig,
    useCache: boolean
  ): SimulationFrameState {
    const {
      scenario,
      effectiveConfig,
      sortedFaults,
      topologyPlan,
      arrivalSchedule,
      linkFaults,
      cacheKey,
    } = this.getPreparedPlan(scenarioOrId, baseConfig, useCache);
    this.activeLinkFaults = linkFaults;
    this.activeRequestTimeoutMs = effectiveConfig.requestTimeoutMs;

    const clampedTimeMs = Number.isFinite(timeMs)
      ? Math.max(0, Math.min(effectiveConfig.durationMs, timeMs))
      : 0;

    const memoKey = useCache ? `${cacheKey}::${clampedTimeMs}` : "";
    if (useCache) {
      const memoized = this.frameMemoCache.get(memoKey);
      if (memoized !== undefined) {
        // Store the flagged copy back so repeat lookups return one stable
        // object (downstream memoization keys on frame identity).
        const hit = memoized.cacheHitFromSnapshot
          ? memoized
          : { ...memoized, cacheHitFromSnapshot: true };
        this.frameMemoCache.delete(memoKey);
        this.frameMemoCache.set(memoKey, hit);
        return hit;
      }
    }

    const tickMs = effectiveConfig.tickResolutionMs;
    const targetTick = Math.floor(clampedTimeMs / tickMs);
    const snapshotIntervalTicks = Math.max(
      1,
      Math.round(effectiveConfig.snapshotIntervalMs / tickMs)
    );

    let state: WorkingSimulationState;
    let cacheHitFromSnapshot = false;
    let startTick = 0;

    if (useCache) {
      const checkpoint = this.snapshotCache.getNearestCheckpoint(
        cacheKey,
        targetTick
      );
      if (checkpoint !== null) {
        state = restoreSnapshotToWorking(checkpoint.snapshot);
        startTick = checkpoint.tick + 1;
        cacheHitFromSnapshot = true;
      } else {
        state = createInitialWorkingState(effectiveConfig);
        this.processTick(
          state,
          0,
          0,
          effectiveConfig,
          sortedFaults,
          topologyPlan,
          arrivalSchedule
        );
        this.snapshotCache.setCheckpoint(
          cacheKey,
          0,
          cloneWorkingToSnapshot(state)
        );
        startTick = 1;
      }
    } else {
      state = createInitialWorkingState(effectiveConfig);
      this.processTick(
        state,
        0,
        0,
        effectiveConfig,
        sortedFaults,
        topologyPlan,
        arrivalSchedule
      );
      startTick = 1;
    }

    for (let tick = startTick; tick <= targetTick; tick++) {
      const tickTimeMs = Math.min(effectiveConfig.durationMs, tick * tickMs);
      this.processTick(
        state,
        tick,
        tickTimeMs,
        effectiveConfig,
        sortedFaults,
        topologyPlan,
        arrivalSchedule
      );

      if (useCache && tick % snapshotIntervalTicks === 0) {
        this.snapshotCache.setCheckpoint(
          cacheKey,
          tick,
          cloneWorkingToSnapshot(state)
        );
      }
    }

    const frameState = this.buildFrameState(
      state,
      clampedTimeMs,
      targetTick,
      effectiveConfig,
      scenario,
      cacheHitFromSnapshot
    );

    if (useCache) {
      if (this.frameMemoCache.size >= MAX_FRAME_MEMO) {
        const oldestMemo = this.frameMemoCache.keys().next().value;
        if (oldestMemo !== undefined) {
          this.frameMemoCache.delete(oldestMemo);
        }
      }
      this.frameMemoCache.set(memoKey, frameState);
    }

    return frameState;
  }

  private processTick(
    state: WorkingSimulationState,
    tickIndex: number,
    tickTimeMs: number,
    config: SimulationConfig,
    sortedFaults: readonly FaultScheduleRule[],
    topologyPlan: TopologyPlan,
    arrivalSchedule: readonly ScheduledArrival[]
  ): void {
    state.tickIndex = tickIndex;
    state.tickTimeMs = tickTimeMs;

    // 1. Evaluate fault schedule transitions [startMs, endMs).
    this.applyFaultSchedule(state, tickTimeMs, config, sortedFaults);

    // 2. Complete finished worker tasks and dequeue waiting requests.
    this.processWorkerCompletions(state, tickTimeMs, config, topologyPlan);

    // 3. Deliver in-flight conduit packets that have reached their destination.
    this.deliverInFlightHops(state, tickTimeMs, config, topologyPlan);

    // 4. Admit scheduled request arrivals up to tickTimeMs.
    this.processArrivals(
      state,
      tickTimeMs,
      config,
      topologyPlan,
      arrivalSchedule
    );
  }

  private applyFaultSchedule(
    state: WorkingSimulationState,
    tickTimeMs: number,
    config: SimulationConfig,
    sortedFaults: readonly FaultScheduleRule[]
  ): void {
    for (const node of config.nodes) {
      const nodeState = state.nodeStates[node.id];
      if (nodeState === undefined) {
        continue;
      }

      const prevHealth = nodeState.health;
      const prevFaultSet = new Set(nodeState.activeFaultIds);

      const activeFaults: FaultScheduleRule[] = [];
      const nextFaultIds: string[] = [];
      let hasOffline = false;
      let maxMultiplier = 1;

      for (const fault of sortedFaults) {
        if (fault.targetNodeId !== node.id) {
          continue;
        }
        if (tickTimeMs >= fault.startMs && tickTimeMs < fault.endMs) {
          activeFaults.push(fault);
          nextFaultIds.push(fault.id);
          if (fault.kind === "offline") {
            hasOffline = true;
          } else {
            const multiplier = fault.latencyMultiplier ?? 2;
            if (multiplier > maxMultiplier) {
              maxMultiplier = multiplier;
            }
          }
        }
      }

      const nextHealth: SimulationHealth = hasOffline
        ? "offline"
        : activeFaults.length > 0
          ? "degraded"
          : "healthy";

      nodeState.health = nextHealth;
      nodeState.effectiveProcessingMs =
        nextHealth === "offline"
          ? 0
          : quantizeMs(node.baseProcessingMs * maxMultiplier, 1);
      nodeState.activeFaultIds = nextFaultIds;

      const nextFaultSet = new Set(nextFaultIds);

      for (const fault of activeFaults) {
        if (!prevFaultSet.has(fault.id)) {
          state.eventLog.append({
            id: `evt-fault-start:${fault.id}:${tickTimeMs}`,
            timestampMs: tickTimeMs,
            type: "NODE_FAILURE",
            nodeId: node.id,
            faultId: fault.id,
            faultKind: fault.kind,
            health: nextHealth,
            reason:
              fault.kind === "offline"
                ? `${node.label} went offline`
                : `${node.label} degraded (${fault.latencyMultiplier ?? 2}x latency)`,
          });
        }
      }

      if (prevHealth !== "healthy" && nextHealth === "healthy") {
        let endedFaultId: string | undefined;
        for (const prevId of prevFaultSet) {
          if (!nextFaultSet.has(prevId)) {
            endedFaultId = prevId;
            break;
          }
        }
        state.eventLog.append({
          id: `evt-fault-end:${node.id}:${endedFaultId ?? "recover"}:${tickTimeMs}`,
          timestampMs: tickTimeMs,
          type: "NODE_RECOVERED",
          nodeId: node.id,
          faultId: endedFaultId,
          previousHealth: prevHealth,
          health: "healthy",
        });
      }

      // If node just transitioned to offline, drop any active or queued tasks inside it.
      if (prevHealth !== "offline" && nextHealth === "offline") {
        const hadQueue = nodeState.queue.length > 0;
        const activeToDrop = [...nodeState.workers].sort(
          (a, b) =>
            a.completesAtMs - b.completesAtMs ||
            a.requestSequence - b.requestSequence
        );
        const queuedToDrop = [...nodeState.queue];
        nodeState.workers = [];
        nodeState.queue = [];

        for (const task of activeToDrop) {
          if (isAsyncStage(task.stage)) {
            this.dropAsyncTaskAtNode(
              state,
              nodeState,
              task.requestId,
              task.stage.kind,
              tickTimeMs,
              "node-offline"
            );
          } else {
            this.dropRequestAtNode(
              state,
              nodeState,
              task.requestId,
              tickTimeMs,
              "node-offline"
            );
          }
        }
        for (const task of queuedToDrop) {
          if (isAsyncStage(task.stage)) {
            this.dropAsyncTaskAtNode(
              state,
              nodeState,
              task.requestId,
              task.stage.kind,
              tickTimeMs,
              "node-offline"
            );
          } else {
            this.dropRequestAtNode(
              state,
              nodeState,
              task.requestId,
              tickTimeMs,
              "node-offline"
            );
          }
        }

        if (hadQueue) {
          this.emitQueueUpdated(state, nodeState, tickTimeMs);
        }
      }
    }
  }

  private processWorkerCompletions(
    state: WorkingSimulationState,
    tickTimeMs: number,
    config: SimulationConfig,
    topologyPlan: TopologyPlan
  ): void {
    for (const node of config.nodes) {
      const nodeState = state.nodeStates[node.id];
      if (nodeState === undefined || nodeState.health === "offline") {
        continue;
      }

      const completed: WorkerTask[] = [];
      const remaining: WorkerTask[] = [];

      for (const task of nodeState.workers) {
        if (task.completesAtMs <= tickTimeMs) {
          completed.push(task);
        } else {
          remaining.push(task);
        }
      }

      if (completed.length === 0) {
        // If queue-node buffered tasks while worker-pool was offline, resume draining once recovered.
        if (
          node.id === "queue-node" &&
          nodeState.queue.length > 0 &&
          state.nodeStates["worker-pool"]?.health !== "offline"
        ) {
          let dequeued = false;
          while (
            nodeState.workers.length < node.maxConcurrency &&
            nodeState.queue.length > 0
          ) {
            const nextQueued = nodeState.queue.shift();
            if (nextQueued === undefined) break;
            dequeued = true;
            this.startWorkerTask(state, nodeState, nextQueued, tickTimeMs);
          }
          if (dequeued) {
            this.emitQueueUpdated(state, nodeState, tickTimeMs);
          }
        }
        continue;
      }

      completed.sort(
        (a, b) =>
          a.completesAtMs - b.completesAtMs ||
          a.requestSequence - b.requestSequence
      );
      nodeState.workers = remaining;

      for (const task of completed) {
        nodeState.completedCount += 1;
        const waitMs = Math.max(0, task.startedAtMs - task.arrivedAtNodeMs);
        const sampleLatencyMs = waitMs + task.processingDurationMs;
        nodeState.latencySumMs += sampleLatencyMs;
        nodeState.latencySamples += 1;

        this.handleStageCompleted(
          state,
          nodeState,
          task,
          tickTimeMs,
          config,
          topologyPlan
        );
      }

      // Refill freed worker slots from FIFO queue (hold queue-node backlog while worker-pool is offline).
      const holdForOfflineConsumer =
        node.id === "queue-node" &&
        state.nodeStates["worker-pool"]?.health === "offline";
      if (nodeState.queue.length > 0 && !holdForOfflineConsumer) {
        let dequeued = false;
        while (
          nodeState.workers.length < node.maxConcurrency &&
          nodeState.queue.length > 0
        ) {
          const nextQueued = nodeState.queue.shift();
          if (nextQueued === undefined) {
            break;
          }
          dequeued = true;
          this.startWorkerTask(state, nodeState, nextQueued, tickTimeMs);
        }
        if (dequeued) {
          this.emitQueueUpdated(state, nodeState, tickTimeMs);
        }
      }
    }
  }

  private handleStageCompleted(
    state: WorkingSimulationState,
    nodeState: InternalNodeState,
    task: WorkerTask,
    tickTimeMs: number,
    config: SimulationConfig,
    topologyPlan: TopologyPlan
  ): void {
    const record = state.requestRecords[task.requestId];
    if (record === undefined) {
      return;
    }

    const stage = task.stage;
    const asyncTask = isAsyncStage(stage);
    if (!asyncTask && record.request.status !== "in-flight") {
      return;
    }

    if (stage.kind === "standard-gateway") {
      state.eventLog.append({
        id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:gateway`,
        timestampMs: tickTimeMs,
        type: "PROCESSING_COMPLETED",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
        durationMs: task.processingDurationMs,
      });

      this.dispatchForwardHop(
        state,
        config,
        record,
        STANDARD_NODE_IDS.gateway,
        STANDARD_NODE_IDS.compute,
        { kind: "standard-compute" },
        tickTimeMs
      );
      return;
    }

    if (stage.kind === "standard-compute") {
      state.eventLog.append({
        id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:compute`,
        timestampMs: tickTimeMs,
        type: "PROCESSING_COMPLETED",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
        durationMs: task.processingDurationMs,
      });

      const cacheState = state.nodeStates[STANDARD_NODE_IDS.cache];
      if (cacheState !== undefined && cacheState.health === "offline") {
        // Cache node is offline: bypass cache hits and forward directly to storage.
        record.request = {
          ...record.request,
          cacheHit: false,
        };
        state.eventLog.append({
          id: `evt-cache-miss:${task.requestId}:${STANDARD_NODE_IDS.cache}:cache-offline`,
          timestampMs: tickTimeMs,
          type: "CACHE_MISS",
          requestId: task.requestId,
          nodeId: STANDARD_NODE_IDS.cache,
          lookupMs: 0,
          reason: "cache-offline",
        });

        this.dispatchForwardHop(
          state,
          config,
          record,
          STANDARD_NODE_IDS.compute,
          STANDARD_NODE_IDS.storage,
          { kind: "standard-storage" },
          tickTimeMs
        );
        return;
      }

      this.dispatchForwardHop(
        state,
        config,
        record,
        STANDARD_NODE_IDS.compute,
        STANDARD_NODE_IDS.cache,
        { kind: "standard-cache" },
        tickTimeMs
      );
      return;
    }

    if (stage.kind === "standard-cache") {
      if (record.willHitCache) {
        record.request = {
          ...record.request,
          cacheHit: true,
        };
        state.eventLog.append({
          id: `evt-cache-hit:${task.requestId}:${nodeState.node.id}`,
          timestampMs: tickTimeMs,
          type: "CACHE_HIT",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          lookupMs: task.processingDurationMs,
        });

        this.dispatchReturnChain(
          state,
          config,
          record,
          STANDARD_NODE_IDS.cache,
          [STANDARD_NODE_IDS.compute, STANDARD_NODE_IDS.gateway],
          tickTimeMs
        );
      } else {
        record.request = {
          ...record.request,
          cacheHit: false,
        };
        state.eventLog.append({
          id: `evt-cache-miss:${task.requestId}:${nodeState.node.id}:miss`,
          timestampMs: tickTimeMs,
          type: "CACHE_MISS",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          lookupMs: task.processingDurationMs,
          reason:
            nodeState.health === "degraded" ? "cache-degraded" : "miss",
        });

        this.dispatchForwardHop(
          state,
          config,
          record,
          STANDARD_NODE_IDS.cache,
          STANDARD_NODE_IDS.storage,
          { kind: "standard-storage" },
          tickTimeMs
        );
      }
      return;
    }

    if (stage.kind === "standard-storage") {
      state.eventLog.append({
        id: `evt-db-done:${task.requestId}:${nodeState.node.id}`,
        timestampMs: tickTimeMs,
        type: "DATABASE_QUERY_COMPLETED",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
        queryMs: task.processingDurationMs,
      });

      this.dispatchReturnChain(
        state,
        config,
        record,
        STANDARD_NODE_IDS.storage,
        [STANDARD_NODE_IDS.compute, STANDARD_NODE_IDS.gateway],
        tickTimeMs
      );
      return;
    }

    if (stage.kind !== "generic-node") {
      this.handleRequestJourneyStageCompleted(
        state,
        nodeState,
        task,
        stage,
        record,
        tickTimeMs,
        config
      );
      return;
    }

    // Generic fallback pipeline for custom topologies.
    const chain = topologyPlan.genericChainNodeIds;
    const index = stage.chainIndex;
    const role = nodeState.node.role;

    if (role === "cache") {
      record.request = {
        ...record.request,
        cacheHit: record.willHitCache,
      };
      if (record.willHitCache) {
        state.eventLog.append({
          id: `evt-cache-hit:${task.requestId}:${nodeState.node.id}`,
          timestampMs: tickTimeMs,
          type: "CACHE_HIT",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          lookupMs: task.processingDurationMs,
        });
        if (index === 0) {
          this.completeRequestAtGateway(state, nodeState.node.id, record, tickTimeMs);
        } else {
          const returnPath = chain.slice(0, index).reverse();
          this.dispatchReturnChain(
            state,
            config,
            record,
            nodeState.node.id,
            returnPath,
            tickTimeMs
          );
        }
        return;
      }
      state.eventLog.append({
        id: `evt-cache-miss:${task.requestId}:${nodeState.node.id}:miss`,
        timestampMs: tickTimeMs,
        type: "CACHE_MISS",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
        lookupMs: task.processingDurationMs,
        reason:
          nodeState.health === "degraded" ? "cache-degraded" : "miss",
      });
    } else if (role === "database") {
      state.eventLog.append({
        id: `evt-db-done:${task.requestId}:${nodeState.node.id}`,
        timestampMs: tickTimeMs,
        type: "DATABASE_QUERY_COMPLETED",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
        queryMs: task.processingDurationMs,
      });
    } else {
      state.eventLog.append({
        id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:${index}`,
        timestampMs: tickTimeMs,
        type: "PROCESSING_COMPLETED",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
        durationMs: task.processingDurationMs,
      });
    }

    if (index + 1 < chain.length) {
      const nextNodeId = chain[index + 1];
      if (nextNodeId !== undefined) {
        this.dispatchForwardHop(
          state,
          config,
          record,
          nodeState.node.id,
          nextNodeId,
          { kind: "generic-node", chainIndex: index + 1 },
          tickTimeMs
        );
      }
      return;
    }

    if (index === 0) {
      this.completeRequestAtGateway(state, nodeState.node.id, record, tickTimeMs);
      return;
    }

    const returnPath = chain.slice(0, index).reverse();
    this.dispatchReturnChain(
      state,
      config,
      record,
      nodeState.node.id,
      returnPath,
      tickTimeMs
    );
  }

  private handleRequestJourneyStageCompleted(
    state: WorkingSimulationState,
    nodeState: InternalNodeState,
    task: WorkerTask,
    stage: Exclude<
      ProcessingStage,
      | { readonly kind: "standard-gateway" }
      | { readonly kind: "standard-compute" }
      | { readonly kind: "standard-cache" }
      | { readonly kind: "standard-storage" }
      | { readonly kind: "generic-node"; readonly chainIndex: number }
    >,
    record: InternalRequestRecord,
    tickTimeMs: number,
    config: SimulationConfig
  ): void {
    const seq = task.requestSequence;

    switch (stage.kind) {
      case "rj-client": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-client`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });

        if (seq === 1 || seq % 3 === 1) {
          this.dispatchForwardHop(
            state,
            config,
            record,
            "client-cluster",
            "dns-resolver",
            { kind: "rj-dns" },
            tickTimeMs
          );
        } else {
          this.dispatchForwardHop(
            state,
            config,
            record,
            "client-cluster",
            "cdn-edge",
            { kind: "rj-cdn" },
            tickTimeMs
          );
        }
        return;
      }

      case "rj-dns": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-dns`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });

        this.dispatchReturnChain(
          state,
          config,
          record,
          "dns-resolver",
          ["client-cluster"],
          tickTimeMs,
          "dns-to-cdn"
        );
        return;
      }

      case "rj-cdn": {
        const isEdgeHit = seq % 4 === 0 && nodeState.health !== "offline";
        if (isEdgeHit) {
          record.request = {
            ...record.request,
            cacheHit: true,
          };
          state.eventLog.append({
            id: `evt-cache-hit:${task.requestId}:${nodeState.node.id}`,
            timestampMs: tickTimeMs,
            type: "CACHE_HIT",
            requestId: task.requestId,
            nodeId: nodeState.node.id,
            lookupMs: task.processingDurationMs,
          });
          this.dispatchReturnChain(
            state,
            config,
            record,
            "cdn-edge",
            ["client-cluster"],
            tickTimeMs
          );
        } else {
          record.request = {
            ...record.request,
            cacheHit: false,
          };
          state.eventLog.append({
            id: `evt-cache-miss:${task.requestId}:${nodeState.node.id}:miss`,
            timestampMs: tickTimeMs,
            type: "CACHE_MISS",
            requestId: task.requestId,
            nodeId: nodeState.node.id,
            lookupMs: task.processingDurationMs,
            reason:
              nodeState.health === "degraded" ? "cache-degraded" : "miss",
          });
          this.dispatchForwardHop(
            state,
            config,
            record,
            "cdn-edge",
            "api-gateway",
            { kind: "rj-gateway" },
            tickTimeMs
          );
        }
        return;
      }

      case "rj-gateway": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-gateway`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });
        this.dispatchForwardHop(
          state,
          config,
          record,
          "api-gateway",
          "load-balancer",
          { kind: "rj-lb" },
          tickTimeMs
        );
        return;
      }

      case "rj-lb": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-lb`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });

        const primaryIndex = (seq - 1) % REQUEST_JOURNEY_BACKENDS.length;
        const primaryBackend: RequestJourneyBackendId =
          REQUEST_JOURNEY_BACKENDS[primaryIndex] ?? "user-service";
        let targetBackend: RequestJourneyBackendId = primaryBackend;

        const primaryState = state.nodeStates[primaryBackend];
        if (
          primaryState !== undefined &&
          primaryState.health === "offline" &&
          primaryState.errorCount >= 2
        ) {
          for (
            let offset = 1;
            offset < REQUEST_JOURNEY_BACKENDS.length;
            offset++
          ) {
            const candidate =
              REQUEST_JOURNEY_BACKENDS[
                (primaryIndex + offset) % REQUEST_JOURNEY_BACKENDS.length
              ];
            if (
              candidate !== undefined &&
              state.nodeStates[candidate]?.health !== "offline"
            ) {
              targetBackend = candidate;
              break;
            }
          }
        }

        const backendStage: ProcessingStage =
          targetBackend === "user-service"
            ? { kind: "rj-user-service" }
            : targetBackend === "product-service"
              ? { kind: "rj-product-service" }
              : { kind: "rj-order-service" };

        this.dispatchForwardHop(
          state,
          config,
          record,
          "load-balancer",
          targetBackend,
          backendStage,
          tickTimeMs
        );
        return;
      }

      case "rj-user-service": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-user-service`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });

        const cacheState = state.nodeStates["cache-cluster"];
        if (cacheState !== undefined && cacheState.health === "offline") {
          record.request = {
            ...record.request,
            cacheHit: false,
          };
          state.eventLog.append({
            id: `evt-cache-miss:${task.requestId}:cache-cluster:cache-offline`,
            timestampMs: tickTimeMs,
            type: "CACHE_MISS",
            requestId: task.requestId,
            nodeId: "cache-cluster",
            lookupMs: 0,
            reason: "cache-offline",
          });
          this.dispatchForwardHop(
            state,
            config,
            record,
            "user-service",
            "database-node",
            { kind: "rj-db", returnVia: "user-service" },
            tickTimeMs
          );
          return;
        }

        this.dispatchForwardHop(
          state,
          config,
          record,
          "user-service",
          "cache-cluster",
          { kind: "rj-cache", caller: "user-service" },
          tickTimeMs
        );
        return;
      }

      case "rj-product-service": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-product-service`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });

        const cacheState = state.nodeStates["cache-cluster"];
        if (cacheState !== undefined && cacheState.health === "offline") {
          record.request = {
            ...record.request,
            cacheHit: false,
          };
          state.eventLog.append({
            id: `evt-cache-miss:${task.requestId}:cache-cluster:cache-offline`,
            timestampMs: tickTimeMs,
            type: "CACHE_MISS",
            requestId: task.requestId,
            nodeId: "cache-cluster",
            lookupMs: 0,
            reason: "cache-offline",
          });
          this.dispatchForwardHop(
            state,
            config,
            record,
            "product-service",
            "replica-set",
            { kind: "rj-replica-read" },
            tickTimeMs
          );
          return;
        }

        this.dispatchForwardHop(
          state,
          config,
          record,
          "product-service",
          "cache-cluster",
          { kind: "rj-cache", caller: "product-service" },
          tickTimeMs
        );
        return;
      }

      case "rj-order-service": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-order-service`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });

        // Synchronous service-to-service catalog check before persisting order write
        const productState = state.nodeStates["product-service"];
        if (productState && productState.health !== "offline") {
          this.dispatchForwardHop(
            state,
            config,
            record,
            "order-service",
            "product-service",
            { kind: "rj-order-verify" },
            tickTimeMs
          );
          return;
        }

        // Fallback if product-service offline: proceed directly to primary DB write
        this.dispatchForwardHop(
          state,
          config,
          record,
          "order-service",
          "database-node",
          { kind: "rj-db", returnVia: "order-service" },
          tickTimeMs
        );
        return;
      }

      case "rj-order-verify": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-order-verify`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });

        this.dispatchReturnChain(
          state,
          config,
          record,
          "product-service",
          ["order-service"],
          tickTimeMs,
          "order-verify-to-db"
        );
        return;
      }

      case "rj-cache": {
        const isCacheHit =
          record.willHitCache && nodeState.health !== "offline";
        if (isCacheHit) {
          record.request = {
            ...record.request,
            cacheHit: true,
          };
          state.eventLog.append({
            id: `evt-cache-hit:${task.requestId}:${nodeState.node.id}`,
            timestampMs: tickTimeMs,
            type: "CACHE_HIT",
            requestId: task.requestId,
            nodeId: nodeState.node.id,
            lookupMs: task.processingDurationMs,
          });
          this.dispatchReturnChain(
            state,
            config,
            record,
            "cache-cluster",
            [
              stage.caller,
              "load-balancer",
              "api-gateway",
              "cdn-edge",
              "client-cluster",
            ],
            tickTimeMs
          );
        } else {
          record.request = {
            ...record.request,
            cacheHit: false,
          };
          state.eventLog.append({
            id: `evt-cache-miss:${task.requestId}:${nodeState.node.id}:miss`,
            timestampMs: tickTimeMs,
            type: "CACHE_MISS",
            requestId: task.requestId,
            nodeId: nodeState.node.id,
            lookupMs: task.processingDurationMs,
            reason:
              nodeState.health === "degraded" ? "cache-degraded" : "miss",
          });

          if (stage.caller === "user-service") {
            this.dispatchForwardHop(
              state,
              config,
              record,
              "cache-cluster",
              "database-node",
              { kind: "rj-db", returnVia: "user-service" },
              tickTimeMs
            );
          } else {
            this.dispatchReturnChain(
              state,
              config,
              record,
              "cache-cluster",
              ["product-service"],
              tickTimeMs,
              "cache-miss-to-replica"
            );
          }
        }
        return;
      }

      case "rj-db": {
        state.eventLog.append({
          id: `evt-db-done:${task.requestId}:${nodeState.node.id}`,
          timestampMs: tickTimeMs,
          type: "DATABASE_QUERY_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          queryMs: task.processingDurationMs,
        });

        this.dispatchReturnChain(
          state,
          config,
          record,
          "database-node",
          [
            stage.returnVia,
            "load-balancer",
            "api-gateway",
            "cdn-edge",
            "client-cluster",
          ],
          tickTimeMs
        );

        if (stage.returnVia === "order-service") {
          this.dispatchForwardHop(
            state,
            config,
            record,
            "database-node",
            "replica-set",
            { kind: "rj-db-replica" },
            tickTimeMs,
            true
          );

          // Publish decoupled async OrderCreated event cleanly AFTER DB commit
          this.dispatchForwardHop(
            state,
            config,
            record,
            "order-service",
            "message-broker",
            { kind: "rj-broker" },
            tickTimeMs,
            true
          );
        }
        return;
      }

      case "rj-replica-read": {
        state.eventLog.append({
          id: `evt-db-done:${task.requestId}:${nodeState.node.id}`,
          timestampMs: tickTimeMs,
          type: "DATABASE_QUERY_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          queryMs: task.processingDurationMs,
        });

        this.dispatchReturnChain(
          state,
          config,
          record,
          "replica-set",
          [
            "product-service",
            "load-balancer",
            "api-gateway",
            "cdn-edge",
            "client-cluster",
          ],
          tickTimeMs
        );
        return;
      }

      case "rj-broker": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-broker`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });
        this.dispatchForwardHop(
          state,
          config,
          record,
          "message-broker",
          "queue-node",
          { kind: "rj-queue" },
          tickTimeMs,
          true
        );
        return;
      }

      case "rj-queue": {
        if (state.nodeStates["worker-pool"]?.health === "offline") {
          if (nodeState.queue.length < nodeState.node.maxQueueCapacity) {
            nodeState.queue.push({
              requestId: task.requestId,
              requestSequence: task.requestSequence,
              stage,
              arrivedAtNodeMs: task.arrivedAtNodeMs,
            });
            this.emitQueueUpdated(state, nodeState, tickTimeMs);
          } else {
            this.dropAsyncTaskAtNode(
              state,
              nodeState,
              task.requestId,
              stage.kind,
              tickTimeMs,
              "queue-overflow"
            );
          }
          return;
        }
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-queue`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });
        this.dispatchForwardHop(
          state,
          config,
          record,
          "queue-node",
          "worker-pool",
          { kind: "rj-worker" },
          tickTimeMs,
          true
        );
        return;
      }

      case "rj-worker": {
        state.eventLog.append({
          id: `evt-proc-done:${task.requestId}:${nodeState.node.id}:rj-worker`,
          timestampMs: tickTimeMs,
          type: "PROCESSING_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          durationMs: task.processingDurationMs,
        });
        this.dispatchForwardHop(
          state,
          config,
          record,
          "worker-pool",
          "replica-set",
          { kind: "rj-worker-replica" },
          tickTimeMs,
          true
        );
        return;
      }

      case "rj-db-replica":
      case "rj-worker-replica": {
        state.eventLog.append({
          id: `evt-db-done:${task.requestId}:${nodeState.node.id}:${stage.kind}`,
          timestampMs: tickTimeMs,
          type: "DATABASE_QUERY_COMPLETED",
          requestId: task.requestId,
          nodeId: nodeState.node.id,
          queryMs: task.processingDurationMs,
        });
        return;
      }
    }
  }

  private deliverInFlightHops(
    state: WorkingSimulationState,
    tickTimeMs: number,
    config: SimulationConfig,
    _topologyPlan: TopologyPlan
  ): void {
    const arrived: InFlightHop[] = [];
    const remaining: InFlightHop[] = [];

    for (const hop of state.inFlightHops) {
      if (hop.arrivalTimeMs <= tickTimeMs) {
        arrived.push(hop);
      } else {
        remaining.push(hop);
      }
    }

    if (arrived.length === 0) {
      return;
    }

    arrived.sort(
      (a, b) =>
        a.arrivalTimeMs - b.arrivalTimeMs ||
        a.requestSequence - b.requestSequence ||
        a.packetId.localeCompare(b.packetId)
    );
    state.inFlightHops = remaining;

    for (const hop of arrived) {
      const record = state.requestRecords[hop.requestId];
      if (record === undefined) {
        continue;
      }
      if (!hop.isAsync && record.request.status !== "in-flight") {
        continue;
      }

      const targetState = state.nodeStates[hop.targetNodeId];
      if (targetState === undefined) {
        continue;
      }

      if (hop.direction === "forward") {
        if (hop.forwardStage === undefined) {
          continue;
        }
        this.admitRequestToNode(
          state,
          targetState,
          record,
          hop.forwardStage,
          tickTimeMs,
          hop.sourceNodeId
        );
      } else {
        if (targetState.health === "offline") {
          this.dropRequestAtNode(
            state,
            targetState,
            hop.requestId,
            tickTimeMs,
            "node-offline"
          );
          continue;
        }

        state.eventLog.append({
          id: `evt-resp-recv:${hop.requestId}:${hop.targetNodeId}:${hop.sourceNodeId}`,
          timestampMs: tickTimeMs,
          type: "RESPONSE_RECEIVED",
          requestId: hop.requestId,
          nodeId: hop.targetNodeId,
          connectionId: hop.connectionId,
          fromNodeId: hop.sourceNodeId,
        });

        if (hop.returnAction === "dns-to-cdn") {
          this.dispatchForwardHop(
            state,
            config,
            record,
            "client-cluster",
            "cdn-edge",
            { kind: "rj-cdn" },
            tickTimeMs
          );
        } else if (hop.returnAction === "cache-miss-to-replica") {
          this.dispatchForwardHop(
            state,
            config,
            record,
            "product-service",
            "replica-set",
            { kind: "rj-replica-read" },
            tickTimeMs
          );
        } else if (hop.returnAction === "order-verify-to-db") {
          this.dispatchForwardHop(
            state,
            config,
            record,
            "order-service",
            "database-node",
            { kind: "rj-db", returnVia: "order-service" },
            tickTimeMs
          );
        } else {
          const restPath = hop.returnRemainingPath ?? [];
          if (hop.isFinalReturn || restPath.length === 0) {
            this.completeRequestAtGateway(
              state,
              hop.targetNodeId,
              record,
              tickTimeMs
            );
          } else {
            this.dispatchReturnChain(
              state,
              config,
              record,
              hop.targetNodeId,
              restPath,
              tickTimeMs
            );
          }
        }
      }
    }
  }

  private processArrivals(
    state: WorkingSimulationState,
    tickTimeMs: number,
    _config: SimulationConfig,
    topologyPlan: TopologyPlan,
    arrivalSchedule: readonly ScheduledArrival[]
  ): void {
    while (state.nextArrivalIndex < arrivalSchedule.length) {
      const scheduled = arrivalSchedule[state.nextArrivalIndex];
      if (scheduled === undefined || scheduled.arrivalTimeMs > tickTimeMs) {
        break;
      }
      state.nextArrivalIndex += 1;

      const entryNodeState = state.nodeStates[topologyPlan.entryNodeId];
      if (entryNodeState === undefined) {
        continue;
      }

      const request: SimulationRequest = {
        id: scheduled.requestId,
        sequence: scheduled.sequence,
        createdAtMs: tickTimeMs,
        completedAtMs: null,
        status: "in-flight",
        cacheHit: null,
        totalLatencyMs: null,
      };
      const record: InternalRequestRecord = {
        request,
        willHitCache: scheduled.willHitCache,
        nextHopIndex: 1,
      };
      state.requestRecords[request.id] = record;
      state.requestOrder.push(request.id);

      const initialStage: ProcessingStage = topologyPlan.isStandard4Node
        ? { kind: "standard-gateway" }
        : topologyPlan.isRequestJourney
          ? { kind: "rj-client" }
          : { kind: "generic-node", chainIndex: 0 };

      this.admitRequestToNode(
        state,
        entryNodeState,
        record,
        initialStage,
        tickTimeMs
      );
    }
  }

  private admitRequestToNode(
    state: WorkingSimulationState,
    nodeState: InternalNodeState,
    record: InternalRequestRecord,
    stage: ProcessingStage,
    tickTimeMs: number,
    sourceNodeId?: string
  ): void {
    nodeState.requestCount += 1;
    const asyncTask = isAsyncStage(stage);

    state.eventLog.append({
      id: asyncTask
        ? `evt-req-recv:${record.request.id}:${nodeState.node.id}:${stage.kind}`
        : `evt-req-recv:${record.request.id}:${nodeState.node.id}`,
      timestampMs: tickTimeMs,
      type: "REQUEST_RECEIVED",
      requestId: record.request.id,
      nodeId: nodeState.node.id,
      ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
    });

    if (nodeState.health === "offline") {
      if (asyncTask) {
        this.dropAsyncTaskAtNode(
          state,
          nodeState,
          record.request.id,
          stage.kind,
          tickTimeMs,
          "node-offline"
        );
      } else {
        this.dropRequestAtNode(
          state,
          nodeState,
          record.request.id,
          tickTimeMs,
          "node-offline"
        );
      }
      return;
    }

    const task: QueuedTask = {
      requestId: record.request.id,
      requestSequence: record.request.sequence,
      stage,
      arrivedAtNodeMs: tickTimeMs,
    };

    const holdInQueueForOfflineConsumer =
      stage.kind === "rj-queue" &&
      state.nodeStates["worker-pool"]?.health === "offline";

    if (
      !holdInQueueForOfflineConsumer &&
      nodeState.workers.length < nodeState.node.maxConcurrency
    ) {
      this.startWorkerTask(state, nodeState, task, tickTimeMs);
      return;
    }

    if (nodeState.queue.length < nodeState.node.maxQueueCapacity) {
      nodeState.queue.push(task);
      this.emitQueueUpdated(state, nodeState, tickTimeMs);
      return;
    }

    if (asyncTask) {
      this.dropAsyncTaskAtNode(
        state,
        nodeState,
        record.request.id,
        stage.kind,
        tickTimeMs,
        "queue-overflow"
      );
    } else {
      this.dropRequestAtNode(
        state,
        nodeState,
        record.request.id,
        tickTimeMs,
        "queue-overflow"
      );
    }
  }

  private startWorkerTask(
    state: WorkingSimulationState,
    nodeState: InternalNodeState,
    task: QueuedTask,
    tickTimeMs: number
  ): void {
    const processingDurationMs = nodeState.effectiveProcessingMs;
    const worker: WorkerTask = {
      ...task,
      startedAtMs: tickTimeMs,
      processingDurationMs,
      completesAtMs: tickTimeMs + processingDurationMs,
    };
    nodeState.workers.push(worker);

    if (
      task.stage.kind === "standard-cache" ||
      task.stage.kind === "rj-cdn" ||
      task.stage.kind === "rj-cache" ||
      (task.stage.kind === "generic-node" && nodeState.node.role === "cache")
    ) {
      state.eventLog.append({
        id: `evt-cache-start:${task.requestId}:${nodeState.node.id}`,
        timestampMs: tickTimeMs,
        type: "CACHE_LOOKUP_STARTED",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
      });
      return;
    }

    if (
      task.stage.kind === "standard-storage" ||
      task.stage.kind === "rj-db" ||
      task.stage.kind === "rj-replica-read" ||
      task.stage.kind === "rj-db-replica" ||
      task.stage.kind === "rj-worker-replica" ||
      (task.stage.kind === "generic-node" && nodeState.node.role === "database")
    ) {
      const asyncSuffix = isAsyncStage(task.stage)
        ? `:${task.stage.kind}`
        : "";
      state.eventLog.append({
        id: `evt-db-start:${task.requestId}:${nodeState.node.id}${asyncSuffix}`,
        timestampMs: tickTimeMs,
        type: "DATABASE_QUERY_STARTED",
        requestId: task.requestId,
        nodeId: nodeState.node.id,
      });
      return;
    }

    const stageSuffix =
      task.stage.kind === "generic-node"
        ? String(task.stage.chainIndex)
        : task.stage.kind;
    state.eventLog.append({
      id: `evt-proc-start:${task.requestId}:${nodeState.node.id}:${stageSuffix}`,
      timestampMs: tickTimeMs,
      type: "PROCESSING_STARTED",
      requestId: task.requestId,
      nodeId: nodeState.node.id,
      expectedDurationMs: processingDurationMs,
    });
  }

  private dispatchForwardHop(
    state: WorkingSimulationState,
    config: SimulationConfig,
    record: InternalRequestRecord,
    sourceNodeId: string,
    targetNodeId: string,
    forwardStage: ProcessingStage,
    tickTimeMs: number,
    isAsync = false
  ): void {
    const conn =
      findConnection(config.connections, sourceNodeId, targetNodeId) ??
      findConnection(config.connections, targetNodeId, sourceNodeId);
    const transitMs = conn ? conn.transitMs : config.tickResolutionMs;
    const connectionId = conn
      ? conn.id
      : `implicit-${sourceNodeId}-${targetNodeId}`;

    const packetId = `pkt-${record.request.id}-${record.nextHopIndex++}`;
    const arrivalTimeMs = tickTimeMs + transitMs;

    const sourceState = state.nodeStates[sourceNodeId];
    const targetState = state.nodeStates[targetNodeId];

    if (
      sourceState !== undefined &&
      isLinkSevered(this.activeLinkFaults, connectionId, tickTimeMs)
    ) {
      if (isAsync) {
        this.dropAsyncTaskAtNode(
          state,
          sourceState,
          record.request.id,
          forwardStage.kind,
          tickTimeMs,
          "link-severed"
        );
      } else {
        this.dropRequestAtNode(
          state,
          sourceState,
          record.request.id,
          tickTimeMs,
          "link-severed"
        );
      }
      return;
    }

    const isFailed = targetState?.health === "offline";
    const isDelayed =
      sourceState?.health === "degraded" || targetState?.health === "degraded";

    state.packetSpans.push({
      id: packetId,
      requestId: record.request.id,
      connectionId,
      sourceNodeId,
      targetNodeId,
      startTimeMs: tickTimeMs,
      endTimeMs: arrivalTimeMs,
      direction: "forward",
      failed: isFailed,
      delayed: isDelayed,
    });

    state.inFlightHops.push({
      packetId,
      requestId: record.request.id,
      requestSequence: record.request.sequence,
      connectionId,
      sourceNodeId,
      targetNodeId,
      arrivalTimeMs,
      direction: "forward",
      forwardStage,
      ...(isAsync ? { isAsync: true } : {}),
    });

    state.eventLog.append({
      id: `evt-req-fwd:${packetId}`,
      timestampMs: tickTimeMs,
      type: "REQUEST_FORWARDED",
      requestId: record.request.id,
      nodeId: sourceNodeId,
      connectionId,
      targetNodeId,
      packetId,
    });
  }

  private dispatchReturnChain(
    state: WorkingSimulationState,
    config: SimulationConfig,
    record: InternalRequestRecord,
    sourceNodeId: string,
    returnPath: readonly string[],
    tickTimeMs: number,
    returnAction?: ReturnHopAction
  ): void {
    const nextTargetId = returnPath[0];
    if (nextTargetId === undefined) {
      this.completeRequestAtGateway(state, sourceNodeId, record, tickTimeMs);
      return;
    }

    const remainingPath = returnPath.slice(1);
    const conn =
      findConnection(config.connections, nextTargetId, sourceNodeId) ??
      findConnection(config.connections, sourceNodeId, nextTargetId);
    const transitMs = conn ? conn.transitMs : config.tickResolutionMs;
    const connectionId = conn
      ? conn.id
      : `implicit-${sourceNodeId}-${nextTargetId}`;

    const packetId = `pkt-${record.request.id}-${record.nextHopIndex++}`;
    const arrivalTimeMs = tickTimeMs + transitMs;

    const sourceState = state.nodeStates[sourceNodeId];
    const targetState = state.nodeStates[nextTargetId];
    const isFailed = targetState?.health === "offline";
    const isDelayed =
      sourceState?.health === "degraded" || targetState?.health === "degraded";

    state.packetSpans.push({
      id: packetId,
      requestId: record.request.id,
      connectionId,
      sourceNodeId,
      targetNodeId: nextTargetId,
      startTimeMs: tickTimeMs,
      endTimeMs: arrivalTimeMs,
      direction: "return",
      failed: isFailed,
      delayed: isDelayed,
    });

    const completesAtEnd =
      returnAction === undefined || returnAction === "complete";
    state.inFlightHops.push({
      packetId,
      requestId: record.request.id,
      requestSequence: record.request.sequence,
      connectionId,
      sourceNodeId,
      targetNodeId: nextTargetId,
      arrivalTimeMs,
      direction: "return",
      returnRemainingPath: remainingPath,
      isFinalReturn: remainingPath.length === 0 && completesAtEnd,
      ...(returnAction !== undefined ? { returnAction } : {}),
    });
  }

  private completeRequestAtGateway(
    state: WorkingSimulationState,
    gatewayNodeId: string,
    record: InternalRequestRecord,
    tickTimeMs: number
  ): void {
    const totalLatencyMs = Math.max(0, tickTimeMs - record.request.createdAtMs);
    const timeoutMs = this.activeRequestTimeoutMs;
    const gatewayState = state.nodeStates[gatewayNodeId];
    if (
      timeoutMs !== undefined &&
      totalLatencyMs > timeoutMs &&
      gatewayState !== undefined
    ) {
      this.dropRequestAtNode(
        state,
        gatewayState,
        record.request.id,
        tickTimeMs,
        "timeout"
      );
      return;
    }
    record.request = {
      ...record.request,
      status: "completed",
      completedAtMs: tickTimeMs,
      totalLatencyMs,
    };

    state.eventLog.append({
      id: `evt-resp-ret:${record.request.id}:${gatewayNodeId}`,
      timestampMs: tickTimeMs,
      type: "RESPONSE_RETURNED",
      requestId: record.request.id,
      nodeId: gatewayNodeId,
      totalLatencyMs,
      cacheHit: record.request.cacheHit,
    });
  }

  private dropRequestAtNode(
    state: WorkingSimulationState,
    nodeState: InternalNodeState,
    requestId: string,
    tickTimeMs: number,
    reason: string
  ): void {
    const record = state.requestRecords[requestId];
    if (record === undefined || record.request.status !== "in-flight") {
      return;
    }

    nodeState.errorCount += 1;
    record.request = {
      ...record.request,
      status: "failed",
      completedAtMs: tickTimeMs,
      failureReason: reason,
    };

    state.eventLog.append({
      id: `evt-req-drop:${requestId}:${nodeState.node.id}:${reason}`,
      timestampMs: tickTimeMs,
      type: "REQUEST_DROPPED",
      requestId,
      nodeId: nodeState.node.id,
      reason,
    });
  }

  private dropAsyncTaskAtNode(
    state: WorkingSimulationState,
    nodeState: InternalNodeState,
    requestId: string,
    stageKind: string,
    tickTimeMs: number,
    reason: string
  ): void {
    nodeState.errorCount += 1;
    state.eventLog.append({
      id: `evt-req-drop:${requestId}:${nodeState.node.id}:${stageKind}:${reason}`,
      timestampMs: tickTimeMs,
      type: "REQUEST_DROPPED",
      requestId,
      nodeId: nodeState.node.id,
      reason,
    });
  }

  private emitQueueUpdated(
    state: WorkingSimulationState,
    nodeState: InternalNodeState,
    tickTimeMs: number
  ): void {
    const seq = nodeState.queueEventCounter++;
    state.eventLog.append({
      id: `evt-queue:${nodeState.node.id}:${tickTimeMs}:${seq}`,
      timestampMs: tickTimeMs,
      type: "QUEUE_UPDATED",
      nodeId: nodeState.node.id,
      queueDepth: nodeState.queue.length,
      maxQueueCapacity: nodeState.node.maxQueueCapacity,
      activeCount: nodeState.workers.length,
    });
  }

  private buildFrameState(
    state: WorkingSimulationState,
    clampedTimeMs: number,
    targetTick: number,
    config: SimulationConfig,
    scenario: SimulationScenario,
    cacheHitFromSnapshot: boolean
  ): SimulationFrameState {
    const nodeAccumulators: Record<string, NodeMetricAccumulator> = {};
    const nodes: Record<string, NodeSimulationState> = {};

    for (const node of config.nodes) {
      const internal = state.nodeStates[node.id];
      if (internal === undefined) {
        continue;
      }

      const acc: NodeMetricAccumulator = {
        node: internal.node,
        health: internal.health,
        requestCount: internal.requestCount,
        completedCount: internal.completedCount,
        activeCount: internal.workers.length,
        queueDepth: internal.queue.length,
        effectiveProcessingMs: internal.effectiveProcessingMs,
        errorCount: internal.errorCount,
        latencySumMs: internal.latencySumMs,
        latencySamples: internal.latencySamples,
      };
      nodeAccumulators[node.id] = acc;

      nodes[node.id] = {
        nodeId: node.id,
        label: node.label,
        role: node.role,
        metrics: computeNodeMetrics(acc),
      };
    }

    const packets = evaluateActivePackets(state.packetSpans, clampedTimeMs);
    const allEvents = state.eventLog.toArray();
    const events = getEventsUpTo(allEvents, clampedTimeMs);
    const recentEvents = getRecentEvents(
      events,
      clampedTimeMs,
      config.metricsWindowMs
    );

    const requests: SimulationRequest[] = [];
    for (const reqId of state.requestOrder) {
      const rec = state.requestRecords[reqId];
      if (rec !== undefined) {
        requests.push(rec.request);
      }
    }

    const networkMetrics = computeNetworkMetrics({
      timeMs: clampedTimeMs,
      config,
      nodeAccumulators,
      requests,
      activePacketsCount: packets.length,
    });

    return {
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      seed: config.seed,
      time: {
        currentMs: clampedTimeMs,
        durationMs: config.durationMs,
        tickMs: config.tickResolutionMs,
        tickIndex: targetTick,
      },
      activePhaseIndex: computeActivePhaseIndex(
        clampedTimeMs,
        config.durationMs
      ),
      nodes,
      packets,
      events,
      recentEvents,
      networkMetrics,
      cacheHitFromSnapshot,
    };
  }
}

const defaultSimulationEngine = new SimulationEngine();

export function createSimulationEngine(
  maxCachedSnapshots = DEFAULT_DEMO_TOPOLOGY_CONFIG.maxCachedSnapshots
): SimulationEngine {
  return new SimulationEngine(maxCachedSnapshots);
}

export function evaluateAt(
  timeMs: number,
  scenarioOrId?: SimulationScenario | ScenarioPresetId,
  baseConfig?: SimulationConfig
): SimulationFrameState {
  return defaultSimulationEngine.evaluateAt(timeMs, scenarioOrId, baseConfig);
}

export function evaluateUncachedAt(
  timeMs: number,
  scenarioOrId?: SimulationScenario | ScenarioPresetId,
  baseConfig?: SimulationConfig
): SimulationFrameState {
  return defaultSimulationEngine.evaluateUncachedAt(
    timeMs,
    scenarioOrId,
    baseConfig
  );
}
