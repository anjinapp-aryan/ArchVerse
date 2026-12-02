import { arePortsCompatible } from "@/engine/primitives/ports";
import type {
  ConnectionDefinition,
  PortType,
  PrimitiveInstance,
  PrimitivePort,
} from "@/engine/primitives/primitiveTypes";
import type { LLDBlueprint, LLDConnectionDefinition } from "@/engine/lld/lldTypes";

export interface LldVisualConnectionMappingResult {
  readonly connectionDefinitions: readonly ConnectionDefinition[];
  /** LLD connection ids that could not be mapped to valid visual ports. */
  readonly skippedConnectionIds: readonly string[];
}

function isSourceDirectionCompatible(port: PrimitivePort): boolean {
  return port.direction === "output" || port.direction === "bidirectional";
}

function isTargetDirectionCompatible(port: PrimitivePort): boolean {
  return port.direction === "input" || port.direction === "bidirectional";
}

function roleCompatible(port: PrimitivePort, role: "source" | "target"): boolean {
  return role === "source"
    ? isSourceDirectionCompatible(port)
    : isTargetDirectionCompatible(port);
}

/**
 * Resolves an LLD semantic port id to a concrete visual port on a Phase 4
 * primitive instance.
 *
 * Resolution is deterministic:
 * 1. Exact id match when the port exists and satisfies the connection role.
 * 2. Fallback among role-compatible ports, preferring ports whose `portType`
 *    matches the requested LLD semantic port type, then preserving primitive
 *    catalog declaration order.
 *
 * This fallback is required because LLD blueprints model semantic interfaces
 * (e.g. "in-http") while Phase 4 primitives expose catalog-specific port ids.
 * The mapping never guesses across incompatible directions: sources must be
 * output/bidirectional and targets must be input/bidirectional.
 */
export function resolveLldVisualPort(
  primitive: PrimitiveInstance,
  requestedPortId: string,
  role: "source" | "target",
  requestedPortType: PortType
): PrimitivePort | null {
  const exact = primitive.ports.find((port) => port.id === requestedPortId);
  if (exact && roleCompatible(exact, role)) {
    return exact;
  }

  const compatible = primitive.ports.filter((port) => roleCompatible(port, role));
  if (compatible.length === 0) {
    return null;
  }

  const exactType = compatible.filter((port) => port.portType === requestedPortType);
  if (exactType.length > 0) {
    return exactType[0] ?? null;
  }

  return compatible[0] ?? null;
}

function toConnectionDefinition(
  connection: LLDConnectionDefinition,
  sourcePortId: string,
  targetPortId: string
): ConnectionDefinition {
  return {
    id: connection.id,
    sourcePrimitiveId: connection.sourceComponentId,
    sourcePortId,
    targetPrimitiveId: connection.targetComponentId,
    targetPortId,
    routingStyle: connection.routingStyle,
    ...(connection.waypoints ? { waypoints: connection.waypoints } : {}),
    ...(connection.label ? { label: connection.label } : {}),
  };
}

/**
 * Maps LLD semantic connections to Phase 4 visual `ConnectionDefinition`s.
 *
 * The mapping is pure and deterministic. It resolves ports through
 * `resolveLldVisualPort`, preserves LLD connection identity/routing metadata,
 * and skips connections that cannot be represented by available visual ports.
 * Skipped connections are reported for UI/catalog inspection; callers should
 * not treat them as scene-build failures for otherwise valid blueprints.
 */
export function buildLldVisualConnections(
  blueprint: LLDBlueprint,
  primitives: readonly PrimitiveInstance[]
): LldVisualConnectionMappingResult {
  const primitiveById = new Map(primitives.map((primitive) => [primitive.id, primitive]));
  const componentById = new Map(
    blueprint.internalComponents.map((component) => [component.id, component])
  );

  const connectionDefinitions: ConnectionDefinition[] = [];
  const skippedConnectionIds: string[] = [];
  const portUsage = new Map<string, number>();
  const portKey = (primId: string, portId: string): string =>
    `${primId}\u0000${portId}`;
  const hasCapacity = (primId: string, port: PrimitivePort): boolean =>
    (portUsage.get(portKey(primId, port.id)) ?? 0) < port.capacity;
  const markUsed = (primId: string, portId: string): void => {
    const k = portKey(primId, portId);
    portUsage.set(k, (portUsage.get(k) ?? 0) + 1);
  };

  for (const connection of blueprint.internalConnections) {
    const sourcePrimitive = primitiveById.get(connection.sourceComponentId);
    const targetPrimitive = primitiveById.get(connection.targetComponentId);
    const sourceComponent = componentById.get(connection.sourceComponentId);
    const targetComponent = componentById.get(connection.targetComponentId);

    if (!sourcePrimitive || !targetPrimitive || !sourceComponent || !targetComponent) {
      skippedConnectionIds.push(connection.id);
      continue;
    }

    const sourceRequestedPort = sourceComponent.ports.find(
      (port) => port.id === connection.sourcePortId
    );
    const targetRequestedPort = targetComponent.ports.find(
      (port) => port.id === connection.targetPortId
    );

    const preferredSource = resolveLldVisualPort(
      sourcePrimitive,
      connection.sourcePortId,
      "source",
      sourceRequestedPort?.portType ?? "generic"
    );
    const preferredTarget = resolveLldVisualPort(
      targetPrimitive,
      connection.targetPortId,
      "target",
      targetRequestedPort?.portType ?? "generic"
    );

    let chosenPair: readonly [PrimitivePort, PrimitivePort] | null = null;
    if (
      preferredSource &&
      preferredTarget &&
      arePortsCompatible(preferredSource, preferredTarget).compatible &&
      hasCapacity(sourcePrimitive.id, preferredSource) &&
      hasCapacity(targetPrimitive.id, preferredTarget)
    ) {
      chosenPair = [preferredSource, preferredTarget];
    } else {
      const candidateSources = sourcePrimitive.ports.filter((p) =>
        isSourceDirectionCompatible(p)
      );
      const candidateTargets = targetPrimitive.ports.filter((p) =>
        isTargetDirectionCompatible(p)
      );
      outer: for (const src of candidateSources) {
        if (!hasCapacity(sourcePrimitive.id, src)) continue;
        for (const tgt of candidateTargets) {
          if (!hasCapacity(targetPrimitive.id, tgt)) continue;
          if (arePortsCompatible(src, tgt).compatible) {
            chosenPair = [src, tgt];
            break outer;
          }
        }
      }
    }

    if (!chosenPair) {
      skippedConnectionIds.push(connection.id);
      continue;
    }

    markUsed(sourcePrimitive.id, chosenPair[0].id);
    markUsed(targetPrimitive.id, chosenPair[1].id);
    connectionDefinitions.push(
      toConnectionDefinition(connection, chosenPair[0].id, chosenPair[1].id)
    );
  }

  return { connectionDefinitions, skippedConnectionIds };
}
