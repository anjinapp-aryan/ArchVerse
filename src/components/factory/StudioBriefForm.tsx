"use client";

import React, { useEffect, useMemo, useState } from "react";
import type {
  AIProviderId,
  ContentBrief,
  GenerationScopeConfig,
  TechnicalDepth,
} from "@/engine/factory/factoryTypes";
import type { DifficultyLevel } from "@/engine/learning/learningTypes";
import { LEARNING_PATHS } from "@/engine/learning/publicCurriculum";
import {
  LEARNING_DOMAINS,
  type LearningDomainId,
} from "@/engines/content/shellSchema";
import type { CreateFactoryJobInput, ProviderStatusInfo } from "./factoryApi";

export interface StudioBriefFormProps {
  readonly providers: readonly ProviderStatusInfo[];
  readonly submitting: boolean;
  readonly onSubmit: (input: CreateFactoryJobInput) => Promise<void> | void;
  readonly onCancel?: () => void;
}

interface BriefTemplate {
  readonly id: string;
  readonly label: string;
  readonly topic: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly technicalDepth: TechnicalDepth;
  readonly targetPathId: string;
  readonly targetDurationMinutes: number;
  readonly learningObjectives: readonly string[];
  readonly desiredConcepts: readonly string[];
  readonly prerequisiteConcepts: readonly string[];
  readonly constraints: readonly string[];
  readonly hldFocusNote?: string;
  readonly lldFocusNote?: string;
  readonly simulationFocusNote?: string;
  readonly assessmentFocusNote?: string;
}

const INITIAL_TEMPLATE: BriefTemplate = {
  id: "rate-limiting",
  label: "Rate Limiting at Scale",
  topic: "Rate Limiting at Scale",
  domain: "scalability-reliability",
  difficulty: "intermediate",
  technicalDepth: "practical",
  targetPathId: "path-scalability-reliability",
  targetDurationMinutes: 30,
  learningObjectives: [
    "Compare token bucket, leaky bucket, and sliding window algorithms under burst traffic",
    "Trace edge gateway throttling and distributed counter synchronization across shards",
    "Diagnose false-positive throttling and fail-open vs fail-closed trade-offs",
  ],
  desiredConcepts: [
    "Token Bucket",
    "Sliding Window Log",
    "Distributed Counter",
    "Backpressure",
    "Fail-Open Policy",
  ],
  prerequisiteConcepts: ["API Gateway", "In-Memory Cache", "HTTP 429"],
  constraints: [
    "Keep latency overhead below 2ms at the gateway boundary",
    "Demonstrate graceful degradation if the rate-limit store degrades",
  ],
  hldFocusNote:
    "Highlight edge gateway rate-limit checks backed by a distributed cache before reaching compute workers.",
  lldFocusNote:
    "Break down the limiter pipeline into key extraction, quota policy lookup, atomic counter update, and response header writer.",
};

