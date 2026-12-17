import { COMPONENT_CATALOG, defaultConfigFor } from "./componentCatalog";
import type {
  ArchitectureDocument,
  WorkbenchComponentKind,
  WorkbenchEdge,
  WorkbenchNode,
  WorkbenchRoutingPolicy,
  WorkbenchNodeConfig,
} from "./workbenchTypes";
import { WORKBENCH_SCHEMA_VERSION } from "./workbenchTypes";
import { DEFAULT_EDGE_LATENCY_MS } from "./graphOps";

export interface ArchitectureTemplateSummary {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
}

interface TemplateNodeSpec {
  readonly key: string;
  readonly kind: WorkbenchComponentKind;
  readonly label?: string;
  /** Column (x = col * 220) and row (y = row * 140). */
  readonly col: number;
  readonly row: number;
  readonly config?: WorkbenchNodeConfig;
  /** Phase 13: explicit routing policy. */
  readonly routing?: WorkbenchRoutingPolicy;
}

/** Phase 13 optional edge fields a template may set. */
type TemplateEdgeExtras = Pick<WorkbenchEdge, "weight" | "condition" | "optional" | "timeoutMs" | "latencyMs">;
type TemplateEdge = readonly [string, string] | readonly [string, string, Partial<TemplateEdgeExtras>];

interface TemplateSpec extends ArchitectureTemplateSummary {
  readonly nodes: readonly TemplateNodeSpec[];
  readonly edges: readonly TemplateEdge[];
}

const COLUMN_WIDTH = 220;
const ROW_HEIGHT = 140;

/** Lays a linear chain out left to right on row 0. */
function chain(entries: readonly Omit<TemplateNodeSpec, "col" | "row">[]): TemplateNodeSpec[] {
  return entries.map((entry, index) => ({ ...entry, col: index, row: 0 }));
}

function chainEdges(keys: readonly string[]): (readonly [string, string])[] {
  const edges: (readonly [string, string])[] = [];
  for (let i = 1; i < keys.length; i += 1) edges.push([keys[i - 1] as string, keys[i] as string]);
  return edges;
}

