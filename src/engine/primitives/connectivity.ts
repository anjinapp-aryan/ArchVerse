import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { IResourceManager } from "@/engine/core/engineTypes";
import { createDashedConduit } from "@/engine/geometry/engineeringHelpers";
import { INK_PALETTE } from "@/engine/materials/inkMaterials";
import { applyInkRim } from "./flowMaterials";
import {
  FLOW_CONDUIT,
  FLOW_IDLE_CORE_PAPER_BLEND,
  FLOW_PAPER,
  FLOW_SEMANTIC_COLORS,
} from "./flowStyle";
import {
  arePortsCompatible,
  findPrimitivePort,
  resolvePortWorldEndpoints,
} from "./ports";
import { validateConnectionDefinition } from "./primitiveSchema";
import type {
  ConnectionDefinition,
  ConnectionInstance,
  ConnectionRoutingStyle,
  PortType,
  PrimitiveInstance,
  PrimitivePort,
} from "./primitiveTypes";

type Vec3Tuple = readonly [number, number, number];
type AxisIndex = 0 | 1 | 2;

const UP_VECTOR = new THREE.Vector3(0, 1, 0);
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);

const HIT_TUBE_RADIUS = 0.14;
const HIT_TUBE_RADIAL_SEGMENTS = 6;
const RAIL_RADIUS = FLOW_CONDUIT.coreRadius;
const RAIL_RADIAL_SEGMENTS = FLOW_CONDUIT.radialSegments;
const CHEVRON_RADIUS = 0.15;
const CHEVRON_HEIGHT = 0.34;
const CHEVRON_RADIAL_SEGMENTS = 6;
const SECONDARY_CHEVRON_MIN_LENGTH = 7.5;
const SECONDARY_CHEVRON_SCALE = 0.84;

const DEFAULT_LEAD_MIN = 0.08;
const DEFAULT_LEAD_MAX = 0.45;
const DEFAULT_LEAD_RATIO = 0.22;

/**
 * Selected / focused conduits use the strong request blue. Red is reserved for
 * error semantics (`FLOW_SEMANTIC_COLORS.error`) so a focused path never reads
 * as a failure.
 */
export const CONDUIT_SELECTED_COLOR = FLOW_SEMANTIC_COLORS.request;

/**
 * Semantic drafting colors per `PortType`, tuned for crisp contrast against the
 * ArchVerse `#f8f9fb` engineering paper backdrop.
 */
export const PORT_TYPE_COLORS: Readonly<Record<PortType, string>> = {
  http: INK_PALETTE.accentBlue,
  network: "#22d3ee",
  database: INK_PALETTE.accentEmerald,
  // Async messaging matches the semantic messaging hue and the async packet
  // legend (violet); amber stays reserved for "slow / degraded".
  messaging: "#a78bfa",
  cache: INK_PALETTE.copper,
  // Replication: teal twin pipes (database family, distinct from sync DB calls).
  replication: "#5eead4",
  generic: "#7d90b5",
};

export type ConnectionValidationErrorCode =
  | "INVALID_DEFINITION"
  | "DUPLICATE_CONNECTION"
  | "MISSING_PRIMITIVE"
  | "MISSING_PORT"
  | "INCOMPATIBLE_PORTS"
  | "PORT_CAPACITY_EXCEEDED"
  | "PORT_RESOLUTION_FAILED";

export interface ConnectionValidationErrorDetails {
  readonly code: ConnectionValidationErrorCode;
  readonly connectionId?: string;
  readonly sourcePrimitiveId?: string;
  readonly sourcePortId?: string;
  readonly targetPrimitiveId?: string;
  readonly targetPortId?: string;
}

/**
 * Typed validation error thrown by `ConnectionManager` when a connection
 * definition is malformed, targets unknown primitives/ports, violates port
 * compatibility rules, or exceeds a port's connection capacity.
 */
export class ConnectionValidationError extends Error {
  public readonly code: ConnectionValidationErrorCode;
  public readonly connectionId?: string;
  public readonly sourcePrimitiveId?: string;
  public readonly sourcePortId?: string;
  public readonly targetPrimitiveId?: string;
  public readonly targetPortId?: string;

  constructor(message: string, details: ConnectionValidationErrorDetails) {
    super(message);
    this.name = "ConnectionValidationError";
    this.code = details.code;
    this.connectionId = details.connectionId;
    this.sourcePrimitiveId = details.sourcePrimitiveId;
    this.sourcePortId = details.sourcePortId;
    this.targetPrimitiveId = details.targetPrimitiveId;
    this.targetPortId = details.targetPortId;
  }
}

export interface ManagedConnectionInstance extends ConnectionInstance {
  readonly line: THREE.Line;
  readonly chevronMesh: THREE.Mesh;
  readonly railMesh?: THREE.Mesh;
  readonly secondaryChevronMesh?: THREE.Mesh | null;
  getLabelAnchor(): Vec3Tuple;
  setSelected(selected: boolean): void;
  refreshVisualState?(): void;
}

export interface ConnectionManagerOptions {
  readonly resources: IResourceManager;
  readonly primitives?:
    | ReadonlyMap<string, PrimitiveInstance>
    | readonly PrimitiveInstance[];
  readonly parent?: THREE.Object3D;
}

function cloneTuple(v: Vec3Tuple): Vec3Tuple {
  return [v[0], v[1], v[2]];
}

function distance3(a: Vec3Tuple, b: Vec3Tuple): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return Math.hypot(dx, dy, dz);
}

