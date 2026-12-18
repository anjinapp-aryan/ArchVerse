import {
  DEFAULT_DEMO_TOPOLOGY_CONFIG,
  DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  REQUEST_JOURNEY_SIM_CONFIG,
  type SimulationConfig,
  type SimulationFrameState,
  type SimulationPacket,
} from "@/engine/simulation";
import type {
  SchematicBadge,
  SchematicEdge,
  SchematicEdgeState,
  SchematicFrame,
  SchematicNode,
  SchematicPacket,
  SchematicPacketStatus,
} from "./schematicTypes";

/**
 * Pure projection of the deterministic engine frame into the renderer-neutral
 * schematic contract. No DOM / Three.js / React.
 */

export interface SchematicLayoutNode {
  readonly x: number;
  readonly y: number;
  readonly label?: string;
  readonly kind?: string;
}

export interface SchematicLayoutConnection {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
}

export interface SchematicLayout {
  readonly nodes: Readonly<Record<string, SchematicLayoutNode>>;
  readonly connections: readonly SchematicLayoutConnection[];
}

const clamp01 = (v: number): number =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

const MARGIN_X = 0.09;
const MARGIN_Y = 0.14;

type PositionMap = Readonly<Record<string, { x: number; y: number }>>;

const presetColumn = (i: number): number => i / 5;

/**
 * Curated 6-column placements for the dense flagship topologies (keyed by
 * `SimulationConfig.id`). The generic BFS layout packs 4-5 cards into one
 * column of 8, which shrinks cards to the minimum width and routes straight
 * edges through unrelated cards. These placements keep every card at >= 150px
 * wide in the 1000x600 view box with no card overlap and no edge crossing a
 * card (asserted in tests/unit/phase11Phase3Selection.test.ts).
 */
const SCHEMATIC_POSITION_PRESETS: Readonly<Record<string, PositionMap>> = {
  "lesson-request-journey": {
    "client-cluster": { x: presetColumn(0), y: 0.5 },
    "dns-resolver": { x: presetColumn(1), y: 0.15 },
    "cdn-edge": { x: presetColumn(1), y: 0.5 },
    "api-gateway": { x: presetColumn(2), y: 0.25 },
    "load-balancer": { x: presetColumn(2), y: 0.75 },
    "user-service": { x: presetColumn(3), y: 0 },
    "product-service": { x: presetColumn(3), y: 0.5 },
    "order-service": { x: presetColumn(3), y: 0.9 },
    "cache-cluster": { x: presetColumn(4), y: 0.15 },
    "message-broker": { x: presetColumn(4), y: 0.9 },
    "database-node": { x: presetColumn(5), y: 0 },
    "replica-set": { x: presetColumn(5), y: 0.4 },
    "worker-pool": { x: presetColumn(5), y: 0.67 },
    "queue-node": { x: presetColumn(5), y: 0.95 },
  },
  "demo-distributed-web-platform": {
    "client-cluster": { x: presetColumn(0), y: 0.5 },
    "dns-resolver": { x: presetColumn(1), y: 0.25 },
    "cdn-edge": { x: presetColumn(1), y: 0.75 },
    "service-discovery": { x: presetColumn(2), y: 0.05 },
    "api-gateway": { x: presetColumn(2), y: 0.45 },
    "load-balancer": { x: presetColumn(2), y: 0.85 },
    "service-api-1": { x: presetColumn(3), y: 0.25 },
    "service-api-2": { x: presetColumn(3), y: 0.75 },
    "cache-cluster": { x: presetColumn(4), y: 0 },
    "database-node": { x: presetColumn(4), y: 0.25 },
    "shard-ring": { x: presetColumn(4), y: 0.5 },
    "cache-node": { x: presetColumn(4), y: 0.75 },
    "message-broker": { x: presetColumn(4), y: 1 },
    "replica-set": { x: presetColumn(5), y: 0.35 },
    "worker-pool": { x: presetColumn(5), y: 0.7 },
    "queue-node": { x: presetColumn(5), y: 1 },
  },
};

