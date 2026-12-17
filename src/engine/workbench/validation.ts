import { COMPONENT_CATALOG, getFieldSpec, resolveConfigValue } from "./componentCatalog";
import type {
  ArchitectureDocument,
  ValidationIssue,
  ValidationReport,
  ValidationSeverity,
  WorkbenchConfigKey,
  WorkbenchNode,
} from "./workbenchTypes";
import { WORKBENCH_CONFIG_KEYS } from "./workbenchTypes";
import {
  MESSAGING_PUBLISH_SLOTS,
  defaultRoutingFor,
  edgeModeFor,
  isMessagingKind,
  isStorageKind,
} from "./flow/routing";

const SEVERITY_RANK: Record<ValidationSeverity, number> = { error: 0, warning: 1, info: 2 };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Config problems for one node (shared by validation and import). Returns readable messages. */
export function describeConfigProblems(node: Pick<WorkbenchNode, "kind" | "label" | "config">): string[] {
  const problems: string[] = [];
  const entry = COMPONENT_CATALOG[node.kind];
  for (const key of WORKBENCH_CONFIG_KEYS) {
    const value = node.config[key as WorkbenchConfigKey];
    if (value === undefined) continue;
    const spec = getFieldSpec(node.kind, key);
    if (!spec) {
      problems.push(`${node.label}: setting "${key}" does not apply to ${entry.label}. Remove it.`);
      continue;
    }
    if (value < spec.min || value > spec.max) {
      problems.push(
        `${node.label}: ${spec.label} (${value}) must be between ${spec.min} and ${spec.max}${spec.unit ? ` ${spec.unit}` : ""}.`
      );
    } else if (Number.isInteger(spec.step) && !Number.isInteger(value)) {
      problems.push(`${node.label}: ${spec.label} must be a whole number (got ${value}).`);
    }
  }
  return problems;
}

/** Nodes that lie on at least one directed cycle (Tarjan SCC), in document order. */
function findCycleNodes(doc: ArchitectureDocument): string[] {
  const ids = new Set(doc.nodes.map((n) => n.id));
  const adjacency = new Map<string, string[]>();
  for (const edge of doc.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
    const list = adjacency.get(edge.source) ?? [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cyclic = new Set<string>();

  const visit = (v: string): void => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of adjacency.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) as number, low.get(w) as number));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v) as number, index.get(w) as number));
      }
    }
    if (low.get(v) === index.get(v)) {
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop() as string;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      const selfLoop = component.length === 1 && (adjacency.get(v) ?? []).includes(v);
      if (component.length > 1 || selfLoop) component.forEach((id) => cyclic.add(id));
    }
  };
  for (const node of doc.nodes) if (!index.has(node.id)) visit(node.id);
  return doc.nodes.filter((n) => cyclic.has(n.id)).map((n) => n.id);
}