function normalizeTuple(v: Vec3Tuple): Vec3Tuple {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-8) {
    return [0, 0, 1];
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

function addScaled(origin: Vec3Tuple, dir: Vec3Tuple, scale: number): Vec3Tuple {
  return [
    origin[0] + dir[0] * scale,
    origin[1] + dir[1] * scale,
    origin[2] + dir[2] * scale,
  ];
}

function dominantAxis(normal: Vec3Tuple): { axis: AxisIndex; sign: number } {
  const ax = Math.abs(normal[0]);
  const ay = Math.abs(normal[1]);
  const az = Math.abs(normal[2]);

  if (ax >= ay && ax >= az) {
    return { axis: 0, sign: normal[0] >= 0 ? 1 : -1 };
  }
  if (az >= ax && az >= ay) {
    return { axis: 2, sign: normal[2] >= 0 ? 1 : -1 };
  }
  return { axis: 1, sign: normal[1] >= 0 ? 1 : -1 };
}

function otherAxes(axis: AxisIndex): readonly [AxisIndex, AxisIndex] {
  if (axis === 0) {
    return [2, 1];
  }
  if (axis === 2) {
    return [0, 1];
  }
  return [0, 2];
}

function stepCursorToAxisValue(
  cursor: [number, number, number],
  axis: AxisIndex,
  targetValue: number,
  out: Vec3Tuple[]
): void {
  if (Math.abs(targetValue - cursor[axis]) > 1e-5) {
    cursor[axis] = targetValue;
    out.push([cursor[0], cursor[1], cursor[2]]);
  }
}

function dedupeAndSimplifyRoute(
  rawPoints: readonly Vec3Tuple[],
  fallbackEnd: Vec3Tuple
): readonly Vec3Tuple[] {
  const deduped: Vec3Tuple[] = [];
  for (const point of rawPoints) {
    const prev = deduped[deduped.length - 1];
    if (!prev || distance3(prev, point) > 1e-5) {
      deduped.push(cloneTuple(point));
    }
  }

  if (deduped.length <= 2) {
    if (deduped.length === 1) {
      deduped.push(cloneTuple(fallbackEnd));
    }
    return deduped;
  }

  const simplified: Vec3Tuple[] = [deduped[0]!];
  for (let i = 1; i < deduped.length - 1; i++) {
    const prev = simplified[simplified.length - 1]!;
    const curr = deduped[i]!;
    const next = deduped[i + 1]!;

    const dirA = normalizeTuple([
      curr[0] - prev[0],
      curr[1] - prev[1],
      curr[2] - prev[2],
    ]);
    const dirB = normalizeTuple([
      next[0] - curr[0],
      next[1] - curr[1],
      next[2] - curr[2],
    ]);
    const dot =
      dirA[0] * dirB[0] + dirA[1] * dirB[1] + dirA[2] * dirB[2];

    if (dot < 1 - 1e-6) {
      simplified.push(curr);
    }
  }
  simplified.push(deduped[deduped.length - 1]!);

  return simplified;
}

function computeElbowIntermediatePoints(
  s1: Vec3Tuple,
  t1: Vec3Tuple,
  nS: Vec3Tuple,
  nT: Vec3Tuple,
  lead: number
): Vec3Tuple[] {
  const domS = dominantAxis(nS);
  const domT = dominantAxis(nT);
  const cursor: [number, number, number] = [s1[0], s1[1], s1[2]];
  const points: Vec3Tuple[] = [];

  if (domS.axis === domT.axis) {
    const [orthoA, orthoB] = otherAxes(domS.axis);
    const deltaAxis = t1[domS.axis] - s1[domS.axis];

    if (domS.sign !== domT.sign) {
      // Opposing faces (e.g., +X facing -X).
      if (deltaAxis * domS.sign >= -1e-5) {
        const midPlane = (s1[domS.axis] + t1[domS.axis]) * 0.5;
        stepCursorToAxisValue(cursor, domS.axis, midPlane, points);
        stepCursorToAxisValue(cursor, orthoA, t1[orthoA], points);
        stepCursorToAxisValue(cursor, orthoB, t1[orthoB], points);
        stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
      } else {
        const hasOrthoDelta =
          Math.abs(t1[orthoA] - s1[orthoA]) > 1e-3 ||
          Math.abs(t1[orthoB] - s1[orthoB]) > 1e-3;
        if (hasOrthoDelta) {
          stepCursorToAxisValue(cursor, orthoA, t1[orthoA], points);
          stepCursorToAxisValue(cursor, orthoB, t1[orthoB], points);
          stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
        } else {
          const bypass = Math.max(lead * 1.5, 0.35);
          stepCursorToAxisValue(cursor, orthoA, s1[orthoA] + bypass, points);
          stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
          stepCursorToAxisValue(cursor, orthoA, t1[orthoA], points);
        }
      }
      return points;
    }

    // Parallel faces pointing in the same direction (e.g., both +Z).
    const outerPlane =
      domS.sign > 0
        ? Math.max(s1[domS.axis], t1[domS.axis])
        : Math.min(s1[domS.axis], t1[domS.axis]);
    stepCursorToAxisValue(cursor, domS.axis, outerPlane, points);
    stepCursorToAxisValue(cursor, orthoA, t1[orthoA], points);
    stepCursorToAxisValue(cursor, orthoB, t1[orthoB], points);
    stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
    return points;
  }

  // Perpendicular port axes.
  const thirdAxis = (3 - domS.axis - domT.axis) as AxisIndex;
  const sourceForward = (t1[domS.axis] - s1[domS.axis]) * domS.sign >= -1e-5;
  const targetForward =
    (t1[domT.axis] - s1[domT.axis]) * -domT.sign >= -1e-5;

  if (sourceForward && targetForward) {
    stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
    stepCursorToAxisValue(cursor, thirdAxis, t1[thirdAxis], points);
    stepCursorToAxisValue(cursor, domT.axis, t1[domT.axis], points);
    return points;
  }

  if (sourceForward) {
    const midS = (s1[domS.axis] + t1[domS.axis]) * 0.5;
    stepCursorToAxisValue(cursor, domS.axis, midS, points);
    stepCursorToAxisValue(cursor, thirdAxis, t1[thirdAxis], points);
    stepCursorToAxisValue(cursor, domT.axis, t1[domT.axis], points);
    stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
    return points;
  }

  const hasPerpDelta =
    Math.abs(t1[thirdAxis] - s1[thirdAxis]) > 1e-3 ||
    Math.abs(t1[domT.axis] - s1[domT.axis]) > 1e-3;
  if (hasPerpDelta) {
    stepCursorToAxisValue(cursor, thirdAxis, t1[thirdAxis], points);
    stepCursorToAxisValue(cursor, domT.axis, t1[domT.axis], points);
    stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
  } else {
    const bypass = Math.max(lead * 1.25, 0.3);
    stepCursorToAxisValue(cursor, thirdAxis, s1[thirdAxis] + bypass, points);
    stepCursorToAxisValue(cursor, domS.axis, t1[domS.axis], points);
    stepCursorToAxisValue(cursor, thirdAxis, t1[thirdAxis], points);
  }
  return points;
}

/**
 * Computes deterministic 3D conduit polyline coordinates between world-space
 * source and target ports for `"straight"`, `"elbow"`, and `"routed"` styles.
 */
export function computeConduitRoute(
  sourcePos: Vec3Tuple,
  targetPos: Vec3Tuple,
  sourceNormal: Vec3Tuple,
  targetNormal: Vec3Tuple,
  style: ConnectionRoutingStyle = "elbow",
  waypoints?: readonly Vec3Tuple[]
): readonly Vec3Tuple[] {
  if (style === "straight") {
    return [cloneTuple(sourcePos), cloneTuple(targetPos)];
  }

  const dist = distance3(sourcePos, targetPos);
  if (dist < 1e-4 && (!waypoints || waypoints.length === 0)) {
    return [cloneTuple(sourcePos), cloneTuple(targetPos)];
  }

  const nS = normalizeTuple(sourceNormal);
  const nT = normalizeTuple(targetNormal);
  const lead =
    dist < 1e-4
      ? DEFAULT_LEAD_MIN
      : Math.min(
          DEFAULT_LEAD_MAX,
          Math.max(DEFAULT_LEAD_MIN, dist * DEFAULT_LEAD_RATIO)
        );
  const s1 = addScaled(sourcePos, nS, lead);
  const t1 = addScaled(targetPos, nT, lead);

  if (style === "routed" && waypoints && waypoints.length > 0) {
    return dedupeAndSimplifyRoute(
      [sourcePos, s1, ...waypoints, t1, targetPos],
      targetPos
    );
  }

  const intermediate = computeElbowIntermediatePoints(s1, t1, nS, nT, lead);
  return dedupeAndSimplifyRoute(
    [sourcePos, s1, ...intermediate, t1, targetPos],
    targetPos
  );
}

function samplePolylineAtFraction(
  points: readonly Vec3Tuple[],
  fraction: number
): {
  readonly position: Vec3Tuple;
  readonly tangent: Vec3Tuple;
  readonly totalLength: number;
} {
  if (points.length === 0) {
    return { position: [0, 0, 0], tangent: [0, 0, 1], totalLength: 0 };
  }
  const first = points[0]!;
  if (points.length === 1) {
    return { position: cloneTuple(first), tangent: [0, 0, 1], totalLength: 0 };
  }

  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const len = distance3(points[i]!, points[i + 1]!);
    segLengths.push(len);
    totalLength += len;
  }

  if (totalLength <= 1e-6) {
    return { position: cloneTuple(first), tangent: [0, 0, 1], totalLength: 0 };
  }

  const clamped = Math.min(1, Math.max(0, fraction));
  const targetDistance = totalLength * clamped;
  let traversed = 0;

  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i]!;
    const a = points[i]!;
    const b = points[i + 1]!;
    if (segLen <= 1e-8) {
      continue;
    }

    if (traversed + segLen >= targetDistance || i === segLengths.length - 1) {
      const localT = Math.min(
        1,
        Math.max(0, (targetDistance - traversed) / segLen)
      );
      const position: Vec3Tuple = [
        a[0] + (b[0] - a[0]) * localT,
        a[1] + (b[1] - a[1]) * localT,
        a[2] + (b[2] - a[2]) * localT,
      ];
      const tangent = normalizeTuple([
        b[0] - a[0],
        b[1] - a[1],
        b[2] - a[2],
      ]);
      return { position, tangent, totalLength };
    }

    traversed += segLen;
  }

  const last = points[points.length - 1]!;
  return { position: cloneTuple(last), tangent: [0, 0, 1], totalLength };
}

