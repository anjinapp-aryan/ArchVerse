import type { FlowSpan, RequestTrace, SpanOutcome } from "@/engine/simulation/flow/flowTypes";

export type TraceModelKind = "architecture-journey" | "request-execution";

export interface WorkbenchTraceStepInfo {
  readonly traceKind: "request-execution";
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId: string | null;
  readonly span: FlowSpan;
  readonly index: number;
  readonly total: number;
  readonly componentId: string;
  readonly componentLabel: string;
  readonly incomingFrom: string;
  readonly processingSummary: string;
  readonly outgoingAction: string;
  readonly dataExchanged: string;
  readonly executionStatus: SpanOutcome | "pending";
  readonly resultLabel: string;
  /** Time spent actively executing at this node (serviceEndMs - serviceStartMs). */
  readonly serviceDurationMs: number | null;
  /** Total span round-trip duration observed by caller (settledMs - sentMs). */
  readonly totalDurationMs: number | null;
  /** Backwards-compatible alias for serviceDurationMs ?? totalDurationMs. */
  readonly durationMs: number | null;
  readonly childSpanIds: readonly number[];
  readonly learningPoint: string;
}

/**
 * Builds step-by-step interactive trace explanations for a Workbench
 * FlowEngine `RequestTrace` without fabricating any telemetry.
 */
export function buildWorkbenchTraceSteps(
  trace: RequestTrace,
  nodeLabels: Readonly<Record<string, string>>
): readonly WorkbenchTraceStepInfo[] {
  const byId = new Map<number, FlowSpan>(trace.spans.map((s) => [s.spanId, s]));
  const childrenByParent = new Map<number, FlowSpan[]>();
  for (const s of trace.spans) {
    if (s.parentSpanId !== null) {
      const list = childrenByParent.get(s.parentSpanId) ?? [];
      list.push(s);
      childrenByParent.set(s.parentSpanId, list);
    }
  }
  const total = trace.spans.length;
  const traceId = `flow-req-${trace.requestId}`;

  return trace.spans.map((span, index) => {
    const label = nodeLabels[span.nodeId] ?? span.nodeId;
    const parent = span.parentSpanId !== null ? byId.get(span.parentSpanId) : undefined;
    const children = childrenByParent.get(span.spanId) ?? [];
    const incomingFrom = parent
      ? `${nodeLabels[parent.nodeId] ?? parent.nodeId} (${span.mode}, span #${parent.spanId})`
      : "Client Entry (root)";

    const serviceDurationMs =
      span.serviceStartMs !== null && span.serviceEndMs !== null
        ? Math.round((span.serviceEndMs - span.serviceStartMs) * 10) / 10
        : null;
    const totalDurationMs =
      span.settledMs !== null
        ? Math.round((span.settledMs - span.sentMs) * 10) / 10
        : null;
    const durationMs = serviceDurationMs ?? totalDurationMs;

    const processingNotes: string[] = [];
    if (span.cache) processingNotes.push(`Cache ${span.cache}`);
    if (span.pool !== undefined) processingNotes.push(span.pool < 0 ? "Primary storage pool" : `Replica pool #${span.pool}`);
    if (span.staleRead) processingNotes.push("Stale read observed due to replication lag");
    if (span.degraded) processingNotes.push("Degraded optional branch");
    if (span.failure) processingNotes.push(`Failed: ${span.failure.replace(/_/g, " ")}`);

    const processingSummary =
      processingNotes.length > 0
        ? processingNotes.join(" · ")
        : `${trace.operation.toUpperCase()} operation executed at ${label}${span.routing ? ` (${span.routing} routing)` : ""}`;

    const outgoingAction =
      children.length > 0
        ? `Calls ${children.map((c) => `${nodeLabels[c.nodeId] ?? c.nodeId} (${c.mode}, span #${c.spanId})`).join(", ")}`
        : span.mode === "publish" && trace.messages.length > 0
          ? `Broker appended; async messages (${trace.messages.length}) queued for consumers`
          : parent
            ? `Returns ${span.outcome} upstream to ${nodeLabels[parent.nodeId] ?? parent.nodeId} (span #${parent.spanId})`
            : `Request settled (${trace.outcome})`;

    const learningPoint =
      span.cache === "hit"
        ? "Cache HIT avoided a slower downstream database round trip."
        : span.cache === "miss"
          ? "Cache MISS fell through to downstream storage to fetch and populate the key."
          : span.staleRead
            ? "Async replication lag caused a read replica to return pre-write data."
            : span.mode === "publish"
              ? "Publish completed as soon as the broker persisted the append; consumers run asynchronously."
              : span.failure
                ? `Span failed (${span.failure.replace(/_/g, " ")}), propagating or degrading upstream depending on edge optionality.`
                : `Synchronous ${trace.operation} hop contributed ${durationMs !== null ? `${durationMs} ms` : "latency"} to the request critical path.`;

    return {
      traceKind: "request-execution",
      traceId,
      spanId: `span-${span.spanId}`,
      parentSpanId: span.parentSpanId !== null ? `span-${span.parentSpanId}` : null,
      span,
      index,
      total,
      componentId: span.nodeId,
      componentLabel: label,
      incomingFrom,
      processingSummary,
      outgoingAction,
      dataExchanged: `${trace.operation.toUpperCase()} key=${trace.key}`,
      executionStatus: span.outcome,
      resultLabel: span.failure ? `${span.outcome} (${span.failure.replace(/_/g, " ")})` : span.outcome,
      serviceDurationMs,
      totalDurationMs,
      durationMs,
      childSpanIds: children.map((c) => c.spanId),
      learningPoint,
    };
  });
}
