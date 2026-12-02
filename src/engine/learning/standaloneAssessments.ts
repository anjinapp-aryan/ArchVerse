import type { AssessmentDefinition, AssessmentQuestion } from "./learningTypes";
import { STANDALONE_ASSESSMENT_SUMMARIES } from "./publicCurriculum";

/**
 * Authoritative answer keys and explanations for standalone curriculum
 * assessments. Intentionally isolated from `publicCurriculum.ts` and never
 * imported by `"use client"` components.
 */
const STANDALONE_QUESTIONS_BY_ID: Readonly<
  Record<string, readonly AssessmentQuestion[]>
> = {
  "assess-ds-request-lifecycle-synthesis": [
    {
      id: "q-ds-synth-1",
      prompt:
        "Which hops in the request lifecycle run asynchronously outside the client's critical HTTP response path?",
      format: "multiple-choice",
      points: 2,
      options: [
        {
          id: "opt-broker",
          label: "Publishing domain events to the message broker",
          feedback:
            "Correct. Event publishing decouples downstream background work from the synchronous HTTP response.",
        },
        {
          id: "opt-worker",
          label: "Worker pool jobs draining queued tasks",
          feedback:
            "Correct. Worker pools process queued messages asynchronously after the client response returns.",
        },
        {
          id: "opt-gateway",
          label: "API Gateway authentication and route matching",
          feedback:
            "Incorrect. Gateway policy checks and routing happen synchronously before the request reaches upstream services.",
        },
        {
          id: "opt-dns",
          label: "Initial DNS resolution for the API hostname",
          feedback:
            "Incorrect. The client must resolve the IP address before opening the HTTP connection.",
        },
      ],
      correctOptionIds: ["opt-broker", "opt-worker"],
      explanation:
        "DNS, edge/gateway ingress, and synchronous upstream queries block the HTTP response, while message broker dispatch and worker pool execution run asynchronously.",
    },
    {
      id: "q-ds-synth-2",
      prompt:
        "True or False: When a cache cluster fails completely and every lookup misses, database read traffic rises sharply and p95 latency spikes.",
      format: "true-false",
      points: 1,
      options: [
        {
          id: "opt-true",
          label: "True",
          feedback:
            "Correct. As observed in the Cache Failure experiment, cache misses fall through to the database.",
        },
        {
          id: "opt-false",
          label: "False",
          feedback:
            "Incorrect. Without cache hits, read-heavy traffic hits the backing database directly.",
        },
      ],
      correctOptionIds: ["opt-true"],
      explanation:
        "In a cache-aside architecture, a cache outage forces every read onto the database tier, rapidly increasing query latency and connection pressure.",
    },
    {
      id: "q-ds-synth-3",
      prompt:
        "During a sudden traffic spike, which component immediately absorbs bursts before async workers process them?",
      format: "single-choice",
      points: 1,
      options: [
        {
          id: "opt-queue",
          label: "Message broker and durable queue tier",
          feedback:
            "Correct. Queues buffer excess work so workers process at a sustainable rate.",
        },
        {
          id: "opt-dns",
          label: "Recursive DNS resolver",
          feedback:
            "Incorrect. DNS resolves hostnames to IPs; it does not buffer application jobs.",
        },
        {
          id: "opt-wal",
          label: "Database write-ahead log on client machines",
          feedback:
            "Incorrect. Clients do not host the server database's write-ahead log.",
        },
      ],
      correctOptionIds: ["opt-queue"],
      explanation:
        "Queues act as shock absorbers during traffic bursts, decoupling producers from consumer throughput limits.",
    },
  ],
  "assess-sdf-fundamentals-check": [
    {
      id: "q-sdf-1",
      prompt:
        "Which strategies help scale a read-heavy relational workload without changing primary write semantics?",
      format: "multiple-choice",
      points: 2,
      options: [
        {
          id: "opt-replicas",
          label: "Adding asynchronous read replicas",
          feedback: "Correct. Read replicas offload read queries from the primary.",
        },
        {
          id: "opt-cache",
          label: "Introducing a cache-aside tier with bounded TTLs",
          feedback: "Correct. Caching serves hot keys in memory before hitting storage.",
        },
        {
          id: "opt-drop-wal",
          label: "Disabling the database write-ahead log",
          feedback:
            "Incorrect. Removing WAL sacrifices durability rather than scaling reads.",
        },
      ],
      correctOptionIds: ["opt-replicas", "opt-cache"],
      explanation:
        "Read replicas and in-memory caching absorb read volume while keeping the primary authoritative for writes.",
    },
    {
      id: "q-sdf-2",
      prompt:
        "True or False: A 99.99% availability target permits roughly 52.6 minutes of downtime per year.",
      format: "true-false",
      points: 1,
      options: [
        {
          id: "opt-true",
          label: "True",
          feedback: "Correct. Four nines corresponds to ~52.6 minutes/year.",
        },
        {
          id: "opt-false",
          label: "False",
          feedback: "Incorrect. 0.01% of 525,600 minutes/year is ~52.56 minutes.",
        },
      ],
      correctOptionIds: ["opt-true"],
      explanation:
        "Four nines (99.99%) allows 0.01% unavailability across 365 days, or roughly 52.6 minutes per year.",
    },
  ],
  "assess-bm-service-boundaries": [
    {
      id: "q-bm-1",
      prompt:
        "In a layered microservice, which layer should own domain invariants rather than SQL dialect details?",
      format: "single-choice",
      points: 1,
      options: [
        {
          id: "opt-domain",
          label: "Domain Logic layer behind a Repository Interface",
          feedback:
            "Correct. Keeping SQL inside database adapters isolates domain rules from storage mechanics.",
        },
        {
          id: "opt-parser",
          label: "HTTP Request Parser",
          feedback:
            "Incorrect. Parsers decode framing and headers, not business invariants.",
        },
        {
          id: "opt-lb",
          label: "Frontend Load Balancer",
          feedback:
            "Incorrect. Load balancers distribute traffic across instances.",
        },
      ],
      correctOptionIds: ["opt-domain"],
      explanation:
        "Domain logic depends on abstract repository interfaces so persistence adapters can evolve independently.",
    },
    {
      id: "q-bm-2",
      prompt:
        "True or False: Cross-cutting ingress concerns like TLS termination and coarse rate limiting belong inside every individual repository adapter.",
      format: "true-false",
      points: 1,
      options: [
        {
          id: "opt-true",
          label: "True",
          feedback: "Incorrect. Repository adapters sit at the persistence boundary.",
        },
        {
          id: "opt-false",
          label: "False",
          feedback: "Correct. Ingress policies belong at the API Gateway boundary.",
        },
      ],
      correctOptionIds: ["opt-false"],
      explanation:
        "API Gateways centralize ingress TLS, authentication, and rate limiting before requests fan into microservices.",
    },
  ],
  "assess-sr-resilience-check": [
    {
      id: "q-sr-1",
      prompt:
        "Which mechanisms prevent cascading failure when a downstream database slows down by 7x?",
      format: "multiple-choice",
      points: 2,
      options: [
        {
          id: "opt-timeouts",
          label: "Bounded upstream timeouts and circuit breakers",
          feedback: "Correct. Bounded waits prevent thread and connection exhaustion.",
        },
        {
          id: "opt-pool-caps",
          label: "Connection pool caps with fast-fail rejection",
          feedback: "Correct. Capped pools isolate blast radius when queues fill.",
        },
        {
          id: "opt-unbounded-retry",
          label: "Infinite immediate retries without backoff",
          feedback:
            "Incorrect. Unbounded immediate retries amplify load on a struggling database.",
        },
      ],
      correctOptionIds: ["opt-timeouts", "opt-pool-caps"],
      explanation:
        "Timeouts, circuit breakers, and bounded connection pools stop slow dependencies from exhausting upstream capacity.",
    },
  ],
  "assess-adv-architecture-review": [
    {
      id: "q-adv-1",
      prompt:
        "How does a partitioned message broker preserve ordering for related events while scaling horizontally?",
      format: "single-choice",
      points: 1,
      options: [
        {
          id: "opt-key",
          label: "Routing events with the same entity key to the same partition",
          feedback:
            "Correct. Partitioning by key guarantees per-key order while allowing parallel consumption across partitions.",
        },
        {
          id: "opt-random",
          label: "Randomly spraying every event across all partitions",
          feedback: "Incorrect. Random routing breaks per-entity ordering.",
        },
        {
          id: "opt-single-thread",
          label: "Forcing the entire global cluster into one partition",
          feedback:
            "Incorrect. A single partition bottlenecks throughput to one consumer.",
        },
      ],
      correctOptionIds: ["opt-key"],
      explanation:
        "Key-based partitioning preserves strict offset order within each partition while scaling consumers horizontally across partitions.",
    },
    {
      id: "q-adv-2",
      prompt:
        "True or False: Active-active multi-region writes with synchronous cross-ocean consensus eliminate all write latency penalties.",
      format: "true-false",
      points: 1,
      options: [
        {
          id: "opt-true",
          label: "True",
          feedback:
            "Incorrect. Speed-of-light RTT across oceans directly adds write latency.",
        },
        {
          id: "opt-false",
          label: "False",
          feedback: "Correct. Cross-region synchronous quorum pays inter-region RTT.",
        },
      ],
      correctOptionIds: ["opt-false"],
      explanation:
        "Synchronous multi-region consensus is bounded by physical round-trip latency between distant regions.",
    },
  ],
};

export const STANDALONE_ASSESSMENTS: readonly AssessmentDefinition[] =
  STANDALONE_ASSESSMENT_SUMMARIES.map((summary) => {
    const questions = STANDALONE_QUESTIONS_BY_ID[summary.id];
    if (!questions || questions.length === 0) {
      throw new Error(
        `Missing standalone assessment questions for "${summary.id}"`
      );
    }
    return {
      id: summary.id,
      title: summary.title,
      description: summary.description,
      domain: summary.domain,
      difficulty: summary.difficulty,
      passingScorePct: summary.passingScorePct,
      ...(summary.lessonId !== undefined ? { lessonId: summary.lessonId } : {}),
      ...(summary.moduleId !== undefined ? { moduleId: summary.moduleId } : {}),
      ...(summary.courseId !== undefined ? { courseId: summary.courseId } : {}),
      ...(summary.pathId !== undefined ? { pathId: summary.pathId } : {}),
      ...(summary.sourceRef !== undefined
        ? { sourceRef: summary.sourceRef }
        : {}),
      questions,
    };
  });