/**
 * Deterministic left-to-right layered layout: BFS depth from the entry node
 * (first node without incoming connections, else the first node) gives the
 * column; config order gives the row within a column. `positions` overrides
 * (already-normalized) coordinates per node; when omitted, curated presets for
 * known topology ids (SCHEMATIC_POSITION_PRESETS) are used.
 */
export function buildSchematicLayout(
  config: SimulationConfig,
  explicitPositions?: PositionMap
): SchematicLayout {
  const positions = explicitPositions ?? SCHEMATIC_POSITION_PRESETS[config.id];
  const order = config.nodes.map((n) => n.id);
  const known = new Set(order);
  const incoming = new Set<string>();
  const out = new Map<string, string[]>();
  for (const c of config.connections) {
    incoming.add(c.targetNodeId);
    const list = out.get(c.sourceNodeId) ?? [];
    list.push(c.targetNodeId);
    out.set(c.sourceNodeId, list);
  }
  const roots = order.filter((id) => !incoming.has(id));
  const depth = new Map<string, number>();
  const queue: string[] = [];
  const seed = (id: string, d: number) => {
    if (!depth.has(id)) {
      depth.set(id, d);
      queue.push(id);
    }
  };
  const entry = roots[0] ?? order[0];
  if (entry !== undefined) seed(entry, 0);
  let head = 0;
  const drain = () => {
    while (head < queue.length) {
      const id = queue[head++] as string;
      const d = depth.get(id) ?? 0;
      for (const next of out.get(id) ?? []) {
        if (known.has(next)) seed(next, d + 1);
      }
    }
  };
  drain();
  for (const id of order) {
    if (!depth.has(id)) {
      seed(id, 0);
      drain();
    }
  }

  const columns = new Map<number, string[]>();
  for (const id of order) {
    const d = depth.get(id) ?? 0;
    const col = columns.get(d) ?? [];
    col.push(id);
    columns.set(d, col);
  }
  const colCount = Math.max(1, columns.size);
  const nodes: Record<string, SchematicLayoutNode> = {};
  for (const node of config.nodes) {
    const d = depth.get(node.id) ?? 0;
    const col = columns.get(d) ?? [node.id];
    const row = col.indexOf(node.id);
    const x =
      colCount === 1
        ? 0.5
        : MARGIN_X + (d / (colCount - 1)) * (1 - 2 * MARGIN_X);
    const y =
      col.length === 1
        ? 0.5
        : MARGIN_Y + (row / (col.length - 1)) * (1 - 2 * MARGIN_Y);
    const override = positions?.[node.id];
    nodes[node.id] = {
      x: round4(clamp01(override ? override.x : x)),
      y: round4(clamp01(override ? override.y : y)),
      label: node.label,
      kind: node.role,
    };
  }
  return {
    nodes,
    connections: config.connections.map((c) => ({
      id: c.id,
      sourceId: c.sourceNodeId,
      targetId: c.targetNodeId,
    })),
  };
}

const SCENE_CONFIGS: Readonly<Record<string, SimulationConfig>> = {
  "demo-server-rack": DEFAULT_DEMO_TOPOLOGY_CONFIG,
  "demo-distributed-web-platform": DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  "lesson-request-journey": REQUEST_JOURNEY_SIM_CONFIG,
};

const layoutCache = new Map<string, SchematicLayout>();

export function getSceneSchematicLayout(
  sceneId: string
): SchematicLayout | null {
  const config = SCENE_CONFIGS[sceneId];
  if (!config) return null;
  let layout = layoutCache.get(sceneId);
  if (!layout) {
    layout = buildSchematicLayout(config);
    layoutCache.set(sceneId, layout);
  }
  return layout;
}

function pct(v: number): string {
  return `${Math.round(clamp01(v) * 100)}%`;
}

