"use client";

import React from "react";
import {
  GridIcon,
  LayersIcon,
  ResetIcon,
  TagIcon,
  XRayIcon,
} from "@/components/shell/DraftingIcons";
import type {
  EngineQualityTier,
  EngineRenderStats,
  ViewportStatus,
} from "@/engine/core/engineTypes";
import type { CameraPreset } from "@/engines/content/shellSchema";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

export interface ViewportToolbarProps {
  readonly status: ViewportStatus;
  readonly stats: EngineRenderStats;
  readonly qualityTier: EngineQualityTier;
  /** Show the FPS / draw-call readout (enabled with `?debug`). */
  readonly showDebug?: boolean;
}

const VIEWPORT_CAMERA_PRESETS: ReadonlyArray<{
  id: CameraPreset;
  label: string;
}> = [
  { id: "isometric", label: "ISO" },
  { id: "top-blueprint", label: "TOP" },
  { id: "front-elevation", label: "FRONT" },
  { id: "side-elevation", label: "SIDE" },
];

export function ViewportToolbar({
  status,
  stats,
  qualityTier,
  showDebug = false,
}: ViewportToolbarProps) {
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const explodedView = useWorkspaceStore((s) => s.explodedView);
  const xrayMode = useWorkspaceStore((s) => s.xrayMode);
  const showGrid = useWorkspaceStore((s) => s.showGrid);
  const showBalloons = useWorkspaceStore((s) => s.showBalloons);

  const setCameraPreset = useWorkspaceStore((s) => s.setCameraPreset);
  const requestCameraReset = useWorkspaceStore((s) => s.requestCameraReset);
  const toggleExplodedView = useWorkspaceStore((s) => s.toggleExplodedView);
  const toggleXrayMode = useWorkspaceStore((s) => s.toggleXrayMode);
  const toggleGrid = useWorkspaceStore((s) => s.toggleGrid);
  const toggleBalloons = useWorkspaceStore((s) => s.toggleBalloons);

  return (
    <div
      data-testid="viewport-toolbar"
      className="pointer-events-auto flex flex-wrap items-center justify-end gap-1"
    >
      {/* Unified Camera Preset Selector */}
      <div
        role="group"
        aria-label="Viewport Camera Presets"
        className="hidden h-7 border border-[var(--rule)] bg-[var(--paper)]/95 font-mono text-[11px] sm:flex"
      >
        {VIEWPORT_CAMERA_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            data-preset={preset.id}
            aria-label={`Viewport Camera: ${preset.label}`}
            aria-pressed={cameraPreset === preset.id}
            onClick={() => setCameraPreset(preset.id)}
            className={`border-r border-[var(--rule-soft)] px-2 last:border-r-0 transition-colors ${
              cameraPreset === preset.id
                ? "bg-[var(--flow-sync)] font-semibold text-white"
                : "text-[var(--ink-2)] hover:bg-[var(--desk)] hover:text-[var(--ink)]"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Camera Reset */}
      <button
        type="button"
        onClick={requestCameraReset}
        aria-label="Reset Viewport Camera"
        title="Reset Viewport Camera"
        className="hidden h-7 items-center gap-1 border border-[var(--rule)] bg-[var(--paper)]/95 px-2 font-mono text-[11px] text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)] sm:inline-flex"
      >
        <ResetIcon className="h-3 w-3" />
        <span className="hidden md:inline">Reset</span>
      </button>

      {/* Spatial Inspection & Drafting Sheet Toggles */}
      <div className="flex items-center border border-[var(--rule)] bg-[var(--paper)]/95 font-mono text-[11px]">
        <button
          type="button"
          onClick={toggleExplodedView}
          aria-pressed={explodedView}
          aria-label="Toggle Exploded View"
          title="Toggle Exploded View"
          className={`inline-flex h-7 items-center gap-1 border-r border-[var(--rule-soft)] px-1.5 transition-colors sm:px-2 ${
            explodedView
              ? "bg-[var(--ink)] font-semibold text-white"
              : "text-[var(--ink-2)] hover:bg-[var(--desk)] hover:text-[var(--ink)]"
          }`}
        >
          <LayersIcon className="h-3 w-3" />
          <span className="hidden md:inline">Explode</span>
        </button>

        <button
          type="button"
          onClick={toggleXrayMode}
          aria-pressed={xrayMode}
          aria-label="Toggle X-Ray Cutaway"
          title="Toggle X-Ray Cutaway"
          className={`inline-flex h-7 items-center gap-1 border-r border-[var(--rule-soft)] px-1.5 transition-colors sm:px-2 ${
            xrayMode
              ? "bg-[var(--ink)] font-semibold text-white"
              : "text-[var(--ink-2)] hover:bg-[var(--desk)] hover:text-[var(--ink)]"
          }`}
        >
          <XRayIcon className="h-3 w-3" />
          <span className="hidden md:inline">X-Ray</span>
        </button>

        <button
          type="button"
          onClick={toggleGrid}
          aria-pressed={showGrid}
          aria-label="Toggle Drafting Grid"
          title="Toggle Drafting Grid"
          className={`inline-flex h-7 items-center gap-1 border-r border-[var(--rule-soft)] px-1.5 transition-colors sm:px-2 ${
            showGrid
              ? "bg-[var(--desk)] font-medium text-[var(--ink)]"
              : "text-[var(--ink-3)] hover:bg-[var(--desk)] hover:text-[var(--ink)]"
          }`}
        >
          <GridIcon className="h-3 w-3" />
          <span className="hidden xl:inline">Grid</span>
        </button>

        <button
          type="button"
          onClick={toggleBalloons}
          aria-pressed={showBalloons}
          aria-label="Toggle Drafting Callouts"
          title="Toggle Drafting Balloons"
          className={`inline-flex h-7 items-center gap-1 px-1.5 transition-colors sm:px-2 ${
            showBalloons
              ? "bg-[var(--desk)] font-medium text-[var(--ink)]"
              : "text-[var(--ink-3)] hover:bg-[var(--desk)] hover:text-[var(--ink)]"
          }`}
        >
          <TagIcon className="h-3 w-3" />
          <span className="hidden xl:inline">Callouts</span>
        </button>
      </div>

      {/* Render Telemetry Badge: learner-hidden unless `?debug`; the counts stay
          in the DOM (text + data-* attributes) for QA and e2e assertions. */}
      {status === "ready" && (
        <div
          data-testid="viewport-stats"
          data-draw-calls={stats.calls}
          data-fps={stats.fps}
          data-quality-tier={qualityTier}
          aria-hidden={showDebug ? undefined : true}
          className={`h-7 items-center border border-[var(--rule)] bg-[var(--paper)]/95 px-2 font-mono text-[11px] tabular-nums text-[var(--ink-2)] ${
            showDebug ? "inline-flex" : "hidden"
          }`}
        >
          {stats.fps} FPS · {stats.calls} DC · {qualityTier.toUpperCase()}
        </div>
      )}
    </div>
  );
}