/**
 * Conduit construction style, chosen from the connection's semantics:
 * - `solid`: synchronous request/response (http, network, database, cache).
 * - `segmented`: asynchronous messaging, drawn as a dashed tube so fire-and-
 *   forget hops read differently from blocking calls.
 * - `twin`: replication streams, drawn as two stacked thinner pipes.
 * Every style is still ONE merged geometry, i.e. one draw call per conduit.
 */
export type FlowRailStyle = "solid" | "segmented" | "twin";

export function flowRailStyleForPort(portType: PortType): FlowRailStyle {
  if (portType === "messaging") return "segmented";
  if (portType === "replication") return "twin";
  return "solid";
}

const RAIL_DASH_LENGTH = 0.42;
const RAIL_DASH_GAP = 0.2;
const RAIL_COLLAR_SCALE = 1.55;
const RAIL_COLLAR_LENGTH = 0.11;

function pushTube(
  parts: THREE.BufferGeometry[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number
): void {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len <= 1e-4) return;
  dir.divideScalar(len);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(UP_VECTOR, dir);
  const cyl = new THREE.CylinderGeometry(
    radius,
    radius,
    len,
    RAIL_RADIAL_SEGMENTS,
    1
  );
  cyl.applyMatrix4(new THREE.Matrix4().compose(mid, quat, UNIT_SCALE));
  parts.push(cyl);
}

/**
 * Builds a merged tube (cylinders + elbow knuckles + end collars) along
 * `points`. Exported so non-`ConnectionManager` scenes (the demo rack) share
 * the same thick conduit look. The returned geometry is tracked in the
 * `"scene"` scope.
 */
