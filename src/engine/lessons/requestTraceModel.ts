import type {
  LatencyBreakdown,
  SimulationEvent,
  SimulationFrameState,
} from "@/engine/simulation/simulationTypes";
import type { LessonDefinition, LessonStep } from "./lessonTypes";

export interface TraceSpanStep {
  readonly spanId: string;
  readonly parentSpanId: string | null;
  readonly stepId: string;
  readonly chapterId: string;
  readonly order: number;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly componentId: string;
  readonly componentLabel: string;
  readonly connectionId: string | null;
  readonly serviceBoundary: string;
  readonly incomingRequest: string;
  readonly internalProcessing: string;
  readonly outgoingAction: string;
  readonly dataExchanged: string;
  readonly result: "success" | "failed" | "pending";
  readonly resultReason: string;
  readonly nextStepTitle: string | null;
  readonly learningPoint: string;
  /** Node processing latency from SimulationFrameState (node-level average, not per-span telemetry). */
  readonly nodeSimLatencyMs: number | null;
  /** Kept null for Architecture Journey steps because Lesson SimulationEngine does not emit FlowEngine per-span durations. */
  readonly durationMs: number | null;
  readonly retryCount: number;
  readonly dependencyCalls: readonly string[];
  readonly errorInfo: string | null;
}

export interface InteractiveRequestTrace {
  readonly traceKind: "architecture-journey";
  readonly traceId: string;
  readonly requestId: string;
  readonly observedSimPacketId: string | null;
  readonly telemetrySource: "architecture-journey-sim" | "architecture-journey-lesson";
  readonly activeSpanIndex: number;
  readonly totalSpans: number;
  readonly progressPct: number;
  readonly isComplete: boolean;
  readonly activeSpan: TraceSpanStep;
  readonly spans: readonly TraceSpanStep[];
  readonly latencyBreakdown: LatencyBreakdown;
}

export interface TraceCatalogMeta {
  readonly primitiveLabels: Readonly<Record<string, string>>;
  readonly outgoingByPrimitive: Readonly<Record<string, readonly string[]>>;
}

const COMPONENT_BOUNDARY_MAP: Readonly<Record<string, string>> = {
  "client-cluster": "Client Boundary",
  "dns-resolver": "Edge / DNS Resolution",
  "cdn-edge": "Edge PoP / CDN",
  "api-gateway": "Origin Ingress / Gateway",
  "load-balancer": "Traffic Distribution",
  "service-discovery": "Control Plane / Registry",
  "user-service": "Compute / User Domain",
  "product-service": "Compute / Catalog Domain",
  "order-service": "Compute / Order Domain",
  "cache-cluster": "In-Memory Cache Tier",
  "cache-node": "In-Memory Cache Tier",
  "message-broker": "Async Event Log (Broker)",
  "queue-node": "Async Work Queue",
  "worker-pool": "Background Workers",
  "database-node": "Primary ACID Storage",
  "replica-set": "Read Replica Storage",
  "shard-ring": "Sharded Storage",
};

function inferBoundary(componentId: string): string {
  if (COMPONENT_BOUNDARY_MAP[componentId]) {
    return COMPONENT_BOUNDARY_MAP[componentId];
  }
  const lower = componentId.toLowerCase();
  if (lower.includes("dns")) return "Edge / DNS Resolution";
  if (lower.includes("cdn")) return "Edge PoP / CDN";
  if (lower.includes("gateway")) return "Origin Ingress / Gateway";
  if (lower.includes("balancer")) return "Traffic Distribution";
  if (lower.includes("cache")) return "In-Memory Cache Tier";
  if (lower.includes("broker") || lower.includes("queue")) return "Async Messaging Tier";
  if (lower.includes("worker")) return "Background Workers";
  if (lower.includes("db") || lower.includes("database") || lower.includes("replica")) {
    return "Persistence Tier";
  }
  return "Compute / Service Tier";
}

