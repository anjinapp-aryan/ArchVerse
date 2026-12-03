"use client";

import React, { useMemo } from "react";
import {
  compareExperimentFrames,
  extractMetricsBreakdown,
} from "@/engine/lessons";
import { getLldBlueprint } from "@/engine/lld/lldCatalog";
import {
  getLldNavigationCurrent,
  isLldNavigationInLld,
} from "@/engine/lld/lldNavigation";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import type { SimulationHealth } from "@/engine/simulation/simulationTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  getActiveLessonDefinition,
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";

const SCENARIO_PRESETS: ReadonlyArray<{
  id: ScenarioPresetId;
  label: string;
  tag: string;
}> = [
  { id: "nominal", label: "Normal Operation", tag: "BASELINE" },
  { id: "slow-database", label: "Slow Database", tag: "LATENCY" },
  { id: "node-crash", label: "Node Failure & Recovery", tag: "FAULT" },
  { id: "traffic-spike", label: "High Traffic / Queue", tag: "LOAD" },
  { id: "cache-failure", label: "Cache Eviction Storm", tag: "DEGRADED" },
];

const NODE_DISPLAY_ORDER = [
  "ingress-gateway",
  "compute-rack",
  "cache-node",
  "storage-stack",
] as const;

const HEALTH_BADGE_STYLES: Readonly<Record<SimulationHealth, string>> = {
  healthy: "border-emerald-700 bg-emerald-50 text-emerald-800",
  degraded: "border-amber-700 bg-amber-50 text-amber-800",
  offline: "border-red-700 bg-red-50 text-red-800",
};

function formatSignedDelta(value: number, decimals: number): string {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const sign = normalized > 0 ? "+" : "";
  return `${sign}${normalized.toFixed(decimals)}`;
}

