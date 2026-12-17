import type { PrimitiveCategory } from "@/engine/primitives/primitiveTypes";
import type { SimulationNodeRole } from "@/engine/simulation/simulationTypes";
import type {
  WorkbenchComponentKind,
  WorkbenchConfigKey,
  WorkbenchNodeConfig,
} from "./workbenchTypes";
import { WORKBENCH_COMPONENT_KINDS } from "./workbenchTypes";

/**
 * Workbench-facing catalog for the Phase 4 primitives. Kept free of the
 * Three.js build specs so the editor bundle stays light; a unit test asserts
 * that `category` and `label` stay in sync with PRIMITIVE_DEFINITIONS.
 *
 * Only settings with an observable simulation effect are exposed.
 */

export interface ConfigFieldSpec {
  readonly key: WorkbenchConfigKey;
  readonly label: string;
  readonly unit?: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly defaultValue: number;
  /** One line explaining what the simulation does with this value. */
  readonly help: string;
}

export interface ComponentCatalogEntry {
  readonly kind: WorkbenchComponentKind;
  /** Matches PRIMITIVE_DEFINITIONS[kind].defaultDisplayName. */
  readonly label: string;
  /** Matches PRIMITIVE_DEFINITIONS[kind].category. */
  readonly category: PrimitiveCategory;
  readonly summary: string;
  /** Simulation role, or null for the traffic source (ClientCluster). */
  readonly simulationRole: SimulationNodeRole | null;
  /** Short note on what the deterministic engine does NOT model for this kind. */
  readonly modelingNote?: string;
  readonly fields: readonly ConfigFieldSpec[];
  /** Kinds this component may call (request direction). */
  readonly allowedTargets: readonly WorkbenchComponentKind[];
}

const F = {
  rps: {
    key: "rps",
    label: "Request rate",
    unit: "req/s",
    min: 1,
    max: 400,
    step: 1,
    defaultValue: 20,
    help: "Arrival rate of client requests entering the architecture.",
  },
  processingMs: (defaultValue: number, label = "Processing time") => ({
    key: "processingMs" as const,
    label,
    unit: "ms",
    min: 0.5,
    max: 2_000,
    step: 0.5,
    defaultValue,
    help: "Base service time per request at this component.",
  }),
  concurrency: (defaultValue: number, label = "Concurrency") => ({
    key: "concurrency" as const,
    label,
    min: 1,
    max: 512,
    step: 1,
    defaultValue,
    help: "Requests processed in parallel (per instance when instances is shown).",
  }),
  instances: (defaultValue: number, label = "Instances") => ({
    key: "instances" as const,
    label,
    min: 1,
    max: 64,
    step: 1,
    defaultValue,
    help: "Identical replicas; effective concurrency = instances × concurrency.",
  }),
  queueCapacity: (defaultValue: number, label = "Queue capacity") => ({
    key: "queueCapacity" as const,
    label,
    min: 0,
    max: 10_000,
    step: 1,
    defaultValue,
    help: "Requests that may wait when busy; beyond this they are dropped.",
  }),
  timeoutMs: {
    key: "timeoutMs",
    label: "Client timeout",
    unit: "ms",
    min: 10,
    max: 60_000,
    step: 10,
    defaultValue: 2_000,
    help: "Responses slower than this are recorded as failed.",
  },
  cacheCapacity: {
    key: "cacheCapacity",
    label: "Cache capacity",
    unit: "entries",
    min: 0,
    max: 100_000,
    step: 100,
    defaultValue: 10_000,
    help: "Larger caches hold more of the working set; drives the hit rate.",
  },
  cacheTtlMs: {
    key: "cacheTtlMs",
    label: "Entry TTL",
    unit: "ms",
    min: 0,
    max: 600_000,
    step: 1_000,
    defaultValue: 60_000,
    help: "Longer TTLs keep entries warm; drives the hit rate.",
  },
  // Phase 13 fields
  readRatioPct: {
    key: "readRatioPct",
    label: "Read ratio",
    unit: "%",
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 80,
    help: "Share of requests that are reads; the rest are writes (drives conditional routing, caches and replicas).",
  },
  errorRatePct: {
    key: "errorRatePct",
    label: "Error rate",
    unit: "%",
    min: 0,
    max: 50,
    step: 0.5,
    defaultValue: 0,
    help: "Probability that a completed request fails with an application error.",
  },
  edgeCacheCapacity: {
    key: "cacheCapacity",
    label: "Edge cache capacity",
    unit: "entries",
    min: 0,
    max: 100_000,
    step: 100,
    defaultValue: 0,
    help: "Entries cached at the edge (LRU). 0 turns edge caching off and the CDN passes every request through.",
  },
  edgeCacheTtlMs: {
    key: "cacheTtlMs",
    label: "Edge entry TTL",
    unit: "ms",
    min: 0,
    max: 600_000,
    step: 1_000,
    defaultValue: 60_000,
    help: "How long an edge entry is served before it expires (0 = never). Only used when capacity is above 0.",
  },
  replicationLagMs: {
    key: "replicationLagMs",
    label: "Replication lag",
    unit: "ms",
    min: 0,
    max: 60_000,
    step: 10,
    defaultValue: 50,
    help: "Delay before a committed write is applied on replicas; replica reads of a key written within this time are stale.",
  },
  maxRetries: {
    key: "maxRetries",
    label: "Max retries",
    min: 0,
    max: 10,
    step: 1,
    defaultValue: 3,
    help: "Redeliveries after a failed consumer attempt before the message is dead-lettered or dropped.",
  },
  retryBackoffMs: {
    key: "retryBackoffMs",
    label: "Retry backoff",
    unit: "ms",
    min: 0,
    max: 60_000,
    step: 10,
    defaultValue: 200,
    help: "Base delay before a retry; doubles on every further attempt.",
  },
  deadLetter: {
    key: "deadLetter",
    label: "Dead-letter queue",
    min: 0,
    max: 1,
    step: 1,
    defaultValue: 1,
    help: "1 = messages that exhaust their retries are kept in a dead-letter queue; 0 = they are dropped.",
  },
} as const satisfies Record<string, ConfigFieldSpec | ((...a: never[]) => ConfigFieldSpec)>;

