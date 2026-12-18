"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Sparkline } from "@/components/lab/Sparkline";
import { buildWorkbenchTraceSteps } from "@/engine/workbench/tracePlayback";
import type {
  ComponentTelemetry,
  ConsumerGroupTelemetry,
  LatencySummary,
  MessagingTelemetry,
  RequestTrace,
} from "@/engine/simulation/flow/flowTypes";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import type { DockData } from "./flowDockTypes";
import { focusEdge, focusNode } from "./flowNav";
import { Badge, Heading, Note, ScrollTable, Stat, mono } from "./flowUi";
import {
  MODE_LABEL,
  componentHealth,
  fmtInt,
  fmtMs,
  fmtNum,
  fmtPct,
  fmtUtil,
  seriesUpTo,
  spanTree,
  traceLatencyMs,
} from "./flowView";

function reasonText(reasons: Readonly<Partial<Record<string, number>>>): string {
  const entries = Object.entries(reasons).filter(([, n]) => (n ?? 0) > 0);
  return entries.length === 0 ? "none" : entries.map(([k, n]) => `${k.replace(/_/g, " ")} ${n}`).join(", ");
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

function CacheDetails({ c }: { readonly c: ComponentTelemetry }) {
  const k = c.cache;
  if (!k) return null;
  return (
    <div className="wb-detail-grid">
      <Stat label="Lookups" value={fmtInt(k.lookups)} />
      <Stat label="Hits" value={fmtInt(k.hits)} />
      <Stat label="Misses" value={fmtInt(k.misses)} />
      <Stat label="Hit rate" value={fmtPct(k.hitRatePct)} />
      <Stat label="Evictions" value={fmtInt(k.evictions)} />
      <Stat label="Expirations" value={fmtInt(k.expirations)} />
      <Stat label="Fill" value={k.fillPct === null ? `n/a (capacity ${k.capacity})` : `${fmtPct(k.fillPct)} (${k.entries}/${k.capacity})`} />
      <Stat label="Backend calls avoided" value={fmtInt(k.backendRequestsAvoided)} />
    </div>
  );
}

function lat(l: LatencySummary): string {
  return fmtMs(l.p95Ms);
}

function DatabaseDetails({ c }: { readonly c: ComponentTelemetry }) {
  const d = c.database;
  if (!d) return null;
  return (
    <>
      <div className="wb-detail-grid">
        <Stat label="Reads" value={fmtInt(d.reads)} />
        <Stat label="Writes" value={fmtInt(d.writes)} />
        <Stat label="Read p95" value={lat(d.readLatency)} />
        <Stat label="Write p95" value={lat(d.writeLatency)} />
        <Stat label="Pool utilization" value={fmtUtil(d.poolUtilization)} />
        <Stat label="Pool rejections" value={fmtInt(d.poolRejections)} />
      </div>
      {d.pools.length > 1 || d.pools.some((p) => p.role !== "primary") ? (
        <ScrollTable label={`${c.nodeId} pools`}>
          <thead>
            <tr>
              <th scope="col">Pool</th>
              <th scope="col">Role</th>
              <th scope="col">Requests</th>
              <th scope="col">Utilization</th>
              <th scope="col">Queue</th>
            </tr>
          </thead>
          <tbody>
            {d.pools.map((p) => (
              <tr key={p.pool} data-testid={`wb-pool-${c.nodeId}-${p.pool}`}>
                <td style={mono}>{p.pool < 0 ? "primary" : `#${p.pool}`}</td>
                <td>{p.role}</td>
                <td style={mono}>{p.requests}</td>
                <td style={mono}>{fmtUtil(p.utilization)}</td>
                <td style={mono}>{p.queueDepth}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      ) : null}
      {d.replication ? (
        <div className="wb-detail-grid" data-testid={`wb-replication-${c.nodeId}`}>
          <Stat label="Configured lag" value={fmtMs(d.replication.configuredLagMs)} />
          <Stat label="Replication backlog" value={fmtInt(d.replication.backlog)} />
          <Stat label="Observed lag p95" value={fmtMs(d.replication.observedLag.p95Ms)} />
          <Stat label="Replica reads" value={fmtInt(d.replication.replicaReads)} />
          <Stat label="Stale reads" value={fmtPct(d.replication.staleReadPct)} />
        </div>
      ) : (
        <Note>Replication: not modeled for this component (no replicas or replication targets).</Note>
      )}
    </>
  );
}

function MessagingSummary({ c }: { readonly c: ComponentTelemetry }) {
  const m = c.messaging;
  if (!m) return null;
  return (
    <div className="wb-detail-grid">
      <Stat label="Published" value={fmtInt(m.published)} />
      <Stat label="Rejected (backpressure)" value={fmtInt(m.rejected)} />
      <Stat label="Backlog / capacity" value={`${m.backlog} / ${m.backlogCapacity}`} />
      <Stat label="Consumer groups" value={fmtInt(m.groups.length)} />
      <Stat label="Dead-letter depth" value={fmtInt(m.deadLetterDepth)} />
      <Note>Details are on the Messaging tab.</Note>
    </div>
  );
}

export function ComponentsTab({ data }: { readonly data: DockData }) {
  const select = useWorkbenchStore((s) => s.select);
  const selection = useWorkbenchStore((s) => s.selection);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const rows = data.graph.nodes.map((n) => data.scoped.components[n.id]).filter((c): c is ComponentTelemetry => !!c);
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div data-testid="wb-flow-components">
      <ScrollTable label="Per-component telemetry">
        <thead>
          <tr>
            <th scope="col">Component</th>
            <th scope="col">Kind</th>
            <th scope="col">State</th>
            <th scope="col">Util</th>
            <th scope="col">Queue now / peak / cap</th>
            <th scope="col">Arrivals</th>
            <th scope="col">Completed</th>
            <th scope="col">Failed</th>
            <th scope="col">p95</th>
            <th scope="col">Mean wait</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const expandable = c.cache || c.database || c.messaging;
            const isOpen = open.has(c.nodeId);
            const selected = selection?.type === "node" && selection.id === c.nodeId;
            return (
              <Fragment key={c.nodeId}>
                <tr
                  data-testid={`wb-component-row-${c.nodeId}`}
                  data-selected={selected ? "true" : "false"}
                  className="wb-row-click"
                  onClick={() => select({ type: "node", id: c.nodeId })}
                >
                  <th scope="row">
                    <button
                      type="button"
                      className="wb-link"
                      onClick={(e) => {
                        e.stopPropagation();
                        focusNode(c.nodeId);
                      }}
                      title="Select on canvas"
                    >
                      {data.nodeLabels[c.nodeId] ?? c.nodeId}
                    </button>
                    {expandable ? (
                      <button
                        type="button"
                        className="wb-link wb-expander"
                        aria-expanded={isOpen}
                        data-testid={`wb-component-expand-${c.nodeId}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle(c.nodeId);
                        }}
                      >
                        {isOpen ? "▾ details" : "▸ details"}
                      </button>
                    ) : null}
                  </th>
                  <td>{c.kind}</td>
                  <td>{c.behavior === "client" ? NA_STATE : c.utilization === null ? "n/a" : componentHealth(c)}</td>
                  <td style={mono}>{fmtUtil(c.utilization)}</td>
                  <td style={mono}>
                    {c.utilization === null ? "n/a" : `${c.queueDepth} / ${c.maxQueueDepth} / ${c.queueCapacity}`}
                  </td>
                  <td style={mono}>{c.arrivals}</td>
                  <td style={mono}>{c.completed}</td>
                  <td style={mono}>{c.failed}</td>
                  <td style={mono}>{fmtMs(c.latency.p95Ms)}</td>
                  <td style={mono}>{fmtMs(c.meanWaitMs)}</td>
                </tr>
                {expandable && isOpen ? (
                  <tr data-testid={`wb-component-details-${c.nodeId}`}>
                    <td colSpan={10} className="wb-detail-cell">
                      {c.failed > 0 ? <Note>Failures: {reasonText(c.failuresByReason)}</Note> : null}
                      <CacheDetails c={c} />
                      <DatabaseDetails c={c} />
                      <MessagingSummary c={c} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </ScrollTable>
    </div>
  );
}
const NA_STATE = "source";

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

export function ConnectionsTab({ data }: { readonly data: DockData }) {
  const selection = useWorkbenchStore((s) => s.selection);
  return (
    <div data-testid="wb-flow-connections">
      <ScrollTable label="Per-connection telemetry">
        <thead>
          <tr>
            <th scope="col">Connection</th>
            <th scope="col">Mode</th>
            <th scope="col">Sent</th>
            <th scope="col">OK</th>
            <th scope="col">Failed</th>
            <th scope="col">Timeouts</th>
            <th scope="col">Skipped by condition</th>
            <th scope="col">p95</th>
            <th scope="col">Per second</th>
          </tr>
        </thead>
        <tbody>
          {data.graph.edges.map((edge) => {
            const t = data.scoped.edges[edge.id];
            const selected = selection?.type === "edge" && selection.id === edge.id;
            return (
              <tr
                key={edge.id}
                data-testid={`wb-edge-row-${edge.id}`}
                data-selected={selected ? "true" : "false"}
                className="wb-row-click"
                onClick={() => focusEdge(edge.id)}
              >
                <th scope="row">
                  <button
                    type="button"
                    className="wb-link"
                    onClick={(e) => {
                      e.stopPropagation();
                      focusEdge(edge.id);
                    }}
                  >
                    {data.edgeLabels[edge.id] ?? edge.id}
                  </button>
                </th>
                <td>
                  <Badge title={modeHint(edge.mode)}>{MODE_LABEL[edge.mode]}</Badge>
                </td>
                {/* No telemetry entry means the edge was not simulated: n/a, never 0. */}
                <td style={mono}>{t ? t.sent : "n/a"}</td>
                <td style={mono}>{t ? t.succeeded : "n/a"}</td>
                <td style={mono}>{t ? t.failed : "n/a"}</td>
                <td style={mono}>{t ? t.timeouts : "n/a"}</td>
                <td style={mono}>{t && edge.mode === "sync" ? t.skippedByCondition : "n/a"}</td>
                <td style={mono}>{fmtMs(t?.latency.p95Ms)}</td>
                <td style={mono}>{t ? fmtNum(t.throughputPerSec) : "n/a"}</td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>
      <Note>
        Latency: sync and publish are caller-observed round trips; consume is publish to ack; replication is commit to apply.
      </Note>
    </div>
  );
}

function modeHint(mode: string): string {
  switch (mode) {
    case "sync":
      return "Request/response call; the caller waits.";
    case "publish":
      return "Call into a broker or queue; answered after the append, never waits for consumers.";
    case "consume":
      return "Asynchronous delivery to a consumer; never blocks the producer.";
    default:
      return "Asynchronous write propagation to a replica; never blocks the writer.";
  }
}

// ---------------------------------------------------------------------------
// Messaging
// ---------------------------------------------------------------------------

function GroupCard({ g, data, m }: { readonly g: ConsumerGroupTelemetry; readonly data: DockData; readonly m: MessagingTelemetry }) {
  const lag = data.run.series.consumerLag[g.edgeId] ?? [];
  const shown = data.scope === "playhead" ? seriesUpTo(lag, data.run.series.bucketMs, data.timeMs) : lag;
  return (
    <div className="wb-card" data-testid={`wb-group-${g.edgeId}`}>
      <div className="wb-card-head">
        <strong>{data.edgeLabels[g.edgeId] ?? g.edgeId}</strong>
        <Badge>consumer group</Badge>
      </div>
      <div className="wb-detail-grid">
        <Stat label="Consumers (active)" value={`${g.consumers} (${g.activeConsumers})`} />
        <Stat label="Lag" value={fmtInt(g.lag)} />
        <Stat label="Delivered" value={fmtInt(g.delivered)} />
        <Stat label="Acked" value={fmtInt(g.acked)} />
        <Stat label="Retries" value={fmtInt(g.retries)} />
        <Stat label="Dead-lettered" value={fmtInt(g.deadLettered)} />
        <Stat label="Dropped" value={fmtInt(g.dropped)} />
        <Stat label="Consumer utilization" value={fmtUtil(g.utilization)} />
        <Stat label="Publish to ack p95" value={fmtMs(g.endToEnd.p95Ms)} />
      </div>
      <div style={{ margin: "4px 0" }}>
        <Sparkline label="Consumer lag" unit="msgs" width={120} height={22} values={shown} tone={g.lag > 0 ? "bad" : "accent"} />
      </div>
      <ScrollTable label="Partition assignment and offsets">
        <thead>
          <tr>
            <th scope="col">Partition</th>
            <th scope="col">Consumer</th>
            <th scope="col">Committed</th>
            <th scope="col">End offset</th>
            <th scope="col">Lag</th>
          </tr>
        </thead>
        <tbody>
          {m.partitions.map((p) => (
            <tr key={p.partition}>
              <td style={mono}>{p.partition}</td>
              <td style={mono}>{g.assignment[p.partition] === undefined ? "n/a" : `#${g.assignment[p.partition]}`}</td>
              <td style={mono}>{g.committedOffsets[p.partition] ?? 0}</td>
              <td style={mono}>{p.endOffset}</td>
              <td style={mono}>{Math.max(0, p.endOffset - (g.committedOffsets[p.partition] ?? 0))}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    </div>
  );
}

export function MessagingTab({ data }: { readonly data: DockData }) {
  const brokers = data.graph.nodes
    .map((n) => data.scoped.components[n.id])
    .filter((c): c is ComponentTelemetry => !!c && c.messaging !== null);
  if (brokers.length === 0) {
    return (
      <div data-testid="wb-flow-messaging">
        <Note testId="wb-messaging-empty">
          No message broker or queue in this architecture. Add one from the Messaging category to model asynchronous work.
        </Note>
      </div>
    );
  }
  return (
    <div data-testid="wb-flow-messaging">
      <Note>
        Asynchronous work does not block the request: the request completes when the broker acknowledges the publish. Consumer work shows up here as lag, retries and
        publish-to-ack time.
      </Note>
      {brokers.map((c) => {
        const m = c.messaging as MessagingTelemetry;
        return (
          <section key={c.nodeId} className="wb-card" data-testid={`wb-broker-${c.nodeId}`}>
            <div className="wb-card-head">
              <button type="button" className="wb-link" onClick={() => focusNode(c.nodeId)}>
                {data.nodeLabels[c.nodeId] ?? c.nodeId}
              </button>
              <Badge>{c.kind}</Badge>
            </div>
            <div className="wb-detail-grid">
              <Stat label="Published" value={fmtInt(m.published)} />
              <Stat label="Rejected (backpressure)" value={fmtInt(m.rejected)} />
              <Stat label="Backlog / capacity" value={`${m.backlog} / ${m.backlogCapacity}`} />
              <Stat label="Dead-letter depth" value={fmtInt(m.deadLetterDepth)} />
            </div>
            {m.groups.length === 0 ? <Note>No consumer connected: messages accumulate as backlog.</Note> : null}
            {m.groups.map((g) => (
              <GroupCard key={g.edgeId} g={g} data={data} m={m} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Traces
// ---------------------------------------------------------------------------

function TraceDetail({ trace, data }: { readonly trace: RequestTrace; readonly data: DockData }) {
  const rows = useMemo(() => spanTree(trace), [trace]);
  const traceSteps = useMemo(
    () => buildWorkbenchTraceSteps(trace, data.nodeLabels),
    [trace, data.nodeLabels]
  );
  const [stepIdx, setStepIdx] = useState(0);
  const [playingTrace, setPlayingTrace] = useState(false);

  useEffect(() => {
    setStepIdx(0);
    setPlayingTrace(false);
  }, [trace.requestId]);

  useEffect(() => {
    if (!playingTrace || traceSteps.length === 0) return;
    const id = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= traceSteps.length - 1) {
          setPlayingTrace(false);
          return prev;
        }
        return prev + 1;
      });
    }, 900);
    return () => window.clearInterval(id);
  }, [playingTrace, traceSteps.length]);

  const activeStep = traceSteps[Math.min(stepIdx, Math.max(0, traceSteps.length - 1))];

  const jumpToSpan = (idx: number) => {
    const clamped = Math.max(0, Math.min(idx, traceSteps.length - 1));
    setStepIdx(clamped);
    const target = traceSteps[clamped];
    if (target) {
      focusNode(target.span.nodeId);
    }
  };

  return (
    <div data-testid="wb-trace-detail">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 6 }}>
        <p className="wb-note" style={{ margin: 0 }}>
          <strong>Request Execution Trace</strong> · Trace <code>flow-req-{trace.requestId}</code> · {trace.operation} key {trace.key} · Status: <strong>{trace.outcome}</strong>
          {trace.failure ? ` (${trace.failure.replace(/_/g, " ")})` : ""} · Total {fmtMs(traceLatencyMs(trace))}
          {trace.truncatedSpans ? " · spans truncated" : ""}
        </p>
        <Badge title="Actual discrete-event FlowEngine RequestTrace spans">FlowEngine RequestTrace</Badge>
      </div>

      {activeStep && (
        <div
          data-testid="wb-trace-stepper"
          className="wb-card"
          style={{ marginBottom: 10, padding: 8 }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 6 }}>
            <strong style={{ fontSize: 12 }}>
              Span {activeStep.index + 1} / {activeStep.total}: {activeStep.componentLabel} ({activeStep.spanId}
              {activeStep.parentSpanId ? `, parent ${activeStep.parentSpanId}` : ", root"})
            </strong>
            <div style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
              <button
                type="button"
                className="wb-btn"
                data-testid="wb-trace-play"
                onClick={() => setPlayingTrace((p) => !p)}
              >
                {playingTrace ? "Pause" : "Play"}
              </button>
              <button
                type="button"
                className="wb-btn"
                data-testid="wb-trace-prev"
                disabled={stepIdx === 0}
                onClick={() => jumpToSpan(stepIdx - 1)}
              >
                ← Prev
              </button>
              <button
                type="button"
                className="wb-btn"
                data-testid="wb-trace-next"
                disabled={stepIdx >= traceSteps.length - 1}
                onClick={() => jumpToSpan(stepIdx + 1)}
              >
                Next →
              </button>
              <button
                type="button"
                className="wb-btn"
                data-testid="wb-trace-reset"
                onClick={() => {
                  setPlayingTrace(false);
                  jumpToSpan(0);
                }}
              >
                Reset
              </button>
            </div>
          </div>
          <div className="wb-detail-grid" style={{ fontSize: 11.5 }}>
            <Stat label="Trace / Span" value={`${activeStep.traceId} · ${activeStep.spanId}`} />
            <Stat label="Component" value={`${activeStep.componentLabel} (${activeStep.componentId})`} />
            <Stat label="Execution status" value={activeStep.resultLabel} />
            <Stat
              label="Duration (service / total)"
              value={`${fmtMs(activeStep.serviceDurationMs)} / ${fmtMs(activeStep.totalDurationMs)}`}
            />
            <Stat label="Incoming" value={activeStep.incomingFrom} />
            <Stat label="Processing" value={activeStep.processingSummary} />
            <Stat label="Outgoing" value={activeStep.outgoingAction} />
            <Stat label="Operation / Key" value={activeStep.dataExchanged} />
          </div>
          <p className="wb-note" style={{ marginBottom: 0 }}>
            <strong>Learning point:</strong> {activeStep.learningPoint}
          </p>
        </div>
      )}
      <ScrollTable label="Span tree">
        <thead>
          <tr>
            <th scope="col">Component (Span)</th>
            <th scope="col">Span / Parent</th>
            <th scope="col">Edge</th>
            <th scope="col">Routing</th>
            <th scope="col">Sent</th>
            <th scope="col">Arrived</th>
            <th scope="col">Service</th>
            <th scope="col">Total</th>
            <th scope="col">Settled</th>
            <th scope="col">Outcome</th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ span, depth }) => {
            const notes: string[] = [];
            if (span.cache) notes.push(`cache ${span.cache}`);
            if (span.pool !== undefined) notes.push(span.pool < 0 ? "primary pool" : `pool #${span.pool}`);
            if (span.staleRead) notes.push("stale read");
            if (span.degraded) notes.push("degraded");
            if (span.failure) notes.push(span.failure.replace(/_/g, " "));
            const totalDur = span.settledMs === null ? null : span.settledMs - span.sentMs;
            return (
              <tr key={span.spanId} data-testid={`wb-trace-span-${span.spanId}`} data-outcome={span.outcome}>
                <th scope="row" style={{ paddingLeft: 6 + depth * 14 }}>
                  {depth > 0 ? "└ " : ""}
                  {data.nodeLabels[span.nodeId] ?? span.nodeId}
                </th>
                <td style={mono}>
                  #{span.spanId} {span.parentSpanId !== null ? `← #${span.parentSpanId}` : "(root)"}
                </td>
                <td>
                  <Badge>{span.mode === "root" ? "root" : MODE_LABEL[span.mode]}</Badge>
                </td>
                <td>{span.routing ?? "–"}</td>
                <td style={mono}>{fmtNum(span.sentMs, 1)}</td>
                <td style={mono}>{fmtNum(span.arrivedMs, 1)}</td>
                <td style={mono}>
                  {span.serviceStartMs === null || span.serviceEndMs === null ? "n/a" : fmtNum(span.serviceEndMs - span.serviceStartMs, 1)}
                </td>
                <td style={mono}>{totalDur === null ? "n/a" : fmtNum(totalDur, 1)}</td>
                <td style={mono}>{fmtNum(span.settledMs, 1)}</td>
                <td>{outcomeGlyph(span.outcome)}</td>
                <td>{notes.join(", ") || "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>
      <Note>Times are simulated milliseconds since the start of the run; service is the time spent in service at that component.</Note>
      <Heading>Spawned messages (asynchronous)</Heading>
      {trace.messages.length === 0 ? (
        <Note>This request spawned no messages.</Note>
      ) : (
        <ScrollTable label="Messages spawned by this request">
          <thead>
            <tr>
              <th scope="col">Message</th>
              <th scope="col">Broker</th>
              <th scope="col">Partition / offset</th>
              <th scope="col">Published</th>
              <th scope="col">Attempts</th>
              <th scope="col">Completed</th>
              <th scope="col">Outcome</th>
            </tr>
          </thead>
          <tbody>
            {trace.messages.map((m) => (
              <tr key={m.messageId} data-testid={`wb-trace-message-${m.messageId}`}>
                <td style={mono}>#{m.messageId}</td>
                <td>{data.nodeLabels[m.brokerId] ?? m.brokerId}</td>
                <td style={mono}>
                  {m.partition} / {m.offset}
                </td>
                <td style={mono}>{fmtNum(m.publishedMs, 1)}</td>
                <td style={mono}>{m.attempts}</td>
                <td style={mono}>{fmtNum(m.completedMs, 1)}</td>
                <td>{m.outcome.replace("_", " ")}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
    </div>
  );
}

function outcomeGlyph(outcome: string): string {
  switch (outcome) {
    case "ok":
      return "✓ ok";
    case "failed":
      return "✕ failed";
    case "timeout":
      return "✕ timeout";
    case "abandoned":
      return "– abandoned";
    default:
      return outcome;
  }
}

export function TracesTab({ data }: { readonly data: DockData }) {
  const traces = data.run.traces;
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = traces.find((t) => t.requestId === selectedId) ?? traces[0] ?? null;
  if (traces.length === 0) {
    return (
      <div data-testid="wb-flow-traces">
        <Note>No request traces were recorded for this run.</Note>
      </div>
    );
  }
  return (
    <div data-testid="wb-flow-traces" className="wb-traces">
      <Note>
        A sample of {traces.length} requests spread across the run. Select one to see exactly which branches executed, in which order, and how each ended.
      </Note>
      <ScrollTable label="Sampled request traces" testId="wb-trace-list">
        <thead>
          <tr>
            <th scope="col">Request</th>
            <th scope="col">Operation</th>
            <th scope="col">Key</th>
            <th scope="col">Started</th>
            <th scope="col">Outcome</th>
            <th scope="col">Latency</th>
          </tr>
        </thead>
        <tbody>
          {traces.map((t) => (
            <tr
              key={t.requestId}
              data-testid={`wb-trace-${t.requestId}`}
              data-selected={selected?.requestId === t.requestId ? "true" : "false"}
              className="wb-row-click"
              onClick={() => setSelectedId(t.requestId)}
            >
              <th scope="row">
                <button
                  type="button"
                  className="wb-link"
                  aria-pressed={selected?.requestId === t.requestId}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(t.requestId);
                  }}
                >
                  #{t.requestId}
                </button>
              </th>
              <td>{t.operation}</td>
              <td style={mono}>{t.key}</td>
              <td style={mono}>{fmtNum(t.startMs, 1)} ms</td>
              <td>{outcomeGlyph(t.outcome === "failed" ? "failed" : t.outcome)}{t.failure ? ` (${t.failure.replace(/_/g, " ")})` : ""}</td>
              <td style={mono}>{fmtMs(traceLatencyMs(t))}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      {selected ? <TraceDetail key={selected.requestId} trace={selected} data={data} /> : null}
    </div>
  );
}