const BRIEF_TEMPLATES: readonly BriefTemplate[] = [
  INITIAL_TEMPLATE,
  {
    id: "payment-ledger",
    label: "Distributed Payment Ledger",
    topic: "Distributed Payment Ledger",
    domain: "distributed-systems",
    difficulty: "advanced",
    technicalDepth: "deep-dive",
    targetPathId: "path-distributed-systems",
    targetDurationMinutes: 45,
    learningObjectives: [
      "Design idempotent payment command ingestion with deterministic deduplication keys",
      "Model double-entry ledger append guarantees using transactional outbox and WAL",
      "Reason about partial failures, retry storms, and settlement reconciliation",
    ],
    desiredConcepts: [
      "Idempotency Key",
      "Double-Entry Ledger",
      "Transactional Outbox",
      "Optimistic Locking",
      "Saga Compensation",
    ],
    prerequisiteConcepts: [
      "ACID Transactions",
      "Write-Ahead Log",
      "Message Queue",
    ],
    constraints: [
      "Zero silent double-charges under client or network retries",
      "Preserve immutable audit trail of every debit and credit entry",
    ],
    hldFocusNote:
      "Show payment API gateway, idempotent command service, primary ledger database, and async settlement event bus.",
    simulationFocusNote:
      "Test node slowdown and traffic spike scenarios while observing queue depth and p95 commit latency.",
  },
  {
    id: "realtime-notifications",
    label: "Real-Time Notification Pipeline",
    domain: "real-world-systems",
    topic: "Real-Time Notification Pipeline",
    difficulty: "intermediate",
    technicalDepth: "practical",
    targetPathId: "path-backend-microservices",
    targetDurationMinutes: 35,
    learningObjectives: [
      "Separate synchronous notification intake from asynchronous multi-channel fan-out",
      "Design user preference filtering, deduplication, and dead-letter retry queues",
      "Prevent downstream push/email provider outages from cascading to core APIs",
    ],
    desiredConcepts: [
      "Fan-Out Queue",
      "Channel Router",
      "Preference Cache",
      "Dead-Letter Queue",
      "Circuit Breaker",
    ],
    prerequisiteConcepts: [
      "Publish-Subscribe Messaging",
      "Worker Pools",
      "Cache-Aside",
    ],
    constraints: [
      "Respect per-user quiet hours and channel opt-outs before dispatch",
      "Support priority lanes for security alerts over marketing digests",
    ],
  },
];

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function splitList(raw: string): string[] {
  return raw
    .split(/[\r\n,]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function StudioBriefForm({
  providers,
  submitting,
  onSubmit,
  onCancel,
}: StudioBriefFormProps) {
  const defaultPathId =
    LEARNING_PATHS[0]?.id ?? "path-distributed-systems";
  const defaultProvider = useMemo(() => {
    const configuredNonMock = providers.find(
      (p) => p.configured && p.id !== "mock"
    );
    const configuredAny = providers.find((p) => p.configured);
    return configuredNonMock ?? configuredAny ?? providers[0];
  }, [providers]);

  const [topic, setTopic] = useState("Rate Limiting at Scale");
  const [domain, setDomain] = useState<LearningDomainId>(
    "scalability-reliability"
  );
  const [difficulty, setDifficulty] =
    useState<DifficultyLevel>("intermediate");
  const [technicalDepth, setTechnicalDepth] =
    useState<TechnicalDepth>("practical");
  const [targetPathId, setTargetPathId] = useState<string>(
    LEARNING_PATHS.some((p) => p.id === "path-scalability-reliability")
      ? "path-scalability-reliability"
      : defaultPathId
  );
  const [targetDurationMinutes, setTargetDurationMinutes] =
    useState<number>(30);
  const [objectivesText, setObjectivesText] = useState(
    INITIAL_TEMPLATE.learningObjectives.join("\n")
  );
  const [desiredConceptsText, setDesiredConceptsText] = useState(
    INITIAL_TEMPLATE.desiredConcepts.join(", ")
  );
  const [prerequisitesText, setPrerequisitesText] = useState(
    INITIAL_TEMPLATE.prerequisiteConcepts.join(", ")
  );
  const [constraintsText, setConstraintsText] = useState(
    INITIAL_TEMPLATE.constraints.join("\n")
  );
  const [scope, setScope] = useState<GenerationScopeConfig>({
    includeHld: true,
    includeLld: true,
    includeSimulation: true,
    includeExperiments: true,
    includeAssessments: true,
  });
  const [showFocusNotes, setShowFocusNotes] = useState(false);
  const [hldFocusNote, setHldFocusNote] = useState(
    INITIAL_TEMPLATE.hldFocusNote ?? ""
  );
  const [lldFocusNote, setLldFocusNote] = useState(
    INITIAL_TEMPLATE.lldFocusNote ?? ""
  );
  const [simulationFocusNote, setSimulationFocusNote] = useState("");
  const [assessmentFocusNote, setAssessmentFocusNote] = useState("");
  const [selectedProviderId, setSelectedProviderId] = useState<AIProviderId>(
    defaultProvider?.id ?? "mock"
  );
  const [selectedModel, setSelectedModel] = useState<string>(
    defaultProvider?.defaultModel ?? ""
  );
  const [autoRun, setAutoRun] = useState<boolean>(true);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!defaultProvider) return;
    setSelectedProviderId((prev) => {
      if (providers.some((p) => p.id === prev)) {
        return prev;
      }
      return defaultProvider.id;
    });
  }, [defaultProvider, providers]);

  const activeProviderInfo = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) ?? null,
    [providers, selectedProviderId]
  );

  useEffect(() => {
    if (!activeProviderInfo) return;
    setSelectedModel((prev) => {
      if (
        prev.trim().length > 0 &&
        activeProviderInfo.availableModels.includes(prev)
      ) {
        return prev;
      }
      return activeProviderInfo.defaultModel;
    });
  }, [activeProviderInfo]);

  const applyTemplate = (template: BriefTemplate) => {
    setTopic(template.topic);
    setDomain(template.domain);
    setDifficulty(template.difficulty);
    setTechnicalDepth(template.technicalDepth);
    setTargetPathId(
      LEARNING_PATHS.some((p) => p.id === template.targetPathId)
        ? template.targetPathId
        : defaultPathId
    );
    setTargetDurationMinutes(template.targetDurationMinutes);
    setObjectivesText(template.learningObjectives.join("\n"));
    setDesiredConceptsText(template.desiredConcepts.join(", "));
    setPrerequisitesText(template.prerequisiteConcepts.join(", "));
    setConstraintsText(template.constraints.join("\n"));
    setHldFocusNote(template.hldFocusNote ?? "");
    setLldFocusNote(template.lldFocusNote ?? "");
    setSimulationFocusNote(template.simulationFocusNote ?? "");
    setAssessmentFocusNote(template.assessmentFocusNote ?? "");
    setValidationError(null);
  };

  const toggleScope = (key: keyof GenerationScopeConfig) => {
    setScope((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    const trimmedTopic = topic.trim();
    const learningObjectives = splitLines(objectivesText).slice(0, 8);
    const desiredConcepts = splitList(desiredConceptsText).slice(0, 12);
    const prerequisiteConcepts = splitList(prerequisitesText).slice(0, 8);
    const constraints = splitLines(constraintsText).slice(0, 10);

    if (trimmedTopic.length < 2 || trimmedTopic.length > 200) {
      setValidationError(
        "Topic must be between 2 and 200 characters."
      );
      return;
    }
    if (learningObjectives.length === 0) {
      setValidationError(
        "Provide at least 1 learning objective (one per line)."
      );
      return;
    }
    if (learningObjectives.some((obj) => obj.length < 2 || obj.length > 200)) {
      setValidationError(
        "Each learning objective must be between 2 and 200 characters."
      );
      return;
    }
    if (desiredConcepts.length === 0) {
      setValidationError(
        "Provide at least 1 desired concept (comma or newline separated)."
      );
      return;
    }
    if (desiredConcepts.some((c) => c.length < 2 || c.length > 200)) {
      setValidationError(
        "Each desired concept must be between 2 and 200 characters."
      );
      return;
    }

    const duration = Math.round(Number(targetDurationMinutes));
    if (!Number.isFinite(duration) || duration < 10 || duration > 180) {
      setValidationError(
        "Target duration must be between 10 and 180 minutes."
      );
      return;
    }

    const optionalNote = (val: string): string | undefined => {
      const trimmed = val.trim();
      return trimmed.length >= 4 ? trimmed : undefined;
    };

    const brief: ContentBrief = {
      topic: trimmedTopic,
      domain,
      difficulty,
      targetPathId,
      learningObjectives,
      prerequisiteConcepts,
      targetDurationMinutes: duration,
      technicalDepth,
      desiredConcepts,
      scope,
      ...(optionalNote(hldFocusNote)
        ? { hldFocusNote: optionalNote(hldFocusNote) }
        : {}),
      ...(optionalNote(lldFocusNote)
        ? { lldFocusNote: optionalNote(lldFocusNote) }
        : {}),
      ...(optionalNote(simulationFocusNote)
        ? { simulationFocusNote: optionalNote(simulationFocusNote) }
        : {}),
      ...(optionalNote(assessmentFocusNote)
        ? { assessmentFocusNote: optionalNote(assessmentFocusNote) }
        : {}),
      constraints,
      preferredProvider: selectedProviderId,
      ...(selectedModel.trim().length > 0
        ? { preferredModel: selectedModel.trim() }
        : {}),
    };

    await onSubmit({
      brief,
      autoRun,
    });
  };

  return (
    <form
      data-testid="studio-brief-form"
      onSubmit={handleSubmit}
      className="space-y-4 border border-slate-300 bg-white p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
            AV-STUDIO · Content Brief Builder
          </p>
          <h2 className="mt-0.5 text-sm font-semibold text-slate-950">
            Create Architecture Lesson Bundle
          </h2>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-slate-700 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            Close
          </button>
        )}
      </div>

      {/* Quick Topic Templates */}
      <div className="space-y-1.5">
        <span className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
          Quick Topic Templates
        </span>
        <div className="flex flex-wrap gap-1.5">
          {BRIEF_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => applyTemplate(template)}
              className="border border-slate-300 bg-slate-50 px-2 py-1 font-mono text-[11px] font-medium text-slate-800 transition-colors hover:border-blue-700 hover:bg-blue-50 hover:text-[#9ccfff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              {template.label}
            </button>
          ))}
        </div>
      </div>

      {validationError && (
        <div
          role="alert"
          className="border border-red-300 bg-red-50 px-3 py-2 text-xs text-[#ff8f9b]"
        >
          {validationError}
        </div>
      )}

      {/* Topic */}
      <div className="space-y-1">
        <label
          htmlFor="studio-brief-topic"
          className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
        >
          Topic Title
        </label>
        <input
          id="studio-brief-topic"
          type="text"
          required
          minLength={2}
          maxLength={200}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="e.g., Consistent Hashing & Virtual Nodes"
          className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        />
      </div>

      {/* Domain / Difficulty / Depth / Duration */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <label
            htmlFor="studio-brief-domain"
            className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
          >
            Domain
          </label>
          <select
            id="studio-brief-domain"
            value={domain}
            onChange={(e) => setDomain(e.target.value as LearningDomainId)}
            className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            {LEARNING_DOMAINS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.label}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0 space-y-1">
          <label
            htmlFor="studio-brief-path"
            className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
          >
            Target Learning Path
          </label>
          <select
            id="studio-brief-path"
            value={targetPathId}
            onChange={(e) => setTargetPathId(e.target.value)}
            className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            {LEARNING_PATHS.map((path) => (
              <option key={path.id} value={path.id}>
                {path.title}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0 space-y-1">
          <label
            htmlFor="studio-brief-difficulty"
            className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
          >
            Difficulty
          </label>
          <select
            id="studio-brief-difficulty"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
            className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            <option value="foundational">Foundational</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
        </div>

        <div className="min-w-0 space-y-1">
          <label
            htmlFor="studio-brief-depth"
            className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
          >
            Technical Depth
          </label>
          <select
            id="studio-brief-depth"
            value={technicalDepth}
            onChange={(e) =>
              setTechnicalDepth(e.target.value as TechnicalDepth)
            }
            className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            <option value="introductory">Introductory</option>
            <option value="practical">Practical</option>
            <option value="deep-dive">Deep-Dive</option>
          </select>
        </div>

        <div className="min-w-0 space-y-1">
          <label
            htmlFor="studio-brief-duration"
            className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
          >
            Target Duration (Minutes)
          </label>
          <input
            id="studio-brief-duration"
            type="number"
            min={10}
            max={180}
            step={5}
            value={targetDurationMinutes}
            onChange={(e) =>
              setTargetDurationMinutes(Number(e.target.value) || 30)
            }
            className="w-full border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          />
        </div>
      </div>

      {/* Learning Objectives */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="studio-brief-objectives"
            className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
          >
            Learning Objectives (1 per line, max 8)
          </label>
          <span className="font-mono text-[11px] tabular-nums text-slate-500">
            {splitLines(objectivesText).length}/8
          </span>
        </div>
        <textarea
          id="studio-brief-objectives"
          rows={3}
          value={objectivesText}
          onChange={(e) => setObjectivesText(e.target.value)}
          placeholder="One measurable learning objective per line"
          className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        />
      </div>

      {/* Desired Concepts & Prerequisites */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="studio-brief-concepts"
              className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
            >
              Desired Concepts (comma/line)
            </label>
            <span className="font-mono text-[11px] tabular-nums text-slate-500">
              {splitList(desiredConceptsText).length}/12
            </span>
          </div>
          <textarea
            id="studio-brief-concepts"
            rows={2}
            value={desiredConceptsText}
            onChange={(e) => setDesiredConceptsText(e.target.value)}
            placeholder="Token Bucket, Backpressure, Circuit Breaker"
            className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          />
        </div>

        <div className="min-w-0 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="studio-brief-prerequisites"
              className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
            >
              Prerequisites (comma/line)
            </label>
            <span className="font-mono text-[11px] tabular-nums text-slate-500">
              {splitList(prerequisitesText).length}/8
            </span>
          </div>
          <textarea
            id="studio-brief-prerequisites"
            rows={2}
            value={prerequisitesText}
            onChange={(e) => setPrerequisitesText(e.target.value)}
            placeholder="API Gateway, In-Memory Cache"
            className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          />
        </div>
      </div>

      {/* Constraints */}
      <div className="space-y-1">
        <label
          htmlFor="studio-brief-constraints"
          className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
        >
          Architecture Constraints (optional, 1 per line)
        </label>
        <textarea
          id="studio-brief-constraints"
          rows={2}
          value={constraintsText}
          onChange={(e) => setConstraintsText(e.target.value)}
          placeholder="Optional engineering constraints or non-goals"
          className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        />
      </div>

      {/* Generation Scope Toggles */}
      <fieldset className="space-y-2 border border-slate-200 bg-slate-50 p-3">
        <legend className="px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
          Generation Scope
        </legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(
            [
              ["includeHld", "HLD Topology"],
              ["includeLld", "LLD Blueprints"],
              ["includeSimulation", "Simulation"],
              ["includeExperiments", "Experiments"],
              ["includeAssessments", "Assessments"],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex cursor-pointer items-center gap-2 border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
            >
              <input
                type="checkbox"
                checked={scope[key]}
                onChange={() => toggleScope(key)}
                className="h-3.5 w-3.5 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
              <span className="truncate font-mono text-[11px]">{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Optional Stage Focus Notes */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setShowFocusNotes((prev) => !prev)}
          aria-expanded={showFocusNotes}
          className="font-mono text-[11px] font-medium text-[#7dc0ff] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        >
          {showFocusNotes
            ? "Hide Optional Focus Notes"
            : "Add Optional Stage Focus Notes"}
        </button>

        {showFocusNotes && (
          <div className="grid grid-cols-1 gap-2.5 border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="studio-focus-hld"
                className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600"
              >
                HLD Focus Note
              </label>
              <input
                id="studio-focus-hld"
                type="text"
                value={hldFocusNote}
                onChange={(e) => setHldFocusNote(e.target.value)}
                className="w-full border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="studio-focus-lld"
                className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600"
              >
                LLD Focus Note
              </label>
              <input
                id="studio-focus-lld"
                type="text"
                value={lldFocusNote}
                onChange={(e) => setLldFocusNote(e.target.value)}
                className="w-full border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="studio-focus-sim"
                className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600"
              >
                Simulation Focus Note
              </label>
              <input
                id="studio-focus-sim"
                type="text"
                value={simulationFocusNote}
                onChange={(e) => setSimulationFocusNote(e.target.value)}
                className="w-full border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="studio-focus-assess"
                className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600"
              >
                Assessment Focus Note
              </label>
              <input
                id="studio-focus-assess"
                type="text"
                value={assessmentFocusNote}
                onChange={(e) => setAssessmentFocusNote(e.target.value)}
                className="w-full border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
            </div>
          </div>
        )}
      </div>

      {/* Provider & Model */}
      <div className="space-y-2 border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
            Model Provider Configuration
          </span>
          {activeProviderInfo && (
            <span
              className={`border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${
                activeProviderInfo.configured
                  ? "border-emerald-700 bg-emerald-50 text-[#6ee7b7]"
                  : "border-amber-700 bg-amber-50 text-[#fcd34d]"
              }`}
            >
              {activeProviderInfo.configured ? "Configured" : "Not Configured"}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <label
              htmlFor="studio-brief-provider"
              className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
            >
              AI Provider
            </label>
            <select
              id="studio-brief-provider"
              value={selectedProviderId}
              onChange={(e) =>
                setSelectedProviderId(e.target.value as AIProviderId)
              }
              className="w-full border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              {providers.length === 0 ? (
                <option value="mock">Deterministic Mock Provider</option>
              ) : (
                providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.label} (
                    {provider.configured ? "ready" : "unconfigured"})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="min-w-0 space-y-1">
            <label
              htmlFor="studio-brief-model"
              className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
            >
              Model
            </label>
            {activeProviderInfo &&
            activeProviderInfo.availableModels.length > 0 ? (
              <select
                id="studio-brief-model"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="w-full border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                {activeProviderInfo.availableModels.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="studio-brief-model"
                type="text"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                placeholder="Model identifier"
                className="w-full border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
            )}
          </div>
        </div>

        {activeProviderInfo && (
          <p className="text-[11px] leading-relaxed text-slate-600">
            {activeProviderInfo.freeTierNote}
          </p>
        )}
      </div>

      {/* Submit Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={autoRun}
            onChange={(e) => setAutoRun(e.target.checked)}
            className="h-3.5 w-3.5 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          />
          <span className="font-mono text-[11px]">
            Auto-run 11-stage pipeline on submit
          </span>
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="border border-blue-800 bg-blue-700 px-3.5 py-1.5 font-mono text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
        >
          {submitting
            ? "Generating..."
            : autoRun
              ? "Create & Run Pipeline"
              : "Queue Draft Job"}
        </button>
      </div>
    </form>
  );
}
