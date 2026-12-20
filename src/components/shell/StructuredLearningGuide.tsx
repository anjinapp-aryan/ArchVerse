"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  getDecisionsForComponent,
  LEARNING_DEPTH_LABELS,
  resolveDeepComponentExplanation,
  type ComponentExplanationId,
  type LearningDepth,
} from "@/engine/lessons/architectureExplanations";
import type { ComponentLearningEntry } from "@/engine/lessons/componentLearningGuide";
import type { LessonKnowledgeCheck } from "@/engine/lessons/lessonTypes";
import type { LldBlueprintResolution } from "@/engine/lld/lldCatalog";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import {
  useWorkspaceStore,
  type KnowledgeCheckAnswerRecord,
} from "@/state/useWorkspaceStore";

type SectionLetter = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J";

export interface StructuredLearningGuideProps {
  readonly entry: ComponentLearningEntry;
  readonly activeScenario: ScenarioPresetId;
  readonly overrideTitle?: string;
  readonly overrideSummary?: string;
  readonly overrideLldResolution?: LldBlueprintResolution | null;
  readonly onDrillToLld?: () => void;
  /** Optional chapter knowledge check (used in LessonPlayer for Request Journey / AI lessons). */
  readonly chapterQuiz?: LessonKnowledgeCheck;
  readonly chapterQuizAnswer?: KnowledgeCheckAnswerRecord;
  readonly isChapterCompleted?: boolean;
  readonly onAnswerChapterQuiz?: (optionId: string) => void;
  /** Suppresses component-level quiz in LLD mode where LldContextPanel renders blueprint quizzes. */
  readonly hideDefaultQuiz?: boolean;
}

const EXPANDABLE_SECTIONS: readonly SectionLetter[] = ["E", "F", "G", "H", "I"];

