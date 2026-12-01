"use client";

import React from "react";

export interface ViewportFallbackProps {
  readonly status: "fallback" | "context-lost";
  readonly onRetry?: () => void;
}

export function ViewportFallback({ status, onRetry }: ViewportFallbackProps) {
  const isContextLost = status === "context-lost";

  return (
    <div
      data-testid="viewport-fallback"
      role="status"
      aria-live="polite"
      className="absolute inset-0 z-20 flex items-center justify-center p-6"
    >
      <div className="max-w-md border border-slate-400 bg-white/95 px-5 py-4 text-center shadow-xs">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-amber-700">
          {isContextLost ? "WebGL Context Lost" : "WebGL Rendering Unavailable"}
        </p>
        <h2 className="mt-1 text-sm font-semibold text-slate-900">
          {isContextLost
            ? "Graphics Context Temporarily Suspended"
            : "Drafting-Sheet 2D Fallback Active"}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          {isContextLost
            ? "The browser reclaimed the GPU WebGL context. Timeline transport, architecture notes, and telemetry controls remain active while restoration completes."
            : "Hardware or software WebGL acceleration could not be initialized in this environment. The drafting sheet and workspace controls remain inspectable."}
        </p>

        {onRetry && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={onRetry}
              className="border border-slate-900 bg-slate-900 px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-wider text-white transition-colors hover:bg-slate-800"
            >
              Retry WebGL Mount
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
