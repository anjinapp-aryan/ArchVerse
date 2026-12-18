"use client";

import React from "react";
import Link from "next/link";
import type {
  DifficultyLevel,
  ProgressStatus,
} from "@/engine/learning/learningTypes";
import { DIFFICULTY_META, STATUS_META } from "./learningDisplay";

export function StatusStamp({ status }: { readonly status: ProgressStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function DifficultyStamp({
  difficulty,
}: {
  readonly difficulty: DifficultyLevel;
}) {
  const meta = DIFFICULTY_META[difficulty];
  return (
    <span
      className={`inline-flex items-center border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function DraftingProgressBar({
  valuePct,
  label,
}: {
  readonly valuePct: number;
  readonly label: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(valuePct)));
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-600">
        <span className="truncate">{label}</span>
        <span className="shrink-0 font-semibold tabular-nums text-slate-900">
          {clamped}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-2 w-full overflow-hidden border border-slate-300 bg-slate-100"
      >
        <div
          className={`h-full transition-[width] duration-200 ${
            clamped >= 100 ? "bg-emerald-700" : "bg-blue-700"
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

export function DraftingErrorBanner({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 border border-red-300 bg-red-50 px-4 py-3 text-xs text-[#ff8f9b]"
    >
      <div>
        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#ff8f9b]">
          Error
        </span>
        <p className="mt-0.5 font-medium">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="border border-red-800 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-[#ff8f9b] hover:bg-red-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function FreeExplorationBanner() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-300 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
      <div className="min-w-0">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
          Free Exploration Always Open
        </span>
        <p className="mt-0.5 text-xs text-slate-600">
          Curriculum prerequisites guide structured mastery, but you can jump
          directly into the 3D Workbench or Interactive Lesson anytime.
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Link
          href="/"
          className="border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-slate-800 transition-colors hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        >
          3D Workbench
        </Link>
        <Link
          href="/lesson"
          className="border border-blue-700 bg-blue-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#7dc0ff] transition-colors hover:bg-blue-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        >
          Interactive Lesson
        </Link>
      </div>
    </div>
  );
}
