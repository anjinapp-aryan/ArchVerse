import type { LLDBlueprint } from "../lldTypes";
import {
  LESSON_SCENARIOS,
  METRICS_SOURCE_NOTE,
  component,
  connection,
  dependency,
  quiz,
  stage,
  tierLabel,
} from "./blueprintHelpers";

const components = [
  component(
    {
      id: "client-interface",
      name: "Client Interface",
      shortLabel: "Client API",
      role: "client",
      visualPrimitiveType: "CacheCluster",
      responsibility:
        "Exposes the cache get, set, and delete operations to application clients and returns hit or miss outcomes consistently.",
      whyItExists:
        "A stable client contract hides partitioning, node selection, and replication so callers do not embed cluster topology in business code.",
      inputs: ["Cache operation request", "Key and value payload"],
      outputs: ["Cache hit value", "Miss indication", "Operation latency"],
      dependencies: ["Key lookup", "Client connection settings"],
      processingBehavior:
        "Normalizes the operation, opens or reuses a client connection, and forwards the keyed request into the lookup path.",
      failureConditions: [
        "Client timeout while the cluster is degraded",
        "Caller sends an unsupported value shape",
      ],
      relatedConcepts: ["Cache client", "Key-value contract", "Timeouts"],
      stageIds: ["accept-lookup", "cache-hit-response", "cache-miss-fallback"],
    },
    0
  ),
  component(
    {
      id: "key-lookup",
      name: "Key Lookup",
      shortLabel: "Key Lookup",
      role: "registry",
      visualPrimitiveType: "CacheCluster",
      responsibility:
        "Validates the cache key, applies namespace and key-prefix policy, and prepares the key for deterministic partitioning.",
      whyItExists:
        "Normalizing keys before hashing prevents logically identical keys from landing on different nodes and enables tenant isolation.",
      inputs: ["Raw cache key", "Namespace policy"],
      outputs: ["Canonical key", "Key metadata"],
      dependencies: ["Key naming policy", "Hash-partition router"],
      processingBehavior:
        "Validates key size and encoding, prefixes the tenant namespace, and passes the canonical key to the partition router.",
      failureConditions: [
        "Oversized or non-UTF8 key is rejected late",
        "Namespace prefix changes without a migration plan",
      ],
      relatedConcepts: ["Key naming", "Namespaces", "Deterministic hashing"],
      stageIds: ["accept-lookup"],
    },
    1
  ),
  component(
    {
      id: "hash-partition-router",
      name: "Hash-Partition Router",
      shortLabel: "Partitioner",
      role: "router",
      visualPrimitiveType: "CacheCluster",
      responsibility:
        "Maps a canonical key to a cache node using consistent hashing or a fixed slot assignment.",
      whyItExists:
        "Deterministic partitioning is what lets any client find the same key on the same node without a central lookup for every request.",
      inputs: ["Canonical key", "Ring or slot map"],
      outputs: ["Selected cache node", "Partition identifier"],
      dependencies: ["Hash ring or slot map", "Cluster membership view"],
      processingBehavior:
        "Hashes the key, resolves the owning node through the ring or slot table, and returns the node plus a replica preference.",
      failureConditions: [
        "Membership view is stale after a node leaves",
        "Hot keys concentrate on one partition",
      ],
      relatedConcepts: ["Consistent hashing", "Hash slots", "Hot partition"],
      stageIds: ["partition-key", "select-node"],
    },
    2
  ),
  component(
    {
      id: "cache-node",
      name: "Cache Node",
      shortLabel: "Node",
      role: "cache",
      visualPrimitiveType: "CacheNode",
      responsibility:
        "Stores keyed entries in memory, serves lookups, and applies expiration and eviction decisions delegated by policy components.",
      whyItExists:
        "In-memory storage close to the compute tier delivers the low-latency reads that motivate the cache in the first place.",
      inputs: ["Partitioned key operation", "TTL and eviction directives"],
      outputs: ["Stored value or miss", "Memory and hit-ratio signals"],
      dependencies: ["Process memory", "TTL manager", "Eviction policy"],
      processingBehavior:
        "Looks up the key in the local table, returns a value when present and unexpired, and records the hit or miss outcome.",
      failureConditions: [
        "Node restart loses non-persistent entries",
        "Memory pressure evicts entries earlier than expected",
      ],
      relatedConcepts: ["In-memory store", "TTL", "Eviction"],
      stageIds: ["select-node", "cache-hit-response", "ttl-expiry", "eviction", "replication"],
    },
    3
  ),
  component(
    {
      id: "eviction-policy",
      name: "Eviction Policy",
      shortLabel: "Eviction",
      role: "policy",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "LRU, LFU, random, or no-eviction behavior is a per-cluster configuration; vendor defaults differ.",
      responsibility:
        "Chooses which entries to discard when memory reaches its configured limit.",
      whyItExists:
        "A cache must bound memory; an explicit policy keeps the node from failing allocation or silently dropping arbitrary data.",
      inputs: ["Memory pressure signal", "Access recency and frequency"],
      outputs: ["Eviction candidate set"],
      dependencies: ["Per-node memory limit", "Policy configuration"],
      processingBehavior:
        "Ranks entries according to the active policy once the high-water mark is reached and marks candidates for removal.",
      failureConditions: [
        "Policy thrashing removes entries that are about to be reused",
        "Memory limit set so low that the working set never fits",
      ],
      relatedConcepts: ["LRU", "LFU", "Working set"],
      stageIds: ["eviction"],
    },
    4
  ),
  component(
    {
      id: "ttl-manager",
      name: "TTL Manager",
      shortLabel: "TTL",
      role: "policy",
      responsibility:
        "Tracks per-entry expiration and ensures an expired entry is treated as a miss even before physical deletion.",
      whyItExists:
        "Time-based freshness bounds staleness for data that changes outside the cache and prevents unbounded growth of old entries.",
      inputs: ["Entry expiration timestamp", "Clock signal"],
      outputs: ["Expired-key signal", "Reclaimable key set"],
      dependencies: ["Monotonic clock", "Entry metadata store"],
      processingBehavior:
        "Compares the current time with the entry deadline during lookup and schedules lazy or active reclamation of expired keys.",
      failureConditions: [
        "Clock skew between nodes causes inconsistent expiry",
        "Active expiration is disabled, leaving dead entries until eviction",
      ],
      relatedConcepts: ["TTL", "Lazy expiration", "Active expiration"],
      stageIds: ["ttl-expiry"],
    },
    5
  ),
  component(
    {
      id: "replication-handler",
      name: "Replication Handler",
      shortLabel: "Replication",
      role: "replication",
      classification: "tech-specific-example",
      optional: true,
      configuredNote:
        "Replication factor, synchronous versus asynchronous mode, and conflict policy are technology-specific choices.",
      responsibility:
        "Copies writes to replica nodes and serves reads from a replica when the primary is unavailable or when read scaling is configured.",
      whyItExists:
        "Replication improves durability and availability, but it introduces consistency trade-offs that must be explicit.",
      inputs: ["Write operation and version", "Replica membership list"],
      outputs: ["Replica acknowledgement", "Replication lag signal"],
      dependencies: ["Replica nodes", "Consistency configuration"],
      processingBehavior:
        "Forwards the write to replicas according to the configured mode and records acknowledgement or lag for the caller.",
      failureConditions: [
        "Replica lag exceeds the freshness budget",
        "Split-brain writes produce conflicting versions",
      ],
      relatedConcepts: ["Replication factor", "Consistency", "Split brain"],
      stageIds: ["replication"],
    },
    6
  ),
  component(
    {
      id: "cache-miss-handler",
      name: "Cache Miss Handler",
      shortLabel: "Miss",
      role: "handler",
      responsibility:
        "Converts a miss, expired entry, or unavailable node into a clear fallback signal so the caller loads from the source of truth.",
      whyItExists:
        "A miss is normal, not an error; a dedicated handler keeps fallback behavior explicit and prevents a cache outage from looking like data loss.",
      inputs: ["Miss or node-unavailable signal", "Key metadata"],
      outputs: ["Fallback decision", "Miss classification"],
      dependencies: ["Key lookup context", "Client interface"],
      processingBehavior:
        "Classifies the miss, avoids caching negative results unless configured, and returns either a source-of-truth load instruction or a controlled error.",
      failureConditions: [
        "Fallback stampede when a hot key expires",
        "Negative caching hides newly created data",
      ],
      relatedConcepts: ["Cache-aside", "Stampede", "Negative caching"],
      stageIds: ["cache-miss-fallback"],
    },
    7
  ),
];

