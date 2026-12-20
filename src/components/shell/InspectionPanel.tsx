"use client";

import React, { useMemo } from "react";
import { explainConnection } from "@/engine/lessons/architectureExplanations";
import { resolveLldBlueprintForHldComponent } from "@/engine/lld/lldCatalog";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import type { SimulationHealth } from "@/engine/simulation/simulationTypes";
import {
  type InspectedConnectionMeta,
  type InspectedPrimitiveMeta,
  type SelectionTarget,
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";

const HEALTH_BADGE_STYLES: Readonly<Record<SimulationHealth, string>> = {
  healthy: "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]",
  degraded: "border-[var(--flow-alert)] bg-[#2e2410] text-[#fcd34d]",
  offline: "border-[var(--flow-critical)] bg-[#34141c] text-[#ff8f9b]",
};

function encodeSelectionValue(target: SelectionTarget): string {
  if (!target) {
    return "";
  }
  return target.kind === "primitive"
    ? `primitive:${target.id}`
    : `connection:${target.id}`;
}

function decodeSelectionValue(value: string): SelectionTarget {
  if (value.startsWith("primitive:")) {
    return { kind: "primitive", id: value.slice("primitive:".length) };
  }
  if (value.startsWith("connection:")) {
    return { kind: "connection", id: value.slice("connection:".length) };
  }
  return null;
}

export function InspectionPanel() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  const explodeProgress = useWorkspaceStore((s) => s.explodeProgress);
  const xrayMode = useWorkspaceStore((s) => s.xrayMode);
  const scopedXrayPrimitiveId = useWorkspaceStore(
    (s) => s.scopedXrayPrimitiveId
  );
  const primitiveExplodeOverrides = useWorkspaceStore(
    (s) => s.primitiveExplodeOverrides
  );
  const selectedTarget = useWorkspaceStore((s) => s.selectedTarget);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);
  const labInterventions = useWorkspaceStore((s) => s.labInterventions);

  const setActiveSceneId = useWorkspaceStore((s) => s.setActiveSceneId);
  const setExplodeProgress = useWorkspaceStore((s) => s.setExplodeProgress);
  const setPrimitiveExplodeProgress = useWorkspaceStore(
    (s) => s.setPrimitiveExplodeProgress
  );
  const toggleXrayMode = useWorkspaceStore((s) => s.toggleXrayMode);
  const setScopedXrayPrimitiveId = useWorkspaceStore(
    (s) => s.setScopedXrayPrimitiveId
  );
  const setSelectedTarget = useWorkspaceStore((s) => s.setSelectedTarget);
  const requestCameraFocus = useWorkspaceStore((s) => s.requestCameraFocus);
  const enterLldForHldComponent = useWorkspaceStore(
    (s) => s.enterLldForHldComponent
  );

  const primitives = inspectionCatalog?.primitives ?? [];
  const connections = inspectionCatalog?.connections ?? [];
  const hasCatalogItems = primitives.length > 0 || connections.length > 0;

  const selectedPrimitive: InspectedPrimitiveMeta | null = useMemo(() => {
    if (selectedTarget?.kind !== "primitive") {
      return null;
    }
    return primitives.find((p) => p.id === selectedTarget.id) ?? null;
  }, [primitives, selectedTarget]);

  const selectedConnection: InspectedConnectionMeta | null = useMemo(() => {
    if (selectedTarget?.kind !== "connection") {
      return null;
    }
    return connections.find((c) => c.id === selectedTarget.id) ?? null;
  }, [connections, selectedTarget]);

  const connectionExplanation = useMemo(() => {
    if (!selectedConnection) return null;
    const srcPrim = primitives.find((p) => p.id === selectedConnection.sourcePrimitiveId);
    const dstPrim = primitives.find((p) => p.id === selectedConnection.targetPrimitiveId);
    return explainConnection({
      id: selectedConnection.id,
      label: selectedConnection.label,
      sourceLabel: srcPrim?.displayName ?? selectedConnection.sourcePrimitiveId,
      targetLabel: dstPrim?.displayName ?? selectedConnection.targetPrimitiveId,
      sourceType: srcPrim?.type,
      targetType: dstPrim?.type,
      portType: selectedConnection.portType,
      routingStyle: selectedConnection.routingStyle,
    });
  }, [selectedConnection, primitives]);

  const connectedLinks = useMemo(() => {
    if (!selectedPrimitive) {
      return [];
    }
    return connections.filter(
      (conn) =>
        conn.sourcePrimitiveId === selectedPrimitive.id ||
        conn.targetPrimitiveId === selectedPrimitive.id
    );
  }, [connections, selectedPrimitive]);

  const simFrame = useMemo(
    () =>
      selectSceneSimulationFrame(
        activeSceneId,
        currentTimeMs,
        activeScenario,
        labInterventions
      ),
    [activeSceneId, currentTimeMs, activeScenario, labInterventions]
  );

  const selectedNodeTelemetry = useMemo(() => {
    if (!selectedPrimitive?.simulationNodeId) {
      return null;
    }
    return simFrame.nodes[selectedPrimitive.simulationNodeId] ?? null;
  }, [selectedPrimitive, simFrame.nodes]);

  // A node picked in the 2D schematic on a scene without an inspection
  // catalog entry (e.g. demo-server-rack) still gets a live telemetry readout.
  const fallbackNodeTelemetry = useMemo(() => {
    if (selectedPrimitive || selectedTarget?.kind !== "primitive") {
      return null;
    }
    return simFrame.nodes[selectedTarget.id] ?? null;
  }, [selectedPrimitive, selectedTarget, simFrame.nodes]);

  const explodePct = Math.round(explodeProgress * 100);
  const selectedInternalPart = useMemo(() => {
    if (
      !selectedPrimitive ||
      selectedTarget?.kind !== "primitive" ||
      !selectedTarget.internalPartId
    ) {
      return null;
    }
    return (
      selectedPrimitive.internalParts.find(
        (part) => part.partId === selectedTarget.internalPartId
      ) ?? null
    );
  }, [selectedPrimitive, selectedTarget]);

  const isLldActive =
    lldNavigation !== null &&
    getLldNavigationCurrent(lldNavigation).level === "lld";

  const isLessonHldLevel =
    (isInteractiveLessonSceneId(activeSceneId) ||
      activeSceneId === "demo-distributed-web-platform") &&
    !isLldActive;

  const lldDrilldownResolution = useMemo(() => {
    if (!selectedPrimitive || !isLessonHldLevel) {
      return null;
    }
    return resolveLldBlueprintForHldComponent(
      selectedPrimitive.id,
      selectedPrimitive.type
    );
  }, [selectedPrimitive, isLessonHldLevel]);

  const selectValue = useMemo(() => {
    if (selectedPrimitive) {
      return encodeSelectionValue({
        kind: "primitive",
        id: selectedPrimitive.id,
      });
    }
    if (selectedConnection) {
      return encodeSelectionValue({
        kind: "connection",
        id: selectedConnection.id,
      });
    }
    return "";
  }, [selectedConnection, selectedPrimitive]);

  const inputPorts = useMemo(
    () =>
      selectedPrimitive
        ? selectedPrimitive.ports.filter((p) => p.direction === "input")
        : [],
    [selectedPrimitive]
  );

  const outputAndBidirPorts = useMemo(
    () =>
      selectedPrimitive
        ? selectedPrimitive.ports.filter((p) => p.direction !== "input")
        : [],
    [selectedPrimitive]
  );

  const primitiveExplodePct = selectedPrimitive
    ? Math.round(
        (primitiveExplodeOverrides[selectedPrimitive.id] ?? explodeProgress) *
          100
      )
    : 0;
  const isScopedXray =
    selectedPrimitive !== null &&
    scopedXrayPrimitiveId === selectedPrimitive.id;

  return (
    <section
      data-testid="inspection-panel"
      data-inspected-id={selectedTarget?.id ?? ""}
      data-inspected-kind={selectedTarget?.kind ?? ""}
      aria-label="Blueprint Component Inspection"
      className="border-b border-[var(--rule)] bg-[var(--paper)] p-3.5"
    >
      <div className="atlas-datasheet flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="atlas-section-index">B</span>
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ink-2)]">
            3D Inspection &amp; Cutaway
          </span>
        </div>
        <span className="border border-[var(--rule)] bg-[var(--desk)] px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[var(--ink)]">
          {hasCatalogItems
            ? `${primitives.length}P · ${connections.length}L`
            : "STATIC"}
        </span>
      </div>

      {/* Assembly Explode Progress Slider & X-Ray Mode Switch */}
      <div className="mt-2.5 space-y-2 border border-[var(--rule)] bg-[var(--desk)] p-2.5">
        <div>
          <div className="flex items-center justify-between font-mono text-[11px]">
            <label
              htmlFor="assembly-explode-slider"
              className="text-[var(--ink-2)]"
            >
              Explode Progress
            </label>
            <span className="font-semibold tabular-nums text-[var(--ink)]">
              {explodePct}%
            </span>
          </div>
          <input
            id="assembly-explode-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={explodePct}
            aria-label="Assembly Explode Progress"
            onChange={(e) =>
              setExplodeProgress(Number(e.target.value) / 100)
            }
            className="mt-1.5 h-1.5 w-full cursor-pointer accent-[var(--flow-sync)]"
          />
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--rule-soft)] pt-2">
          <span className="font-mono text-[11px] text-[var(--ink-2)]">
            Shell Cutaway
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={xrayMode}
            data-testid="inspection-xray-toggle"
            onClick={toggleXrayMode}
            className={`border px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
              xrayMode
                ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)] hover:text-[var(--ink)]"
            }`}
          >
            X-Ray Mode
          </button>
        </div>
      </div>

      {/* Component / Connection Quick-Select */}
      {hasCatalogItems ? (
        <div className="mt-2.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="inspect-target-select"
              className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]"
            >
              Pick or Select Target
            </label>
            {selectedTarget && (
              <button
                type="button"
                onClick={() => setSelectedTarget(null)}
                className="font-mono text-[11px] text-[#7dc0ff] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
          <select
            id="inspect-target-select"
            aria-label="Select Component or Connection"
            value={selectValue}
            onChange={(e) =>
              setSelectedTarget(decodeSelectionValue(e.target.value))
            }
            className="mt-1 h-8 w-full border border-[var(--rule)] bg-[var(--paper)] px-2 font-mono text-[11px] text-[var(--ink)] focus:border-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
          >
            <option value="">— Click 3D object or choose target —</option>
            {primitives.length > 0 && (
              <optgroup label="Components (Primitives)">
                {primitives.map((prim) => (
                  <option key={prim.id} value={`primitive:${prim.id}`}>
                    {prim.displayName} ({prim.type})
                  </option>
                ))}
              </optgroup>
            )}
            {connections.length > 0 && (
              <optgroup label="Conduit Links">
                {connections.map((conn) => (
                  <option key={conn.id} value={`connection:${conn.id}`}>
                    {conn.label ?? conn.id} ({conn.sourcePrimitiveId} →{" "}
                    {conn.targetPrimitiveId})
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          {/* Compact Tier Quick-Select Chips for Primitives */}
          {!selectedPrimitive && !selectedConnection && (
            <div className="mt-2 flex flex-wrap gap-1">
              {primitives.slice(0, 6).map((prim) => (
                <button
                  key={prim.id}
                  type="button"
                  onClick={() =>
                    setSelectedTarget({ kind: "primitive", id: prim.id })
                  }
                  className="border border-[var(--rule)] bg-[var(--desk)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-2)] hover:border-[var(--ink)] hover:bg-[var(--paper)] hover:text-[var(--ink)]"
                >
                  {prim.displayName}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-2.5 border border-[var(--rule)] bg-[var(--desk)] p-2.5 text-xs text-[var(--ink-2)]">
          <p className="leading-relaxed">
            Switch to the modular{" "}
            <strong className="font-semibold text-[var(--ink)]">
              Distributed Web Platform
            </strong>{" "}
            blueprint to inspect 16 interactive primitives, internal cores, and
            21 validated port conduits.
          </p>
          <button
            type="button"
            onClick={() => setActiveSceneId("demo-distributed-web-platform")}
            className="mt-2 border border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--ink)] hover:text-white"
          >
            Load Distributed Web Platform
          </button>
        </div>
      )}

      {fallbackNodeTelemetry && (
        <div
          data-testid="inspected-simulation-node"
          className="mt-2.5 space-y-1.5 border border-[var(--ink)] bg-[var(--desk)]/60 p-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-mono text-[11px] uppercase tracking-wider text-[#7dc0ff]">
                Simulation node · {fallbackNodeTelemetry.role}
              </div>
              <h3 className="truncate text-sm font-semibold text-[var(--ink)]">
                {fallbackNodeTelemetry.label}
              </h3>
            </div>
            <span
              className={`shrink-0 border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                HEALTH_BADGE_STYLES[fallbackNodeTelemetry.metrics.health]
              }`}
            >
              {fallbackNodeTelemetry.metrics.health}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
            <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
              <dt className="text-[var(--ink-3)]">Queue Depth</dt>
              <dd className="font-semibold tabular-nums text-[var(--ink)]">
                {fallbackNodeTelemetry.metrics.queueDepth} /{" "}
                {fallbackNodeTelemetry.metrics.maxQueueCapacity}
              </dd>
            </div>
            <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
              <dt className="text-[var(--ink-3)]">Active / Util</dt>
              <dd className="font-semibold tabular-nums text-[var(--ink)]">
                {fallbackNodeTelemetry.metrics.activeCount} ·{" "}
                {(fallbackNodeTelemetry.metrics.utilization * 100).toFixed(0)}%
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Selected Primitive Readout */}
      {selectedPrimitive && (
        <div
          data-testid="inspected-primitive-details"
          className="mt-2.5 space-y-2.5 border border-[var(--ink)] bg-[var(--desk)]/60 p-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-mono text-[11px] uppercase tracking-wider text-[#7dc0ff]">
                {selectedPrimitive.category} · {selectedPrimitive.type}
              </div>
              <h3 className="truncate text-sm font-semibold text-[var(--ink)]">
                {selectedPrimitive.displayName}
              </h3>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label="Focus Component Camera"
                onClick={() =>
                  requestCameraFocus("focus-component", selectedPrimitive.id)
                }
                className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
              >
                Focus Camera
              </button>
              {selectedNodeTelemetry && (
                <span
                  className={`shrink-0 border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                    HEALTH_BADGE_STYLES[selectedNodeTelemetry.metrics.health]
                  }`}
                >
                  {selectedNodeTelemetry.metrics.health}
                </span>
              )}
            </div>
          </div>

          {selectedInternalPart && (
            <div className="border border-[var(--flow-sync)] bg-[#0f2547] px-2 py-1 font-mono text-[11px] text-[#7dc0ff]">
              Picked Part: <strong>{selectedInternalPart.label}</strong> (
              {selectedInternalPart.role})
            </div>
          )}

          {lldDrilldownResolution &&
            (lldDrilldownResolution.available ? (
              <button
                type="button"
                data-testid="lld-drilldown-button"
                onClick={() =>
                  enterLldForHldComponent(
                    selectedPrimitive.id,
                    selectedPrimitive.type
                  )
                }
                className="w-full border border-[var(--flow-sync)] bg-[#0f2547] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#7dc0ff] transition-colors hover:bg-[var(--flow-sync)] hover:text-white"
              >
                Explore LLD: {lldDrilldownResolution.blueprint.title}
              </button>
            ) : (
              <div
                data-testid="lld-unavailable-inline"
                title={lldDrilldownResolution.message}
                className="border border-dashed border-[var(--rule)] bg-[var(--paper)] px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-[var(--ink-3)]"
              >
                LLD blueprint not available for this component
              </div>
            ))}

          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
            {selectedPrimitive.architecturalPurpose}
          </p>

          {selectedPrimitive.domainTags.length > 0 && (
            <div className="border-t border-[var(--rule-soft)] pt-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Important Concepts
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {selectedPrimitive.domainTags.map((tag) => (
                  <span
                    key={tag}
                    className="border border-[var(--rule)] bg-[var(--paper)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-2)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          {selectedPrimitive.hasInternalAssembly &&
            selectedPrimitive.internalSummary && (
              <div className="border-t border-[var(--rule-soft)] pt-2">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                  Internal Assembly
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
                  {selectedPrimitive.internalSummary}
                </p>
              </div>
            )}

          {selectedPrimitive.scalingNotes && (
            <div className="border-t border-[var(--rule-soft)] pt-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Scaling Notes
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
                {selectedPrimitive.scalingNotes}
              </p>
            </div>
          )}

          {/* Individual Explode & Isolate X-Ray (only when internal assembly exists) */}
          {selectedPrimitive.hasInternalAssembly && (
            <div className="space-y-2 border-t border-[var(--rule-soft)] pt-2">
              <div>
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <label
                    htmlFor="component-explode-slider"
                    className="text-[var(--ink-2)]"
                  >
                    Component Explode
                  </label>
                  <span className="font-semibold tabular-nums text-[var(--ink)]">
                    {primitiveExplodePct}%
                  </span>
                </div>
                <input
                  id="component-explode-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={primitiveExplodePct}
                  aria-label="Component Explode Progress"
                  onChange={(e) =>
                    setPrimitiveExplodeProgress(
                      selectedPrimitive.id,
                      Number(e.target.value) / 100
                    )
                  }
                  className="mt-1 h-1.5 w-full cursor-pointer accent-[var(--flow-sync)]"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-[var(--ink-2)]">
                  Scoped Cutaway
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isScopedXray}
                  data-testid="isolate-xray-toggle"
                  onClick={() =>
                    setScopedXrayPrimitiveId(
                      isScopedXray ? null : selectedPrimitive.id
                    )
                  }
                  className={`border px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                    isScopedXray
                      ? "border-[var(--flow-sync)] bg-[var(--flow-sync)] text-white"
                      : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--ink)]"
                  }`}
                >
                  Isolate X-Ray
                </button>
              </div>
            </div>
          )}

          {/* Live Simulation Metrics */}
          {selectedNodeTelemetry && (
            <div className="border-t border-[var(--rule-soft)] pt-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Live Node Telemetry
              </div>
              <dl className="mt-1.5 grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
                  <dt className="text-[var(--ink-3)]">Queue Depth</dt>
                  <dd className="font-semibold tabular-nums text-[var(--ink)]">
                    {selectedNodeTelemetry.metrics.queueDepth} /{" "}
                    {selectedNodeTelemetry.metrics.maxQueueCapacity}
                  </dd>
                </div>
                <div className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
                  <dt className="text-[var(--ink-3)]">Active / Util</dt>
                  <dd className="font-semibold tabular-nums text-[var(--ink)]">
                    {selectedNodeTelemetry.metrics.activeCount} ·{" "}
                    {(selectedNodeTelemetry.metrics.utilization * 100).toFixed(
                      0
                    )}
                    %
                  </dd>
                </div>
                <div className="col-span-2 flex justify-between border border-[var(--rule)] bg-[var(--paper)] px-2 py-1">
                  <dt className="text-[var(--ink-3)]">Processing Latency</dt>
                  <dd className="font-semibold tabular-nums text-[var(--ink)]">
                    {selectedNodeTelemetry.metrics.processingLatencyMs.toFixed(
                      1
                    )}{" "}
                    ms
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {/* Ports List: Separated into Inputs vs Outputs / Bidir */}
          {selectedPrimitive.ports.length > 0 && (
            <div className="space-y-2 border-t border-[var(--rule-soft)] pt-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Ports ({selectedPrimitive.ports.length})
              </div>
              {inputPorts.length > 0 && (
                <div>
                  <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                    Inputs ({inputPorts.length})
                  </div>
                  <ul className="mt-1 space-y-1 font-mono text-[11px]">
                    {inputPorts.map((port) => (
                      <li
                        key={port.id}
                        className="flex items-center justify-between gap-2 border border-[var(--rule)] bg-[var(--paper)] px-2 py-1 text-[var(--ink-2)]"
                      >
                        <span className="truncate font-medium text-[var(--ink)]">
                          {port.id}
                        </span>
                        <span className="shrink-0 text-[var(--ink-3)]">
                          {port.portType} · {port.direction} · cap{" "}
                          {port.capacity}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {outputAndBidirPorts.length > 0 && (
                <div>
                  <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                    Outputs / Bidir ({outputAndBidirPorts.length})
                  </div>
                  <ul className="mt-1 space-y-1 font-mono text-[11px]">
                    {outputAndBidirPorts.map((port) => (
                      <li
                        key={port.id}
                        className="flex items-center justify-between gap-2 border border-[var(--rule)] bg-[var(--paper)] px-2 py-1 text-[var(--ink-2)]"
                      >
                        <span className="truncate font-medium text-[var(--ink)]">
                          {port.id}
                        </span>
                        <span className="shrink-0 text-[var(--ink-3)]">
                          {port.portType} · {port.direction} · cap{" "}
                          {port.capacity}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Connected Links */}
          {connectedLinks.length > 0 && (
            <div className="border-t border-[var(--rule-soft)] pt-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                Connected Links ({connectedLinks.length})
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {connectedLinks.map((conn) => (
                  <button
                    key={conn.id}
                    type="button"
                    onClick={() =>
                      setSelectedTarget({ kind: "connection", id: conn.id })
                    }
                    className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
                  >
                    {conn.label ?? conn.id}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Selected Connection Readout */}
      {selectedConnection && (
        <div
          data-testid="inspected-connection-details"
          className="mt-2.5 space-y-2.5 border border-[var(--ink)] bg-[var(--desk)]/60 p-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-[#7dc0ff]">
                Conduit · {selectedConnection.portType}
              </div>
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                {selectedConnection.label ?? selectedConnection.id}
              </h3>
              <p className="font-mono text-[11px] text-[var(--ink-3)]">
                ID: {selectedConnection.id}
              </p>
            </div>
            <button
              type="button"
              aria-label="Focus Path Camera"
              onClick={() =>
                requestCameraFocus("focus-connection", selectedConnection.id)
              }
              className="shrink-0 border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] hover:border-[var(--flow-sync)] hover:text-[#7dc0ff]"
            >
              Focus Path
            </button>
          </div>

          <dl className="space-y-1.5 border-t border-[var(--rule-soft)] pt-2 font-mono text-[11px]">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <dt className="shrink-0 text-[var(--ink-3)]">Route</dt>
              <dd className="min-w-0 break-all text-right font-medium text-[var(--ink)]">
                {selectedConnection.sourcePrimitiveId}.
                {selectedConnection.sourcePortId} →{" "}
                {selectedConnection.targetPrimitiveId}.
                {selectedConnection.targetPortId}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--ink-3)]">Port Type</dt>
              <dd className="uppercase text-[var(--ink)]">
                {selectedConnection.portType}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--ink-3)]">Routing Style</dt>
              <dd className="uppercase text-[var(--ink)]">
                {selectedConnection.routingStyle}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-1.5 border-t border-[var(--rule-soft)] pt-2">
            <button
              type="button"
              onClick={() =>
                setSelectedTarget({
                  kind: "primitive",
                  id: selectedConnection.sourcePrimitiveId,
                })
              }
              className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink)] hover:border-[var(--flow-sync)]"
            >
              Source: {selectedConnection.sourcePrimitiveId}
            </button>
            <button
              type="button"
              onClick={() =>
                setSelectedTarget({
                  kind: "primitive",
                  id: selectedConnection.targetPrimitiveId,
                })
              }
              className="border border-[var(--rule)] bg-[var(--paper)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink)] hover:border-[var(--flow-sync)]"
            >
              Target: {selectedConnection.targetPrimitiveId}
            </button>
          </div>

          {connectionExplanation && (
            <div
              data-testid="connection-deep-explanation"
              className="space-y-1.5 border-t border-[var(--rule-soft)] pt-2 text-[11.5px] leading-relaxed"
            >
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7dc0ff]">
                Interaction &amp; Link Semantics
              </div>
              <p className="text-[var(--ink)]">{connectionExplanation.whyExists}</p>
              <dl className="space-y-1 border border-[var(--rule)] bg-[var(--paper)] p-2">
                <div>
                  <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Protocol &amp; Style</dt>
                  <dd className="text-[var(--ink-2)]">{connectionExplanation.protocolAndStyle}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Data Exchanged</dt>
                  <dd className="text-[var(--ink-2)]">{connectionExplanation.dataExchanged}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Sync / Async Behavior</dt>
                  <dd className="text-[var(--ink-2)]">{connectionExplanation.syncOrAsync}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Timeout &amp; Retry</dt>
                  <dd className="text-[var(--ink-2)]">{connectionExplanation.timeoutAndRetry}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Failure Propagation</dt>
                  <dd className="text-[#fcd34d]">{connectionExplanation.failurePropagation}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase text-[var(--ink-3)]">Security</dt>
                  <dd className="text-[var(--ink-2)]">{connectionExplanation.securityImplications}</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
