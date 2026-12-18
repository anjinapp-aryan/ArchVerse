"use client";

import React from "react";
import {
  GENERATION_STAGE_ORDER,
  type GenerationJobRecord,
  type GenerationJobStatus,
  type GenerationStageId,
  type StageExecutionRecord,
  type StageExecutionStatus,
} from "@/engine/factory/factoryTypes";
import { formatIsoDateTime } from "@/components/learning/learningDisplay";

export interface StagePipelinePanelProps {
  readonly job: GenerationJobRecord;
  readonly busy: boolean;
  readonly activeActionLabel?: string | null;
  readonly onRunJob: () => Promise<void> | void;
  readonly onCancelJob: () => Promise<void> | void;
  readonly onRegenerateStage: (stageId: GenerationStageId) => Promise<void> | void;
}

export const JOB_STATUS_META: Readonly<
  Record<
    GenerationJobStatus,
    { readonly label: string; readonly className: string }
  >
> = {
  queued: {
    label: "Queued",
    className: "border-slate-400 bg-slate-100 text-slate-800",
  },
  running: {
    label: "Running",
    className: "border-blue-700 bg-blue-50 text-[#7dc0ff]",
  },
  validating: {
    label: "Validating",
    className: "border-blue-700 bg-blue-50 text-[#7dc0ff]",
  },
  "awaiting-review": {
    label: "Awaiting Review",
    className: "border-amber-700 bg-amber-50 text-[#fcd34d]",
  },
  approved: {
    label: "Approved",
    className: "border-emerald-700 bg-emerald-50 text-[#6ee7b7]",
  },
  published: {
    label: "Published",
    className: "border-emerald-800 bg-emerald-700 text-white",
  },
  failed: {
    label: "Failed",
    className: "border-red-700 bg-red-50 text-[#ff8f9b]",
  },
  cancelled: {
    label: "Cancelled",
    className: "border-slate-400 bg-slate-100 text-slate-700",
  },
  rejected: {
    label: "Rejected",
    className: "border-red-700 bg-red-50 text-[#ff8f9b]",
  },
};

export function JobStatusBadge({
  status,
}: {
  readonly status: GenerationJobStatus;
}) {
  const meta = JOB_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

const STAGE_STATUS_META: Readonly<
  Record<
    StageExecutionStatus,
    { readonly label: string; readonly className: string }
  >
> = {
  pending: {
    label: "Pending",
    className: "border-slate-300 bg-slate-50 text-slate-600",
  },
  running: {
    label: "Running",
    className: "border-blue-700 bg-blue-50 text-[#7dc0ff]",
  },
  completed: {
    label: "Completed",
    className: "border-emerald-700 bg-emerald-50 text-[#6ee7b7]",
  },
  skipped: {
    label: "Skipped",
    className: "border-slate-300 bg-slate-100 text-slate-600",
  },
  failed: {
    label: "Failed",
    className: "border-red-700 bg-red-50 text-[#ff8f9b]",
  },
  stale: {
    label: "Stale",
    className: "border-amber-700 bg-amber-50 text-[#fcd34d]",
  },
};

const STAGE_LABELS: Readonly<Record<GenerationStageId, string>> = {
  "brief-analysis": "Brief Analysis",
  "curriculum-planning": "Curriculum Planning",
  "lesson-structure": "Lesson Structure",
  "learning-content": "Learning Content",
  "hld-architecture": "HLD Architecture",
  "lld-blueprint": "LLD Blueprints",
  "simulation-scenario": "Simulation & Scenarios",
  experiments: "Guided Experiments",
  assessment: "Assessments",
  validation: "Deterministic Validation",
  "quality-review": "Quality Rubric Review",
};

function formatDurationMs(durationMs?: number): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) {
    return "—";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  return `${(durationMs / 1000).toFixed(2)}s`;
}

