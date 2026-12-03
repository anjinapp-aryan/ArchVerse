import {
  getDynamicBundleByLldId,
  listDynamicBundles,
} from "@/engine/factory/dynamicBundleStore";
import { LLD_BLUEPRINTS } from "./blueprints";
import {
  validateBlueprintHierarchy,
  validateLldBlueprint,
} from "./lldSchema";
import type {
  LLDBlueprint,
  LLDComponentDefinition,
  LLDConnectionDefinition,
  LLDDependency,
  LLDInterfaceDefinition,
  LLDProcessingStage,
} from "./lldTypes";

/**
 * Canonical Phase 6 LLD blueprint catalogue.
 *
 * Definitions are declarative data only. Rendering, simulation projection and
 * UI state must resolve blueprints through this catalogue rather than importing
 * individual blueprint modules.
 */
const VALIDATED_BLUEPRINTS: readonly LLDBlueprint[] =
  validateBlueprintHierarchy(
    LLD_BLUEPRINTS.map((blueprint) => validateLldBlueprint(blueprint))
  );

export const LLD_BLUEPRINT_CATALOGUE: readonly LLDBlueprint[] =
  VALIDATED_BLUEPRINTS;

const BLUEPRINT_BY_ID = new Map<string, LLDBlueprint>(
  VALIDATED_BLUEPRINTS.map((blueprint) => [blueprint.id, blueprint] as const)
);

export type LldBlueprintResolution =
  | {
      readonly available: true;
      readonly blueprint: LLDBlueprint;
    }
  | {
      readonly available: false;
      readonly hldComponentId: string;
      readonly primitiveType?: string;
      readonly reason: "missing-blueprint";
      readonly message: string;
    };

export interface LldHldMappingSummary {
  readonly hldComponentId: string;
  readonly primitiveType?: string;
  readonly blueprintId: string;
  readonly title: string;
}

/** Returns a validated blueprint by stable id, or `undefined`. */
export function getLldBlueprint(blueprintId: string): LLDBlueprint | undefined {
  const staticMatch = BLUEPRINT_BY_ID.get(blueprintId);
  if (staticMatch) {
    return staticMatch;
  }
  const dynamicEntry = getDynamicBundleByLldId(blueprintId);
  return dynamicEntry?.lldBlueprints.find((bp) => bp.id === blueprintId);
}

/**
 * Resolves the HLD node id used by the Phase 5 lesson / simulation topology to
 * its declarative LLD blueprint. A primitive type hint disambiguates nodes
 * that share a blueprint (for example the three microservice nodes).
 */
export function getLldBlueprintForHldComponent(
  hldComponentId: string,
  primitiveType?: string
): LLDBlueprint | undefined {
  for (const dynamicEntry of listDynamicBundles()) {
    const dynMatch = dynamicEntry.lldBlueprints.find((blueprint) => {
      if (blueprint.hierarchyLevel !== 1) return false;
      if (!blueprint.parentHldComponentIds.includes(hldComponentId)) {
        return false;
      }
      if (
        primitiveType &&
        blueprint.parentComponentTypeHint &&
        blueprint.parentComponentTypeHint !== primitiveType
      ) {
        return false;
      }
      return true;
    });
    if (dynMatch) {
      return dynMatch;
    }
  }

  const matches = VALIDATED_BLUEPRINTS.filter((blueprint) => {
    if (blueprint.hierarchyLevel !== 1) {
      return false;
    }
    if (!blueprint.parentHldComponentIds.includes(hldComponentId)) {
      return false;
    }
    if (
      primitiveType &&
      blueprint.parentComponentTypeHint &&
      blueprint.parentComponentTypeHint !== primitiveType
    ) {
      return false;
    }
    return true;
  });
  return matches[0];
}

/**
 * Explicit "blueprint not available" resolution. Callers must use this instead
 * of throwing when a learner selects an HLD component with no Phase 6 LLD.
 */
