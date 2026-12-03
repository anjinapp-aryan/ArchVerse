import type {
  PortDirection,
  PortType,
  PrimitiveDimensions,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";

export interface PurePortSpec {
  readonly id: string;
  readonly label: string;
  readonly portType: PortType;
  readonly direction: PortDirection;
  readonly compatibleWith: readonly PortType[];
}

export interface PurePrimitiveSpec {
  readonly type: PrimitiveType;
  readonly defaultDisplayName: string;
  readonly dimensions: PrimitiveDimensions;
  readonly ports: readonly PurePortSpec[];
}

const FOOTPRINTS: Readonly<Record<PrimitiveType, PrimitiveDimensions>> = {
  ClientCluster: { width: 2.2, height: 1.3, depth: 1.8 },
  DNSResolver: { width: 1.7, height: 1.85, depth: 1.7 },
  CDNEdge: { width: 1.9, height: 1.45, depth: 1.9 },
  APIGateway: { width: 2.1, height: 1.85, depth: 1.7 },
  LoadBalancer: { width: 2.2, height: 1.75, depth: 1.8 },
  ServiceDiscovery: { width: 1.75, height: 2.0, depth: 1.75 },
  ServiceNode: { width: 2.1, height: 2.0, depth: 1.9 },
  WorkerPool: { width: 2.4, height: 1.65, depth: 1.9 },
  CacheNode: { width: 1.75, height: 1.55, depth: 1.75 },
  CacheCluster: { width: 2.5, height: 1.7, depth: 1.9 },
  MessageBroker: { width: 2.4, height: 1.8, depth: 1.9 },
  QueueNode: { width: 2.3, height: 1.4, depth: 1.6 },
  DatabaseNode: { width: 2.1, height: 1.85, depth: 1.9 },
  ShardRing: { width: 2.4, height: 1.75, depth: 2.4 },
  ReplicaSet: { width: 2.5, height: 1.85, depth: 2.0 },
};

export const PRIMITIVE_PORT_CATALOG: Readonly<
  Record<PrimitiveType, PurePrimitiveSpec>
> = {
  ClientCluster: {
    type: "ClientCluster",
    defaultDisplayName: "Client Cluster",
    dimensions: FOOTPRINTS.ClientCluster,
    ports: [
      {
        id: "out-http",
        label: "HTTP Out",
        portType: "http",
        direction: "output",
        compatibleWith: ["http", "network", "generic"],
      },
    ],
  },
  DNSResolver: {
    type: "DNSResolver",
    defaultDisplayName: "DNS Resolver",
    dimensions: FOOTPRINTS.DNSResolver,
    ports: [
      {
        id: "in-net",
        label: "DNS Query In",
        portType: "network",
        direction: "input",
        compatibleWith: ["network", "http", "generic"],
      },
      {
        id: "out-net",
        label: "DNS Resolution Out",
        portType: "network",
        direction: "output",
        compatibleWith: ["network", "http", "generic"],
      },
    ],
  },
  CDNEdge: {
    type: "CDNEdge",
    defaultDisplayName: "CDN Edge POP",
    dimensions: FOOTPRINTS.CDNEdge,
    ports: [
      {
        id: "in-http",
        label: "Edge Ingress",
        portType: "http",
        direction: "input",
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-http",
        label: "Origin Fetch Out",
        portType: "http",
        direction: "output",
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-cache",
        label: "Edge Cache Link",
        portType: "cache",
        direction: "output",
        compatibleWith: ["cache", "generic"],
      },
    ],
  },
  APIGateway: {
    type: "APIGateway",
    defaultDisplayName: "API Gateway",
    dimensions: FOOTPRINTS.APIGateway,
    ports: [
      {
        id: "in-http",
        label: "HTTP Ingress",
        portType: "http",
        direction: "input",
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-http",
        label: "Routed HTTP Out",
        portType: "http",
        direction: "output",
        compatibleWith: ["http"],
      },
      {
        id: "out-net",
        label: "Control Plane Net",
        portType: "network",
        direction: "output",
        compatibleWith: ["network", "generic"],
      },
    ],
  },
  LoadBalancer: {
    type: "LoadBalancer",
    defaultDisplayName: "Load Balancer",
    dimensions: FOOTPRINTS.LoadBalancer,
    ports: [
      {
        id: "in-http",
        label: "HTTP VIP Ingress",
        portType: "http",
        direction: "input",
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-a",
        label: "Backend Pool A",
        portType: "http",
        direction: "output",
        compatibleWith: ["http"],
      },
      {
        id: "out-b",
        label: "Backend Pool B",
        portType: "http",
        direction: "output",
        compatibleWith: ["http"],
      },
      {
        id: "out-net",
        label: "Probe Net",
        portType: "network",
        direction: "output",
        compatibleWith: ["network", "generic"],
      },
    ],
  },
  ServiceDiscovery: {
    type: "ServiceDiscovery",
    defaultDisplayName: "Service Discovery",
    dimensions: FOOTPRINTS.ServiceDiscovery,
    ports: [
      {
        id: "in-net",
        label: "Discovery Query",
        portType: "network",
        direction: "input",
        compatibleWith: ["network", "generic"],
      },
      {
        id: "out-net",
        label: "Registry Response",
        portType: "network",
        direction: "output",
        compatibleWith: ["network", "generic"],
      },
      {
        id: "ctrl-sync",
        label: "Peer Gossip Sync",
        portType: "generic",
        direction: "bidirectional",
        compatibleWith: ["generic", "network", "replication"],
      },
    ],
  },
  ServiceNode: {
    type: "ServiceNode",
    defaultDisplayName: "Microservice Node",
    dimensions: FOOTPRINTS.ServiceNode,
    ports: [
      {
        id: "in-http",
        label: "HTTP Request In",
        portType: "http",
        direction: "input",
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-cache",
        label: "Cache Lookup Out",
        portType: "cache",
        direction: "output",
        compatibleWith: ["cache"],
      },
      {
        id: "out-db",
        label: "Database Query Out",
        portType: "database",
        direction: "output",
        compatibleWith: ["database"],
      },
      {
        id: "out-msg",
        label: "Message Publish Out",
        portType: "messaging",
        direction: "output",
        compatibleWith: ["messaging"],
      },
      {
        id: "out-net",
        label: "Service Mesh Net",
        portType: "network",
        direction: "bidirectional",
        compatibleWith: ["network", "generic"],
      },
    ],
  },
  WorkerPool: {
    type: "WorkerPool",
    defaultDisplayName: "Worker Pool",
    dimensions: FOOTPRINTS.WorkerPool,
    ports: [
      {
        id: "in-msg",
        label: "Job Consume In",
        portType: "messaging",
        direction: "input",
        compatibleWith: ["messaging", "generic"],
      },
      {
        id: "out-db",
        label: "Database Write Out",
        portType: "database",
        direction: "output",
        compatibleWith: ["database"],
      },
      {
        id: "out-cache",
        label: "Cache Update Out",
        portType: "cache",
        direction: "output",
        compatibleWith: ["cache"],
      },
      {
        id: "out-net",
        label: "Callback Net Out",
        portType: "network",
        direction: "output",
        compatibleWith: ["network", "generic"],
      },
    ],
  },
  CacheNode: {
    type: "CacheNode",
    defaultDisplayName: "Cache Node",
    dimensions: FOOTPRINTS.CacheNode,
    ports: [
      {
        id: "in-cache",
        label: "Cache Read/Write In",
        portType: "cache",
        direction: "input",
        compatibleWith: ["cache", "generic"],
      },
      {
        id: "out-db",
        label: "Read-Through Out",
        portType: "database",
        direction: "output",
        compatibleWith: ["database", "cache"],
      },
    ],
  },
  CacheCluster: {
    type: "CacheCluster",
    defaultDisplayName: "Cache Cluster",
    dimensions: FOOTPRINTS.CacheCluster,
    ports: [
      {
        id: "in-cache",
        label: "Cluster Read/Write In",
        portType: "cache",
        direction: "input",
        compatibleWith: ["cache", "generic"],
      },
      {
        id: "out-db",
        label: "Origin Fill Out",
        portType: "database",
        direction: "output",
        compatibleWith: ["database", "cache"],
      },
      {
        id: "repl-sync",
        label: "Shard Replication",
        portType: "replication",
        direction: "bidirectional",
        compatibleWith: ["replication", "cache", "generic"],
      },
    ],
  },
  MessageBroker: {
    type: "MessageBroker",
    defaultDisplayName: "Message Broker",
    dimensions: FOOTPRINTS.MessageBroker,
    ports: [
      {
        id: "in-msg",
        label: "Producer Publish In",
        portType: "messaging",
        direction: "input",
        compatibleWith: ["messaging", "generic"],
      },
      {
        id: "out-msg",
        label: "Consumer Group Out",
        portType: "messaging",
        direction: "output",
        compatibleWith: ["messaging"],
      },
      {
        id: "out-sub",
        label: "Subscriber Stream Out",
        portType: "messaging",
        direction: "output",
        compatibleWith: ["messaging"],
      },
    ],
  },
  QueueNode: {
    type: "QueueNode",
    defaultDisplayName: "Queue Node",
    dimensions: FOOTPRINTS.QueueNode,
    ports: [
      {
        id: "in-msg",
        label: "Enqueue In",
        portType: "messaging",
        direction: "input",
        compatibleWith: ["messaging", "generic"],
      },
      {
        id: "out-msg",
        label: "Dequeue Out",
        portType: "messaging",
        direction: "output",
        compatibleWith: ["messaging", "generic"],
      },
    ],
  },
  DatabaseNode: {
    type: "DatabaseNode",
    defaultDisplayName: "Database Node",
    dimensions: FOOTPRINTS.DatabaseNode,
    ports: [
      {
        id: "in-db",
        label: "SQL Query In",
        portType: "database",
        direction: "input",
        compatibleWith: ["database", "generic"],
      },
      {
        id: "out-repl",
        label: "WAL Replication Out",
        portType: "replication",
        direction: "output",
        compatibleWith: ["replication", "database"],
      },
    ],
  },
  ShardRing: {
    type: "ShardRing",
    defaultDisplayName: "Sharded Cluster",
    dimensions: FOOTPRINTS.ShardRing,
    ports: [
      {
        id: "in-db",
        label: "Sharded Query In",
        portType: "database",
        direction: "input",
        compatibleWith: ["database", "generic"],
      },
      {
        id: "out-repl",
        label: "Shard Replication",
        portType: "replication",
        direction: "bidirectional",
        compatibleWith: ["replication", "database", "generic"],
      },
    ],
  },
  ReplicaSet: {
    type: "ReplicaSet",
    defaultDisplayName: "Replica Set",
    dimensions: FOOTPRINTS.ReplicaSet,
    ports: [
      {
        id: "in-repl",
        label: "Replication Stream In",
        portType: "replication",
        direction: "input",
        compatibleWith: ["replication", "database"],
      },
      {
        id: "in-db",
        label: "Read Replica Query In",
        portType: "database",
        direction: "input",
        compatibleWith: ["database", "generic"],
      },
      {
        id: "out-db",
        label: "Replica Response Out",
        portType: "database",
        direction: "output",
        compatibleWith: ["database", "replication"],
      },
    ],
  },
};

export function validateHldPortConnection(
  sourceType: PrimitiveType,
  sourcePortId: string,
  targetType: PrimitiveType,
  targetPortId: string
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const srcSpec = PRIMITIVE_PORT_CATALOG[sourceType];
  const tgtSpec = PRIMITIVE_PORT_CATALOG[targetType];

  const srcPort = srcSpec.ports.find((p) => p.id === sourcePortId);
  if (!srcPort) {
    return {
      ok: false,
      reason: `Source primitive type "${sourceType}" has no port "${sourcePortId}"`,
    };
  }

  const tgtPort = tgtSpec.ports.find((p) => p.id === targetPortId);
  if (!tgtPort) {
    return {
      ok: false,
      reason: `Target primitive type "${targetType}" has no port "${targetPortId}"`,
    };
  }

  if (srcPort.direction === "input" && tgtPort.direction === "input") {
    return {
      ok: false,
      reason: `Cannot connect input port "${sourcePortId}" directly to input port "${targetPortId}"`,
    };
  }

  if (srcPort.direction === "output" && tgtPort.direction === "output") {
    return {
      ok: false,
      reason: `Cannot connect output port "${sourcePortId}" directly to output port "${targetPortId}"`,
    };
  }

  const forwardMatch =
    srcPort.portType === tgtPort.portType ||
    srcPort.compatibleWith.includes(tgtPort.portType) ||
    tgtPort.compatibleWith.includes(srcPort.portType);

  if (!forwardMatch) {
    return {
      ok: false,
      reason: `Incompatible port types "${srcPort.portType}" (${sourceType}.${sourcePortId}) and "${tgtPort.portType}" (${targetType}.${targetPortId})`,
    };
  }

  return { ok: true };
}