export function StagePipelinePanel({
  job,
  busy,
  activeActionLabel,
  onRunJob,
  onCancelJob,
  onRegenerateStage,
}: StagePipelinePanelProps) {
  const stageById = new Map<GenerationStageId, StageExecutionRecord>(
    job.stages.map((s) => [s.stageId, s])
  );

  const canRun =
    !busy &&
    job.status !== "running" &&
    job.status !== "validating" &&
    job.status !== "published";

  const canCancel =
    !busy && job.status !== "published" && job.status !== "cancelled";

  const canRegenerate =
    !busy &&
    Boolean(job.activeVersionId) &&
    job.status !== "running" &&
    job.status !== "validating" &&
    job.status !== "cancelled";

  const runButtonLabel =
    job.status === "queued"
      ? "Run Pipeline"
      : job.status === "failed" || job.status === "cancelled"
        ? "Retry Pipeline"
        : "Re-run Pipeline";

  const completedStages = GENERATION_STAGE_ORDER.filter((stageId) => {
    const status = stageById.get(stageId)?.status;
    return status === "completed" || status === "skipped";
  }).length;

  return (
    <section
      aria-label="Generation Stage Pipeline"
      className="space-y-3 border border-slate-300 bg-white p-4"
    >
      {/* Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <JobStatusBadge status={job.status} />
            <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
              {job.providerId} · {job.modelId}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500">
              {completedStages}/{GENERATION_STAGE_ORDER.length} stages · Retries:{" "}
              {job.retryCount}
            </span>
          </div>
          <h2 className="truncate text-base font-semibold text-slate-950">
            {job.brief.topic}
          </h2>
          <p className="truncate font-mono text-[11px] text-slate-500">
            Job ID: {job.id} · Updated {formatIsoDateTime(job.updatedAtIso)}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canRun}
            onClick={() => void onRunJob()}
            className="border border-blue-800 bg-blue-700 px-3 py-1.5 font-mono text-[11px] font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            {busy && activeActionLabel ? activeActionLabel : runButtonLabel}
          </button>
          <button
            type="button"
            disabled={!canCancel}
            onClick={() => void onCancelJob()}
            className="border border-slate-300 bg-white px-3 py-1.5 font-mono text-[11px] font-medium text-slate-800 transition-colors hover:border-red-700 hover:bg-red-50 hover:text-[#ff8f9b] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            Cancel Job
          </button>
        </div>
      </div>

      {/* Job Error Banner */}
      {job.errorMessage && (
        <div
          role="alert"
          className="border border-red-300 bg-red-50 px-3 py-2 text-xs text-[#ff8f9b]"
        >
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#ff8f9b]">
            Pipeline Note
          </span>
          <p className="mt-0.5">{job.errorMessage}</p>
        </div>
      )}

      {/* Honest Usage Metadata */}
      <div className="flex flex-wrap items-center justify-between gap-2 border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
        <div className="min-w-0">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
            Provider Token Usage
          </span>
          <p className="mt-0.5 text-[11px] text-slate-700">{job.usage.note}</p>
        </div>
        {job.usage.available ? (
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-900">
            {typeof job.usage.promptTokens === "number" && (
              <span>Prompt: {job.usage.promptTokens.toLocaleString()}</span>
            )}
            {typeof job.usage.completionTokens === "number" && (
              <span>
                Completion: {job.usage.completionTokens.toLocaleString()}
              </span>
            )}
            {typeof job.usage.totalTokens === "number" && (
              <span className="font-semibold">
                Total: {job.usage.totalTokens.toLocaleString()}
              </span>
            )}
            {typeof job.usage.estimatedCostUsd === "number" && (
              <span>Est: ${job.usage.estimatedCostUsd.toFixed(4)}</span>
            )}
          </div>
        ) : (
          <span className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider text-slate-600">
            Metrics Unavailable
          </span>
        )}
      </div>

      {/* 11-Stage Pipeline Grid */}
      <div className="divide-y divide-slate-200 border border-slate-200">
        {GENERATION_STAGE_ORDER.map((stageId, index) => {
          const record: StageExecutionRecord = stageById.get(stageId) ?? {
            stageId,
            status: "pending",
            attemptCount: 0,
            artifactIds: [],
          };
          const stageMeta = STAGE_STATUS_META[record.status];
          const isCurrent = job.currentStage === stageId;

          return (
            <div
              key={stageId}
              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${
                isCurrent ? "bg-blue-50/40" : "bg-white"
              }`}
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-500">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="text-xs font-semibold text-slate-900">
                    {STAGE_LABELS[stageId]}
                  </span>
                  <span
                    className={`inline-flex items-center border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${stageMeta.className}`}
                  >
                    {stageMeta.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {stageId}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-500">
                  <span>Attempts: {record.attemptCount}</span>
                  <span>Duration: {formatDurationMs(record.durationMs)}</span>
                  <span>Artifacts: {record.artifactIds.length}</span>
                  {record.errorMessage && (
                    <span className="text-[#ff8f9b]">{record.errorMessage}</span>
                  )}
                </div>
              </div>

              <button
                type="button"
                data-testid={`regenerate-stage-${stageId}`}
                disabled={!canRegenerate}
                onClick={() => void onRegenerateStage(stageId)}
                className="shrink-0 border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-800 transition-colors hover:border-blue-700 hover:bg-blue-50 hover:text-[#9ccfff] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                Regenerate Stage
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
