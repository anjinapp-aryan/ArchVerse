import type {
  AssessmentDefinition,
  AssessmentQuestion,
  CurriculumLessonDefinition,
} from "@/engine/learning/learningTypes";
import type {
  LessonChapter,
  LessonDefinition,
  LessonExperiment,
  LessonStep,
} from "@/engine/lessons/lessonTypes";
import {
  LESSON_SCENARIOS,
  METRICS_SOURCE_NOTE,
  component,
  connection,
  dependency,
  quiz,
  stage,
  tierLabel,
} from "@/engine/lld/blueprints/blueprintHelpers";
import type { LLDBlueprint } from "@/engine/lld/lldTypes";
import type { PrimitiveType } from "@/engine/primitives/primitiveTypes";
import type {
  SimulationConfig,
  SimulationConnection,
  SimulationNode,
  SimulationNodeRole,
  SimulationScenario,
} from "@/engine/simulation/simulationTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import { computeTieredHldPositions } from "@/engine/factory/autoLayout";
import type {
  AIProviderId,
  ArtifactProvenance,
  ContentBrief,
  CurriculumPlanProposal,
  GeneratedContentBundle,
  GeneratedExperimentSpec,
  GeneratedGlossaryEntry,
  HldAnnotationSpec,
  HldConnectionSpec,
  HldPrimitiveSpec,
  HldTopologySpec,
} from "@/engine/factory/factoryTypes";
import { validateHldPortConnection } from "@/engine/factory/primitivePortCatalog";
import { sanitizeGeneratedText, slugifyTopic } from "@/engine/factory/sanitizer";

type TopologyArchetype =
  | "traffic-control"
  | "ledger-storage"
  | "streaming-pipeline"
  | "distributed-core";

interface PrimitiveBlueprintSeed {
  readonly id: string;
  readonly type: PrimitiveType;
  readonly displayName: string;
  readonly responsibility: string;
  readonly failureBehavior: string;
  readonly role: SimulationNodeRole;
  readonly baseProcessingMs: number;
  readonly maxConcurrency: number;
  readonly maxQueueCapacity: number;
  readonly annotationLabel: string;
}

interface ConnectionBlueprintSeed {
  readonly id: string;
  readonly sourcePrimitiveId: string;
  readonly sourcePortId: string;
  readonly targetPrimitiveId: string;
  readonly targetPortId: string;
  readonly routingStyle: "straight" | "elbow" | "routed";
  readonly direction: "unidirectional" | "bidirectional";
  readonly label: string;
  readonly semantics: string;
  readonly transitMs: number;
}

const KNOWN_PATH_TITLES: Readonly<Record<string, string>> = {
  "path-distributed-systems": "Distributed Systems Fundamentals",
  "path-system-design-fundamentals": "System Design Fundamentals",
  "path-backend-microservices": "Backend & Microservices Architecture",
  "path-scalability-reliability":
    "Scalability, Caching & Reliability Engineering",
  "path-advanced-system-design": "Advanced Real-World Systems",
};

const SCENARIO_PRESET_ORDER: readonly ScenarioPresetId[] = [
  "nominal",
  "traffic-spike",
  "cache-failure",
  "slow-database",
  "node-crash",
];

function shortText(value: string): string {
  const cleaned = sanitizeGeneratedText(value, 192);
  return cleaned.length >= 2 ? cleaned : "Architecture topic";
}

function longText(value: string): string {
  const cleaned = sanitizeGeneratedText(value, 1950);
  return cleaned.length >= 4 ? cleaned : "Architectural specification detail.";
}

function toSafeSlug(value: string, maxLength = 88): string {
  return slugifyTopic(value, maxLength);
}

function titleCaseFromSlug(slug: string): string {
  return slug
    .replace(/^path-/, "")
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function resolvePathTitle(targetPathId: string): string {
  const known = KNOWN_PATH_TITLES[targetPathId];
  if (known) {
    return shortText(known);
  }
  const derived = titleCaseFromSlug(targetPathId);
  return shortText(derived || "Custom Architecture Path");
}

function pickConcept(brief: ContentBrief, index: number, fallback: string): string {
  const candidate = brief.desiredConcepts[index] ?? brief.learningObjectives[index];
  return shortText(candidate ?? fallback);
}

export function buildUniqueSlug(brief: ContentBrief, jobId: string): string {
  const base = slugifyTopic(brief.topic, 32);
  const suffix =
    jobId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .slice(-6) || "0001";
  return `${base}-${suffix}`;
}

export function normalizeTargetPathId(targetPathId: string): string {
  const trimmed = targetPathId.trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9-]{1,94}$/.test(trimmed)) {
    return trimmed;
  }
  return toSafeSlug(targetPathId, 64);
}

export function sanitizeContentBrief(brief: ContentBrief): ContentBrief {
  const cleanedObjectives = brief.learningObjectives
    .map((item) => shortText(item))
    .filter((item) => item.length >= 2);
  const cleanedConcepts = brief.desiredConcepts
    .map((item) => shortText(item))
    .filter((item) => item.length >= 2);

  return {
    ...(brief.id ? { id: toSafeSlug(brief.id, 64) } : {}),
    topic: shortText(brief.topic),
    domain: brief.domain,
    difficulty: brief.difficulty,
    targetPathId: normalizeTargetPathId(brief.targetPathId),
    learningObjectives:
      cleanedObjectives.length > 0
        ? cleanedObjectives
        : [`Design and reason about ${shortText(brief.topic)} under failure and scale`],
    prerequisiteConcepts: brief.prerequisiteConcepts.map((item) =>
      shortText(item)
    ),
    targetDurationMinutes: Math.min(
      180,
      Math.max(10, Math.round(brief.targetDurationMinutes))
    ),
    technicalDepth: brief.technicalDepth,
    desiredConcepts:
      cleanedConcepts.length > 0
        ? cleanedConcepts
        : [`${shortText(brief.topic)} fundamentals`],
    scope: { ...brief.scope },
    ...(brief.hldFocusNote
      ? { hldFocusNote: longText(brief.hldFocusNote) }
      : {}),
    ...(brief.lldFocusNote
      ? { lldFocusNote: longText(brief.lldFocusNote) }
      : {}),
    ...(brief.simulationFocusNote
      ? { simulationFocusNote: longText(brief.simulationFocusNote) }
      : {}),
    ...(brief.assessmentFocusNote
      ? { assessmentFocusNote: longText(brief.assessmentFocusNote) }
      : {}),
    constraints: brief.constraints.map((item) => shortText(item)),
    ...(brief.preferredProvider
      ? { preferredProvider: brief.preferredProvider }
      : {}),
    ...(brief.preferredModel
      ? { preferredModel: sanitizeGeneratedText(brief.preferredModel, 120) }
      : {}),
  };
}

function classifyArchetype(brief: ContentBrief): TopologyArchetype {
  const haystack = [
    brief.topic,
    ...brief.desiredConcepts,
    ...brief.learningObjectives,
    brief.hldFocusNote ?? "",
  ]
    .join(" ")
    .toLowerCase();

  if (
    /\b(rate limit|throttl|gateway|cdn|dns|proxy|firewall|ingress|edge|quota)\b/.test(
      haystack
    ) ||
    brief.domain === "networking"
  ) {
    return "traffic-control";
  }

  if (
    /\b(ledger|payment|transaction|wal|consensus|shard|database|storage|consistency|idempoten|settlement)\b/.test(
      haystack
    ) ||
    brief.domain === "database-internals"
  ) {
    return "ledger-storage";
  }

  if (
    /\b(notification|stream|queue|broker|kafka|webhook|pipeline|async|pub|fanout|chat|alert|event)\b/.test(
      haystack
    )
  ) {
    return "streaming-pipeline";
  }

  return "distributed-core";
}