function mapPacketStatus(
  packet: SimulationPacket,
  cacheHitRequests: ReadonlySet<string>
): SchematicPacketStatus {
  if (packet.status === "failed") return "dropped";
  if (packet.status === "delayed") return "delayed";
  if (packet.direction === "return" && cacheHitRequests.has(packet.requestId)) {
    return "cache-hit";
  }
  return "healthy";
}

export function simulationFrameToSchematic(
  frame: SimulationFrameState,
  layout: SchematicLayout
): SchematicFrame {
  const cacheHitRequests = new Set<string>();
  const hits = new Map<string, number>();
  const misses = new Map<string, number>();
  // Hit/miss counts use the same cumulative window as the canvas metrics strip
  // (`frame.events`, every lookup up to the current time) so the 2D "Hit"
  // badge and the strip's "Cache hit" cannot disagree.
  for (const e of frame.events) {
    if (e.type === "CACHE_HIT") {
      cacheHitRequests.add(e.requestId);
      hits.set(e.nodeId, (hits.get(e.nodeId) ?? 0) + 1);
    } else if (e.type === "CACHE_MISS") {
      misses.set(e.nodeId, (misses.get(e.nodeId) ?? 0) + 1);
    }
  }
  const severed = new Set<string>();
  const severedSources = new Set<string>();
  for (const e of frame.recentEvents) {
    if (e.type === "CACHE_HIT") {
      cacheHitRequests.add(e.requestId);
    } else if (e.type === "REQUEST_DROPPED" && e.reason === "link-severed") {
      if (e.connectionId) severed.add(e.connectionId);
      else severedSources.add(e.nodeId);
    }
  }

  const nodes: SchematicNode[] = [];
  for (const [id, pos] of Object.entries(layout.nodes)) {
    const state = frame.nodes[id];
    if (!state) continue;
    const m = state.metrics;
    const badges: SchematicBadge[] = [
      {
        label: "CPU",
        value: pct(m.utilization),
        tone: m.utilization >= 0.85 ? "bad" : m.utilization >= 0.6 ? "warn" : "good",
      },
      {
        label: "Queue",
        value: `${m.queueDepth}/${m.maxQueueCapacity}`,
        tone:
          m.maxQueueCapacity > 0 && m.queueDepth / m.maxQueueCapacity >= 0.8
            ? "bad"
            : m.queueDepth > 0
              ? "warn"
              : "neutral",
      },
    ];
    if (state.role === "cache") {
      const h = hits.get(id) ?? 0;
      const total = h + (misses.get(id) ?? 0);
      badges.push({
        label: "Hit",
        value: total === 0 ? "--" : pct(h / total),
        tone: total === 0 ? "neutral" : h / total >= 0.5 ? "good" : "warn",
      });
    }
    nodes.push({
      id,
      label: pos.label ?? state.label,
      kind: pos.kind ?? state.role,
      x: clamp01(pos.x),
      y: clamp01(pos.y),
      health: m.health,
      utilization: clamp01(m.utilization),
      badges,
    });
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const connections = layout.connections.filter(
    (c) => nodeIds.has(c.sourceId) && nodeIds.has(c.targetId)
  );
  const edgeIds = new Set(connections.map((c) => c.id));
  const activeEdges = new Set<string>();
  const packets: SchematicPacket[] = [];
  for (const p of frame.packets) {
    if (!edgeIds.has(p.connectionId)) continue;
    activeEdges.add(p.connectionId);
    packets.push({
      id: p.id,
      edgeId: p.connectionId,
      progress: clamp01(p.progress),
      direction: p.direction,
      status: mapPacketStatus(p, cacheHitRequests),
    });
  }

  const edges: SchematicEdge[] = connections.map((c) => {
    let state: SchematicEdgeState = "idle";
    if (severed.has(c.id) || severedSources.has(c.sourceId)) state = "severed";
    else if (activeEdges.has(c.id)) state = "active";
    return {
      id: c.id,
      sourceId: c.sourceId,
      targetId: c.targetId,
      state,
    };
  });

  return { timeMs: frame.time.currentMs, nodes, edges, packets };
}
