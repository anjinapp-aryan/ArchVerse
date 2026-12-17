/**
 * Pure id mapping between the schematic (simulation-topology id space) and the
 * 3D scene / inspection catalog (scene primitive & connection id space).
 *
 * Findings (Phase 3):
 * - Nodes: for `lesson-request-journey` and `demo-distributed-web-platform`
 *   every scene primitive id equals its `simulationNodeId`.
 * - Connections: `lesson-request-journey` scene connection ids equal their
 *   `simulationConnectionId` (`conn-*`), but `demo-distributed-web-platform`
 *   scene connections are `dwp-*` while the simulation uses `conn-*`.
 *
 * The mapping is therefore driven by each catalog entry's explicit
 * `simulationNodeId` / `simulationConnectionId`, with identity as fallback
 * (scenes without a catalog, e.g. `demo-server-rack`). No DOM / React.
 */

export interface SchematicSelectionSource {
  readonly primitives: readonly {
    readonly id: string;
    readonly simulationNodeId?: string;
  }[];
  readonly connections: readonly {
    readonly id: string;
    readonly simulationConnectionId?: string;
  }[];
}

export interface SchematicIdMapping {
  /** simulation node id -> scene primitive id */
  readonly nodeToPrimitive: ReadonlyMap<string, string>;
  /** scene primitive id -> simulation node id */
  readonly primitiveToNode: ReadonlyMap<string, string>;
  /** simulation connection id -> scene connection id */
  readonly edgeToConnection: ReadonlyMap<string, string>;
  /** scene connection id -> simulation connection id */
  readonly connectionToEdge: ReadonlyMap<string, string>;
}

export type SchematicSelectionTarget =
  | { kind: "primitive"; id: string; internalPartId?: string }
  | { kind: "connection"; id: string }
  | null;

export const IDENTITY_SCHEMATIC_ID_MAPPING: SchematicIdMapping = {
  nodeToPrimitive: new Map(),
  primitiveToNode: new Map(),
  edgeToConnection: new Map(),
  connectionToEdge: new Map(),
};

export function buildSchematicIdMapping(
  source: SchematicSelectionSource | null | undefined
): SchematicIdMapping {
  if (!source) return IDENTITY_SCHEMATIC_ID_MAPPING;
  const nodeToPrimitive = new Map<string, string>();
  const primitiveToNode = new Map<string, string>();
  for (const p of source.primitives) {
    const simId = p.simulationNodeId ?? p.id;
    // First primitive wins for a shared simulation node (deterministic).
    if (!nodeToPrimitive.has(simId)) nodeToPrimitive.set(simId, p.id);
    primitiveToNode.set(p.id, simId);
  }
  const edgeToConnection = new Map<string, string>();
  const connectionToEdge = new Map<string, string>();
  for (const c of source.connections) {
    const simId = c.simulationConnectionId ?? c.id;
    if (!edgeToConnection.has(simId)) edgeToConnection.set(simId, c.id);
    connectionToEdge.set(c.id, simId);
  }
  return { nodeToPrimitive, primitiveToNode, edgeToConnection, connectionToEdge };
}

export function schematicNodeToPrimitiveId(
  mapping: SchematicIdMapping,
  nodeId: string
): string {
  return mapping.nodeToPrimitive.get(nodeId) ?? nodeId;
}

export function primitiveToSchematicNodeId(
  mapping: SchematicIdMapping,
  primitiveId: string
): string {
  return mapping.primitiveToNode.get(primitiveId) ?? primitiveId;
}

export function schematicEdgeToConnectionId(
  mapping: SchematicIdMapping,
  edgeId: string
): string {
  return mapping.edgeToConnection.get(edgeId) ?? edgeId;
}

export function connectionToSchematicEdgeId(
  mapping: SchematicIdMapping,
  connectionId: string
): string {
  return mapping.connectionToEdge.get(connectionId) ?? connectionId;
}

/** Store selection for a click on a schematic node (null clears). */
export function selectionFromSchematicNodeId(
  mapping: SchematicIdMapping,
  nodeId: string | null
): SchematicSelectionTarget {
  return nodeId === null
    ? null
    : { kind: "primitive", id: schematicNodeToPrimitiveId(mapping, nodeId) };
}

/** Store selection for a click on a schematic edge. */
export function selectionFromSchematicEdgeId(
  mapping: SchematicIdMapping,
  edgeId: string
): SchematicSelectionTarget {
  return { kind: "connection", id: schematicEdgeToConnectionId(mapping, edgeId) };
}

/** Schematic node to highlight for the canonical store selection. */
export function schematicNodeIdForSelection(
  mapping: SchematicIdMapping,
  target: SchematicSelectionTarget
): string | null {
  return target?.kind === "primitive"
    ? primitiveToSchematicNodeId(mapping, target.id)
    : null;
}

/** Schematic edge to highlight for the canonical store selection. */
export function schematicEdgeIdForSelection(
  mapping: SchematicIdMapping,
  target: SchematicSelectionTarget
): string | null {
  return target?.kind === "connection"
    ? connectionToSchematicEdgeId(mapping, target.id)
    : null;
}
