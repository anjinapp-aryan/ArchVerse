"use client";

import React, { useMemo } from "react";
import { Sparkline, type SparklineTone } from "@/components/lab/Sparkline";
import {
  STATUS_GLYPH,
  STATUS_TEXT_COLOR,
  classifyMetric,
  describeMetricForSr,
  formatMetricDelta,
  formatMetricValue,
  thresholdMarks,
  type TelemetryMetricKey,
} from "@/components/lab/telemetryStatus";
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
import {
  computeTelemetrySeries,
  type TelemetrySample,
} from "@/engine/simulation/telemetrySeries";
import type { SimulationHealth } from "@/engine/simulation/simulationTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  getActiveLessonDefinition,
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { FailureLearningPanel } from "./FailureLearningPanel";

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
  healthy: "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]",
  degraded: "border-[var(--flow-alert)] bg-[#2e2410] text-[#fcd34d]",
  offline: "border-[var(--flow-critical)] bg-[#34141c] text-[#ff8f9b]",
};

type TelemetrySparkMetric = TelemetryMetricKey;

const TELEMETRY_SPARKS: ReadonlyArray<{
  metric: TelemetrySparkMetric;
  label: string;
  unit: string;
  tone: SparklineTone;
  pick: (sample: TelemetrySample) => number;
}> = [
  { metric: "rps", label: "Throughput", unit: "req/s", tone: "accent", pick: (s) => s.rps },
  { metric: "p95", label: "p95 latency", unit: "ms", tone: "neutral", pick: (s) => s.p95Ms },
  { metric: "errorPct", label: "Error rate", unit: "%", tone: "bad", pick: (s) => s.errorRatePct },
  { metric: "hitPct", label: "Cache hit", unit: "%", tone: "good", pick: (s) => s.cacheHitRatePct },
  { metric: "queueDepth", label: "Queue depth", unit: "", tone: "neutral", pick: (s) => s.queueDepth },
];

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
  // Reference-stable (EMPTY_LAB_INTERVENTIONS when no lab state is active).
  const labInterventions = useWorkspaceStore((s) => s.labInterventions);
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
    () =>
      selectSceneSimulationFrame(
        activeSceneId,
        currentTimeMs,
        activeScenario,
        labInterventions
      ),
    [activeSceneId, currentTimeMs, activeScenario, labInterventions]
  );

  const labInterventionsActive =
    labInterventions.overrides.length > 0 ||
    labInterventions.chaosEvents.length > 0;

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

  // Pristine "nominal" frame with NO lab interventions. Single memoized lookup
  // shared by the experiment comparison and the sparkline baselines.
  const baselineFrame = useMemo(() => {
    const needed =
      labInterventionsActive || (isLessonScene && activeScenario !== "nominal");
    return needed
      ? selectSceneSimulationFrame(activeSceneId, currentTimeMs, "nominal")
      : null;
  }, [labInterventionsActive, isLessonScene, activeScenario, activeSceneId, currentTimeMs]);

  const experimentComparison = useMemo(() => {
    if (!isLessonScene || !baselineFrame) {
      return null;
    }
    return compareExperimentFrames(baselineFrame, frame);
  }, [isLessonScene, baselineFrame, frame]);

  // Rolling, bounded (24 x 500 ms buckets) series derived purely from the
  // frames; recomputed only when a memoized frame changes. Baseline series is
  // only produced while lab interventions are active.
  const sparkSeries = useMemo(() => {
    const { samples } = computeTelemetrySeries(frame);
    const baseSamples =
      labInterventionsActive && baselineFrame
        ? computeTelemetrySeries(baselineFrame).samples
        : null;
    return TELEMETRY_SPARKS.map((spec) => {
      const values = samples.map(spec.pick);
      const baseValues = baseSamples ? baseSamples.map(spec.pick) : null;
      const latest = values[values.length - 1] ?? 0;
      const base = baseValues ? (baseValues[baseValues.length - 1] ?? 0) : null;
      return {
        ...spec,
        values,
        baseValues,
        latest,
        base,
        // A cache hit-rate series that is all zero means "no cache lookups
        // yet" (telemetrySeries reports 0 when hits + misses === 0), not a
        // critical miss rate.
        status:
          spec.metric === "hitPct" && values.every((v) => v === 0)
            ? ("ok" as const)
            : classifyMetric(spec.metric, latest),
      };
    });
  }, [frame, baselineFrame, labInterventionsActive]);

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
      className="bg-[var(--desk)] p-3.5"
    >
      <div className="atlas-datasheet flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="atlas-section-index">C</span>
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
            {activeLldBlueprint ? "Parent HLD Telemetry" : "Telemetry & Scenarios"}
          </span>
        </div>
        <span
          data-testid="telemetry-fidelity-badge"
          className={`border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
            isPlaying
              ? "border-[var(--flow-sync)] bg-[#0f2547] text-[#7dc0ff]"
              : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]"
          }`}
        >
          {isPlaying ? "LIVE SIM" : "PAUSED SNAPSHOT"}
        </span>
      </div>

      {activeLldBlueprint && lldCurrent && (
        <div
          data-testid="telemetry-lld-context-banner"
          className="mt-2.5 border border-[var(--flow-sync)] bg-[#0f2547] p-2 text-[11px] text-[var(--ink-2)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
              Inside LLD · {activeLldBlueprint.title}
            </span>
            <button
              type="button"
              onClick={returnToLldHld}
              className="border border-[var(--flow-sync)] bg-[var(--paper)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#7dc0ff] hover:bg-[var(--flow-sync)] hover:text-white"
            >
              Return to HLD
            </button>
          </div>
          <p className="mt-1 font-mono text-[11px] leading-relaxed text-[var(--ink-2)]">
            Parent HLD node:{" "}
            <strong className="text-[var(--ink)]">
              {lldCurrent.hldComponentId ??
                activeLldBlueprint.simulationMapping.hldNodeIds[0]}
            </strong>
            . Numbers below reflect real Phase 3 HLD simulation state; internal
            stage activation is derived deterministically in the LLD inspector.
          </p>
        </div>
      )}

      {/* Live Quantitative Telemetry Readouts */}
      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
        <div className="min-w-0 border border-[var(--rule)] bg-[var(--paper)] p-2">
          <div className="flex items-center justify-between gap-1 font-mono text-[11px] uppercase text-[var(--ink-3)]">
            <span>End-to-End</span>
            <span className="text-[11px]">
              Windowed ({(breakdown.windowed3s.windowMs / 1000).toFixed(0)}s)
            </span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--ink)]">
            {breakdown.windowed3s.endToEndLatencyMs.toFixed(1)} ms
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
            Avg · p95: {breakdown.average.p95LatencyMs.toFixed(1)} ms
          </div>
        </div>

        <div className="min-w-0 border border-[var(--rule)] bg-[var(--paper)] p-2">
          <div className="flex items-center justify-between gap-1 font-mono text-[11px] uppercase text-[var(--ink-3)]">
            <span>Throughput</span>
            <span className="text-[11px]">
              Windowed ({(breakdown.windowed3s.windowMs / 1000).toFixed(0)}s)
            </span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--ink)]">
            {breakdown.windowed3s.throughputRps.toFixed(2)} req/s
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
            Instant · active: {breakdown.instantaneous.activePackets} pkt
          </div>
        </div>

        <div className="min-w-0 border border-[var(--rule)] bg-[var(--paper)] p-2">
          <div className="flex items-center justify-between gap-1 font-mono text-[11px] uppercase text-[var(--ink-3)]">
            <span>Queue Depth</span>
            <span className="text-[11px]">Instantaneous</span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[var(--ink)]">
            {breakdown.instantaneous.totalQueueDepth} /{" "}
            {breakdown.instantaneous.totalQueueCapacity}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
            avg node: {breakdown.average.avgNodeLatencyMs.toFixed(1)} ms
          </div>
        </div>

        <div className="min-w-0 border border-[var(--rule)] bg-[var(--paper)] p-2">
          <div className="flex items-center justify-between gap-1 font-mono text-[11px] uppercase text-[var(--ink-3)]">
            <span>Total / Ok / Fail</span>
            <span className="text-[11px]">Cumulative</span>
          </div>
          <div className="mt-1 font-mono text-[13px] font-semibold tabular-nums text-[var(--ink)]">
            {breakdown.cumulative.failedCount} failed /{" "}
            {breakdown.cumulative.requestCount} total
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
            ok: {breakdown.cumulative.successfulCount} · in-flight:{" "}
            {breakdown.cumulative.inFlightCount}
          </div>
        </div>
      </div>

      {/* Rolling telemetry sparklines (derived from the frame, incl. lab interventions) */}
      <div className="mt-3" data-testid="telemetry-sparklines">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
            Rolling Telemetry
          </span>
          {labInterventionsActive ? (
            <span
              data-testid="telemetry-lab-interventions-active"
              className="border border-[var(--flow-alert)] bg-[#2e2410] px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#fcd34d]"
            >
              Lab interventions active
            </span>
          ) : (
            <span className="font-mono text-[11px] text-[var(--ink-3)]">
              12s window
            </span>
          )}
        </div>
        <p className="mt-1 font-mono text-[11px] text-[var(--ink-3)]">
          Dashed line = warn/crit threshold
          {labInterventionsActive ? " · thin grey line = base (no interventions)" : ""}
        </p>
        <div className="mt-1.5 divide-y divide-[var(--rule-soft)] border border-[var(--rule)] bg-[var(--paper)]">
          {sparkSeries.map((spark) => {
            const showBase = spark.base !== null;
            const delta = showBase ? spark.latest - (spark.base as number) : 0;
            const unit = spark.unit ? ` ${spark.unit}` : "";
            return (
              <div
                key={spark.metric}
                data-testid={`telemetry-spark-${spark.metric}`}
                data-latest={String(spark.latest)}
                data-status={spark.status}
                className="px-2 py-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase text-[var(--ink-3)]">
                    {spark.label}
                  </span>
                  <span
                    data-testid={`telemetry-status-${spark.metric}`}
                    className="inline-block min-w-[6.5ch] text-right font-mono text-[11px] font-semibold"
                    style={{ color: STATUS_TEXT_COLOR[spark.status] }}
                  >
                    {STATUS_GLYPH[spark.status]}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2">
                  <Sparkline
                    values={spark.values}
                    baselineValues={spark.baseValues ?? undefined}
                    thresholds={thresholdMarks(spark.metric)}
                    width={96}
                    height={22}
                    label={spark.label}
                    unit={spark.unit}
                    tone={spark.tone}
                    showValue={false}
                    formatValue={(v) => formatMetricValue(spark.metric, v)}
                    ariaSummary={describeMetricForSr({
                      label: spark.label,
                      unit: spark.unit,
                      latest: spark.latest,
                      base: spark.base ?? undefined,
                      status: spark.status,
                      metric: spark.metric,
                    })}
                  />
                  <dl
                    className="m-0 grid shrink-0 grid-cols-[auto_9ch] items-baseline gap-x-2 font-mono tabular-nums"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    <dt className="text-[11px] text-[var(--ink-3)]">now</dt>
                    <dd
                      data-testid={`telemetry-now-${spark.metric}`}
                      className="m-0 text-right text-[13px] font-semibold text-[var(--ink)]"
                    >
                      {formatMetricValue(spark.metric, spark.latest)}
                      {unit}
                    </dd>
                    {showBase ? (
                      <>
                        <dt className="text-[11px] text-[var(--ink-3)]">base</dt>
                        <dd
                          data-testid={`telemetry-base-${spark.metric}`}
                          className="m-0 text-right text-[12px] text-[var(--ink-2)]"
                        >
                          {formatMetricValue(spark.metric, spark.base as number)}
                          {unit}
                        </dd>
                        <dt className="text-[11px] text-[var(--ink-3)]">delta</dt>
                        <dd
                          data-testid={`telemetry-delta-${spark.metric}`}
                          className="m-0 text-right text-[12px] text-[var(--ink-2)]"
                        >
                          {formatMetricDelta(spark.metric, delta)}
                          {unit}
                        </dd>
                      </>
                    ) : null}
                  </dl>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Compact Node Health & Queues Breakdown (clickable to inspect) */}
      <div className="mt-3">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
            Node Health &amp; Queues
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
            t={(frame.time.currentMs / 1000).toFixed(2)}s
          </span>
        </div>

        <div className="mt-1.5 divide-y divide-[var(--rule-soft)] border border-[var(--rule)] bg-[var(--paper)]">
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
                      ? "bg-[#0f2547]"
                      : "hover:bg-[var(--desk)]"
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-[var(--ink)]">
                    {node.label}
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
                    Q {node.metrics.queueDepth}/{node.metrics.maxQueueCapacity}{" "}
                    · Act {node.metrics.activeCount} ·{" "}
                    {node.metrics.processingLatencyMs.toFixed(0)} ms
                  </div>
                </div>
                <span
                  className={`shrink-0 border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${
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
      <div className="mt-3">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
            {isLessonScene ? "Experiments & Scenarios" : "Scenario Injection"}
          </span>
          <span className="font-mono text-[11px] text-[var(--ink-3)]">
            DETERMINISTIC
          </span>
        </div>

        <div className="mt-1.5 space-y-1">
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
                className={`flex w-full items-center justify-between border px-2.5 py-1.5 text-left text-[11.5px] transition-colors ${
                  selected
                    ? "border-[var(--ink)] bg-[var(--paper)] font-semibold text-[var(--ink)]"
                    : "border-[var(--rule-soft)] bg-[var(--paper)]/70 text-[var(--ink-2)] hover:border-[var(--rule)]"
                }`}
              >
                <span>{displayLabel}</span>
                <span
                  className={`font-mono text-[11px] ${
                    selected
                      ? "font-semibold text-[var(--flow-sync)]"
                      : "text-[var(--ink-3)]"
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
            className="mt-2 space-y-1.5 border border-[var(--rule)] bg-[var(--paper)] p-2.5 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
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
                className="shrink-0 border border-[var(--rule)] bg-[var(--desk)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
              >
                Inspect t={(
                  activeExperiment.recommendedInspectTimeMs / 1000
                ).toFixed(1)}
                s
              </button>
            </div>
            <p className="leading-relaxed text-[var(--ink-2)]">
              <strong className="font-semibold text-[var(--ink)]">
                What to watch:
              </strong>{" "}
              {activeExperiment.whatToWatch}
            </p>
            <p className="leading-relaxed text-[var(--ink-2)]">
              <strong className="font-semibold text-[var(--ink)]">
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
            className="mt-2 space-y-2 border border-[var(--flow-sync)] bg-[#0f2547]/60 p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
                vs Normal Operation Comparison
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[#7dc0ff]">
                t={(currentTimeMs / 1000).toFixed(2)}s
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">End-to-End Δ</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {formatSignedDelta(
                    experimentComparison.endToEndLatencyDeltaMs,
                    1
                  )}{" "}
                  ms
                </dd>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">p95 Latency Δ</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {formatSignedDelta(
                    experimentComparison.p95LatencyDeltaMs,
                    1
                  )}{" "}
                  ms
                </dd>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">Throughput Δ</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {formatSignedDelta(
                    experimentComparison.throughputDeltaRps,
                    2
                  )}{" "}
                  req/s
                </dd>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">Queue / Failed Δ</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {experimentComparison.queueDepthDelta >= 0 ? "+" : ""}
                  {experimentComparison.queueDepthDelta} Q ·{" "}
                  {experimentComparison.failedCountDelta >= 0 ? "+" : ""}
                  {experimentComparison.failedCountDelta} fail
                </dd>
              </div>
            </dl>

            {experimentComparison.bottleneckNode && (
              <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1 font-mono text-[11px] text-[var(--ink-2)]">
                <span className="font-semibold text-[var(--ink)]">
                  Bottleneck:
                </span>{" "}
                {experimentComparison.bottleneckNode.label} (
                {Math.round(
                  experimentComparison.bottleneckNode.queueSaturation * 100
                )}
                % Q ·{" "}
                {experimentComparison.bottleneckNode.latencyMs.toFixed(1)} ms)
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-[var(--ink-2)]">
              {experimentComparison.summaryText}
            </p>
          </div>
        )}
      </div>

      {/* Realistic Failure Demonstrations (12 guided failure scenarios + Before/During/After) */}
      <FailureLearningPanel />

      {/* Active Viewport Inspection Summary */}
      <div className="mt-3 border-t border-[var(--rule)] pt-2.5">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
          Inspection State
        </div>
        <dl className="mt-1.5 divide-y divide-[var(--rule-soft)] border border-[var(--rule)] bg-[var(--paper)] font-mono text-[11px]">
          <div className="flex justify-between px-2 py-1 text-[var(--ink-2)]">
            <dt>Camera</dt>
            <dd className="text-[var(--ink)]">{cameraPreset}</dd>
          </div>
          <div className="flex justify-between px-2 py-1 text-[var(--ink-2)]">
            <dt>Exploded View</dt>
            <dd className="text-[var(--ink)]">{explodedView ? "ON" : "OFF"}</dd>
          </div>
          <div className="flex justify-between px-2 py-1 text-[var(--ink-2)]">
            <dt>X-Ray Cutaway</dt>
            <dd className="text-[var(--ink)]">{xrayMode ? "ON" : "OFF"}</dd>
          </div>
          <div className="flex justify-between px-2 py-1 text-[var(--ink-2)]">
            <dt>Drafting Callouts</dt>
            <dd className="text-[var(--ink)]">{showBalloons ? "ON" : "OFF"}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
