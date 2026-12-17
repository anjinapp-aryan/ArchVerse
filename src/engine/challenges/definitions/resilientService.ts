import type { ChallengeDefinitionInput } from "../challengeTypes";

/**
 * Advanced challenge: every service and database is failed one at a time. The
 * learner needs redundancy plus routing that survives the loss of one copy.
 */
export const RESILIENT_SERVICE_CHALLENGE: ChallengeDefinitionInput = {
  id: "resilient-service",
  version: 1,
  order: 4,
  title: "Design a resilient service with redundant dependencies",
  summary: "Lose any single service or database and keep serving. Redundancy needs routing that actually uses it.",
  objective: "Survive the failure of any one service or storage component with errors below the threshold.",
  difficulty: "advanced",
  estimatedMinutes: 35,
  scenario:
    "A checkout API runs on one service and one database. Both are single points of failure. During the test each service and each database component is taken down for three seconds, one at a time, while 40 req/s keep arriving. Design the tier so that losing any one of them barely affects customers.",
  requirements: [
    "While any single service or database is down, at most 5% of requests may fail.",
    "In normal operation errors stay at or below 1% and p95 latency at or below 250 ms.",
    "Writes must still be stored.",
  ],
  constraints: [
    "A failed component rejects every new request sent to it. Extra instances inside one component do not help against its failure.",
    "At most four service or database components are failed in the test (document order).",
    "Provisioned capacity may not exceed 320 slots in total.",
  ],
  expectedProperties: [
    "At least two independent service components and two independent storage components.",
    "Callers dispatch to redundant copies in a way that tolerates one of them failing (for example the first-success routing policy, or optional connections).",
    "Redundancy is not bought by extreme over-provisioning.",
  ],
  hints: [
    "A load balancer with weighted routing sends each request to one copy. If that copy is dead, the request fails.",
    "The first-success routing policy dispatches to every copy in parallel and returns the first success, so it only fails if all fail.",
    "Redundancy has to exist at every tier you test: two services in front of one database still lose to the database failing.",
    "Separate components are needed. Raising Instances on a single component does not protect against that component being down.",
  ],
  starter: {
    templateId: "three-tier",
    name: "Single service, single database",
    overrides: [
      { nodeId: "client", key: "rps", value: 40 },
      { nodeId: "client", key: "readRatioPct", value: 70 },
    ],
  },
  scenarios: [
    {
      id: "outage",
      label: "Component outage",
      rps: 40,
      durationMs: 10_000,
      readRatio: 0.7,
      seed: 14_401,
      keySpace: 2_000,
      zipfSkew: 0.8,
      fault: { kind: "kill-each", targetKinds: ["ServiceNode", "DatabaseNode"], startMs: 3_000, durationMs: 3_000 },
    },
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
      check: { type: "metric", scenario: "outage", metric: "arch.successRatio", op: ">=", value: 0.9, onNull: "fail" },
      suggestion: "Too many requests are failing or still waiting at the end of the run. Find the component where requests queue up and give it the capacity or offload it needs.",
    },
    {
      id: "survives-outage",
      title: "Any single failure is survived",
      dimension: "availability",
      weight: 40,
      required: true,
      check: { type: "metric", scenario: "outage", metric: "fault.errorPct", op: "<=", value: 5, onNull: "fail" },
      suggestion: "Some component, when it fails, takes requests with it. Give that tier a redundant copy and route to both in parallel.",
      lessonRefIndex: 0,
    },
    {
      id: "healthy-errors",
      title: "No errors when everything is healthy",
      dimension: "correctness",
      weight: 10,
      check: { type: "metric", scenario: "outage", metric: "arch.errorPct", op: "<=", value: 1, onNull: "fail" },
      suggestion: "Redundancy must not cause errors in normal operation. Check queues and connection limits.",
    },
    {
      id: "writes-stored",
      title: "Writes are stored",
      dimension: "correctness",
      weight: 5,
      required: true,
      check: { type: "metric", scenario: "outage", metric: "storage.writeCoverage", op: ">=", value: 0.9, onNull: "fail" },
      suggestion: "Keep a path from the service to a database for writes.",
    },
    {
      id: "latency",
      title: "Latency stays acceptable",
      dimension: "performance",
      weight: 5,
      check: { type: "metric", scenario: "outage", metric: "arch.p95Ms", op: "<=", value: 250, onNull: "fail" },
      suggestion: "Redundant dispatch should not make the typical request slow. Check for saturated components.",
    },
    {
      id: "capacity-budget",
      title: "Capacity stays within budget",
      dimension: "efficiency",
      weight: 5,
      check: { type: "metric", scenario: "outage", metric: "topology.capacitySlots", op: "<=", value: 320, onNull: "fail" },
      suggestion: "Redundancy means two small copies, not one huge one. Reduce instances and connections that the load does not need.",
      lessonRefIndex: 0,
    },
  ],
  passScore: 70,
  lessonRefs: [
    {
      pathId: "path-scalability-reliability",
      courseId: "course-sr-resilience",
      lessonId: "lesson-sr-fault-isolation",
      why: "Covers failure domains, redundancy and how to keep one failed dependency from failing a request.",
    },
    {
      pathId: "path-system-design-fundamentals",
      courseId: "course-sdf-core",
      lessonId: "lesson-sdf-requirements-slas",
      why: "Defines availability targets and error budgets that the outage test checks.",
    },
  ],
  prerequisites: ["url-shortener"],
};