const STORAGE: readonly WorkbenchComponentKind[] = ["DatabaseNode", "ShardRing", "ReplicaSet"];
const CACHES: readonly WorkbenchComponentKind[] = ["CacheNode", "CacheCluster"];
const MESSAGING: readonly WorkbenchComponentKind[] = ["MessageBroker", "QueueNode"];
const COMPUTE: readonly WorkbenchComponentKind[] = ["ServiceNode", "WorkerPool"];

const ENTRIES: readonly ComponentCatalogEntry[] = [
  {
    kind: "ClientCluster",
    label: "Client Cluster",
    category: "entry",
    summary: "Traffic source: browsers and mobile clients issuing requests.",
    simulationRole: null,
    fields: [F.rps, F.readRatioPct],
    allowedTargets: ["DNSResolver", "CDNEdge", "APIGateway", "LoadBalancer", "ServiceNode"],
  },
  {
    kind: "DNSResolver",
    label: "DNS Resolver",
    category: "entry",
    summary: "Resolves hostnames to edge or gateway addresses.",
    simulationRole: "gateway",
    modelingNote: "Modeled as a per-request pass-through hop (no resolver caching).",
    fields: [F.processingMs(2, "Resolution time"), F.concurrency(256), F.queueCapacity(512)],
    allowedTargets: ["CDNEdge", "APIGateway", "LoadBalancer", "ServiceNode"],
  },
  {
    kind: "CDNEdge",
    label: "CDN Edge PoP",
    category: "entry",
    summary: "Edge point of presence close to clients.",
    simulationRole: "gateway",
    modelingNote:
      "A pass-through edge hop by default. With edge cache capacity above 0 it caches reads (LRU + TTL) per key; cache invalidation across PoPs and content types are not modeled.",
    fields: [
      F.processingMs(3),
      F.concurrency(256),
      F.queueCapacity(512),
      F.edgeCacheCapacity,
      F.edgeCacheTtlMs,
    ],
    allowedTargets: ["APIGateway", "LoadBalancer", "ServiceNode"],
  },
  {
    kind: "APIGateway",
    label: "API Gateway",
    category: "entry",
    summary: "Authenticates, rate-limits and routes API calls.",
    simulationRole: "gateway",
    fields: [
      F.processingMs(4),
      F.concurrency(64),
      F.queueCapacity(128, "Rate-limit burst"),
      F.timeoutMs,
    ],
    allowedTargets: ["LoadBalancer", "ServiceDiscovery", ...COMPUTE, ...MESSAGING],
  },
  {
    kind: "LoadBalancer",
    label: "Load Balancer",
    category: "traffic",
    summary: "Spreads requests across service instances.",
    simulationRole: "gateway",
    modelingNote: "Instances behind it are modeled through the target's Instances setting.",
    fields: [F.processingMs(1), F.concurrency(128), F.queueCapacity(256)],
    allowedTargets: [...COMPUTE],
  },
  {
    kind: "ServiceDiscovery",
    label: "Service Discovery",
    category: "traffic",
    summary: "Registry resolving healthy service endpoints.",
    simulationRole: "gateway",
    modelingNote: "Modeled as an in-path lookup hop.",
    fields: [F.processingMs(1.5, "Lookup time"), F.concurrency(128), F.queueCapacity(256)],
    allowedTargets: ["LoadBalancer", ...COMPUTE],
  },
  {
    kind: "ServiceNode",
    label: "Service Node",
    category: "compute",
    summary: "Stateless application service handling business logic.",
    simulationRole: "compute",
    fields: [
      F.instances(2),
      F.concurrency(8, "Workers per instance"),
      F.processingMs(18),
      F.queueCapacity(64),
      F.errorRatePct,
    ],
    allowedTargets: [
      "ServiceNode",
      "WorkerPool",
      "LoadBalancer",
      "ServiceDiscovery",
      ...CACHES,
      ...MESSAGING,
      ...STORAGE,
    ],
  },
  {
    kind: "WorkerPool",
    label: "Worker Pool",
    category: "compute",
    summary: "Pool of workers processing tasks.",
    simulationRole: "compute",
    fields: [
      F.concurrency(16, "Workers"),
      F.processingMs(30, "Task time"),
      F.queueCapacity(256),
      F.errorRatePct,
    ],
    allowedTargets: ["ServiceNode", ...CACHES, ...MESSAGING, ...STORAGE],
  },
  {
    kind: "CacheNode",
    label: "Cache Node",
    category: "cache",
    summary: "In-memory key/value cache (cache-aside).",
    simulationRole: "cache",
    modelingNote: "A hit returns early; a miss continues downstream.",
    fields: [F.cacheCapacity, F.cacheTtlMs, F.processingMs(1, "Lookup time"), F.concurrency(128)],
    allowedTargets: [...STORAGE],
  },
  {
    kind: "CacheCluster",
    label: "Cache Cluster",
    category: "cache",
    summary: "Sharded, replicated cache tier.",
    simulationRole: "cache",
    modelingNote: "A hit returns early; a miss continues downstream.",
    fields: [
      F.cacheCapacity,
      F.cacheTtlMs,
      F.instances(3, "Cache shards"),
      F.processingMs(1.2, "Lookup time"),
      F.concurrency(64, "Concurrency per shard"),
    ],
    allowedTargets: [...STORAGE],
  },
  {
    kind: "MessageBroker",
    label: "Message Broker",
    category: "messaging",
    summary: "Partitioned log for publish/subscribe events.",
    simulationRole: "compute",
    modelingNote:
      "Publishing is a synchronous ack; consumption is asynchronous per consumer group (one group per outgoing connection) with retries and an optional dead-letter queue. Rebalancing, replication of the log and exactly-once delivery are not modeled.",
    fields: [
      F.instances(4, "Partitions"),
      F.concurrency(4, "Consumers per group"),
      F.processingMs(6, "Publish time"),
      F.queueCapacity(1_000, "Backlog capacity"),
      F.maxRetries,
      F.retryBackoffMs,
      F.deadLetter,
    ],
    allowedTargets: [...COMPUTE, "QueueNode", ...STORAGE],
  },
  {
    kind: "QueueNode",
    label: "Queue Node",
    category: "messaging",
    summary: "Work queue buffering tasks for consumers.",
    simulationRole: "compute",
    modelingNote:
      "Publishing is a synchronous ack; competing consumers take work asynchronously with retries and an optional dead-letter queue. Visibility timeouts and message ordering guarantees are not modeled.",
    fields: [
      F.concurrency(8, "Consumers"),
      F.processingMs(5, "Dequeue time"),
      F.queueCapacity(2_000, "Queue capacity"),
      F.maxRetries,
      F.retryBackoffMs,
      F.deadLetter,
    ],
    allowedTargets: [...COMPUTE, ...STORAGE],
  },
  {
    kind: "DatabaseNode",
    label: "Database Node",
    category: "storage",
    summary: "Primary relational database.",
    simulationRole: "database",
    fields: [F.concurrency(16, "Connections"), F.processingMs(25, "Query time"), F.queueCapacity(128)],
    allowedTargets: ["ReplicaSet"],
  },
  {
    kind: "ShardRing",
    label: "Shard Ring",
    category: "storage",
    summary: "Consistent-hash ring of database shards.",
    simulationRole: "database",
    fields: [
      F.instances(4, "Shards"),
      F.concurrency(8, "Connections per shard"),
      F.processingMs(20, "Query time"),
      F.queueCapacity(256),
    ],
    allowedTargets: ["DatabaseNode", "ReplicaSet"],
  },
  {
    kind: "ReplicaSet",
    label: "Replica Set",
    category: "storage",
    summary: "Primary with read replicas.",
    simulationRole: "database",
    modelingNote:
      "Replicas add read capacity. Writes go to the primary and are applied to replicas after the replication lag (one serialized apply stream); replica reads of a recently written key are counted as stale. Failover and read-your-writes routing are not modeled.",
    fields: [
      F.instances(3, "Replicas"),
      F.concurrency(8, "Connections per replica"),
      F.processingMs(22, "Query time"),
      F.queueCapacity(256),
      F.replicationLagMs,
    ],
    allowedTargets: [],
  },
];