function defaultLabel(id: string): string {
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function inferDataPayload(step: LessonStep): string {
  const id = step.primaryComponentId.toLowerCase();
  if (id.includes("dns")) return "DNS A/AAAA query -> resolved IP + TTL (60s)";
  if (id.includes("cdn")) return "HTTPS GET/POST + Cache-Control / ETag edge headers";
  if (id.includes("gateway")) return "Bearer JWT + X-Trace-Id + normalized API route payload";
  if (id.includes("balancer")) return "L7 HTTP frame + active pool health-check metadata";
  if (id.includes("cache")) return "Cache key lookup (GET/SETEX) + serialized JSON entry";
  if (id.includes("broker") || id.includes("queue")) {
    return "OrderCreated event JSON + partition key + correlation Trace-Id";
  }
  if (id.includes("worker")) return "Dequeued background job payload + idempotency key + ACK";
  if (id.includes("database") || id.includes("replica")) {
    return "Parameterized SQL transaction / SELECT rows + WAL LSN";
  }
  return "HTTP/JSON request payload + Trace-Id + status code";
}

function countRetriesOrDrops(
  events: readonly SimulationEvent[],
  componentId: string,
  upToMs: number
): { readonly retries: number; readonly lastError: string | null } {
  let retries = 0;
  let lastError: string | null = null;
  for (const ev of events) {
    if (ev.timestampMs > upToMs) continue;
    if (ev.nodeId !== componentId) continue;
    if (ev.type === "REQUEST_DROPPED") {
      retries += 1;
      lastError = ev.reason;
    } else if (ev.type === "NODE_FAILURE") {
      lastError = ev.reason;
    }
  }
  return { retries, lastError };
}

function resolveTraceIds(
  lesson: LessonDefinition,
  simFrame: SimulationFrameState,
  activeStep: LessonStep
): {
  readonly traceId: string;
  readonly requestId: string;
  readonly observedSimPacketId: string | null;
  readonly source: InteractiveRequestTrace["telemetrySource"];
} {
  const activePacket =
    simFrame.packets.find(
      (p) =>
        p.sourceNodeId === activeStep.primaryComponentId ||
        p.targetNodeId === activeStep.primaryComponentId
    ) ?? simFrame.packets[0];

  const recentReqEvent = activePacket
    ? undefined
    : [...simFrame.events]
        .reverse()
        .find(
          (ev) =>
            ev.timestampMs <= simFrame.time.currentMs &&
            typeof ev.requestId === "string" &&
            ev.requestId.length > 0
        );

  const observedSimPacketId = activePacket?.requestId ?? recentReqEvent?.requestId ?? null;
  const hasSimNodes = Object.keys(simFrame.nodes).length > 0;

  return {
    traceId: `journey-${lesson.id}`,
    requestId: `step-${activeStep.id}`,
    observedSimPacketId,
    source: hasSimNodes ? "architecture-journey-sim" : "architecture-journey-lesson",
  };
}

/**
 * Pure derivation of an Architecture Journey Trace synchronized to the active
 * lesson timeline and deterministic SimulationFrameState. This represents the
 * lesson's hop sequence + node-level simulation metrics (not FlowEngine per-span telemetry).
 */
export function deriveInteractiveRequestTrace(
  lesson: LessonDefinition,
  simFrame: SimulationFrameState,
  activeStep: LessonStep,
  catalog?: TraceCatalogMeta
): InteractiveRequestTrace {
  const flatSteps: LessonStep[] = [];
  for (const ch of lesson.chapters) {
    for (const s of ch.steps) {
      flatSteps.push(s);
    }
  }

  const currentTimeMs = simFrame.time.currentMs;
  const activeIdx = Math.max(
    0,
    flatSteps.findIndex((s) => s.id === activeStep.id)
  );
  const { traceId, requestId, observedSimPacketId, source } = resolveTraceIds(
    lesson,
    simFrame,
    activeStep
  );

  const spans: TraceSpanStep[] = flatSteps.map((step, idx) => {
    const prevStep = idx > 0 ? flatSteps[idx - 1] : undefined;
    const nextStep = idx < flatSteps.length - 1 ? flatSteps[idx + 1] : undefined;
    const componentId = step.primaryComponentId;
    const componentLabel =
      catalog?.primitiveLabels[componentId] ?? defaultLabel(componentId);
    const nodeSim = simFrame.nodes[componentId];
    const { retries, lastError } = countRetriesOrDrops(
      simFrame.events,
      componentId,
      currentTimeMs
    );

    let result: TraceSpanStep["result"] = "pending";
    let resultReason = "Ahead of current simulation playhead.";

    if (idx <= activeIdx) {
      if (nodeSim?.metrics.health === "offline") {
        result = "failed";
        resultReason = `${componentLabel} is OFFLINE (${lastError ?? "node unavailable"}).`;
      } else if (nodeSim?.metrics.health === "degraded" && nodeSim.metrics.errorCount > 0) {
        result = "failed";
        resultReason = `${componentLabel} is DEGRADED (${nodeSim.metrics.errorCount} errors, ${nodeSim.metrics.processingLatencyMs.toFixed(1)} ms latency).`;
      } else if (idx === activeIdx && currentTimeMs < lesson.durationMs) {
        result =
          nodeSim?.metrics.health === "degraded" ? "pending" : "success";
        resultReason =
          nodeSim?.metrics.health === "degraded"
            ? `${componentLabel} is experiencing elevated latency (${nodeSim.metrics.processingLatencyMs.toFixed(1)} ms).`
            : `${componentLabel} executing active step (${step.flowKind.replace(/-/g, " ")}).`;
      } else {
        result = "success";
        resultReason = `${componentLabel} completed hop cleanly.`;
      }
    }

    const incomingFrom = prevStep
      ? catalog?.primitiveLabels[prevStep.primaryComponentId] ??
        defaultLabel(prevStep.primaryComponentId)
      : "User Trigger";

    const outgoingTarget = nextStep
      ? catalog?.primitiveLabels[nextStep.primaryComponentId] ??
        defaultLabel(nextStep.primaryComponentId)
      : "Client Response Completed";

    const outgoingList = catalog?.outgoingByPrimitive[componentId] ?? [];
    const dependencyCalls =
      outgoingList.length > 0
        ? outgoingList
        : step.highlightConnectionIds.length > 0
          ? step.highlightConnectionIds
          : [];

    const nodeSimLatencyMs =
      nodeSim !== undefined
        ? Math.round(nodeSim.metrics.processingLatencyMs * 10) / 10
        : null;

    return {
      spanId: `span-${String(idx + 1).padStart(2, "0")}`,
      parentSpanId: idx === 0 ? null : `span-${String(idx).padStart(2, "0")}`,
      stepId: step.id,
      chapterId: step.chapterId,
      order: idx + 1,
      title: step.title,
      startMs: step.startMs,
      endMs: step.endMs,
      componentId,
      componentLabel,
      connectionId: step.highlightConnectionIds[0] ?? null,
      serviceBoundary: inferBoundary(componentId),
      incomingRequest: `From ${incomingFrom}${step.highlightConnectionIds[0] ? ` via ${step.highlightConnectionIds[0]}` : ""}`,
      internalProcessing: step.summary,
      outgoingAction: nextStep
        ? `Forward (${step.flowKind.replace(/-/g, " ")}) -> ${outgoingTarget}`
        : "Return final HTTP response to Client Cluster",
      dataExchanged: inferDataPayload(step),
      result,
      resultReason,
      nextStepTitle: nextStep ? nextStep.title : null,
      learningPoint: step.keyTakeaways[0] ?? step.deepDive,
      nodeSimLatencyMs,
      durationMs: null,
      retryCount: retries,
      dependencyCalls,
      errorInfo:
        result === "failed"
          ? lastError ?? `Component health: ${nodeSim?.metrics.health ?? "faulted"}`
          : null,
    };
  });

  const activeSpan = spans[activeIdx] ?? spans[0]!;
  const progressPct =
    spans.length > 1
      ? Math.round((activeIdx / (spans.length - 1)) * 100)
      : 100;

  return {
    traceKind: "architecture-journey",
    traceId,
    requestId,
    observedSimPacketId,
    telemetrySource: source,
    activeSpanIndex: activeIdx,
    totalSpans: spans.length,
    progressPct,
    isComplete: currentTimeMs >= lesson.durationMs || activeIdx === spans.length - 1,
    activeSpan,
    spans,
    latencyBreakdown: simFrame.networkMetrics.latencyBreakdown,
  };
}
