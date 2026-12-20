"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { resolveComponentLearningEntry } from "@/engine/lessons";
import {
  getConceptualCodeForBlueprint,
  getRelatedBlueprintsForLld,
  getRelatedChallengesForLld,
  getLldBlueprint,
  getLldConnectionsForComponent,
  getLldDependenciesForComponent,
  getLldInternalComponent,
  getLldInternalConnection,
} from "@/engine/lld";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import { projectLldSimulation } from "@/engine/lld/simulation/lldSimulationProjection";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";
import { StructuredLearningGuide } from "../shell/StructuredLearningGuide";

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
      <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
        {title}
      </div>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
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
  const labInterventions = useWorkspaceStore((s) => s.labInterventions);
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
  const enterLldByBlueprintId = useWorkspaceStore((s) => s.enterLldByBlueprintId);
  const [showCodeExample, setShowCodeExample] = useState(false);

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
        activeScenario,
        labInterventions
      ),
    [
      current?.sceneId,
      activeSceneId,
      currentTimeMs,
      activeScenario,
      labInterventions,
    ]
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

  const learningEntry = useMemo(
    () =>
      resolveComponentLearningEntry({
        lldBlueprintId: blueprint?.id,
        componentId: hldNodeId ?? undefined,
      }),
    [blueprint?.id, hldNodeId]
  );

  const codeExamples = useMemo(
    () => (blueprint ? getConceptualCodeForBlueprint(blueprint.id) : []),
    [blueprint]
  );
  const relatedBlueprints = useMemo(
    () => (blueprint ? getRelatedBlueprintsForLld(blueprint.id) : []),
    [blueprint]
  );
  const relatedChallenges = useMemo(
    () => (blueprint ? getRelatedChallengesForLld(blueprint.id) : []),
    [blueprint]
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
      <div className="border border-[var(--rule)] bg-[var(--desk)] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="border border-[var(--flow-sync)] bg-[#0f2547] px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
            LLD · Level {blueprint.hierarchyLevel}
          </span>
          <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--ink-3)]">
            {blueprint.id}
          </span>
        </div>

        <h2 className="atlas-serif-title mt-1.5 text-[22px] leading-tight text-[var(--ink)]">
          {blueprint.title}
        </h2>
        <p className="font-mono text-[11px] text-[var(--ink-3)]">
          {blueprint.subtitle}
        </p>

        <p className="mt-1.5 text-[12.5px] leading-[1.45] text-[var(--ink-2)]">
          {blueprint.responsibility}
        </p>

        <div className="mt-2 border-l-2 border-[var(--flow-sync)] bg-[#0f2547]/70 px-2 py-1.5">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
            Conceptual Distinction
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
            {blueprint.conceptualDistinctionNote}
          </p>
        </div>

        <div className="mt-2">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
            Learning Objectives
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
            {blueprint.learningObjectives.map((objective) => (
              <li key={objective}>{objective}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Simulation-derived stage activation & verbatim mapped metrics */}
      <div className="border border-[var(--rule)] bg-[var(--paper)] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-2)]">
            Active Processing Stage
          </span>
          <span className="border border-[var(--flow-async)] bg-[#231a45] px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#c4b5fd]">
            Derived from simulation events
          </span>
        </div>
        <p
          data-testid="lld-active-stage"
          className="mt-1 text-xs font-semibold text-[var(--ink)]"
        >
          {activeStage
            ? `${activeStage.order}. ${activeStage.name}`
            : "No stage active at this lesson time"}
        </p>
        {projection && (
          <p className="mt-1 font-mono text-[11px] leading-relaxed text-[var(--ink-3)]">
            {projection.note}
          </p>
        )}

        <div className="mt-2 border-t border-[var(--rule-soft)] pt-2">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-2)]">
              Simulated HLD Node Metrics
            </span>
            <span className="border border-[var(--rule)] bg-[var(--desk)] px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-[var(--ink-2)]">
              Verbatim · {projection?.hldNodeId ?? hldNodeId}
            </span>
          </div>

          {projection?.simulatedMetricsAvailable && projection.nodeMetrics ? (
            <dl className="mt-1.5 grid grid-cols-2 gap-1.5 font-mono text-[11px]">
              <div className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">Active / Util</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {projection.nodeMetrics.activeCount} ·{" "}
                  {(projection.nodeMetrics.utilization * 100).toFixed(0)}%
                </dd>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">Queue Depth</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {projection.nodeMetrics.queueDepth} /{" "}
                  {projection.nodeMetrics.maxQueueCapacity}
                </dd>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">Latency</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {projection.nodeMetrics.processingLatencyMs.toFixed(1)} ms
                </dd>
              </div>
              <div className="border border-[var(--rule)] bg-[var(--desk)] px-2 py-1">
                <dt className="text-[var(--ink-3)]">Errors / Health</dt>
                <dd className="font-semibold tabular-nums text-[var(--ink)]">
                  {projection.nodeMetrics.errorCount} ·{" "}
                  {projection.nodeMetrics.health}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-1 font-mono text-[11px] leading-relaxed text-[var(--ink-3)]">
              No simulated node metrics are mapped for this blueprint at the
              current lesson time. Stage activation above remains derived from
              real simulation events.
            </p>
          )}
        </div>
      </div>

      {/* Ordered processing stages */}
      <div className="border border-[var(--rule)] bg-[var(--paper)] p-2.5">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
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
                    ? "border-[var(--flow-sync)] bg-[#0f2547]"
                    : "border-[var(--rule-soft)] bg-[var(--desk)]/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--ink)]">
                    <span className="mr-1 font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
                      {String(stage.order).padStart(2, "0")}
                    </span>
                    {stage.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {isActive && (
                      <span className="border border-[#7dc0ff] bg-[var(--flow-sync)] px-1 py-0.5 font-mono text-[11px] font-semibold uppercase text-white">
                        Active
                      </span>
                    )}
                    <span className="font-mono text-[11px] uppercase text-[var(--ink-3)]">
                      {stage.stageKind}
                    </span>
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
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
          className="space-y-2 border border-[var(--ink)] bg-[var(--desk)] p-2.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-[#7dc0ff]">
                <span>
                  {selectedComponent.role} · {selectedComponent.classification}
                </span>
                {selectedComponent.optional && (
                  <span className="border border-[var(--flow-alert)] bg-[#2e2410] px-1 py-0.5 text-[11px] font-semibold text-[#fcd34d]">
                    Optional
                  </span>
                )}
              </div>
              <h3 className="truncate text-sm font-semibold text-[var(--ink)]">
                {selectedComponent.name}
              </h3>
              <p className="font-mono text-[11px] text-[var(--ink-3)]">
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
                className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] transition-colors hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
              >
                Focus Component
              </button>
              <button
                type="button"
                data-testid="lld-highlight-dependencies"
                aria-pressed={lldHighlightDependencies}
                onClick={toggleLldHighlightDependencies}
                className={`border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  lldHighlightDependencies
                    ? "border-[var(--flow-sync)] bg-[var(--flow-sync)] text-white"
                    : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
                }`}
              >
                Highlight Dependencies
              </button>
              {selectedComponent.childBlueprintId && (
                <button
                  type="button"
                  data-testid="lld-enter-nested"
                  onClick={() => enterNestedLld(selectedComponent.id)}
                  className="border border-[var(--flow-sync)] bg-[#0f2547] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#7dc0ff] transition-colors hover:bg-[var(--flow-sync)] hover:text-white"
                >
                  Open Nested LLD
                </button>
              )}
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
            {selectedComponent.responsibility}
          </p>

          <div>
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
              Why It Exists
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-2)]">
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
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
              Processing Behavior
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-2)]">
              {selectedComponent.processingBehavior}
            </p>
          </div>

          <MetaList
            title="Failure Conditions"
            items={selectedComponent.failureConditions}
          />

          {selectedComponent.configuredNote && (
            <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1 font-mono text-[11px] leading-relaxed text-[var(--ink-2)]">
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
              <div className="space-y-1.5 border-t border-[var(--rule)] pt-2">
                {linkedConns.length > 0 && (
                  <div>
                    <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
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
                          className="border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
                        >
                          {conn.label} ({conn.kind})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {componentDeps.length > 0 && (
                  <div>
                    <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                      Architectural Dependencies ({componentDeps.length})
                    </div>
                    <ul className="mt-1 space-y-1 font-mono text-[11px] text-[var(--ink-2)]">
                      {componentDeps.map((dep) => (
                        <li
                          key={dep.id}
                          className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1"
                        >
                          <span className="font-semibold text-[var(--ink)]">
                            {dep.fromComponentId} → {dep.toComponentId}
                          </span>{" "}
                          <span className="uppercase text-[#7dc0ff]">
                            [{dep.kind}]
                          </span>
                          <div className="mt-0.5 font-sans text-[11px] text-[var(--ink-2)]">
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
          className="space-y-2 border border-[var(--ink)] bg-[var(--desk)] p-2.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-mono text-[11px] uppercase tracking-wider text-[#7dc0ff]">
                {selectedConnection.kind} · {selectedConnection.direction}
              </div>
              <h3 className="truncate text-sm font-semibold text-[var(--ink)]">
                {selectedConnection.label}
              </h3>
            </div>
            <button
              type="button"
              data-testid="lld-focus-selected"
              onClick={() =>
                requestCameraFocus("focus-connection", selectedConnection.id)
              }
              className="shrink-0 border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] transition-colors hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
            >
              Focus Connection
            </button>
          </div>

          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
            {selectedConnection.semantics}
          </p>

          <dl className="space-y-1 border-t border-[var(--rule)] pt-2 font-mono text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--ink-3)]">Source</dt>
              <dd className="truncate text-right font-medium text-[var(--ink)]">
                {selectedConnection.sourceComponentId}.
                {selectedConnection.sourcePortId}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--ink-3)]">Target</dt>
              <dd className="truncate text-right font-medium text-[var(--ink)]">
                {selectedConnection.targetComponentId}.
                {selectedConnection.targetPortId}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--ink-3)]">Kind / Direction</dt>
              <dd className="text-right uppercase text-[var(--ink)]">
                {selectedConnection.kind} · {selectedConnection.direction}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--ink-3)]">Routing</dt>
              <dd className="text-right uppercase text-[var(--ink)]">
                {selectedConnection.routingStyle}
              </dd>
            </div>
          </dl>
        </div>
      ) : (
        <div className="border border-dashed border-[var(--rule)] bg-[var(--desk)]/60 p-2.5">
          <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--ink-3)]">
            No Internal Component Selected
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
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
                className="border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink)] transition-colors hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
              >
                {comp.shortLabel ?? comp.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Interfaces & structural dependencies overview */}
      {(blueprint.interfaces.length > 0 || blueprint.dependencies.length > 0) && (
        <div className="border border-[var(--rule)] bg-[var(--paper)] p-2.5">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
            Interfaces &amp; Dependencies
          </div>
          {blueprint.interfaces.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {blueprint.interfaces.map((iface) => (
                <li
                  key={iface.id}
                  className="border border-[var(--rule-soft)] bg-[var(--desk)]/60 px-2 py-1 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="font-semibold text-[var(--ink)]">
                      {iface.name}
                    </span>
                    <span className="uppercase text-[var(--ink-3)]">
                      {iface.kind}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--ink-2)]">
                    {iface.contractSummary}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Synchronized A–I Component Learning Atlas Context (HLD->LLD continuity) */}
      <StructuredLearningGuide
        entry={learningEntry}
        activeScenario={activeScenario}
        overrideTitle={blueprint.title}
        overrideSummary={blueprint.responsibility}
        hideDefaultQuiz
      />

      {/* Architecture-to-Code Understanding (Conceptual Implementation Examples) */}
      {codeExamples.length > 0 && (
        <div className="border border-[var(--rule)] bg-[var(--paper)]">
          <button
            type="button"
            data-testid="lld-code-example-toggle"
            aria-expanded={showCodeExample}
            onClick={() => setShowCodeExample((v) => !v)}
            className="flex w-full items-center justify-between px-2.5 py-2 text-left font-mono text-[11px] font-semibold text-[#7dc0ff] hover:bg-[var(--desk)]"
          >
            <span>Conceptual Code &amp; Execution ({codeExamples.length})</span>
            <span>{showCodeExample ? "▲" : "▼"}</span>
          </button>
          {showCodeExample && (
            <div data-testid="lld-code-example-body" className="space-y-2.5 border-t border-[var(--rule)] p-2.5">
              {codeExamples.map((ex) => (
                <div key={ex.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-[var(--ink)]">{ex.title}</span>
                    <span className="border border-[var(--rule)] bg-[var(--desk)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--ink-3)]">
                      {ex.patternTag}
                    </span>
                  </div>
                  <p className="border-l-2 border-[var(--flow-alert)] bg-[#2e2410] px-2 py-1 font-mono text-[10.5px] text-[#fcd34d]">
                    {ex.disclaimer}
                  </p>
                  <p className="text-[11.5px] text-[var(--ink-2)]">{ex.summary}</p>
                  <pre className="overflow-x-auto border border-[var(--rule)] bg-[var(--desk)] p-2 font-mono text-[11px] leading-relaxed text-[var(--ink)]">
                    {ex.code}
                  </pre>
                  <ul className="space-y-0.5 font-mono text-[10.5px] text-[var(--ink-3)]">
                    {ex.executionOrderNotes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Related LLD Blueprints & Challenge Cross-Links */}
      {(relatedBlueprints.length > 0 || relatedChallenges.length > 0) && (
        <div
          data-testid="lld-cross-links"
          className="space-y-2 border border-[var(--rule)] bg-[var(--desk)] p-2.5"
        >
          {relatedBlueprints.length > 0 && (
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Related LLD Blueprints
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {relatedBlueprints.map((bpId) => {
                  const targetBp = getLldBlueprint(bpId);
                  if (!targetBp) return null;
                  return (
                    <button
                      key={bpId}
                      type="button"
                      data-testid={`lld-jump-${bpId}`}
                      onClick={() => enterLldByBlueprintId(bpId)}
                      className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
                    >
                      {targetBp.title} →
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {relatedChallenges.length > 0 && (
            <div className="border-t border-[var(--rule-soft)] pt-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Apply in Guided Challenge
              </div>
              <div className="mt-1 space-y-1">
                {relatedChallenges.map((ch) => (
                  <div key={ch.challengeId} className="text-[11.5px]">
                    <Link
                      href={`/challenges/${ch.challengeId}`}
                      data-testid={`lld-challenge-link-${ch.challengeId}`}
                      className="font-mono font-semibold text-[#7dc0ff] hover:underline"
                    >
                      {ch.title} →
                    </Link>{" "}
                    <span className="text-[var(--ink-2)]">— {ch.reason}</span>
                  </div>
                ))}
              </div>
            </div>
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
                className="border border-[var(--rule)] bg-[var(--desk)] p-2.5"
              >
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
                  LLD Knowledge Check
                </div>
                <p className="mt-1 text-xs font-medium text-[var(--ink)]">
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
                              ? "border-[var(--flow-response)] bg-[#0b2a26] font-medium text-[#6ee7b7]"
                              : "border-[var(--flow-critical)] bg-[#34141c] font-medium text-[#ff8f9b]"
                            : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)]"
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
                          className="mt-0.5 h-3 w-3 shrink-0 accent-[var(--flow-sync)]"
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
                        ? "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]"
                        : "border-[var(--flow-alert)] bg-[#2e2410] text-[#fcd34d]"
                    }`}
                  >
                    <div className="font-semibold">
                      {quiz.options.find(
                        (option) => option.id === answer.selectedOptionId
                      )?.feedback ?? (answer.isCorrect ? "Correct." : "Try again.")}
                    </div>
                    <p className="mt-1 text-[var(--ink-2)]">{quiz.explanation}</p>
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