export function buildFlowRailGeometry(
  points: readonly Vec3Tuple[],
  resources: IResourceManager,
  radius: number = RAIL_RADIUS,
  style: FlowRailStyle = "solid"
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const startVec = new THREE.Vector3();
  const endVec = new THREE.Vector3();
  const dirVec = new THREE.Vector3();
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();

  const twinOffset = radius * 0.78;
  const tubeRadius = style === "twin" ? radius * 0.6 : radius;
  const lanes: readonly number[] = style === "twin" ? [-twinOffset, twinOffset] : [0];

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    startVec.set(p0[0], p0[1], p0[2]);
    endVec.set(p1[0], p1[1], p1[2]);
    dirVec.subVectors(endVec, startVec);

    const segLen = dirVec.length();
    if (segLen <= 1e-4) {
      continue;
    }
    dirVec.divideScalar(segLen);

    if (style === "segmented") {
      if (segLen <= RAIL_DASH_LENGTH) {
        // Shorter than one dash: draw it whole instead of overshooting.
        pushTube(parts, startVec, endVec, tubeRadius);
        continue;
      }
      const period = RAIL_DASH_LENGTH + RAIL_DASH_GAP;
      const dashes = Math.max(1, Math.floor((segLen + RAIL_DASH_GAP) / period));
      const used = dashes * period - RAIL_DASH_GAP;
      const lead = (segLen - used) * 0.5;
      for (let d = 0; d < dashes; d++) {
        const from = Math.max(0, lead + d * period);
        tmpA.copy(startVec).addScaledVector(dirVec, from);
        tmpB.copy(startVec).addScaledVector(dirVec, Math.min(segLen, from + RAIL_DASH_LENGTH));
        pushTube(parts, tmpA, tmpB, tubeRadius);
      }
      continue;
    }

    if (style === "twin" && Math.abs(dirVec.y) > 0.9) {
      // Vertical riser: stacked lanes would coincide, so draw one full pipe.
      pushTube(parts, startVec, endVec, radius);
      continue;
    }
    // Horizontal runs stack the twin lanes vertically so they stay parallel
    // through every orthogonal turn.
    for (const lane of lanes) {
      tmpA.copy(startVec);
      tmpB.copy(endVec);
      tmpA.y += lane;
      tmpB.y += lane;
      pushTube(parts, tmpA, tmpB, tubeRadius);
    }
  }

  // Add chamfered bend knuckles at interior polyline vertices so orthogonal elbows join cleanly.
  for (let i = 1; i < points.length - 1; i++) {
    const v = points[i]!;
    const prev = points[i - 1]!;
    const next = points[i + 1]!;
    if (distance3(prev, v) <= 1e-4 || distance3(v, next) <= 1e-4) {
      continue;
    }
    // Twin pipes meet in one junction sphere that covers both lanes.
    const knuckleRadius =
      style === "twin" ? twinOffset + tubeRadius * 1.04 : tubeRadius * 1.04;
    const knuckle = new THREE.SphereGeometry(knuckleRadius, RAIL_RADIAL_SEGMENTS, 6);
    knuckle.translate(v[0], v[1], v[2]);
    parts.push(knuckle);
  }

  // Connector collars where the conduit plugs into its source and target ports.
  if (points.length >= 2) {
    const ends: readonly [Vec3Tuple, Vec3Tuple][] = [
      [points[0]!, points[1]!],
      [points[points.length - 1]!, points[points.length - 2]!],
    ];
    for (const [end, inner] of ends) {
      if (distance3(end, inner) <= RAIL_COLLAR_LENGTH * 2) continue;
      startVec.set(end[0], end[1], end[2]);
      dirVec.set(inner[0] - end[0], inner[1] - end[1], inner[2] - end[2]).normalize();
      tmpA.copy(startVec).addScaledVector(dirVec, 0.02);
      tmpB.copy(startVec).addScaledVector(dirVec, 0.02 + RAIL_COLLAR_LENGTH);
      pushTube(parts, tmpA, tmpB, radius * RAIL_COLLAR_SCALE);
    }
  }

  if (parts.length === 0) {
    const anchor = points[0] ?? [0, 0, 0];
    const fallback = new THREE.SphereGeometry(radius, 6, 4);
    fallback.translate(anchor[0], anchor[1], anchor[2]);
    return resources.track(fallback, "scene");
  }

  if (parts.length === 1) {
    return resources.track(parts[0]!, "scene");
  }

  const merged = mergeGeometries(parts, false);
  for (const tempGeo of parts) {
    tempGeo.dispose();
  }

  if (!merged) {
    const anchor = points[0] ?? [0, 0, 0];
    const fallback = new THREE.SphereGeometry(radius, 6, 4);
    fallback.translate(anchor[0], anchor[1], anchor[2]);
    return resources.track(fallback, "scene");
  }

  return resources.track(merged, "scene");
}

function buildHitMeshGeometry(
  points: readonly Vec3Tuple[],
  resources: IResourceManager
): THREE.BufferGeometry {
  const segmentGeometries: THREE.BufferGeometry[] = [];
  const startVec = new THREE.Vector3();
  const endVec = new THREE.Vector3();
  const dirVec = new THREE.Vector3();
  const midVec = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    startVec.set(p0[0], p0[1], p0[2]);
    endVec.set(p1[0], p1[1], p1[2]);
    dirVec.subVectors(endVec, startVec);

    const segLen = dirVec.length();
    if (segLen <= 1e-5) {
      continue;
    }

    dirVec.divideScalar(segLen);
    midVec.addVectors(startVec, endVec).multiplyScalar(0.5);
    quat.setFromUnitVectors(UP_VECTOR, dirVec);
    matrix.compose(midVec, quat, UNIT_SCALE);

    const cyl = new THREE.CylinderGeometry(
      HIT_TUBE_RADIUS,
      HIT_TUBE_RADIUS,
      segLen,
      HIT_TUBE_RADIAL_SEGMENTS,
      1
    );
    cyl.applyMatrix4(matrix);
    segmentGeometries.push(cyl);
  }

  if (segmentGeometries.length === 0) {
    const anchor = points[0] ?? [0, 0, 0];
    const sphere = new THREE.SphereGeometry(HIT_TUBE_RADIUS, 8, 6);
    sphere.translate(anchor[0], anchor[1], anchor[2]);
    return resources.track(sphere, "scene");
  }

  if (segmentGeometries.length === 1) {
    return resources.track(segmentGeometries[0]!, "scene");
  }

  const merged = mergeGeometries(segmentGeometries, false);
  for (const tempGeo of segmentGeometries) {
    tempGeo.dispose();
  }

  if (!merged) {
    const anchor = points[0] ?? [0, 0, 0];
    const sphere = new THREE.SphereGeometry(HIT_TUBE_RADIUS, 8, 6);
    sphere.translate(anchor[0], anchor[1], anchor[2]);
    return resources.track(sphere, "scene");
  }

  return resources.track(merged, "scene");
}

function isResourceManager(value: unknown): value is IResourceManager {
  return (
    typeof value === "object" &&
    value !== null &&
    "track" in value &&
    typeof (value as { track?: unknown }).track === "function"
  );
}

function isPrimitiveInstance(value: unknown): value is PrimitiveInstance {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    "ports" in value &&
    "getWorldPortPosition" in value
  );
}

function toPrimitiveMap(
  primitives?:
    | ReadonlyMap<string, PrimitiveInstance>
    | readonly PrimitiveInstance[]
): Map<string, PrimitiveInstance> {
  const map = new Map<string, PrimitiveInstance>();
  if (!primitives) {
    return map;
  }
  if (primitives instanceof Map) {
    for (const [id, primitive] of primitives.entries()) {
      map.set(id, primitive);
    }
    return map;
  }
  for (const primitive of primitives as readonly PrimitiveInstance[]) {
    map.set(primitive.id, primitive);
  }
  return map;
}

