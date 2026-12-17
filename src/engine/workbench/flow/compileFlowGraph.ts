import type {
  ExecutionGraph,
  FlowEdgeSpec,
  FlowNodeBehavior,
  FlowNodeSpec,
} from "@/engine/simulation/flow/flowTypes";
import { resolveConfigValue } from "../componentCatalog";
import { validateArchitecture } from "../validation";
import type { ArchitectureDocument, WorkbenchNode } from "../workbenchTypes";
import {
  MESSAGING_PUBLISH_QUEUE,
  MESSAGING_PUBLISH_SLOTS,
  defaultRoutingFor,
  edgeModeFor,
} from "./routing";

export type CompileFlowResult =
  | { readonly ok: true; readonly graph: ExecutionGraph; readonly notes: string[] }
  | { readonly ok: false; readonly reasons: string[] };

const cfg = (node: WorkbenchNode, key: Parameters<typeof resolveConfigValue>[2], fallback: number): number =>
  resolveConfigValue(node.kind, node.config, key) ?? fallback;

function compileNode(node: WorkbenchNode, replicationLagMs: number | undefined): FlowNodeSpec {
  const base = {
    id: node.id,
    label: node.label,
    kind: node.kind,
    routing: node.routing ?? defaultRoutingFor(node.kind),
  };
  const serviceMs = cfg(node, "processingMs", 1);
  const concurrency = cfg(node, "concurrency", 1);
  const instances = cfg(node, "instances", 1);
  const queueCapacity = cfg(node, "queueCapacity", 0);
  const errorRate = cfg(node, "errorRatePct", 0) / 100;

  switch (node.kind) {
    case "ClientCluster":
      return { ...base, behavior: "client", serviceMs: 0, concurrency: 1, queueCapacity: 0, instances: 1, errorRate: 0 };
    case "CDNEdge": {
      const capacity = cfg(node, "cacheCapacity", 0);
      if (capacity > 0) {
        return {
          ...base,
          behavior: "cache",
          serviceMs,
          concurrency,
          queueCapacity,
          instances: 1,
          errorRate,
          cache: { capacity, ttlMs: cfg(node, "cacheTtlMs", 0) },
        };
      }
      return { ...base, behavior: "server", serviceMs, concurrency, queueCapacity, instances: 1, errorRate };
    }
    case "CacheNode":
    case "CacheCluster": {
      const shards = node.kind === "CacheCluster" ? instances : 1;
      return {
        ...base,
        behavior: "cache",
        serviceMs,
        concurrency: concurrency * shards,
        queueCapacity,
        instances: shards,
        errorRate,
        cache: { capacity: cfg(node, "cacheCapacity", 0), ttlMs: cfg(node, "cacheTtlMs", 0) },
      };
    }
    case "DatabaseNode":
      return {
        ...base,
        behavior: "database",
        serviceMs,
        concurrency,
        queueCapacity,
        instances: 1,
        errorRate,
        storage: { partitions: 1, replicationLagMs: replicationLagMs ?? 0 },
      };
    case "ReplicaSet":
      return {
        ...base,
        behavior: "replica-set",
        serviceMs,
        concurrency,
        queueCapacity,
        instances,
        errorRate,
        storage: { partitions: instances, replicationLagMs: cfg(node, "replicationLagMs", 0) },
      };
    case "ShardRing":
      return {
        ...base,
        behavior: "shard-ring",
        serviceMs,
        concurrency,
        queueCapacity,
        instances,
        errorRate,
        storage: { partitions: instances, replicationLagMs: replicationLagMs ?? 0 },
      };
    case "MessageBroker":
    case "QueueNode": {
      const isBroker = node.kind === "MessageBroker";
      const partitions = isBroker ? instances : 1;
      return {
        ...base,
        behavior: isBroker ? "broker" : "queue",
        serviceMs,
        concurrency: MESSAGING_PUBLISH_SLOTS,
        queueCapacity: MESSAGING_PUBLISH_QUEUE,
        instances: partitions,
        errorRate,
        messaging: {
          partitions,
          consumersPerGroup: concurrency,
          backlogCapacity: queueCapacity,
          maxRetries: cfg(node, "maxRetries", 3),
          retryBackoffMs: cfg(node, "retryBackoffMs", 200),
          deadLetter: cfg(node, "deadLetter", 1) >= 1,
        },
      };
    }
    default: {
      // DNSResolver, APIGateway, LoadBalancer, ServiceDiscovery, ServiceNode, WorkerPool
      const behavior: FlowNodeBehavior = "server";
      return {
        ...base,
        behavior,
        serviceMs,
        concurrency: concurrency * instances,
        queueCapacity,
        instances,
        errorRate,
        ...(node.kind === "APIGateway" ? { callTimeoutMs: cfg(node, "timeoutMs", 2_000) } : {}),
      };
    }
  }
}

