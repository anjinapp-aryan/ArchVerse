"use client";

import React, { useCallback, useMemo } from "react";
import { Schematic2DViewport } from "@/components/viewport/Schematic2DViewport";
import {
  getSceneSchematicLayout,
  simulationFrameToSchematic,
} from "@/engine/schematic/schematicAdapter";
import {
  IDENTITY_SCHEMATIC_ID_MAPPING,
  buildSchematicIdMapping,
  schematicEdgeIdForSelection,
  schematicNodeIdForSelection,
  selectionFromSchematicEdgeId,
  selectionFromSchematicNodeId,
} from "@/engine/schematic/schematicSelection";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

/** Below this width the schematic scrolls horizontally instead of shrinking. */
const SCHEMATIC_MIN_WIDTH_PX = 640;

/**
 * 2D schematic for the main workspace. Same deterministic frame (incl. learner
 * interventions) and the same store-owned `selectedTarget` as the 3D viewport,
 * so selection and inspection survive switching between 2D and 3D.
 */
export function WorkspaceSchematicView() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const currentTimeMs = useWorkspaceStore((s) => s.currentTimeMs);
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  const labInterventions = useWorkspaceStore((s) => s.labInterventions);
  const selectedTarget = useWorkspaceStore((s) => s.selectedTarget);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);
  const setSelectedTarget = useWorkspaceStore((s) => s.setSelectedTarget);

  const layout = useMemo(
    () => getSceneSchematicLayout(activeSceneId),
    [activeSceneId]
  );

  // Scene primitive/connection ids <-> simulation node/connection ids. Only
  // trust the catalog when it belongs to the active scene (scene switches).
  const mapping = useMemo(
    () =>
      inspectionCatalog && inspectionCatalog.sceneId === activeSceneId
        ? buildSchematicIdMapping(inspectionCatalog)
        : IDENTITY_SCHEMATIC_ID_MAPPING,
    [inspectionCatalog, activeSceneId]
  );

  const schematic = useMemo(() => {
    if (!layout) return null;
    const frame = selectSceneSimulationFrame(
      activeSceneId,
      currentTimeMs,
      activeScenario,
      labInterventions
    );
    return simulationFrameToSchematic(frame, layout);
  }, [layout, activeSceneId, currentTimeMs, activeScenario, labInterventions]);

  const selectedNodeId = useMemo(
    () => schematicNodeIdForSelection(mapping, selectedTarget),
    [mapping, selectedTarget]
  );
  const selectedEdgeId = useMemo(
    () => schematicEdgeIdForSelection(mapping, selectedTarget),
    [mapping, selectedTarget]
  );

  const onSelectNode = useCallback(
    (id: string | null) =>
      setSelectedTarget(selectionFromSchematicNodeId(mapping, id)),
    [mapping, setSelectedTarget]
  );
  const onSelectEdge = useCallback(
    (id: string) => setSelectedTarget(selectionFromSchematicEdgeId(mapping, id)),
    [mapping, setSelectedTarget]
  );

  return (
    <div
      data-testid="workspace-schematic-view"
      data-scene-id={activeSceneId}
      data-selected-id={selectedTarget?.id ?? ""}
      className="absolute inset-0 bg-[var(--paper)]"
    >
      {schematic ? (
        <Schematic2DViewport
          frame={schematic}
          selectedNodeId={selectedNodeId}
          selectedEdgeId={selectedEdgeId}
          onSelectNode={onSelectNode}
          onSelectEdge={onSelectEdge}
          minWidthPx={SCHEMATIC_MIN_WIDTH_PX}
          ariaLabel="System schematic (2D view). Use Tab to move between components, Enter to select, Escape to clear."
        />
      ) : (
        <div
          data-testid="workspace-schematic-unavailable"
          className="flex h-full w-full items-center justify-center p-6 text-center font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--ink-2)]"
        >
          2D schematic is not available for this scene.
        </div>
      )}
    </div>
  );
}