function getArchetypeSeeds(
  brief: ContentBrief,
  archetype: TopologyArchetype
): {
  readonly primitives: readonly PrimitiveBlueprintSeed[];
  readonly connections: readonly ConnectionBlueprintSeed[];
} {
  const topic = shortText(brief.topic);
  const concept0 = pickConcept(brief, 0, "Core Coordination");
  const concept1 = pickConcept(brief, 1, "State & Caching");
  const concept2 = pickConcept(brief, 2, "Resilience & Backpressure");

  if (archetype === "traffic-control") {
    return {
      primitives: [
        {
          id: "client-cluster",
          type: "ClientCluster",
          displayName: "Client Fleet",
          responsibility: `Generates bursty and steady API traffic toward the ${topic} edge boundary.`,
          failureBehavior:
            "Retries idempotent requests with jittered exponential backoff when receiving 429 or 503 responses.",
          role: "gateway",
          baseProcessingMs: 12,
          maxConcurrency: 16,
          maxQueueCapacity: 40,
          annotationLabel: "Client Traffic Origin",
        },
        {
          id: "cdn-edge",
          type: "CDNEdge",
          displayName: "Edge POP",
          responsibility: `Terminates TLS near callers and absorbs static or early-rejected traffic before reaching ${topic} control planes.`,
          failureBehavior:
            "Falls back to regional gateway POPs when an edge node degrades.",
          role: "gateway",
          baseProcessingMs: 18,
          maxConcurrency: 14,
          maxQueueCapacity: 32,
          annotationLabel: "Edge Termination & Early Filtering",
        },
        {
          id: "api-gateway",
          type: "APIGateway",
          displayName: "Policy Gateway",
          responsibility: `Enforces ingress authentication, ${concept0}, and per-tenant quota checks on every request.`,
          failureBehavior:
            "Fails open or sheds non-critical tiers gracefully when quota state stores become unreachable.",
          role: "gateway",
          baseProcessingMs: 32,
          maxConcurrency: 10,
          maxQueueCapacity: 28,
          annotationLabel: "Gateway Policy & Quota Enforcement",
        },
        {
          id: "load-balancer",
          type: "LoadBalancer",
          displayName: "L7 Load Balancer",
          responsibility: `Balances admitted ${topic} requests across healthy stateless policy evaluators using least-connections routing.`,
          failureBehavior:
            "Evicts unhealthy compute endpoints after consecutive failed health checks.",
          role: "gateway",
          baseProcessingMs: 16,
          maxConcurrency: 12,
          maxQueueCapacity: 32,
          annotationLabel: "Health-Aware L7 Routing",
        },
        {
          id: "policy-service",
          type: "ServiceNode",
          displayName: "Enforcement Service",
          responsibility: `Executes ${topic} business rules, coordinates ${concept1}, and computes sliding-window or token decisions.`,
          failureBehavior:
            "Triggers local circuit breakers and queues overflow rejections when downstream stores stall.",
          role: "compute",
          baseProcessingMs: 65,
          maxConcurrency: 5,
          maxQueueCapacity: 18,
          annotationLabel: "Core Enforcement Compute",
        },
        {
          id: "counter-cache",
          type: "CacheCluster",
          displayName: "Distributed State Cache",
          responsibility: `Stores hot counters, leases, and ${concept1} state in low-latency memory shards.`,
          failureBehavior:
            "Cache partition loss forces fallback to local in-memory approximations and origin rule lookup.",
          role: "cache",
          baseProcessingMs: 20,
          maxConcurrency: 10,
          maxQueueCapacity: 24,
          annotationLabel: "Low-Latency Distributed State",
        },
        {
          id: "policy-database",
          type: "DatabaseNode",
          displayName: "Policy & Audit Store",
          responsibility: `Persists durable tenant rules, configuration snapshots, and ${concept2} audit records.`,
          failureBehavior:
            "Slow disk flushes increase write latency and back up async synchronization workers.",
          role: "database",
          baseProcessingMs: 120,
          maxConcurrency: 4,
          maxQueueCapacity: 14,
          annotationLabel: "Durable Configuration & Audit DB",
        },
        {
          id: "telemetry-broker",
          type: "MessageBroker",
          displayName: "Telemetry Broker",
          responsibility: `Buffers asynchronous quota usage events and ${concept2} alerts off the hot request path.`,
          failureBehavior:
            "Retains unacknowledged events on disk until consumer workers recover.",
          role: "compute",
          baseProcessingMs: 28,
          maxConcurrency: 8,
          maxQueueCapacity: 24,
          annotationLabel: "Async Telemetry Stream",
        },
        {
          id: "rollup-workers",
          type: "WorkerPool",
          displayName: "Rollup Worker Pool",
          responsibility: `Aggregates usage metrics and flushes batched ${topic} audit records into durable storage.`,
          failureBehavior:
            "Re-queues failed batches using bounded backoff and dead-letter routing.",
          role: "compute",
          baseProcessingMs: 55,
          maxConcurrency: 4,
          maxQueueCapacity: 16,
          annotationLabel: "Background Aggregation Workers",
        },
      ],
      connections: [
        {
          id: "conn-client-cdn",
          sourcePrimitiveId: "client-cluster",
          sourcePortId: "out-http",
          targetPrimitiveId: "cdn-edge",
          targetPortId: "in-http",
          routingStyle: "straight",
          direction: "unidirectional",
          label: "TLS Ingress",
          semantics: "Client traffic enters the nearest edge POP over HTTPS.",
          transitMs: 90,
        },
        {
          id: "conn-cdn-gateway",
          sourcePrimitiveId: "cdn-edge",
          sourcePortId: "out-http",
          targetPrimitiveId: "api-gateway",
          targetPortId: "in-http",
          routingStyle: "straight",
          direction: "unidirectional",
          label: "Origin Forward",
          semantics: "Dynamic API calls pass from edge POP to the policy gateway.",
          transitMs: 110,
        },
        {
          id: "conn-gateway-lb",
          sourcePrimitiveId: "api-gateway",
          sourcePortId: "out-http",
          targetPrimitiveId: "load-balancer",
          targetPortId: "in-http",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Routed Traffic",
          semantics: "Authenticated requests are dispatched to the L7 load balancer.",
          transitMs: 85,
        },
        {
          id: "conn-lb-service",
          sourcePrimitiveId: "load-balancer",
          sourcePortId: "out-a",
          targetPrimitiveId: "policy-service",
          targetPortId: "in-http",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Balanced Dispatch",
          semantics: "Load balancer routes requests to healthy enforcement nodes.",
          transitMs: 120,
        },
        {
          id: "conn-service-cache",
          sourcePrimitiveId: "policy-service",
          sourcePortId: "out-cache",
          targetPrimitiveId: "counter-cache",
          targetPortId: "in-cache",
          routingStyle: "routed",
          direction: "bidirectional",
          label: "Atomic State Check",
          semantics: `Atomic read/increment against ${concept1} counters.`,
          transitMs: 110,
        },
        {
          id: "conn-cache-db",
          sourcePrimitiveId: "counter-cache",
          sourcePortId: "out-db",
          targetPrimitiveId: "policy-database",
          targetPortId: "in-db",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Rule Cache Fill",
          semantics: "Cache misses hydrate tenant policy definitions from durable DB.",
          transitMs: 165,
        },
        {
          id: "conn-service-db",
          sourcePrimitiveId: "policy-service",
          sourcePortId: "out-db",
          targetPrimitiveId: "policy-database",
          targetPortId: "in-db",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Policy Fallback Read",
          semantics: "Direct policy read when cache cluster is degraded or offline.",
          transitMs: 190,
        },
        {
          id: "conn-service-broker",
          sourcePrimitiveId: "policy-service",
          sourcePortId: "out-msg",
          targetPrimitiveId: "telemetry-broker",
          targetPortId: "in-msg",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Usage Event Publish",
          semantics: "Publishes non-blocking audit and metering events.",
          transitMs: 105,
        },
        {
          id: "conn-broker-workers",
          sourcePrimitiveId: "telemetry-broker",
          sourcePortId: "out-msg",
          targetPrimitiveId: "rollup-workers",
          targetPortId: "in-msg",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Batch Consume",
          semantics: "Workers pull buffered telemetry events for aggregation.",
          transitMs: 130,
        },
        {
          id: "conn-workers-db",
          sourcePrimitiveId: "rollup-workers",
          sourcePortId: "out-db",
          targetPrimitiveId: "policy-database",
          targetPortId: "in-db",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Audit Persist",
          semantics: "Commits aggregated metering checkpoints to durable storage.",
          transitMs: 170,
        },
      ],
    };
  }

  if (archetype === "ledger-storage") {
    return {
      primitives: [
        {
          id: "client-cluster",
          type: "ClientCluster",
          displayName: "Payment Clients",
          responsibility: `Submits idempotent commands and balance queries into the ${topic} platform.`,
          failureBehavior:
            "Replays requests using the same idempotency key so transient timeouts never double-post entries.",
          role: "gateway",
          baseProcessingMs: 14,
          maxConcurrency: 14,
          maxQueueCapacity: 32,
          annotationLabel: "Idempotent Command Origin",
        },
        {
          id: "api-gateway",
          type: "APIGateway",
          displayName: "Ingress Gateway",
          responsibility: `Validates caller signatures, schema contracts, and ${concept0} headers at the boundary.`,
          failureBehavior:
            "Rejects malformed or unauthorized payloads immediately before touching transactional compute.",
          role: "gateway",
          baseProcessingMs: 36,
          maxConcurrency: 10,
          maxQueueCapacity: 24,
          annotationLabel: "Zero-Trust Boundary & Schema Guard",
        },
        {
          id: "load-balancer",
          type: "LoadBalancer",
          displayName: "Service Load Balancer",
          responsibility: `Distributes ${topic} commands across stateless coordinator nodes with fast health probes.`,
          failureBehavior:
            "Drains failing coordinator nodes and shifts traffic to healthy instances.",
          role: "gateway",
          baseProcessingMs: 18,
          maxConcurrency: 12,
          maxQueueCapacity: 28,
          annotationLabel: "Coordinator Traffic Distribution",
        },
        {
          id: "ledger-service",
          type: "ServiceNode",
          displayName: "Transaction Coordinator",
          responsibility: `Orchestrates ${concept0}, validates invariants, and writes double-entry state for ${topic}.`,
          failureBehavior:
            "Aborts uncommitted transactions cleanly and propagates deterministic conflict errors.",
          role: "compute",
          baseProcessingMs: 85,
          maxConcurrency: 5,
          maxQueueCapacity: 16,
          annotationLabel: "ACID Coordinator & Invariant Engine",
        },
        {
          id: "idempotency-cache",
          type: "CacheCluster",
          displayName: "Idempotency & Hot Cache",
          responsibility: `Caches recent idempotency outcomes and hot read projections for ${concept1}.`,
          failureBehavior:
            "On cache outage, falls back to the primary ledger database for idempotency verification.",
          role: "cache",
          baseProcessingMs: 22,
          maxConcurrency: 10,
          maxQueueCapacity: 22,
          annotationLabel: "Deduplication & Read Cache",
        },
        {
          id: "primary-ledger-db",
          type: "DatabaseNode",
          displayName: "Primary Ledger DB",
          responsibility: `Enforces serializable write-ahead logging and ${concept1} durability as the single source of truth.`,
          failureBehavior:
            "Lock contention or slow WAL fsyncs elevate p99 commit latency and trigger queue buildup.",
          role: "database",
          baseProcessingMs: 145,
          maxConcurrency: 3,
          maxQueueCapacity: 12,
          annotationLabel: "Write-Ahead Durable Ledger",
        },
        {
          id: "audit-replica-set",
          type: "ReplicaSet",
          displayName: "Read & Audit Replicas",
          responsibility: `Streams WAL changes from primary storage to serve ${concept2} analytics and read queries.`,
          failureBehavior:
            "Replication lag temporarily delays read-your-own-writes consistency on secondary reads.",
          role: "database",
          baseProcessingMs: 70,
          maxConcurrency: 6,
          maxQueueCapacity: 18,
          annotationLabel: "WAL-Replicated Read Tier",
        },
        {
          id: "settlement-broker",
          type: "MessageBroker",
          displayName: "Outbox Event Broker",
          responsibility: `Delivers committed ${topic} domain events reliably to downstream reconciliation consumers.`,
          failureBehavior:
            "Buffers undelivered settlement messages until worker consumers acknowledge processing.",
          role: "compute",
          baseProcessingMs: 32,
          maxConcurrency: 8,
          maxQueueCapacity: 24,
          annotationLabel: "Transactional Outbox Stream",
        },
        {
          id: "reconcile-workers",
          type: "WorkerPool",
          displayName: "Settlement Workers",
          responsibility: `Executes asynchronous ${concept2} reconciliation and external webhook notifications.`,
          failureBehavior:
            "Uses idempotent checkpointing and dead-letter queues when downstream partners time out.",
          role: "compute",
          baseProcessingMs: 75,
          maxConcurrency: 4,
          maxQueueCapacity: 16,
          annotationLabel: "Async Reconciliation Pool",
        },
      ],
      connections: [
        {
          id: "conn-client-gateway",
          sourcePrimitiveId: "client-cluster",
          sourcePortId: "out-http",
          targetPrimitiveId: "api-gateway",
          targetPortId: "in-http",
          routingStyle: "straight",
          direction: "unidirectional",
          label: "Command Submit",
          semantics: "Clients submit signed commands with idempotency keys.",
          transitMs: 120,
        },
        {
          id: "conn-gateway-lb",
          sourcePrimitiveId: "api-gateway",
          sourcePortId: "out-http",
          targetPrimitiveId: "load-balancer",
          targetPortId: "in-http",
          routingStyle: "straight",
          direction: "unidirectional",
          label: "Validated Request",
          semantics: "Gateway forwards authenticated commands to load balancer.",
          transitMs: 95,
        },
        {
          id: "conn-lb-service",
          sourcePrimitiveId: "load-balancer",
          sourcePortId: "out-a",
          targetPrimitiveId: "ledger-service",
          targetPortId: "in-http",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Coordinator Route",
          semantics: "Dispatches command to an active transaction coordinator.",
          transitMs: 130,
        },
        {
          id: "conn-service-cache",
          sourcePrimitiveId: "ledger-service",
          sourcePortId: "out-cache",
          targetPrimitiveId: "idempotency-cache",
          targetPortId: "in-cache",
          routingStyle: "routed",
          direction: "bidirectional",
          label: "Idempotency Lookup",
          semantics: "Checks for prior execution before starting a DB transaction.",
          transitMs: 115,
        },
        {
          id: "conn-cache-db",
          sourcePrimitiveId: "idempotency-cache",
          sourcePortId: "out-db",
          targetPrimitiveId: "primary-ledger-db",
          targetPortId: "in-db",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Ledger Commit",
          semantics: "Misses and authoritative state writes commit to the primary WAL.",
          transitMs: 185,
        },
        {
          id: "conn-db-replica",
          sourcePrimitiveId: "primary-ledger-db",
          sourcePortId: "out-repl",
          targetPrimitiveId: "audit-replica-set",
          targetPortId: "in-repl",
          routingStyle: "straight",
          direction: "unidirectional",
          label: "WAL Stream",
          semantics: "Replicates committed ledger entries to read/audit replicas.",
          transitMs: 140,
        },
        {
          id: "conn-service-db",
          sourcePrimitiveId: "ledger-service",
          sourcePortId: "out-db",
          targetPrimitiveId: "primary-ledger-db",
          targetPortId: "in-db",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Direct ACID Write",
          semantics: "Direct transactional commit path when bypassing cache.",
          transitMs: 195,
        },
        {
          id: "conn-service-broker",
          sourcePrimitiveId: "ledger-service",
          sourcePortId: "out-msg",
          targetPrimitiveId: "settlement-broker",
          targetPortId: "in-msg",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Outbox Publish",
          semantics: "Emits committed ledger events to settlement consumers.",
          transitMs: 120,
        },
        {
          id: "conn-broker-workers",
          sourcePrimitiveId: "settlement-broker",
          sourcePortId: "out-msg",
          targetPrimitiveId: "reconcile-workers",
          targetPortId: "in-msg",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Settlement Consume",
          semantics: "Workers process reconciliation tasks asynchronously.",
          transitMs: 135,
        },
      ],
    };
  }

  if (archetype === "streaming-pipeline") {
    return {
      primitives: [
        {
          id: "client-cluster",
          type: "ClientCluster",
          displayName: "Producer Clients",
          responsibility: `Produces high-volume ${topic} trigger events and status queries.`,
          failureBehavior:
            "Buffers unsent triggers locally or retries with exponential backoff on transient 5xx errors.",
          role: "gateway",
          baseProcessingMs: 12,
          maxConcurrency: 16,
          maxQueueCapacity: 36,
          annotationLabel: "Event Producer Fleet",
        },
        {
          id: "api-gateway",
          type: "APIGateway",
          displayName: "Ingestion Gateway",
          responsibility: `Terminates TLS, enforces ${concept0} quotas, and validates event schemas.`,
          failureBehavior:
            "Sheds low-priority traffic under extreme ingress bursts to protect core pipeline stability.",
          role: "gateway",
          baseProcessingMs: 32,
          maxConcurrency: 10,
          maxQueueCapacity: 28,
          annotationLabel: "Schema Validation & Ingress Quota",
        },
        {
          id: "load-balancer",
          type: "LoadBalancer",
          displayName: "Ingress Load Balancer",
          responsibility: `Spreads ${topic} ingestion requests evenly across stateless ingestion workers.`,
          failureBehavior:
            "Detects unresponsive ingestion pods via active probes and reroutes traffic.",
          role: "gateway",
          baseProcessingMs: 16,
          maxConcurrency: 12,
          maxQueueCapacity: 28,
          annotationLabel: "Stateless Ingress Balancing",
        },
        {
          id: "ingest-service",
          type: "ServiceNode",
          displayName: "Ingestion & Routing Service",
          responsibility: `Enriches payloads with ${concept1}, checks deduplication keys, and enqueues fanout jobs.`,
          failureBehavior:
            "Applies backpressure and returns 429/503 if broker partitions exceed queue thresholds.",
          role: "compute",
          baseProcessingMs: 68,
          maxConcurrency: 5,
          maxQueueCapacity: 18,
          annotationLabel: "Enrichment & Fanout Router",
        },
        {
          id: "preference-cache",
          type: "CacheCluster",
          displayName: "Routing & Preference Cache",
          responsibility: `Serves sub-millisecond recipient preferences, templates, and ${concept1} metadata.`,
          failureBehavior:
            "Cache misses fall back to the durable store while keeping circuit limits on database reads.",
          role: "cache",
          baseProcessingMs: 20,
          maxConcurrency: 10,
          maxQueueCapacity: 24,
          annotationLabel: "Hot Metadata & Deduplication Cache",
        },
        {
          id: "delivery-store",
          type: "DatabaseNode",
          displayName: "Delivery State Store",
          responsibility: `Persists subscriptions, delivery receipts, and ${concept2} audit state.`,
          failureBehavior:
            "Elevated write latency slows checkpoint commits and raises worker retry queues.",
          role: "database",
          baseProcessingMs: 130,
          maxConcurrency: 4,
          maxQueueCapacity: 14,
          annotationLabel: "Durable State & Delivery Log",
        },
        {
          id: "event-broker",
          type: "MessageBroker",
          displayName: "Partitioned Event Broker",
          responsibility: `Decouples ingestion spikes from downstream delivery via partitioned ${concept0} topics.`,
          failureBehavior:
            "Consumer lag grows during downstream outages without dropping acknowledged events.",
          role: "compute",
          baseProcessingMs: 26,
          maxConcurrency: 10,
          maxQueueCapacity: 32,
          annotationLabel: "Partitioned Durable Event Log",
        },
        {
          id: "dispatch-workers",
          type: "WorkerPool",
          displayName: "Delivery Worker Pool",
          responsibility: `Consumes partitioned events, applies ${concept2} retries, and dispatches final outputs.`,
          failureBehavior:
            "Routes poisoned or exhausted messages to a dead-letter topic after max retries.",
          role: "compute",
          baseProcessingMs: 60,
          maxConcurrency: 6,
          maxQueueCapacity: 20,
          annotationLabel: "Concurrent Delivery Workers",
        },
      ],
      connections: [
        {
          id: "conn-client-gateway",
          sourcePrimitiveId: "client-cluster",
          sourcePortId: "out-http",
          targetPrimitiveId: "api-gateway",
          targetPortId: "in-http",
          routingStyle: "straight",
          direction: "unidirectional",
          label: "Event Publish",
          semantics: "Producers push event payloads into the ingestion gateway.",
          transitMs: 105,
        },
        {
          id: "conn-gateway-lb",
          sourcePrimitiveId: "api-gateway",
          sourcePortId: "out-http",
          targetPrimitiveId: "load-balancer",
          targetPortId: "in-http",
          routingStyle: "straight",
          direction: "unidirectional",
          label: "Admitted Events",
          semantics: "Gateway forwards schema-valid events to the load balancer.",
          transitMs: 85,
        },
        {
          id: "conn-lb-service",
          sourcePrimitiveId: "load-balancer",
          sourcePortId: "out-a",
          targetPrimitiveId: "ingest-service",
          targetPortId: "in-http",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Ingest Route",
          semantics: "Load balancer routes requests to ingestion compute nodes.",
          transitMs: 120,
        },
        {
          id: "conn-service-cache",
          sourcePrimitiveId: "ingest-service",
          sourcePortId: "out-cache",
          targetPrimitiveId: "preference-cache",
          targetPortId: "in-cache",
          routingStyle: "routed",
          direction: "bidirectional",
          label: "Preference Lookup",
          semantics: "Reads recipient rules and deduplication tokens from cache.",
          transitMs: 110,
        },
        {
          id: "conn-cache-db",
          sourcePrimitiveId: "preference-cache",
          sourcePortId: "out-db",
          targetPrimitiveId: "delivery-store",
          targetPortId: "in-db",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Metadata Fill",
          semantics: "Hydrates cache misses and persists state snapshots.",
          transitMs: 170,
        },
        {
          id: "conn-service-broker",
          sourcePrimitiveId: "ingest-service",
          sourcePortId: "out-msg",
          targetPrimitiveId: "event-broker",
          targetPortId: "in-msg",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Partition Enqueue",
          semantics: "Appends enriched events to partitioned broker topics.",
          transitMs: 115,
        },
        {
          id: "conn-broker-workers",
          sourcePrimitiveId: "event-broker",
          sourcePortId: "out-msg",
          targetPrimitiveId: "dispatch-workers",
          targetPortId: "in-msg",
          routingStyle: "elbow",
          direction: "unidirectional",
          label: "Worker Consume",
          semantics: "Worker group pulls partitions and tracks offset commits.",
          transitMs: 125,
        },
        {
          id: "conn-workers-db",
          sourcePrimitiveId: "dispatch-workers",
          sourcePortId: "out-db",
          targetPrimitiveId: "delivery-store",
          targetPortId: "in-db",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Receipt Write",
          semantics: "Records delivery status and retry checkpoints.",
          transitMs: 165,
        },
        {
          id: "conn-workers-cache",
          sourcePrimitiveId: "dispatch-workers",
          sourcePortId: "out-cache",
          targetPrimitiveId: "preference-cache",
          targetPortId: "in-cache",
          routingStyle: "routed",
          direction: "unidirectional",
          label: "Cache Status Update",
          semantics: "Refreshes delivery status cache for fast status polling.",
          transitMs: 110,
        },
      ],
    };
  }

  return {
    primitives: [
      {
        id: "client-cluster",
        type: "ClientCluster",
        displayName: "Client Cluster",
        responsibility: `Issues concurrent read and write workloads to the ${topic} architecture.`,
        failureBehavior:
          "Applies jittered retries and degrades non-essential UI fetches under elevated tail latency.",
        role: "gateway",
        baseProcessingMs: 12,
        maxConcurrency: 16,
        maxQueueCapacity: 36,
        annotationLabel: "External Client Workload",
      },
      {
        id: "api-gateway",
        type: "APIGateway",
        displayName: "API Gateway",
        responsibility: `Authenticates requests, enforces rate quotas, and terminates TLS for ${topic}.`,
        failureBehavior:
          "Sheds excess burst traffic with 429/503 responses to protect downstream compute pools.",
        role: "gateway",
        baseProcessingMs: 36,
        maxConcurrency: 10,
        maxQueueCapacity: 26,
        annotationLabel: "Ingress Security & Rate Control",
      },
      {
        id: "load-balancer",
        type: "LoadBalancer",
        displayName: "Load Balancer",
        responsibility: `Routes ${topic} requests across stateless service instances using active health checks.`,
        failureBehavior:
          "Automatically removes degraded nodes from the active backend rotation.",
        role: "gateway",
        baseProcessingMs: 18,
        maxConcurrency: 12,
        maxQueueCapacity: 28,
        annotationLabel: "Health-Probed Traffic Routing",
      },
      {
        id: "core-service",
        type: "ServiceNode",
        displayName: "Core Domain Service",
        responsibility: `Implements ${concept0}, coordinates ${concept1}, and orchestrates synchronous and async flows.`,
        failureBehavior:
          "Trips circuit breakers and queues overflow work when downstream dependencies slow down.",
        role: "compute",
        baseProcessingMs: 80,
        maxConcurrency: 5,
        maxQueueCapacity: 16,
        annotationLabel: "Stateless Domain Compute",
      },
      {
        id: "cache-cluster",
        type: "CacheCluster",
        displayName: "Distributed Cache Cluster",
        responsibility: `Accelerates hot lookups for ${concept1} via cache-aside reads and bounded TTLs.`,
        failureBehavior:
          "Cache failure routes all reads directly to primary storage, increasing database load.",
        role: "cache",
        baseProcessingMs: 22,
        maxConcurrency: 10,
        maxQueueCapacity: 24,
        annotationLabel: "In-Memory Cache-Aside Layer",
      },
      {
        id: "primary-database",
        type: "DatabaseNode",
        displayName: "Primary Database",
        responsibility: `Guarantees durable persistence and authoritative state transitions for ${topic}.`,
        failureBehavior:
          "I/O saturation amplifies query latency and causes upstream worker queue buildup.",
        role: "database",
        baseProcessingMs: 140,
        maxConcurrency: 3,
        maxQueueCapacity: 12,
        annotationLabel: "Durable Primary Persistence",
      },
      {
        id: "read-replicas",
        type: "ReplicaSet",
        displayName: "Read Replica Set",
        responsibility: `Scales read-heavy queries for ${concept2} via asynchronous replication streams.`,
        failureBehavior:
          "Replication lag requires critical reads to route back to the primary database.",
        role: "database",
        baseProcessingMs: 75,
        maxConcurrency: 6,
        maxQueueCapacity: 18,
        annotationLabel: "Read Scaling Replica Tier",
      },
      {
        id: "async-broker",
        type: "MessageBroker",
        displayName: "Async Message Broker",
        responsibility: `Buffers background jobs and ${concept2} side effects outside the critical latency path.`,
        failureBehavior:
          "Accumulates backlog safely until background workers resume processing.",
        role: "compute",
        baseProcessingMs: 28,
        maxConcurrency: 8,
        maxQueueCapacity: 24,
        annotationLabel: "Decoupled Async Event Bus",
      },
      {
        id: "worker-pool",
        type: "WorkerPool",
        displayName: "Background Worker Pool",
        responsibility: `Executes asynchronous tasks, projections, and ${topic} maintenance jobs.`,
        failureBehavior:
          "Retries transient errors with backoff and isolates poison messages to dead-letter queues.",
        role: "compute",
        baseProcessingMs: 65,
        maxConcurrency: 4,
        maxQueueCapacity: 16,
        annotationLabel: "Asynchronous Worker Pool",
      },
    ],
    connections: [
      {
        id: "conn-client-gateway",
        sourcePrimitiveId: "client-cluster",
        sourcePortId: "out-http",
        targetPrimitiveId: "api-gateway",
        targetPortId: "in-http",
        routingStyle: "straight",
        direction: "unidirectional",
        label: "HTTPS Ingress",
        semantics: "Client requests arrive at the API gateway boundary.",
        transitMs: 110,
      },
      {
        id: "conn-gateway-lb",
        sourcePrimitiveId: "api-gateway",
        sourcePortId: "out-http",
        targetPrimitiveId: "load-balancer",
        targetPortId: "in-http",
        routingStyle: "straight",
        direction: "unidirectional",
        label: "Authenticated Route",
        semantics: "Gateway passes authorized traffic to the load balancer.",
        transitMs: 90,
      },
      {
        id: "conn-lb-service",
        sourcePrimitiveId: "load-balancer",
        sourcePortId: "out-a",
        targetPrimitiveId: "core-service",
        targetPortId: "in-http",
        routingStyle: "elbow",
        direction: "unidirectional",
        label: "Balanced Dispatch",
        semantics: "Distributes incoming calls across healthy domain service nodes.",
        transitMs: 125,
      },
      {
        id: "conn-service-cache",
        sourcePrimitiveId: "core-service",
        sourcePortId: "out-cache",
        targetPrimitiveId: "cache-cluster",
        targetPortId: "in-cache",
        routingStyle: "routed",
        direction: "bidirectional",
        label: "Cache-Aside Lookup",
        semantics: `Checks ${concept1} cache before hitting primary storage.`,
        transitMs: 115,
      },
      {
        id: "conn-cache-db",
        sourcePrimitiveId: "cache-cluster",
        sourcePortId: "out-db",
        targetPrimitiveId: "primary-database",
        targetPortId: "in-db",
        routingStyle: "routed",
        direction: "unidirectional",
        label: "Origin Read-Through",
        semantics: "Loads authoritative records from primary storage on cache miss.",
        transitMs: 180,
      },
      {
        id: "conn-db-replica",
        sourcePrimitiveId: "primary-database",
        sourcePortId: "out-repl",
        targetPrimitiveId: "read-replicas",
        targetPortId: "in-repl",
        routingStyle: "straight",
        direction: "unidirectional",
        label: "WAL Replication",
        semantics: "Streams committed state changes to read replicas.",
        transitMs: 140,
      },
      {
        id: "conn-service-db",
        sourcePrimitiveId: "core-service",
        sourcePortId: "out-db",
        targetPrimitiveId: "primary-database",
        targetPortId: "in-db",
        routingStyle: "routed",
        direction: "unidirectional",
        label: "Authoritative Write",
        semantics: "Writes durable mutations directly to the primary database.",
        transitMs: 195,
      },
      {
        id: "conn-service-broker",
        sourcePrimitiveId: "core-service",
        sourcePortId: "out-msg",
        targetPrimitiveId: "async-broker",
        targetPortId: "in-msg",
        routingStyle: "elbow",
        direction: "unidirectional",
        label: "Async Publish",
        semantics: "Enqueues non-blocking background events to the broker.",
        transitMs: 115,
      },
      {
        id: "conn-broker-workers",
        sourcePrimitiveId: "async-broker",
        sourcePortId: "out-msg",
        targetPrimitiveId: "worker-pool",
        targetPortId: "in-msg",
        routingStyle: "elbow",
        direction: "unidirectional",
        label: "Job Consume",
        semantics: "Worker pool consumes queued events asynchronously.",
        transitMs: 130,
      },
    ],
  };
}

