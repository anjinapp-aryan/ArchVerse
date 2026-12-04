import * as THREE from "three";
import type { IResourceManager } from "@/engine/core/engineTypes";
import {
  createChevronGeometry,
  writeChevronsAlongPolyline,
} from "@/engine/primitives/flowChevrons";
import {
  FLOW_ACTIVE_CHEVRONS,
  FLOW_CHEVRON_COLOR,
  FLOW_CONDUIT,
  FLOW_INK,
  FLOW_PACKET,
  FLOW_SEMANTIC_COLORS,
  polylineLength,
  samplePolylineAtDistance,
} from "@/engine/primitives/flowStyle";
import type {
  ConnectionInstance,
  PrimitiveHealthState,
  PrimitiveInstance,
  PrimitiveSimulationBinding,
} from "@/engine/primitives/primitiveTypes";
import type {
  SimulationFrameState,
  SimulationHealth,
  SimulationPacket,
  SimulationPacketStatus,
} from "@/engine/simulation/simulationTypes";

export const MAX_PACKET_INSTANCES = 64;
export const RECOVERING_WINDOW_MS = 1500;
const PACKET_Y_OFFSET = 0.06;
const HALO_Y_OFFSET = -0.015;
const BEACON_Y_OFFSET = 0.012;
const TANGENT_DELTA = 0.02;
const FORWARD_Z = new THREE.Vector3(0, 0, 1);
/** Node status ring radii (was 1.16..1.32: ~half the band width now). */
export const BEACON_RING = { inner: 1.2, outer: 1.28 } as const;
/** How far idle status rings are blended toward the paper colour. */
export const BEACON_IDLE_PAPER_BLEND = 0.62;
const BEACON_PAPER = new THREE.Color("#f8f9fb");

export const DEMO_NODE_IDS = [
  "ingress-gateway",
  "compute-rack",
  "cache-node",
  "storage-stack",
] as const;

export const DEMO_NODE_POSITIONS: Readonly<
  Record<string, readonly [number, number, number]>
> = {
  "ingress-gateway": [-4.0, 0.04, 1.4],
  "compute-rack": [0, 0.04, 0],
  "cache-node": [3.8, 0.04, -1.4],
  "storage-stack": [3.8, 0.04, 1.8],
};

export const DEMO_CONDUIT_ROUTES: Readonly<
  Record<string, readonly (readonly [number, number, number])[]>
> = {
  "conduit-ingress-to-rack": [
    [-3.2, 0.08, 1.4],
    [-1.85, 0.08, 1.4],
    [-1.85, 0.08, 0.3],
    [-1.06, 0.08, 0.3],
  ],
  "conduit-rack-to-cache": [
    [1.06, 0.08, -0.35],
    [2.15, 0.08, -0.35],
    [2.15, 0.08, -1.4],
    [3.05, 0.08, -1.4],
  ],
  "conduit-rack-to-storage": [
    [1.06, 0.08, 0.35],
    [2.15, 0.08, 0.35],
    [2.15, 0.08, 1.8],
    [2.95, 0.08, 1.8],
  ],
  "conduit-cache-to-storage": [
    [3.8, 0.08, -0.76],
    [3.8, 0.08, 1.12],
  ],
};

export interface VisualPacketDatum {
  readonly id: string;
  readonly position: [number, number, number];
  readonly colorHex: string;
  readonly scale: number;
  readonly status: SimulationPacketStatus;
  readonly direction?: "forward" | "return";
  readonly tangent?: readonly [number, number, number];
}

export interface VisualNodeHealthDatum {
  readonly nodeId: string;
  readonly label: string;
  readonly position: readonly [number, number, number];
  readonly health: SimulationHealth;
  readonly colorHex: string;
  readonly queueDepth: number;
  readonly maxQueueCapacity: number;
  readonly utilization: number;
}

export type ConduitRouteTarget = Pick<
  ConnectionInstance,
  "id" | "points" | "definition"
>;

export interface VisualPacketMappingOptions {
  readonly nodePositions?: Readonly<
    Record<string, readonly [number, number, number]>
  >;
  readonly simulationConnectionAliases?: Readonly<Record<string, string>>;
  readonly connections?: readonly ConduitRouteTarget[];
}

export interface SimulationVisualOverlayOptions {
  readonly nodePositions?: Readonly<
    Record<string, readonly [number, number, number]>
  >;
  readonly enableNodeBeacons?: boolean;
  readonly connections?: readonly ConduitRouteTarget[];
  readonly primitives?: readonly PrimitiveInstance[];
  readonly simulationConnectionAliases?: Readonly<Record<string, string>>;
}

const HEALTH_COLOR_MAP: Readonly<Record<SimulationHealth, string>> = {
  healthy: "#10b981",
  degraded: "#f59e0b",
  offline: "#ef4444",
};

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

/**
 * Builds a lookup table mapping both `connection.id` and
 * `connection.definition.simulationConnectionId` (when defined) to conduit
 * polyline points.
 */
export function buildConduitRoutesMap(
  connections: readonly ConduitRouteTarget[]
): Record<string, readonly (readonly [number, number, number])[]> {
  const routes: Record<string, readonly (readonly [number, number, number])[]> =
    {};

  for (const conn of connections) {
    routes[conn.id] = conn.points;
    const simConnId = conn.definition.simulationConnectionId;
    if (simConnId && simConnId.length > 0) {
      routes[simConnId] = conn.points;
    }
  }

  return routes;
}

/**
 * Collects node IDs that experienced a `NODE_RECOVERED` event inside the recent
 * recovery window `[currentMs - windowMs, currentMs]`.
 */
function collectRecentlyRecoveredNodeIds(
  frame: SimulationFrameState,
  prevFrame?: SimulationFrameState,
  windowMs = RECOVERING_WINDOW_MS
): Set<string> {
  const recovered = new Set<string>();
  const currentMs = frame.time.currentMs;
  const minTimeMs = currentMs - windowMs;

  const eventSource =
    frame.events.length > 0 ? frame.events : frame.recentEvents;
  for (const event of eventSource) {
    if (
      event.type === "NODE_RECOVERED" &&
      event.timestampMs >= minTimeMs &&
      event.timestampMs <= currentMs
    ) {
      recovered.add(event.nodeId);
    }
  }

  if (prevFrame) {
    for (const [nodeId, currentState] of Object.entries(frame.nodes)) {
      if (currentState.metrics.health !== "healthy") {
        continue;
      }
      const prevState = prevFrame.nodes[nodeId];
      if (
        prevState &&
        (prevState.metrics.health === "offline" ||
          prevState.metrics.health === "degraded")
      ) {
        recovered.add(nodeId);
      }
    }
  }

  return recovered;
}

