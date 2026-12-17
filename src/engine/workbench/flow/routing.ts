import type { FlowEdgeMode, FlowRoutingPolicy } from "@/engine/simulation/flow/flowTypes";
import type { WorkbenchComponentKind } from "../workbenchTypes";

/**
 * Kind-level flow semantics shared by the compiler and by validation.
 * Pure data + functions; depends only on workbench kinds.
 */

/** Publish-side append slots of a broker/queue (consumers are configured separately). */
export const MESSAGING_PUBLISH_SLOTS = 64;
/** Publish-side wait queue of a broker/queue. */
export const MESSAGING_PUBLISH_QUEUE = 256;

const WEIGHTED_KINDS: ReadonlySet<WorkbenchComponentKind> = new Set([
  "APIGateway",
  "LoadBalancer",
  "DNSResolver",
  "CDNEdge",
  "ServiceDiscovery",
  "ClientCluster",
]);

const STORAGE_KINDS: ReadonlySet<WorkbenchComponentKind> = new Set(["DatabaseNode", "ReplicaSet", "ShardRing"]);
const MESSAGING_KINDS: ReadonlySet<WorkbenchComponentKind> = new Set(["MessageBroker", "QueueNode"]);

export function isStorageKind(kind: WorkbenchComponentKind): boolean {
  return STORAGE_KINDS.has(kind);
}

export function isMessagingKind(kind: WorkbenchComponentKind): boolean {
  return MESSAGING_KINDS.has(kind);
}

/** Routing policy used when a node does not set one. */
export function defaultRoutingFor(kind: WorkbenchComponentKind): FlowRoutingPolicy {
  return WEIGHTED_KINDS.has(kind) ? "weighted" : "fanout";
}

/** Edge semantics derived from the endpoint kinds. */
export function edgeModeFor(source: WorkbenchComponentKind, target: WorkbenchComponentKind): FlowEdgeMode {
  // Source first: a broker feeding a queue consumes from the broker and the
  // queue node then republishes what it receives (broker -> queue pipelines).
  if (isMessagingKind(source)) return "consume";
  if (isMessagingKind(target)) return "publish";
  if (isStorageKind(source) && isStorageKind(target)) return "replication";
  return "sync";
}