export function buildMockHldTopology(
  brief: ContentBrief,
  jobId: string
): HldTopologySpec {
  const cleanBrief = sanitizeContentBrief(brief);
  const slug = buildUniqueSlug(cleanBrief, jobId);
  const archetype = classifyArchetype(cleanBrief);
  const seeds = getArchetypeSeeds(cleanBrief, archetype);

  const positions = computeTieredHldPositions(
    seeds.primitives.map((p) => ({ id: p.id, type: p.type }))
  );

  const primitives: HldPrimitiveSpec[] = seeds.primitives.map((seed, index) => ({
    id: seed.id,
    type: seed.type,
    displayName: shortText(seed.displayName),
    responsibility: longText(seed.responsibility),
    failureBehavior: longText(seed.failureBehavior),
    position: positions[index] ?? [0, 0, 0],
    simulationNodeId: seed.id,
  }));

  const typeById = new Map<string, PrimitiveType>(
    primitives.map((p) => [p.id, p.type])
  );

  const connections: HldConnectionSpec[] = seeds.connections.map((conn) => {
    const srcType = typeById.get(conn.sourcePrimitiveId);
    const tgtType = typeById.get(conn.targetPrimitiveId);
    if (!srcType || !tgtType) {
      throw new Error(
        `Mock HLD topology references missing primitive in connection "${conn.id}"`
      );
    }
    const validation = validateHldPortConnection(
      srcType,
      conn.sourcePortId,
      tgtType,
      conn.targetPortId
    );
    if (!validation.ok) {
      throw new Error(
        `Mock HLD connection "${conn.id}" failed port validation: ${validation.reason}`
      );
    }

    return {
      id: conn.id,
      sourcePrimitiveId: conn.sourcePrimitiveId,
      sourcePortId: conn.sourcePortId,
      targetPrimitiveId: conn.targetPrimitiveId,
      targetPortId: conn.targetPortId,
      routingStyle: conn.routingStyle,
      direction: conn.direction,
      label: shortText(conn.label),
      semantics: longText(conn.semantics),
      simulationConnectionId: conn.id,
    };
  });

  const annotations: HldAnnotationSpec[] = seeds.primitives.map(
    (seed, idx) => ({
      number: idx + 1,
      label: shortText(seed.annotationLabel),
      anchorPrimitiveId: seed.id,
    })
  );

  return {
    id: toSafeSlug(`hld-${slug}`, 88),
    title: shortText(`${cleanBrief.topic} — System Topology`),
    description: longText(
      `End-to-end 3D architecture for ${cleanBrief.topic}, covering ingress protection, stateless coordination, ${pickConcept(cleanBrief, 0, "caching")}, and durable storage.${cleanBrief.hldFocusNote ? ` Focus: ${cleanBrief.hldFocusNote}` : ""}`
    ),
    primitives,
    connections,
    annotations,
  };
}

function findPrimaryNodeId(
  topology: HldTopologySpec,
  preferredTypes: readonly PrimitiveType[],
  fallbackIndex: number
): string {
  for (const preferred of preferredTypes) {
    const match = topology.primitives.find((p) => p.type === preferred);
    if (match) {
      return match.simulationNodeId;
    }
  }
  const fallback = topology.primitives[fallbackIndex] ?? topology.primitives[0];
  return fallback ? fallback.simulationNodeId : "api-gateway";
}

