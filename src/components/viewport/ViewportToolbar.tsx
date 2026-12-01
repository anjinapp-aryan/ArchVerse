"use client";

import React from "react";
import { ResetIcon } from "@/components/shell/DraftingIcons";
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
}: ViewportToolbarProps) {
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const setCameraPreset = useWorkspaceStore((s) => s.setCameraPreset);
  const requestCameraReset = useWorkspaceStore((s) => s.requestCameraReset);

  return (
    <div
      data-testid="viewport-toolbar"
      className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5"
    >
      <div
        role="group"
        aria-label="Viewport Camera Presets"
        className="hidden h-7 border border-slate-300 bg-white/95 font-mono text-[10px] shadow-xs sm:flex"
      >
        {VIEWPORT_CAMERA_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            data-preset={preset.id}
            aria-label={`Viewport Camera: ${preset.label}`}
            aria-pressed={cameraPreset === preset.id}
            onClick={() => setCameraPreset(preset.id)}
            className={`border-r border-slate-200 px-2 last:border-r-0 transition-colors ${
              cameraPreset === preset.id
                ? "bg-blue-700 font-semibold text-white"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={requestCameraReset}
        aria-label="Reset Viewport Camera"
        title="Reset Viewport Camera"
        className="hidden h-7 items-center gap-1 border border-slate-300 bg-white/95 px-2 font-mono text-[10px] text-slate-700 shadow-xs transition-colors hover:border-slate-500 hover:text-slate-950 sm:inline-flex"
      >
        <ResetIcon className="h-3 w-3" />
        <span>Reset</span>
      </button>

      {status === "ready" && (
        <div
          data-testid="viewport-stats"
          className="inline-flex h-7 items-center border border-slate-300 bg-white/95 px-2 font-mono text-[10px] tabular-nums text-slate-600 shadow-xs"
        >
          {stats.fps} FPS · {stats.calls} DC · {qualityTier.toUpperCase()}
        </div>
      )}
    </div>
  );
}