/**
 * Maps `SimulationFrameState` node telemetry onto `PrimitiveInstance` bindings
 * by matching `primitive.simulationNodeId` -> `frame.nodes[id]`.
 *
 * Detects `"recovering"` when a currently healthy node had a `NODE_RECOVERED`
 * event within the last `1500ms` (or transitioned from non-healthy in
 * `prevFrame`). Missing simulation node entries return safe zeroed healthy
 * defaults without throwing, while primitives without `simulationNodeId` are
 * skipped cleanly.
 */
export function mapSimulationToPrimitiveBindings(
  frame: SimulationFrameState,
  primitives: readonly PrimitiveInstance[],
  prevFrame?: SimulationFrameState
): readonly PrimitiveSimulationBinding[] {
  const recoveredNodeIds = collectRecentlyRecoveredNodeIds(frame, prevFrame);
  const bindings: PrimitiveSimulationBinding[] = [];

  for (const primitive of primitives) {
    const simNodeId = primitive.simulationNodeId;
    if (!simNodeId || simNodeId.length === 0) {
      continue;
    }

    const node = frame.nodes[simNodeId];
    if (!node) {
      bindings.push({
        primitiveId: primitive.id,
        simulationNodeId: simNodeId,
        health: "healthy",
        activeCount: 0,
        queueDepth: 0,
        maxQueueCapacity: 0,
        utilization: 0,
        processingLatencyMs: 0,
        requestCount: 0,
        errorCount: 0,
      });
      continue;
    }

    const rawHealth = node.metrics.health;
    const health: PrimitiveHealthState =
      rawHealth === "healthy" && recoveredNodeIds.has(simNodeId)
        ? "recovering"
        : rawHealth;

    bindings.push({
      primitiveId: primitive.id,
      simulationNodeId: simNodeId,
      health,
      activeCount: node.metrics.activeCount,
      queueDepth: node.metrics.queueDepth,
      maxQueueCapacity: node.metrics.maxQueueCapacity,
      utilization: node.metrics.utilization,
      processingLatencyMs: node.metrics.processingLatencyMs,
      requestCount: node.metrics.requestCount,
      errorCount: node.metrics.errorCount,
    });
  }

  return bindings;
}

/**
 * Computes and applies simulation bindings to all matching `PrimitiveInstance`
 * objects via `primitive.applySimulationBinding?.(binding)`.
 */
export function bindSimulationToPrimitives(
  frame: SimulationFrameState,
  primitives: readonly PrimitiveInstance[],
  prevFrame?: SimulationFrameState
): void {
  if (primitives.length === 0) {
    return;
  }

  const bindings = mapSimulationToPrimitiveBindings(
    frame,
    primitives,
    prevFrame
  );
  const byPrimitiveId = new Map<string, PrimitiveInstance>();
  for (const primitive of primitives) {
    byPrimitiveId.set(primitive.id, primitive);
  }

  for (const binding of bindings) {
    const primitive = byPrimitiveId.get(binding.primitiveId);
    if (!primitive) {
      continue;
    }
    primitive.applySimulationBinding?.(binding);

    // Deterministic simulation-clock pulse on the grounded health beacon bar.
    const beacon = primitive.root.getObjectByName("health-indicator-beacon");
    if (beacon) {
      const isAlert =
        binding.health === "offline" ||
        binding.health === "degraded" ||
        binding.health === "recovering";
      if (binding.activeCount > 0 || isAlert) {
        const phase =
          (Math.sin((frame.time.currentMs / 180) * Math.PI) + 1) * 0.5;
        const loadBoost = Math.min(0.18, Math.max(0, binding.utilization) * 0.18);
        if (binding.health === "offline") {
          beacon.scale.set(1.18, 1.35 + phase * 0.35, 1.3);
        } else if (binding.health === "degraded") {
          beacon.scale.set(1.12, 1.2 + phase * 0.3, 1.2);
        } else {
          beacon.scale.set(1 + loadBoost, 1 + phase * 0.25, 1 + loadBoost * 0.7);
        }
      } else {
        beacon.scale.set(1, 1, 1);
      }
    }
  }
}

/**
 * Interpolates a 3D coordinate along a multi-segment polyline using arc-length
 * parameterization. When `reverse` is true, traverses from end to start.
 */
export function interpolatePolyline(
  points: readonly (readonly [number, number, number])[],
  progress: number,
  reverse = false
): [number, number, number] {
  if (points.length === 0) {
    return [0, 0, 0];
  }
  const first = points[0]!;
  if (points.length === 1) {
    return [first[0], first[1], first[2]];
  }

  const clamped = clampUnit(progress);
  const t = reverse ? 1 - clamped : clamped;

  if (t <= 0) {
    return [first[0], first[1], first[2]];
  }
  const last = points[points.length - 1]!;
  if (t >= 1) {
    return [last[0], last[1], last[2]];
  }

  const segmentLengths: number[] = [];
  let totalLength = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    segmentLengths.push(len);
    totalLength += len;
  }

  if (totalLength <= 0) {
    return [first[0], first[1], first[2]];
  }

  const targetDist = t * totalLength;
  let traversed = 0;

  for (let i = 0; i < segmentLengths.length; i++) {
    const segLen = segmentLengths[i]!;
    const a = points[i]!;
    const b = points[i + 1]!;

    if (traversed + segLen >= targetDist || i === segmentLengths.length - 1) {
      const localT = segLen > 0 ? clampUnit((targetDist - traversed) / segLen) : 0;
      return [
        a[0] + (b[0] - a[0]) * localT,
        a[1] + (b[1] - a[1]) * localT,
        a[2] + (b[2] - a[2]) * localT,
      ];
    }
    traversed += segLen;
  }

  return [last[0], last[1], last[2]];
}