export function buildMockSimulationConfigAndScenarios(
  brief: ContentBrief,
  jobId: string,
  topology?: HldTopologySpec
): {
  readonly simulationConfig: SimulationConfig;
  readonly simulationScenarios: readonly SimulationScenario[];
} {
  const cleanBrief = sanitizeContentBrief(brief);
  const slug = buildUniqueSlug(cleanBrief, jobId);
  const hld = topology ?? buildMockHldTopology(cleanBrief, jobId);
  const archetype = classifyArchetype(cleanBrief);
  const seeds = getArchetypeSeeds(cleanBrief, archetype);
  const seedById = new Map(seeds.primitives.map((s) => [s.id, s]));
  const connSeedById = new Map(seeds.connections.map((c) => [c.id, c]));

  const nodes: SimulationNode[] = hld.primitives.map((prim) => {
    const seed = seedById.get(prim.id);
    const inferredRole: SimulationNodeRole =
      prim.type === "CacheCluster" || prim.type === "CacheNode"
        ? "cache"
        : prim.type === "DatabaseNode" ||
            prim.type === "ShardRing" ||
            prim.type === "ReplicaSet"
          ? "database"
          : prim.type === "ServiceNode" ||
              prim.type === "WorkerPool" ||
              prim.type === "MessageBroker" ||
              prim.type === "QueueNode"
            ? "compute"
            : "gateway";

    return {
      id: prim.simulationNodeId,
      label: prim.displayName,
      role: seed?.role ?? inferredRole,
      baseProcessingMs: seed?.baseProcessingMs ?? 50,
      maxConcurrency: seed?.maxConcurrency ?? 6,
      maxQueueCapacity: seed?.maxQueueCapacity ?? 18,
    };
  });

  const connections: SimulationConnection[] = hld.connections
    .filter((conn) => conn.sourcePrimitiveId !== conn.targetPrimitiveId)
    .map((conn) => {
      const seed = connSeedById.get(conn.id);
      const srcNode =
        hld.primitives.find((p) => p.id === conn.sourcePrimitiveId)
          ?.simulationNodeId ?? conn.sourcePrimitiveId;
      const tgtNode =
        hld.primitives.find((p) => p.id === conn.targetPrimitiveId)
          ?.simulationNodeId ?? conn.targetPrimitiveId;

      return {
        id: conn.simulationConnectionId,
        sourceNodeId: srcNode,
        targetNodeId: tgtNode,
        transitMs: seed?.transitMs ?? 120,
      };
    });

  const computeNodeId = findPrimaryNodeId(hld, ["ServiceNode", "WorkerPool"], 3);
  const cacheNodeId = findPrimaryNodeId(hld, ["CacheCluster", "CacheNode"], 4);
  const dbNodeId = findPrimaryNodeId(
    hld,
    ["DatabaseNode", "ShardRing", "ReplicaSet"],
    5
  );

  const simulationConfig: SimulationConfig = {
    id: toSafeSlug(`sim-${slug}`, 88),
    durationMs: 24_000,
    tickResolutionMs: 50,
    seed: 42,
    arrivalIntervalMs: 340,
    arrivalJitterMs: 65,
    cacheHitRate: 0.74,
    metricsWindowMs: 3_000,
    snapshotIntervalMs: 500,
    maxCachedSnapshots: 256,
    nodes,
    connections,
  };

  const simulationScenarios: SimulationScenario[] = [
    {
      id: "nominal",
      name: "Nominal Baseline",
      description: longText(
        `Steady-state execution of ${cleanBrief.topic} with healthy cache hit ratios and zero scheduled faults.`
      ),
      configOverrides: {
        arrivalIntervalMs: 340,
        arrivalJitterMs: 65,
        cacheHitRate: 0.74,
      },
      faults: [],
    },
    {
      id: "traffic-spike",
      name: "Traffic Spike & Queue Pressure",
      description: longText(
        `Sudden burst workload saturates ${computeNodeId} concurrency, testing backpressure and queue stability in ${cleanBrief.topic}.`
      ),
      configOverrides: {
        arrivalIntervalMs: 34,
        arrivalJitterMs: 8,
        cacheHitRate: 0.42,
      },
      faults: [],
    },
    {
      id: "cache-failure",
      name: "Cache Tier Failure",
      description: longText(
        `Cache tier (${cacheNodeId}) goes offline from 5s to 17s, shifting read traffic directly onto ${dbNodeId}.`
      ),
      faults: [
        {
          id: "fault-cache-offline",
          targetNodeId: cacheNodeId,
          kind: "offline",
          startMs: 5_000,
          endMs: 17_000,
        },
      ],
    },
    {
      id: "slow-database",
      name: "Slow Database Degradation",
      description: longText(
        `Primary persistence (${dbNodeId}) experiences a 7.5x latency spike from 4s to 20s under elevated cache misses.`
      ),
      configOverrides: {
        arrivalIntervalMs: 210,
        arrivalJitterMs: 30,
        cacheHitRate: 0.35,
      },
      faults: [
        {
          id: "fault-db-slowdown",
          targetNodeId: dbNodeId,
          kind: "slowdown",
          startMs: 4_000,
          endMs: 20_000,
          latencyMultiplier: 7.5,
        },
      ],
    },
    {
      id: "node-crash",
      name: "Compute Node Crash & Recovery",
      description: longText(
        `Core service (${computeNodeId}) goes offline between 7s and 15s, triggering failure events and recovery.`
      ),
      faults: [
        {
          id: "fault-compute-offline",
          targetNodeId: computeNodeId,
          kind: "offline",
          startMs: 7_000,
          endMs: 15_000,
        },
      ],
    },
  ];

  return { simulationConfig, simulationScenarios };
}

export function buildMockLldBlueprints(
  brief: ContentBrief,
  jobId: string,
  topology?: HldTopologySpec
): readonly LLDBlueprint[] {
  const cleanBrief = sanitizeContentBrief(brief);
  if (!cleanBrief.scope.includeLld) {
    return [];
  }

  const slug = buildUniqueSlug(cleanBrief, jobId);
  const hld = topology ?? buildMockHldTopology(cleanBrief, jobId);
  const topic = shortText(cleanBrief.topic);
  const concept0 = pickConcept(cleanBrief, 0, "Policy Enforcement");
  const concept1 = pickConcept(cleanBrief, 1, "Cache-Aside Consistency");

  const gatewayPrim =
    hld.primitives.find((p) => p.type === "APIGateway") ??
    hld.primitives[0]!;
  const servicePrim =
    hld.primitives.find((p) => p.type === "ServiceNode") ??
    hld.primitives[Math.min(3, hld.primitives.length - 1)]!;

  const gatewayBlueprint: LLDBlueprint = {
    id: toSafeSlug(`lld-${slug}-gateway`, 88),
    parentHldComponentIds: [gatewayPrim.id],
    parentComponentTypeHint: gatewayPrim.type,
    hierarchyLevel: 1,
    title: shortText(`${topic} — Gateway Internals`),
    subtitle: shortText(
      `Inside ${gatewayPrim.displayName}: admission, ${concept0}, and resilient routing`
    ),
    description: longText(
      `Level-1 low-level design of ${gatewayPrim.displayName} for ${topic}, showing how inbound sockets, credential filters, quota limiters, routers, and circuit breakers cooperate.`
    ),
    responsibility: longText(
      `Protect downstream services in ${topic} by validating payloads, enforcing ${concept0}, and routing admitted requests within strict latency budgets.`
    ),
    conceptualDistinctionNote: longText(
      "Separates protocol framing and policy filtering from domain execution so backpressure triggers at the edge before saturating stateful tiers."
    ),
    learningObjectives: [
      shortText(`Trace request admission and ${concept0} inside the gateway pipeline`),
      shortText(`Explain how circuit breakers protect ${topic} during downstream stalls`),
    ],
    visualLayout: {
      sheetSize: 18,
      tierLabels: [
        tierLabel("Ingress & Auth", [-3.4, 0, -5.8]),
        tierLabel("Policy & Routing", [3.4, 0, -5.8]),
      ],
    },
    internalComponents: [
      component(
        {
          id: "gw-listener",
          name: "HTTP/TLS Listener",
          shortLabel: "Listener",
          role: "listener",
          visualPrimitiveType: "APIGateway",
          responsibility:
            "Terminates TLS, frames incoming HTTP requests, and enforces connection backlog caps.",
          whyItExists:
            "Prevents slow-loris and socket exhaustion before parser allocations occur.",
          inputs: ["Client TCP/TLS stream"],
          outputs: ["Framed request object"],
          dependencies: ["Socket acceptor"],
          processingBehavior:
            "Reads request headers non-blockingly and forwards framed requests to authentication.",
          failureConditions: ["Listener backlog saturation", "TLS handshake timeout"],
          relatedConcepts: ["TLS termination", "Backpressure"],
          stageIds: ["gw-stage-admit"],
        },
        0
      ),
      component(
        {
          id: "gw-auth-filter",
          name: "Credential Filter",
          shortLabel: "AuthN",
          role: "filter",
          classification: "configurable-capability",
          optional: true,
          configuredNote: "Validates JWT/API-key claims on authenticated endpoints.",
          visualPrimitiveType: "ServiceNode",
          responsibility:
            "Validates caller identity tokens and attaches tenant metadata for quota checks.",
          whyItExists:
            "Ensures rate limits and routing policies bind to verified tenant identities.",
          inputs: ["Framed request", "Authorization header"],
          outputs: ["Authenticated context"],
          dependencies: ["JWKS key cache"],
          processingBehavior:
            "Verifies token signatures against cached keys and rejects expired credentials.",
          failureConditions: ["Invalid signature", "Key cache miss timeout"],
          relatedConcepts: ["Zero-trust ingress", "JWT verification"],
          stageIds: ["gw-stage-admit", "gw-stage-policy"],
        },
        1
      ),
      component(
        {
          id: "gw-policy-limiter",
          name: `${concept0} Limiter`,
          shortLabel: "Limiter",
          role: "limiter",
          visualPrimitiveType: "CacheNode",
          responsibility: `Evaluates ${concept0} quotas for ${topic} using sliding counters or token buckets.`,
          whyItExists:
            "Stops noisy neighbors or abusive bursts before they exhaust compute and database pools.",
          inputs: ["Authenticated context", "Tenant quota policy"],
          outputs: ["Admit or 429 throttle decision"],
          dependencies: ["Distributed state cache"],
          processingBehavior:
            "Checks atomic counter budget in shared cache with fast local fallback.",
          failureConditions: ["Quota exceeded (HTTP 429)", "State cache unreachable"],
          relatedConcepts: [concept0, "Load shedding"],
          stageIds: ["gw-stage-policy", "gw-stage-reject"],
        },
        2
      ),
      component(
        {
          id: "gw-router",
          name: "Dynamic Route Planner",
          shortLabel: "Router",
          role: "router",
          visualPrimitiveType: "LoadBalancer",
          responsibility:
            "Selects target upstream pools and propagates trace/deadline headers.",
          whyItExists:
            "Decouples external API contracts from internal service topology and shard layouts.",
          inputs: ["Admitted request"],
          outputs: ["Upstream target selection"],
          dependencies: ["Service discovery registry"],
          processingBehavior:
            "Matches route table rules and forwards requests with bounded timeouts.",
          failureConditions: ["No healthy upstream endpoints"],
          relatedConcepts: ["Service routing", "Deadline propagation"],
          stageIds: ["gw-stage-forward"],
        },
        3
      ),
      component(
        {
          id: "gw-breaker",
          name: "Circuit Breaker Guard",
          shortLabel: "Breaker",
          role: "resilience",
          visualPrimitiveType: "ServiceNode",
          responsibility:
            "Monitors upstream error rates and trips open when downstream compute degrades.",
          whyItExists:
            "Fails fast during cascading failures so upstream queues recover quickly.",
          inputs: ["Upstream dispatch result", "Error-rate telemetry"],
          outputs: ["Pass-through or fast-fail 503"],
          dependencies: ["Rolling health window"],
          processingBehavior:
            "Transitions between closed, open, and half-open states using sliding failure ratios.",
          failureConditions: ["Downstream timeout storm"],
          relatedConcepts: ["Circuit breaker", "Fail-fast"],
          stageIds: ["gw-stage-forward", "gw-stage-reject"],
        },
        4
      ),
    ],
    internalConnections: [
      connection(
        "gw-conn-1",
        "gw-listener",
        "gw-auth-filter",
        "data-flow",
        "Framed Request",
        "Passes validated HTTP frame to credential verification."
      ),
      connection(
        "gw-conn-2",
        "gw-auth-filter",
        "gw-policy-limiter",
        "control-flow",
        "Tenant Claims",
        "Forwards tenant identity for quota and policy evaluation."
      ),
      connection(
        "gw-conn-3",
        "gw-policy-limiter",
        "gw-router",
        "data-flow",
        "Admitted Call",
        "Routes requests that pass quota checks to upstream selection."
      ),
      connection(
        "gw-conn-4",
        "gw-router",
        "gw-breaker",
        "control-flow",
        "Guarded Dispatch",
        "Executes upstream call under circuit-breaker supervision."
      ),
    ],
    interfaces: [
      {
        id: "gw-iface-in",
        name: "IngressGatewayPort",
        kind: "inbound",
        methods: ["acceptRequest(frame)", "enforceDeadline(ctx)"],
        contractSummary: "Accepts external HTTPS requests and enforces ingress budgets.",
      },
      {
        id: "gw-iface-out",
        name: "UpstreamDispatchPort",
        kind: "outbound",
        methods: ["forwardToPool(route, req)", "recordHealth(status)"],
        contractSummary: "Dispatches admitted requests to upstream load-balanced pools.",
      },
    ],
    processingStages: [
      stage(
        "gw-stage-admit",
        1,
        "Socket Admission & AuthN",
        "mandatory",
        ["gw-listener", "gw-auth-filter"],
        ["gw-conn-1"],
        "Accepts TLS connection and verifies caller credentials.",
        ["REQUEST_RECEIVED"],
        [0, 0.25]
      ),
      stage(
        "gw-stage-policy",
        2,
        "Quota & Policy Evaluation",
        "mandatory",
        ["gw-auth-filter", "gw-policy-limiter"],
        ["gw-conn-2"],
        `Evaluates ${concept0} limits against cached counters.`,
        ["CACHE_LOOKUP_STARTED", "CACHE_HIT"],
        [0.25, 0.55]
      ),
      stage(
        "gw-stage-forward",
        3,
        "Guarded Upstream Forward",
        "mandatory",
        ["gw-router", "gw-breaker"],
        ["gw-conn-3", "gw-conn-4"],
        "Selects healthy upstream pool and forwards under circuit breaker.",
        ["REQUEST_FORWARDED", "RESPONSE_RETURNED"],
        [0.55, 0.85]
      ),
      stage(
        "gw-stage-reject",
        4,
        "Throttle & Fail-Fast Shedding",
        "failure-path",
        ["gw-policy-limiter", "gw-breaker"],
        [],
        "Returns 429 or 503 when quotas are exhausted or circuit opens.",
        ["REQUEST_DROPPED", "NODE_FAILURE"],
        [0.85, 1]
      ),
    ],
    dependencies: [
      dependency(
        "gw-dep-1",
        "gw-policy-limiter",
        "gw-auth-filter",
        "data",
        "Limiter consumes verified tenant claims produced by Credential Filter."
      ),
      dependency(
        "gw-dep-2",
        "gw-router",
        "gw-breaker",
        "runtime",
        "Route planner consults circuit breaker state before sending traffic."
      ),
    ],
    simulationMapping: {
      hldNodeIds: [gatewayPrim.simulationNodeId],
      supportedScenarios: LESSON_SCENARIOS,
      metricsSourceNote: METRICS_SOURCE_NOTE,
      eventToStageRules: [
        {
          eventType: "REQUEST_RECEIVED",
          stageId: "gw-stage-admit",
          note: "Maps gateway arrival to socket admission and credential verification.",
        },
        {
          eventType: "CACHE_LOOKUP_STARTED",
          stageId: "gw-stage-policy",
          note: "Activates quota/policy counter evaluation stage.",
        },
        {
          eventType: "REQUEST_FORWARDED",
          stageId: "gw-stage-forward",
          note: "Activates route planning and circuit-breaker dispatch.",
        },
        {
          eventType: "REQUEST_DROPPED",
          stageId: "gw-stage-reject",
          note: "Highlights throttle and fail-fast shedding path.",
        },
      ],
    },
    knowledgeChecks: [
      quiz(`quiz-${slug}-gw-1`, {
        question: `Why does ${gatewayPrim.displayName} enforce ${concept0} before forwarding to compute services?`,
        correctLabel:
          "To shed abusive or excess traffic at the edge before downstream pools saturate",
        distractors: [
          "To force every request to perform a synchronous disk write first",
          "To eliminate the need for timeouts or health checks on backends",
        ],
        feedbackCorrect:
          "Correct. Enforcing admission policies early preserves downstream compute and DB capacity.",
        feedbackWrong:
          "Not quite. Early admission control protects downstream resources from overload.",
        explanation:
          "Edge policy enforcement rejects invalid or over-quota requests cheaply before expensive business logic or database locks are acquired.",
      }),
    ],
  };

  const serviceBlueprint: LLDBlueprint = {
    id: toSafeSlug(`lld-${slug}-service`, 88),
    parentHldComponentIds: [servicePrim.id],
    parentComponentTypeHint: servicePrim.type,
    hierarchyLevel: 1,
    title: shortText(`${topic} — Core Service Internals`),
    subtitle: shortText(
      `Inside ${servicePrim.displayName}: domain engine, ${concept1}, and async offload`
    ),
    description: longText(
      `Level-1 low-level design of ${servicePrim.displayName} for ${topic}, detailing request handling, domain invariants, cache-aside coordination, persistence adapters, and async outbox publishing.`
    ),
    responsibility: longText(
      `Execute core ${topic} domain rules while maintaining ${concept1} consistency and isolating slow I/O adapters.`
    ),
    conceptualDistinctionNote: longText(
      "Uses hexagonal boundaries so pure domain rules stay decoupled from cache, SQL, and message broker drivers."
    ),
    learningObjectives: [
      shortText(`Analyze cache-aside hit vs miss branching inside ${servicePrim.displayName}`),
      shortText(`Explain how transactional state and async events stay consistent in ${topic}`),
    ],
    visualLayout: {
      sheetSize: 18,
      tierLabels: [
        tierLabel("Inbound & Domain", [-3.4, 0, -5.8]),
        tierLabel("State & Async Adapters", [3.4, 0, -5.8]),
      ],
    },
    internalComponents: [
      component(
        {
          id: "svc-handler",
          name: "RPC / HTTP Handler",
          shortLabel: "Handler",
          role: "handler",
          visualPrimitiveType: "ServiceNode",
          responsibility:
            "Deserializes commands, checks request deadlines, and invokes the domain engine.",
          whyItExists:
            "Keeps transport serialization and status-code mapping separate from domain invariants.",
          inputs: ["Routed HTTP/RPC request"],
          outputs: ["Validated domain command"],
          dependencies: ["Schema validator"],
          processingBehavior:
            "Validates input fields and propagates context cancellation tokens downstream.",
          failureConditions: ["Context deadline exceeded", "Malformed payload"],
          relatedConcepts: ["Hexagonal adapters", "Context deadlines"],
          stageIds: ["svc-stage-intake"],
        },
        0
      ),
      component(
        {
          id: "svc-domain-engine",
          name: "Domain Rule Engine",
          shortLabel: "Domain",
          role: "domain",
          visualPrimitiveType: "ServiceNode",
          responsibility: `Applies ${topic} state transitions, idempotency checks, and ${concept0} invariants.`,
          whyItExists:
            "Centralizes business correctness in one deterministic unit.",
          inputs: ["Validated command", "Current state snapshot"],
          outputs: ["State mutation", "Domain event"],
          dependencies: ["Cache adapter", "Repository adapter"],
          processingBehavior:
            "Checks cache first, falls back to repository on miss, and emits atomic mutations.",
          failureConditions: ["Concurrency conflict", "Invariant violation"],
          relatedConcepts: [concept0, "Idempotency"],
          stageIds: ["svc-stage-domain", "svc-stage-cache-miss"],
        },
        1
      ),
      component(
        {
          id: "svc-cache-adapter",
          name: `${concept1} Cache Adapter`,
          shortLabel: "CachePort",
          role: "cache",
          visualPrimitiveType: "CacheCluster",
          responsibility: `Implements cache-aside reads, TTL jitter, and single-flight coalescing for ${concept1}.`,
          whyItExists:
            "Shields the primary database from repeated hot reads and thundering herds.",
          inputs: ["Cache key lookup", "Write-through/invalidation signal"],
          outputs: ["Cached hit payload or miss marker"],
          dependencies: ["Distributed cache cluster"],
          processingBehavior:
            "Queries cache with short timeouts and bypasses gracefully on cache failure.",
          failureConditions: ["Cache node offline", "Hot-key eviction storm"],
          relatedConcepts: [concept1, "Thundering herd protection"],
          stageIds: ["svc-stage-domain", "svc-stage-cache-miss"],
        },
        2
      ),
      component(
        {
          id: "svc-repo-adapter",
          name: "Persistence Repository",
          shortLabel: "Repository",
          role: "repository",
          visualPrimitiveType: "DatabaseNode",
          responsibility:
            "Executes bounded connection-pool queries and atomic writes against durable storage.",
          whyItExists:
            "Isolates SQL transactions, retries, and connection pool limits from domain code.",
          inputs: ["Persistence query or mutation"],
          outputs: ["Committed record"],
          dependencies: ["Database connection pool"],
          processingBehavior:
            "Acquires pooled connection with timeout, commits transaction, and updates outbox.",
          failureConditions: ["Pool exhaustion", "Slow storage lock wait"],
          relatedConcepts: ["Connection pooling", "Write-ahead durability"],
          stageIds: ["svc-stage-cache-miss"],
        },
        3
      ),
      component(
        {
          id: "svc-event-publisher",
          name: "Async Event Publisher",
          shortLabel: "Publisher",
          role: "publisher",
          visualPrimitiveType: "MessageBroker",
          responsibility:
            "Publishes committed domain events asynchronously to downstream broker partitions.",
          whyItExists:
            "Keeps side effects like webhooks, rollups, and notifications off the critical response path.",
          inputs: ["Committed domain event"],
          outputs: ["Broker publish acknowledgement"],
          dependencies: ["Message broker client"],
          processingBehavior:
            "Batches outbound events with partition keys to preserve per-entity ordering.",
          failureConditions: ["Broker partition unreachable"],
          relatedConcepts: ["Outbox pattern", "Async decoupling"],
          stageIds: ["svc-stage-async"],
        },
        4
      ),
    ],
    internalConnections: [
      connection(
        "svc-conn-1",
        "svc-handler",
        "svc-domain-engine",
        "data-flow",
        "Domain Command",
        "Passes validated command into the domain rule engine."
      ),
      connection(
        "svc-conn-2",
        "svc-domain-engine",
        "svc-cache-adapter",
        "data-flow",
        "Cache-Aside Lookup",
        "Queries cache adapter before hitting durable persistence."
      ),
      connection(
        "svc-conn-3",
        "svc-domain-engine",
        "svc-repo-adapter",
        "dependency",
        "Origin Read / Write",
        "Executes authoritative read/write on cache miss or state mutation."
      ),
      connection(
        "svc-conn-4",
        "svc-domain-engine",
        "svc-event-publisher",
        "event-flow",
        "Outbox Emit",
        "Emits committed domain events to asynchronous message broker."
      ),
    ],
    interfaces: [
      {
        id: "svc-iface-in",
        name: "DomainCommandPort",
        kind: "inbound",
        methods: ["handleCommand(cmd)", "queryProjection(id)"],
        contractSummary: "Inbound service contract invoked by load-balanced gateway traffic.",
      },
      {
        id: "svc-iface-spi",
        name: "StateStorageSPI",
        kind: "internal-spi",
        methods: ["getCached(key)", "commitMutation(tx)"],
        contractSummary: "Internal storage abstraction decoupling domain rules from cache and SQL.",
      },
    ],
    processingStages: [
      stage(
        "svc-stage-intake",
        1,
        "Command Validation & Deadline Check",
        "mandatory",
        ["svc-handler"],
        ["svc-conn-1"],
        "Validates incoming command and propagates remaining request budget.",
        ["PROCESSING_STARTED"],
        [0, 0.22]
      ),
      stage(
        "svc-stage-domain",
        2,
        "Domain Logic & Cache Lookup",
        "branch-hit",
        ["svc-domain-engine", "svc-cache-adapter"],
        ["svc-conn-2"],
        `Checks ${concept1} cache and executes in-memory business rules.`,
        ["CACHE_LOOKUP_STARTED", "CACHE_HIT"],
        [0.22, 0.52]
      ),
      stage(
        "svc-stage-cache-miss",
        3,
        "Repository Origin Read / Commit",
        "branch-miss",
        ["svc-domain-engine", "svc-cache-adapter", "svc-repo-adapter"],
        ["svc-conn-3"],
        "Falls back to durable repository on cache miss or write mutation.",
        ["CACHE_MISS", "DATABASE_QUERY_STARTED", "DATABASE_QUERY_COMPLETED"],
        [0.52, 0.82]
      ),
      stage(
        "svc-stage-async",
        4,
        "Async Event Offload & Return",
        "async-background",
        ["svc-event-publisher"],
        ["svc-conn-4"],
        "Publishes background events and completes synchronous response.",
        ["PROCESSING_COMPLETED", "RESPONSE_RETURNED"],
        [0.82, 1]
      ),
    ],
    dependencies: [
      dependency(
        "svc-dep-1",
        "svc-domain-engine",
        "svc-cache-adapter",
        "interface",
        "Domain engine queries cache adapter through a port interface."
      ),
      dependency(
        "svc-dep-2",
        "svc-domain-engine",
        "svc-repo-adapter",
        "data",
        "Domain engine commits authoritative state through the repository adapter."
      ),
    ],
    simulationMapping: {
      hldNodeIds: [servicePrim.simulationNodeId],
      supportedScenarios: LESSON_SCENARIOS,
      metricsSourceNote: METRICS_SOURCE_NOTE,
      eventToStageRules: [
        {
          eventType: "PROCESSING_STARTED",
          stageId: "svc-stage-intake",
          note: "Activates handler validation and context setup.",
        },
        {
          eventType: "CACHE_HIT",
          stageId: "svc-stage-domain",
          note: "Fast-path resolution using cached state.",
        },
        {
          eventType: "DATABASE_QUERY_STARTED",
          stageId: "svc-stage-cache-miss",
          note: "Activates origin database read/write path.",
        },
        {
          eventType: "PROCESSING_COMPLETED",
          stageId: "svc-stage-async",
          note: "Triggers async event offload and response completion.",
        },
      ],
    },
    knowledgeChecks: [
      quiz(`quiz-${slug}-svc-1`, {
        question: `What happens inside ${servicePrim.displayName} when the cache tier experiences a complete outage?`,
        correctLabel:
          "Lookups miss the cache and fall back to the repository adapter, raising database concurrency pressure",
        distractors: [
          "The service permanently disables persistence and drops every write",
          "The load balancer stops sending traffic to all databases automatically",
        ],
        feedbackCorrect:
          "Correct. Cache failure shifts read load onto the database repository, requiring pool bounds and backpressure.",
        feedbackWrong:
          "Review the cache-miss branch: requests bypass the failed cache and hit the origin repository.",
        explanation:
          "Under cache-aside semantics, cache unavailability turns every read into a database query unless request coalescing or circuit breakers cap concurrency.",
      }),
    ],
  };

  return [gatewayBlueprint, serviceBlueprint];
}

