"use client";

import React, { useMemo } from "react";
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
  healthy: "border-emerald-700 bg-emerald-50 text-emerald-800",
  degraded: "border-amber-700 bg-amber-50 text-amber-800",
  offline: "border-red-700 bg-red-50 text-red-800",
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
      selectSceneSimulationFrame(activeSceneId, currentTimeMs, activeScenario),
    [activeSceneId, currentTimeMs, activeScenario]
  );

  const selectedNodeTelemetry = useMemo(() => {
    if (!selectedPrimitive?.simulationNodeId) {
      return null;
    }
    return simFrame.nodes[selectedPrimitive.simulationNodeId] ?? null;
  }, [selectedPrimitive, simFrame.nodes]);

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
      aria-label="Blueprint Component Inspection"
      className="border-b border-slate-300 bg-white p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-600">
          3D Inspection &amp; Cutaway
        </span>
        <span className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
          {hasCatalogItems
            ? `${primitives.length}P · ${connections.length}L`
            : "STATIC"}
        </span>
      </div>

      {/* Assembly Explode Progress Slider & X-Ray Mode Switch */}
      <div className="mt-3 space-y-2.5 border border-slate-200 bg-slate-50/70 p-2.5">
        <div>
          <div className="flex items-center justify-between font-mono text-[11px]">
            <label
              htmlFor="assembly-explode-slider"
              className="text-slate-700"
            >
              Explode Progress
            </label>
            <span className="font-semibold tabular-nums text-slate-900">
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
            className="mt-1.5 h-1.5 w-full cursor-pointer accent-blue-700"
          />
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-2">
          <span className="font-mono text-[11px] text-slate-700">
            Shell Cutaway
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={xrayMode}
            data-testid="inspection-xray-toggle"
            onClick={toggleXrayMode}
            className={`border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
              xrayMode
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
            }`}
          >
            X-Ray Mode
          </button>
        </div>
      </div>

      {/* Component / Connection Quick-Select */}
      {hasCatalogItems ? (
        <div className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="inspect-target-select"
              className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-500"
            >
              Pick or Select Target
            </label>
            {selectedTarget && (
              <button
                type="button"
                onClick={() => setSelectedTarget(null)}
                className="font-mono text-[10px] text-blue-700 hover:underline"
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
            className="mt-1.5 h-8 w-full border border-slate-300 bg-white px-2 font-mono text-xs text-slate-800 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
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
                  className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-slate-400 hover:bg-white"
                >
                  {prim.displayName}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600">
          <p className="leading-relaxed">
            Switch to the modular{" "}
            <strong className="font-semibold text-slate-800">
              Distributed Web Platform
            </strong>{" "}
            blueprint to inspect 16 interactive primitives, internal cores, and
            21 validated port conduits.
          </p>
          <button
            type="button"
            onClick={() => setActiveSceneId("demo-distributed-web-platform")}
            className="mt-2 border border-slate-900 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-slate-900 hover:bg-slate-900 hover:text-white"
          >
            Load Distributed Web Platform
          </button>
        </div>
      )}

      {/* Selected Primitive Readout */}
      {selectedPrimitive && (
        <div
          data-testid="inspected-primitive-details"
          className="mt-3 space-y-3 border border-slate-300 bg-slate-50/50 p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-mono text-[10px] uppercase tracking-wider text-blue-700">
                {selectedPrimitive.category} · {selectedPrimitive.type}
              </div>
              <h3 className="truncate text-sm font-semibold text-slate-950">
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
                className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-slate-800 hover:border-blue-700 hover:text-blue-800"
              >
                Focus Camera
              </button>
              {selectedNodeTelemetry && (
                <span
                  className={`shrink-0 border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                    HEALTH_BADGE_STYLES[selectedNodeTelemetry.metrics.health]
                  }`}
                >
                  {selectedNodeTelemetry.metrics.health}
                </span>
              )}
            </div>
          </div>

          {selectedInternalPart && (
            <div className="border border-blue-200 bg-blue-50 px-2 py-1 font-mono text-[10px] text-blue-900">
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
                className="w-full border border-blue-700 bg-blue-50 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-blue-800 transition-colors hover:bg-blue-700 hover:text-white"
              >
                Explore LLD: {lldDrilldownResolution.blueprint.title}
              </button>
            ) : (
              <div
                data-testid="lld-unavailable-inline"
                title={lldDrilldownResolution.message}
                className="border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-slate-500"
              >
                LLD blueprint not available for this component
              </div>
            ))}

          <p className="text-xs leading-relaxed text-slate-700">
            {selectedPrimitive.architecturalPurpose}
          </p>

          {selectedPrimitive.domainTags.length > 0 && (
            <div className="border-t border-slate-200 pt-2">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Important Concepts
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {selectedPrimitive.domainTags.map((tag) => (
                  <span
                    key={tag}
                    className="border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          {selectedPrimitive.hasInternalAssembly &&
            selectedPrimitive.internalSummary && (
              <div className="border-t border-slate-200 pt-2">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Internal Assembly
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  {selectedPrimitive.internalSummary}
                </p>
              </div>
            )}

          {selectedPrimitive.scalingNotes && (
            <div className="border-t border-slate-200 pt-2">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Scaling Notes
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-700">
                {selectedPrimitive.scalingNotes}
              </p>
            </div>
          )}

          {/* Individual Explode & Isolate X-Ray (only when internal assembly exists) */}
          {selectedPrimitive.hasInternalAssembly && (
            <div className="space-y-2 border-t border-slate-200 pt-2">
              <div>
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <label
                    htmlFor="component-explode-slider"
                    className="text-slate-700"
                  >
                    Component Explode
                  </label>
                  <span className="font-semibold tabular-nums text-slate-900">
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
                  className="mt-1 h-1.5 w-full cursor-pointer accent-blue-700"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-700">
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
                  className={`border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                    isScopedXray
                      ? "border-blue-800 bg-blue-700 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                  }`}
                >
                  Isolate X-Ray
                </button>
              </div>
            </div>
          )}

          {/* Live Simulation Metrics */}
          {selectedNodeTelemetry && (
            <div className="border-t border-slate-200 pt-2">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Live Node Telemetry
              </div>
              <dl className="mt-1.5 grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                <div className="border border-slate-200 bg-white px-2 py-1">
                  <dt className="text-slate-500">Queue Depth</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">
                    {selectedNodeTelemetry.metrics.queueDepth} /{" "}
                    {selectedNodeTelemetry.metrics.maxQueueCapacity}
                  </dd>
                </div>
                <div className="border border-slate-200 bg-white px-2 py-1">
                  <dt className="text-slate-500">Active / Util</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">
                    {selectedNodeTelemetry.metrics.activeCount} ·{" "}
                    {(selectedNodeTelemetry.metrics.utilization * 100).toFixed(
                      0
                    )}
                    %
                  </dd>
                </div>
                <div className="col-span-2 flex justify-between border border-slate-200 bg-white px-2 py-1">
                  <dt className="text-slate-500">Processing Latency</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">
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
            <div className="space-y-2 border-t border-slate-200 pt-2">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Ports ({selectedPrimitive.ports.length})
              </div>
              {inputPorts.length > 0 && (
                <div>
                  <div className="font-mono text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                    Inputs ({inputPorts.length})
                  </div>
                  <ul className="mt-1 space-y-1 font-mono text-[10px]">
                    {inputPorts.map((port) => (
                      <li
                        key={port.id}
                        className="flex items-center justify-between gap-2 border border-slate-200 bg-white px-2 py-1 text-slate-700"
                      >
                        <span className="truncate font-medium text-slate-900">
                          {port.id}
                        </span>
                        <span className="shrink-0 text-slate-500">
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
                  <div className="font-mono text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                    Outputs / Bidir ({outputAndBidirPorts.length})
                  </div>
                  <ul className="mt-1 space-y-1 font-mono text-[10px]">
                    {outputAndBidirPorts.map((port) => (
                      <li
                        key={port.id}
                        className="flex items-center justify-between gap-2 border border-slate-200 bg-white px-2 py-1 text-slate-700"
                      >
                        <span className="truncate font-medium text-slate-900">
                          {port.id}
                        </span>
                        <span className="shrink-0 text-slate-500">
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
            <div className="border-t border-slate-200 pt-2">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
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
                    className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-800 hover:border-blue-700 hover:text-blue-800"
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
          className="mt-3 space-y-2.5 border border-slate-300 bg-slate-50/50 p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-blue-700">
                Conduit · {selectedConnection.portType}
              </div>
              <h3 className="text-sm font-semibold text-slate-950">
                {selectedConnection.label ?? selectedConnection.id}
              </h3>
              <p className="font-mono text-[10px] text-slate-500">
                ID: {selectedConnection.id}
              </p>
            </div>
            <button
              type="button"
              aria-label="Focus Path Camera"
              onClick={() =>
                requestCameraFocus("focus-connection", selectedConnection.id)
              }
              className="shrink-0 border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-slate-800 hover:border-blue-700 hover:text-blue-800"
            >
              Focus Path
            </button>
          </div>

          <dl className="space-y-1.5 border-t border-slate-200 pt-2 font-mono text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Route</dt>
              <dd className="text-right font-medium text-slate-900">
                {selectedConnection.sourcePrimitiveId}.
                {selectedConnection.sourcePortId} →{" "}
                {selectedConnection.targetPrimitiveId}.
                {selectedConnection.targetPortId}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Port Type</dt>
              <dd className="uppercase text-slate-900">
                {selectedConnection.portType}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Routing Style</dt>
              <dd className="uppercase text-slate-900">
                {selectedConnection.routingStyle}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-1.5 border-t border-slate-200 pt-2">
            <button
              type="button"
              onClick={() =>
                setSelectedTarget({
                  kind: "primitive",
                  id: selectedConnection.sourcePrimitiveId,
                })
              }
              className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-800 hover:border-blue-700"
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
              className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-800 hover:border-blue-700"
            >
              Target: {selectedConnection.targetPrimitiveId}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
