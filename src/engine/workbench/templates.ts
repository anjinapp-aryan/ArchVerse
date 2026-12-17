import { COMPONENT_CATALOG, defaultConfigFor } from "./componentCatalog";
import type {
  ArchitectureDocument,
  WorkbenchComponentKind,
  WorkbenchEdge,
  WorkbenchNode,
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
}

interface TemplateSpec extends ArchitectureTemplateSummary {
  readonly nodes: readonly TemplateNodeSpec[];
  readonly edges: readonly (readonly [string, string])[];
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
      "Gateway, discovery, Orders and Payments services. Orders also publishes to a broker and worker pool; that branch is drawn but not on the simulated request path.",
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
  }));
  const edges: WorkbenchEdge[] = spec.edges.map(([source, target]) => ({
    id: `e-${source}-${target}`,
    source,
    target,
    latencyMs: DEFAULT_EDGE_LATENCY_MS,
  }));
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