export function buildMockCurriculumPlan(
  brief: ContentBrief,
  jobId: string,
  lldBlueprints?: readonly LLDBlueprint[]
): CurriculumPlanProposal {
  const cleanBrief = sanitizeContentBrief(brief);
  const slug = buildUniqueSlug(cleanBrief, jobId);
  const targetPathId = normalizeTargetPathId(cleanBrief.targetPathId);
  const courseId = toSafeSlug(`course-${slug}`, 88);
  const moduleId = toSafeSlug(`mod-${slug}`, 88);
  const lessonId = toSafeSlug(`lesson-${slug}`, 88);
  const assessmentId = toSafeSlug(`assess-${slug}-mastery`, 88);

  const lldIds = (
    lldBlueprints ?? buildMockLldBlueprints(cleanBrief, jobId)
  ).map((bp) => bp.id);

  const chapterDurationMin = Math.max(
    2,
    Math.round(cleanBrief.targetDurationMinutes / 4)
  );

  const curriculumLesson: CurriculumLessonDefinition = {
    id: lessonId,
    moduleId,
    courseId,
    pathId: targetPathId,
    order: 1,
    title: shortText(cleanBrief.topic),
    subtitle: shortText(
      `Interactive 3D architecture, internals, and failure simulation for ${cleanBrief.topic}`
    ),
    description: longText(
      `Master ${cleanBrief.topic} at ${cleanBrief.technicalDepth} depth through an interactive HLD topology, low-level component breakdowns, fault simulations, and a mastery assessment.`
    ),
    domain: cleanBrief.domain,
    difficulty: cleanBrief.difficulty,
    status: "published",
    estimatedMinutes: cleanBrief.targetDurationMinutes,
    learningObjectives: cleanBrief.learningObjectives,
    prerequisiteLessonIds: [],
    phase5LessonId: lessonId,
    lldBlueprintIds: lldIds,
    scenarioPresetIds: cleanBrief.scope.includeSimulation
      ? SCENARIO_PRESET_ORDER
      : ["nominal"],
    chapterRefs: [
      {
        id: `ch-${slug}-1`,
        order: 1,
        title: "Edge Admission & Request Ingress",
        summary: `Trace how requests enter ${cleanBrief.topic} through boundary validation and routing.`,
        phase5ChapterId: `ch-${slug}-1`,
        startTimeMs: 0,
        endTimeMs: 6_000,
        estimatedMinutes: chapterDurationMin,
      },
      {
        id: `ch-${slug}-2`,
        order: 2,
        title: "Core Coordination & Compute Path",
        summary: `Inspect stateless service execution and ${pickConcept(cleanBrief, 0, "core coordination")}.`,
        phase5ChapterId: `ch-${slug}-2`,
        startTimeMs: 6_000,
        endTimeMs: 12_000,
        ...(lldIds[0] ? { lldBlueprintId: lldIds[0] } : {}),
        estimatedMinutes: chapterDurationMin,
      },
      {
        id: `ch-${slug}-3`,
        order: 3,
        title: "Caching & Durable Persistence",
        summary: `Evaluate cache-aside hits, origin misses, and ${pickConcept(cleanBrief, 1, "storage durability")}.`,
        phase5ChapterId: `ch-${slug}-3`,
        startTimeMs: 12_000,
        endTimeMs: 18_000,
        ...(lldIds[1] ? { lldBlueprintId: lldIds[1] } : {}),
        estimatedMinutes: chapterDurationMin,
      },
      {
        id: `ch-${slug}-4`,
        order: 4,
        title: "Async Offload & Failure Recovery",
        summary: `Observe backpressure, queue depth, and recovery behavior under fault injection.`,
        phase5ChapterId: `ch-${slug}-4`,
        startTimeMs: 18_000,
        endTimeMs: 24_000,
        ...(cleanBrief.scope.includeAssessments ? { assessmentId } : {}),
        estimatedMinutes: chapterDurationMin,
      },
    ],
    activities: [
      {
        id: `act-${slug}-3d`,
        kind: "interactive-3d-lesson",
        title: shortText(`3D Walkthrough: ${cleanBrief.topic}`),
        description: longText(
          `Step through the interactive 3D request lifecycle and component interactions for ${cleanBrief.topic}.`
        ),
        estimatedMinutes: Math.max(5, Math.round(cleanBrief.targetDurationMinutes * 0.4)),
        phase5LessonId: lessonId,
      },
      ...(lldIds[0]
        ? [
            {
              id: `act-${slug}-lld`,
              kind: "lld-exploration" as const,
              title: shortText(`Internals Inspection: ${cleanBrief.topic}`),
              description: longText(
                `Inspect Level-1 internal components, contracts, and processing stages.`
              ),
              estimatedMinutes: Math.max(
                4,
                Math.round(cleanBrief.targetDurationMinutes * 0.25)
              ),
              lldBlueprintId: lldIds[0],
            },
          ]
        : []),
      ...(cleanBrief.scope.includeSimulation
        ? [
            {
              id: `act-${slug}-sim`,
              kind: "simulation-experiment" as const,
              title: shortText(`Fault Simulation Lab: ${cleanBrief.topic}`),
              description: longText(
                `Test traffic spikes, cache outages, and slow storage behavior in real time.`
              ),
              estimatedMinutes: Math.max(
                4,
                Math.round(cleanBrief.targetDurationMinutes * 0.2)
              ),
              phase5LessonId: lessonId,
              scenarioPresetId: "traffic-spike" as const,
            },
          ]
        : []),
      ...(cleanBrief.scope.includeAssessments
        ? [
            {
              id: `act-${slug}-assess`,
              kind: "assessment" as const,
              title: shortText(`Mastery Assessment: ${cleanBrief.topic}`),
              description: longText(
                `Verify understanding of ${cleanBrief.topic} objectives and failure trade-offs.`
              ),
              estimatedMinutes: Math.max(
                3,
                Math.round(cleanBrief.targetDurationMinutes * 0.15)
              ),
              assessmentId,
            },
          ]
        : []),
    ],
    assessmentIds: cleanBrief.scope.includeAssessments ? [assessmentId] : [],
    completionThreshold: {
      minChaptersCompleted: 3,
      ...(cleanBrief.scope.includeAssessments
        ? { requiredAssessmentIds: [assessmentId] }
        : {}),
    },
  };

  return {
    targetPathId,
    targetPathTitle: resolvePathTitle(targetPathId),
    courseId,
    courseTitle: shortText(`${cleanBrief.topic} Architecture`),
    moduleId,
    moduleTitle: shortText(`${cleanBrief.topic} — Core Systems Module`),
    moduleDescription: longText(
      `Applied system design module covering ${cleanBrief.topic}, trade-offs, low-level internals, and operational resilience.`
    ),
    lessonOrder: 1,
    curriculumLesson,
  };
}

