import * as THREE from "three";
import type {
  PortDirection,
  PortType,
  PrimitiveInstance,
  PrimitivePort,
} from "./primitiveTypes";

/**
 * Canonical directional compatibility matrix from source `PortType` to
 * permitted target `PortType` values.
 */
export const PORT_COMPATIBILITY_MATRIX: Readonly<
  Record<PortType, readonly PortType[]>
> = {
  http: ["http", "network", "generic"],
  network: ["network", "http", "generic"],
  database: ["database", "replication", "generic"],
  messaging: ["messaging", "generic"],
  cache: ["cache", "database", "generic"],
  replication: ["replication", "database", "generic"],
  generic: [
    "http",
    "network",
    "database",
    "messaging",
    "cache",
    "replication",
    "generic",
  ],
};

export interface PortCompatibilityResult {
  readonly compatible: boolean;
  readonly reason?: string;
}

export interface ResolvedPortEndpoints {
  readonly sourcePort: PrimitivePort;
  readonly targetPort: PrimitivePort;
  readonly sourcePosition: readonly [number, number, number];
  readonly targetPosition: readonly [number, number, number];
  readonly sourceNormal: readonly [number, number, number];
  readonly targetNormal: readonly [number, number, number];
}

function isSourceDirection(direction: PortDirection): boolean {
  return direction === "output" || direction === "bidirectional";
}

function isTargetDirection(direction: PortDirection): boolean {
  return direction === "input" || direction === "bidirectional";
}