/**
 * Compiles a Workbench document into the engine-neutral ExecutionGraph.
 * Validation errors block compilation. Node/edge order is document order;
 * canvas positions never reach the graph.
 *
 * Replication lag: a replica-set uses its own `replicationLagMs`. A database or
 * shard ring that is the target of a replication edge has no lag setting, so
 * the edge's `latencyMs` is used as its lag. Replication edges themselves keep
 * their `latencyMs` as transit time.
 */
export function compileFlowGraph(doc: ArchitectureDocument): CompileFlowResult {
  const report = validateArchitecture(doc);
  if (!report.canSimulate) {
    return {
      ok: false,
      reasons: report.issues.filter((i) => i.severity === "error").map((i) => i.message),
    };
  }

  const notes: string[] = [];
  const byId = new Map(doc.nodes.map((n) => [n.id, n] as const));
  const firstClient = doc.nodes.find((n) => n.kind === "ClientCluster") as WorkbenchNode;
  const droppedClients = new Set(
    doc.nodes.filter((n) => n.kind === "ClientCluster" && n.id !== firstClient.id).map((n) => n.id)
  );
  if (droppedClients.size > 0) {
    notes.push(
      `Only the first Client Cluster (${firstClient.label}) generates traffic; ${droppedClients.size} other client(s) were left out of the simulation.`
    );
  }

  const keptEdges = doc.edges.filter((e) => !droppedClients.has(e.source) && !droppedClients.has(e.target));

  // Lag for non-replica-set replication targets (edge latency of the first incoming replication edge).
  const lagByTarget = new Map<string, number>();
  for (const edge of keptEdges) {
    const from = byId.get(edge.source) as WorkbenchNode;
    const to = byId.get(edge.target) as WorkbenchNode;
    if (edgeModeFor(from.kind, to.kind) === "replication" && !lagByTarget.has(to.id)) {
      lagByTarget.set(to.id, edge.latencyMs);
    }
  }

  const nodes: FlowNodeSpec[] = doc.nodes
    .filter((n) => !droppedClients.has(n.id))
    .map((n) => compileNode(n, lagByTarget.get(n.id)));

  const edges: FlowEdgeSpec[] = keptEdges.map((edge) => {
    const from = byId.get(edge.source) as WorkbenchNode;
    const to = byId.get(edge.target) as WorkbenchNode;
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      mode: edgeModeFor(from.kind, to.kind),
      latencyMs: edge.latencyMs,
      weight: edge.weight ?? 1,
      condition: edge.condition ?? "always",
      optional: edge.optional ?? false,
      ...(edge.timeoutMs !== undefined ? { timeoutMs: edge.timeoutMs } : {}),
    };
  });

  for (const edge of edges) {
    if ((edge.mode === "consume" || edge.mode === "replication") && (edge.condition !== "always" || edge.optional)) {
      notes.push(
        `Connection ${edge.id}: conditions and "optional" apply to calls and publishes; they are ignored on ${edge.mode} connections.`
      );
    }
  }
  for (const n of nodes) {
    if (n.behavior === "cache" && !edges.some((e) => e.source === n.id && e.mode !== "replication")) {
      notes.push(`${n.label} is a cache with no outgoing connection: misses are never filled, so it cannot warm up.`);
    }
  }
  if (nodes.some((n) => n.behavior === "cache" && n.cache?.capacity === 0)) {
    notes.push("A cache with capacity 0 never hits; every lookup is a miss.");
  }
  if (doc.nodes.some((n) => n.kind === "ShardRing")) {
    notes.push("Shard ring: keys are hashed to shards; per-shard replication and rebalancing are not modeled.");
  }

  return { ok: true, graph: { id: doc.id, nodes, edges }, notes };
}