/**
 * Manages architectural conduits between `PrimitiveInstance` ports, enforcing
 * schema validation, protocol compatibility, port capacity limits, selection
 * highlighting, raycast hit meshes, and `"scene"`-scoped GPU disposal.
 */
export class ConnectionManager {
  private readonly resources: IResourceManager;
  private readonly parent?: THREE.Object3D;
  private readonly primitives = new Map<string, PrimitiveInstance>();
  private readonly connections = new Map<string, ManagedConnectionInstance>();
  private selectedConnectionId: string | null = null;
  private sharedChevronGeometry: THREE.ConeGeometry | null = null;
  private readonly sharedBaseChevronMaterials = new Map<
    PortType,
    THREE.MeshBasicMaterial
  >();
  private sharedSelectedChevronMaterial: THREE.MeshBasicMaterial | null = null;
  private readonly sharedBaseRailMaterials = new Map<
    PortType,
    THREE.MeshBasicMaterial
  >();
  private readonly sharedConnectedRailMaterials = new Map<
    PortType,
    THREE.MeshBasicMaterial
  >();
  private sharedSelectedRailMaterial: THREE.MeshBasicMaterial | null = null;

  constructor(
    resources: IResourceManager,
    options?: Omit<ConnectionManagerOptions, "resources">
  );
  constructor(options: ConnectionManagerOptions);
  constructor(
    resourcesOrOptions: IResourceManager | ConnectionManagerOptions,
    maybeOptions?: Omit<ConnectionManagerOptions, "resources">
  ) {
    const opts: ConnectionManagerOptions = isResourceManager(resourcesOrOptions)
      ? { resources: resourcesOrOptions, ...maybeOptions }
      : resourcesOrOptions;

    this.resources = opts.resources;
    this.parent = opts.parent;
    if (opts.primitives) {
      const initial = toPrimitiveMap(opts.primitives);
      for (const [id, primitive] of initial.entries()) {
        this.primitives.set(id, primitive);
      }
    }
  }

  public registerPrimitive(primitive: PrimitiveInstance): void {
    this.primitives.set(primitive.id, primitive);
  }

  public registerPrimitives(primitives: Iterable<PrimitiveInstance>): void {
    for (const primitive of primitives) {
      this.primitives.set(primitive.id, primitive);
    }
  }

  public createConnection(
    definition: unknown,
    sourcePrimitive?: PrimitiveInstance,
    targetPrimitive?: PrimitiveInstance
  ): ManagedConnectionInstance;
  public createConnection(
    definition: unknown,
    primitivesLookup:
      | ReadonlyMap<string, PrimitiveInstance>
      | readonly PrimitiveInstance[]
  ): ManagedConnectionInstance;
  public createConnection(
    definition: unknown,
    sourceOrLookup?:
      | PrimitiveInstance
      | ReadonlyMap<string, PrimitiveInstance>
      | readonly PrimitiveInstance[],
    maybeTarget?: PrimitiveInstance
  ): ManagedConnectionInstance {
    let def: ConnectionDefinition;
    try {
      def = validateConnectionDefinition(definition);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Invalid connection definition";
      throw new ConnectionValidationError(
        `Connection definition validation failed: ${message}`,
        { code: "INVALID_DEFINITION" }
      );
    }

    if (this.connections.has(def.id)) {
      throw new ConnectionValidationError(
        `Connection "${def.id}" already exists.`,
        {
          code: "DUPLICATE_CONNECTION",
          connectionId: def.id,
          sourcePrimitiveId: def.sourcePrimitiveId,
          sourcePortId: def.sourcePortId,
          targetPrimitiveId: def.targetPrimitiveId,
          targetPortId: def.targetPortId,
        }
      );
    }

    const { sourcePrimitive, targetPrimitive } = this.resolvePrimitivesForDef(
      def,
      sourceOrLookup,
      maybeTarget
    );

    const sourcePort = findPrimitivePort(sourcePrimitive, def.sourcePortId);
    if (!sourcePort) {
      throw new ConnectionValidationError(
        `Source port "${def.sourcePortId}" does not exist on primitive "${sourcePrimitive.id}".`,
        {
          code: "MISSING_PORT",
          connectionId: def.id,
          sourcePrimitiveId: def.sourcePrimitiveId,
          sourcePortId: def.sourcePortId,
          targetPrimitiveId: def.targetPrimitiveId,
          targetPortId: def.targetPortId,
        }
      );
    }

    const targetPort = findPrimitivePort(targetPrimitive, def.targetPortId);
    if (!targetPort) {
      throw new ConnectionValidationError(
        `Target port "${def.targetPortId}" does not exist on primitive "${targetPrimitive.id}".`,
        {
          code: "MISSING_PORT",
          connectionId: def.id,
          sourcePrimitiveId: def.sourcePrimitiveId,
          sourcePortId: def.sourcePortId,
          targetPrimitiveId: def.targetPrimitiveId,
          targetPortId: def.targetPortId,
        }
      );
    }

    const compatibility = arePortsCompatible(sourcePort, targetPort);
    if (!compatibility.compatible) {
      throw new ConnectionValidationError(
        compatibility.reason ??
          `Ports "${sourcePrimitive.id}.${sourcePort.id}" and "${targetPrimitive.id}.${targetPort.id}" are incompatible.`,
        {
          code: "INCOMPATIBLE_PORTS",
          connectionId: def.id,
          sourcePrimitiveId: def.sourcePrimitiveId,
          sourcePortId: def.sourcePortId,
          targetPrimitiveId: def.targetPrimitiveId,
          targetPortId: def.targetPortId,
        }
      );
    }

    this.assertPortCapacity(def, sourcePrimitive.id, sourcePort, "source");
    this.assertPortCapacity(def, targetPrimitive.id, targetPort, "target");

    let endpoints;
    try {
      endpoints = resolvePortWorldEndpoints(
        sourcePrimitive,
        def.sourcePortId,
        targetPrimitive,
        def.targetPortId
      );
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Port endpoint resolution failed";
      throw new ConnectionValidationError(reason, {
        code: "PORT_RESOLUTION_FAILED",
        connectionId: def.id,
        sourcePrimitiveId: def.sourcePrimitiveId,
        sourcePortId: def.sourcePortId,
        targetPrimitiveId: def.targetPrimitiveId,
        targetPortId: def.targetPortId,
      });
    }

    const points = computeConduitRoute(
      endpoints.sourcePosition,
      endpoints.targetPosition,
      endpoints.sourceNormal,
      endpoints.targetNormal,
      def.routingStyle ?? "elbow",
      def.waypoints
    );

    const instance = this.buildConnectionInstance(
      def,
      endpoints.sourcePort,
      endpoints.targetPort,
      points
    );

    this.connections.set(def.id, instance);
    if (this.parent) {
      this.parent.add(instance.root);
    }

    return instance;
  }

