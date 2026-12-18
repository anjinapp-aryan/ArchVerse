"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  ContentVersionRecord,
  GenerationJobRecord,
  PublishedContentRecord,
  ReviewDecisionAction,
  ReviewDecisionRecord,
  ValidationSeverity,
} from "@/engine/factory/factoryTypes";
import {
  DifficultyStamp,
  DraftingProgressBar,
} from "@/components/learning/DraftingPrimitives";
import {
  formatIsoDateTime,
  formatMinutes,
  formatSecondsFromMs,
  getDomainLabel,
  SCENARIO_LABEL_MAP,
} from "@/components/learning/learningDisplay";
import type {
  FactoryAuditLogRecord,
  StudioActorProfile,
} from "./factoryApi";

export type ArtifactTabId =
  | "curriculum"
  | "hld"
  | "lld"
  | "simulation"
  | "assessments"
  | "validation"
  | "versions";

const TAB_ITEMS: ReadonlyArray<{
  readonly id: ArtifactTabId;
  readonly label: string;
}> = [
  { id: "curriculum", label: "Curriculum & Lesson" },
  { id: "hld", label: "HLD Architecture" },
  { id: "lld", label: "LLD Blueprints" },
  { id: "simulation", label: "Simulation & Experiments" },
  { id: "assessments", label: "Assessments" },
  { id: "validation", label: "Validation & Quality" },
  { id: "versions", label: "Versions & Approval" },
];

export interface ArtifactReviewTabsProps {
  readonly actor: StudioActorProfile;
  readonly job: GenerationJobRecord;
  readonly activeVersion: ContentVersionRecord | null;
  readonly versions: readonly ContentVersionRecord[];
  readonly decisions: readonly ReviewDecisionRecord[];
  readonly publications: readonly PublishedContentRecord[];
  readonly auditLogs: readonly FactoryAuditLogRecord[];
  readonly busy: boolean;
  readonly onSubmitReview: (payload: {
    readonly versionId?: string;
    readonly decision: ReviewDecisionAction;
    readonly notes: string;
  }) => Promise<void> | void;
  readonly onPublishVersion: (versionId?: string) => Promise<void> | void;
  readonly onRollbackPublication: (
    publishedId?: string
  ) => Promise<void> | void;
}

const SEVERITY_META: Readonly<
  Record<ValidationSeverity, { readonly label: string; readonly className: string }>
> = {
  critical: {
    label: "Critical",
    className: "border-red-800 bg-red-100 text-[#ff8f9b]",
  },
  high: {
    label: "High",
    className: "border-red-700 bg-red-50 text-[#ff8f9b]",
  },
  medium: {
    label: "Medium",
    className: "border-amber-700 bg-amber-50 text-[#fcd34d]",
  },
  low: {
    label: "Low",
    className: "border-slate-300 bg-slate-50 text-slate-700",
  },
};