const TEMPLATES: readonly TemplateSpec[] = [
  {
    id: "three-tier",
    name: "Three-tier web app",
    summary: "Classic client, load balancer, service and database chain.",
    nodes: chain([
      { key: "client", kind: "ClientCluster" },
      { key: "lb", kind: "LoadBalancer" },
      { key: "service", kind: "ServiceNode" },
      { key: "db", kind: "DatabaseNode" },
    ]),
    edges: chainEdges(["client", "lb", "service", "db"]),
  },
  {
    id: "scalable-web",
    name: "Scalable web platform",
    summary: "DNS, CDN edge, gateway and load balancer in front of a scaled service, cache and database.",
    nodes: chain([
      { key: "client", kind: "ClientCluster" },
      { key: "dns", kind: "DNSResolver" },
      { key: "cdn", kind: "CDNEdge" },
      { key: "gateway", kind: "APIGateway" },
      { key: "lb", kind: "LoadBalancer" },
      { key: "service", kind: "ServiceNode", config: { instances: 4 } },
      { key: "cache", kind: "CacheNode" },
      { key: "db", kind: "DatabaseNode" },
    ]),
    edges: chainEdges(["client", "dns", "cdn", "gateway", "lb", "service", "cache", "db"]),
  },
  {
    id: "microservices",
    name: "Microservices",
    summary:
      "Gateway, discovery, Orders and Payments services. Orders also publishes to a broker whose worker pool consumes asynchronously.",
    nodes: [
      { key: "client", kind: "ClientCluster", col: 0, row: 0 },
      { key: "gateway", kind: "APIGateway", col: 1, row: 0 },
      { key: "discovery", kind: "ServiceDiscovery", col: 2, row: 0 },
      { key: "orders", kind: "ServiceNode", label: "Orders", col: 3, row: 0 },
      { key: "payments", kind: "ServiceNode", label: "Payments", col: 4, row: 0 },
      { key: "db", kind: "DatabaseNode", col: 5, row: 0 },
      { key: "broker", kind: "MessageBroker", col: 4, row: 1 },
      { key: "workers", kind: "WorkerPool", col: 5, row: 1 },
    ],
    edges: [
      ...chainEdges(["client", "gateway", "discovery", "orders", "payments", "db"]),
      ["orders", "broker"],
      ["broker", "workers"],
    ],
  },
  {
    id: "cache-aside",
    name: "Cache-aside",
    summary: "Gateway and service reading through a cache cluster before the database.",
    nodes: chain([
      { key: "client", kind: "ClientCluster" },
      { key: "gateway", kind: "APIGateway" },
      { key: "service", kind: "ServiceNode" },
      { key: "cache", kind: "CacheCluster" },
      { key: "db", kind: "DatabaseNode" },
    ]),
    edges: chainEdges(["client", "gateway", "service", "cache", "db"]),
  },
  {
    id: "event-driven",
    name: "Event-driven pipeline",
    summary: "An ingest service publishes to a broker; workers consume and persist.",
    nodes: chain([
      { key: "client", kind: "ClientCluster" },
      { key: "gateway", kind: "APIGateway" },
      { key: "ingest", kind: "ServiceNode", label: "Ingest" },
      { key: "broker", kind: "MessageBroker" },
      { key: "workers", kind: "WorkerPool" },
      { key: "db", kind: "DatabaseNode" },
    ]),
    edges: chainEdges(["client", "gateway", "ingest", "broker", "workers", "db"]),
  },
  {
    id: "read-heavy",
    name: "Read-heavy service",
    summary: "Cache in front of a replica set to absorb read traffic.",
    nodes: chain([
      { key: "client", kind: "ClientCluster" },
      { key: "lb", kind: "LoadBalancer" },
      { key: "service", kind: "ServiceNode" },
      { key: "cache", kind: "CacheNode" },
      { key: "replicas", kind: "ReplicaSet", config: { instances: 3 } },
    ]),
    edges: chainEdges(["client", "lb", "service", "cache", "replicas"]),
  },
  {
    id: "fanout-aggregator",
    name: "Fan-out aggregator (BFF)",
    summary:
      "A BFF calls Profile, Orders and Recommendations in parallel and waits for the required ones. Recommendations is optional with a short timeout, so its failures degrade the page instead of failing it.",
    nodes: [
      { key: "client", kind: "ClientCluster", col: 0, row: 1 },
      { key: "gateway", kind: "APIGateway", col: 1, row: 1 },
      { key: "bff", kind: "ServiceNode", label: "BFF", col: 2, row: 1, routing: "fanout" },
      { key: "profile", kind: "ServiceNode", label: "Profile", col: 3, row: 0, config: { processingMs: 12 } },
      { key: "orders", kind: "ServiceNode", label: "Orders", col: 3, row: 1, config: { processingMs: 20 } },
      {
        key: "recs",
        kind: "ServiceNode",
        label: "Recommendations",
        col: 3,
        row: 2,
        config: { processingMs: 45, errorRatePct: 3 },
      },
      { key: "profile-db", kind: "DatabaseNode", label: "Profile DB", col: 4, row: 0 },
      { key: "orders-cache", kind: "CacheNode", label: "Orders cache", col: 4, row: 1 },
      { key: "recs-cache", kind: "CacheNode", label: "Recs cache", col: 4, row: 2, config: { cacheCapacity: 2_000 } },
      { key: "orders-db", kind: "DatabaseNode", label: "Orders DB", col: 5, row: 1 },
      { key: "recs-db", kind: "DatabaseNode", label: "Recs DB", col: 5, row: 2 },
    ],
    edges: [
      ...chainEdges(["client", "gateway", "bff"]),
      ["bff", "profile"],
      ["bff", "orders"],
      ["bff", "recs", { optional: true, timeoutMs: 150 }],
      ["profile", "profile-db"],
      ["orders", "orders-cache"],
      ["orders-cache", "orders-db"],
      ["recs", "recs-cache"],
      ["recs-cache", "recs-db"],
    ],
  },
  {
    id: "kafka-pipeline",
    name: "Kafka-style pipeline",
    summary:
      "An ingest service publishes to a 4-partition broker. Two consumer groups (Indexer and Analytics workers) each receive every message and persist it, with retries and a dead-letter queue.",
    nodes: [
      { key: "client", kind: "ClientCluster", col: 0, row: 1 },
      { key: "gateway", kind: "APIGateway", col: 1, row: 1 },
      { key: "ingest", kind: "ServiceNode", label: "Ingest", col: 2, row: 1 },
      {
        key: "broker",
        kind: "MessageBroker",
        label: "Event broker",
        col: 3,
        row: 1,
        config: { instances: 4, concurrency: 2, maxRetries: 3, retryBackoffMs: 200 },
      },
      {
        key: "indexer",
        kind: "WorkerPool",
        label: "Indexer workers",
        col: 4,
        row: 0,
        config: { concurrency: 8, processingMs: 25, errorRatePct: 3 },
      },
      {
        key: "analytics",
        kind: "WorkerPool",
        label: "Analytics workers",
        col: 4,
        row: 2,
        config: { concurrency: 8, processingMs: 40 },
      },
      { key: "index-db", kind: "DatabaseNode", label: "Search index DB", col: 5, row: 0 },
      { key: "analytics-db", kind: "DatabaseNode", label: "Analytics DB", col: 5, row: 2 },
    ],
    edges: [
      ...chainEdges(["client", "gateway", "ingest", "broker"]),
      ["broker", "indexer"],
      ["broker", "analytics"],
      ["indexer", "index-db"],
      ["analytics", "analytics-db"],
    ],
  },
  {
    id: "read-replica-cqrs",
    name: "Read replicas (CQRS-style)",
    summary:
      "Reads go through a cache to a replica set; writes go to the primary database, which replicates to the replicas with a visible lag. Reads of freshly written keys can be stale.",
    nodes: [
      { key: "client", kind: "ClientCluster", col: 0, row: 1, config: { rps: 40, readRatioPct: 80 } },
      { key: "gateway", kind: "APIGateway", col: 1, row: 1 },
      { key: "service", kind: "ServiceNode", label: "Catalog service", col: 2, row: 1, routing: "fanout" },
      { key: "read-cache", kind: "CacheNode", label: "Read cache", col: 3, row: 0, config: { cacheTtlMs: 10_000 } },
      { key: "primary", kind: "DatabaseNode", label: "Primary DB", col: 3, row: 2 },
      {
        key: "replicas",
        kind: "ReplicaSet",
        label: "Read replicas",
        col: 4,
        row: 1,
        config: { instances: 3, replicationLagMs: 200 },
      },
    ],
    edges: [
      ...chainEdges(["client", "gateway", "service"]),
      ["service", "read-cache", { condition: "read" }],
      ["service", "primary", { condition: "write" }],
      ["read-cache", "replicas"],
      ["primary", "replicas"],
    ],
  },
];