function hasSamePortTypeSet(
  a: readonly PortType[],
  b: readonly PortType[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const setB = new Set(b);
  for (const item of a) {
    if (!setB.has(item)) {
      return false;
    }
  }
  return true;
}

/**
 * Returns the effective compatible target port types for a given port, honoring
 * explicit non-empty `port.compatibleWith` overrides and falling back to
 * `PORT_COMPATIBILITY_MATRIX`.
 */
export function getCompatiblePortTypes(
  port: PrimitivePort
): readonly PortType[] {
  if (port.compatibleWith.length > 0) {
    return port.compatibleWith;
  }
  return PORT_COMPATIBILITY_MATRIX[port.portType];
}

/**
 * Finds a port descriptor on a `PrimitiveInstance` by its `portId`.
 */
export function findPrimitivePort(
  primitive: PrimitiveInstance,
  portId: string
): PrimitivePort | undefined {
  return primitive.ports.find((port) => port.id === portId);
}

/**
 * Validates whether a connection from `sourcePort` to `targetPort` is legal
 * across self-loop prevention, port directionality, and protocol/type matrix
 * compatibility (including per-port `compatibleWith` overrides).
 */
export function arePortsCompatible(
  sourcePort: PrimitivePort,
  targetPort: PrimitivePort
): PortCompatibilityResult {
  if (
    sourcePort.parentPrimitiveId === targetPort.parentPrimitiveId &&
    sourcePort.id === targetPort.id
  ) {
    return {
      compatible: false,
      reason: `Self-port loop is not permitted on "${sourcePort.parentPrimitiveId}.${sourcePort.id}".`,
    };
  }

  if (!isSourceDirection(sourcePort.direction)) {
    return {
      compatible: false,
      reason: `Source port "${sourcePort.parentPrimitiveId}.${sourcePort.id}" has direction "${sourcePort.direction}" and cannot emit outgoing connections.`,
    };
  }

  if (!isTargetDirection(targetPort.direction)) {
    return {
      compatible: false,
      reason: `Target port "${targetPort.parentPrimitiveId}.${targetPort.id}" has direction "${targetPort.direction}" and cannot receive incoming connections.`,
    };
  }

  const sourceAllowed = getCompatiblePortTypes(sourcePort);
  if (!sourceAllowed.includes(targetPort.portType)) {
    return {
      compatible: false,
      reason: `Port type "${sourcePort.portType}" on "${sourcePort.parentPrimitiveId}.${sourcePort.id}" is incompatible with target port type "${targetPort.portType}" on "${targetPort.parentPrimitiveId}.${targetPort.id}".`,
    };
  }

  // Respect explicit target port narrowing when `targetPort.compatibleWith`
  // overrides the default matrix for its own portType.
  if (
    targetPort.compatibleWith.length > 0 &&
    !hasSamePortTypeSet(
      targetPort.compatibleWith,
      PORT_COMPATIBILITY_MATRIX[targetPort.portType]
    ) &&
    !targetPort.compatibleWith.includes(sourcePort.portType)
  ) {
    return {
      compatible: false,
      reason: `Target port "${targetPort.parentPrimitiveId}.${targetPort.id}" explicitly restricts compatible types to [${targetPort.compatibleWith.join(", ")}] and rejects "${sourcePort.portType}".`,
    };
  }

  return { compatible: true };
}

function toVec3Tuple(v: THREE.Vector3): readonly [number, number, number] {
  return [v.x, v.y, v.z];
}

function toNormalizedTuple(
  v: THREE.Vector3,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  const lenSq = v.lengthSq();
  if (!Number.isFinite(lenSq) || lenSq <= 1e-10) {
    const fb = new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
    if (fb.lengthSq() <= 1e-10) {
      return [0, 0, 1];
    }
    fb.normalize();
    return [fb.x, fb.y, fb.z];
  }
  const normalized = v.clone().normalize();
  return [normalized.x, normalized.y, normalized.z];
}

/**
 * Resolves both endpoints' `PrimitivePort` metadata along with world-space
 * coordinates and outward port normals for routing conduits between primitives.
 */
export function resolvePortWorldEndpoints(
  sourcePrimitive: PrimitiveInstance,
  sourcePortId: string,
  targetPrimitive: PrimitiveInstance,
  targetPortId: string
): ResolvedPortEndpoints {
  const sourcePort = findPrimitivePort(sourcePrimitive, sourcePortId);
  if (!sourcePort) {
    throw new Error(
      `Source port "${sourcePortId}" was not found on primitive "${sourcePrimitive.id}".`
    );
  }

  const targetPort = findPrimitivePort(targetPrimitive, targetPortId);
  if (!targetPort) {
    throw new Error(
      `Target port "${targetPortId}" was not found on primitive "${targetPrimitive.id}".`
    );
  }

  sourcePrimitive.root.updateMatrixWorld(true);
  targetPrimitive.root.updateMatrixWorld(true);

  const sourcePosVec = new THREE.Vector3();
  const resolvedSourcePos = sourcePrimitive.getWorldPortPosition(
    sourcePortId,
    sourcePosVec
  );
  if (!resolvedSourcePos) {
    throw new Error(
      `Unable to resolve world position for source port "${sourcePortId}" on primitive "${sourcePrimitive.id}".`
    );
  }

  const targetPosVec = new THREE.Vector3();
  const resolvedTargetPos = targetPrimitive.getWorldPortPosition(
    targetPortId,
    targetPosVec
  );
  if (!resolvedTargetPos) {
    throw new Error(
      `Unable to resolve world position for target port "${targetPortId}" on primitive "${targetPrimitive.id}".`
    );
  }

  const sourceNormalVec = new THREE.Vector3();
  const resolvedSourceNormal = sourcePrimitive.getWorldPortNormal(
    sourcePortId,
    sourceNormalVec
  );
  const targetNormalVec = new THREE.Vector3();
  const resolvedTargetNormal = targetPrimitive.getWorldPortNormal(
    targetPortId,
    targetNormalVec
  );

  return {
    sourcePort,
    targetPort,
    sourcePosition: toVec3Tuple(resolvedSourcePos),
    targetPosition: toVec3Tuple(resolvedTargetPos),
    sourceNormal: toNormalizedTuple(
      resolvedSourceNormal ??
        new THREE.Vector3(
          sourcePort.normal[0],
          sourcePort.normal[1],
          sourcePort.normal[2]
        ),
      sourcePort.normal
    ),
    targetNormal: toNormalizedTuple(
      resolvedTargetNormal ??
        new THREE.Vector3(
          targetPort.normal[0],
          targetPort.normal[1],
          targetPort.normal[2]
        ),
      targetPort.normal
    ),
  };
}