export const COMPONENT_CATALOG: Readonly<Record<WorkbenchComponentKind, ComponentCatalogEntry>> =
  Object.freeze(
    Object.fromEntries(ENTRIES.map((entry) => [entry.kind, entry])) as Record<
      WorkbenchComponentKind,
      ComponentCatalogEntry
    >
  );

export function listComponentCatalog(): readonly ComponentCatalogEntry[] {
  return WORKBENCH_COMPONENT_KINDS.map((kind) => COMPONENT_CATALOG[kind]);
}

export function getComponentEntry(kind: WorkbenchComponentKind): ComponentCatalogEntry {
  return COMPONENT_CATALOG[kind];
}

export function getFieldSpec(
  kind: WorkbenchComponentKind,
  key: WorkbenchConfigKey
): ConfigFieldSpec | undefined {
  return COMPONENT_CATALOG[kind].fields.find((field) => field.key === key);
}

/** Default config for a newly placed component. */
export function defaultConfigFor(kind: WorkbenchComponentKind): WorkbenchNodeConfig {
  const config: Partial<Record<WorkbenchConfigKey, number>> = {};
  for (const field of COMPONENT_CATALOG[kind].fields) {
    config[field.key] = field.defaultValue;
  }
  return config;
}

/** Resolved value: stored value, else catalog default, else undefined when the kind lacks the field. */
export function resolveConfigValue(
  kind: WorkbenchComponentKind,
  config: WorkbenchNodeConfig,
  key: WorkbenchConfigKey
): number | undefined {
  const spec = getFieldSpec(kind, key);
  if (!spec) return undefined;
  return config[key] ?? spec.defaultValue;
}

export const CATEGORY_LABELS: Readonly<Record<PrimitiveCategory, string>> = {
  entry: "Entry & Edge",
  traffic: "Traffic",
  compute: "Compute",
  cache: "Cache",
  messaging: "Messaging",
  storage: "Storage",
};