const connections = [
  connection(
    "cc-conn-client-key",
    "client-interface",
    "key-lookup",
    "data-flow",
    "Cache operation",
    "The client passes the raw key and operation into canonicalization."
  ),
  connection(
    "cc-conn-key-hash",
    "key-lookup",
    "hash-partition-router",
    "data-flow",
    "Canonical key",
    "The normalized key is hashed to determine its owning partition."
  ),
  connection(
    "cc-conn-hash-node",
    "hash-partition-router",
    "cache-node",
    "control-flow",
    "Node assignment",
    "Routes the operation to the node that owns the key's partition."
  ),
  connection(
    "cc-conn-node-client",
    "cache-node",
    "client-interface",
    "return-flow",
    "Hit value",
    "A successful lookup returns the stored value to the client."
  ),
  connection(
    "cc-conn-node-miss",
    "cache-node",
    "cache-miss-handler",
    "data-flow",
    "Miss signal",
    "An absent or expired key is passed to the miss handler as a normal branch."
  ),
  connection(
    "cc-conn-miss-client",
    "cache-miss-handler",
    "client-interface",
    "return-flow",
    "Fallback result",
    "The miss handler returns a source-of-truth load instruction to the caller."
  ),
  connection(
    "cc-conn-node-failure",
    "cache-node",
    "cache-miss-handler",
    "failure-flow",
    "Node unavailable",
    "A node outage is classified separately so the caller can bypass caching safely."
  ),
  connection(
    "cc-conn-ttl-node",
    "ttl-manager",
    "cache-node",
    "control-flow",
    "Expiration directive",
    "The TTL manager marks expired keys as misses and schedules reclamation."
  ),
  connection(
    "cc-conn-node-ttl",
    "cache-node",
    "ttl-manager",
    "event-flow",
    "Expiration metadata",
    "The node reports entry deadlines and access times to the TTL manager."
  ),
  connection(
    "cc-conn-evict-node",
    "eviction-policy",
    "cache-node",
    "control-flow",
    "Eviction candidates",
    "The active policy tells the node which entries to discard under pressure.",
    { optional: true }
  ),
  connection(
    "cc-conn-repl-node",
    "replication-handler",
    "cache-node",
    "data-flow",
    "Replica write",
    "Writes are copied to replica nodes according to the replication mode.",
    { optional: true }
  ),
  connection(
    "cc-conn-node-repl",
    "cache-node",
    "replication-handler",
    "event-flow",
    "Write stream",
    "The primary node emits writes and version metadata for replication.",
    { optional: true }
  ),
];

