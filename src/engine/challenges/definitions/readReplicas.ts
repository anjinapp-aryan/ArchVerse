import type { ChallengeDefinitionInput } from "../challengeTypes";

/**
 * Intermediate challenge: reads are spread over many distinct keys, so a cache
 * helps little. The primary has to be relieved with read replicas.
 */
export const READ_REPLICAS_CHALLENGE: ChallengeDefinitionInput = {
  id: "read-replicas",
  version: 1,
  order: 5,
  title: "Design a read-heavy application with replicas",
  summary: "Reads dominate and are spread over many keys. Move them off the primary without losing writes.",
  objective: "Scale reads with replicas while the primary keeps taking every write.",
  difficulty: "intermediate",
  estimatedMinutes: 25,
  scenario:
    "A catalogue service answers 120 requests per second, 90% reads across a very large key space, so caching barely helps. All of it lands on one primary database with two connections, which saturates. Add read capacity while keeping every write on the primary.",
  requirements: [
    "At most 20 reads per second may reach the primary database.",
    "Every client write must still be applied on the primary (at least 99% coverage).",
    "p95 latency of 120 ms or less and at most 1% errors.",
    "No component is saturated.",
  ],
  constraints: [
    "Provisioned capacity may not exceed 330 slots in total.",
    "The workload is fixed by the challenge; changing the client rate does not change the assessment.",
  ],
  expectedProperties: [
    "A replica set serves reads; the primary receives writes and replicates them.",
    "Reads and writes take different paths, selected by the connection condition.",
    "Capacity is added where the measured bottleneck is, not everywhere.",
  ],
  hints: [
    "Check the database utilization first. Reads are the load, writes are a small share.",
    "A Replica Set serves reads from its replicas. Its primary pool takes writes.",
    "Connections can be conditioned on read or write, so the service can send each kind to the right place.",
    "A primary that replicates to replicas needs a connection from the primary to the replica set.",
  ],
  starter: {
    templateId: "three-tier",
    name: "Catalogue on a single database",
    overrides: [
      { nodeId: "client", key: "rps", value: 120 },
      { nodeId: "client", key: "readRatioPct", value: 90 },
      { nodeId: "db", key: "concurrency", value: 2 },
    ],
  },
  scenarios: [
    { id: "steady", label: "Steady traffic", rps: 120, durationMs: 10_000, readRatio: 0.9, seed: 14_501, keySpace: 20_000, zipfSkew: 0.3 },
  ],
  criteria: [
    {
      id: "valid-design",
      title: "The design is valid",
      dimension: "correctness",
      weight: 0,
      required: true,
      check: { type: "validation" },
      suggestion: "Fix the validation errors listed in the report, then submit again.",
    },
    {
      id: "mandatory-storage-calls",
      title: "Storage and messaging calls are not optional",
      dimension: "correctness",
      weight: 0,
      required: true,
      check: { type: "integrity" },
      suggestion: "Remove the optional flag from connections into databases, replica sets, brokers and queues so lost writes or reads count as failures.",
    },
    {
      id: "requests-complete",
      title: "At least 90% of offered requests complete",
      dimension: "correctness",
      weight: 0,
      required: true,
      check: { type: "metric", scenario: "steady", metric: "arch.successRatio", op: ">=", value: 0.9, onNull: "fail" },
      suggestion: "Too many requests are failing or still waiting at the end of the run. Find the component where requests queue up and give it the capacity or offload it needs.",
    },
    {
      id: "low-errors",
      title: "Requests are not dropped",
      dimension: "correctness",
      weight: 15,
      check: { type: "metric", scenario: "steady", metric: "arch.errorPct", op: "<=", value: 1, onNull: "fail" },
      suggestion: "Errors come from a full queue in front of the saturated database.",
    },
    {
      id: "writes-on-primary",
      title: "Every write is applied on the primary",
      dimension: "correctness",
      weight: 15,
      required: true,
      check: { type: "metric", scenario: "steady", metric: "storage.writeCoverage", op: ">=", value: 0.99, onNull: "fail" },
      suggestion: "Writes must reach the primary. Send writes to the primary (or the replica set's primary pool) and keep them from being dropped.",
      lessonRefIndex: 0,
    },
    {
      id: "p95",
      title: "p95 latency stays low",
      dimension: "performance",
      weight: 20,
      check: { type: "metric", scenario: "steady", metric: "arch.p95Ms", op: "<=", value: 120, onNull: "fail" },
      suggestion: "Latency is queueing at the primary. Serve reads from replicas so they do not wait behind each other.",
      lessonRefIndex: 0,
    },
    {
      id: "primary-reads",
      title: "Reads are moved off the primary",
      dimension: "scalability",
      weight: 20,
      check: { type: "metric", scenario: "steady", metric: "storage.primaryReadRps", op: "<=", value: 20, onNull: "fail" },
      suggestion: "Too many reads still hit the primary. Route read traffic to a replica set instead.",
      lessonRefIndex: 0,
    },
    {
      id: "no-hotspot",
      title: "No saturated component",
      dimension: "scalability",
      weight: 15,
      check: { type: "no-finding", scenario: "steady", rules: ["saturation", "queue-overload"] },
      suggestion: "Analysis flags a saturated component. Add read capacity there instead of elsewhere.",
      lessonRefIndex: 0,
    },
    {
      id: "capacity-budget",
      title: "Capacity stays within budget",
      dimension: "efficiency",
      weight: 15,
      check: { type: "metric", scenario: "steady", metric: "topology.capacitySlots", op: "<=", value: 330, onNull: "fail" },
      suggestion: "Provisioned slots exceed the budget. Size the replica set to the read load, not far beyond it.",
    },
  ],
  passScore: 70,
  lessonRefs: [
    {
      pathId: "path-system-design-fundamentals",
      courseId: "course-sdf-core",
      lessonId: "lesson-sdf-storage-partitioning",
      why: "Read replicas, replication lag and splitting reads from writes are the core of this lesson.",
    },
  ],
  prerequisites: ["url-shortener"],
};