export function StructuredLearningGuide({
  entry,
  activeScenario,
  overrideTitle,
  overrideSummary,
  overrideLldResolution,
  onDrillToLld,
  chapterQuiz,
  chapterQuizAnswer,
  isChapterCompleted,
  onAnswerChapterQuiz,
  hideDefaultQuiz = false,
}: StructuredLearningGuideProps) {
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    E: false,
    F: false,
    G: activeScenario !== "nominal",
    H: false,
    I: false,
  });
  // Progressive disclosure: the A–I reference sections stay collapsed behind a
  // single toggle so the active step stays the focus of the panel.
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [localQuizSelection, setLocalQuizSelection] = useState<
    Record<string, string>
  >({});
  const learningDepth = useWorkspaceStore((s) => s.learningDepth);
  const setLearningDepth = useWorkspaceStore((s) => s.setLearningDepth);
  const [roleOverride, setRoleOverride] = useState<ComponentExplanationId | null>(null);
  const [showDecisions, setShowDecisions] = useState(false);

  useEffect(() => {
    setRoleOverride(null);
  }, [entry.primitiveType]);

  const effectiveExplanationId: ComponentExplanationId =
    roleOverride ?? entry.primitiveType;
  const deepExplanation = useMemo(
    () =>
      resolveDeepComponentExplanation({
        primitiveType: effectiveExplanationId,
      }),
    [effectiveExplanationId]
  );
  const relatedDecisions = useMemo(
    () => getDecisionsForComponent(effectiveExplanationId),
    [effectiveExplanationId]
  );

  useEffect(() => {
    if (activeScenario !== "nominal") {
      setOpenSections((prev) => (prev.G ? prev : { ...prev, G: true }));
    }
  }, [activeScenario]);

  const toggleSection = (letter: SectionLetter) => {
    setOpenSections((prev) => ({ ...prev, [letter]: !prev[letter] }));
  };

  const allExpanded = EXPANDABLE_SECTIONS.every((key) => openSections[key]);
  const toggleAllDeep = () => {
    const next = !allExpanded;
    setOpenSections({ E: next, F: next, G: next, H: next, I: next });
  };

  const localSelectedId = localQuizSelection[entry.knowledgeCheck.id];
  const localSelectedOpt = localSelectedId
    ? entry.knowledgeCheck.options.find((opt) => opt.id === localSelectedId)
    : undefined;

  return (
    <div
      data-testid="structured-learning-guide"
      className="atlas-datasheet space-y-2.5"
    >
      {/* Compact component summary + single disclosure toggle for A–I */}
      <div className="border border-[var(--rule)] bg-[var(--paper)]">
        <button
          type="button"
          data-testid="component-guide-toggle"
          aria-expanded={isGuideOpen}
          aria-controls="component-guide-sections"
          onClick={() => setIsGuideOpen((open) => !open)}
          className="flex w-full items-start justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--desk)]"
        >
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
                Component guide
              </span>
              <span className="border border-[var(--rule)] bg-[var(--desk)] px-1 py-px font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--ink-2)]">
                {entry.tierLabel}
              </span>
            </span>
            <span className="atlas-serif-title mt-0.5 block text-[18px] leading-tight text-[var(--ink)]">
              {overrideTitle ?? entry.title}
            </span>
            {!isGuideOpen && (
              <span className="mt-1 line-clamp-2 block text-[12px] leading-[1.45] text-[var(--ink-2)]">
                {overrideSummary ?? entry.whatIsThis}
              </span>
            )}
          </span>
          <span className="mt-0.5 shrink-0 border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ink-2)]">
            {isGuideOpen ? "Collapse ▲" : "Expand ▼"}
          </span>
        </button>
      </div>

      {overrideLldResolution?.available && onDrillToLld && (
        <button
          type="button"
          data-testid="guide-lld-drilldown-btn"
          onClick={onDrillToLld}
          className="flex w-full items-center justify-between border border-[var(--flow-sync)] bg-[#0f2547] px-2.5 py-1.5 text-left font-mono text-[11px] font-semibold text-[#7dc0ff] transition-colors hover:bg-[var(--flow-sync)] hover:text-white"
        >
          <span>Drill Down to Internal LLD: {overrideLldResolution.blueprint.title}</span>
          <span aria-hidden="true">→</span>
        </button>
      )}

      {isGuideOpen && (
        <div
          id="component-guide-sections"
          data-testid="component-guide-sections"
          className="space-y-2.5"
        >
        {/* Learning Depth Switcher (preserves selection & progress) */}
        <div className="space-y-1.5 border border-[var(--rule)] bg-[var(--desk)] p-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
              Learning Depth
            </span>
            <div
              role="group"
              aria-label="Learning Depth Level"
              data-testid="learning-depth-switcher"
              className="flex border border-[var(--rule)] bg-[var(--paper)] font-mono text-[11px]"
            >
              {(["beginner", "developer", "architect"] as const satisfies readonly LearningDepth[]).map(
                (depth) => {
                  const active = learningDepth === depth;
                  return (
                    <button
                      key={depth}
                      type="button"
                      data-testid={`learning-depth-${depth}`}
                      aria-pressed={active}
                      onClick={() => setLearningDepth(depth)}
                      className={`border-r border-[var(--rule-soft)] px-2 py-0.5 last:border-r-0 transition-colors ${
                        active
                          ? "bg-[var(--ink)] font-semibold text-[var(--paper)]"
                          : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {LEARNING_DEPTH_LABELS[depth].label}
                    </button>
                  );
                }
              )}
            </div>
          </div>

          {entry.primitiveType === "APIGateway" && (
            <div className="flex flex-wrap items-center gap-1 border-t border-[var(--rule-soft)] pt-1.5 font-mono text-[11px]">
              <span className="text-[var(--ink-3)]">Gateway roles:</span>
              {(["APIGateway", "Authentication", "RateLimiter"] as const).map((roleId) => (
                <button
                  key={roleId}
                  type="button"
                  data-testid={`gateway-role-${roleId}`}
                  aria-pressed={effectiveExplanationId === roleId}
                  onClick={() => setRoleOverride(roleId === "APIGateway" ? null : roleId)}
                  className={`border px-1.5 py-0.5 ${
                    effectiveExplanationId === roleId
                      ? "border-[var(--flow-sync)] bg-[#0f2547] font-semibold text-[#7dc0ff]"
                      : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)]"
                  }`}
                >
                  {roleId === "APIGateway"
                    ? "Gateway Core"
                    : roleId === "Authentication"
                      ? "Authentication"
                      : "Rate Limiter"}
                </button>
              ))}
            </div>
          )}

          {/* Depth-Adapted Brief */}
          <div data-testid={`learning-depth-content-${learningDepth}`} className="space-y-1.5 text-[12px] leading-[1.45]">
            {learningDepth === "beginner" && (
              <>
                <p className="font-medium text-[var(--ink)]">{deepExplanation.depths.beginner.summary}</p>
                <p className="border-l-2 border-[var(--flow-sync)] pl-2 text-[var(--ink-2)]">
                  <strong>Analogy:</strong> {deepExplanation.depths.beginner.analogy}
                </p>
                <p className="text-[var(--ink-2)]">
                  <strong>Example:</strong> {deepExplanation.depths.beginner.example}
                </p>
              </>
            )}
            {learningDepth === "developer" && (
              <>
                <p className="text-[var(--ink)]">{deepExplanation.depths.developer.internalProcessing}</p>
                <pre className="overflow-x-auto border border-[var(--rule)] bg-[var(--paper)] p-1.5 font-mono text-[11px] text-[#7dc0ff]">
                  {deepExplanation.depths.developer.apiOrEventExample}
                </pre>
                {deepExplanation.depths.developer.springBootExample && (
                  <pre className="overflow-x-auto border border-[var(--rule)] bg-[var(--paper)] p-1.5 font-mono text-[11px] text-[var(--ink-2)]">
                    {deepExplanation.depths.developer.springBootExample}
                  </pre>
                )}
                <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] text-[var(--ink-2)]">
                  {deepExplanation.depths.developer.implementationNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </>
            )}
            {learningDepth === "architect" && (
              <>
                <p className="font-medium text-[var(--ink)]">{deepExplanation.depths.architect.designRationale}</p>
                <dl className="grid gap-1 border border-[var(--rule)] bg-[var(--paper)] p-1.5 text-[11.5px]">
                  <div><dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Scalability</dt><dd className="text-[var(--ink-2)]">{deepExplanation.depths.architect.scalability}</dd></div>
                  <div><dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Consistency &amp; Availability</dt><dd className="text-[var(--ink-2)]">{deepExplanation.depths.architect.consistency} · {deepExplanation.depths.architect.availability}</dd></div>
                  <div><dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Security &amp; Cost</dt><dd className="text-[var(--ink-2)]">{deepExplanation.depths.architect.security} · {deepExplanation.depths.architect.cost}</dd></div>
                </dl>
                <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] text-[var(--ink-2)]">
                  {deepExplanation.depths.architect.tradeOffs.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={toggleAllDeep}
            className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
          >
            {allExpanded ? "Collapse E–I" : "Expand E–I"}
          </button>
        </div>

        {/* A. What is this? */}
        <div className="border-t border-[var(--rule)] pt-2">
          <div className="flex items-center gap-2">
            <span className="atlas-section-index">A</span>
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
              What is this?
            </span>
          </div>
          <p className="mt-1.5 text-[12.5px] leading-[1.45] text-[var(--ink)]">
            {overrideSummary ?? entry.whatIsThis}
          </p>
        </div>

        {/* B. Why do we need it? */}
        <div className="border-t border-[var(--rule-soft)] pt-2">
          <div className="flex items-center gap-2">
            <span className="atlas-section-index">B</span>
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
              Why do we need it?
            </span>
          </div>
          <p className="mt-1.5 text-[12.5px] leading-[1.45] text-[var(--ink-2)]">
            {entry.whyWeNeedIt}
          </p>
        </div>

        {/* C. How does it work? */}
        <div className="border-t border-[var(--rule-soft)] pt-2">
          <div className="flex items-center gap-2">
            <span className="atlas-section-index">C</span>
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
              How does it work?
            </span>
          </div>
          <ol className="mt-1.5 space-y-1">
            {entry.howItWorks.map((stepText, idx) => (
              <li
                key={`${entry.primitiveType}-how-${idx}`}
                className="flex items-start gap-2 text-[12px] leading-[1.4] text-[var(--ink-2)]"
              >
                <span className="mt-0.5 shrink-0 font-mono text-[11px] font-semibold tabular-nums text-[var(--ink)]">
                  0{idx + 1}
                </span>
                <span>{stepText}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* D. Request lifecycle */}
        <div className="border-t border-[var(--rule-soft)] pt-2">
          <div className="flex items-center gap-2">
            <span className="atlas-section-index">D</span>
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
              Request lifecycle
            </span>
          </div>
          <div className="mt-1.5 divide-y divide-[var(--rule-soft)] border border-[var(--rule)] bg-[var(--paper)]">
            {entry.requestLifecycle.map((stage) => {
              const phaseAccent =
                stage.phase === "incoming"
                  ? "text-[var(--flow-sync)]"
                  : stage.phase === "internal"
                    ? "text-[var(--ink)]"
                    : "text-[var(--flow-response)]";
              return (
                <div key={stage.label} className="px-2 py-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-medium text-[var(--ink)]">
                      {stage.label}
                    </span>
                    <span
                      className={`font-mono text-[11px] font-semibold uppercase tracking-wider ${phaseAccent}`}
                    >
                      {stage.phase}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] leading-[1.4] text-[var(--ink-2)]">
                    {stage.detail}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* E. Internal architecture */}
        <div className="border-t border-[var(--rule)] pt-1.5">
          <button
            type="button"
            aria-expanded={Boolean(openSections.E)}
            onClick={() => toggleSection("E")}
            className="flex w-full items-center justify-between gap-2 py-1 text-left"
          >
            <span className="flex items-center gap-2">
              <span className="atlas-section-index">E</span>
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
                Internal architecture
              </span>
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-3)]">
              {openSections.E ? "−" : "+"}
            </span>
          </button>
          {openSections.E && (
            <div className="mt-1.5 space-y-1.5 pb-1">
              <p className="text-[12px] leading-[1.45] text-[var(--ink-2)]">
                {entry.internalArchitecture.summary}
              </p>
              <ul className="divide-y divide-[var(--rule-soft)] border border-[var(--rule)] bg-[var(--paper)]">
                {entry.internalArchitecture.modules.map((mod) => (
                  <li key={mod.partId} className="px-2 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold text-[var(--ink)]">
                        {mod.name}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ink-3)]">
                        {mod.partId}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ink-2)]">{mod.role}</p>
                    {mod.lldModule && (
                      <p className="mt-0.5 font-mono text-[11px] text-[var(--flow-sync)]">
                        LLD: {mod.lldModule}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* F. Real-world example */}
        <div className="border-t border-[var(--rule-soft)] pt-1.5">
          <button
            type="button"
            aria-expanded={Boolean(openSections.F)}
            onClick={() => toggleSection("F")}
            className="flex w-full items-center justify-between gap-2 py-1 text-left"
          >
            <span className="flex items-center gap-2">
              <span className="atlas-section-index">F</span>
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
                Real-world example
              </span>
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-3)]">
              {openSections.F ? "−" : "+"}
            </span>
          </button>
          {openSections.F && (
            <div className="mt-1.5 space-y-1.5 pb-1">
              {entry.realWorldExamples.map((ex) => (
                <div
                  key={ex.system}
                  className="border border-[var(--rule)] bg-[var(--desk)] px-2.5 py-1.5"
                >
                  <div className="font-mono text-[11px] font-semibold text-[var(--ink)]">
                    {ex.system}
                  </div>
                  <p className="mt-0.5 text-[11.5px] leading-[1.4] text-[var(--ink-2)]">
                    {ex.context}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* G. Failure scenarios */}
        <div className="border-t border-[var(--rule-soft)] pt-1.5">
          <button
            type="button"
            aria-expanded={Boolean(openSections.G)}
            onClick={() => toggleSection("G")}
            className="flex w-full items-center justify-between gap-2 py-1 text-left"
          >
            <span className="flex items-center gap-2">
              <span className="atlas-section-index">G</span>
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
                Failure scenarios
              </span>
              {activeScenario !== "nominal" && (
                <span className="border border-[var(--flow-alert)] bg-[#2e2410] px-1 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#fcd34d]">
                  {activeScenario}
                </span>
              )}
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-3)]">
              {openSections.G ? "−" : "+"}
            </span>
          </button>
          {openSections.G && (
            <div className="mt-1.5 space-y-1.5 pb-1">
              {entry.failureScenarios.map((fail, idx) => {
                const matchesScenario =
                  activeScenario !== "nominal" &&
                  fail.scenarioTag === activeScenario;
                return (
                  <div
                    key={`${entry.primitiveType}-fail-${idx}`}
                    className={`border px-2.5 py-1.5 text-[11.5px] leading-[1.4] ${
                      matchesScenario
                        ? "border-[var(--flow-critical)] bg-[#34141c]"
                        : "border-[var(--rule)] bg-[var(--paper)]"
                    }`}
                  >
                    <div className="font-semibold text-[var(--ink)]">
                      Trigger: {fail.trigger}
                    </div>
                    <p className="mt-0.5 text-[var(--ink-2)]">
                      <strong className="font-medium text-[var(--ink)]">
                        Cascade:
                      </strong>{" "}
                      {fail.cascadeRisk}
                    </p>
                    <p className="mt-0.5 text-[var(--ink-2)]">
                      <strong className="font-medium text-[#6ee7b7]">
                        Mitigation:
                      </strong>{" "}
                      {fail.mitigation}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* H. Performance considerations */}
        <div className="border-t border-[var(--rule-soft)] pt-1.5">
          <button
            type="button"
            aria-expanded={Boolean(openSections.H)}
            onClick={() => toggleSection("H")}
            className="flex w-full items-center justify-between gap-2 py-1 text-left"
          >
            <span className="flex items-center gap-2">
              <span className="atlas-section-index">H</span>
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
                Performance considerations
              </span>
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-3)]">
              {openSections.H ? "−" : "+"}
            </span>
          </button>
          {openSections.H && (
            <div className="mt-1.5 space-y-1.5 pb-1 text-[11.5px]">
              <dl className="divide-y divide-[var(--rule-soft)] border border-[var(--rule)] bg-[var(--paper)]">
                <div className="px-2 py-1">
                  <dt className="font-mono text-[11px] uppercase text-[var(--ink-3)]">
                    Latency Profile
                  </dt>
                  <dd className="text-[var(--ink)]">
                    {entry.performanceConsiderations.latencyProfile}
                  </dd>
                </div>
                <div className="px-2 py-1">
                  <dt className="font-mono text-[11px] uppercase text-[var(--ink-3)]">
                    Throughput Driver
                  </dt>
                  <dd className="text-[var(--ink)]">
                    {entry.performanceConsiderations.throughputDriver}
                  </dd>
                </div>
                <div className="px-2 py-1">
                  <dt className="font-mono text-[11px] uppercase text-[var(--ink-3)]">
                    Primary Bottleneck
                  </dt>
                  <dd className="text-[var(--ink)]">
                    {entry.performanceConsiderations.primaryBottleneck}
                  </dd>
                </div>
              </dl>
              <ul className="list-disc space-y-0.5 pl-4 text-[var(--ink-2)]">
                {entry.performanceConsiderations.scalingKnobs.map((knob) => (
                  <li key={knob}>{knob}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* I. Interview perspective */}
        <div className="border-t border-[var(--rule-soft)] pt-1.5">
          <button
            type="button"
            aria-expanded={Boolean(openSections.I)}
            onClick={() => toggleSection("I")}
            className="flex w-full items-center justify-between gap-2 py-1 text-left"
          >
            <span className="flex items-center gap-2">
              <span className="atlas-section-index">I</span>
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
                Interview perspective
              </span>
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-3)]">
              {openSections.I ? "−" : "+"}
            </span>
          </button>
          {openSections.I && (
            <div className="mt-1.5 space-y-1.5 border-l-2 border-[var(--ink)] bg-[var(--desk)] px-2.5 py-2 text-[11.5px]">
              <p className="font-medium text-[var(--ink)]">
                “{entry.interviewPerspective.prompt}”
              </p>
              <ul className="list-disc space-y-0.5 pl-4 text-[var(--ink-2)]">
                {entry.interviewPerspective.tradeOffs.map((tradeOff) => (
                  <li key={tradeOff}>{tradeOff}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Component Boundaries: Receives / Produces / When to Use & Avoid / Production */}
        <div className="space-y-1.5 border-t border-[var(--rule-soft)] pt-2 text-[11.5px]">
          <div className="grid gap-1.5 sm:grid-cols-2">
            <div className="border border-[var(--rule)] bg-[var(--paper)] p-2">
              <div className="font-mono text-[10px] font-semibold uppercase text-[var(--ink-3)]">Receives</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-3.5 text-[var(--ink-2)]">
                {deepExplanation.receives.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
            <div className="border border-[var(--rule)] bg-[var(--paper)] p-2">
              <div className="font-mono text-[10px] font-semibold uppercase text-[var(--ink-3)]">Produces</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-3.5 text-[var(--ink-2)]">
                {deepExplanation.produces.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
            <div className="border border-[var(--rule)] bg-[var(--paper)] p-2">
              <div className="font-mono text-[10px] font-semibold uppercase text-[#6ee7b7]">When to Use</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-3.5 text-[var(--ink-2)]">
                {deepExplanation.whenToUse.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
            <div className="border border-[var(--rule)] bg-[var(--paper)] p-2">
              <div className="font-mono text-[10px] font-semibold uppercase text-[#fcd34d]">When to Avoid</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-3.5 text-[var(--ink-2)]">
                {deepExplanation.whenToAvoid.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="border border-[var(--rule)] bg-[var(--paper)] p-2">
            <div className="font-mono text-[10px] font-semibold uppercase text-[var(--ink-3)]">
              Alternatives &amp; Production Considerations
            </div>
            <ul className="mt-1 space-y-0.5 text-[var(--ink-2)]">
              {deepExplanation.alternatives.map((alt) => (
                <li key={alt.name}>
                  <strong className="text-[var(--ink)]">{alt.name}:</strong> {alt.tradeOff}
                </li>
              ))}
            </ul>
            <ul className="mt-1 list-disc space-y-0.5 border-t border-[var(--rule-soft)] pt-1 pl-4 text-[var(--ink-2)]">
              {deepExplanation.productionConsiderations.map((pc) => (
                <li key={pc}>{pc}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Architecture Decision Explanations ("Why this design?") */}
        {relatedDecisions.length > 0 && (
          <div className="border-t border-[var(--rule-soft)] pt-1.5">
            <button
              type="button"
              data-testid="toggle-architecture-decisions"
              aria-expanded={showDecisions}
              onClick={() => setShowDecisions((v) => !v)}
              className="flex w-full items-center justify-between gap-2 py-1 text-left"
            >
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[#7dc0ff]">
                Why This Design? ({relatedDecisions.length} Decisions)
              </span>
              <span className="font-mono text-[11px] text-[var(--ink-3)]">
                {showDecisions ? "−" : "+"}
              </span>
            </button>
            {showDecisions && (
              <div className="mt-1.5 space-y-2 pb-1">
                {relatedDecisions.map((dec) => (
                  <div
                    key={dec.id}
                    data-testid={`adr-card-${dec.id}`}
                    className="space-y-1 border border-[var(--rule)] bg-[var(--paper)] p-2 text-[11.5px]"
                  >
                    <div className="font-semibold text-[var(--ink)]">{dec.decision}</div>
                    <p className="text-[var(--ink-2)]">
                      <strong>Problem:</strong> {dec.problemSolved}
                    </p>
                    <p className="text-[#6ee7b7]">
                      <strong>Benefits:</strong> {dec.benefits.join(" · ")}
                    </p>
                    <p className="text-[#fcd34d]">
                      <strong>Drawbacks:</strong> {dec.drawbacks.join(" · ")}
                    </p>
                    <p className="text-[var(--ink-2)]">
                      <strong>When inappropriate:</strong> {dec.whenInappropriate}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        </div>
      )}

      {/* J. Knowledge check */}
      {chapterQuiz && onAnswerChapterQuiz ? (
        <div
          data-testid="lesson-knowledge-check"
          className="border-t-2 border-[var(--ink)] bg-[var(--desk)] p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="atlas-section-index">J</span>
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--flow-sync)]">
                Knowledge check
              </span>
            </div>
            {isChapterCompleted && (
              <span className="border border-[var(--flow-response)] bg-[#0b2a26] px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#6ee7b7]">
                ✓ Chapter Completed
              </span>
            )}
          </div>

          <p className="mt-1.5 text-[12px] font-medium text-[var(--ink)]">
            {chapterQuiz.question}
          </p>

          <div
            role="group"
            aria-label="Knowledge Check Options"
            className="mt-2 space-y-1"
          >
            {chapterQuiz.options.map((opt, optIdx) => {
              const isSelected = chapterQuizAnswer?.selectedOptionId === opt.id;
              const isCorrectOption = opt.id === chapterQuiz.correctOptionId;
              const optionBadge =
                opt.id.length <= 3
                  ? opt.id
                  : String.fromCharCode(65 + (optIdx % 26));
              let optionStyle =
                "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)] hover:text-[var(--ink)]";
              if (isSelected) {
                optionStyle = isCorrectOption
                  ? "border-[var(--flow-response)] bg-[#0b2a26] font-medium text-[#6ee7b7]"
                  : "border-[var(--flow-critical)] bg-[#34141c] font-medium text-[#ff8f9b]";
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  data-option-id={opt.id}
                  aria-pressed={isSelected}
                  onClick={() => onAnswerChapterQuiz(opt.id)}
                  className={`flex w-full items-start gap-2 border px-2 py-1.5 text-left text-[11.5px] transition-colors ${optionStyle}`}
                >
                  <span className="font-mono text-[11px] font-semibold uppercase">
                    {optionBadge}.
                  </span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {chapterQuizAnswer && (
            <div
              data-testid="knowledge-check-feedback"
              aria-live="polite"
              className={`mt-2 border px-2 py-1.5 text-[11.5px] leading-relaxed ${
                chapterQuizAnswer.isCorrect
                  ? "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]"
                  : "border-[var(--flow-alert)] bg-[#2e2410] text-[#fcd34d]"
              }`}
            >
              <div className="font-semibold">
                {
                  chapterQuiz.options.find(
                    (opt) => opt.id === chapterQuizAnswer.selectedOptionId
                  )?.feedback
                }
              </div>
              <p className="mt-1 text-[var(--ink-2)]">{chapterQuiz.explanation}</p>
            </div>
          )}
        </div>
      ) : !hideDefaultQuiz ? (
        <div
          data-testid="component-knowledge-check"
          className="border-t-2 border-[var(--ink)] bg-[var(--desk)] p-2.5"
        >
          <div className="flex items-center gap-2">
            <span className="atlas-section-index">J</span>
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--flow-sync)]">
              Knowledge check
            </span>
          </div>

          <p className="mt-1.5 text-[12px] font-medium text-[var(--ink)]">
            {entry.knowledgeCheck.question}
          </p>

          <div
            role="group"
            aria-label="Component Knowledge Check Options"
            className="mt-2 space-y-1"
          >
            {entry.knowledgeCheck.options.map((opt) => {
              const isSelected = localSelectedId === opt.id;
              const isCorrectOption =
                opt.id === entry.knowledgeCheck.correctOptionId;
              let optionStyle =
                "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)] hover:text-[var(--ink)]";
              if (isSelected) {
                optionStyle = isCorrectOption
                  ? "border-[var(--flow-response)] bg-[#0b2a26] font-medium text-[#6ee7b7]"
                  : "border-[var(--flow-critical)] bg-[#34141c] font-medium text-[#ff8f9b]";
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() =>
                    setLocalQuizSelection((prev) => ({
                      ...prev,
                      [entry.knowledgeCheck.id]: opt.id,
                    }))
                  }
                  className={`flex w-full items-start gap-2 border px-2 py-1.5 text-left text-[11.5px] transition-colors ${optionStyle}`}
                >
                  <span className="font-mono text-[11px] font-semibold uppercase">
                    {opt.id}.
                  </span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {localSelectedOpt && (
            <div
              aria-live="polite"
              className={`mt-2 border px-2 py-1.5 text-[11.5px] leading-relaxed ${
                localSelectedId === entry.knowledgeCheck.correctOptionId
                  ? "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]"
                  : "border-[var(--flow-alert)] bg-[#2e2410] text-[#fcd34d]"
              }`}
            >
              <div className="font-semibold">{localSelectedOpt.feedback}</div>
              <p className="mt-1 text-[var(--ink-2)]">
                {entry.knowledgeCheck.explanation}
              </p>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