const stages = [
  stage(
    "accept-lookup",
    1,
    "Accept and Normalize Lookup",
    "mandatory",
    ["client-interface", "key-lookup"],
    ["cc-conn-client-key"],
    "The client operation enters the cluster and the key is validated and namespaced.",
    ["CACHE_LOOKUP_STARTED"],
    [0.85, 1]
  ),
  stage(
    "partition-key",
    2,
    "Hash the Key",
    "mandatory",
    ["hash-partition-router"],
    ["cc-conn-key-hash"],
    "Deterministic hashing maps the canonical key to a slot or ring position.",
    ["CACHE_LOOKUP_STARTED"],
    [0.4, 0.7]
  ),
  stage(
    "select-node",
    3,
    "Select Cache Node",
    "mandatory",
    ["hash-partition-router", "cache-node"],
    ["cc-conn-hash-node"],
    "The partition owner receives the operation and performs the local table lookup.",
    ["CACHE_LOOKUP_STARTED", "PROCESSING_STARTED"],
    [0.5, 0.8]
  ),
  stage(
    "cache-hit-response",
    4,
    "Return Cache Hit",
    "branch-hit",
    ["cache-node", "client-interface"],
    ["cc-conn-node-client"],
    "A live entry is returned immediately without touching the source of truth.",
    ["CACHE_HIT"],
    [0.1, 0.3]
  ),
  stage(
    "cache-miss-fallback",
    5,
    "Handle Miss or Unavailable Node",
    "branch-miss",
    ["cache-node", "cache-miss-handler", "client-interface"],
    ["cc-conn-node-miss", "cc-conn-miss-client", "cc-conn-node-failure"],
    "An absent, expired, or orphaned key produces a fallback signal rather than an error.",
    ["CACHE_MISS", "NODE_FAILURE"],
    [0.05, 0.2]
  ),
  stage(
    "ttl-expiry",
    6,
    "Evaluate Expiration",
    "async-background",
    ["ttl-manager", "cache-node"],
    ["cc-conn-ttl-node", "cc-conn-node-ttl"],
    "The TTL manager compares deadlines with the clock and reclaims expired entries lazily or in the background.",
    ["PROCESSING_COMPLETED"],
    [0.02, 0.12]
  ),
  stage(
    "eviction",
    7,
    "Evict Under Pressure",
    "optional-configurable",
    ["eviction-policy", "cache-node"],
    ["cc-conn-evict-node"],
    "When memory crosses its limit, the configured eviction policy selects entries to discard.",
    ["QUEUE_UPDATED"],
    [0.01, 0.1]
  ),
  stage(
    "replication",
    8,
    "Replicate Writes",
    "optional-configurable",
    ["replication-handler", "cache-node"],
    ["cc-conn-repl-node", "cc-conn-node-repl"],
    "Configured replica writes propagate to other nodes and report lag or acknowledgement.",
    ["PROCESSING_COMPLETED"],
    [0.02, 0.15]
  ),
];