export function validateArchitecture(doc: ArchitectureDocument): ValidationReport {
  const issues: ValidationIssue[] = [];
  const add = (issue: ValidationIssue): void => {
    issues.push(issue);
  };

  if (doc.nodes.length === 0) {
    add({
      code: "EMPTY",
      severity: "error",
      message: "The canvas is empty. Add a Client Cluster and a few components, or start from a template.",
    });
    return finish(issues);
  }

  const byId = new Map(doc.nodes.map((n) => [n.id, n] as const));
  const label = (id: string): string => byId.get(id)?.label ?? id;
  const clients = doc.nodes.filter((n) => n.kind === "ClientCluster");

  // Connection integrity
  const seenPairs = new Set<string>();
  for (const edge of doc.edges) {
    const from = byId.get(edge.source);
    const to = byId.get(edge.target);
    let problem: string | null = null;
    if (!from || !to) {
      problem = "This connection points to a component that no longer exists. Delete it.";
    } else if (edge.source === edge.target) {
      problem = `${from.label} is connected to itself. Delete this connection.`;
    } else if (seenPairs.has(`${edge.source}\u0000${edge.target}`)) {
      problem = `${from.label} is connected to ${to.label} more than once. Delete the duplicate.`;
    } else if (!COMPONENT_CATALOG[from.kind].allowedTargets.includes(to.kind)) {
      problem = `${COMPONENT_CATALOG[from.kind].label} cannot call ${COMPONENT_CATALOG[to.kind].label}. Delete this connection or route through an allowed component.`;
    }
    seenPairs.add(`${edge.source}\u0000${edge.target}`);
    if (problem) {
      add({
        code: "INVALID_CONNECTION",
        severity: "error",
        message: problem,
        edgeIds: [edge.id],
        nodeIds: [edge.source, edge.target].filter((id) => byId.has(id)),
      });
    }
  }

  // Cycles
  const cycleNodes = findCycleNodes(doc);
  if (cycleNodes.length > 0) {
    add({
      code: "CYCLE",
      severity: "error",
      message: `Requests loop back on themselves through ${cycleNodes.map(label).join(", ")}. Remove a connection so traffic flows one way from the client to storage.`,
      nodeIds: cycleNodes,
    });
  }

  // Config
  for (const node of doc.nodes) {
    for (const problem of describeConfigProblems(node)) {
      add({ code: "INVALID_CONFIG", severity: "error", message: problem, nodeIds: [node.id] });
    }
  }

  // Ingress
  const validEdges = doc.edges.filter((e) => byId.has(e.source) && byId.has(e.target));
  const outgoing = new Map<string, string[]>();
  const degree = new Map<string, number>();
  for (const edge of validEdges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge.target);
    outgoing.set(edge.source, list);
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }

  if (clients.length === 0) {
    add({
      code: "NO_INGRESS",
      severity: "error",
      message: "There is no traffic source. Add a Client Cluster so requests have somewhere to start.",
    });
  } else if (!clients.some((c) => (outgoing.get(c.id) ?? []).length > 0)) {
    add({
      code: "NO_PATH",
      severity: "error",
      message: `${clients.map((c) => c.label).join(", ")} is not connected to anything. Drag from its output handle to the first component that should receive requests.`,
      nodeIds: clients.map((c) => c.id),
    });
  }

  // Reachability
  const reachable = new Set<string>();
  const queue = clients.map((c) => c.id);
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const next of outgoing.get(id) ?? []) queue.push(next);
  }

  if (clients.length > 1) {
    add({
      code: "MULTIPLE_CLIENTS",
      severity: "warning",
      message: `There are ${clients.length} Client Clusters. Only the first (${clients[0]?.label}) drives the simulation; remove the others or expect them to be ignored.`,
      nodeIds: clients.map((c) => c.id),
    });
  }

  for (const node of doc.nodes) {
    const outs = outgoing.get(node.id) ?? [];
    if ((degree.get(node.id) ?? 0) === 0) {
      add({
        code: "DISCONNECTED",
        severity: "warning",
        message: `${node.label} has no connections. Connect it into the request path or delete it.`,
        nodeIds: [node.id],
      });
    } else if (!reachable.has(node.id) && clients.length > 0) {
      add({
        code: "UNREACHABLE",
        severity: "warning",
        message: `${node.label} cannot be reached from a Client Cluster, so it never receives traffic. Connect a path from the client to it.`,
        nodeIds: [node.id],
      });
    }
    if (outs.length > 1) {
      const policy = node.routing ?? defaultRoutingFor(node.kind);
      let how: string;
      if (node.kind === "MessageBroker") {
        how = "each outgoing connection is its own consumer group and receives every message";
      } else if (node.kind === "QueueNode") {
        how = "its consumers share messages across the targets by connection weight";
      } else if (isStorageKind(node.kind)) {
        how = "writes are replicated to every target";
      } else {
        how = `calls follow the "${policy}" routing policy${node.routing ? "" : " (the default for this component)"}; connection conditions and weights refine it`;
      }
      add({
        code: "BRANCHING",
        severity: "info",
        message: `${node.label} has ${outs.length} outgoing connections (${outs.map(label).join(", ")}): ${how}.`,
        nodeIds: [node.id, ...outs],
      });
    }
    if (isMessagingKind(node.kind) && outs.length === 0 && (degree.get(node.id) ?? 0) > 0) {
      add({
        code: "MESSAGING_NO_CONSUMER",
        severity: "warning",
        message: `${node.label} has no outgoing consume connection, so published messages pile up until the backlog is full and producers are rejected. Connect it to the component that should process them.`,
        nodeIds: [node.id],
      });
    }
    if (node.routing !== undefined) {
      const syncOuts = validEdges.filter(
        (e) =>
          e.source === node.id &&
          edgeModeFor(node.kind, (byId.get(e.target) as WorkbenchNode).kind) === "sync"
      );
      if (isMessagingKind(node.kind) || isStorageKind(node.kind)) {
        add({
          code: "ROUTING_IGNORED",
          severity: "info",
          message: `${node.label} sets a routing policy, but ${COMPONENT_CATALOG[node.kind].label} has no synchronous downstream calls, so it is ignored.`,
          nodeIds: [node.id],
        });
      } else if (syncOuts.length < 2) {
        add({
          code: "ROUTING_IGNORED",
          severity: "info",
          message: `${node.label} sets a routing policy but has fewer than two synchronous outgoing connections, so it has no effect yet.`,
          nodeIds: [node.id],
        });
      }
    }
  }

  if (clients.length > 0 && outgoing.size > 0) {
    const reachableNodes = doc.nodes.filter((n) => reachable.has(n.id));
    const hasStorage = reachableNodes.some((n) => COMPONENT_CATALOG[n.kind].category === "storage");
    const hasCache = reachableNodes.some((n) => COMPONENT_CATALOG[n.kind].category === "cache");
    if (!hasStorage) {
      add({
        code: "NO_PERSISTENCE",
        severity: "warning",
        message: "No database or storage component is reachable from the client. Add a Database Node at the end of the path so data has somewhere to live.",
      });
    } else if (!hasCache) {
      const storage = reachableNodes.filter((n) => COMPONENT_CATALOG[n.kind].category === "storage");
      add({
        code: "NO_CACHE",
        severity: "info",
        message: "Every read goes straight to storage. Consider adding a Cache Node in front of it to cut latency and database load.",
        nodeIds: storage.map((n) => n.id),
      });
    }

    // Capacity
    const offered = resolveConfigValue("ClientCluster", (clients[0] as WorkbenchNode).config, "rps");
    if (offered !== undefined) {
      for (const node of reachableNodes) {
        if (node.kind === "ClientCluster") continue;
        const concurrency = resolveConfigValue(node.kind, node.config, "concurrency");
        const processing = resolveConfigValue(node.kind, node.config, "processingMs");
        if (concurrency === undefined || processing === undefined || processing <= 0) continue;
        const instances = resolveConfigValue(node.kind, node.config, "instances") ?? 1;
        // Broker/queue concurrency means consumers; publish capacity is a fixed slot count.
        const capacity = isMessagingKind(node.kind)
          ? (MESSAGING_PUBLISH_SLOTS * 1000) / processing
          : (concurrency * instances * 1000) / processing;
        if (offered > capacity) {
          add({
            code: "CAPACITY",
            severity: "warning",
            message: `${node.label} can handle about ${Math.floor(capacity)} req/s but ${offered} req/s are offered. Add instances or concurrency, or lower processing time, to avoid queueing and drops.`,
            nodeIds: [node.id],
          });
        }
      }
    }
  }

  for (const node of doc.nodes) {
    if (node.kind === "ServiceNode" && resolveConfigValue("ServiceNode", node.config, "instances") === 1) {
      add({
        code: "SINGLE_INSTANCE",
        severity: "info",
        message: `${node.label} runs a single instance, so one failure takes it offline. Use 2 or more instances for redundancy.`,
        nodeIds: [node.id],
      });
    }
  }

  return finish(issues);
}

function firstId(issue: ValidationIssue): string {
  return issue.nodeIds?.[0] ?? issue.edgeIds?.[0] ?? "";
}

function finish(issues: ValidationIssue[]): ValidationReport {
  const sorted = [...issues].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      compareText(a.code, b.code) ||
      compareText(firstId(a), firstId(b)) ||
      compareText(a.message, b.message)
  );
  const count = (s: ValidationSeverity): number => sorted.filter((i) => i.severity === s).length;
  const errorCount = count("error");
  return {
    issues: sorted,
    errorCount,
    warningCount: count("warning"),
    infoCount: count("info"),
    canSimulate: errorCount === 0,
  };
}
