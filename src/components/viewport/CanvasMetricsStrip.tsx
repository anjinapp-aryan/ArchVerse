"use client";

import React, { useMemo } from "react";
import {
  type CanvasMetricTone,
  extractCanvasMetrics,
} from "@/engine/simulation/canvasMetrics";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

const METRICS_BUCKET_MS = 200;

const TONE_DOT: Readonly<Record<CanvasMetricTone, string>> = {
  ok: "#059669",
  warn: "#d97706",
  critical: "#dc2626",
  idle: "#94a3b8",
};

const TONE_VALUE: Readonly<Record<CanvasMetricTone, string>> = {
  ok: "text-[var(--ink)]",
  warn: "text-[#92400e]",
  critical: "text-[#991b1b]",
  idle: "text-[var(--ink-3)]",
};

/** Non-colour status cue: glyph (visible) + word (screen readers). */
const TONE_GLYPH: Readonly<Record<CanvasMetricTone, string>> = {
  ok: "",
  warn: "\u25B2",
  critical: "\u25A0",
  idle: "",
};
const TONE_WORD: Readonly<Record<CanvasMetricTone, string>> = {
  ok: "ok",
  warn: "warning",
  critical: "critical",
  idle: "idle",
};

export interface CanvasMetricsStripProps {
  /** Lowest allowed top offset (px) so the strip clears a wrapped toolbar row. */
  readonly minTopPx?: number;
}

/**
 * Live 4-tile metrics strip pinned to the canvas's top-left corner. Pure DOM
 * overlay (0 WebGL draw calls) fed by the same simulation frame as the
 * TelemetryRail, so it updates as the timeline plays or is scrubbed.
 *
 * Its footprint is reserved in the badge layout (`CANVAS_METRICS_STRIP`), so
 * on-node pill badges are pushed clear of it.
 */
export function CanvasMetricsStrip({ minTopPx }: CanvasMetricsStripProps = {}) {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  // 200ms buckets: the strip re-renders ~5x/s during playback, not every frame.
  const currentTimeMs = useWorkspaceStore(
    (s) => Math.floor(s.currentTimeMs / METRICS_BUCKET_MS) * METRICS_BUCKET_MS
  );
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  // Reference-stable (EMPTY_LAB_INTERVENTIONS when no lab state is active).
  const labInterventions = useWorkspaceStore((s) => s.labInterventions);
  const isPlaying = useWorkspaceStore((s) => s.isPlaying);

  const tiles = useMemo(() => {
    const frame = selectSceneSimulationFrame(
      activeSceneId,
      currentTimeMs,
      activeScenario,
      labInterventions
    );
    // Baseline is deliberately the pristine "nominal" run with NO lab
    // interventions: deltas show the learner's experiment (preset + sliders +
    // chaos) against unmodified normal operation.
    const baseline =
      activeScenario === "nominal" &&
      labInterventions.overrides.length === 0 &&
      labInterventions.chaosEvents.length === 0
        ? undefined
        : selectSceneSimulationFrame(activeSceneId, currentTimeMs, "nominal");
    return extractCanvasMetrics(frame, baseline);
  }, [activeSceneId, currentTimeMs, activeScenario, labInterventions]);

  return (
    <div
      data-testid="canvas-metrics-strip"
      data-live={isPlaying ? "true" : "false"}
      role="group"
      aria-label="Live simulation metrics"
      className="pointer-events-none absolute left-4 top-[42px] z-20 flex gap-1 lg:left-8 lg:top-[58px]"
      style={
        minTopPx !== undefined ? { top: minTopPx } : undefined
      }
    >
      {tiles.map((tile) => (
        <div
          key={tile.key}
          data-metric-key={tile.key}
          data-metric-tone={tile.tone}
          title={tile.description}
          className="pointer-events-auto w-[100px] shrink-0 border border-[var(--ink)]/80 bg-white/95 px-2 py-1 shadow-[0_1px_2px_rgba(15,23,42,0.12)]"
        >
          <div className="flex items-center gap-1 font-mono text-[11px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--ink-2)]">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                isPlaying && tile.tone !== "idle" ? "animate-pulse" : ""
              }`}
              style={{ backgroundColor: TONE_DOT[tile.tone] }}
            />
            <span className="truncate">{tile.label}</span>
            {TONE_GLYPH[tile.tone] && (
              <span
                aria-hidden="true"
                data-metric-glyph={tile.tone}
                className={`ml-auto shrink-0 text-[11px] leading-none ${TONE_VALUE[tile.tone]}`}
              >
                {TONE_GLYPH[tile.tone]}
              </span>
            )}
            <span className="sr-only">
              status {TONE_WORD[tile.tone]}. {tile.description}
            </span>
          </div>
          <div className="mt-1 flex h-5 items-baseline gap-0.5 overflow-hidden leading-none">
            <span
              className={`font-mono text-[16px] font-semibold tabular-nums [font-variant-numeric:tabular-nums] ${TONE_VALUE[tile.tone]}`}
            >
              {tile.value}
            </span>
            {tile.unit && (
              <span className="truncate font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
                {tile.unit}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