const dependencies = [
  dependency(
    "cc-dep-key-hash",
    "key-lookup",
    "hash-partition-router",
    "data",
    "The partitioner consumes only canonical keys produced by the lookup stage."
  ),
  dependency(
    "cc-dep-node-ttl",
    "cache-node",
    "ttl-manager",
    "runtime",
    "Every stored entry depends on TTL metadata and clock evaluation."
  ),
  dependency(
    "cc-dep-node-evict",
    "cache-node",
    "eviction-policy",
    "config",
    "The node's memory bound is enforced by the configured eviction policy."
  ),
  dependency(
    "cc-dep-node-repl",
    "cache-node",
    "replication-handler",
    "runtime",
    "Replica writes are derived from the primary node's mutation stream."
  ),
  dependency(
    "cc-dep-miss-client",
    "cache-miss-handler",
    "client-interface",
    "interface",
    "The miss handler returns fallback instructions through the client contract."
  ),
];

export const cacheClusterBlueprint = {
  id: "lld-cache-cluster",
  parentHldComponentIds: ["cache-cluster"],
  parentComponentTypeHint: "CacheCluster",
  hierarchyLevel: 1,
  title: "Cache Cluster Internals",
  subtitle: "Partitioning, hits, misses, expiry, eviction, and replication",
  description:
    "A distributed cache blueprint: client operations are keyed, hashed to a partition, served from a node on a hit, and fall back on a miss or unavailable node, while background policy handles expiration, eviction, and replication.",
  responsibility:
    "Deliver low-latency key-value reads through deterministic partitioning while making misses, expiry, eviction, and replication behavior explicit.",
  conceptualDistinctionNote:
    "This is a conceptual in-memory cache cluster, not one vendor's product. Eviction and replication are configurable, technology-specific capabilities rather than mandatory stages of every lookup.",
  learningObjectives: [
    "Trace a cache operation from key normalization through partitioning and node lookup.",
    "Distinguish a cache hit from a miss and from a node-unavailable failure.",
    "Explain the different purposes of TTL expiry and memory-pressure eviction.",
    "Describe when replication is useful and what consistency trade-off it introduces.",
  ],
  visualLayout: {
    sheetSize: 36,
    tierLabels: [
      tierLabel("Client & Keys", [-5.1, 0.2, -6.4]),
      tierLabel("Partitioning", [-5.1, 0.2, -2.6]),
      tierLabel("Node Policies", [-5.1, 0.2, 1.2]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "cc-iface-kv",
      name: "Cache Key-Value API",
      kind: "inbound",
      methods: ["get", "set", "delete", "expire"],
      contractSummary:
        "Client-facing key-value contract that returns a value, a miss, or a controlled error.",
    },
    {
      id: "cc-iface-partition",
      name: "Partition Resolver SPI",
      kind: "internal-spi",
      methods: ["resolveNode", "resolveReplicas", "refreshMembership"],
      contractSummary:
        "Internal contract that maps canonical keys to node and replica assignments.",
    },
    {
      id: "cc-iface-replication",
      name: "Replication Stream",
      kind: "outbound",
      methods: ["replicateWrite", "acknowledge", "reportLag"],
      contractSummary:
        "Optional technology-specific stream used to copy mutations to replica nodes.",
    },
  ],
  processingStages: stages,
  dependencies,
  simulationMapping: {
    hldNodeIds: ["cache-cluster"],
    supportedScenarios: LESSON_SCENARIOS,
    metricsSourceNote: METRICS_SOURCE_NOTE,
    eventToStageRules: [
      {
        eventType: "CACHE_LOOKUP_STARTED",
        stageId: "accept-lookup",
        note: "A real cache lookup event activates key normalization and partitioning.",
      },
      {
        eventType: "CACHE_HIT",
        stageId: "cache-hit-response",
        note: "Only an actual CACHE_HIT event activates the hit branch.",
      },
      {
        eventType: "CACHE_MISS",
        stageId: "cache-miss-fallback",
        note: "Only an actual CACHE_MISS event activates the fallback branch.",
      },
      {
        eventType: "NODE_FAILURE",
        stageId: "cache-miss-fallback",
        note: "A cache node failure projects onto the unavailable-node fallback.",
      },
      {
        eventType: "NODE_RECOVERED",
        stageId: "replication",
        note: "Recovery projects onto replica catch-up activity.",
      },
      {
        eventType: "QUEUE_UPDATED",
        stageId: "eviction",
        note: "Memory and queue pressure project onto configured eviction behavior.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("cc-quiz-hit-miss", {
      question: "What happens on a cache miss?",
      correctLabel:
        "The caller is told to load from the source of truth, and the entry may be populated afterward.",
      distractors: [
        "The cache node invents a default value and returns it as a hit.",
        "The partition router permanently deletes the key from the cluster.",
      ],
      feedbackCorrect:
        "Correct. A miss is a normal signal to fall back to the source of truth.",
      feedbackWrong:
        "A miss is not an error or a fabricated hit; it directs the caller to authoritative storage.",
      explanation:
        "The miss handler classifies the miss and returns a fallback instruction, optionally populating the cache after the authoritative read.",
    }),
    quiz("cc-quiz-partition", {
      question: "Why does a cache cluster hash keys to partitions?",
      correctLabel:
        "So any client can deterministically locate the node that owns a key without a central lookup.",
      distractors: [
        "So every key is stored on every node for maximum duplication.",
        "So keys are encrypted before they are stored.",
      ],
      feedbackCorrect:
        "Correct. Hashing provides deterministic, scalable key placement.",
      feedbackWrong:
        "Hashing is about placement, not universal duplication or encryption.",
      explanation:
        "Consistent hashing or slot maps let clients and routers agree on the owning node while limiting redistribution when membership changes.",
    }),
    quiz("cc-quiz-eviction", {
      question: "How does eviction differ from TTL expiration?",
      correctLabel:
        "TTL removes entries after a time budget, while eviction removes entries to stay within a memory budget.",
      distractors: [
        "They are identical mechanisms with different names.",
        "Eviction extends TTL whenever memory is available.",
      ],
      feedbackCorrect:
        "Correct. Time freshness and memory pressure are different constraints.",
      feedbackWrong:
        "TTL is time-based and eviction is capacity-based; they solve different problems.",
      explanation:
        "TTL bounds staleness for a key, while an eviction policy chooses victims when the node reaches its memory limit.",
    }),
  ],
} satisfies LLDBlueprint;
