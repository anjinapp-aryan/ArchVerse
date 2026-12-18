"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type {
  GenerationJobRecord,
  GenerationStageId,
  ReviewDecisionAction,
} from "@/engine/factory/factoryTypes";
import { DraftingErrorBanner } from "@/components/learning/DraftingPrimitives";
import { formatIsoDateTime } from "@/components/learning/learningDisplay";
import {
  ApiError,
  cancelFactoryJob,
  createFactoryJob,
  fetchFactoryJobDetails,
  fetchFactoryJobs,
  fetchFactoryProviders,
  fetchStudioSession,
  publishFactoryJob,
  regenerateFactoryJobStages,
  rollbackFactoryJob,
  runFactoryJob,
  submitFactoryReview,
  type CreateFactoryJobInput,
  type FactoryJobDetailsResponse,
  type ProviderStatusInfo,
  type StudioActorProfile,
} from "./factoryApi";
import { StudioBriefForm } from "./StudioBriefForm";
import { JobStatusBadge, StagePipelinePanel } from "./StagePipelinePanel";
import { ArtifactReviewTabs } from "./ArtifactReviewTabs";

type StudioAccessState =
  | "loading"
  | "unauthenticated"
  | "learner-forbidden"
  | "authorized";

export function ContentStudioView() {
  const [accessState, setAccessState] = useState<StudioAccessState>("loading");
  const [actor, setActor] = useState<StudioActorProfile | null>(null);
  const [providers, setProviders] = useState<readonly ProviderStatusInfo[]>([]);
  const [jobs, setJobs] = useState<readonly GenerationJobRecord[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobDetails, setJobDetails] =
    useState<FactoryJobDetailsResponse | null>(null);
  const [showBriefForm, setShowBriefForm] = useState<boolean>(false);

  const [loadingDetails, setLoadingDetails] = useState<boolean>(false);
  const [submittingBrief, setSubmittingBrief] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState<string>("");

  const loadJobDetails = useCallback(async (jobId: string) => {
    setLoadingDetails(true);
    try {
      const details = await fetchFactoryJobDetails(jobId);
      setJobDetails(details);
      setActor(details.actor);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load job details right now."
      );
    } finally {
      setLoadingDetails(false);
    }
  }, []);

  const loadStudioWorkspace = useCallback(
    async (preferredJobId?: string) => {
      setError(null);
      setAccessState("loading");
      try {
        const session = await fetchStudioSession();
        if (
          !session.authenticated ||
          !session.learner ||
          session.learner.kind === "anonymous"
        ) {
          setActor(session.learner ?? null);
          setAccessState("unauthenticated");
          return;
        }

        setActor(session.learner);
        if (session.learner.role === "learner") {
          setAccessState("learner-forbidden");
          return;
        }

        const [providersRes, jobsRes] = await Promise.all([
          fetchFactoryProviders(),
          fetchFactoryJobs(),
        ]);

        setProviders(providersRes.providers);
        setJobs(jobsRes.jobs);
        setActor(jobsRes.actor);
        setAccessState("authorized");

        const targetId =
          preferredJobId && jobsRes.jobs.some((j) => j.id === preferredJobId)
            ? preferredJobId
            : jobsRes.jobs[0]?.id ?? null;

        setSelectedJobId(targetId);
        if (targetId) {
          await loadJobDetails(targetId);
        } else {
          setJobDetails(null);
          setShowBriefForm(true);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setAccessState("unauthenticated");
          return;
        }
        if (err instanceof ApiError && err.status === 403) {
          setAccessState("learner-forbidden");
          return;
        }
        setAccessState("authorized");
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to initialize Content Studio."
        );
      }
    },
    [loadJobDetails]
  );

  useEffect(() => {
    void loadStudioWorkspace();
  }, [loadStudioWorkspace]);

  const refreshQueueAndDetails = useCallback(
    async (jobId: string) => {
      const [jobsRes, details] = await Promise.all([
        fetchFactoryJobs(),
        fetchFactoryJobDetails(jobId),
      ]);
      setJobs(jobsRes.jobs);
      setJobDetails(details);
      setActor(details.actor);
      setSelectedJobId(jobId);
    },
    []
  );

  const handleSelectJob = async (jobId: string) => {
    setError(null);
    setSelectedJobId(jobId);
    await loadJobDetails(jobId);
  };

  const handleCreateJob = async (input: CreateFactoryJobInput) => {
    setSubmittingBrief(true);
    setError(null);
    setLiveMessage("Submitting content brief to factory pipeline...");
    try {
      const res = await createFactoryJob(input);
      await refreshQueueAndDetails(res.job.id);
      setShowBriefForm(false);
      setLiveMessage(
        res.deduplicated
          ? `Loaded existing job "${res.job.brief.topic}" (${res.job.status}).`
          : `Created job "${res.job.brief.topic}" with status ${res.job.status}.`
      );
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Failed to create content generation job.";
      setError(message);
      setLiveMessage(message);
    } finally {
      setSubmittingBrief(false);
    }
  };

  const handleRunJob = async () => {
    if (!jobDetails) return;
    setBusyAction("Running Pipeline...");
    setError(null);
    setLiveMessage(`Running 11-stage pipeline for ${jobDetails.job.brief.topic}...`);
    try {
      const res = await runFactoryJob(jobDetails.job.id);
      await refreshQueueAndDetails(res.job.id);
      setLiveMessage(
        `Pipeline finished (${res.job.status}) with quality score ${Math.round(res.validationReport.overallQualityScorePct)}%.`
      );
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Pipeline execution failed.";
      setError(message);
      setLiveMessage(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelJob = async () => {
    if (!jobDetails) return;
    setBusyAction("Cancelling...");
    setError(null);
    try {
      const res = await cancelFactoryJob(jobDetails.job.id);
      await refreshQueueAndDetails(res.job.id);
      setLiveMessage(`Job "${res.job.brief.topic}" marked cancelled.`);
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to cancel job.";
      setError(message);
      setLiveMessage(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegenerateStage = async (stageId: GenerationStageId) => {
    if (!jobDetails) return;
    setBusyAction(`Regenerating ${stageId}...`);
    setError(null);
    setLiveMessage(`Regenerating stage ${stageId}...`);
    try {
      const res = await regenerateFactoryJobStages(jobDetails.job.id, {
        stages: [stageId],
      });
      await refreshQueueAndDetails(res.job.id);
      setLiveMessage(
        `Stage ${stageId} regenerated in v${res.version.versionNumber}.`
      );
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : `Failed to regenerate stage ${stageId}.`;
      setError(message);
      setLiveMessage(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitReview = async (payload: {
    readonly versionId?: string;
    readonly decision: ReviewDecisionAction;
    readonly notes: string;
  }) => {
    if (!jobDetails) return;
    setBusyAction("Submitting Review...");
    setError(null);
    try {
      const res = await submitFactoryReview(jobDetails.job.id, payload);
      await refreshQueueAndDetails(res.job.id);
      setLiveMessage(
        `Review decision "${res.decision.decision}" recorded for job ${res.job.id}.`
      );
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Unable to submit review decision.";
      setError(message);
      setLiveMessage(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishVersion = async (versionId?: string) => {
    if (!jobDetails) return;
    setBusyAction("Publishing...");
    setError(null);
    try {
      const res = await publishFactoryJob(
        jobDetails.job.id,
        versionId ? { versionId } : {}
      );
      await refreshQueueAndDetails(res.job.id);
      setLiveMessage(
        `Published version v${res.version.versionNumber} (${res.publication.slug}).`
      );
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Unable to publish approved version.";
      setError(message);
      setLiveMessage(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollbackPublication = async (publishedId?: string) => {
    if (!jobDetails) return;
    setBusyAction("Rolling Back...");
    setError(null);
    try {
      const res = await rollbackFactoryJob(
        jobDetails.job.id,
        publishedId ? { publishedId } : {}
      );
      await refreshQueueAndDetails(res.job.id);
      setLiveMessage(
        `Rolled back publication ${res.publication.slug}.`
      );
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Unable to rollback publication.";
      setError(message);
      setLiveMessage(message);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <main className="mx-auto w-full max-w-7xl space-y-4 px-3 py-4 sm:px-5 sm:py-6">
      {/* Live Feedback Banner (aria-live="polite") */}
      <div
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-2 border border-slate-300 bg-white px-4 py-2.5"
      >
        <div className="min-w-0">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
            AV-STUDIO · AI Content Factory
          </span>
          <h1 className="text-base font-semibold tracking-tight text-slate-950 sm:text-lg">
            Architecture Content Studio
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {liveMessage && (
            <span className="border border-blue-200 bg-blue-50 px-2.5 py-1 font-mono text-[11px] text-[#9ccfff]">
              {liveMessage}
            </span>
          )}
          {actor && (
            <span className="border border-slate-300 bg-slate-50 px-2 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-800">
              {actor.displayName} · Role: {actor.role}
            </span>
          )}
        </div>
      </div>

      {error && (
        <DraftingErrorBanner
          message={error}
          onRetry={() => void loadStudioWorkspace(selectedJobId ?? undefined)}
        />
      )}

      {/* Loading State */}
      {accessState === "loading" && (
        <div className="border border-slate-300 bg-white p-8 text-center font-mono text-xs text-slate-600">
          Verifying studio session & loading content pipeline...
        </div>
      )}

      {/* Unauthenticated / Guest Gate */}
      {accessState === "unauthenticated" && (
        <section className="mx-auto max-w-xl space-y-4 border border-slate-300 bg-white p-6">
          <div className="space-y-1">
            <span className="border border-amber-700 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#fcd34d]">
              Studio Access Required
            </span>
            <h2 className="pt-1 text-base font-semibold text-slate-950">
              Sign in to access the Content Studio
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Guest sessions can browse published paths, run the 3D Workbench,
              and complete Interactive Lessons. Creating or reviewing generated
              curriculum bundles requires a registered account with an{" "}
              <span className="font-mono font-semibold">author</span>,{" "}
              <span className="font-mono font-semibold">reviewer</span>, or{" "}
              <span className="font-mono font-semibold">admin</span> role.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/login"
              className="border border-blue-800 bg-blue-700 px-3.5 py-1.5 font-mono text-xs font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Sign In →
            </Link>
            <Link
              href="/register"
              className="border border-slate-300 bg-white px-3.5 py-1.5 font-mono text-xs font-medium text-slate-800 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Register Account
            </Link>
            <Link
              href="/learn"
              className="border border-slate-300 bg-slate-50 px-3.5 py-1.5 font-mono text-xs font-medium text-slate-700 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Browse Curriculum
            </Link>
          </div>
        </section>
      )}

      {/* Learner Role Forbidden Card */}
      {accessState === "learner-forbidden" && (
        <section className="mx-auto max-w-xl space-y-4 border border-slate-300 bg-white p-6">
          <div className="space-y-1">
            <span className="border border-amber-700 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#fcd34d]">
              Authorization · Role: {actor?.role ?? "learner"}
            </span>
            <h2 className="pt-1 text-base font-semibold text-slate-950">
              Studio Authoring Restricted
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Your account is signed in as{" "}
              <span className="font-mono font-semibold">
                {actor?.displayName ?? "Learner"}
              </span>{" "}
              with role <span className="font-mono font-semibold">learner</span>
              . Only{" "}
              <span className="font-mono font-semibold">author</span>,{" "}
              <span className="font-mono font-semibold">reviewer</span>, or{" "}
              <span className="font-mono font-semibold">admin</span> accounts
              can generate, inspect, review, or publish drafts in the Content
              Studio.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/learn"
              className="border border-blue-800 bg-blue-700 px-3.5 py-1.5 font-mono text-xs font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Return to Learning Paths →
            </Link>
            <Link
              href="/dashboard"
              className="border border-slate-300 bg-white px-3.5 py-1.5 font-mono text-xs font-medium text-slate-800 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              Open Dashboard
            </Link>
          </div>
        </section>
      )}

      {/* Authorized Studio Workspace */}
      {accessState === "authorized" && actor && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left / Top Column: Jobs Queue + New Brief Builder */}
          <div className="min-w-0 space-y-4 lg:col-span-4">
            <section
              aria-label="Generation Jobs Queue"
              className="space-y-3 border border-slate-300 bg-white p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                <div>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Jobs Queue ({jobs.length})
                  </span>
                  <h2 className="text-sm font-semibold text-slate-950">
                    Drafts & Publications
                  </h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void loadStudioWorkspace(selectedJobId ?? undefined)
                    }
                    className="border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] font-medium text-slate-700 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBriefForm((prev) => !prev)}
                    className="border border-blue-800 bg-blue-700 px-2.5 py-1 font-mono text-[11px] font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    {showBriefForm ? "Hide Brief Form" : "+ New Brief"}
                  </button>
                </div>
              </div>

              {jobs.length === 0 ? (
                <p className="border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600">
                  No content generation jobs yet. Use the brief builder below to
                  queue and run your first lesson bundle.
                </p>
              ) : (
                <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-0.5">
                  {jobs.map((job) => {
                    const isSelected = job.id === selectedJobId;
                    return (
                      <button
                        key={job.id}
                        type="button"
                        onClick={() => void handleSelectJob(job.id)}
                        className={`w-full space-y-1 border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                          isSelected
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-slate-200 bg-white text-slate-900 hover:border-slate-900"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <JobStatusBadge status={job.status} />
                          <span
                            className={`font-mono text-[11px] ${
                              isSelected ? "text-slate-300" : "text-slate-500"
                            }`}
                          >
                            {job.providerId}
                          </span>
                        </div>
                        <div className="truncate text-xs font-semibold">
                          {job.brief.topic}
                        </div>
                        <div
                          className={`flex items-center justify-between gap-2 font-mono text-[11px] ${
                            isSelected ? "text-slate-300" : "text-slate-500"
                          }`}
                        >
                          <span className="truncate">{job.brief.domain}</span>
                          <span className="shrink-0">
                            {formatIsoDateTime(job.updatedAtIso)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {showBriefForm && (
              <StudioBriefForm
                providers={providers}
                submitting={submittingBrief}
                onSubmit={handleCreateJob}
                onCancel={
                  jobs.length > 0 ? () => setShowBriefForm(false) : undefined
                }
              />
            )}
          </div>

          {/* Main Pane: Pipeline Stages + Artifact Review Tabs */}
          <div className="min-w-0 space-y-4 lg:col-span-8">
            {loadingDetails && !jobDetails ? (
              <div className="border border-slate-300 bg-white p-8 text-center font-mono text-xs text-slate-600">
                Loading job pipeline and generated artifacts...
              </div>
            ) : jobDetails ? (
              <>
                <StagePipelinePanel
                  job={jobDetails.job}
                  busy={Boolean(busyAction) || loadingDetails}
                  activeActionLabel={busyAction}
                  onRunJob={handleRunJob}
                  onCancelJob={handleCancelJob}
                  onRegenerateStage={handleRegenerateStage}
                />

                <ArtifactReviewTabs
                  actor={actor}
                  job={jobDetails.job}
                  activeVersion={jobDetails.activeVersion}
                  versions={jobDetails.versions}
                  decisions={jobDetails.decisions}
                  publications={jobDetails.publications}
                  auditLogs={jobDetails.auditLogs}
                  busy={Boolean(busyAction) || loadingDetails}
                  onSubmitReview={handleSubmitReview}
                  onPublishVersion={handlePublishVersion}
                  onRollbackPublication={handleRollbackPublication}
                />
              </>
            ) : (
              <div className="border border-slate-300 bg-white p-8 text-center text-xs text-slate-600">
                Select a job from the queue or create a new brief to inspect
                the 11-stage generation pipeline and review artifacts.
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