export function resolveLldBlueprintForHldComponent(
  hldComponentId: string,
  primitiveType?: string
): LldBlueprintResolution {
  const blueprint = getLldBlueprintForHldComponent(
    hldComponentId,
    primitiveType
  );
  if (blueprint) {
    return { available: true, blueprint };
  }
  const typeNote = primitiveType ? ` (${primitiveType})` : "";
  return {
    available: false,
    hldComponentId,
    primitiveType,
    reason: "missing-blueprint",
    message: `LLD blueprint not available for "${hldComponentId}"${typeNote}. This component remains explorable at the HLD level.`,
  };
}

/** Summarises every HLD mapping for breadcrumb and test introspection. */
export function listLldHldMappings(): readonly LldHldMappingSummary[] {
  const summaries: LldHldMappingSummary[] = [];
  const allBlueprints = [
    ...VALIDATED_BLUEPRINTS,
    ...listDynamicBundles().flatMap((bundle) => bundle.lldBlueprints),
  ];
  for (const blueprint of allBlueprints) {
    for (const hldComponentId of blueprint.parentHldComponentIds) {
      summaries.push({
        hldComponentId,
        primitiveType: blueprint.parentComponentTypeHint,
        blueprintId: blueprint.id,
        title: blueprint.title,
      });
    }
  }
  return summaries;
}

export function getLldInternalComponent(
  blueprintId: string,
  componentId: string
): LLDComponentDefinition | undefined {
  return getLldBlueprint(blueprintId)?.internalComponents.find(
    (component) => component.id === componentId
  );
}

export function getLldInternalConnection(
  blueprintId: string,
  connectionId: string
): LLDConnectionDefinition | undefined {
  return getLldBlueprint(blueprintId)?.internalConnections.find(
    (connection) => connection.id === connectionId
  );
}

export function getLldProcessingStage(
  blueprintId: string,
  stageId: string
): LLDProcessingStage | undefined {
  return getLldBlueprint(blueprintId)?.processingStages.find(
    (stage) => stage.id === stageId
  );
}

export function getLldInterface(
  blueprintId: string,
  interfaceId: string
): LLDInterfaceDefinition | undefined {
  return getLldBlueprint(blueprintId)?.interfaces.find(
    (iface) => iface.id === interfaceId
  );
}

export function getLldDependenciesForComponent(
  blueprintId: string,
  componentId: string
): readonly LLDDependency[] {
  const blueprint = getLldBlueprint(blueprintId);
  if (!blueprint) {
    return [];
  }
  return blueprint.dependencies.filter(
    (dependency) =>
      dependency.fromComponentId === componentId ||
      dependency.toComponentId === componentId
  );
}

export function getLldConnectionsForComponent(
  blueprintId: string,
  componentId: string
): readonly LLDConnectionDefinition[] {
  const blueprint = getLldBlueprint(blueprintId);
  if (!blueprint) {
    return [];
  }
  return blueprint.internalConnections.filter(
    (connection) =>
      connection.sourceComponentId === componentId ||
      connection.targetComponentId === componentId
  );
}

export function getLldConnectedComponentIds(
  blueprintId: string,
  componentId: string
): readonly string[] {
  const connected = new Set<string>();
  for (const connection of getLldConnectionsForComponent(
    blueprintId,
    componentId
  )) {
    if (connection.sourceComponentId !== componentId) {
      connected.add(connection.sourceComponentId);
    }
    if (connection.targetComponentId !== componentId) {
      connected.add(connection.targetComponentId);
    }
  }
  for (const dependency of getLldDependenciesForComponent(
    blueprintId,
    componentId
  )) {
    if (dependency.fromComponentId !== componentId) {
      connected.add(dependency.fromComponentId);
    }
    if (dependency.toComponentId !== componentId) {
      connected.add(dependency.toComponentId);
    }
  }
  return [...connected];
}

/** Resolves an optional nested child blueprint declared on an internal component. */
export function getLldChildBlueprint(
  blueprintId: string,
  componentId: string
): LLDBlueprint | undefined {
  const component = getLldInternalComponent(blueprintId, componentId);
  if (!component?.childBlueprintId) {
    return undefined;
  }
  return getLldBlueprint(component.childBlueprintId);
}