export function buildMockExperiments(
  brief: ContentBrief,
  jobId: string,
  topology?: HldTopologySpec
): readonly GeneratedExperimentSpec[] {
  const cleanBrief = sanitizeContentBrief(brief);
  if (!cleanBrief.scope.includeExperiments) {
    return [];
  }

  const slug = buildUniqueSlug(cleanBrief, jobId);
  const hld = topology ?? buildMockHldTopology(cleanBrief, jobId);
  const computeId = findPrimaryNodeId(hld, ["ServiceNode", "WorkerPool"], 3);
  const cacheId = findPrimaryNodeId(hld, ["CacheCluster", "CacheNode"], 4);
  const dbId = findPrimaryNodeId(
    hld,
    ["DatabaseNode", "ShardRing", "ReplicaSet"],
    5
  );
  const topic = shortText(cleanBrief.topic);
  const obj0 = cleanBrief.learningObjectives[0] ?? `Evaluate ${topic} stability`;
  const obj1 =
    cleanBrief.learningObjectives[1] ?? obj0;

  return [
    {
      id: toSafeSlug(`exp-${slug}-nominal`, 88),
      scenarioId: "nominal",
      title: shortText(`${topic}: Nominal Baseline`),
      baselineSummary: longText(
        `Steady arrivals (340ms interval) with 74% cache hit rate across ${hld.primitives.length} healthy nodes.`
      ),
      changedParameter: shortText("Baseline configuration (no injected faults)"),
      expectedBehavior: longText(
        `Queues stay near zero, cache hits serve ${topic} reads fast, and p95 latency remains predictable.`
      ),
      observableEffects: [
        shortText("Zero dropped requests across gateway and compute tiers"),
        shortText(`Low queue depth at ${computeId} and ${dbId}`),
      ],
      recoveryProcedure: longText(
        "No remediation required; capture baseline p95 latency and cache hit ratio as reference SLOs."
      ),
      learningObjective: shortText(obj0),
    },
    {
      id: toSafeSlug(`exp-${slug}-traffic-spike`, 88),
      scenarioId: "traffic-spike",
      title: shortText(`${topic}: Burst Traffic Spike`),
      baselineSummary: longText(
        `Compared against 340ms nominal arrivals, arrival interval drops 10x to 34ms with 42% cache hit rate.`
      ),
      changedParameter: shortText("arrivalIntervalMs: 340ms -> 34ms; cacheHitRate: 0.74 -> 0.42"),
      expectedBehavior: longText(
        `Worker queues fill rapidly at ${computeId}, triggering backpressure and selective request drops when queue capacity saturates.`
      ),
      observableEffects: [
        shortText(`Rising queue depth and wait time at ${computeId}`),
        shortText("QUEUE_UPDATED and REQUEST_DROPPED events when capacity caps hit"),
      ],
      recoveryProcedure: longText(
        "Enable adaptive rate limiting at the gateway, autoscale stateless compute instances, and shed non-critical workloads."
      ),
      learningObjective: shortText(obj0),
    },
    {
      id: toSafeSlug(`exp-${slug}-cache-failure`, 88),
      scenarioId: "cache-failure",
      title: shortText(`${topic}: Cache Cluster Outage`),
      baselineSummary: longText(
        `Normally ${cacheId} absorbs 74% of read volume before queries reach ${dbId}.`
      ),
      changedParameter: shortText(`${cacheId} forced offline from 5,000ms to 17,000ms`),
      expectedBehavior: longText(
        `All cache lookups miss and route directly to ${dbId}, causing database concurrency pressure and elevated tail latency.`
      ),
      observableEffects: [
        shortText(`NODE_FAILURE emitted on ${cacheId} at 5s`),
        shortText(`Sharp rise in DATABASE_QUERY_STARTED events on ${dbId}`),
      ],
      recoveryProcedure: longText(
        "Activate single-flight request coalescing, enforce DB connection pool caps, and warm cache gradually upon recovery."
      ),
      learningObjective: shortText(obj1),
    },
    {
      id: toSafeSlug(`exp-${slug}-slow-database`, 88),
      scenarioId: "slow-database",
      title: shortText(`${topic}: Slow Database Degradation`),
      baselineSummary: longText(
        `Baseline storage queries complete in ~120-145ms under 74% cache hit coverage.`
      ),
      changedParameter: shortText(`${dbId} latencyMultiplier: 7.5x (4s-20s), cacheHitRate: 0.35`),
      expectedBehavior: longText(
        `Slow queries hold upstream worker threads longer, propagating backpressure from ${dbId} up into ${computeId}.`
      ),
      observableEffects: [
        shortText(`End-to-end latency climbs sharply during 4s-20s window`),
        shortText(`Upstream worker queue growth at ${computeId}`),
      ],
      recoveryProcedure: longText(
        "Enforce strict per-query timeouts, trip circuit breakers on slow storage pools, and route read-only traffic to replicas."
      ),
      learningObjective: shortText(obj1),
    },
    {
      id: toSafeSlug(`exp-${slug}-node-crash`, 88),
      scenarioId: "node-crash",
      title: shortText(`${topic}: Compute Node Crash & Recovery`),
      baselineSummary: longText(
        `Stateless compute tier (${computeId}) processes incoming requests continuously in nominal mode.`
      ),
      changedParameter: shortText(`${computeId} forced offline from 7,000ms to 15,000ms`),
      expectedBehavior: longText(
        `Requests targeting ${computeId} fail immediately while offline until health probes restore routing at 15s.`
      ),
      observableEffects: [
        shortText(`NODE_FAILURE at 7s followed by REQUEST_DROPPED events`),
        shortText(`NODE_RECOVERED at 15s restoring healthy throughput`),
      ],
      recoveryProcedure: longText(
        "Deploy multi-instance active-active compute pools behind health-probed load balancers and use idempotent client retries."
      ),
      learningObjective: shortText(obj0),
    },
  ];
}