  public addConnection(
    definition: unknown,
    sourcePrimitive?: PrimitiveInstance,
    targetPrimitive?: PrimitiveInstance
  ): ManagedConnectionInstance;
  public addConnection(
    definition: unknown,
    primitivesLookup:
      | ReadonlyMap<string, PrimitiveInstance>
      | readonly PrimitiveInstance[]
  ): ManagedConnectionInstance;
  public addConnection(
    definition: unknown,
    sourceOrLookup?:
      | PrimitiveInstance
      | ReadonlyMap<string, PrimitiveInstance>
      | readonly PrimitiveInstance[],
    maybeTarget?: PrimitiveInstance
  ): ManagedConnectionInstance {
    if (isPrimitiveInstance(sourceOrLookup) || sourceOrLookup === undefined) {
      return this.createConnection(definition, sourceOrLookup, maybeTarget);
    }
    return this.createConnection(definition, sourceOrLookup);
  }

  public getConnection(id: string): ManagedConnectionInstance | undefined {
    return this.connections.get(id);
  }

  public listConnections(): readonly ManagedConnectionInstance[] {
    return Array.from(this.connections.values());
  }

  public getConnectionsForPrimitive(
    primitiveId: string
  ): readonly ManagedConnectionInstance[] {
    const matches: ManagedConnectionInstance[] = [];
    for (const connection of this.connections.values()) {
      const { sourcePrimitiveId, targetPrimitiveId } = connection.definition;
      if (
        sourcePrimitiveId === primitiveId ||
        targetPrimitiveId === primitiveId
      ) {
        matches.push(connection);
      }
    }
    return matches;
  }

  public getPortUsage(primitiveId: string, portId: string): number {
    let used = 0;
    for (const connection of this.connections.values()) {
      const {
        sourcePrimitiveId,
        sourcePortId,
        targetPrimitiveId,
        targetPortId,
      } = connection.definition;

      if (sourcePrimitiveId === primitiveId && sourcePortId === portId) {
        used += 1;
      }
      if (targetPrimitiveId === primitiveId && targetPortId === portId) {
        used += 1;
      }
    }
    return used;
  }

  public setSelectedConnection(id: string | null): void {
    if (this.selectedConnectionId && this.selectedConnectionId !== id) {
      const previous = this.connections.get(this.selectedConnectionId);
      previous?.setSelected(false);
    }

    if (id === null) {
      this.selectedConnectionId = null;
      return;
    }

    const next = this.connections.get(id);
    if (!next) {
      this.selectedConnectionId = null;
      return;
    }

    this.selectedConnectionId = id;
    next.setSelected(true);
  }

  public getSelectedConnectionId(): string | null {
    return this.selectedConnectionId;
  }

  public removeConnection(id: string): boolean {
    const existing = this.connections.get(id);
    if (!existing) {
      return false;
    }

    if (this.selectedConnectionId === id) {
      this.selectedConnectionId = null;
    }

    this.connections.delete(id);
    existing.dispose();
    return true;
  }

  public disposeAll(): void {
    const snapshot = Array.from(this.connections.values());
    this.connections.clear();
    this.selectedConnectionId = null;

    for (const connection of snapshot) {
      connection.dispose();
    }

    this.sharedChevronGeometry?.dispose();
    this.sharedChevronGeometry = null;

    for (const mat of this.sharedBaseChevronMaterials.values()) {
      mat.dispose();
    }
    this.sharedBaseChevronMaterials.clear();

    this.sharedSelectedChevronMaterial?.dispose();
    this.sharedSelectedChevronMaterial = null;

    for (const mat of this.sharedBaseRailMaterials.values()) {
      mat.dispose();
    }
    this.sharedBaseRailMaterials.clear();

    for (const mat of this.sharedConnectedRailMaterials.values()) {
      mat.dispose();
    }
    this.sharedConnectedRailMaterials.clear();

    this.sharedSelectedRailMaterial?.dispose();
    this.sharedSelectedRailMaterial = null;


    this.primitives.clear();
  }

  private getSharedChevronGeometry(): THREE.ConeGeometry {
    if (!this.sharedChevronGeometry) {
      this.sharedChevronGeometry = this.resources.track(
        new THREE.ConeGeometry(
          CHEVRON_RADIUS,
          CHEVRON_HEIGHT,
          CHEVRON_RADIAL_SEGMENTS
        ),
        "scene"
      );
    }
    return this.sharedChevronGeometry;
  }