export const ASYNC_BACKGROUND_CONNECTION_IDS: ReadonlySet<string> = new Set([
  "conn-order-broker",
  "conn-broker-queue",
  "conn-queue-worker",
  "conn-worker-replica",
  "conn-db-replica",
]);

function computePolylineTangent(
  points: readonly (readonly [number, number, number])[],
  progress: number,
  reverse: boolean
): readonly [number, number, number] {
  const clamped = clampUnit(progress);
  const tPrev = Math.max(0, clamped - TANGENT_DELTA);
  const tNext = Math.min(1, clamped + TANGENT_DELTA);

  const pPrev = interpolatePolyline(points, tPrev, reverse);
  const pNext = interpolatePolyline(points, tNext, reverse);
  const dx = pNext[0] - pPrev[0];
  const dy = pNext[1] - pPrev[1];
  const dz = pNext[2] - pPrev[2];
  const len = Math.hypot(dx, dy, dz);

  if (!Number.isFinite(len) || len <= 1e-6) {
    if (points.length >= 2) {
      const start = reverse ? points[points.length - 1]! : points[0]!;
      const end = reverse ? points[0]! : points[points.length - 1]!;
      const fx = end[0] - start[0];
      const fy = end[1] - start[1];
      const fz = end[2] - start[2];
      const fLen = Math.hypot(fx, fy, fz);
      if (fLen > 1e-6) {
        return [fx / fLen, fy / fLen, fz / fLen];
      }
    }
    return [0, 0, 1];
  }

  return [dx / len, dy / len, dz / len];
}

function resolvePacketStyle(
  status: SimulationPacketStatus,
  direction: "forward" | "return",
  connectionId: string
): { readonly colorHex: string; readonly scale: number } {
  if (status === "failed") {
    return { colorHex: "#dc2626", scale: 1.15 };
  }
  if (status === "delayed") {
    return { colorHex: "#d97706", scale: 1.1 };
  }
  if (direction === "return" || status === "completed") {
    return { colorHex: "#059669", scale: 0.95 };
  }
  if (
    status === "in-flight" &&
    direction === "forward" &&
    ASYNC_BACKGROUND_CONNECTION_IDS.has(connectionId)
  ) {
    return { colorHex: "#7c3aed", scale: 1.0 };
  }
  return { colorHex: "#2563eb", scale: 1.0 };
}

function resolveRouteForPacket(
  packet: SimulationPacket,
  routes: Readonly<
    Record<string, readonly (readonly [number, number, number])[]>
  >,
  options?: VisualPacketMappingOptions
): readonly (readonly [number, number, number])[] | undefined {
  const direct = routes[packet.connectionId];
  if (direct && direct.length > 0) {
    return direct;
  }

  const aliasId = options?.simulationConnectionAliases?.[packet.connectionId];
  if (aliasId) {
    const aliased = routes[aliasId];
    if (aliased && aliased.length > 0) {
      return aliased;
    }
  }

  if (options?.connections) {
    for (const conn of options.connections) {
      if (
        conn.id === packet.connectionId ||
        conn.definition.simulationConnectionId === packet.connectionId
      ) {
        if (conn.points.length > 0) {
          return conn.points;
        }
      }
    }
  }

  return undefined;
}

/**
 * Projects active simulation packets onto 3D conduit polyline positions with
 * deterministic visual styling. Resolves conduits by `packet.connectionId` or
 * `simulationConnectionId` (via `routes`, aliases, or `connections`) and falls
 * back to `nodePositions` endpoints. Pure and renderer-neutral for Node testing.
 */
export function mapSimulationToVisualPackets(
  frame: SimulationFrameState,
  routes: Readonly<
    Record<string, readonly (readonly [number, number, number])[]>
  > = DEMO_CONDUIT_ROUTES,
  options?: VisualPacketMappingOptions
): readonly VisualPacketDatum[] {
  const result: VisualPacketDatum[] = [];
  const nodePositions = options?.nodePositions ?? DEMO_NODE_POSITIONS;

  for (const packet of frame.packets) {
    const route = resolveRouteForPacket(packet, routes, options);
    const isReverse = packet.direction === "return";
    let activeRoute: readonly (readonly [number, number, number])[];

    if (route && route.length > 0) {
      activeRoute = route;
    } else {
      const sourcePos = nodePositions[packet.sourceNodeId];
      const targetPos = nodePositions[packet.targetNodeId];
      if (!sourcePos || !targetPos) {
        continue;
      }
      activeRoute = [sourcePos, targetPos];
    }

    const position = interpolatePolyline(
      activeRoute,
      packet.progress,
      isReverse
    );
    const tangent = computePolylineTangent(
      activeRoute,
      packet.progress,
      isReverse
    );

    position[1] += PACKET_Y_OFFSET;
    const style = resolvePacketStyle(
      packet.status,
      packet.direction,
      packet.connectionId
    );

    result.push({
      id: packet.id,
      position,
      colorHex: style.colorHex,
      scale: style.scale,
      status: packet.status,
      direction: packet.direction,
      tangent,
    });
  }

  return result;
}

/**
 * Projects simulation node health and queue load into deterministic ground-pad
 * beacon descriptors. Pure and renderer-neutral for Node testing.
 */
export function mapSimulationToNodeStatuses(
  frame: SimulationFrameState,
  nodePositions: Readonly<
    Record<string, readonly [number, number, number]>
  > = DEMO_NODE_POSITIONS
): readonly VisualNodeHealthDatum[] {
  const result: VisualNodeHealthDatum[] = [];
  const nodeIds =
    nodePositions === DEMO_NODE_POSITIONS
      ? DEMO_NODE_IDS
      : Object.keys(nodePositions);

  for (const nodeId of nodeIds) {
    const node = frame.nodes[nodeId];
    const position = nodePositions[nodeId];
    if (!node || !position) {
      continue;
    }

    result.push({
      nodeId,
      label: node.label,
      position,
      health: node.metrics.health,
      colorHex: HEALTH_COLOR_MAP[node.metrics.health],
      queueDepth: node.metrics.queueDepth,
      maxQueueCapacity: node.metrics.maxQueueCapacity,
      utilization: node.metrics.utilization,
    });
  }

  return result;
}

