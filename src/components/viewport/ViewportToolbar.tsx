"use client";

import React, { useEffect, useRef } from "react";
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
import {
  type ViewportModeValue,
  isViewportModeShortcut,
} from "@/engine/viewport/viewportModeState";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

export interface ViewportToolbarProps {
  readonly status: ViewportStatus;
  readonly stats: EngineRenderStats;
  readonly qualityTier: EngineQualityTier;
  /** Show the FPS / draw-call readout (enabled with `?debug`). */
  readonly showDebug?: boolean;
  /** Mode actually shown (falls back to 3D when 2D is unavailable). */
  readonly effectiveMode?: ViewportModeValue;
  /** 2D schematic exists for the active scene and no LLD blueprint is open. */
  readonly schematicAvailable?: boolean;
}

const MODE_BUTTON_BASE =
  "inline-flex h-9 sm:h-7 items-center px-2 font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40";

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
  effectiveMode = "3d",
  schematicAvailable = false,
}: ViewportToolbarProps) {
  const setViewportMode = useWorkspaceStore((s) => s.setViewportMode);
  const is2D = effectiveMode === "2d";

  // Latest values for the single global `V` listener (registered once).
  const shortcutStateRef = useRef({ effectiveMode, schematicAvailable });
  useEffect(() => {
    shortcutStateRef.current = { effectiveMode, schematicAvailable };
  }, [effectiveMode, schematicAvailable]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        !isViewportModeShortcut({
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          repeat: event.repeat,
          defaultPrevented: event.defaultPrevented,
          targetTagName: target?.tagName ?? null,
          targetIsContentEditable: target?.isContentEditable === true,
        })
      ) {
        return;
      }
      const current = shortcutStateRef.current;
      if (current.effectiveMode === "3d" && !current.schematicAvailable) {
        return;
      }
      event.preventDefault();
      const nextMode = current.effectiveMode === "2d" ? "3d" : "2d";
      // If focus sits inside the view being unmounted (e.g. a schematic node),
      // move it to the toggle instead of letting it fall back to <body>.
      const focusWasInViewport =
        target !== null &&
        target.closest?.('[data-testid="webgl-viewport-mount"]') !== null;
      useWorkspaceStore.getState().setViewportMode(nextMode);
      if (focusWasInViewport) {
        window.requestAnimationFrame(() => {
          globalThis.document
            .querySelector<HTMLButtonElement>(
              `[data-testid="viewport-mode-${nextMode}"]`
            )
            ?.focus();
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
      data-viewport-mode={effectiveMode}
      className="atlas-vt pointer-events-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1"
    >
      {/* 3D / 2D Segmented Mode Toggle (keyboard: V) */}
      <div
        role="group"
        aria-label="Viewport mode"
        data-testid="viewport-mode-toggle"
        data-effective-mode={effectiveMode}
        className="flex h-9 sm:h-7 border border-[var(--rule)] bg-[var(--paper)]/95 font-mono text-[11px]"
      >
        <button
          type="button"
          data-testid="viewport-mode-3d"
          aria-pressed={!is2D}
          aria-label="3D blueprint view"
          title="3D blueprint view (V)"
          onClick={() => setViewportMode("3d")}
          className={`${MODE_BUTTON_BASE} border-r border-[var(--rule-soft)] ${
            !is2D
              ? "bg-[var(--ink)] text-white"
              : "text-[var(--ink-2)] hover:bg-[var(--desk)] hover:text-[var(--ink)]"
          }`}
        >
          3D
        </button>
        <button
          type="button"
          data-testid="viewport-mode-2d"
          aria-pressed={is2D}
          aria-label="2D schematic view"
          title={
            schematicAvailable
              ? "2D schematic view (V)"
              : "2D schematic is not available for this view"
          }
          disabled={!schematicAvailable}
          onClick={() => setViewportMode("2d")}
          className={`${MODE_BUTTON_BASE} ${
            is2D
              ? "bg-[var(--ink)] text-white"
              : "text-[var(--ink-2)] hover:bg-[var(--desk)] hover:text-[var(--ink)]"
          }`}
        >
          2D
        </button>
      </div>

      {/* Unified Camera Preset Selector */}
      <div
        role="group"
        aria-label="Viewport Camera Presets"
        hidden={is2D}
        className="hidden h-9 sm:h-7 border border-[var(--rule)] bg-[var(--paper)]/95 font-mono text-[11px] sm:flex"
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
        hidden={is2D}
        className="hidden h-9 sm:h-7 items-center gap-1 border border-[var(--rule)] bg-[var(--paper)]/95 px-2 font-mono text-[11px] text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)] sm:inline-flex"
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
          hidden={is2D}
          className={`inline-flex h-9 sm:h-7 items-center gap-1 border-r border-[var(--rule-soft)] px-1.5 transition-colors sm:px-2 ${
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
          hidden={is2D}
          className={`inline-flex h-9 sm:h-7 items-center gap-1 border-r border-[var(--rule-soft)] px-1.5 transition-colors sm:px-2 ${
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
          className={`inline-flex h-9 sm:h-7 items-center gap-1 border-r border-[var(--rule-soft)] px-1.5 transition-colors sm:px-2 ${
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
          hidden={is2D}
          className={`inline-flex h-9 sm:h-7 items-center gap-1 px-1.5 transition-colors sm:px-2 ${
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
          className={`h-9 sm:h-7 items-center border border-[var(--rule)] bg-[var(--paper)]/95 px-2 font-mono text-[11px] tabular-nums text-[var(--ink-2)] ${
            showDebug ? "inline-flex" : "hidden"
          }`}
        >
          {stats.fps} FPS · {stats.calls} DC · {qualityTier.toUpperCase()}
        </div>
      )}
    </div>
  );
}
