"use client";

import React, { useMemo } from "react";
import {
  deriveInteractiveRequestTrace,
  type TraceCatalogMeta,
  type TraceSpanStep,
} from "@/engine/lessons/requestTraceModel";
import type { LessonDefinition, LessonStep } from "@/engine/lessons/lessonTypes";
import type { SimulationFrameState } from "@/engine/simulation/simulationTypes";
import {
  type PlaybackSpeed,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";

const SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 2];

const RESULT_BADGE: Readonly<Record<TraceSpanStep["result"], string>> = {
  success: "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]",
  failed: "border-[var(--flow-critical)] bg-[#34141c] text-[#ff8f9b]",
  pending: "border-[var(--flow-alert)] bg-[#2e2410] text-[#fcd34d]",
};

export interface RequestTracePanelProps {
  readonly lesson: LessonDefinition;
  readonly simFrame: SimulationFrameState;
  readonly activeStep: LessonStep;
}

export function RequestTracePanel({
  lesson,
  simFrame,
  activeStep,
}: RequestTracePanelProps) {
  const showRequestTrace = useWorkspaceStore((s) => s.showRequestTrace);
  const setShowRequestTrace = useWorkspaceStore((s) => s.setShowRequestTrace);
  const isPlaying = useWorkspaceStore((s) => s.isPlaying);
  const playbackSpeed = useWorkspaceStore((s) => s.playbackSpeed);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);
  const lessonMode = useWorkspaceStore((s) => s.lessonMode);

  const togglePlay = useWorkspaceStore((s) => s.togglePlay);
  const setPlaying = useWorkspaceStore((s) => s.setPlaying);
  const setPlaybackSpeed = useWorkspaceStore((s) => s.setPlaybackSpeed);
  const prevLessonStep = useWorkspaceStore((s) => s.prevLessonStep);
  const nextLessonStep = useWorkspaceStore((s) => s.nextLessonStep);
  const resetTimeline = useWorkspaceStore((s) => s.resetTimeline);
  const jumpToLessonTime = useWorkspaceStore((s) => s.jumpToLessonTime);
  const setSelectedTarget = useWorkspaceStore((s) => s.setSelectedTarget);
  const requestCameraFocus = useWorkspaceStore((s) => s.requestCameraFocus);

  const catalogMeta = useMemo<TraceCatalogMeta | undefined>(() => {
    if (!inspectionCatalog) return undefined;
    const primitiveLabels: Record<string, string> = {};
    for (const p of inspectionCatalog.primitives) {
      primitiveLabels[p.id] = p.displayName;
    }
    const outgoingByPrimitive: Record<string, string[]> = {};
    for (const c of inspectionCatalog.connections) {
      const list = outgoingByPrimitive[c.sourcePrimitiveId] ?? [];
      list.push(`${c.id} -> ${c.targetPrimitiveId}`);
      outgoingByPrimitive[c.sourcePrimitiveId] = list;
    }
    return { primitiveLabels, outgoingByPrimitive };
  }, [inspectionCatalog]);

  const trace = useMemo(
    () => deriveInteractiveRequestTrace(lesson, simFrame, activeStep, catalogMeta),
    [lesson, simFrame, activeStep, catalogMeta]
  );

  const inspectSpan = (span: TraceSpanStep) => {
    jumpToLessonTime(span.startMs, {
      stepId: span.stepId,
      chapterId: span.chapterId,
      cameraCue:
        lessonMode === "guided"
          ? { mode: "focus-component", targetId: span.componentId }
          : undefined,
    });
    setSelectedTarget({ kind: "primitive", id: span.componentId });
    requestCameraFocus("focus-component", span.componentId);
  };

  const replayTrace = () => {
    resetTimeline();
    setPlaying(true);
  };

  const span = trace.activeSpan;

  return (
    <div
      data-testid="interactive-request-trace"
      className="border border-[var(--rule)] bg-[var(--paper)]"
    >
      <button
        type="button"
        data-testid="request-trace-toggle"
        aria-expanded={showRequestTrace}
        aria-controls="request-trace-body"
        onClick={() => setShowRequestTrace(!showRequestTrace)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left font-mono text-[11px] font-semibold text-[#7dc0ff] hover:bg-[var(--desk)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
      >
        <span className="flex items-center gap-2">
          <span className="border border-[var(--flow-sync)] bg-[#0f2547] px-1 py-px text-[10px]">
            JOURNEY TRACE
          </span>
          <span>
            Architecture Journey Trace ({trace.activeSpanIndex + 1}/{trace.totalSpans})
          </span>
        </span>
        <span className="text-[var(--ink-3)]">
          {showRequestTrace ? "▲" : "▼"}
        </span>
      </button>

      {showRequestTrace && (
        <div
          id="request-trace-body"
          data-testid="request-trace-body"
          className="space-y-2.5 border-t border-[var(--rule)] p-2.5"
        >
          {/* Technical Trace Header */}
          <div className="space-y-1 border border-[var(--rule)] bg-[var(--desk)] px-2 py-1.5 font-mono text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="min-w-0 space-y-0.5">
                <div className="truncate text-[var(--ink)]">
                  <strong>Journey:</strong> {trace.traceId} ·{" "}
                  <span className="text-[var(--ink-2)]">{trace.requestId}</span>
                </div>
                <div className="truncate text-[var(--ink-3)]">
                  Hop {span.spanId}
                  {span.parentSpanId ? ` (prev ${span.parentSpanId})` : " (entry)"} ·{" "}
                  Window {(span.startMs / 1000).toFixed(1)}s–{(span.endMs / 1000).toFixed(1)}s
                  {trace.observedSimPacketId ? ` · Sim pkt ${trace.observedSimPacketId}` : ""}
                </div>
              </div>
              <span
                data-testid="trace-mode-badge"
                className="shrink-0 border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--ink-2)]"
              >
                {trace.telemetrySource === "architecture-journey-sim"
                  ? "ARCH JOURNEY · LESSON SIM"
                  : "ARCH JOURNEY · STEP MODEL"}
              </span>
            </div>
            <p className="text-[10px] leading-snug text-[var(--ink-3)]">
              Lesson-guided hop sequence synced with node simulation state (for per-request FlowEngine spans, see Architect Workbench → Traces).
            </p>
          </div>

          {/* Playback & Step Controls */}
          <div className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
            <button
              type="button"
              data-testid="trace-play-pause"
              onClick={togglePlay}
              className="border border-[var(--ink)] bg-[var(--ink)] px-2 py-1 font-semibold text-[var(--paper)] hover:opacity-90"
            >
              {isPlaying ? "Pause" : simFrame.time.currentMs > 0 ? "Resume" : "Play"}
            </button>
            <button
              type="button"
              data-testid="trace-prev-step"
              disabled={trace.activeSpanIndex === 0}
              onClick={prevLessonStep}
              className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1 text-[var(--ink)] hover:border-[var(--ink)] disabled:opacity-40"
            >
              ← Prev
            </button>
            <button
              type="button"
              data-testid="trace-next-step"
              disabled={trace.activeSpanIndex >= trace.totalSpans - 1}
              onClick={nextLessonStep}
              className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1 text-[var(--ink)] hover:border-[var(--ink)] disabled:opacity-40"
            >
              Next →
            </button>
            <button
              type="button"
              data-testid="trace-replay"
              onClick={replayTrace}
              className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1 text-[var(--ink)] hover:border-[var(--flow-sync)]"
            >
              Replay
            </button>
            <button
              type="button"
              data-testid="trace-reset"
              onClick={resetTimeline}
              className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1 text-[var(--ink-2)] hover:border-[var(--ink)]"
            >
              Reset
            </button>

            <div className="ml-auto flex border border-[var(--rule)] bg-[var(--desk)]">
              {SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  aria-pressed={playbackSpeed === spd}
                  onClick={() => setPlaybackSpeed(spd)}
                  className={`border-r border-[var(--rule-soft)] px-1.5 py-1 last:border-r-0 ${
                    playbackSpeed === spd
                      ? "bg-[var(--ink)] font-semibold text-[var(--paper)]"
                      : "text-[var(--ink-2)]"
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>
          </div>

          {/* Progress Bar */}
          <div>
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--ink-3)]">
              <span>
                Progress: {trace.progressPct}% ({trace.activeSpanIndex + 1}/{trace.totalSpans})
              </span>
              <span>{trace.isComplete ? "Trace Complete" : span.serviceBoundary}</span>
            </div>
            <div
              role="progressbar"
              aria-label="Request trace progress"
              aria-valuenow={trace.progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              className="mt-1 h-1.5 w-full bg-[var(--desk)]"
            >
              <div
                className="h-full bg-[var(--flow-sync)] transition-all"
                style={{ width: `${trace.progressPct}%` }}
              />
            </div>
          </div>

          {/* Contextual Trace Breakdown Table */}
          <div
            data-testid="trace-step-breakdown"
            className="border border-[var(--ink)] bg-[var(--desk)] p-2 text-[11.5px]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--rule-soft)] pb-1.5">
              <button
                type="button"
                onClick={() => setSelectedTarget({ kind: "primitive", id: span.componentId })}
                className="text-left font-semibold text-[#7dc0ff] hover:underline"
              >
                {span.componentLabel}{" "}
                <span className="font-mono text-[10px] font-normal text-[var(--ink-3)]">
                  ({span.componentId})
                </span>
              </button>
              <span
                data-testid="trace-step-result"
                className={`border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${RESULT_BADGE[span.result]}`}
              >
                {span.result}
              </span>
            </div>

            <dl className="mt-1.5 space-y-1.5">
              <div>
                <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Incoming Request</dt>
                <dd className="text-[var(--ink-2)]">{span.incomingRequest}</dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Internal Processing</dt>
                <dd className="text-[var(--ink)]">{span.internalProcessing}</dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Outgoing Action</dt>
                <dd className="text-[var(--ink-2)]">{span.outgoingAction}</dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Data Exchanged</dt>
                <dd className="font-mono text-[11px] text-[#7dc0ff]">{span.dataExchanged}</dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Result Detail</dt>
                <dd className="text-[var(--ink-2)]">{span.resultReason}</dd>
              </div>
              {span.nextStepTitle && (
                <div>
                  <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Next Step</dt>
                  <dd className="text-[var(--ink-2)]">{span.nextStepTitle}</dd>
                </div>
              )}
              <div className="border-t border-[var(--rule-soft)] pt-1">
                <dt className="font-mono text-[10px] uppercase text-[#6ee7b7]">Learning Point</dt>
                <dd className="text-[var(--ink)]">{span.learningPoint}</dd>
              </div>
            </dl>

            {/* Node-Level Simulation Telemetry (not per-span distributed duration) */}
            <div className="mt-2 grid grid-cols-3 gap-1 border-t border-[var(--rule-soft)] pt-1.5 font-mono text-[10.5px]">
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-1">
                <div className="text-[var(--ink-3)]">Node Sim Avg</div>
                <div className="font-semibold text-[var(--ink)]">
                  {span.nodeSimLatencyMs !== null ? `${span.nodeSimLatencyMs} ms` : "n/a"}
                </div>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-1">
                <div className="text-[var(--ink-3)]">Node Drops</div>
                <div className="font-semibold text-[var(--ink)]">{span.retryCount}</div>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-1">
                <div className="text-[var(--ink-3)]">Out Conns</div>
                <div className="font-semibold text-[var(--ink)]">{span.dependencyCalls.length}</div>
              </div>
            </div>
            {span.errorInfo && (
              <p className="mt-1.5 border border-[var(--flow-critical)] bg-[#34141c] px-2 py-1 font-mono text-[10.5px] text-[#ff8f9b]">
                Error: {span.errorInfo}
              </p>
            )}
          </div>

          {/* Clickable Journey Sequence Timeline */}
          <div>
            <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
              Journey Hop Sequence (Click any hop to inspect &amp; sync viewport)
            </div>
            <ol className="mt-1 max-h-40 space-y-1 overflow-y-auto pr-0.5 font-mono text-[11px]">
              {trace.spans.map((s) => {
                const isActive = s.stepId === span.stepId;
                return (
                  <li key={s.spanId}>
                    <button
                      type="button"
                      data-testid={`trace-span-btn-${s.spanId}`}
                      aria-current={isActive ? "step" : undefined}
                      onClick={() => inspectSpan(s)}
                      className={`flex w-full items-center justify-between gap-2 border px-2 py-1 text-left transition-colors ${
                        isActive
                          ? "border-[var(--flow-sync)] bg-[#0f2547] font-semibold text-[#7dc0ff]"
                          : "border-[var(--rule-soft)] bg-[var(--desk)] text-[var(--ink-2)] hover:border-[var(--rule)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <span className="truncate">
                        {String(s.order).padStart(2, "0")} · {s.componentLabel}
                      </span>
                      <span className="shrink-0 tabular-nums text-[10px] text-[var(--ink-3)]">
                        @{(s.startMs / 1000).toFixed(1)}s
                        {s.nodeSimLatencyMs !== null ? ` · ~${s.nodeSimLatencyMs}ms` : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
