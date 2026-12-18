import type { FlowSpan, RequestTrace } from "@/engine/simulation/flow/flowTypes";

export interface WorkbenchTraceStepInfo {
  readonly span: FlowSpan;
  readonly index: number;
  readonly total: number;
  readonly componentLabel: string;
  readonly incomingFrom: string;
  readonly processingSummary: string;
  readonly outgoingAction: string;
  readonly dataExchanged: string;
  readonly resultLabel: string;
  readonly durationMs: number | null;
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
  const total = trace.spans.length;

  return trace.spans.map((span, index) => {
    const label = nodeLabels[span.nodeId] ?? span.nodeId;
    const parent = span.parentSpanId !== null ? byId.get(span.parentSpanId) : undefined;
    const incomingFrom = parent ? nodeLabels[parent.nodeId] ?? parent.nodeId : "Client Entry";
    const nextSpan = index < total - 1 ? trace.spans[index + 1] : undefined;
    const durationMs =
      span.serviceStartMs !== null && span.serviceEndMs !== null
        ? Math.round((span.serviceEndMs - span.serviceStartMs) * 10) / 10
        : span.settledMs !== null
          ? Math.round((span.settledMs - span.sentMs) * 10) / 10
          : null;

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

    const outgoingAction = nextSpan
      ? `Next hop -> ${nodeLabels[nextSpan.nodeId] ?? nextSpan.nodeId} (${nextSpan.mode})`
      : trace.messages.length > 0
        ? `Async messages spawned (${trace.messages.length}) + return HTTP response`
        : "Complete span and return response upstream";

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
      span,
      index,
      total,
      componentLabel: label,
      incomingFrom,
      processingSummary,
      outgoingAction,
      dataExchanged: `${trace.operation.toUpperCase()} key=${trace.key}`,
      resultLabel: span.failure ? `${span.outcome} (${span.failure.replace(/_/g, " ")})` : span.outcome,
      durationMs,
      learningPoint,
    };
  });
}
