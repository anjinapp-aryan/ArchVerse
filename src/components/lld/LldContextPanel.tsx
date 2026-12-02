"use client";

import React, { useMemo } from "react";
import {
  getLldBlueprint,
  getLldConnectionsForComponent,
  getLldDependenciesForComponent,
  getLldInternalComponent,
  getLldInternalConnection,
} from "@/engine/lld/lldCatalog";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import { projectLldSimulation } from "@/engine/lld/simulation/lldSimulationProjection";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

function MetaList({
  title,
  items,
}: {
  readonly title: string;
  readonly items: readonly string[];
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <div>
      <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {title}
      </div>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-slate-700">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Contextual LLD inspector shown in place of the Phase 5 lesson player while
 * the explicit navigation state is inside an LLD blueprint.
 *
 * All numeric stage/metric readouts come from `projectLldSimulation` over the
 * real Phase 3 simulation frame; nothing is fabricated per internal component.
 */
export function LldContextPanel() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  const lldKnowledgeCheckAnswers = useWorkspaceStore(
    (s) => s.lldKnowledgeCheckAnswers
  );
  const answerLldKnowledgeCheck = useWorkspaceStore(
    (s) => s.answerLldKnowledgeCheck
  );
  const lldHighlightDependencies = useWorkspaceStore(
    (s) => s.lldHighlightDependencies
  );
  const toggleLldHighlightDependencies = useWorkspaceStore(
    (s) => s.toggleLldHighlightDependencies
  );
  const setSelectedTarget = useWorkspaceStore((s) => s.setSelectedTarget);
  const requestCameraFocus = useWorkspaceStore((s) => s.requestCameraFocus);
  const enterNestedLld = useWorkspaceStore((s) => s.enterNestedLld);

  const current = lldNavigation
    ? getLldNavigationCurrent(lldNavigation)
    : null;
  const blueprint = current?.blueprintId
    ? getLldBlueprint(current.blueprintId)
    : undefined;
  const selectedTarget = current?.selectedTarget ?? null;

  const selectedComponent = useMemo(() => {
    if (!blueprint || selectedTarget?.kind !== "primitive") {
      return undefined;
    }
    return getLldInternalComponent(blueprint.id, selectedTarget.id);
  }, [blueprint, selectedTarget]);

  const selectedConnection = useMemo(() => {
    if (!blueprint || selectedTarget?.kind !== "connection") {
      return undefined;
    }
    return getLldInternalConnection(blueprint.id, selectedTarget.id);
  }, [blueprint, selectedTarget]);

  const hldNodeId = blueprint
    ? current?.hldComponentId ??
      blueprint.simulationMapping.hldNodeIds[0] ??
      blueprint.id
    : null;

  const simulationFrame = useMemo(
    () =>
      selectSceneSimulationFrame(
        current?.sceneId ?? activeSceneId,
        currentTimeMs,
        activeScenario
      ),
    [current?.sceneId, activeSceneId, currentTimeMs, activeScenario]
  );

  const projection = useMemo(() => {
    if (!blueprint || !hldNodeId) {
      return null;
    }
    return projectLldSimulation({
      blueprint,
      frame: simulationFrame,
      hldNodeId,
    });
  }, [blueprint, hldNodeId, simulationFrame]);

  const activeStageIdSet = useMemo(
    () => new Set(projection?.activeStageIds ?? []),
    [projection]
  );

  if (!current || !blueprint) {
    return null;
  }

  const activeStage = projection?.activeStageId
    ? blueprint.processingStages.find(
        (stage) => stage.id === projection.activeStageId
      )
    : undefined;

  return (
    <div data-testid="lld-context-panel" className="space-y-3">
      {/* Blueprint identity & learning framing */}
      <div className="border border-slate-300 bg-slate-50/70 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-800">
            LLD · Level {blueprint.hierarchyLevel}
          </span>
          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
            {blueprint.id}
          </span>
        </div>

        <h2 className="mt-1.5 text-sm font-semibold text-slate-950">
          {blueprint.title}
        </h2>
        <p className="font-mono text-[10px] text-slate-500">
          {blueprint.subtitle}
        </p>

        <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
          {blueprint.responsibility}
        </p>

        <div className="mt-2 border-l-2 border-blue-600 bg-blue-50/60 px-2 py-1.5">
          <div className="font-mono text-[9px] font-semibold uppercase tracking-wider text-blue-800">
            Conceptual Distinction
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-700">
            {blueprint.conceptualDistinctionNote}
          </p>
        </div>

        <div className="mt-2">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Learning Objectives
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-slate-700">
            {blueprint.learningObjectives.map((objective) => (
              <li key={objective}>{objective}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Simulation-derived stage activation & verbatim mapped metrics */}
      <div className="border border-slate-200 bg-white p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-600">
            Active Processing Stage
          </span>
          <span className="border border-violet-700 bg-violet-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-violet-800">
            Derived from simulation events
          </span>
        </div>
        <p
          data-testid="lld-active-stage"
          className="mt-1 text-xs font-medium text-slate-900"
        >
          {activeStage
            ? `${activeStage.order}. ${activeStage.name}`
            : "No stage active at this lesson time"}
        </p>
        {projection && (
          <p className="mt-1 font-mono text-[10px] leading-relaxed text-slate-500">
            {projection.note}
          </p>
        )}

        <div className="mt-2 border-t border-slate-200 pt-2">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-600">
              Simulated HLD Node Metrics
            </span>
            <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-600">
              Verbatim · {projection?.hldNodeId ?? hldNodeId}
            </span>
          </div>

          {projection?.simulatedMetricsAvailable && projection.nodeMetrics ? (
            <dl className="mt-1.5 grid grid-cols-2 gap-1.5 font-mono text-[10px]">
              <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                <dt className="text-slate-500">Active / Util</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {projection.nodeMetrics.activeCount} ·{" "}
                  {(projection.nodeMetrics.utilization * 100).toFixed(0)}%
                </dd>
              </div>
              <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                <dt className="text-slate-500">Queue Depth</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {projection.nodeMetrics.queueDepth} /{" "}
                  {projection.nodeMetrics.maxQueueCapacity}
                </dd>
              </div>
              <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                <dt className="text-slate-500">Latency</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {projection.nodeMetrics.processingLatencyMs.toFixed(1)} ms
                </dd>
              </div>
              <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                <dt className="text-slate-500">Errors / Health</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {projection.nodeMetrics.errorCount} ·{" "}
                  {projection.nodeMetrics.health}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-1 font-mono text-[10px] leading-relaxed text-slate-500">
              No simulated node metrics are mapped for this blueprint at the
              current lesson time. Stage activation above remains derived from
              real simulation events.
            </p>
          )}
        </div>
      </div>

      {/* Ordered processing stages */}
      <div className="border border-slate-200 bg-white p-2.5">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Processing Stages ({blueprint.processingStages.length})
        </div>
        <ol className="mt-1.5 space-y-1">
          {blueprint.processingStages.map((stage) => {
            const isActive =
              activeStageIdSet.has(stage.id) ||
              projection?.activeStageId === stage.id;
            return (
              <li
                key={stage.id}
                data-testid={`lld-stage-${stage.id}`}
                data-active={isActive ? "true" : "false"}
                className={`border px-2 py-1 ${
                  isActive
                    ? "border-blue-700 bg-blue-50"
                    : "border-slate-200 bg-slate-50/50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-900">
                    <span className="mr-1 font-mono text-[10px] tabular-nums text-slate-500">
                      {String(stage.order).padStart(2, "0")}
                    </span>
                    {stage.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {isActive && (
                      <span className="border border-blue-800 bg-blue-700 px-1 py-0.5 font-mono text-[8px] font-semibold uppercase text-white">
                        Active
                      </span>
                    )}
                    <span className="font-mono text-[9px] uppercase text-slate-500">
                      {stage.stageKind}
                    </span>
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] leading-relaxed text-slate-600">
                  {stage.description}
                </p>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Selection detail */}
      {selectedComponent ? (
        <div
          data-testid="lld-selected-component"
          className="space-y-2 border border-slate-300 bg-slate-50/60 p-2.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-blue-700">
                <span>
                  {selectedComponent.role} · {selectedComponent.classification}
                </span>
                {selectedComponent.optional && (
                  <span className="border border-amber-600 bg-amber-50 px-1 py-0.5 text-[8px] font-semibold text-amber-800">
                    Optional
                  </span>
                )}
              </div>
              <h3 className="truncate text-sm font-semibold text-slate-950">
                {selectedComponent.name}
              </h3>
              <p className="font-mono text-[10px] text-slate-500">
                Parent: {current.parentTitle ?? current.title}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1">
              <button
                type="button"
                data-testid="lld-focus-selected"
                onClick={() =>
                  requestCameraFocus("focus-component", selectedComponent.id)
                }
                className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-slate-800 transition-colors hover:border-blue-700 hover:text-blue-800"
              >
                Focus Component
              </button>
              <button
                type="button"
                data-testid="lld-highlight-dependencies"
                aria-pressed={lldHighlightDependencies}
                onClick={toggleLldHighlightDependencies}
                className={`border px-2 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                  lldHighlightDependencies
                    ? "border-blue-700 bg-blue-700 text-white"
                    : "border-slate-300 bg-white text-slate-800 hover:border-blue-700 hover:text-blue-800"
                }`}
              >
                Highlight Dependencies
              </button>
              {selectedComponent.childBlueprintId && (
                <button
                  type="button"
                  data-testid="lld-enter-nested"
                  onClick={() => enterNestedLld(selectedComponent.id)}
                  className="border border-blue-700 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-800 transition-colors hover:bg-blue-700 hover:text-white"
                >
                  Open Nested LLD
                </button>
              )}
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-700">
            {selectedComponent.responsibility}
          </p>

          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Why It Exists
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-700">
              {selectedComponent.whyItExists}
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <MetaList title="Inputs" items={selectedComponent.inputs} />
            <MetaList title="Outputs" items={selectedComponent.outputs} />
            <MetaList
              title="Dependencies"
              items={selectedComponent.dependencies}
            />
            <MetaList
              title="Related Concepts"
              items={selectedComponent.relatedConcepts}
            />
          </div>

          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Processing Behavior
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-700">
              {selectedComponent.processingBehavior}
            </p>
          </div>

          <MetaList
            title="Failure Conditions"
            items={selectedComponent.failureConditions}
          />

          {selectedComponent.configuredNote && (
            <div className="border border-slate-200 bg-white px-2 py-1 font-mono text-[10px] leading-relaxed text-slate-600">
              {selectedComponent.configuredNote}
            </div>
          )}

          {/* Direct links & structural dependencies for selected internal component */}
          {(() => {
            const linkedConns = getLldConnectionsForComponent(
              blueprint.id,
              selectedComponent.id
            );
            const componentDeps = getLldDependenciesForComponent(
              blueprint.id,
              selectedComponent.id
            );
            if (linkedConns.length === 0 && componentDeps.length === 0) {
              return null;
            }
            return (
              <div className="space-y-1.5 border-t border-slate-200 pt-2">
                {linkedConns.length > 0 && (
                  <div>
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Connected Internal Flows ({linkedConns.length})
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {linkedConns.map((conn) => (
                        <button
                          key={conn.id}
                          type="button"
                          onClick={() =>
                            setSelectedTarget({
                              kind: "connection",
                              id: conn.id,
                            })
                          }
                          className="border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-700 hover:text-blue-800"
                        >
                          {conn.label} ({conn.kind})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {componentDeps.length > 0 && (
                  <div>
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Architectural Dependencies ({componentDeps.length})
                    </div>
                    <ul className="mt-1 space-y-1 font-mono text-[10px] text-slate-600">
                      {componentDeps.map((dep) => (
                        <li
                          key={dep.id}
                          className="border border-slate-200 bg-white px-2 py-1"
                        >
                          <span className="font-semibold text-slate-900">
                            {dep.fromComponentId} → {dep.toComponentId}
                          </span>{" "}
                          <span className="uppercase text-blue-700">
                            [{dep.kind}]
                          </span>
                          <div className="mt-0.5 font-sans text-[11px] text-slate-600">
                            {dep.description}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      ) : selectedConnection ? (
        <div
          data-testid="lld-selected-connection"
          className="space-y-2 border border-slate-300 bg-slate-50/60 p-2.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-mono text-[10px] uppercase tracking-wider text-blue-700">
                {selectedConnection.kind} · {selectedConnection.direction}
              </div>
              <h3 className="truncate text-sm font-semibold text-slate-950">
                {selectedConnection.label}
              </h3>
            </div>
            <button
              type="button"
              data-testid="lld-focus-selected"
              onClick={() =>
                requestCameraFocus("focus-connection", selectedConnection.id)
              }
              className="shrink-0 border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-slate-800 transition-colors hover:border-blue-700 hover:text-blue-800"
            >
              Focus Connection
            </button>
          </div>

          <p className="text-xs leading-relaxed text-slate-700">
            {selectedConnection.semantics}
          </p>

          <dl className="space-y-1 border-t border-slate-200 pt-2 font-mono text-[10px]">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Source</dt>
              <dd className="truncate text-right font-medium text-slate-900">
                {selectedConnection.sourceComponentId}.
                {selectedConnection.sourcePortId}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Target</dt>
              <dd className="truncate text-right font-medium text-slate-900">
                {selectedConnection.targetComponentId}.
                {selectedConnection.targetPortId}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Kind / Direction</dt>
              <dd className="text-right uppercase text-slate-900">
                {selectedConnection.kind} · {selectedConnection.direction}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Routing</dt>
              <dd className="text-right uppercase text-slate-900">
                {selectedConnection.routingStyle}
              </dd>
            </div>
          </dl>
        </div>
      ) : (
        <div className="border border-dashed border-slate-300 bg-slate-50/60 p-2.5">
          <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
            No Internal Component Selected
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Select an internal component or connection in the LLD viewport (or
            pick one below) to inspect its responsibility, inputs, outputs, and
            failure conditions.
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {blueprint.internalComponents.map((comp) => (
              <button
                key={comp.id}
                type="button"
                data-testid={`lld-pick-component-${comp.id}`}
                onClick={() =>
                  setSelectedTarget({ kind: "primitive", id: comp.id })
                }
                className="border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-800 transition-colors hover:border-blue-700 hover:text-blue-800"
              >
                {comp.shortLabel ?? comp.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Interfaces & structural dependencies overview */}
      {(blueprint.interfaces.length > 0 || blueprint.dependencies.length > 0) && (
        <div className="border border-slate-200 bg-white p-2.5">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Interfaces &amp; Dependencies
          </div>
          {blueprint.interfaces.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {blueprint.interfaces.map((iface) => (
                <li
                  key={iface.id}
                  className="border border-slate-200 bg-slate-50/60 px-2 py-1 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="font-semibold text-slate-900">
                      {iface.name}
                    </span>
                    <span className="uppercase text-slate-500">
                      {iface.kind}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    {iface.contractSummary}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Blueprint knowledge checks */}
      {blueprint.knowledgeChecks.length > 0 && (
        <div className="space-y-2">
          {blueprint.knowledgeChecks.map((quiz) => {
            const answer =
              lldKnowledgeCheckAnswers[`${blueprint.id}:${quiz.id}`];
            return (
              <div
                key={quiz.id}
                data-testid={`lld-quiz-${quiz.id}`}
                className="border border-slate-300 bg-slate-50/70 p-2.5"
              >
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-800">
                  LLD Knowledge Check
                </div>
                <p className="mt-1 text-xs font-medium text-slate-900">
                  {quiz.question}
                </p>

                <div
                  role="radiogroup"
                  aria-label={quiz.question}
                  className="mt-2 space-y-1"
                >
                  {quiz.options.map((option) => {
                    const isSelected =
                      answer?.selectedOptionId === option.id;
                    return (
                      <label
                        key={option.id}
                        className={`flex cursor-pointer items-start gap-2 border px-2 py-1.5 text-[11px] transition-colors ${
                          isSelected
                            ? answer.isCorrect
                              ? "border-emerald-700 bg-emerald-50 font-medium text-emerald-950"
                              : "border-red-700 bg-red-50 font-medium text-red-950"
                            : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                        }`}
                      >
                        <input
                          type="radio"
                          name={`lld-quiz-${quiz.id}`}
                          value={option.id}
                          checked={isSelected}
                          data-option-id={option.id}
                          onChange={() =>
                            answerLldKnowledgeCheck(
                              blueprint.id,
                              quiz.id,
                              option.id
                            )
                          }
                          className="mt-0.5 h-3 w-3 shrink-0 accent-blue-700"
                        />
                        <span>{option.label}</span>
                      </label>
                    );
                  })}
                </div>

                {answer && (
                  <div
                    data-testid={`lld-quiz-feedback-${quiz.id}`}
                    aria-live="polite"
                    className={`mt-2 border px-2 py-1.5 text-[11px] leading-relaxed ${
                      answer.isCorrect
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                        : "border-amber-300 bg-amber-50 text-amber-900"
                    }`}
                  >
                    <div className="font-semibold">
                      {quiz.options.find(
                        (option) => option.id === answer.selectedOptionId
                      )?.feedback ?? (answer.isCorrect ? "Correct." : "Try again.")}
                    </div>
                    <p className="mt-1 text-slate-700">{quiz.explanation}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
