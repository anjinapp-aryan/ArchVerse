"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  FAILURE_LEARNING_SCENARIOS,
  computeFailureBeforeDuringAfter,
  getFailureScenarioById,
} from "@/engine/lessons/failureLearningGuide";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

export function FailureLearningPanel() {
  const activeFailureScenarioId = useWorkspaceStore((s) => s.activeFailureScenarioId);
  const failurePreviousContext = useWorkspaceStore((s) => s.failurePreviousContext);
  const externalReturnHref = useWorkspaceStore((s) => s.externalReturnHref);
  const runFailureScenario = useWorkspaceStore((s) => s.runFailureScenario);
  const clearFailureScenario = useWorkspaceStore((s) => s.clearFailureScenario);
  const returnFromFailureScenario = useWorkspaceStore((s) => s.returnFromFailureScenario);
  const scrubTo = useWorkspaceStore((s) => s.scrubTo);

  const [selectedId, setSelectedId] = useState<string>(
    activeFailureScenarioId ?? FAILURE_LEARNING_SCENARIOS[0]!.id
  );
  const [expanded, setExpanded] = useState(Boolean(activeFailureScenarioId));

  useEffect(() => {
    if (activeFailureScenarioId) {
      setSelectedId(activeFailureScenarioId);
      setExpanded(true);
    }
  }, [activeFailureScenarioId]);

  const effectiveId = activeFailureScenarioId ?? selectedId;
  const scenario = useMemo(
    () => getFailureScenarioById(effectiveId) ?? FAILURE_LEARNING_SCENARIOS[0]!,
    [effectiveId]
  );

  const comparison = useMemo(
    () =>
      expanded
        ? computeFailureBeforeDuringAfter("lesson-request-journey", scenario)
        : null,
    [expanded, scenario]
  );

  return (
    <div
      data-testid="failure-learning-panel"
      className="mt-3 border border-[var(--rule)] bg-[var(--paper)]"
    >
      <button
        type="button"
        data-testid="failure-learning-toggle"
        aria-expanded={expanded}
        aria-controls="failure-learning-body"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left font-mono text-[11px] font-semibold text-[#fcd34d] hover:bg-[var(--desk)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
      >
        <span className="flex items-center gap-1.5">
          <span className="border border-[var(--flow-alert)] bg-[#2e2410] px-1 py-px text-[10px] uppercase">
            CHAOS LAB
          </span>
          <span>Failure Demonstrations ({FAILURE_LEARNING_SCENARIOS.length})</span>
        </span>
        <span className="text-[var(--ink-3)]">{expanded ? "▲" : "▼"}</span>
      </button>

      {expanded && (
        <div
          id="failure-learning-body"
          data-testid="failure-learning-body"
          className="space-y-2.5 border-t border-[var(--rule)] p-2.5 text-[11.5px]"
        >
          <div>
            <label
              htmlFor="failure-scenario-select"
              className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]"
            >
              Choose Failure Scenario
            </label>
            <select
              id="failure-scenario-select"
              data-testid="failure-scenario-select"
              value={scenario.id}
              onChange={(e) => setSelectedId(e.target.value)}
              className="mt-1 h-8 w-full border border-[var(--rule)] bg-[var(--desk)] px-2 font-mono text-[11px] text-[var(--ink)]"
            >
              {FAILURE_LEARNING_SCENARIOS.map((item) => (
                <option key={item.id} value={item.id}>
                  [{item.severity.toUpperCase()}] {item.title}
                </option>
              ))}
            </select>
          </div>

          <p className="text-[var(--ink-2)]">{scenario.summary}</p>

          <div role="status" aria-live="polite" className="sr-only">
            {activeFailureScenarioId
              ? `Active failure demonstration: ${scenario.title}`
              : "No active failure demonstration"}
          </div>
          <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
            <button
              type="button"
              data-testid="failure-inject-run"
              onClick={() => {
                setSelectedId(scenario.id);
                runFailureScenario(scenario.id);
              }}
              className="border border-[var(--flow-critical)] bg-[#34141c] px-2.5 py-1 font-semibold text-[#ff8f9b] hover:bg-[var(--flow-critical)] hover:text-[#ffffff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
            >
              Inject &amp; Inspect Failure
            </button>
            {activeFailureScenarioId && (
              <button
                type="button"
                data-testid="failure-clear-btn"
                onClick={clearFailureScenario}
                className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1 text-[var(--ink-2)] hover:border-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
              >
                Restore Healthy
              </button>
            )}
            {failurePreviousContext && (
              <button
                type="button"
                data-testid="failure-return-context-btn"
                onClick={returnFromFailureScenario}
                className="border border-[var(--flow-sync)] bg-[#0f2547] px-2 py-1 font-semibold text-[#7dc0ff] hover:bg-[var(--flow-sync)] hover:text-[#ffffff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
              >
                ← Return to Previous Context
              </button>
            )}
          </div>

          {(failurePreviousContext || externalReturnHref) && (
            <div
              data-testid="failure-preserved-context-banner"
              className="flex flex-wrap items-center justify-between gap-2 border border-[var(--flow-sync)] bg-[#0f2547]/60 px-2 py-1.5 font-mono text-[10.5px] text-[#9ccfff]"
            >
              <span>
                {failurePreviousContext ? (
                  <>
                    Preserved:{" "}
                    <strong>
                      {failurePreviousContext.wasInLld && failurePreviousContext.lldBlueprintId
                        ? `LLD (${failurePreviousContext.lldBlueprintId})`
                        : failurePreviousContext.activeSceneId}
                    </strong>
                    {failurePreviousContext.selectedTarget
                      ? ` · ${failurePreviousContext.selectedTarget.id}`
                      : ""}
                    {` · t=${(failurePreviousContext.currentTimeMs / 1000).toFixed(1)}s`}
                    {failurePreviousContext.viewportMode === "2d" ? " · 2D" : ""}
                  </>
                ) : (
                  "Entered from external workspace"
                )}
              </span>
              {externalReturnHref && (
                <Link
                  href={externalReturnHref}
                  data-testid="failure-return-external-link"
                  className="font-semibold text-[#7dc0ff] underline hover:text-[#ffffff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
                >
                  ← Back to{" "}
                  {externalReturnHref.startsWith("/labs")
                    ? "Lab"
                    : externalReturnHref.startsWith("/workbench")
                      ? "Workbench"
                      : "Previous Page"}
                </Link>
              )}
            </div>
          )}

          {/* Before / During / After Quantitative Comparison */}
          {comparison && (
            <div
              data-testid="failure-bda-comparison"
              className="space-y-1.5 border border-[var(--rule)] bg-[var(--desk)] p-2"
            >
              <div className="flex items-center justify-between font-mono text-[10.5px] font-semibold uppercase text-[#7dc0ff]">
                <span>Before vs During vs Recovery</span>
                <span className="text-[var(--ink-3)]">Deterministic</span>
              </div>
              <div className="grid grid-cols-3 gap-1 font-mono text-[10.5px]">
                {[comparison.healthy, comparison.during, comparison.recovered].map(
                  (snap) => (
                    <button
                      key={snap.phaseLabel}
                      type="button"
                      onClick={() => scrubTo(snap.timeMs)}
                      className="border border-[var(--rule)] bg-[var(--paper)] p-1.5 text-left hover:border-[var(--flow-sync)]"
                      title={`Jump timeline to ${(snap.timeMs / 1000).toFixed(1)}s`}
                    >
                      <div className="truncate font-semibold text-[var(--ink)]">
                        {snap.phaseLabel.split(" ")[0]}
                      </div>
                      <div className="text-[10px] text-[var(--ink-3)]">
                        t={(snap.timeMs / 1000).toFixed(1)}s
                      </div>
                      <div className="mt-1 tabular-nums text-[var(--ink-2)]">
                        p95: {snap.p95LatencyMs}ms
                      </div>
                      <div className="tabular-nums text-[var(--ink-2)]">
                        Q: {snap.totalQueueDepth} · Err: {snap.failedCount}
                      </div>
                      <div
                        className={`mt-0.5 text-[10px] ${
                          snap.offlineNodes > 0
                            ? "text-[#ff8f9b]"
                            : snap.degradedNodes > 0
                              ? "text-[#fcd34d]"
                              : "text-[#6ee7b7]"
                        }`}
                      >
                        {snap.offlineNodes > 0
                          ? `${snap.offlineNodes} offline`
                          : snap.degradedNodes > 0
                            ? `${snap.degradedNodes} degraded`
                            : "All healthy"}
                      </div>
                    </button>
                  )
                )}
              </div>
            </div>
          )}

          {/* 7-Stage Failure Lifecycle */}
          <div className="border border-[var(--rule)] bg-[var(--desk)] p-2">
            <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
              Failure Lifecycle
            </div>
            <ol className="mt-1.5 space-y-1">
              {scenario.lifecycle.map((step, i) => (
                <li key={step.stage} className="text-[11px] leading-snug">
                  <span className="font-mono font-semibold text-[#7dc0ff]">
                    0{i + 1} {step.label}:
                  </span>{" "}
                  <span className="text-[var(--ink-2)]">{step.summary}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* Architect Diagnosis & Mitigation */}
          <div className="space-y-1.5 border border-[var(--rule)] bg-[var(--desk)] p-2 text-[11px]">
            <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[#fcd34d]">
              Architect Diagnosis &amp; Recovery
            </div>
            <p className="text-[var(--ink-2)]">
              <strong className="text-[var(--ink)]">Root cause:</strong> {scenario.diagnosis.rootCause}
            </p>
            <p className="text-[var(--ink-2)]">
              <strong className="text-[var(--ink)]">Request impact:</strong> {scenario.diagnosis.impactOnRequest}
            </p>
            <p className="text-[var(--ink-2)]">
              <strong className="text-[var(--ink)]">Retry &amp; Timeout:</strong> {scenario.diagnosis.retryBehavior} {scenario.diagnosis.timeoutBehavior}
            </p>
            <p className="text-[var(--ink-2)]">
              <strong className="text-[var(--ink)]">Consistency:</strong> {scenario.diagnosis.dataConsistencyImplications}
            </p>
            <p className="text-[#6ee7b7]">
              <strong>Immediate mitigation:</strong> {scenario.diagnosis.immediateMitigation}
            </p>
            <p className="text-[#7dc0ff]">
              <strong>Long-term fix:</strong> {scenario.diagnosis.longTermImprovement}
            </p>
            {scenario.diagnosis.alternativeStrategies.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-[var(--ink-3)]">
                {scenario.diagnosis.alternativeStrategies.map((alt) => (
                  <li key={alt.strategy}>
                    <strong className="text-[var(--ink-2)]">{alt.strategy}:</strong> {alt.tradeOff}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