export function buildMockLessonDefinition(
  brief: ContentBrief,
  jobId: string,
  topology?: HldTopologySpec,
  scenarios?: readonly SimulationScenario[]
): LessonDefinition {
  const cleanBrief = sanitizeContentBrief(brief);
  const slug = buildUniqueSlug(cleanBrief, jobId);
  const hld = topology ?? buildMockHldTopology(cleanBrief, jobId);
  const simScenarios =
    scenarios ??
    buildMockSimulationConfigAndScenarios(cleanBrief, jobId, hld)
      .simulationScenarios;

  const componentIds = hld.primitives.map((p) => p.simulationNodeId);
  const connectionIds = hld.connections.map((c) => c.simulationConnectionId);

  const compAt = (idx: number): string =>
    componentIds[Math.min(idx, componentIds.length - 1)] ?? componentIds[0]!;
  const connAt = (idx: number): string =>
    connectionIds[Math.min(idx, connectionIds.length - 1)] ?? connectionIds[0]!;

  const topic = shortText(cleanBrief.topic);
  const concept0 = pickConcept(cleanBrief, 0, "Ingress & Policy");
  const concept1 = pickConcept(cleanBrief, 1, "Cache-Aside State");
  const concept2 = pickConcept(cleanBrief, 2, "Async Resilience");

  const ch1Id = `ch-${slug}-1`;
  const ch2Id = `ch-${slug}-2`;
  const ch3Id = `ch-${slug}-3`;
  const ch4Id = `ch-${slug}-4`;

  const suffixCode =
    jobId
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(-4)
      .toUpperCase() || "0001";

  const makeStep = (params: {
    id: string;
    chapterId: string;
    order: number;
    title: string;
    startMs: number;
    endMs: number;
    summary: string;
    deepDive: string;
    takeaway: string;
    primaryCompIdx: number;
    highlightCompIndices: readonly number[];
    highlightConnIndices: readonly number[];
    flowKind: LessonStep["flowKind"];
    cameraMode: LessonStep["cameraCue"]["mode"];
    cameraTargetId?: string;
    eventTypes: LessonStep["eventTypes"];
    inspectHint: string;
  }): LessonStep => ({
    id: params.id,
    chapterId: params.chapterId,
    order: params.order,
    title: shortText(params.title),
    startMs: params.startMs,
    endMs: params.endMs,
    summary: longText(params.summary),
    deepDive: longText(params.deepDive),
    keyTakeaways: [shortText(params.takeaway)],
    highlightComponentIds: Array.from(
      new Set(params.highlightCompIndices.map((idx) => compAt(idx)))
    ),
    highlightConnectionIds: Array.from(
      new Set(params.highlightConnIndices.map((idx) => connAt(idx)))
    ),
    primaryComponentId: compAt(params.primaryCompIdx),
    flowKind: params.flowKind,
    cameraCue:
      params.cameraMode === "overview"
        ? { mode: "overview", preset: "isometric" }
        : {
            mode: params.cameraMode,
            targetId: params.cameraTargetId ?? compAt(params.primaryCompIdx),
          },
    eventTypes: params.eventTypes,
    inspectHint: shortText(params.inspectHint),
  });

  const chapters: LessonChapter[] = [
    {
      id: ch1Id,
      order: 1,
      title: "Edge Admission & Request Ingress",
      startMs: 0,
      endMs: 6_000,
      summary: longText(
        `Follow how client requests enter ${topic}, terminate TLS, and pass boundary validation.`
      ),
      focusArea: "Client & API Gateway Boundary",
      steps: [
        makeStep({
          id: `step-${slug}-1-1`,
          chapterId: ch1Id,
          order: 1,
          title: "Client Origin & Ingress Arrival",
          startMs: 0,
          endMs: 3_000,
          summary: `Requests originate at ${compAt(0)} and enter the ${topic} edge boundary.`,
          deepDive: `Client workloads generate concurrent requests with bounded timeouts and jittered retries to avoid synchronized retry storms.`,
          takeaway: "Always pair client retries with jitter and idempotency keys.",
          primaryCompIdx: 0,
          highlightCompIndices: [0, 1],
          highlightConnIndices: [0],
          flowKind: "synchronous-request",
          cameraMode: "overview",
          eventTypes: ["REQUEST_RECEIVED"],
          inspectHint: `Select ${compAt(0)} to inspect ingress concurrency and queue limits.`,
        }),
        makeStep({
          id: `step-${slug}-1-2`,
          chapterId: ch1Id,
          order: 2,
          title: `Gateway Policy & ${concept0}`,
          startMs: 3_000,
          endMs: 6_000,
          summary: `The gateway enforces authentication, schema checks, and ${concept0}.`,
          deepDive: `Rejecting malformed or over-quota requests at the boundary prevents downstream compute and database saturation.`,
          takeaway: `${concept0} belongs at the edge before expensive state mutations.`,
          primaryCompIdx: 1,
          highlightCompIndices: [1, 2],
          highlightConnIndices: [1],
          flowKind: "synchronous-request",
          cameraMode: "focus-component",
          cameraTargetId: compAt(1),
          eventTypes: ["REQUEST_FORWARDED"],
          inspectHint: `Inspect ${compAt(1)} for ingress admission rules.`,
        }),
      ],
      knowledgeCheck: {
        id: `kc-${slug}-ch1`,
        question: `Why does ${topic} enforce ${concept0} at the gateway tier before downstream routing?`,
        options: [
          {
            id: `kc-${slug}-ch1-a`,
            label: "To reject invalid or excess traffic cheaply before consuming compute and DB pools",
            feedback: "Correct. Edge rejection preserves downstream capacity under burst load.",
          },
          {
            id: `kc-${slug}-ch1-b`,
            label: "To force every HTTP call to bypass load balancing completely",
            feedback: "Incorrect. Gateways forward admitted traffic through load balancers.",
          },
        ],
        correctOptionId: `kc-${slug}-ch1-a`,
        explanation:
          "Enforcing admission and quota checks early prevents unauthenticated or over-limit requests from exhausting downstream pools.",
      },
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: [`step-${slug}-1-1`, `step-${slug}-1-2`],
        requiresKnowledgeCheck: true,
      },
    },
    {
      id: ch2Id,
      order: 2,
      title: "Load Distribution & Core Execution",
      startMs: 6_000,
      endMs: 12_000,
      summary: longText(
        `Inspect how health-aware load balancing feeds stateless compute workers in ${topic}.`
      ),
      focusArea: "Load Balancer & Domain Compute",
      steps: [
        makeStep({
          id: `step-${slug}-2-1`,
          chapterId: ch2Id,
          order: 1,
          title: "Health-Probed Load Balancing",
          startMs: 6_000,
          endMs: 9_000,
          summary: `The load balancer routes admitted calls across healthy ${topic} service nodes.`,
          deepDive: `Active health probes evict degraded compute nodes so traffic routes only to responsive worker pools.`,
          takeaway: "Health checks isolate single-node crashes from global availability.",
          primaryCompIdx: 2,
          highlightCompIndices: [2, 3],
          highlightConnIndices: [2],
          flowKind: "synchronous-request",
          cameraMode: "focus-connection",
          cameraTargetId: connAt(2),
          eventTypes: ["REQUEST_FORWARDED"],
          inspectHint: `Watch packet transit along ${connAt(2)}.`,
        }),
        makeStep({
          id: `step-${slug}-2-2`,
          chapterId: ch2Id,
          order: 2,
          title: "Stateless Service Coordination",
          startMs: 9_000,
          endMs: 12_000,
          summary: `Core compute executes ${topic} domain logic with bounded concurrency.`,
          deepDive: `Keeping compute stateless allows horizontal scaling while delegating durable state to cache and database tiers.`,
          takeaway: "Bounded queues prevent unbounded memory growth during slowdowns.",
          primaryCompIdx: 3,
          highlightCompIndices: [3],
          highlightConnIndices: [2, 3],
          flowKind: "synchronous-request",
          cameraMode: "focus-component",
          cameraTargetId: compAt(3),
          eventTypes: ["PROCESSING_STARTED", "PROCESSING_COMPLETED"],
          inspectHint: `Inspect ${compAt(3)} queue capacity and concurrency limits.`,
        }),
      ],
      knowledgeCheck: {
        id: `kc-${slug}-ch2`,
        question: `What protects ${topic} from crashing due to memory exhaustion during a traffic spike?`,
        options: [
          {
            id: `kc-${slug}-ch2-a`,
            label: "Bounded concurrency and queue capacity limits with explicit load shedding",
            feedback: "Correct. Bounded queues cap memory and latency when demand exceeds capacity.",
          },
          {
            id: `kc-${slug}-ch2-b`,
            label: "Removing all request timeouts so every queued call waits indefinitely",
            feedback: "Incorrect. Unbounded queues and missing timeouts worsen cascading failures.",
          },
        ],
        correctOptionId: `kc-${slug}-ch2-a`,
        explanation:
          "Bounded queues and fail-fast timeouts keep healthy nodes responsive instead of letting backlog collapse the entire tier.",
      },
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: [`step-${slug}-2-1`, `step-${slug}-2-2`],
        requiresKnowledgeCheck: true,
      },
    },
    {
      id: ch3Id,
      order: 3,
      title: "Caching & Durable Persistence",
      startMs: 12_000,
      endMs: 18_000,
      summary: longText(
        `Explore ${concept1} fast-path cache hits versus origin database persistence.`
      ),
      focusArea: "Cache Cluster & Primary Storage",
      steps: [
        makeStep({
          id: `step-${slug}-3-1`,
          chapterId: ch3Id,
          order: 1,
          title: `${concept1} Cache-Aside Lookup`,
          startMs: 12_000,
          endMs: 15_000,
          summary: `Compute queries ${compAt(4)} first to serve hot state in sub-millisecond memory.`,
          deepDive: `High cache hit ratios shield the primary database from repetitive read traffic while TTL jitter prevents simultaneous expiry.`,
          takeaway: "Cache hits dramatically reduce p95 latency and DB CPU usage.",
          primaryCompIdx: 4,
          highlightCompIndices: [3, 4],
          highlightConnIndices: [3],
          flowKind: "synchronous-request",
          cameraMode: "focus-component",
          cameraTargetId: compAt(4),
          eventTypes: ["CACHE_LOOKUP_STARTED", "CACHE_HIT", "CACHE_MISS"],
          inspectHint: `Toggle the cache-failure scenario to watch ${compAt(4)} bypass behavior.`,
        }),
        makeStep({
          id: `step-${slug}-3-2`,
          chapterId: ch3Id,
          order: 2,
          title: "Authoritative Storage & Durability",
          startMs: 15_000,
          endMs: 18_000,
          summary: `Cache misses and state mutations commit durably to ${compAt(5)}.`,
          deepDive: `Write-ahead logging guarantees durability across crashes while read replicas absorb analytical and secondary queries.`,
          takeaway: "Isolate database connection pools so slow queries do not stall unrelated endpoints.",
          primaryCompIdx: 5,
          highlightCompIndices: [4, 5],
          highlightConnIndices: [4],
          flowKind: "synchronous-request",
          cameraMode: "focus-component",
          cameraTargetId: compAt(5),
          eventTypes: ["DATABASE_QUERY_STARTED", "DATABASE_QUERY_COMPLETED"],
          inspectHint: `Inspect ${compAt(5)} processing latency under slow-database mode.`,
        }),
      ],
      knowledgeCheck: {
        id: `kc-${slug}-ch3`,
        question: `How does ${concept1} caching impact the primary database during normal operation?`,
        options: [
          {
            id: `kc-${slug}-ch3-a`,
            label: "It absorbs hot reads in memory so the database handles far fewer repetitive queries",
            feedback: "Correct. A 70%+ hit rate keeps primary storage headroom available for writes.",
          },
          {
            id: `kc-${slug}-ch3-b`,
            label: "It eliminates durability requirements so the database can skip commits",
            feedback: "Incorrect. Authoritative state changes still require durable database commits.",
          },
        ],
        correctOptionId: `kc-${slug}-ch3-a`,
        explanation:
          "Caching accelerates reads and reduces storage I/O, while the database remains the durable source of truth.",
      },
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: [`step-${slug}-3-1`, `step-${slug}-3-2`],
        requiresKnowledgeCheck: true,
      },
    },
    {
      id: ch4Id,
      order: 4,
      title: `Async Offload & ${concept2}`,
      startMs: 18_000,
      endMs: 24_000,
      summary: longText(
        `See how ${topic} decouples background work and recovers cleanly from faults.`
      ),
      focusArea: "Message Broker, Workers & Egress",
      steps: [
        makeStep({
          id: `step-${slug}-4-1`,
          chapterId: ch4Id,
          order: 1,
          title: "Asynchronous Broker Offload",
          startMs: 18_000,
          endMs: 21_000,
          summary: `Non-blocking work is published to the broker so background workers process it independently.`,
          deepDive: `Decoupling side effects via durable queues keeps synchronous user latency low even when downstream consumers lag.`,
          takeaway: "Move non-critical notifications and rollups off the critical response path.",
          primaryCompIdx: Math.min(6, componentIds.length - 1),
          highlightCompIndices: [
            Math.min(6, componentIds.length - 1),
            Math.min(7, componentIds.length - 1),
          ],
          highlightConnIndices: [Math.min(5, connectionIds.length - 1)],
          flowKind: "asynchronous-background",
          cameraMode: "focus-component",
          cameraTargetId: compAt(Math.min(6, componentIds.length - 1)),
          eventTypes: ["PROCESSING_STARTED", "PROCESSING_COMPLETED"],
          inspectHint: "Observe async queue buffering without blocking client responses.",
        }),
        makeStep({
          id: `step-${slug}-4-2`,
          chapterId: ch4Id,
          order: 2,
          title: "Response Return & Fault Recovery",
          startMs: 21_000,
          endMs: 24_000,
          summary: `Completed responses return to callers while ${concept2} mechanisms restore degraded nodes.`,
          deepDive: `Deterministic simulation lets you compare nominal latency against cache outages, slow storage, and node crashes.`,
          takeaway: "Verify recovery behavior explicitly with fault-injection experiments.",
          primaryCompIdx: 0,
          highlightCompIndices: [0, 3],
          highlightConnIndices: [0],
          flowKind: "synchronous-response",
          cameraMode: "overview",
          eventTypes: ["RESPONSE_RETURNED", "NODE_RECOVERED"],
          inspectHint: "Switch between scenario presets to compare recovery profiles.",
        }),
      ],
      knowledgeCheck: {
        id: `kc-${slug}-ch4`,
        question: `Why does ${topic} offload background tasks to a message broker and worker pool?`,
        options: [
          {
            id: `kc-${slug}-ch4-a`,
            label: "To keep critical-path response latency low and absorb bursts in durable queues",
            feedback: "Correct. Asynchronous decoupling isolates user latency from background work.",
          },
          {
            id: `kc-${slug}-ch4-b`,
            label: "To guarantee synchronous strong consistency before any socket closes",
            feedback: "Incorrect. Asynchronous queues trade immediate completion for latency and resilience.",
          },
        ],
        correctOptionId: `kc-${slug}-ch4-a`,
        explanation:
          "Message brokers absorb traffic bursts and isolate slow downstream side effects from synchronous request latencies.",
      },
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: [`step-${slug}-4-1`, `step-${slug}-4-2`],
        requiresKnowledgeCheck: true,
      },
    },
  ];

  const uniqueScenarios: ScenarioPresetId[] = [];
  for (const s of simScenarios) {
    if (!uniqueScenarios.includes(s.id)) {
      uniqueScenarios.push(s.id);
    }
  }
  if (uniqueScenarios.length === 0) {
    uniqueScenarios.push("nominal");
  }

  const experiments: LessonExperiment[] = uniqueScenarios.map((scenarioId) => {
    const computeId = findPrimaryNodeId(hld, ["ServiceNode", "WorkerPool"], 3);
    const cacheId = findPrimaryNodeId(hld, ["CacheCluster", "CacheNode"], 4);
    const dbId = findPrimaryNodeId(
      hld,
      ["DatabaseNode", "ShardRing", "ReplicaSet"],
      5
    );

    if (scenarioId === "traffic-spike") {
      return {
        scenarioId,
        title: "Traffic Spike Saturation",
        whatToWatch: `Monitor queue depth on ${computeId} as arrival intervals shrink 10x.`,
        expectedImpact: "Queue depth climbs and overflow requests drop until traffic eases.",
        recommendedInspectTimeMs: 10_000,
        focusComponentIds: [computeId],
        focusConnectionIds: [connAt(2)],
      };
    }
    if (scenarioId === "cache-failure") {
      return {
        scenarioId,
        title: "Cache Tier Offline",
        whatToWatch: `Watch ${cacheId} go offline at 5s and observe read spillover onto ${dbId}.`,
        expectedImpact: "Cache hits drop to zero and database query rate spikes.",
        recommendedInspectTimeMs: 9_000,
        focusComponentIds: [cacheId, dbId],
        focusConnectionIds: [connAt(3), connAt(4)],
      };
    }
    if (scenarioId === "slow-database") {
      return {
        scenarioId,
        title: "Slow Storage Latency Spike",
        whatToWatch: `Inspect ${dbId} under 7.5x latency slowdown between 4s and 20s.`,
        expectedImpact: "p95 latency increases and backpressure propagates upstream.",
        recommendedInspectTimeMs: 11_000,
        focusComponentIds: [dbId, computeId],
        focusConnectionIds: [connAt(4)],
      };
    }
    if (scenarioId === "node-crash") {
      return {
        scenarioId,
        title: "Compute Node Crash & Recovery",
        whatToWatch: `Observe ${computeId} failing at 7s and recovering at 15s.`,
        expectedImpact: "Requests drop during outage window before normal flow resumes.",
        recommendedInspectTimeMs: 10_000,
        focusComponentIds: [computeId],
        focusConnectionIds: [connAt(2)],
      };
    }
    return {
      scenarioId: "nominal",
      title: "Nominal Baseline Flow",
      whatToWatch: "Follow balanced traffic from client ingress through cache and storage.",
      expectedImpact: "Zero dropped requests and steady low-variance latency.",
      recommendedInspectTimeMs: 8_000,
      focusComponentIds: [compAt(1), compAt(3)],
      focusConnectionIds: [connAt(0), connAt(3)],
    };
  });

  return {
    id: toSafeSlug(`lesson-${slug}`, 88),
    sheetCode: `AV-GEN-${suffixCode}`,
    title: shortText(cleanBrief.topic),
    subtitle: shortText(
      `Interactive 3D system design blueprint for ${cleanBrief.topic}`
    ),
    description: longText(
      `Explore ${cleanBrief.topic} through synchronized 3D topology inspection, chapter-by-chapter request tracing, and live fault experiments.`
    ),
    domain: cleanBrief.domain,
    mode: "hld",
    durationMs: 24_000,
    learningObjectives: cleanBrief.learningObjectives,
    componentIds,
    connectionIds,
    chapters,
    experiments,
    completionCondition: {
      minimumChaptersCompleted: 3,
      requiredChapterIds: [ch1Id, ch2Id, ch3Id, ch4Id],
      allowReplayAfterCompletion: true,
    },
  };
}