export function TelemetryRail() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const isPlaying = useWorkspaceStore((s) => s.isPlaying);
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const explodedView = useWorkspaceStore((s) => s.explodedView);
  const xrayMode = useWorkspaceStore((s) => s.xrayMode);
  const showBalloons = useWorkspaceStore((s) => s.showBalloons);
  const selectedTarget = useWorkspaceStore((s) => s.selectedTarget);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);
  const lessonMode = useWorkspaceStore((s) => s.lessonMode);
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);
  const returnToLldHld = useWorkspaceStore((s) => s.returnToLldHld);

  const lldCurrent =
    lldNavigation && isLldNavigationInLld(lldNavigation)
      ? getLldNavigationCurrent(lldNavigation)
      : null;
  const activeLldBlueprint = lldCurrent?.blueprintId
    ? getLldBlueprint(lldCurrent.blueprintId)
    : undefined;

  const setActiveScenario = useWorkspaceStore((s) => s.setActiveScenario);
  const setSelectedTarget = useWorkspaceStore((s) => s.setSelectedTarget);
  const jumpToLessonTime = useWorkspaceStore((s) => s.jumpToLessonTime);

  const frame = useMemo(
    () => selectSceneSimulationFrame(activeSceneId, currentTimeMs, activeScenario),
    [activeSceneId, currentTimeMs, activeScenario]
  );

  const breakdown = useMemo(() => extractMetricsBreakdown(frame), [frame]);

  const isLessonScene = isInteractiveLessonSceneId(activeSceneId);
  const activeLesson = useMemo(
    () => (isLessonScene ? getActiveLessonDefinition(activeSceneId) : null),
    [isLessonScene, activeSceneId]
  );

  const activeExperiment = useMemo(() => {
    if (!activeLesson) {
      return null;
    }
    return (
      activeLesson.experiments.find(
        (exp) => exp.scenarioId === activeScenario
      ) ?? null
    );
  }, [activeLesson, activeScenario]);

  const experimentComparison = useMemo(() => {
    if (!isLessonScene || activeScenario === "nominal") {
      return null;
    }
    const baselineFrame = selectSceneSimulationFrame(
      activeSceneId,
      currentTimeMs,
      "nominal"
    );
    return compareExperimentFrames(baselineFrame, frame);
  }, [isLessonScene, activeScenario, activeSceneId, currentTimeMs, frame]);

  const orderedNodes = useMemo(() => {
    if (activeSceneId === "demo-server-rack") {
      return NODE_DISPLAY_ORDER.map((id) => frame.nodes[id]).filter(
        (node): node is NonNullable<typeof node> => node !== undefined
      );
    }
    return Object.values(frame.nodes);
  }, [activeSceneId, frame.nodes]);

  const resolvePrimitiveIdForNode = (nodeId: string): string => {
    const match = inspectionCatalog?.primitives.find(
      (prim) => prim.simulationNodeId === nodeId || prim.id === nodeId
    );
    return match?.id ?? nodeId;
  };

  return (
    <section
      data-testid="telemetry-rail"
      aria-label="Telemetry and Scenario Controls"
      className="bg-slate-50/70 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-600">
          {activeLldBlueprint ? "Parent HLD Telemetry" : "Telemetry Readouts"}
        </span>
        <span
          data-testid="telemetry-fidelity-badge"
          className={`border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
            isPlaying
              ? "border-blue-700 bg-blue-50 text-blue-800"
              : "border-slate-400 bg-white text-slate-700"
          }`}
        >
          {isPlaying ? "LIVE SIM" : "PAUSED SNAPSHOT"}
        </span>
      </div>

      {activeLldBlueprint && lldCurrent && (
        <div
          data-testid="telemetry-lld-context-banner"
          className="mt-2.5 border border-blue-300 bg-blue-50/70 p-2 text-[11px] text-slate-700"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-blue-800">
              Inside LLD · {activeLldBlueprint.title}
            </span>
            <button
              type="button"
              onClick={returnToLldHld}
              className="border border-blue-700 bg-white px-1.5 py-0.5 font-mono text-[9px] font-semibold text-blue-800 hover:bg-blue-700 hover:text-white"
            >
              Return to HLD
            </button>
          </div>
          <p className="mt-1 font-mono text-[10px] leading-relaxed text-slate-600">
            Parent HLD node:{" "}
            <strong className="text-slate-900">
              {lldCurrent.hldComponentId ??
                activeLldBlueprint.simulationMapping.hldNodeIds[0]}
            </strong>
            . Numbers below reflect real Phase 3 HLD simulation state; internal
            stage activation is derived deterministically in the LLD inspector.
          </p>
        </div>
      )}

      {/* Live Quantitative Telemetry Readouts */}
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <div className="border border-slate-300 bg-white p-2.5">
          <div className="flex items-center justify-between gap-1 font-mono text-[10px] uppercase text-slate-500">
            <span>End-to-End</span>
            <span className="text-[9px] text-slate-400">
              Windowed ({(breakdown.windowed3s.windowMs / 1000).toFixed(0)}s)
            </span>
          </div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
            {breakdown.windowed3s.endToEndLatencyMs.toFixed(1)} ms
          </div>
          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500">
            Avg · p95: {breakdown.average.p95LatencyMs.toFixed(1)} ms
          </div>
        </div>

        <div className="border border-slate-300 bg-white p-2.5">
          <div className="flex items-center justify-between gap-1 font-mono text-[10px] uppercase text-slate-500">
            <span>Throughput</span>
            <span className="text-[9px] text-slate-400">
              Windowed ({(breakdown.windowed3s.windowMs / 1000).toFixed(0)}s)
            </span>
          </div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
            {breakdown.windowed3s.throughputRps.toFixed(2)} req/s
          </div>
          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500">
            Instant · active: {breakdown.instantaneous.activePackets} pkt
          </div>
        </div>

        <div className="border border-slate-300 bg-white p-2.5">
          <div className="flex items-center justify-between gap-1 font-mono text-[10px] uppercase text-slate-500">
            <span>Queue Depth</span>
            <span className="text-[9px] text-slate-400">Instantaneous</span>
          </div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
            {breakdown.instantaneous.totalQueueDepth} /{" "}
            {breakdown.instantaneous.totalQueueCapacity}
          </div>
          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500">
            avg node: {breakdown.average.avgNodeLatencyMs.toFixed(1)} ms
          </div>
        </div>

        <div className="border border-slate-300 bg-white p-2.5">
          <div className="flex items-center justify-between gap-1 font-mono text-[10px] uppercase text-slate-500">
            <span>Total / Ok / Fail</span>
            <span className="text-[9px] text-slate-400">Cumulative</span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            {breakdown.cumulative.failedCount} failed /{" "}
            {breakdown.cumulative.requestCount} total
          </div>
          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500">
            ok: {breakdown.cumulative.successfulCount} · in-flight:{" "}
            {breakdown.cumulative.inFlightCount}
          </div>
        </div>
      </div>

      {/* Compact Node Health & Queues Breakdown (clickable to inspect) */}
      <div className="mt-4">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-600">
            Node Health &amp; Queues
          </span>
          <span className="font-mono text-[10px] tabular-nums text-slate-600">
            t={(frame.time.currentMs / 1000).toFixed(2)}s
          </span>
        </div>

        <div className="mt-2 divide-y divide-slate-200 border border-slate-300 bg-white">
          {orderedNodes.map((node) => {
            const primitiveId = resolvePrimitiveIdForNode(node.nodeId);
            const isSelected =
              selectedTarget?.kind === "primitive" &&
              selectedTarget.id === primitiveId;

            return (
              <button
                key={node.nodeId}
                type="button"
                data-node-id={node.nodeId}
                aria-pressed={isSelected}
                disabled={Boolean(activeLldBlueprint)}
                title={
                  activeLldBlueprint
                    ? "Return to HLD to select HLD topology nodes"
                    : undefined
                }
                onClick={() => {
                  if (!activeLldBlueprint) {
                    setSelectedTarget({ kind: "primitive", id: primitiveId });
                  }
                }}
                className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors ${
                  activeLldBlueprint
                    ? "cursor-default opacity-80"
                    : isSelected
                      ? "bg-blue-50/70"
                      : "hover:bg-slate-50"
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-slate-900">
                    {node.label}
                  </div>
                  <div className="font-mono text-[10px] tabular-nums text-slate-500">
                    Q {node.metrics.queueDepth}/{node.metrics.maxQueueCapacity}{" "}
                    · Act {node.metrics.activeCount} ·{" "}
                    {node.metrics.processingLatencyMs.toFixed(0)} ms
                  </div>
                </div>
                <span
                  className={`shrink-0 border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                    HEALTH_BADGE_STYLES[node.metrics.health]
                  }`}
                >
                  {node.metrics.health}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Deterministic Scenario Presets */}
      <div className="mt-4">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            {isLessonScene ? "Experiments & Scenarios" : "Scenario Injection"}
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            DETERMINISTIC
          </span>
        </div>

        <div className="mt-2 space-y-1.5">
          {SCENARIO_PRESETS.map((preset) => {
            const selected = activeScenario === preset.id;
            const lessonExp = activeLesson
              ? activeLesson.experiments.find(
                  (e) => e.scenarioId === preset.id
                )
              : undefined;
            const displayLabel = lessonExp
              ? lessonExp.title.replace(/^Experiment [A-E]\s*—\s*/i, "")
              : preset.label;
            return (
              <button
                key={preset.id}
                type="button"
                data-scenario={preset.id}
                onClick={() => setActiveScenario(preset.id)}
                aria-pressed={selected}
                className={`flex w-full items-center justify-between border px-2.5 py-1.5 text-left text-xs transition-colors ${
                  selected
                    ? "border-slate-900 bg-white font-medium text-slate-950"
                    : "border-slate-200 bg-white/70 text-slate-600 hover:border-slate-400"
                }`}
              >
                <span>{displayLabel}</span>
                <span
                  className={`font-mono text-[10px] ${
                    selected ? "font-semibold text-blue-700" : "text-slate-500"
                  }`}
                >
                  {preset.tag}
                </span>
              </button>
            );
          })}
        </div>

        {/* Lesson 01 Experiment Guidance */}
        {activeExperiment && (
          <div
            data-testid="lesson-experiment-guide"
            className="mt-2.5 space-y-1.5 border border-slate-300 bg-white p-2.5 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-800">
                {activeExperiment.title}
              </span>
              <button
                type="button"
                onClick={() =>
                  jumpToLessonTime(activeExperiment.recommendedInspectTimeMs, {
                    cameraCue:
                      lessonMode === "guided" &&
                      activeExperiment.focusComponentIds?.[0]
                        ? {
                            mode: "focus-component",
                            targetId: activeExperiment.focusComponentIds[0],
                          }
                        : undefined,
                  })
                }
                className="shrink-0 border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-800 hover:border-blue-700 hover:text-blue-800"
              >
                Inspect t={(
                  activeExperiment.recommendedInspectTimeMs / 1000
                ).toFixed(1)}
                s
              </button>
            </div>
            <p className="leading-relaxed text-slate-700">
              <strong className="font-semibold text-slate-900">
                What to watch:
              </strong>{" "}
              {activeExperiment.whatToWatch}
            </p>
            <p className="leading-relaxed text-slate-600">
              <strong className="font-semibold text-slate-800">
                Expected impact:
              </strong>{" "}
              {activeExperiment.expectedImpact}
            </p>
          </div>
        )}

        {/* Live vs Normal Operation Comparison (Lesson 01) */}
        {experimentComparison && (
          <div
            data-testid="experiment-comparison-panel"
            className="mt-2.5 space-y-2 border border-blue-300 bg-blue-50/40 p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-900">
                vs Normal Operation Comparison
              </span>
              <span className="font-mono text-[10px] tabular-nums text-blue-800">
                t={(currentTimeMs / 1000).toFixed(2)}s
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
              <div className="border border-slate-200 bg-white px-2 py-1">
                <dt className="text-slate-500">End-to-End Δ</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {formatSignedDelta(
                    experimentComparison.endToEndLatencyDeltaMs,
                    1
                  )}{" "}
                  ms
                </dd>
              </div>
              <div className="border border-slate-200 bg-white px-2 py-1">
                <dt className="text-slate-500">p95 Latency Δ</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {formatSignedDelta(
                    experimentComparison.p95LatencyDeltaMs,
                    1
                  )}{" "}
                  ms
                </dd>
              </div>
              <div className="border border-slate-200 bg-white px-2 py-1">
                <dt className="text-slate-500">Throughput Δ</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {formatSignedDelta(
                    experimentComparison.throughputDeltaRps,
                    2
                  )}{" "}
                  req/s
                </dd>
              </div>
              <div className="border border-slate-200 bg-white px-2 py-1">
                <dt className="text-slate-500">Queue / Failed Δ</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {experimentComparison.queueDepthDelta >= 0 ? "+" : ""}
                  {experimentComparison.queueDepthDelta} Q ·{" "}
                  {experimentComparison.failedCountDelta >= 0 ? "+" : ""}
                  {experimentComparison.failedCountDelta} fail
                </dd>
              </div>
            </dl>

            {experimentComparison.bottleneckNode && (
              <div className="border border-slate-200 bg-white px-2 py-1 font-mono text-[10px] text-slate-700">
                <span className="font-semibold text-slate-900">Bottleneck:</span>{" "}
                {experimentComparison.bottleneckNode.label} (
                {Math.round(
                  experimentComparison.bottleneckNode.queueSaturation * 100
                )}
                % Q ·{" "}
                {experimentComparison.bottleneckNode.latencyMs.toFixed(1)} ms)
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-slate-700">
              {experimentComparison.summaryText}
            </p>
          </div>
        )}
      </div>

      {/* Active Viewport Inspection Summary */}
      <div className="mt-4 border-t border-slate-200 pt-3">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          Inspection State
        </div>
        <dl className="mt-2 space-y-1 font-mono text-[11px]">
          <div className="flex justify-between text-slate-600">
            <dt>Camera</dt>
            <dd className="text-slate-900">{cameraPreset}</dd>
          </div>
          <div className="flex justify-between text-slate-600">
            <dt>Exploded View</dt>
            <dd className="text-slate-900">{explodedView ? "ON" : "OFF"}</dd>
          </div>
          <div className="flex justify-between text-slate-600">
            <dt>X-Ray Cutaway</dt>
            <dd className="text-slate-900">{xrayMode ? "ON" : "OFF"}</dd>
          </div>
          <div className="flex justify-between text-slate-600">
            <dt>Drafting Callouts</dt>
            <dd className="text-slate-900">{showBalloons ? "ON" : "OFF"}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
