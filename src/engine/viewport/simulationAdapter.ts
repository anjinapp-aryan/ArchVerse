import * as THREE from "three";
import type { IResourceManager } from "@/engine/core/engineTypes";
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
const BEACON_Y_OFFSET = 0.012;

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
    primitive?.applySimulationBinding?.(binding);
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
    let position: [number, number, number];

    if (route && route.length > 0) {
      position = interpolatePolyline(
        route,
        packet.progress,
        packet.direction === "return"
      );
    } else {
      const sourcePos = nodePositions[packet.sourceNodeId];
      const targetPos = nodePositions[packet.targetNodeId];
      if (!sourcePos || !targetPos) {
        continue;
      }
      position = interpolatePolyline(
        [sourcePos, targetPos],
        packet.progress,
        packet.direction === "return"
      );
    }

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
 * Pooled Three.js instanced overlay rendering live simulation packets and
 * optional node health beacons inside the persistent scene with at most 2 extra
 * draw calls (0 packet draw calls when idle at t = 0, and 0 beacon draw calls
 * when `PrimitiveInstance` meshes render their own `healthIndicatorMesh`).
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
  private readonly beaconMesh: THREE.InstancedMesh | null;
  private readonly dummy = new THREE.Object3D();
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

    const packetGeo = resources.track(
      new THREE.SphereGeometry(0.11, 10, 8),
      "scene"
    );
    const packetMat = resources.track(
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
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

    const defaultPacketColor = new THREE.Color("#2563eb");
    for (let i = 0; i < MAX_PACKET_INSTANCES; i++) {
      this.dummy.position.set(0, -10, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.packetMesh.setMatrixAt(i, this.dummy.matrix);
      this.packetMesh.setColorAt(i, defaultPacketColor);
    }
    this.packetMesh.instanceMatrix.needsUpdate = true;
    if (this.packetMesh.instanceColor) {
      this.packetMesh.instanceColor.needsUpdate = true;
    }
    this.packetMesh.count = 0;
    this.packetMesh.visible = false;
    resources.track(this.packetMesh, "scene");
    this.group.add(this.packetMesh);

    const beaconEntries = Object.entries(this.nodePositions);
    this.maxBeaconCount = beaconEntries.length;

    if (this.enableNodeBeacons && this.maxBeaconCount > 0) {
      const beaconGeo = resources.track(
        new THREE.RingGeometry(1.16, 1.32, 32),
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

      const defaultBeaconColor = new THREE.Color("#10b981");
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

    const packetsChanged =
      !this.hasAppliedFrame || !arePacketsEqual(this.lastPackets, packets);
    const nodesChanged =
      this.beaconMesh !== null &&
      (!this.hasAppliedFrame || !areNodeStatusesEqual(this.lastNodes, nodes));
    const bindingsChanged =
      this.primitives.length > 0 &&
      (!this.hasAppliedFrame ||
        !areBindingsEqual(this.lastBindings, bindings));

    if (!packetsChanged && !nodesChanged && !bindingsChanged) {
      this.lastFrame = frame;
      return false;
    }

    this.hasAppliedFrame = true;

    if (packetsChanged) {
      this.lastPackets = packets;
      const activeCount = packets.length;
      for (let i = 0; i < activeCount; i++) {
        const packet = packets[i]!;
        this.dummy.position.set(
          packet.position[0],
          packet.position[1],
          packet.position[2]
        );
        this.dummy.scale.setScalar(packet.scale);
        this.dummy.updateMatrix();
        this.packetMesh.setMatrixAt(i, this.dummy.matrix);
        this.colorScratch.set(packet.colorHex);
        this.packetMesh.setColorAt(i, this.colorScratch);
      }
      this.packetMesh.count = activeCount;
      this.packetMesh.visible = activeCount > 0;
      if (activeCount > 0) {
        this.packetMesh.instanceMatrix.needsUpdate = true;
        if (this.packetMesh.instanceColor) {
          this.packetMesh.instanceColor.needsUpdate = true;
        }
      }
    }

    if (nodesChanged && this.beaconMesh) {
      this.lastNodes = nodes;
      const nodeCount = Math.min(nodes.length, this.maxBeaconCount);
      for (let i = 0; i < nodeCount; i++) {
        const node = nodes[i]!;
        const pulseScale = 1 + Math.min(1, Math.max(0, node.utilization)) * 0.06;
        this.dummy.position.set(
          node.position[0],
          node.position[1] + BEACON_Y_OFFSET,
          node.position[2]
        );
        this.dummy.scale.set(pulseScale, 1, pulseScale);
        this.dummy.updateMatrix();
        this.beaconMesh.setMatrixAt(i, this.dummy.matrix);
        this.colorScratch.set(node.colorHex);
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
      a.position[2] !== b.position[2]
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