/**
 * Chunky packet body: a slightly elongated sphere (capsule-like) stretched
 * along +Z so the travel direction still reads, sized ~3.3x the conduit core.
 */
function buildPacketBodyGeometry(
  resources: IResourceManager
): THREE.BufferGeometry {
  const body = new THREE.SphereGeometry(FLOW_PACKET.radius, 14, 10);
  body.scale(1, 1, 1.22);
  return resources.track(body, "scene");
}

/** Smallest index set of the conduit routes that currently carry packets. */
interface ActiveFlowRoute {
  readonly points: readonly (readonly [number, number, number])[];
  readonly reverse: boolean;
  /** Connection root, when known (used to de-duplicate highlight routes). */
  readonly root?: THREE.Object3D;
}

/**
 * A hop the caller wants rendered as live flow without a packet-level
 * simulation (used by LLD blueprints, whose internal stages are projected
 * from the HLD simulation rather than simulated packet by packet).
 */
export interface ExternalFlowHop {
  readonly connectionId: string;
  readonly reverse?: boolean;
  readonly colorHex?: string;
}

/** World units per second for packets moved along external (LLD) hops. */
const EXTERNAL_PACKET_SPEED = 2.6;

/**
 * Screen-size compensation for packets: world radius grows with camera
 * distance so packets stay legible when zoomed out (same InstancedMesh, no
 * extra draw calls). `referenceDistance` maps to scale 1.
 */
export const PACKET_VIEW_SCALE = {
  referenceDistance: 22,
  min: 0.9,
  max: 1.75,
} as const;

export function computePacketViewScale(cameraDistance: number): number {
  if (!Number.isFinite(cameraDistance) || cameraDistance <= 0) {
    return 1;
  }
  return Math.min(
    PACKET_VIEW_SCALE.max,
    Math.max(PACKET_VIEW_SCALE.min, cameraDistance / PACKET_VIEW_SCALE.referenceDistance)
  );
}

/**
 * Pooled Three.js instanced overlay rendering live simulation packets (as
 * travel-aligned directional capsules + subtle halo rings) and optional node
 * health beacons inside the persistent scene with at most 2 extra packet draw
 * calls (0 when idle at t = 0).
 */
export class SimulationVisualOverlay {
  public readonly group: THREE.Group;

  private readonly routes: Readonly<
    Record<string, readonly (readonly [number, number, number])[]>
  >;
  private readonly nodePositions: Readonly<
    Record<string, readonly [number, number, number]>
  >;
  private readonly connections?: readonly ConduitRouteTarget[];
  private readonly simulationConnectionAliases?: Readonly<
    Record<string, string>
  >;
  private readonly enableNodeBeacons: boolean;
  private readonly maxBeaconCount: number;
  private readonly packetMesh: THREE.InstancedMesh;
  private readonly packetHaloMesh: THREE.InstancedMesh;
  private readonly packetOutlineMesh: THREE.InstancedMesh;
  private readonly packetTrailMesh: THREE.InstancedMesh;
  private readonly flowChevronMesh: THREE.InstancedMesh;
  private readonly connectionRootsById = new Map<string, THREE.Object3D>();
  private readonly connectionPointsByRoot = new Map<
    THREE.Object3D,
    readonly (readonly [number, number, number])[]
  >();
  private flowActiveRoots = new Set<THREE.Object3D>();
  /** Packet-carrying routes from the last applied frame (chevron source). */
  private packetFlowRoutes: readonly ActiveFlowRoute[] = [];
  private lastChevronKey = "";
  private lastFlowTimeMs = 0;
  private viewScale = 1;
  private activeFlowEndpoints: ReadonlyArray<readonly [number, number, number]> =
    [];

  /** World-space endpoints of the hops carrying packets in the last frame. */
  public getActiveFlowEndpoints(): ReadonlyArray<
    readonly [number, number, number]
  > {
    return this.activeFlowEndpoints;
  }
  private readonly beaconMesh: THREE.InstancedMesh | null;
  private readonly dummy = new THREE.Object3D();
  private readonly tangentScratch = new THREE.Vector3();
  private readonly colorScratch = new THREE.Color();

  private primitives: readonly PrimitiveInstance[];
  private lastFrame: SimulationFrameState | undefined;
  private lastPackets: readonly VisualPacketDatum[] = [];
  private lastNodes: readonly VisualNodeHealthDatum[] = [];
  private lastBindings: readonly PrimitiveSimulationBinding[] = [];
  private hasAppliedFrame = false;

