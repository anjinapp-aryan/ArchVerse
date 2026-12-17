import type { ScenarioPresetId } from "@/engines/content/shellSchema";

export interface SimulationTime {
  readonly currentMs: number;
  readonly durationMs: number;
  readonly tickMs: number;
  readonly tickIndex: number;
}

export type SimulationHealth = "healthy" | "degraded" | "offline";

export type SimulationNodeRole = "gateway" | "compute" | "cache" | "database";

export interface SimulationNode {
  readonly id: string;
  readonly label: string;
  readonly role: SimulationNodeRole;
  readonly baseProcessingMs: number;
  readonly maxConcurrency: number;
  readonly maxQueueCapacity: number;
}

export interface SimulationConnection {
  readonly id: string;
  readonly sourceNodeId: string;
  readonly targetNodeId: string;
  readonly transitMs: number;
}

export interface FaultScheduleRule {
  readonly id: string;
  readonly targetNodeId: string;
  readonly kind: "slowdown" | "offline";
  readonly startMs: number;
  readonly endMs: number;
  readonly latencyMultiplier?: number;
}

/** Arrival-rate multiplier active over [startMs, endMs). */
export interface TrafficWindowRule {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly multiplier: number;
}

/** Cache is emptied at startMs and linearly re-warms over warmupMs. */
export interface CacheFlushRule {
  readonly id: string;
  readonly startMs: number;
  readonly warmupMs: number;
}