  private getSharedBaseChevronMaterial(
    portType: PortType
  ): THREE.MeshBasicMaterial {
    let mat = this.sharedBaseChevronMaterials.get(portType);
    if (!mat) {
      mat = this.resources.track(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(PORT_TYPE_COLORS[portType]),
        }),
        "scene"
      );
      this.sharedBaseChevronMaterials.set(portType, mat);
    }
    return mat;
  }

  private getSharedSelectedChevronMaterial(): THREE.MeshBasicMaterial {
    if (!this.sharedSelectedChevronMaterial) {
      this.sharedSelectedChevronMaterial = this.resources.track(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(CONDUIT_SELECTED_COLOR),
        }),
        "scene"
      );
    }
    return this.sharedSelectedChevronMaterial;
  }

  private getSharedBaseRailMaterial(
    portType: PortType
  ): THREE.MeshBasicMaterial {
    let mat = this.sharedBaseRailMaterials.get(portType);
    if (!mat) {
      // Idle conduits: opaque but muted toward paper so the active hop stands out.
      mat = this.resources.track(
        applyInkRim(
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(PORT_TYPE_COLORS[portType]).lerp(
              new THREE.Color(FLOW_PAPER),
              FLOW_IDLE_CORE_PAPER_BLEND
            ),
          })
        ),
        "scene"
      );
      this.sharedBaseRailMaterials.set(portType, mat);
    }
    return mat;
  }

  private getSharedConnectedRailMaterial(
    portType: PortType
  ): THREE.MeshBasicMaterial {
    let mat = this.sharedConnectedRailMaterials.get(portType);
    if (!mat) {
      // Active hop: full-strength semantic color. Untyped (generic) conduits —
      // e.g. LLD internals — would stay slate grey, so an active generic hop
      // takes the request blue instead.
      mat = this.resources.track(
        applyInkRim(
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(
              portType === "generic"
                ? FLOW_SEMANTIC_COLORS.request
                : PORT_TYPE_COLORS[portType]
            ),
          })
        ),
        "scene"
      );
      this.sharedConnectedRailMaterials.set(portType, mat);
    }
    return mat;
  }

  private getSharedSelectedRailMaterial(): THREE.MeshBasicMaterial {
    if (!this.sharedSelectedRailMaterial) {
      this.sharedSelectedRailMaterial = this.resources.track(
        applyInkRim(
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(CONDUIT_SELECTED_COLOR),
          })
        ),
        "scene"
      );
    }
    return this.sharedSelectedRailMaterial;
  }

  private resolvePrimitivesForDef(
    def: ConnectionDefinition,
    sourceOrLookup?:
      | PrimitiveInstance
      | ReadonlyMap<string, PrimitiveInstance>
      | readonly PrimitiveInstance[],
    maybeTarget?: PrimitiveInstance
  ): {
    readonly sourcePrimitive: PrimitiveInstance;
    readonly targetPrimitive: PrimitiveInstance;
  } {
    let sourcePrimitive: PrimitiveInstance | undefined;
    let targetPrimitive: PrimitiveInstance | undefined;

    if (isPrimitiveInstance(sourceOrLookup)) {
      sourcePrimitive = sourceOrLookup;
      targetPrimitive = maybeTarget ?? this.primitives.get(def.targetPrimitiveId);
    } else if (sourceOrLookup !== undefined) {
      const lookup = toPrimitiveMap(sourceOrLookup);
      sourcePrimitive = lookup.get(def.sourcePrimitiveId);
      targetPrimitive = lookup.get(def.targetPrimitiveId);
    } else {
      sourcePrimitive = this.primitives.get(def.sourcePrimitiveId);
      targetPrimitive = this.primitives.get(def.targetPrimitiveId);
    }

    if (!sourcePrimitive || sourcePrimitive.id !== def.sourcePrimitiveId) {
      throw new ConnectionValidationError(
        `Unknown sourcePrimitiveId "${def.sourcePrimitiveId}" for connection "${def.id}".`,
        {
          code: "MISSING_PRIMITIVE",
          connectionId: def.id,
          sourcePrimitiveId: def.sourcePrimitiveId,
          sourcePortId: def.sourcePortId,
          targetPrimitiveId: def.targetPrimitiveId,
          targetPortId: def.targetPortId,
        }
      );
    }

    if (!targetPrimitive || targetPrimitive.id !== def.targetPrimitiveId) {
      throw new ConnectionValidationError(
        `Unknown targetPrimitiveId "${def.targetPrimitiveId}" for connection "${def.id}".`,
        {
          code: "MISSING_PRIMITIVE",
          connectionId: def.id,
          sourcePrimitiveId: def.sourcePrimitiveId,
          sourcePortId: def.sourcePortId,
          targetPrimitiveId: def.targetPrimitiveId,
          targetPortId: def.targetPortId,
        }
      );
    }

    return { sourcePrimitive, targetPrimitive };
  }

  private assertPortCapacity(
    def: ConnectionDefinition,
    primitiveId: string,
    port: PrimitivePort,
    role: "source" | "target"
  ): void {
    const usedConnections = this.getPortUsage(primitiveId, port.id);
    if (usedConnections >= port.capacity) {
      throw new ConnectionValidationError(
        `Port "${primitiveId}.${port.id}" (${role}) has reached its capacity (${usedConnections}/${port.capacity}).`,
        {
          code: "PORT_CAPACITY_EXCEEDED",
          connectionId: def.id,
          sourcePrimitiveId: def.sourcePrimitiveId,
          sourcePortId: def.sourcePortId,
          targetPrimitiveId: def.targetPrimitiveId,
          targetPortId: def.targetPortId,
        }
      );
    }
  }

  private buildConnectionInstance(
    def: ConnectionDefinition,
    sourcePort: PrimitivePort,
    targetPort: PrimitivePort,
    points: readonly Vec3Tuple[]
  ): ManagedConnectionInstance {
    const root = new THREE.Group();
    root.name = `connection-${def.id}`;
    root.userData.connectionId = def.id;
    root.userData.portType = sourcePort.portType;
    if (def.label) {
      root.userData.label = def.label;
    }

    const baseColor = PORT_TYPE_COLORS[sourcePort.portType];
    const baseLineMaterial = this.resources.track(
      new THREE.LineDashedMaterial({
        color: new THREE.Color(baseColor),
        transparent: true,
        opacity: 0.94,
        dashSize: 0.18,
        gapSize: 0.07,
      }),
      "scene"
    );

    const connectedLineMaterial = this.resources.track(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(baseColor),
        transparent: false,
        opacity: 1,
      }),
      "scene"
    );

    const selectedLineMaterial = this.resources.track(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(CONDUIT_SELECTED_COLOR),
        transparent: false,
        opacity: 1,
      }),
      "scene"
    );

    const railGeometry = buildFlowRailGeometry(
      points,
      this.resources,
      RAIL_RADIUS,
      flowRailStyleForPort(sourcePort.portType)
    );
    const baseRailMaterial = this.getSharedBaseRailMaterial(
      sourcePort.portType
    );
    const connectedRailMaterial = this.getSharedConnectedRailMaterial(
      sourcePort.portType
    );
    const selectedRailMaterial = this.getSharedSelectedRailMaterial();

    const railMesh = new THREE.Mesh(railGeometry, baseRailMaterial);
    railMesh.name = `connection-rail-${def.id}`;
    railMesh.castShadow = false;
    railMesh.receiveShadow = false;
    railMesh.renderOrder = 1;
    railMesh.userData.connectionId = def.id;
    root.add(railMesh);


    // Scrolling flow chevrons for active / highlighted / selected hops are
    // drawn by the simulation overlay's single shared InstancedMesh, so a
    // conduit adds no chevron-strip draw call of its own.

    // Legacy 1px dashed centre line: kept for its material state (selection /
    // focus bookkeeping) but not drawn — WebGL clamps lines to 1px and the
    // thick inked rail already carries the conduit, so drawing it only cost a
    // draw call per connection.
    const line: THREE.Line = createDashedConduit(
      points,
      baseLineMaterial,
      this.resources,
      `connection-line-${def.id}`
    );
    line.renderOrder = 2;
    line.visible = false;
    line.userData.connectionId = def.id;
    root.add(line);

    const {
      position: midpoint,
      tangent,
      totalLength,
    } = samplePolylineAtFraction(points, 0.5);

    const chevronGeometry = this.getSharedChevronGeometry();
    const baseChevronMaterial = this.getSharedBaseChevronMaterial(
      sourcePort.portType
    );
    const selectedChevronMaterial = this.getSharedSelectedChevronMaterial();

    const chevronMesh = new THREE.Mesh(chevronGeometry, baseChevronMaterial);
    chevronMesh.name = `connection-chevron-${def.id}`;
    chevronMesh.position.set(midpoint[0], midpoint[1], midpoint[2]);
    chevronMesh.quaternion.setFromUnitVectors(
      UP_VECTOR,
      new THREE.Vector3(tangent[0], tangent[1], tangent[2]).normalize()
    );
    chevronMesh.castShadow = false;
    chevronMesh.receiveShadow = false;
    chevronMesh.renderOrder = 3;
    chevronMesh.userData.connectionId = def.id;
    root.add(chevronMesh);

    let secondaryChevronMesh: THREE.Mesh | null = null;
    if (totalLength >= SECONDARY_CHEVRON_MIN_LENGTH) {
      const tailSample = samplePolylineAtFraction(points, 0.8);
      secondaryChevronMesh = new THREE.Mesh(
        chevronGeometry,
        baseChevronMaterial
      );
      secondaryChevronMesh.name = `connection-chevron-tail-${def.id}`;
      secondaryChevronMesh.position.set(
        tailSample.position[0],
        tailSample.position[1],
        tailSample.position[2]
      );
      secondaryChevronMesh.quaternion.setFromUnitVectors(
        UP_VECTOR,
        new THREE.Vector3(
          tailSample.tangent[0],
          tailSample.tangent[1],
          tailSample.tangent[2]
        ).normalize()
      );
      secondaryChevronMesh.scale.setScalar(SECONDARY_CHEVRON_SCALE);
      secondaryChevronMesh.castShadow = false;
      secondaryChevronMesh.receiveShadow = false;
      secondaryChevronMesh.renderOrder = 3;
      secondaryChevronMesh.userData.connectionId = def.id;
      root.add(secondaryChevronMesh);
    }

    const hitGeometry = buildHitMeshGeometry(points, this.resources);
    const hitMaterial = this.resources.track(
      new THREE.MeshBasicMaterial({
        visible: false,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        colorWrite: false,
      }),
      "scene"
    );

    const hitMesh = new THREE.Mesh(hitGeometry, hitMaterial);
    hitMesh.name = `connection-hit-${def.id}`;
    hitMesh.visible = true;
    hitMesh.castShadow = false;
    hitMesh.receiveShadow = false;
    hitMesh.userData.connectionId = def.id;
    root.add(hitMesh);

    const labelAnchor: Vec3Tuple = cloneTuple(midpoint);
    let disposed = false;

    const syncHighlightAndDimState = (): void => {
      if (disposed) {
        return;
      }
      const isSelected = root.userData.selected === true;
      // `flowActive` is set by the simulation overlay for hops carrying packets.
      const isConnected =
        root.userData.highlightConnected === true ||
        root.userData.flowActive === true;
      const isDimmed = root.userData.dimmed === true;

      if (isSelected) {
        line.material = selectedLineMaterial;
        railMesh.material = selectedRailMaterial;
        chevronMesh.material = selectedChevronMaterial;
        chevronMesh.scale.setScalar(1.24);
        if (secondaryChevronMesh) {
          secondaryChevronMesh.material = selectedChevronMaterial;
          secondaryChevronMesh.scale.setScalar(SECONDARY_CHEVRON_SCALE * 1.18);
        }
        return;
      }

      if (isDimmed) {
        // SelectionFocusController swaps dimmed materials onto line/meshes; keep scale understated.
        chevronMesh.scale.setScalar(0.88);
        if (secondaryChevronMesh) {
          secondaryChevronMesh.scale.setScalar(SECONDARY_CHEVRON_SCALE * 0.86);
        }
        return;
      }

      if (isConnected) {
        line.material = connectedLineMaterial;
        railMesh.material = connectedRailMaterial;
        chevronMesh.material = baseChevronMaterial;
        chevronMesh.scale.setScalar(1.16);
        if (secondaryChevronMesh) {
          secondaryChevronMesh.material = baseChevronMaterial;
          secondaryChevronMesh.scale.setScalar(SECONDARY_CHEVRON_SCALE * 1.12);
        }
        return;
      }

      line.material = baseLineMaterial;
      railMesh.material = baseRailMaterial;
      chevronMesh.material = baseChevronMaterial;
      chevronMesh.scale.setScalar(1);
      if (secondaryChevronMesh) {
        secondaryChevronMesh.material = baseChevronMaterial;
        secondaryChevronMesh.scale.setScalar(SECONDARY_CHEVRON_SCALE);
      }
    };

    railMesh.onBeforeRender = syncHighlightAndDimState;
    syncHighlightAndDimState();

    root.updateMatrixWorld(true);

    return {
      id: def.id,
      definition: def,
      sourcePort,
      targetPort,
      root,
      points,
      line,
      chevronMesh,
      railMesh,
      secondaryChevronMesh,
      hitMesh,
      getLabelAnchor(): Vec3Tuple {
        return [labelAnchor[0], labelAnchor[1], labelAnchor[2]];
      },
      setSelected(selected: boolean): void {
        if (disposed) {
          return;
        }
        root.userData.selected = selected;
        syncHighlightAndDimState();
      },
      refreshVisualState(): void {
        syncHighlightAndDimState();
      },
      dispose(): void {
        if (disposed) {
          return;
        }
        disposed = true;
        railMesh.onBeforeRender = () => {};
        root.removeFromParent();
        line.geometry.dispose();
        baseLineMaterial.dispose();
        connectedLineMaterial.dispose();
        selectedLineMaterial.dispose();
        railGeometry.dispose();
        hitGeometry.dispose();
        hitMaterial.dispose();
      },
    };
  }
}