  constructor(
    resources: IResourceManager,
    routes: Readonly<
      Record<string, readonly (readonly [number, number, number])[]>
    > = DEMO_CONDUIT_ROUTES,
    options: SimulationVisualOverlayOptions = {}
  ) {
    this.connections = options.connections;
    this.simulationConnectionAliases = options.simulationConnectionAliases;
    this.routes =
      options.connections && options.connections.length > 0
        ? { ...buildConduitRoutesMap(options.connections), ...routes }
        : routes;
    this.nodePositions = options.nodePositions ?? DEMO_NODE_POSITIONS;
    this.primitives = options.primitives ?? [];
    this.enableNodeBeacons =
      options.enableNodeBeacons ?? this.primitives.length === 0;

    this.group = new THREE.Group();
    this.group.name = "simulation-visual-overlay";

    for (const conn of options.connections ?? []) {
      const root = (conn as Partial<ConnectionInstance>).root;
      if (!root) {
        continue;
      }
      this.connectionRootsById.set(conn.id, root);
      if (conn.points && conn.points.length >= 2) {
        this.connectionPointsByRoot.set(root, conn.points);
      }
      const simId = conn.definition.simulationConnectionId;
      if (simId) {
        this.connectionRootsById.set(simId, root);
      }
    }

    const packetGeo = buildPacketBodyGeometry(resources);
    const packetMat = resources.track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        blending: THREE.NormalBlending,
      }),
      "scene"
    );
    this.packetMesh = new THREE.InstancedMesh(
      packetGeo,
      packetMat,
      MAX_PACKET_INSTANCES
    );
    this.packetMesh.name = "simulation-packets-instanced";
    this.packetMesh.frustumCulled = false;
    this.packetMesh.castShadow = false;
    this.packetMesh.receiveShadow = false;
    this.packetMesh.renderOrder = 4;

    // Ink outline: same body rendered back-face only at a larger scale.
    const outlineMat = resources.track(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(FLOW_INK),
        side: THREE.BackSide,
      }),
      "scene"
    );
    this.packetOutlineMesh = this.createPacketInstancedMesh(
      packetGeo,
      outlineMat,
      MAX_PACKET_INSTANCES,
      "simulation-packet-outlines-instanced",
      4
    );
    resources.track(this.packetOutlineMesh, "scene");
    this.group.add(this.packetOutlineMesh);

    // Fading comet trail behind each packet (colored per packet).
    const trailMat = resources.track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: FLOW_PACKET.trailOpacity,
        depthWrite: false,
      }),
      "scene"
    );
    this.packetTrailMesh = this.createPacketInstancedMesh(
      packetGeo,
      trailMat,
      MAX_PACKET_INSTANCES * FLOW_PACKET.trail.length,
      "simulation-packet-trails-instanced",
      3
    );
    resources.track(this.packetTrailMesh, "scene");
    this.group.add(this.packetTrailMesh);

    // Scrolling ink chevrons along every hop that currently carries packets.
    const chevronGeo = resources.track(createChevronGeometry(), "scene");
    const chevronMat = resources.track(
      new THREE.MeshBasicMaterial({ color: new THREE.Color(FLOW_CHEVRON_COLOR) }),
      "scene"
    );
    this.flowChevronMesh = new THREE.InstancedMesh(
      chevronGeo,
      chevronMat,
      FLOW_ACTIVE_CHEVRONS.maxInstances
    );
    this.flowChevronMesh.name = "simulation-flow-chevrons-instanced";
    this.flowChevronMesh.frustumCulled = false;
    this.flowChevronMesh.castShadow = false;
    this.flowChevronMesh.receiveShadow = false;
    this.flowChevronMesh.renderOrder = 3;
    this.flowChevronMesh.userData.nonPickable = true;
    this.flowChevronMesh.count = 0;
    this.flowChevronMesh.visible = false;
    resources.track(this.flowChevronMesh, "scene");
    this.group.add(this.flowChevronMesh);

    const haloGeo = resources.track(
      new THREE.RingGeometry(FLOW_PACKET.haloInner, FLOW_PACKET.haloOuter, 24),
      "scene"
    );
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = resources.track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: FLOW_PACKET.haloOpacity,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
      }),
      "scene"
    );
    this.packetHaloMesh = new THREE.InstancedMesh(
      haloGeo,
      haloMat,
      MAX_PACKET_INSTANCES
    );
    this.packetHaloMesh.name = "simulation-packet-halos-instanced";
    this.packetHaloMesh.frustumCulled = false;
    this.packetHaloMesh.castShadow = false;
    this.packetHaloMesh.receiveShadow = false;
    this.packetHaloMesh.renderOrder = 3;

    const defaultPacketColor = new THREE.Color("#2563eb");
    for (let i = 0; i < MAX_PACKET_INSTANCES; i++) {
      this.dummy.position.set(0, -10, 0);
      this.dummy.quaternion.identity();
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.packetMesh.setMatrixAt(i, this.dummy.matrix);
      this.packetMesh.setColorAt(i, defaultPacketColor);
      this.packetHaloMesh.setMatrixAt(i, this.dummy.matrix);
      this.packetHaloMesh.setColorAt(i, defaultPacketColor);
    }
    this.packetMesh.instanceMatrix.needsUpdate = true;
    if (this.packetMesh.instanceColor) {
      this.packetMesh.instanceColor.needsUpdate = true;
    }
    this.packetMesh.count = 0;
    this.packetMesh.visible = false;
    resources.track(this.packetMesh, "scene");
    this.group.add(this.packetMesh);

    this.packetHaloMesh.instanceMatrix.needsUpdate = true;
    if (this.packetHaloMesh.instanceColor) {
      this.packetHaloMesh.instanceColor.needsUpdate = true;
    }
    this.packetHaloMesh.count = 0;
    this.packetHaloMesh.visible = false;
    resources.track(this.packetHaloMesh, "scene");
    this.group.add(this.packetHaloMesh);

    const beaconEntries = Object.entries(this.nodePositions);
    this.maxBeaconCount = beaconEntries.length;

    if (this.enableNodeBeacons && this.maxBeaconCount > 0) {
      // Thin status ring: quiet at rest, vivid only while the node is busy or
      // alerting (see BEACON_IDLE_PAPER_BLEND in the frame loop).
      const beaconGeo = resources.track(
        new THREE.RingGeometry(BEACON_RING.inner, BEACON_RING.outer, 48),
        "scene"
      );
      beaconGeo.rotateX(-Math.PI / 2);

      const beaconMat = resources.track(
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.85,
        }),
        "scene"
      );
      this.beaconMesh = new THREE.InstancedMesh(
        beaconGeo,
        beaconMat,
        this.maxBeaconCount
      );
      this.beaconMesh.name = "simulation-node-beacons-instanced";
      this.beaconMesh.frustumCulled = false;
      this.beaconMesh.castShadow = false;
      this.beaconMesh.receiveShadow = false;

      const defaultBeaconColor = new THREE.Color("#10b981").lerp(
        BEACON_PAPER,
        BEACON_IDLE_PAPER_BLEND
      );
      for (let i = 0; i < beaconEntries.length; i++) {
        const [, pos] = beaconEntries[i]!;
        this.dummy.position.set(pos[0], pos[1] + BEACON_Y_OFFSET, pos[2]);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.beaconMesh.setMatrixAt(i, this.dummy.matrix);
        this.beaconMesh.setColorAt(i, defaultBeaconColor);
      }
      this.beaconMesh.instanceMatrix.needsUpdate = true;
      if (this.beaconMesh.instanceColor) {
        this.beaconMesh.instanceColor.needsUpdate = true;
      }
      this.beaconMesh.count = beaconEntries.length;
      resources.track(this.beaconMesh, "scene");
      this.group.add(this.beaconMesh);
    } else {
      this.beaconMesh = null;
    }
  }

  private createPacketInstancedMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number,
    name: string,
    renderOrder: number
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = renderOrder;
    mesh.userData.nonPickable = true;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < capacity; i++) {
      this.dummy.position.set(0, -10, 0);
      this.dummy.quaternion.identity();
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      mesh.setColorAt(i, white);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.count = 0;
    mesh.visible = false;
    return mesh;
  }

  /**
   * Collects the conduit routes that carry at least one packet this frame,
   * with their travel direction, and flags matching connection roots as
   * `flowActive` (read by `ConnectionManager` to draw the vivid active hop).
   */
  private updateActiveFlowRoutes(
    frame: SimulationFrameState
  ): readonly ActiveFlowRoute[] {
    const routes: ActiveFlowRoute[] = [];
    const seen = new Set<string>();
    const nextRoots = new Set<THREE.Object3D>();
    const mappingOptions: VisualPacketMappingOptions = {
      nodePositions: this.nodePositions,
      connections: this.connections,
      simulationConnectionAliases: this.simulationConnectionAliases,
    };

    for (const packet of frame.packets) {
      const reverse = packet.direction === "return";
      const key = `${packet.connectionId}|${reverse ? "r" : "f"}`;
      const root =
        this.connectionRootsById.get(packet.connectionId) ??
        this.connectionRootsById.get(
          this.simulationConnectionAliases?.[packet.connectionId] ?? ""
        );
      if (root) {
        nextRoots.add(root);
      }
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const points = resolveRouteForPacket(packet, this.routes, mappingOptions);
      if (points && points.length >= 2) {
        routes.push(root ? { points, reverse, root } : { points, reverse });
      }
    }

    this.commitActiveFlow(routes, nextRoots);
    return routes;
  }

  /** Records active hops: flowActive flags, badge endpoints, chevron routes. */
  private commitActiveFlow(
    routes: readonly ActiveFlowRoute[],
    nextRoots: Set<THREE.Object3D>
  ): void {
    // Both ends of every active hop: the node a request is leaving and the
    // node it is arriving at (read by the badge overlay for the active accent).
    const endpoints: Array<readonly [number, number, number]> = [];
    for (const route of routes) {
      const first = route.points[0];
      const last = route.points[route.points.length - 1];
      if (first) endpoints.push(first);
      if (last) endpoints.push(last);
    }
    this.activeFlowEndpoints = endpoints;
    this.packetFlowRoutes = routes;

    for (const root of this.flowActiveRoots) {
      if (!nextRoots.has(root)) {
        delete root.userData.flowActive;
      }
    }
    for (const root of nextRoots) {
      root.userData.flowActive = true;
    }
    this.flowActiveRoots = nextRoots;
  }

  /**
   * Writes every directional chevron in the scene into the single shared
   * InstancedMesh (1 draw call): hops carrying packets plus conduits that are
   * lesson-highlighted or selected (and not dimmed). Cheap and idempotent —
   * only rewrites buffers when the route set or scroll phase changes.
   * Returns true when the chevron buffers changed.
   */
  public syncFlowChevrons(timeMs: number = this.lastFlowTimeMs): boolean {
    const routes: ActiveFlowRoute[] = [...this.packetFlowRoutes];
    const covered = new Set<THREE.Object3D>();
    for (const route of routes) {
      if (route.root) covered.add(route.root);
    }
    for (const [root, points] of this.connectionPointsByRoot) {
      if (covered.has(root)) continue;
      const data = root.userData;
      const wanted =
        data.selected === true ||
        (data.dimmed !== true && data.highlightConnected === true);
      if (wanted) {
        covered.add(root);
        routes.push({ points, reverse: false, root });
      }
    }

    const phaseKey = Math.round(timeMs);
    let key = `${phaseKey}|`;
    for (const route of routes) {
      const first = route.points[0];
      key += `${route.reverse ? "r" : "f"}${first ? first.join(",") : ""}:${route.points.length};`;
    }
    if (key === this.lastChevronKey) {
      return false;
    }
    this.lastChevronKey = key;
    this.writeActiveFlowChevrons(routes, timeMs);
    return true;
  }

  private writeActiveFlowChevrons(
    routes: readonly ActiveFlowRoute[],
    timeMs: number
  ): void {
    const phase = (timeMs / 1000) * FLOW_ACTIVE_CHEVRONS.scrollSpeed;
    let count = 0;
    for (const route of routes) {
      if (count >= FLOW_ACTIVE_CHEVRONS.maxInstances) {
        break;
      }
      count += writeChevronsAlongPolyline(this.flowChevronMesh, count, route.points, {
        phase,
        reverse: route.reverse,
        spacing: FLOW_CONDUIT.chevronSpacing,
      });
    }
    this.flowChevronMesh.count = count;
    this.flowChevronMesh.visible = count > 0;
    if (count > 0) {
      this.flowChevronMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Writes packet bodies, ink outlines, comet trails and halos. */
  private writePacketInstances(packets: readonly VisualPacketDatum[]): void {
    const activeCount = packets.length;
    for (let i = 0; i < activeCount; i++) {
      const packet = packets[i]!;
      const tangent = packet.tangent ?? [0, 0, 1];
      this.tangentScratch
        .set(tangent[0], tangent[1], tangent[2])
        .normalize();
      if (this.tangentScratch.lengthSq() <= 1e-6) {
        this.tangentScratch.set(0, 0, 1);
      }

      // Directional dart capsule aligned with the conduit travel vector
      this.dummy.position.set(
        packet.position[0],
        packet.position[1],
        packet.position[2]
      );
      this.dummy.quaternion.setFromUnitVectors(
        FORWARD_Z,
        this.tangentScratch
      );
      this.dummy.scale.setScalar(packet.scale * this.viewScale);
      this.dummy.updateMatrix();
      this.packetMesh.setMatrixAt(i, this.dummy.matrix);
      this.colorScratch.set(packet.colorHex);
      this.packetMesh.setColorAt(i, this.colorScratch);

      this.dummy.scale.setScalar(packet.scale * this.viewScale * FLOW_PACKET.outlineScale);
      this.dummy.updateMatrix();
      this.packetOutlineMesh.setMatrixAt(i, this.dummy.matrix);

      // Comet trail ghosts placed behind the packet along its travel vector.
      for (let t = 0; t < FLOW_PACKET.trail.length; t++) {
        const ghost = FLOW_PACKET.trail[t]!;
        this.dummy.position.set(
          packet.position[0] - this.tangentScratch.x * ghost.offset * this.viewScale,
          packet.position[1] - this.tangentScratch.y * ghost.offset * this.viewScale,
          packet.position[2] - this.tangentScratch.z * ghost.offset * this.viewScale
        );
        this.dummy.scale.setScalar(packet.scale * this.viewScale * ghost.scale);
        this.dummy.updateMatrix();
        const trailIndex = i * FLOW_PACKET.trail.length + t;
        this.packetTrailMesh.setMatrixAt(trailIndex, this.dummy.matrix);
        this.packetTrailMesh.setColorAt(trailIndex, this.colorScratch);
      }

      // Flat horizontal halo/ring beneath the packet for instant health legibility
      const haloScale =
        packet.scale * this.viewScale *
        (packet.status === "failed"
          ? 1.35
          : packet.status === "delayed"
            ? 1.2
            : 1.0);
      this.dummy.position.set(
        packet.position[0],
        packet.position[1] + HALO_Y_OFFSET,
        packet.position[2]
      );
      this.dummy.quaternion.identity();
      this.dummy.scale.setScalar(haloScale);
      this.dummy.updateMatrix();
      this.packetHaloMesh.setMatrixAt(i, this.dummy.matrix);
      this.packetHaloMesh.setColorAt(i, this.colorScratch);
    }
    this.packetMesh.count = activeCount;
    this.packetMesh.visible = activeCount > 0;
    this.packetHaloMesh.count = activeCount;
    this.packetHaloMesh.visible = activeCount > 0;
    this.packetOutlineMesh.count = activeCount;
    this.packetOutlineMesh.visible = activeCount > 0;
    this.packetTrailMesh.count = activeCount * FLOW_PACKET.trail.length;
    this.packetTrailMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.packetOutlineMesh.instanceMatrix.needsUpdate = true;
      this.packetTrailMesh.instanceMatrix.needsUpdate = true;
      if (this.packetTrailMesh.instanceColor) {
        this.packetTrailMesh.instanceColor.needsUpdate = true;
      }
      this.packetMesh.instanceMatrix.needsUpdate = true;
      this.packetHaloMesh.instanceMatrix.needsUpdate = true;
      if (this.packetMesh.instanceColor) {
        this.packetMesh.instanceColor.needsUpdate = true;
      }
      if (this.packetHaloMesh.instanceColor) {
        this.packetHaloMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /**
   * Distance-adaptive packet sizing. Rewrites the existing packet instances
   * when the scale moves by more than 2%. Returns true when buffers changed.
   */
  public setViewScale(scale: number): boolean {
    const next = Number.isFinite(scale) && scale > 0 ? scale : 1;
    if (Math.abs(next - this.viewScale) / this.viewScale < 0.02) {
      return false;
    }
    this.viewScale = next;
    if (this.lastPackets.length > 0) {
      this.writePacketInstances(this.lastPackets);
      return true;
    }
    return false;
  }

  public getViewScale(): number {
    return this.viewScale;
  }

  /**
   * Renders live flow on hops supplied by the caller (LLD blueprints): moving
   * outlined packets, flowActive conduit colouring, badge endpoints and
   * scrolling chevrons — all through the overlay's existing instanced meshes.
   * Packet placement is a pure function of `timeMs`, so scrubbing is
   * deterministic. Returns true when anything visual changed.
   */
  public applyExternalFlows(
    hops: readonly ExternalFlowHop[],
    timeMs: number
  ): boolean {
    const routes: ActiveFlowRoute[] = [];
    const nextRoots = new Set<THREE.Object3D>();
    const packets: VisualPacketDatum[] = [];
    const seconds = timeMs / 1000;
    hops.forEach((hop, index) => {
      const root = this.connectionRootsById.get(hop.connectionId);
      const points = root ? this.connectionPointsByRoot.get(root) : undefined;
      if (!root || !points || points.length < 2) {
        return;
      }
      nextRoots.add(root);
      const reverse = hop.reverse === true;
      routes.push({ points, reverse, root });
      if (packets.length >= MAX_PACKET_INSTANCES) {
        return;
      }
      const length = polylineLength(points);
      if (length <= 1e-3) {
        return;
      }
      // Staggered per hop so parallel hops do not pulse in lockstep.
      const travelled =
        (seconds * EXTERNAL_PACKET_SPEED + index * 0.37 * length) % length;
      const distance = reverse ? length - travelled : travelled;
      const sample = samplePolylineAtDistance(points, distance);
      const tangent = reverse
        ? ([-sample.tangent[0], -sample.tangent[1], -sample.tangent[2]] as const)
        : sample.tangent;
      packets.push({
        id: `external-${hop.connectionId}`,
        position: [
          sample.position[0],
          sample.position[1] + PACKET_Y_OFFSET,
          sample.position[2],
        ],
        colorHex: hop.colorHex ?? FLOW_SEMANTIC_COLORS.request,
        scale: 1,
        status: "in-flight",
        direction: reverse ? "return" : "forward",
        tangent,
      });
    });

    const changed =
      !arePacketsEqual(this.lastPackets, packets) ||
      routes.length !== this.packetFlowRoutes.length;
    this.lastPackets = packets;
    this.writePacketInstances(packets);
    this.commitActiveFlow(routes, nextRoots);
    this.lastFlowTimeMs = timeMs;
    const chevronsChanged = this.syncFlowChevrons(timeMs);
    return changed || chevronsChanged;
  }

  public setPrimitives(primitives: readonly PrimitiveInstance[]): void {
    this.primitives = primitives;
    this.lastBindings = [];
    this.hasAppliedFrame = false;
  }

  /**
   * Applies a `SimulationFrameState` to the instanced GPU buffers and any
   * attached `PrimitiveInstance` bindings.
   * Returns `true` when visual packet, beacon, or primitive binding state changed.
   */
  public applySimulationFrame(frame: SimulationFrameState): boolean {
    const mappedPackets = mapSimulationToVisualPackets(frame, this.routes, {
      nodePositions: this.nodePositions,
      connections: this.connections,
      simulationConnectionAliases: this.simulationConnectionAliases,
    });
    const packets =
      mappedPackets.length > MAX_PACKET_INSTANCES
        ? mappedPackets.slice(0, MAX_PACKET_INSTANCES)
        : mappedPackets;
    const nodes = this.beaconMesh
      ? mapSimulationToNodeStatuses(frame, this.nodePositions)
      : [];
    const bindings =
      this.primitives.length > 0
        ? mapSimulationToPrimitiveBindings(
            frame,
            this.primitives,
            this.lastFrame
          )
        : [];

    const hasPulseNodes = bindings.some(
      (b) =>
        b.activeCount > 0 ||
        b.health === "degraded" ||
        b.health === "offline" ||
        b.health === "recovering"
    );
    const simTimeChanged =
      this.lastFrame?.time.currentMs !== frame.time.currentMs;

    const packetsChanged =
      !this.hasAppliedFrame || !arePacketsEqual(this.lastPackets, packets);
    const nodesChanged =
      this.beaconMesh !== null &&
      (!this.hasAppliedFrame ||
        !areNodeStatusesEqual(this.lastNodes, nodes) ||
        simTimeChanged);
    const bindingsChanged =
      this.primitives.length > 0 &&
      (!this.hasAppliedFrame ||
        !areBindingsEqual(this.lastBindings, bindings) ||
        (hasPulseNodes && simTimeChanged));

    if (!packetsChanged && !nodesChanged && !bindingsChanged) {
      this.lastFrame = frame;
      return false;
    }

    this.hasAppliedFrame = true;

    if (packetsChanged) {
      this.lastPackets = packets;
      this.writePacketInstances(packets);
      this.updateActiveFlowRoutes(frame);
      this.lastFlowTimeMs = frame.time.currentMs;
      this.syncFlowChevrons(frame.time.currentMs);
    }

    if (nodesChanged && this.beaconMesh) {
      this.lastNodes = nodes;
      const nodeCount = Math.min(nodes.length, this.maxBeaconCount);
      const simPulse =
        (Math.sin((frame.time.currentMs / 200) * Math.PI) + 1) * 0.5;
      for (let i = 0; i < nodeCount; i++) {
        const node = nodes[i]!;
        const simNode = frame.nodes[node.nodeId];
        const isActiveOrAlert =
          (simNode?.metrics.activeCount ?? 0) > 0 ||
          node.health === "degraded" ||
          node.health === "offline";
        const pulseScale =
          1 +
          Math.min(1, Math.max(0, node.utilization)) * 0.08 +
          (isActiveOrAlert ? simPulse * 0.06 : 0);
        this.dummy.position.set(
          node.position[0],
          node.position[1] + BEACON_Y_OFFSET,
          node.position[2]
        );
        this.dummy.quaternion.identity();
        this.dummy.scale.set(pulseScale, 1, pulseScale);
        this.dummy.updateMatrix();
        this.beaconMesh.setMatrixAt(i, this.dummy.matrix);
        this.colorScratch.set(node.colorHex);
        if (!isActiveOrAlert) {
          // Idle/healthy rings recede toward the paper so moving flow leads.
          this.colorScratch.lerp(BEACON_PAPER, BEACON_IDLE_PAPER_BLEND);
        }
        this.beaconMesh.setColorAt(i, this.colorScratch);
      }
      this.beaconMesh.count = nodeCount;
      this.beaconMesh.visible = nodeCount > 0;
      this.beaconMesh.instanceMatrix.needsUpdate = true;
      if (this.beaconMesh.instanceColor) {
        this.beaconMesh.instanceColor.needsUpdate = true;
      }
    }

    if (bindingsChanged) {
      this.lastBindings = bindings;
      bindSimulationToPrimitives(frame, this.primitives, this.lastFrame);
    }

    this.lastFrame = frame;
    return true;
  }

  public getActivePacketCount(): number {
    return this.packetMesh.count;
  }

  public dispose(): void {
    for (const root of this.flowActiveRoots) {
      delete root.userData.flowActive;
    }
    this.flowActiveRoots.clear();
    this.activeFlowEndpoints = [];
    this.packetFlowRoutes = [];
    this.lastChevronKey = "";
    this.group.removeFromParent();
  }
}

function arePacketsEqual(
  prev: readonly VisualPacketDatum[],
  next: readonly VisualPacketDatum[]
): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.id !== b.id ||
      a.colorHex !== b.colorHex ||
      a.scale !== b.scale ||
      a.position[0] !== b.position[0] ||
      a.position[1] !== b.position[1] ||
      a.position[2] !== b.position[2] ||
      a.tangent?.[0] !== b.tangent?.[0] ||
      a.tangent?.[1] !== b.tangent?.[1] ||
      a.tangent?.[2] !== b.tangent?.[2]
    ) {
      return false;
    }
  }
  return true;
}

function areNodeStatusesEqual(
  prev: readonly VisualNodeHealthDatum[],
  next: readonly VisualNodeHealthDatum[]
): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.nodeId !== b.nodeId ||
      a.health !== b.health ||
      a.colorHex !== b.colorHex ||
      a.utilization !== b.utilization
    ) {
      return false;
    }
  }
  return true;
}

function areBindingsEqual(
  prev: readonly PrimitiveSimulationBinding[],
  next: readonly PrimitiveSimulationBinding[]
): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.primitiveId !== b.primitiveId ||
      a.simulationNodeId !== b.simulationNodeId ||
      a.health !== b.health ||
      a.activeCount !== b.activeCount ||
      a.queueDepth !== b.queueDepth ||
      a.utilization !== b.utilization ||
      a.processingLatencyMs !== b.processingLatencyMs ||
      a.requestCount !== b.requestCount ||
      a.errorCount !== b.errorCount
    ) {
      return false;
    }
  }
  return true;
}