/** Connection is severed over [startMs, endMs): forward hops on it are dropped. */
export interface LinkFaultRule {
  readonly id: string;
  readonly connectionId: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface SimulationConfig {
  readonly id: string;
  readonly durationMs: number;
  readonly tickResolutionMs: number;
  readonly seed: number;
  readonly arrivalIntervalMs: number;
  readonly arrivalJitterMs: number;
  readonly cacheHitRate: number;
  readonly metricsWindowMs: number;
  readonly snapshotIntervalMs: number;
  readonly maxCachedSnapshots: number;
  /** Optional client timeout: responses slower than this are recorded as failed. */
  readonly requestTimeoutMs?: number;
  readonly nodes: readonly SimulationNode[];
  readonly connections: readonly SimulationConnection[];
}

export interface SimulationScenario {
  readonly id: ScenarioPresetId;
  readonly name: string;
  readonly description: string;
  readonly configOverrides?: Partial<
    Pick<
      SimulationConfig,
      | "arrivalIntervalMs"
      | "arrivalJitterMs"
      | "cacheHitRate"
      | "seed"
      | "durationMs"
    >
  >;
  readonly faults: readonly FaultScheduleRule[];
  readonly trafficWindows?: readonly TrafficWindowRule[];
  readonly cacheFlushes?: readonly CacheFlushRule[];
  readonly linkFaults?: readonly LinkFaultRule[];
}

export type SimulationEventType =
  | "REQUEST_RECEIVED"
  | "REQUEST_FORWARDED"
  | "PROCESSING_STARTED"
  | "PROCESSING_COMPLETED"
  | "CACHE_LOOKUP_STARTED"
  | "CACHE_HIT"
  | "CACHE_MISS"
  | "DATABASE_QUERY_STARTED"
  | "DATABASE_QUERY_COMPLETED"
  | "RESPONSE_RECEIVED"
  | "RESPONSE_RETURNED"
  | "NODE_FAILURE"
  | "NODE_RECOVERED"
  | "QUEUE_UPDATED"
  | "REQUEST_DROPPED";

interface SimulationEventBase {
  readonly id: string;
  readonly sequenceId: number;
  readonly timestampMs: number;
  readonly requestId?: string;
  readonly nodeId: string;
  readonly connectionId?: string;
}

export interface RequestReceivedEvent extends SimulationEventBase {
  readonly type: "REQUEST_RECEIVED";
  readonly requestId: string;
  readonly sourceNodeId?: string;
}

export interface RequestForwardedEvent extends SimulationEventBase {
  readonly type: "REQUEST_FORWARDED";
  readonly requestId: string;
  readonly connectionId: string;
  readonly targetNodeId: string;
  readonly packetId?: string;
}

export interface ProcessingStartedEvent extends SimulationEventBase {
  readonly type: "PROCESSING_STARTED";
  readonly requestId: string;
  readonly expectedDurationMs?: number;
}

export interface ProcessingCompletedEvent extends SimulationEventBase {
  readonly type: "PROCESSING_COMPLETED";
  readonly requestId: string;
  readonly durationMs: number;
}

export interface CacheLookupStartedEvent extends SimulationEventBase {
  readonly type: "CACHE_LOOKUP_STARTED";
  readonly requestId: string;
}

export interface CacheHitEvent extends SimulationEventBase {
  readonly type: "CACHE_HIT";
  readonly requestId: string;
  readonly lookupMs: number;
}

export interface CacheMissEvent extends SimulationEventBase {
  readonly type: "CACHE_MISS";
  readonly requestId: string;
  readonly lookupMs: number;
  readonly reason?: "miss" | "cache-offline" | "cache-degraded";
}

export interface DatabaseQueryStartedEvent extends SimulationEventBase {
  readonly type: "DATABASE_QUERY_STARTED";
  readonly requestId: string;
}

export interface DatabaseQueryCompletedEvent extends SimulationEventBase {
  readonly type: "DATABASE_QUERY_COMPLETED";
  readonly requestId: string;
  readonly queryMs: number;
}

export interface ResponseReceivedEvent extends SimulationEventBase {
  readonly type: "RESPONSE_RECEIVED";
  readonly requestId: string;
  readonly fromNodeId?: string;
}

export interface ResponseReturnedEvent extends SimulationEventBase {
  readonly type: "RESPONSE_RETURNED";
  readonly requestId: string;
  readonly totalLatencyMs: number;
  readonly cacheHit: boolean | null;
}

export interface NodeFailureEvent extends SimulationEventBase {
  readonly type: "NODE_FAILURE";
  readonly faultId: string;
  readonly faultKind: "slowdown" | "offline";
  readonly health: SimulationHealth;
  readonly reason: string;
}

export interface NodeRecoveredEvent extends SimulationEventBase {
  readonly type: "NODE_RECOVERED";
  readonly faultId?: string;
  readonly previousHealth: SimulationHealth;
  readonly health: "healthy";
}

export interface QueueUpdatedEvent extends SimulationEventBase {
  readonly type: "QUEUE_UPDATED";
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly activeCount: number;
}

export interface RequestDroppedEvent extends SimulationEventBase {
  readonly type: "REQUEST_DROPPED";
  readonly requestId: string;
  readonly reason: string;
}

export type SimulationEvent =
  | RequestReceivedEvent
  | RequestForwardedEvent
  | ProcessingStartedEvent
  | ProcessingCompletedEvent
  | CacheLookupStartedEvent
  | CacheHitEvent
  | CacheMissEvent
  | DatabaseQueryStartedEvent
  | DatabaseQueryCompletedEvent
  | ResponseReceivedEvent
  | ResponseReturnedEvent
  | NodeFailureEvent
  | NodeRecoveredEvent
  | QueueUpdatedEvent
  | RequestDroppedEvent;

export type SimulationRequestStatus = "in-flight" | "completed" | "failed";

export interface SimulationRequest {
  readonly id: string;
  readonly sequence: number;
  readonly createdAtMs: number;
  readonly completedAtMs: number | null;
  readonly status: SimulationRequestStatus;
  readonly cacheHit: boolean | null;
  readonly totalLatencyMs: number | null;
  readonly failureReason?: string;
}

export type SimulationPacketDirection = "forward" | "return";

export type SimulationPacketStatus =
  | "in-flight"
  | "delayed"
  | "failed"
  | "completed";

export interface SimulationPacket {
  readonly id: string;
  readonly requestId: string;
  readonly connectionId: string;
  readonly sourceNodeId: string;
  readonly targetNodeId: string;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly progress: number;
  readonly direction: SimulationPacketDirection;
  readonly status: SimulationPacketStatus;
}

export interface NodeMetrics {
  readonly health: SimulationHealth;
  readonly requestCount: number;
  readonly completedCount: number;
  readonly activeCount: number;
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly processingLatencyMs: number;
  readonly errorCount: number;
  readonly utilization: number;
}

export interface NodeSimulationState {
  readonly nodeId: string;
  readonly label: string;
  readonly role: SimulationNodeRole;
  readonly metrics: NodeMetrics;
}

export interface LatencyBreakdownEntry {
  readonly nodeId: string;
  readonly label: string;
  readonly averageMs: number;
  readonly share: number;
}

export interface LatencyBreakdown {
  readonly totalAverageMs: number;
  readonly entries: readonly LatencyBreakdownEntry[];
}

export interface NetworkMetrics {
  readonly endToEndLatencyMs: number;
  readonly p95LatencyMs: number;
  readonly throughputRps: number;
  readonly requestCount: number;
  readonly successfulCount: number;
  readonly failedCount: number;
  readonly activePackets: number;
  readonly metricsWindowMs: number;
  readonly latencyBreakdown: LatencyBreakdown;
}

export interface SimulationFrameState {
  readonly scenarioId: ScenarioPresetId;
  readonly scenarioName: string;
  readonly seed: number;
  readonly time: SimulationTime;
  readonly activePhaseIndex: number;
  readonly nodes: Readonly<Record<string, NodeSimulationState>>;
  readonly packets: readonly SimulationPacket[];
  readonly events: readonly SimulationEvent[];
  readonly recentEvents: readonly SimulationEvent[];
  readonly networkMetrics: NetworkMetrics;
  readonly cacheHitFromSnapshot: boolean;
}