export function listTemplates(): readonly ArchitectureTemplateSummary[] {
  return TEMPLATES.map(({ id, name, summary }) => ({ id, name, summary }));
}

/** Returns a fresh document (given id/timestamps) or null for unknown ids. */
export function instantiateTemplate(
  templateId: string,
  input: { readonly id: string; readonly nowIso: string }
): ArchitectureDocument | null {
  const spec = TEMPLATES.find((template) => template.id === templateId);
  if (!spec) return null;
  const nodes: WorkbenchNode[] = spec.nodes.map((node) => ({
    id: node.key,
    kind: node.kind,
    label: node.label ?? COMPONENT_CATALOG[node.kind].label,
    position: { x: node.col * COLUMN_WIDTH, y: node.row * ROW_HEIGHT },
    config: { ...defaultConfigFor(node.kind), ...(node.config ?? {}) },
    ...(node.routing !== undefined ? { routing: node.routing } : {}),
  }));
  const edges: WorkbenchEdge[] = spec.edges.map((entry) => {
    const [source, target] = entry;
    const extras: Partial<TemplateEdgeExtras> = entry.length === 3 ? entry[2] : {};
    return {
      id: `e-${source}-${target}`,
      source,
      target,
      ...extras,
      latencyMs: extras.latencyMs ?? DEFAULT_EDGE_LATENCY_MS,
    };
  });
  return {
    schemaVersion: WORKBENCH_SCHEMA_VERSION,
    id: input.id,
    name: spec.name,
    description: spec.summary,
    templateId: spec.id,
    seed: 1_212,
    nodes,
    edges,
    createdAt: input.nowIso,
    updatedAt: input.nowIso,
  };
}