export function buildMockAssessments(
  brief: ContentBrief,
  jobId: string,
  curriculumPlan?: CurriculumPlanProposal
): readonly AssessmentDefinition[] {
  const cleanBrief = sanitizeContentBrief(brief);
  if (!cleanBrief.scope.includeAssessments) {
    return [];
  }

  const slug = buildUniqueSlug(cleanBrief, jobId);
  const plan = curriculumPlan ?? buildMockCurriculumPlan(cleanBrief, jobId);
  const topic = shortText(cleanBrief.topic);
  const concept0 = pickConcept(cleanBrief, 0, "Admission Control");
  const concept1 = pickConcept(cleanBrief, 1, "Caching & State");
  const obj0 = cleanBrief.learningObjectives[0] ?? `Design ${topic} reliably`;
  const obj1 = cleanBrief.learningObjectives[1] ?? `Diagnose failures in ${topic}`;
  const obj2 = cleanBrief.learningObjectives[2] ?? `Evaluate trade-offs in ${topic}`;

  const questions: AssessmentQuestion[] = [
    {
      id: `q-${slug}-1`,
      prompt: `Concerning "${obj0}", which architectural choice best stabilizes ${topic} under sudden burst traffic?`,
      format: "single-choice",
      points: 25,
      options: [
        {
          id: "opt-a",
          label: `Enforce ${concept0}, bounded queues, and fast-fail load shedding at the ingress boundary`,
          feedback:
            "Correct. Bounded admission control protects downstream compute and storage from cascading collapse.",
        },
        {
          id: "opt-b",
          label: "Buffer unlimited concurrent requests inside application memory without timeouts",
          feedback:
            "Incorrect. Unbounded queues trigger GC pauses, OOM crashes, and global timeouts.",
        },
        {
          id: "opt-c",
          label: "Route every incoming read directly to the primary database without caching",
          feedback:
            "Incorrect. Bypassing cache tiers wastes primary storage I/O and amplifies tail latency.",
        },
      ],
      correctOptionIds: ["opt-a"],
      explanation: `To satisfy "${obj0}", ${topic} relies on edge admission control, bounded queues, and cache offloading so bursts do not overwhelm stateful storage.`,
      sourceRef: {
        kind: "curriculum",
        lessonId: plan.curriculumLesson.id,
      },
    },
    {
      id: `q-${slug}-2`,
      prompt: `Addressing "${obj1}", which TWO mechanisms prevent a cache outage or database slowdown from cascading across ${topic}? (Select all that apply.)`,
      format: "multiple-choice",
      points: 35,
      options: [
        {
          id: "opt-a",
          label: "Circuit breakers and strict per-dependency query timeouts",
          feedback:
            "Correct. Failing fast prevents slow dependencies from exhausting upstream worker threads.",
        },
        {
          id: "opt-b",
          label: `Bounded database connection pools and single-flight coalescing on ${concept1} misses`,
          feedback:
            "Correct. Connection pool limits and request coalescing stop thundering herds on cache failure.",
        },
        {
          id: "opt-c",
          label: "Immediate tight-loop retries with zero backoff or jitter",
          feedback:
            "Incorrect. Unjittered immediate retries amplify traffic spikes into retry storms.",
        },
        {
          id: "opt-d",
          label: "Disabling health probes so failed nodes continue receiving VIP traffic",
          feedback:
            "Incorrect. Health probes are essential to drain offline or degraded nodes.",
        },
      ],
      correctOptionIds: ["opt-a", "opt-b"],
      explanation: `Resilience in ${topic} combines fail-fast circuit breakers/timeouts with bounded storage pools and coalesced cache misses, while avoiding unjittered retry storms.`,
      sourceRef: {
        kind: "curriculum",
        lessonId: plan.curriculumLesson.id,
      },
    },
    {
      id: `q-${slug}-3`,
      prompt: `True or False (${obj2}): Moving non-critical side effects in ${topic} onto an asynchronous message broker reduces synchronous p95 response latency while introducing eventual consistency.`,
      format: "true-false",
      points: 20,
      options: [
        {
          id: "opt-true",
          label: "True",
          feedback:
            "Correct. Async offloading removes slow side effects from the synchronous critical path at the cost of eventual completion.",
        },
        {
          id: "opt-false",
          label: "False",
          feedback:
            "Incorrect. Decoupling background work via a broker does lower synchronous latency while trading immediate consistency.",
        },
      ],
      correctOptionIds: ["opt-true"],
      explanation: `Offloading secondary work to a broker keeps the critical path focused on essential validation and state commits, trading immediate completion for lower latency and burst absorption.`,
      sourceRef: {
        kind: "curriculum",
        lessonId: plan.curriculumLesson.id,
      },
    },
  ];

  // Add one extra objective-aligned question for each additional objective beyond the first 3
  cleanBrief.learningObjectives.slice(3, 6).forEach((objective, extraIdx) => {
    const qNum = extraIdx + 4;
    if (extraIdx % 2 === 0) {
      questions.push({
        id: `q-${slug}-${qNum}`,
        prompt: `Evaluating "${objective}" in ${topic}: which operational practice best maintains predictable SLOs?`,
        format: "single-choice",
        points: 20,
        options: [
          {
            id: "opt-a",
            label:
              "Combine active health probing, bounded retries with jitter, and continuous queue-depth observability",
            feedback:
              "Correct. Observability plus bounded fault isolation keeps latency predictable under partial failure.",
          },
          {
            id: "opt-b",
            label:
              "Scale only database storage capacity while leaving compute pools single-instance",
            feedback:
              "Incorrect. Single-instance compute leaves a critical single point of failure.",
          },
        ],
        correctOptionIds: ["opt-a"],
        explanation: `Meeting "${objective}" requires end-to-end fault isolation, redundancy, and telemetry across every tier of ${topic}.`,
        sourceRef: {
          kind: "curriculum",
          lessonId: plan.curriculumLesson.id,
        },
      });
    } else {
      questions.push({
        id: `q-${slug}-${qNum}`,
        prompt: `True or False (${objective}): In ${topic}, cache-aside reads eliminate the need for durable primary persistence on state-mutating operations.`,
        format: "true-false",
        points: 20,
        options: [
          {
            id: "opt-true",
            label: "True",
            feedback:
              "Incorrect. Volatile caches cannot replace durable write-ahead storage for authoritative mutations.",
          },
          {
            id: "opt-false",
            label: "False",
            feedback:
              "Correct. Caches accelerate reads, while primary storage remains responsible for durable mutations.",
          },
        ],
        correctOptionIds: ["opt-false"],
        explanation: `Even in high-hit-rate architectures, primary storage enforces durability and authoritative consistency for state mutations.`,
        sourceRef: {
          kind: "curriculum",
          lessonId: plan.curriculumLesson.id,
        },
      });
    }
  });

  return [
    {
      id: toSafeSlug(`assess-${slug}-mastery`, 88),
      title: shortText(`${topic} — Mastery Assessment`),
      description: longText(
        `Comprehensive mastery check covering ${cleanBrief.learningObjectives.join("; ")}.${cleanBrief.assessmentFocusNote ? ` Focus: ${cleanBrief.assessmentFocusNote}` : ""}`
      ),
      domain: cleanBrief.domain,
      difficulty: cleanBrief.difficulty,
      passingScorePct: 75,
      lessonId: plan.curriculumLesson.id,
      moduleId: plan.moduleId,
      courseId: plan.courseId,
      pathId: plan.targetPathId,
      sourceRef: {
        kind: "curriculum",
        lessonId: plan.curriculumLesson.id,
      },
      questions,
    },
  ];
}

export interface LearningContentPack {
  readonly keyConcepts: readonly string[];
  readonly architectureTradeoffs: readonly string[];
  readonly failureModes: readonly string[];
  readonly bestPractices: readonly string[];
  readonly glossary: readonly GeneratedGlossaryEntry[];
}

export function buildMockLearningContent(
  brief: ContentBrief,
  jobId: string,
  topology?: HldTopologySpec
): LearningContentPack {
  const cleanBrief = sanitizeContentBrief(brief);
  const hld = topology ?? buildMockHldTopology(cleanBrief, jobId);
  const topic = shortText(cleanBrief.topic);

  const validPrimIds = hld.primitives.map((p) => p.id);
  const primAt = (idx: number): string =>
    validPrimIds[Math.min(idx, validPrimIds.length - 1)] ?? validPrimIds[0]!;

  const rawConcepts = [
    ...cleanBrief.desiredConcepts,
    `Edge admission control in ${topic}`,
    "Cache-aside read scaling & thundering herd defense",
    "Bounded queues & circuit-breaker isolation",
    "Asynchronous worker decoupling & idempotency",
  ];
  const uniqueConcepts = Array.from(
    new Set(rawConcepts.map((c) => shortText(c)))
  ).slice(0, 10);

  const constraintNote =
    cleanBrief.constraints.length > 0
      ? ` Constraints addressed: ${cleanBrief.constraints.join(", ")}.`
      : "";

  const architectureTradeoffs = [
    longText(
      `Latency vs. strict consistency in ${topic}: serving from distributed cache cuts read latency to single-digit milliseconds, whereas strongly consistent reads must hit primary storage.`
    ),
    longText(
      `Synchronous admission vs. asynchronous offload: moving secondary work onto a message broker improves critical-path p95 latency while introducing eventual consistency and consumer lag monitoring.`
    ),
    longText(
      `Fail-open vs. fail-closed edge policies: failing closed protects downstream pools during state-store outages, while failing open preserves availability at the risk of brief over-admission.${constraintNote}`
    ),
  ];

  const failureModes = [
    longText(
      `Cache tier outage (${primAt(4)}): read traffic bypasses memory and floods ${primAt(5)}, spiking query latency unless request coalescing and pool limits are active.`
    ),
    longText(
      `Slow storage propagation (${primAt(5)}): elevated disk or lock latency holds worker threads open at ${primAt(3)}, exhausting concurrency slots and filling upstream queues.`
    ),
    longText(
      `Compute node crash & burst saturation (${primAt(3)}): sudden node loss or 10x arrival spikes trigger queue overflow drops until load balancers evict unhealthy targets.`
    ),
  ];

  const bestPractices = [
    longText(
      `Enforce bounded queues, per-hop deadlines, and jittered client retries so partial failures in ${topic} degrade gracefully instead of triggering retry storms.`
    ),
    longText(
      `Use idempotency keys and transactional outbox patterns when combining durable database commits with asynchronous broker fanout.`
    ),
    longText(
      `Validate ${topic} capacity budgets with fault-injection simulations (traffic spikes, cache loss, slow DB, node crash) before production rollout.`
    ),
  ];

  const glossary: GeneratedGlossaryEntry[] = [
    {
      term: shortText(pickConcept(cleanBrief, 0, "Admission Control")),
      definition: longText(
        `Core mechanism in ${topic} governing how requests are validated, rate-checked, and admitted before reaching stateful compute.`
      ),
      relatedComponentIds: [primAt(1), primAt(3)],
    },
    {
      term: shortText(pickConcept(cleanBrief, 1, "Cache-Aside Pattern")),
      definition: longText(
        `Read optimization strategy where services check the in-memory cache first and hydrate from primary storage only on misses.`
      ),
      relatedComponentIds: [primAt(3), primAt(4), primAt(5)],
    },
    {
      term: shortText("Backpressure & Load Shedding"),
      definition: longText(
        `Controlled rejection of excess requests using bounded queues and HTTP 429/503 responses to keep active workers responsive.`
      ),
      relatedComponentIds: [primAt(1), primAt(2), primAt(3)],
    },
    {
      term: shortText("Circuit Breaker"),
      definition: longText(
        `Resilience guard that stops calling a degraded downstream dependency once error or timeout thresholds trip.`
      ),
      relatedComponentIds: [primAt(1), primAt(3), primAt(5)],
    },
    {
      term: shortText("Idempotency Key"),
      definition: longText(
        `Client-supplied token ensuring retried commands produce the same logical state transition at most once in ${topic}.`
      ),
      relatedComponentIds: [primAt(0), primAt(3), primAt(4)],
    },
  ];

  return {
    keyConcepts: uniqueConcepts.length >= 2 ? uniqueConcepts : [topic, "Fault Isolation"],
    architectureTradeoffs,
    failureModes,
    bestPractices,
    glossary,
  };
}

export function buildMockContentBundle(
  brief: ContentBrief,
  options: {
    readonly jobId: string;
    readonly versionNumber?: number;
    readonly providerId?: AIProviderId;
    readonly modelId?: string;
    readonly nowIso?: string;
    readonly hashBuilder?: (payload: unknown) => string;
  }
): GeneratedContentBundle {
  const cleanBrief = sanitizeContentBrief(brief);
  const slug = buildUniqueSlug(cleanBrief, options.jobId);
  const bundleId = toSafeSlug(`bundle-${slug}`, 88);
  const hldTopology = buildMockHldTopology(cleanBrief, options.jobId);
  const lldBlueprints = buildMockLldBlueprints(
    cleanBrief,
    options.jobId,
    hldTopology
  );
  const { simulationConfig, simulationScenarios } =
    buildMockSimulationConfigAndScenarios(cleanBrief, options.jobId, hldTopology);
  const experiments = buildMockExperiments(
    cleanBrief,
    options.jobId,
    hldTopology
  );
  const curriculumPlan = buildMockCurriculumPlan(
    cleanBrief,
    options.jobId,
    lldBlueprints
  );
  const lessonDefinition = buildMockLessonDefinition(
    cleanBrief,
    options.jobId,
    hldTopology,
    simulationScenarios
  );
  const assessments = buildMockAssessments(
    cleanBrief,
    options.jobId,
    curriculumPlan
  );
  const learningContent = buildMockLearningContent(
    cleanBrief,
    options.jobId,
    hldTopology
  );

  const nowIso = options.nowIso ?? new Date().toISOString();
  const providerId = options.providerId ?? "mock";
  const modelId = options.modelId ?? "archverse-deterministic-v1";
  const contentVersion = options.versionNumber ?? 1;
  const hashFn =
    options.hashBuilder ??
    ((payload: unknown) => {
      const str = JSON.stringify(payload) ?? "";
      let hash = 2166136261;
      for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
    });

  const provenance: ArtifactProvenance[] = [
    {
      artifactId: curriculumPlan.curriculumLesson.id,
      artifactType: "curriculum-plan",
      schemaVersion: 1,
      contentVersion,
      jobId: options.jobId,
      providerId,
      modelId,
      validationStatus: "valid",
      createdAtIso: nowIso,
      contentHash: hashFn(curriculumPlan),
    },
    {
      artifactId: lessonDefinition.id,
      artifactType: "lesson-definition",
      schemaVersion: 1,
      contentVersion,
      jobId: options.jobId,
      providerId,
      modelId,
      validationStatus: "valid",
      createdAtIso: nowIso,
      contentHash: hashFn(lessonDefinition),
    },
    {
      artifactId: hldTopology.id,
      artifactType: "hld-topology",
      schemaVersion: 1,
      contentVersion,
      jobId: options.jobId,
      providerId,
      modelId,
      validationStatus: "valid",
      createdAtIso: nowIso,
      contentHash: hashFn(hldTopology),
    },
    ...lldBlueprints.map(
      (bp): ArtifactProvenance => ({
        artifactId: bp.id,
        artifactType: "lld-blueprint",
        schemaVersion: 1,
        contentVersion,
        jobId: options.jobId,
        providerId,
        modelId,
        validationStatus: "valid",
        createdAtIso: nowIso,
        contentHash: hashFn(bp),
      })
    ),
    {
      artifactId: simulationConfig.id,
      artifactType: "simulation-config",
      schemaVersion: 1,
      contentVersion,
      jobId: options.jobId,
      providerId,
      modelId,
      validationStatus: "valid",
      createdAtIso: nowIso,
      contentHash: hashFn({ simulationConfig, simulationScenarios }),
    },
    {
      artifactId: `experiments-${slug}`,
      artifactType: "experiments-pack",
      schemaVersion: 1,
      contentVersion,
      jobId: options.jobId,
      providerId,
      modelId,
      validationStatus: "valid",
      createdAtIso: nowIso,
      contentHash: hashFn(experiments),
    },
    ...assessments.map(
      (assess): ArtifactProvenance => ({
        artifactId: assess.id,
        artifactType: "assessment-pack",
        schemaVersion: 1,
        contentVersion,
        jobId: options.jobId,
        providerId,
        modelId,
        validationStatus: "valid",
        createdAtIso: nowIso,
        contentHash: hashFn(assess),
      })
    ),
    {
      artifactId: `glossary-${slug}`,
      artifactType: "glossary-pack",
      schemaVersion: 1,
      contentVersion,
      jobId: options.jobId,
      providerId,
      modelId,
      validationStatus: "valid",
      createdAtIso: nowIso,
      contentHash: hashFn(learningContent),
    },
  ];

  return {
    schemaVersion: 1,
    bundleId,
    slug,
    brief: cleanBrief,
    curriculumPlan,
    lessonDefinition,
    hldTopology,
    lldBlueprints,
    simulationConfig,
    simulationScenarios,
    experiments,
    assessments,
    keyConcepts: learningContent.keyConcepts,
    architectureTradeoffs: learningContent.architectureTradeoffs,
    failureModes: learningContent.failureModes,
    bestPractices: learningContent.bestPractices,
    glossary: learningContent.glossary,
    provenance,
  };
}