function GateStamp({
  label,
  passed,
}: {
  readonly label: string;
  readonly passed: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-2 border px-2.5 py-2 ${
        passed
          ? "border-emerald-700 bg-emerald-50 text-[#6ee7b7]"
          : "border-red-700 bg-red-50 text-[#ff8f9b]"
      }`}
    >
      <span className="font-mono text-[11px] font-medium">{label}</span>
      <span className="font-mono text-[11px] font-bold uppercase tracking-wider">
        {passed ? "PASS" : "FAIL"}
      </span>
    </div>
  );
}

function summarizeDetails(details: Readonly<Record<string, unknown>>): string {
  const entries = Object.entries(details);
  if (entries.length === 0) return "—";
  return entries
    .slice(0, 4)
    .map(([key, value]) => {
      if (Array.isArray(value)) {
        return `${key}: [${value.length}]`;
      }
      if (value && typeof value === "object") {
        return `${key}: {...}`;
      }
      return `${key}: ${String(value)}`;
    })
    .join(" · ");
}

export function ArtifactReviewTabs({
  actor,
  job,
  activeVersion,
  versions,
  decisions,
  publications,
  auditLogs,
  busy,
  onSubmitReview,
  onPublishVersion,
  onRollbackPublication,
}: ArtifactReviewTabsProps) {
  const [activeTab, setActiveTab] = useState<ArtifactTabId>("curriculum");
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null
  );
  const [reviewNotes, setReviewNotes] = useState<string>("");
  const [reviewError, setReviewError] = useState<string | null>(null);

  const tabButtonRefs = useRef<Partial<Record<ArtifactTabId, HTMLButtonElement | null>>>({});

  const sortedVersions = useMemo(
    () => [...versions].sort((a, b) => b.versionNumber - a.versionNumber),
    [versions]
  );

  const selectedVersion = useMemo(() => {
    if (selectedVersionId) {
      const found = sortedVersions.find((v) => v.id === selectedVersionId);
      if (found) return found;
    }
    if (activeVersion) return activeVersion;
    return sortedVersions[0] ?? null;
  }, [activeVersion, selectedVersionId, sortedVersions]);

  const previousVersion = useMemo(() => {
    if (!selectedVersion) return null;
    return (
      sortedVersions.find(
        (v) => v.versionNumber === selectedVersion.versionNumber - 1
      ) ?? null
    );
  }, [selectedVersion, sortedVersions]);

  const activePublication = useMemo(
    () => publications.find((p) => p.status === "published"),
    [publications]
  );

  const latestDecisionForSelected = useMemo(() => {
    if (!selectedVersion) return null;
    const matching = decisions
      .filter((d) => d.versionId === selectedVersion.id)
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
    return matching[0] ?? null;
  }, [decisions, selectedVersion]);

  const canReviewOrPublish =
    actor.role === "reviewer" || actor.role === "admin";

  const isSelectedApproved = Boolean(
    selectedVersion &&
      (latestDecisionForSelected?.decision === "approved" ||
        (selectedVersion.id === job.activeVersionId &&
          job.status === "approved"))
  );

  const canPublish = Boolean(
    selectedVersion &&
      canReviewOrPublish &&
      !busy &&
      isSelectedApproved &&
      !selectedVersion.validationReport.publicationBlocked
  );

  const canRollback = Boolean(
    canReviewOrPublish && !busy && activePublication
  );

  const bundle = selectedVersion?.bundle ?? null;
  const validation = selectedVersion?.validationReport ?? null;

  const previewHref = bundle
    ? `/lesson?previewJobId=${encodeURIComponent(job.id)}&curriculumLessonId=${encodeURIComponent(bundle.curriculumPlan.curriculumLesson.id)}`
    : null;

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % TAB_ITEMS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TAB_ITEMS.length - 1;
    }

    if (nextIndex !== null) {
      const targetTab = TAB_ITEMS[nextIndex];
      if (targetTab) {
        event.preventDefault();
        setActiveTab(targetTab.id);
        tabButtonRefs.current[targetTab.id]?.focus();
      }
    }
  };

  const handleReviewSubmit = async (decision: ReviewDecisionAction) => {
    setReviewError(null);
    const trimmedNotes = reviewNotes.trim();
    if (trimmedNotes.length < 4) {
      setReviewError(
        "Please enter review notes (at least 4 characters) before submitting a decision."
      );
      return;
    }

    await onSubmitReview({
      ...(selectedVersion ? { versionId: selectedVersion.id } : {}),
      decision,
      notes: trimmedNotes,
    });
    setReviewNotes("");
  };

  return (
    <section
      aria-label="Artifact Review and Quality Inspection"
      className="space-y-3 border border-slate-300 bg-white p-4"
    >
      {/* Top Bar: Version Indicator + 3D Workspace Preview Link */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="min-w-0 space-y-0.5">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
            Artifact Review & Inspection
          </p>
          <p className="text-xs text-slate-600">
            {selectedVersion
              ? `Inspecting Version v${selectedVersion.versionNumber} · Score ${Math.round(selectedVersion.validationReport.overallQualityScorePct)}% · ${selectedVersion.validationReport.findings.length} findings`
              : "No generated version yet — run the 11-stage pipeline to inspect artifacts."}
          </p>
        </div>

        {previewHref && (
          <Link
            href={previewHref}
            className="inline-flex shrink-0 items-center border border-blue-800 bg-blue-700 px-3 py-1.5 font-mono text-[11px] font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
          >
            Preview in 3D Workspace →
          </Link>
        )}
      </div>

      {/* Tab Bar */}
      <div
        role="tablist"
        aria-label="Generated Artifact Sections"
        className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3"
      >
        {TAB_ITEMS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabButtonRefs.current[tab.id] = el;
              }}
              id={`studio-tab-${tab.id}`}
              role="tab"
              type="button"
              aria-selected={isSelected}
              aria-controls={`studio-tabpanel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`border px-2.5 py-1.5 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                isSelected
                  ? "border-slate-900 bg-slate-900 font-semibold text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:border-slate-900 hover:text-slate-950"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab Panels */}
      {activeTab !== "versions" && (!bundle || !validation) ? (
        <div
          role="tabpanel"
          id={`studio-tabpanel-${activeTab}`}
          aria-labelledby={`studio-tab-${activeTab}`}
          className="border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600"
        >
          No generated artifact bundle is available yet for this job. Use{" "}
          <span className="font-mono font-semibold text-slate-900">
            Run Pipeline
          </span>{" "}
          above to generate and validate all lesson artifacts.
        </div>
      ) : null}

      {/* TAB 1: Curriculum & Lesson */}
      {activeTab === "curriculum" && bundle && (
        <div
          role="tabpanel"
          id="studio-tabpanel-curriculum"
          aria-labelledby="studio-tab-curriculum"
          className="space-y-4"
        >
          {/* Curriculum Placement */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="min-w-0 space-y-2 border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Curriculum Plan Placement
                </span>
                <DifficultyStamp
                  difficulty={bundle.curriculumPlan.curriculumLesson.difficulty}
                />
              </div>
              <dl className="grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
                <div>
                  <dt className="font-mono text-[11px] text-slate-500">Path</dt>
                  <dd className="font-medium text-slate-900">
                    {bundle.curriculumPlan.targetPathTitle}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[11px] text-slate-500">Course</dt>
                  <dd className="font-medium text-slate-900">
                    {bundle.curriculumPlan.courseTitle}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[11px] text-slate-500">Module</dt>
                  <dd className="font-medium text-slate-900">
                    {bundle.curriculumPlan.moduleTitle}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[11px] text-slate-500">
                    Domain & Duration
                  </dt>
                  <dd className="font-mono text-[11px] tabular-nums text-slate-800">
                    {getDomainLabel(bundle.lessonDefinition.domain)} ·{" "}
                    {formatMinutes(
                      bundle.curriculumPlan.curriculumLesson.estimatedMinutes
                    )}
                  </dd>
                </div>
              </dl>
              <p className="text-xs leading-relaxed text-slate-600">
                {bundle.curriculumPlan.moduleDescription}
              </p>
              <p className="truncate font-mono text-[11px] text-slate-500">
                Lesson ID: {bundle.curriculumPlan.curriculumLesson.id} · Order #
                {bundle.curriculumPlan.lessonOrder}
              </p>
            </div>

            <div className="min-w-0 space-y-2 border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Lesson Definition ({bundle.lessonDefinition.sheetCode})
                </span>
                <span className="font-mono text-[11px] tabular-nums text-slate-600">
                  Timeline:{" "}
                  {formatSecondsFromMs(bundle.lessonDefinition.durationMs)}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-slate-950">
                {bundle.lessonDefinition.title}
              </h3>
              <p className="text-xs font-medium text-slate-700">
                {bundle.lessonDefinition.subtitle}
              </p>
              <p className="text-xs leading-relaxed text-slate-600">
                {bundle.lessonDefinition.description}
              </p>
              <div className="space-y-1">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Learning Objectives
                </span>
                <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-700">
                  {bundle.lessonDefinition.learningObjectives.map((obj, idx) => (
                    <li key={idx}>{obj}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Chapters & Steps */}
          <div className="space-y-2">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Guided Lesson Chapters ({bundle.lessonDefinition.chapters.length})
            </h3>
            <div className="space-y-2.5">
              {bundle.lessonDefinition.chapters.map((chapter) => (
                <div
                  key={chapter.id}
                  className="space-y-2 border border-slate-200 bg-white p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
                        Chapter {chapter.order} · {chapter.focusArea}
                      </span>
                      <h4 className="text-sm font-semibold text-slate-950">
                        {chapter.title}
                      </h4>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {formatSecondsFromMs(chapter.startMs)} –{" "}
                      {formatSecondsFromMs(chapter.endMs)} ·{" "}
                      {chapter.steps.length} steps
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    {chapter.summary}
                  </p>

                  <div className="space-y-1.5 border-t border-slate-100 pt-2">
                    {chapter.steps.map((step) => (
                      <div
                        key={step.id}
                        className="border border-slate-200 bg-slate-50 p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {step.order}. {step.title}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500">
                            {step.flowKind} · {step.primaryComponentId} ·{" "}
                            {formatSecondsFromMs(step.startMs)}–
                            {formatSecondsFromMs(step.endMs)}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-700">{step.summary}</p>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                          {step.deepDive}
                        </p>
                      </div>
                    ))}
                  </div>

                  {chapter.knowledgeCheck && (
                    <div className="border border-blue-200 bg-blue-50/60 p-2.5 text-xs">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#9ccfff]">
                        Chapter Knowledge Check
                      </span>
                      <p className="mt-0.5 font-medium text-slate-900">
                        {chapter.knowledgeCheck.question}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-700">
                        Explanation: {chapter.knowledgeCheck.explanation}
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Key Concepts, Tradeoffs, Failure Modes, Best Practices & Glossary */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="space-y-2 border border-slate-200 bg-slate-50 p-3 text-xs">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Key Concepts & Tradeoffs
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {bundle.keyConcepts.map((concept) => (
                  <span
                    key={concept}
                    className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-800"
                  >
                    {concept}
                  </span>
                ))}
              </div>
              <ul className="list-disc space-y-1 pl-4 text-slate-700">
                {bundle.architectureTradeoffs.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 border border-slate-200 bg-slate-50 p-3 text-xs">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Failure Modes & Best Practices
              </h4>
              <ul className="list-disc space-y-1 pl-4 text-slate-700">
                {bundle.failureModes.map((item, idx) => (
                  <li key={`fm-${idx}`}>
                    <span className="font-medium text-[#ff8f9b]">Failure:</span>{" "}
                    {item}
                  </li>
                ))}
                {bundle.bestPractices.map((item, idx) => (
                  <li key={`bp-${idx}`}>
                    <span className="font-medium text-[#6ee7b7]">
                      Practice:
                    </span>{" "}
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="space-y-2 border border-slate-200 bg-white p-3">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Glossary ({bundle.glossary.length})
            </h4>
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {bundle.glossary.map((entry) => (
                <div
                  key={entry.term}
                  className="border border-slate-200 bg-slate-50 p-2 text-xs"
                >
                  <dt className="font-semibold text-slate-900">{entry.term}</dt>
                  <dd className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                    {entry.definition}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}

      {/* TAB 2: HLD Architecture */}
      {activeTab === "hld" && bundle && (
        <div
          role="tabpanel"
          id="studio-tabpanel-hld"
          aria-labelledby="studio-tab-hld"
          className="space-y-4"
        >
          <div className="border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-950">
                {bundle.hldTopology.title}
              </h3>
              <span className="font-mono text-[11px] tabular-nums text-slate-600">
                {bundle.hldTopology.primitives.length} primitives ·{" "}
                {bundle.hldTopology.connections.length} connections ·{" "}
                {bundle.hldTopology.annotations.length} callouts
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {bundle.hldTopology.description}
            </p>
          </div>

          <div className="space-y-2">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              3D Topology Primitives
            </h4>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {bundle.hldTopology.primitives.map((prim) => (
                <div
                  key={prim.id}
                  className="space-y-1 border border-slate-200 bg-white p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-950">
                      {prim.displayName}
                    </span>
                    <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                      {prim.type}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    ID: {prim.id} · Sim Node: {prim.simulationNodeId} · Pos: [
                    {prim.position.join(", ")}]
                  </p>
                  <p className="text-slate-700">{prim.responsibility}</p>
                  <p className="text-[11px] text-[#fcd34d]">
                    Failure behavior: {prim.failureBehavior}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Connections & Data Flows
            </h4>
            <div className="divide-y divide-slate-200 border border-slate-200">
              {bundle.hldTopology.connections.map((conn) => (
                <div key={conn.id} className="space-y-0.5 bg-white p-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {conn.label}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {conn.routingStyle} · {conn.direction}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-[#9ccfff]">
                    {conn.sourcePrimitiveId}:{conn.sourcePortId} →{" "}
                    {conn.targetPrimitiveId}:{conn.targetPortId} (sim:{" "}
                    {conn.simulationConnectionId})
                  </p>
                  <p className="text-[11px] text-slate-600">{conn.semantics}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Callout Annotations
            </h4>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {bundle.hldTopology.annotations.map((ann) => (
                <div
                  key={`${ann.number}-${ann.anchorPrimitiveId}`}
                  className="flex items-center justify-between gap-2 border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-slate-900">
                    <span className="mr-1.5 font-mono font-bold text-[#7dc0ff]">
                      #{ann.number}
                    </span>
                    {ann.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {ann.anchorPrimitiveId}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LLD Blueprints */}
      {activeTab === "lld" && bundle && (
        <div
          role="tabpanel"
          id="studio-tabpanel-lld"
          aria-labelledby="studio-tab-lld"
          className="space-y-4"
        >
          {bundle.lldBlueprints.length === 0 ? (
            <div className="border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600">
              No LLD blueprints were included in this generation scope.
            </div>
          ) : (
            bundle.lldBlueprints.map((bp) => (
              <div
                key={bp.id}
                className="space-y-3 border border-slate-200 bg-white p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-2">
                  <div>
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
                      Level {bp.hierarchyLevel} LLD · Parents:{" "}
                      {bp.parentHldComponentIds.join(", ")}
                    </span>
                    <h3 className="text-sm font-semibold text-slate-950">
                      {bp.title}
                    </h3>
                    <p className="text-xs text-slate-600">{bp.subtitle}</p>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">
                    {bp.internalComponents.length} components ·{" "}
                    {bp.internalConnections.length} links ·{" "}
                    {bp.processingStages.length} stages
                  </span>
                </div>

                <p className="text-xs leading-relaxed text-slate-700">
                  {bp.responsibility}
                </p>
                <p className="border-l-2 border-blue-700 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
                  {bp.conceptualDistinctionNote}
                </p>

                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {bp.internalComponents.map((comp) => (
                    <div
                      key={comp.id}
                      className="space-y-1 border border-slate-200 bg-slate-50 p-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-semibold text-slate-900">
                          {comp.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600">
                          {comp.role} · {comp.classification}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-700">
                        {comp.responsibility}
                      </p>
                    </div>
                  ))}
                </div>

                {bp.processingStages.length > 0 && (
                  <div className="space-y-1">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      Processing Stages
                    </span>
                    <div className="divide-y divide-slate-200 border border-slate-200">
                      {bp.processingStages.map((stage) => (
                        <div
                          key={stage.id}
                          className="flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <span className="font-medium text-slate-900">
                            {stage.order}. {stage.name}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {stage.stageKind} · {stage.componentIds.length}{" "}
                            components
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 4: Simulation & Experiments */}
      {activeTab === "simulation" && bundle && (
        <div
          role="tabpanel"
          id="studio-tabpanel-simulation"
          aria-labelledby="studio-tab-simulation"
          className="space-y-4"
        >
          {/* Simulation Config */}
          <div className="space-y-2 border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Simulation Configuration ({bundle.simulationConfig.id})
              </span>
              <span className="font-mono text-[11px] tabular-nums text-slate-600">
                Seed: {bundle.simulationConfig.seed} · Tick:{" "}
                {bundle.simulationConfig.tickResolutionMs}ms · Duration:{" "}
                {formatSecondsFromMs(bundle.simulationConfig.durationMs)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="border border-slate-200 bg-white p-2">
                <div className="font-mono text-[11px] text-slate-500">
                  Arrival Interval
                </div>
                <div className="font-mono font-semibold tabular-nums text-slate-900">
                  {bundle.simulationConfig.arrivalIntervalMs}ms
                </div>
              </div>
              <div className="border border-slate-200 bg-white p-2">
                <div className="font-mono text-[11px] text-slate-500">
                  Cache Hit Rate
                </div>
                <div className="font-mono font-semibold tabular-nums text-slate-900">
                  {Math.round(bundle.simulationConfig.cacheHitRate * 100)}%
                </div>
              </div>
              <div className="border border-slate-200 bg-white p-2">
                <div className="font-mono text-[11px] text-slate-500">
                  Nodes
                </div>
                <div className="font-mono font-semibold tabular-nums text-slate-900">
                  {bundle.simulationConfig.nodes.length}
                </div>
              </div>
              <div className="border border-slate-200 bg-white p-2">
                <div className="font-mono text-[11px] text-slate-500">
                  Connections
                </div>
                <div className="font-mono font-semibold tabular-nums text-slate-900">
                  {bundle.simulationConfig.connections.length}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 bg-white">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-mono text-[11px] uppercase text-slate-600">
                  <tr>
                    <th className="px-2.5 py-1.5">Node</th>
                    <th className="px-2.5 py-1.5">Role</th>
                    <th className="px-2.5 py-1.5 text-right">Base Latency</th>
                    <th className="px-2.5 py-1.5 text-right">Concurrency</th>
                    <th className="px-2.5 py-1.5 text-right">Queue Cap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono text-[11px] tabular-nums">
                  {bundle.simulationConfig.nodes.map((node) => (
                    <tr key={node.id}>
                      <td className="px-2.5 py-1.5 font-sans font-medium text-slate-900">
                        {node.label}
                      </td>
                      <td className="px-2.5 py-1.5 text-slate-600">
                        {node.role}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        {node.baseProcessingMs}ms
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        {node.maxConcurrency}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        {node.maxQueueCapacity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Scenarios */}
          <div className="space-y-2">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Simulation Scenarios ({bundle.simulationScenarios.length})
            </h4>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {bundle.simulationScenarios.map((scenario) => (
                <div
                  key={scenario.id}
                  className="space-y-1 border border-slate-200 bg-white p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-950">
                      {scenario.name}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {SCENARIO_LABEL_MAP[scenario.id] ?? scenario.id}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    {scenario.description}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    Fault rules: {scenario.faults.length}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Guided Experiments */}
          <div className="space-y-2">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Guided Experiments ({bundle.experiments.length})
            </h4>
            {bundle.experiments.length === 0 ? (
              <p className="border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600">
                No guided experiments in this scope.
              </p>
            ) : (
              <div className="space-y-2">
                {bundle.experiments.map((exp) => (
                  <div
                    key={exp.id}
                    className="space-y-1.5 border border-slate-200 bg-white p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-950">
                        {exp.title}
                      </span>
                      <span className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#7dc0ff]">
                        {SCENARIO_LABEL_MAP[exp.scenarioId] ?? exp.scenarioId}
                      </span>
                    </div>
                    <p className="text-slate-700">
                      <span className="font-mono text-[11px] font-semibold uppercase text-slate-500">
                        Changed:{" "}
                      </span>
                      {exp.changedParameter}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {exp.expectedBehavior}
                    </p>
                    <p className="text-[11px] text-[#6ee7b7]">
                      Recovery: {exp.recoveryProcedure}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: Assessments */}
      {activeTab === "assessments" && bundle && (
        <div
          role="tabpanel"
          id="studio-tabpanel-assessments"
          aria-labelledby="studio-tab-assessments"
          className="space-y-4"
        >
          {bundle.assessments.length === 0 ? (
            <div className="border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600">
              No assessments were included in this generation scope.
            </div>
          ) : (
            bundle.assessments.map((assessment) => (
              <div
                key={assessment.id}
                className="space-y-3 border border-slate-200 bg-white p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">
                      {assessment.title}
                    </h3>
                    <p className="text-xs text-slate-600">
                      {assessment.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <DifficultyStamp difficulty={assessment.difficulty} />
                    <span className="font-mono text-[11px] tabular-nums text-slate-600">
                      Pass: {assessment.passingScorePct}% ·{" "}
                      {assessment.questions.length} Qs
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {assessment.questions.map((q, qIdx) => (
                    <div
                      key={q.id}
                      className="space-y-1.5 border border-slate-200 bg-slate-50 p-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          Q{qIdx + 1}. {q.prompt}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-slate-500">
                          {q.format} · {q.points} pts
                        </span>
                      </div>
                      <ul className="space-y-1">
                        {q.options.map((opt) => {
                          const isCorrect = q.correctOptionIds.includes(opt.id);
                          return (
                            <li
                              key={opt.id}
                              className={`border px-2 py-1 text-[11px] ${
                                isCorrect
                                  ? "border-emerald-700 bg-emerald-50 text-[#6ee7b7]"
                                  : "border-slate-200 bg-white text-slate-700"
                              }`}
                            >
                              <span className="font-mono font-semibold">
                                {isCorrect ? "[CORRECT] " : "[OPTION] "}
                              </span>
                              {opt.label}
                            </li>
                          );
                        })}
                      </ul>
                      <p className="text-[11px] text-slate-600">
                        Explanation: {q.explanation}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 6: Validation & Quality */}
      {activeTab === "validation" && validation && (
        <div
          role="tabpanel"
          id="studio-tabpanel-validation"
          aria-labelledby="studio-tab-validation"
          className="space-y-4"
        >
          {/* Gate 1-4 + Quality Gate Stamps */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <GateStamp
              label="Gate 1 · Structural"
              passed={validation.structurallyValid}
            />
            <GateStamp
              label="Gate 2 · Domain"
              passed={validation.domainValid}
            />
            <GateStamp
              label="Gate 3 · Cross-Artifact"
              passed={validation.crossArtifactConsistent}
            />
            <GateStamp
              label="Gate 4 · Simulation"
              passed={validation.simulationVerified}
            />
            <GateStamp
              label="Gate 5 · Quality"
              passed={validation.qualityReviewed}
            />
          </div>

          {/* Blocking Reasons Alert */}
          {validation.publicationBlocked && (
            <div
              role="alert"
              className="space-y-1 border border-red-400 bg-red-50 p-3 text-xs text-[#ff8f9b]"
            >
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#ff8f9b]">
                Publication Blocked ({validation.blockingReasons.length}{" "}
                {validation.blockingReasons.length === 1 ? "Reason" : "Reasons"})
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {validation.blockingReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Overall Quality Score + 5 Explainable Dimensions */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="flex flex-col justify-between border border-slate-200 bg-slate-50 p-3">
              <div>
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Overall Quality Rubric Score
                </span>
                <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-950">
                  {Math.round(validation.overallQualityScorePct)}%
                </div>
              </div>
              <p className="mt-2 font-mono text-[11px] text-slate-500">
                Validated {formatIsoDateTime(validation.validatedAtIso)}
              </p>
            </div>

            <div className="space-y-2.5 border border-slate-200 bg-white p-3 lg:col-span-2">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Explainable Quality Dimensions
              </h4>
              {validation.dimensions.map((dim) => (
                <div key={dim.dimension} className="space-y-1">
                  <DraftingProgressBar
                    label={dim.label}
                    valuePct={dim.scorePct}
                  />
                  <p className="text-[11px] text-slate-600">{dim.rationale}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Deterministic Simulation Verification Summary */}
          <div className="space-y-2 border border-slate-200 bg-slate-50 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Deterministic Simulation Verification
              </span>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                <span
                  className={`border px-1.5 py-0.5 font-semibold uppercase ${
                    validation.simulationSummary.verified
                      ? "border-emerald-700 bg-emerald-50 text-[#6ee7b7]"
                      : "border-red-700 bg-red-50 text-[#ff8f9b]"
                  }`}
                >
                  {validation.simulationSummary.verified
                    ? "Verified"
                    : "Failed"}
                </span>
                <span
                  className={`border px-1.5 py-0.5 font-semibold uppercase ${
                    validation.simulationSummary.deterministicReplayVerified
                      ? "border-emerald-700 bg-emerald-50 text-[#6ee7b7]"
                      : "border-amber-700 bg-amber-50 text-[#fcd34d]"
                  }`}
                >
                  Replay:{" "}
                  {validation.simulationSummary.deterministicReplayVerified
                    ? "Deterministic"
                    : "Mismatch"}
                </span>
                <span className="tabular-nums text-slate-700">
                  Max Queue Depth:{" "}
                  {validation.simulationSummary.maxQueueDepthObserved}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {validation.simulationSummary.scenariosTested.map((sc) => {
                const latency =
                  validation.simulationSummary.sampleLatencyMsByScenario[sc];
                return (
                  <span
                    key={sc}
                    className="border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] tabular-nums text-slate-800"
                  >
                    {sc}
                    {typeof latency === "number"
                      ? `: ${Math.round(latency)}ms`
                      : ""}
                  </span>
                );
              })}
            </div>

            {validation.simulationSummary.notes.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-600">
                {validation.simulationSummary.notes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Findings */}
          <div className="space-y-2">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Validation Findings ({validation.findings.length})
            </h4>
            {validation.findings.length === 0 ? (
              <div className="border border-emerald-300 bg-emerald-50 p-3 text-xs text-[#6ee7b7]">
                Zero validation findings reported across all gates.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200">
                {validation.findings.map((finding) => {
                  const sev = SEVERITY_META[finding.severity];
                  return (
                    <div
                      key={finding.id}
                      className="space-y-1 bg-white p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${sev.className}`}
                        >
                          {sev.label}
                        </span>
                        <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                          {finding.gate} · {finding.artifactType}
                        </span>
                        <span className="truncate font-mono text-[11px] text-slate-500">
                          {finding.path}
                        </span>
                      </div>
                      <p className="font-medium text-slate-900">
                        {finding.message}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Suggestion: {finding.suggestion}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: Versions & Approval */}
      {activeTab === "versions" && (
        <div
          role="tabpanel"
          id="studio-tabpanel-versions"
          aria-labelledby="studio-tab-versions"
          className="space-y-4"
        >
          {/* Published Direct Links */}
          {(activePublication || job.status === "published") && bundle && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-emerald-700 bg-emerald-50 p-3 text-xs text-[#6ee7b7]">
              <div>
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#6ee7b7]">
                  Live in Published Catalog
                </span>
                <p className="mt-0.5">
                  This generated lesson is published and accessible to learners
                  without affecting static Phase 5 or Phase 7 courses.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/learn/${encodeURIComponent(bundle.curriculumPlan.targetPathId)}/${encodeURIComponent(bundle.curriculumPlan.courseId)}/${encodeURIComponent(bundle.curriculumPlan.curriculumLesson.id)}`}
                  className="border border-emerald-800 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-[#6ee7b7] hover:bg-emerald-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Open Curriculum Lesson →
                </Link>
                <Link
                  href={`/lesson?curriculumLessonId=${encodeURIComponent(bundle.curriculumPlan.curriculumLesson.id)}`}
                  className="border border-blue-800 bg-blue-700 px-2.5 py-1 font-mono text-[11px] font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Launch 3D Lesson →
                </Link>
              </div>
            </div>
          )}

          {/* Immutable Version Selector & Comparison (N vs N-1) */}
          <div className="space-y-2 border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Immutable Version History ({sortedVersions.length})
              </span>
              {sortedVersions.length > 0 && selectedVersion && (
                <label className="flex items-center gap-2 font-mono text-[11px] text-slate-700">
                  <span>Inspect Version:</span>
                  <select
                    aria-label="Inspect Content Version"
                    value={selectedVersion.id}
                    onChange={(e) => setSelectedVersionId(e.target.value)}
                    className="border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    {sortedVersions.map((ver) => (
                      <option key={ver.id} value={ver.id}>
                        v{ver.versionNumber} (
                        {Math.round(ver.validationReport.overallQualityScorePct)}
                        % · {formatIsoDateTime(ver.createdAtIso)})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {selectedVersion ? (
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="border border-slate-200 bg-white p-2">
                  <div className="font-mono text-[11px] text-slate-500">
                    Chapters
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-slate-950">
                    {selectedVersion.bundle.lessonDefinition.chapters.length}
                    {previousVersion
                      ? ` (was ${previousVersion.bundle.lessonDefinition.chapters.length})`
                      : ""}
                  </div>
                </div>
                <div className="border border-slate-200 bg-white p-2">
                  <div className="font-mono text-[11px] text-slate-500">
                    HLD Primitives
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-slate-950">
                    {selectedVersion.bundle.hldTopology.primitives.length}
                    {previousVersion
                      ? ` (was ${previousVersion.bundle.hldTopology.primitives.length})`
                      : ""}
                  </div>
                </div>
                <div className="border border-slate-200 bg-white p-2">
                  <div className="font-mono text-[11px] text-slate-500">
                    Quality Score
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-slate-950">
                    {Math.round(
                      selectedVersion.validationReport.overallQualityScorePct
                    )}
                    %
                    {previousVersion
                      ? ` (was ${Math.round(previousVersion.validationReport.overallQualityScorePct)}%)`
                      : ""}
                  </div>
                </div>
                <div className="border border-slate-200 bg-white p-2">
                  <div className="font-mono text-[11px] text-slate-500">
                    LLD / Assessments
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-slate-950">
                    {selectedVersion.bundle.lldBlueprints.length} /{" "}
                    {selectedVersion.bundle.assessments.length}
                    {previousVersion
                      ? ` (was ${previousVersion.bundle.lldBlueprints.length} / ${previousVersion.bundle.assessments.length})`
                      : ""}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                No immutable versions recorded yet.
              </p>
            )}
          </div>

          {/* Role Permission Callout */}
          {!canReviewOrPublish && (
            <div className="border border-amber-400 bg-amber-50 p-3 text-xs text-[#fcd34d]">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#fcd34d]">
                Role Notice ({actor.role})
              </span>
              <p className="mt-0.5">
                Your current role is{" "}
                <span className="font-mono font-semibold">{actor.role}</span>.
                Only accounts with{" "}
                <span className="font-mono font-semibold">reviewer</span> or{" "}
                <span className="font-mono font-semibold">admin</span> role can
                submit review approvals, publish versions, or rollback
                publications.
              </p>
            </div>
          )}

          {/* Review Decision Form & Publication Controls */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-2.5 border border-slate-200 bg-white p-3">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Reviewer Decision Gate
              </h4>
              {reviewError && (
                <div
                  role="alert"
                  className="border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs text-[#ff8f9b]"
                >
                  {reviewError}
                </div>
              )}
              <div className="space-y-1">
                <label
                  htmlFor="studio-review-notes"
                  className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600"
                >
                  Review Notes (min 4 characters)
                </label>
                <textarea
                  id="studio-review-notes"
                  rows={3}
                  disabled={!canReviewOrPublish || busy || !selectedVersion}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Document accuracy, pedagogical clarity, or requested revisions..."
                  className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!canReviewOrPublish || busy || !selectedVersion}
                  onClick={() => void handleReviewSubmit("approved")}
                  className="border border-emerald-800 bg-emerald-700 px-3 py-1.5 font-mono text-[11px] font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={!canReviewOrPublish || busy || !selectedVersion}
                  onClick={() => void handleReviewSubmit("changes-requested")}
                  className="border border-amber-700 bg-amber-50 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#fcd34d] transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Request Changes
                </button>
                <button
                  type="button"
                  disabled={!canReviewOrPublish || busy || !selectedVersion}
                  onClick={() => void handleReviewSubmit("rejected")}
                  className="border border-red-700 bg-red-50 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#ff8f9b] transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Reject
                </button>
              </div>
            </div>

            <div className="space-y-3 border border-slate-200 bg-white p-3">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Publication & Rollback Controls
              </h4>
              <p className="text-xs text-slate-600">
                Publishing requires an explicit{" "}
                <span className="font-mono font-semibold">approved</span>{" "}
                review decision and zero blocking validation gates.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="publish-version-btn"
                  disabled={!canPublish}
                  onClick={() => void onPublishVersion(selectedVersion?.id)}
                  className="border border-blue-800 bg-blue-700 px-3 py-1.5 font-mono text-[11px] font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Publish Approved Version
                </button>
                <button
                  type="button"
                  data-testid="rollback-publication-btn"
                  disabled={!canRollback}
                  onClick={() =>
                    void onRollbackPublication(activePublication?.id)
                  }
                  className="border border-red-700 bg-white px-3 py-1.5 font-mono text-[11px] font-semibold text-[#ff8f9b] transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  Rollback Publication
                </button>
              </div>

              {publications.length > 0 && (
                <div className="space-y-1 border-t border-slate-200 pt-2">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Publication Records
                  </span>
                  <div className="space-y-1">
                    {publications.map((pub) => (
                      <div
                        key={pub.id}
                        className="flex flex-wrap items-center justify-between gap-2 border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px]"
                      >
                        <span className="font-semibold text-slate-900">
                          {pub.status.toUpperCase()} · {pub.slug}
                        </span>
                        <span className="text-slate-600">
                          {formatIsoDateTime(pub.publishedAtIso)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Review Decisions History */}
          {decisions.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Review Decisions ({decisions.length})
              </h4>
              <div className="divide-y divide-slate-200 border border-slate-200">
                {decisions.map((decision) => (
                  <div
                    key={decision.id}
                    className="space-y-0.5 bg-white p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="font-semibold uppercase text-slate-900">
                        {decision.decision} · Reviewer{" "}
                        {decision.reviewerLearnerId}
                      </span>
                      <span className="text-slate-500">
                        {formatIsoDateTime(decision.createdAtIso)}
                      </span>
                    </div>
                    <p className="text-slate-700">{decision.notes}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Audit Log Table */}
          <div className="space-y-1.5">
            <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Audit Log ({auditLogs.length})
            </h4>
            {auditLogs.length === 0 ? (
              <p className="border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600">
                No audit log events recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-mono text-[11px] uppercase text-slate-600">
                    <tr>
                      <th className="px-2.5 py-1.5">Timestamp</th>
                      <th className="px-2.5 py-1.5">Action</th>
                      <th className="px-2.5 py-1.5">Actor</th>
                      <th className="px-2.5 py-1.5">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white font-mono text-[11px]">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-slate-600">
                          {formatIsoDateTime(log.createdAtIso)}
                        </td>
                        <td className="px-2.5 py-1.5 font-semibold text-slate-900">
                          {log.action}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700">
                          {log.actorLearnerId}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-600">
                          {summarizeDetails(log.details)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
