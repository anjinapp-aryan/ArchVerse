import { REQUEST_JOURNEY_LESSON } from "@/engine/lessons/requestJourneyLesson";
import { LLD_BLUEPRINT_CATALOGUE, getLldBlueprint } from "@/engine/lld/lldCatalog";
import type {
  CurriculumChapterRef,
  CurriculumCourse,
  CurriculumLessonDefinition,
  CurriculumModule,
  LearningActivity,
  LearningPath,
  PublicAssessmentSummary,
} from "./learningTypes";

function requireBlueprint(blueprintId: string) {
  const blueprint = getLldBlueprint(blueprintId);
  if (!blueprint) {
    throw new Error(
      `Phase 6 LLD blueprint "${blueprintId}" not found in LLD_BLUEPRINT_CATALOGUE`
    );
  }
  return blueprint;
}

// ---------------------------------------------------------------------------
// Phase 5 Adapter Metadata (zero answer keys)
// ---------------------------------------------------------------------------

const PHASE5_ASSESSMENT_SUMMARIES: readonly PublicAssessmentSummary[] =
  REQUEST_JOURNEY_LESSON.chapters
    .filter((chapter) => chapter.knowledgeCheck !== undefined)
    .map((chapter) => ({
      id: `assess-${REQUEST_JOURNEY_LESSON.id}-${chapter.id}`,
      title: `${chapter.title} — Knowledge Check`,
      description: chapter.summary,
      domain: "distributed-systems" as const,
      difficulty: "foundational" as const,
      passingScorePct: 100,
      questionCount: 1,
      estimatedMinutes: 2,
      lessonId: "lesson-ds-request-journey",
      moduleId: "mod-ds-request-journey",
      courseId: "course-ds-request-lifecycle",
      pathId: "path-distributed-systems",
      sourceRef: {
        kind: "phase5-chapter" as const,
        lessonId: REQUEST_JOURNEY_LESSON.id,
        chapterId: chapter.id,
        originalQuizId: chapter.knowledgeCheck!.id,
      },
    }));

const PHASE5_SUMMARY_BY_CHAPTER_ID = new Map<string, PublicAssessmentSummary>(
  PHASE5_ASSESSMENT_SUMMARIES.map((summary) => [
    summary.sourceRef?.chapterId ?? "",
    summary,
  ])
);

const REQUEST_JOURNEY_CHAPTER_REFS: readonly CurriculumChapterRef[] =
  REQUEST_JOURNEY_LESSON.chapters.map((chapter) => {
    const chapterAssessment = PHASE5_SUMMARY_BY_CHAPTER_ID.get(chapter.id);
    return {
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      summary: chapter.summary,
      phase5ChapterId: chapter.id,
      startTimeMs: chapter.startMs,
      endTimeMs: chapter.endMs,
      ...(chapterAssessment ? { assessmentId: chapterAssessment.id } : {}),
      estimatedMinutes: 3,
    };
  });

const REQUEST_JOURNEY_ACTIVITIES: readonly LearningActivity[] = [
  {
    id: "act-ds-rj-interactive-3d",
    kind: "interactive-3d-lesson",
    title: REQUEST_JOURNEY_LESSON.title,
    description: REQUEST_JOURNEY_LESSON.subtitle,
    estimatedMinutes: 25,
    phase5LessonId: REQUEST_JOURNEY_LESSON.id,
  },
  ...REQUEST_JOURNEY_LESSON.experiments.map(
    (exp): LearningActivity => ({
      id: `act-ds-rj-exp-${exp.scenarioId}`,
      kind: "simulation-experiment",
      title: exp.title,
      description: `${exp.whatToWatch} Expected impact: ${exp.expectedImpact}`,
      estimatedMinutes: 5,
      phase5LessonId: REQUEST_JOURNEY_LESSON.id,
      scenarioPresetId: exp.scenarioId,
    })
  ),
  ...PHASE5_ASSESSMENT_SUMMARIES.map(
    (assessment): LearningActivity => ({
      id: `act-ds-rj-quiz-${assessment.sourceRef?.chapterId ?? assessment.id}`,
      kind: "assessment",
      title: assessment.title,
      description: assessment.description,
      estimatedMinutes: assessment.estimatedMinutes,
      phase5LessonId: REQUEST_JOURNEY_LESSON.id,
      ...(assessment.sourceRef?.chapterId
        ? { phase5ChapterId: assessment.sourceRef.chapterId }
        : {}),
      assessmentId: assessment.id,
    })
  ),
];

// ---------------------------------------------------------------------------
// Phase 6 LLD Adapter Metadata (zero answer keys)
// ---------------------------------------------------------------------------

export interface LldLessonSpec {
  readonly lessonId: string;
  readonly moduleId: string;
  readonly blueprintIds: readonly string[];
}

export const LLD_LESSON_SPECS: readonly LldLessonSpec[] = [
  {
    lessonId: "lesson-ds-edge-gateway-lld",
    moduleId: "mod-ds-edge-routing-lld",
    blueprintIds: [
      "lld-api-gateway",
      "lld-request-router-internals",
      "lld-load-balancer",
    ],
  },
  {
    lessonId: "lesson-ds-compute-cache-lld",
    moduleId: "mod-ds-compute-cache-lld",
    blueprintIds: [
      "lld-microservice",
      "lld-cache-cluster",
      "lld-worker-pool",
    ],
  },
  {
    lessonId: "lesson-ds-async-storage-lld",
    moduleId: "mod-ds-async-storage-lld",
    blueprintIds: ["lld-message-broker", "lld-database"],
  },
];

function buildLldSummariesForSpec(
  spec: LldLessonSpec
): readonly PublicAssessmentSummary[] {
  const results: PublicAssessmentSummary[] = [];
  for (const blueprintId of spec.blueprintIds) {
    const blueprint = requireBlueprint(blueprintId);
    for (const quiz of blueprint.knowledgeChecks) {
      results.push({
        id: `assess-${blueprint.id}-${quiz.id}`,
        title: `${blueprint.title} — Concept Check (${quiz.id})`,
        description: quiz.question,
        domain: "lld",
        difficulty: "intermediate",
        passingScorePct: 100,
        questionCount: 1,
        estimatedMinutes: 2,
        lessonId: spec.lessonId,
        moduleId: spec.moduleId,
        courseId: "course-ds-lld-internals",
        pathId: "path-distributed-systems",
        sourceRef: {
          kind: "phase6-lld",
          blueprintId: blueprint.id,
          originalQuizId: quiz.id,
        },
      });
    }
  }
  return results;
}

const PHASE6_SUMMARIES_BY_LESSON = new Map<
  string,
  readonly PublicAssessmentSummary[]
>(
  LLD_LESSON_SPECS.map((spec) => [
    spec.lessonId,
    buildLldSummariesForSpec(spec),
  ])
);

const PHASE6_ASSESSMENT_SUMMARIES: readonly PublicAssessmentSummary[] =
  LLD_LESSON_SPECS.flatMap(
    (spec) => PHASE6_SUMMARIES_BY_LESSON.get(spec.lessonId) ?? []
  );

function buildLldLessonChaptersAndActivities(
  lessonId: string,
  blueprintIds: readonly string[]
): {
  readonly chapterRefs: readonly CurriculumChapterRef[];
  readonly activities: readonly LearningActivity[];
  readonly assessmentIds: readonly string[];
} {
  const adapted = PHASE6_SUMMARIES_BY_LESSON.get(lessonId) ?? [];

  const chapterRefs: CurriculumChapterRef[] = blueprintIds.map(
    (blueprintId, index) => {
      const blueprint = requireBlueprint(blueprintId);
      const firstQuiz = adapted.find(
        (a) => a.sourceRef?.blueprintId === blueprint.id
      );
      return {
        id: `ch-${lessonId}-${blueprint.id}`,
        order: index + 1,
        title: blueprint.title,
        summary: blueprint.subtitle,
        lldBlueprintId: blueprint.id,
        ...(firstQuiz ? { assessmentId: firstQuiz.id } : {}),
        estimatedMinutes: 10,
      };
    }
  );

  const activities: LearningActivity[] = [
    ...blueprintIds.map((blueprintId): LearningActivity => {
      const blueprint = requireBlueprint(blueprintId);
      return {
        id: `act-${lessonId}-explore-${blueprint.id}`,
        kind: "lld-exploration",
        title: `Explore ${blueprint.title}`,
        description: blueprint.description,
        estimatedMinutes: 10,
        lldBlueprintId: blueprint.id,
      };
    }),
    ...adapted.map(
      (assessment): LearningActivity => ({
        id: `act-${lessonId}-${assessment.id}`,
        kind: "assessment",
        title: assessment.title,
        description: assessment.description,
        estimatedMinutes: assessment.estimatedMinutes,
        ...(assessment.sourceRef?.blueprintId
          ? { lldBlueprintId: assessment.sourceRef.blueprintId }
          : {}),
        assessmentId: assessment.id,
      })
    ),
  ];

  return {
    chapterRefs,
    activities,
    assessmentIds: adapted.map((a) => a.id),
  };
}

// ---------------------------------------------------------------------------
// Standalone Assessment Public Metadata (ZERO questions or answer keys)
// ---------------------------------------------------------------------------

export const STANDALONE_ASSESSMENT_SUMMARIES: readonly PublicAssessmentSummary[] = [
  {
    id: "assess-ds-request-lifecycle-synthesis",
    title: "Request Lifecycle & Failure Dynamics — Synthesis Assessment",
    description:
      "Evaluate your mastery of synchronous vs asynchronous boundaries, cache-aside fallbacks, and latency amplification across the distributed request path.",
    domain: "distributed-systems",
    difficulty: "foundational",
    passingScorePct: 66,
    questionCount: 3,
    estimatedMinutes: 7,
    lessonId: "lesson-ds-lifecycle-synthesis",
    moduleId: "mod-ds-lifecycle-synthesis",
    courseId: "course-ds-request-lifecycle",
    pathId: "path-distributed-systems",
    sourceRef: { kind: "curriculum" },
  },
  {
    id: "assess-sdf-fundamentals-check",
    title: "System Design Fundamentals — Core Tradeoffs Check",
    description:
      "Assess SLA math, read/write scaling choices, and partitioning tradeoffs.",
    domain: "hld",
    difficulty: "foundational",
    passingScorePct: 70,
    questionCount: 2,
    estimatedMinutes: 13,
    lessonId: "lesson-sdf-storage-partitioning",
    moduleId: "mod-sdf-foundations",
    courseId: "course-sdf-core",
    pathId: "path-system-design-fundamentals",
    sourceRef: { kind: "curriculum" },
  },
  {
    id: "assess-bm-service-boundaries",
    title: "Backend & Microservices — Contracts & Boundaries Check",
    description:
      "Validate understanding of layered service architecture and gateway contract enforcement.",
    domain: "lld",
    difficulty: "intermediate",
    passingScorePct: 70,
    questionCount: 2,
    estimatedMinutes: 8,
    lessonId: "lesson-bm-gateway-contracts",
    moduleId: "mod-bm-contracts-boundaries",
    courseId: "course-bm-service-design",
    pathId: "path-backend-microservices",
    sourceRef: { kind: "curriculum" },
  },
  {
    id: "assess-sr-resilience-check",
    title: "Scalability & Reliability — Backpressure & Recovery Check",
    description:
      "Test your grasp of cache stampede protection, health probes, and graceful degradation.",
    domain: "scalability-reliability",
    difficulty: "intermediate",
    passingScorePct: 70,
    questionCount: 1,
    estimatedMinutes: 13,
    lessonId: "lesson-sr-fault-isolation",
    moduleId: "mod-sr-traffic-failure",
    courseId: "course-sr-resilience",
    pathId: "path-scalability-reliability",
    sourceRef: { kind: "curriculum" },
  },
  {
    id: "assess-adv-architecture-review",
    title: "Advanced Real-World Systems — Multi-Region & Streaming Review",
    description:
      "Capstone architecture check covering global active-active failover and ordered event partitioning.",
    domain: "real-world-systems",
    difficulty: "advanced",
    passingScorePct: 75,
    questionCount: 2,
    estimatedMinutes: 10,
    lessonId: "lesson-adv-event-driven-platforms",
    moduleId: "mod-adv-multi-region",
    courseId: "course-adv-global-systems",
    pathId: "path-advanced-system-design",
    sourceRef: { kind: "curriculum" },
  },
];

// ---------------------------------------------------------------------------
// Path 1: Distributed Systems Fundamentals (Complete, Rich Reference Path)
// ---------------------------------------------------------------------------

const EDGE_GATEWAY_LLD_CONTENT = buildLldLessonChaptersAndActivities(
  "lesson-ds-edge-gateway-lld",
  ["lld-api-gateway", "lld-request-router-internals", "lld-load-balancer"]
);

const COMPUTE_CACHE_LLD_CONTENT = buildLldLessonChaptersAndActivities(
  "lesson-ds-compute-cache-lld",
  ["lld-microservice", "lld-cache-cluster", "lld-worker-pool"]
);

const ASYNC_STORAGE_LLD_CONTENT = buildLldLessonChaptersAndActivities(
  "lesson-ds-async-storage-lld",
  ["lld-message-broker", "lld-database"]
);

const PATH_DISTRIBUTED_SYSTEMS: LearningPath = {
  id: "path-distributed-systems",
  order: 1,
  slug: "distributed-systems-fundamentals",
  title: "Distributed Systems Fundamentals",
  subtitle:
    "Trace requests end-to-end across 3D topologies, failure simulations, and component-level LLD internals.",
  description:
    "ArchVerse's flagship path connecting HLD request lifecycles, deterministic failure experiments, and internal LLD mechanics across every core distributed tier.",
  domain: "distributed-systems",
  difficulty: "foundational",
  status: "published",
  estimatedMinutes: 155,
  learningOutcomes: [
    "Trace every synchronous and asynchronous hop in a distributed HTTP request.",
    "Diagnose latency spikes, cache failures, traffic bursts, and node crashes in simulation.",
    "Inspect internal LLD architecture of gateways, load balancers, services, caches, brokers, workers, and databases.",
  ],
  prerequisitePathIds: [],
  courses: [
    {
      id: "course-ds-request-lifecycle",
      pathId: "path-distributed-systems",
      order: 1,
      title: "End-to-End Request Lifecycle & Simulation",
      subtitle: "From browser intent to persistence, async offload, and response return.",
      description:
        "Combines the interactive 11-chapter 3D request journey with 5 deterministic failure experiments and a synthesis review.",
      domain: "distributed-systems",
      difficulty: "foundational",
      status: "published",
      estimatedMinutes: 75,
      prerequisiteCourseIds: [],
      modules: [
        {
          id: "mod-ds-request-journey",
          courseId: "course-ds-request-lifecycle",
          pathId: "path-distributed-systems",
          order: 1,
          title: "Interactive Request Journey & Experiments",
          description:
            "Follow all 11 chapters of the distributed request path and test 5 real-world simulation scenarios.",
          estimatedMinutes: 55,
          assessmentIds: [],
          lessons: [
            {
              id: "lesson-ds-request-journey",
              moduleId: "mod-ds-request-journey",
              courseId: "course-ds-request-lifecycle",
              pathId: "path-distributed-systems",
              order: 1,
              title: REQUEST_JOURNEY_LESSON.title,
              subtitle: REQUEST_JOURNEY_LESSON.subtitle,
              description: REQUEST_JOURNEY_LESSON.description,
              domain: REQUEST_JOURNEY_LESSON.domain,
              difficulty: "foundational",
              status: "published",
              estimatedMinutes: 55,
              learningObjectives: REQUEST_JOURNEY_LESSON.learningObjectives,
              prerequisiteLessonIds: [],
              phase5LessonId: REQUEST_JOURNEY_LESSON.id,
              lldBlueprintIds: [],
              scenarioPresetIds: REQUEST_JOURNEY_LESSON.experiments.map(
                (exp) => exp.scenarioId
              ),
              chapterRefs: REQUEST_JOURNEY_CHAPTER_REFS,
              activities: REQUEST_JOURNEY_ACTIVITIES,
              assessmentIds: PHASE5_ASSESSMENT_SUMMARIES.map((a) => a.id),
              completionThreshold: {
                minChaptersCompleted:
                  REQUEST_JOURNEY_LESSON.completionCondition
                    .minimumChaptersCompleted,
              },
            },
          ],
        },
        {
          id: "mod-ds-lifecycle-synthesis",
          courseId: "course-ds-request-lifecycle",
          pathId: "path-distributed-systems",
          order: 2,
          title: "Lifecycle Synthesis & Failure Attribution",
          description:
            "Synthesize synchronous vs asynchronous execution paths and validate failure attribution with a module assessment.",
          estimatedMinutes: 20,
          assessmentIds: ["assess-ds-request-lifecycle-synthesis"],
          lessons: [
            {
              id: "lesson-ds-lifecycle-synthesis",
              moduleId: "mod-ds-lifecycle-synthesis",
              courseId: "course-ds-request-lifecycle",
              pathId: "path-distributed-systems",
              order: 1,
              title: "Synchronous Core vs Asynchronous Edge Synthesis",
              subtitle:
                "Compare critical-path hops against background pipelines and pass the lifecycle synthesis check.",
              description:
                "Consolidates insights from all 5 simulation experiments and checks your ability to attribute tail latency and blast radius.",
              domain: "distributed-systems",
              difficulty: "foundational",
              status: "published",
              estimatedMinutes: 20,
              learningObjectives: [
                "Separate client-blocking synchronous hops from asynchronous queue pipelines.",
                "Predict p95 latency and drop behavior under cache outages and slow databases.",
              ],
              prerequisiteLessonIds: ["lesson-ds-request-journey"],
              lldBlueprintIds: [],
              scenarioPresetIds: ["slow-database", "cache-failure", "node-crash"],
              chapterRefs: [
                {
                  id: "ch-ds-sync-vs-async-review",
                  order: 1,
                  title: "Critical Path vs Background Queues",
                  summary:
                    "Review why keeping the synchronous core small protects tail latency.",
                  estimatedMinutes: 8,
                },
                {
                  id: "ch-ds-failure-attribution-review",
                  order: 2,
                  title: "Failure Isolation & Synthesis Assessment",
                  summary:
                    "Verify system-wide bottleneck diagnosis across simulation presets.",
                  assessmentId: "assess-ds-request-lifecycle-synthesis",
                  estimatedMinutes: 12,
                },
              ],
              activities: [
                {
                  id: "act-ds-synth-reading",
                  kind: "concept-reading",
                  title: "Critical-Path Latency Budgeting",
                  description:
                    "Analyze how additive synchronous hops compound tail latency compared to queue-decoupled work.",
                  estimatedMinutes: 8,
                  conceptNotes: [
                    "Every synchronous hop adds network serialization, queueing, and processing time to p95 latency.",
                    "Offloading non-blocking side effects to a message broker bounds response time.",
                  ],
                },
                {
                  id: "act-ds-synth-experiment",
                  kind: "simulation-experiment",
                  title: "Slow Database Impact Verification",
                  description:
                    "Compare database-slowdown latency propagation against nominal baseline metrics.",
                  estimatedMinutes: 5,
                  phase5LessonId: REQUEST_JOURNEY_LESSON.id,
                  scenarioPresetId: "slow-database",
                },
                {
                  id: "act-ds-synth-assessment",
                  kind: "assessment",
                  title: "Request Lifecycle Synthesis Assessment",
                  description:
                    "Multi-format assessment verifying mastery of the request journey.",
                  estimatedMinutes: 7,
                  assessmentId: "assess-ds-request-lifecycle-synthesis",
                },
              ],
              assessmentIds: ["assess-ds-request-lifecycle-synthesis"],
              completionThreshold: {
                minChaptersCompleted: 2,
                requiredAssessmentIds: [
                  "assess-ds-request-lifecycle-synthesis",
                ],
              },
            },
          ],
        },
      ],
    },
    {
      id: "course-ds-lld-internals",
      pathId: "path-distributed-systems",
      order: 2,
      title: "Distributed Infrastructure LLD Internals",
      subtitle:
        "Zoom inside all 7 core infrastructure nodes plus nested router internals.",
      description:
        "Explores every Phase 6 LLD blueprint in interactive 3D detail, pairing internal component/stage walkthroughs with adapted concept checks.",
      domain: "lld",
      difficulty: "intermediate",
      status: "published",
      estimatedMinutes: 80,
      prerequisiteCourseIds: [],
      modules: [
        {
          id: "mod-ds-edge-routing-lld",
          courseId: "course-ds-lld-internals",
          pathId: "path-distributed-systems",
          order: 1,
          title: "Edge Gateway, Routing & Load Balancing LLD",
          description:
            "Inspect API Gateway pipelines, nested Request Router internals, and Load Balancer selection strategies.",
          estimatedMinutes: 30,
          assessmentIds: [],
          lessons: [
            {
              id: "lesson-ds-edge-gateway-lld",
              moduleId: "mod-ds-edge-routing-lld",
              courseId: "course-ds-lld-internals",
              pathId: "path-distributed-systems",
              order: 1,
              title: "Edge Ingress, Request Routing & Load Balancing Internals",
              subtitle:
                "Explore API Gateway, nested Request Router Internals, and Load Balancer LLD blueprints.",
              description:
                "Dissects ingress parsing, auth filters, rate limiters, circuit breakers, route precedence tries, and health-aware load balancing.",
              domain: "lld",
              difficulty: "intermediate",
              status: "published",
              estimatedMinutes: 30,
              learningObjectives: [
                "Trace an HTTP request through API Gateway ingress stages and circuit-breaker checks.",
                "Drill into the nested Request Router Internals blueprint to understand route precedence.",
                "Compare Round-Robin, Weighted, and Least-Connections load balancing strategies.",
              ],
              prerequisiteLessonIds: [],
              lldBlueprintIds: [
                "lld-api-gateway",
                "lld-request-router-internals",
                "lld-load-balancer",
              ],
              scenarioPresetIds: ["nominal", "traffic-spike"],
              chapterRefs: EDGE_GATEWAY_LLD_CONTENT.chapterRefs,
              activities: EDGE_GATEWAY_LLD_CONTENT.activities,
              assessmentIds: EDGE_GATEWAY_LLD_CONTENT.assessmentIds,
              completionThreshold: {
                minChaptersCompleted: 3,
              },
            },
          ],
        },
        {
          id: "mod-ds-compute-cache-lld",
          courseId: "course-ds-lld-internals",
          pathId: "path-distributed-systems",
          order: 2,
          title: "Compute, Caching & Worker Pool LLD",
          description:
            "Inspect Microservice layers, Cache Cluster hash-partitioning/eviction, and Worker Pool backpressure.",
          estimatedMinutes: 30,
          assessmentIds: [],
          lessons: [
            {
              id: "lesson-ds-compute-cache-lld",
              moduleId: "mod-ds-compute-cache-lld",
              courseId: "course-ds-lld-internals",
              pathId: "path-distributed-systems",
              order: 1,
              title: "Microservices, Cache Clusters & Worker Pools Internals",
              subtitle:
                "Explore Microservice, Cache Cluster, and Worker Pool LLD blueprints.",
              description:
                "Examines service layer isolation, cache-aside hit/miss routing, LRU/LFU eviction, and bounded worker pool execution.",
              domain: "lld",
              difficulty: "intermediate",
              status: "published",
              estimatedMinutes: 30,
              learningObjectives: [
                "Separate controller, domain service, repository interface, and adapter boundaries.",
                "Trace cache-aside hit, miss, TTL expiration, and consistent hash partitioning.",
                "Understand worker pool concurrency caps, backpressure, and ack ordering.",
              ],
              prerequisiteLessonIds: [],
              lldBlueprintIds: [
                "lld-microservice",
                "lld-cache-cluster",
                "lld-worker-pool",
              ],
              scenarioPresetIds: ["nominal", "cache-failure"],
              chapterRefs: COMPUTE_CACHE_LLD_CONTENT.chapterRefs,
              activities: COMPUTE_CACHE_LLD_CONTENT.activities,
              assessmentIds: COMPUTE_CACHE_LLD_CONTENT.assessmentIds,
              completionThreshold: {
                minChaptersCompleted: 3,
              },
            },
          ],
        },
        {
          id: "mod-ds-async-storage-lld",
          courseId: "course-ds-lld-internals",
          pathId: "path-distributed-systems",
          order: 3,
          title: "Messaging & Database Engine LLD",
          description:
            "Inspect Message Broker partitions/DLQs and Relational Database query planning, WAL, and buffer pools.",
          estimatedMinutes: 20,
          assessmentIds: [],
          lessons: [
            {
              id: "lesson-ds-async-storage-lld",
              moduleId: "mod-ds-async-storage-lld",
              courseId: "course-ds-lld-internals",
              pathId: "path-distributed-systems",
              order: 1,
              title: "Message Brokers & Relational Database Internals",
              subtitle:
                "Explore Message Broker and Database LLD blueprints.",
              description:
                "Explores partitioned commit logs, consumer offset tracking, dead-letter queues, query planners, write-ahead logs, and buffer pools.",
              domain: "lld",
              difficulty: "intermediate",
              status: "published",
              estimatedMinutes: 20,
              learningObjectives: [
                "Explain how broker partitions, consumer offsets, and DLQs provide durable async delivery.",
                "Trace SQL query execution across parser, planner/optimizer, buffer pool, and WAL.",
              ],
              prerequisiteLessonIds: [],
              lldBlueprintIds: ["lld-message-broker", "lld-database"],
              scenarioPresetIds: ["nominal", "slow-database"],
              chapterRefs: ASYNC_STORAGE_LLD_CONTENT.chapterRefs,
              activities: ASYNC_STORAGE_LLD_CONTENT.activities,
              assessmentIds: ASYNC_STORAGE_LLD_CONTENT.assessmentIds,
              completionThreshold: {
                minChaptersCompleted: 2,
              },
            },
          ],
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Path 2: System Design Fundamentals
// ---------------------------------------------------------------------------

const PATH_SYSTEM_DESIGN_FUNDAMENTALS: LearningPath = {
  id: "path-system-design-fundamentals",
  order: 2,
  slug: "system-design-fundamentals",
  title: "System Design Fundamentals",
  subtitle:
    "Master capacity estimation, SLA math, data modeling, and read/write scaling tradeoffs.",
  description:
    "Builds the analytical toolkit behind high-level architecture decisions: back-of-the-envelope sizing, consistency models, and storage partitioning.",
  domain: "hld",
  difficulty: "foundational",
  status: "published",
  estimatedMinutes: 45,
  learningOutcomes: [
    "Translate availability targets (99.9% vs 99.99%) into concrete downtime budgets.",
    "Select appropriate read scaling and data partitioning strategies.",
  ],
  prerequisitePathIds: [],
  courses: [
    {
      id: "course-sdf-core",
      pathId: "path-system-design-fundamentals",
      order: 1,
      title: "Architecture Sizing & Data Foundations",
      subtitle: "SLOs, throughput math, replication, and partitioning.",
      description:
        "Structured lessons introducing core high-level design trade-offs.",
      domain: "hld",
      difficulty: "foundational",
      status: "published",
      estimatedMinutes: 45,
      prerequisiteCourseIds: [],
      modules: [
        {
          id: "mod-sdf-foundations",
          courseId: "course-sdf-core",
          pathId: "path-system-design-fundamentals",
          order: 1,
          title: "Capacity, SLAs & Storage Scaling",
          description:
            "Estimate QPS/storage budgets and scale relational/non-relational tiers.",
          estimatedMinutes: 45,
          assessmentIds: ["assess-sdf-fundamentals-check"],
          lessons: [
            {
              id: "lesson-sdf-requirements-slas",
              moduleId: "mod-sdf-foundations",
              courseId: "course-sdf-core",
              pathId: "path-system-design-fundamentals",
              order: 1,
              title: "Capacity Estimation, SLIs & Availability Budgets",
              subtitle:
                "Convert product requirements into QPS, bandwidth, and error budgets.",
              description:
                "Learn systematic back-of-the-envelope sizing for throughput, peak-to-average ratios, and availability nines.",
              domain: "hld",
              difficulty: "foundational",
              status: "published",
              estimatedMinutes: 20,
              learningObjectives: [
                "Compute average and peak QPS from daily active users.",
                "Distinguish SLIs, SLOs, and contractual SLAs.",
              ],
              prerequisiteLessonIds: [],
              lldBlueprintIds: [],
              scenarioPresetIds: ["nominal"],
              chapterRefs: [
                {
                  id: "ch-sdf-qps-sizing",
                  order: 1,
                  title: "QPS & Storage Sizing",
                  summary:
                    "Estimate read/write throughput and storage growth over 5 years.",
                  estimatedMinutes: 10,
                },
                {
                  id: "ch-sdf-sla-budgets",
                  order: 2,
                  title: "Availability Nines & Error Budgets",
                  summary:
                    "Quantify allowable downtime for 99.9% vs 99.99% targets.",
                  estimatedMinutes: 10,
                },
              ],
              activities: [
                {
                  id: "act-sdf-sizing-reading",
                  kind: "concept-reading",
                  title: "Back-of-the-Envelope Estimation Guide",
                  description:
                    "Walk through DAU-to-QPS conversions and tail-latency budgeting.",
                  estimatedMinutes: 20,
                  conceptNotes: [
                    "100k seconds/day (~86,400) provides a fast mental divisor for daily request volumes.",
                    "Always size compute and pools for peak load (3x-5x average), not daily mean.",
                  ],
                },
              ],
              assessmentIds: [],
              completionThreshold: { minChaptersCompleted: 2 },
            },
            {
              id: "lesson-sdf-storage-partitioning",
              moduleId: "mod-sdf-foundations",
              courseId: "course-sdf-core",
              pathId: "path-system-design-fundamentals",
              order: 2,
              title: "Read Replicas, Caching & Partitioning Strategies",
              subtitle:
                "Scale data access safely as read and write volumes grow.",
              description:
                "Covers primary-replica replication lag, cache-aside patterns, and consistent hashing.",
              domain: "hld",
              difficulty: "foundational",
              status: "published",
              estimatedMinutes: 25,
              learningObjectives: [
                "Choose between read replicas and caching layers for read-heavy workloads.",
                "Identify hot-key risks under hash vs range partitioning.",
              ],
              prerequisiteLessonIds: ["lesson-sdf-requirements-slas"],
              lldBlueprintIds: ["lld-database", "lld-cache-cluster"],
              scenarioPresetIds: ["cache-failure"],
              chapterRefs: [
                {
                  id: "ch-sdf-read-scaling",
                  order: 1,
                  title: "Replication & Caching",
                  summary:
                    "Offload read pressure while managing stale-read windows.",
                  lldBlueprintId: "lld-cache-cluster",
                  estimatedMinutes: 12,
                },
                {
                  id: "ch-sdf-partitioning",
                  order: 2,
                  title: "Sharding & Key Distribution",
                  summary:
                    "Partition datasets across nodes without creating hot shards.",
                  lldBlueprintId: "lld-database",
                  assessmentId: "assess-sdf-fundamentals-check",
                  estimatedMinutes: 13,
                },
              ],
              activities: [
                {
                  id: "act-sdf-db-explore",
                  kind: "lld-exploration",
                  title: "Inspect Database Replication & Buffer Internals",
                  description:
                    "Explore how database internals handle WAL writes and read replicas.",
                  estimatedMinutes: 12,
                  lldBlueprintId: "lld-database",
                },
                {
                  id: "act-sdf-check",
                  kind: "assessment",
                  title: "System Design Fundamentals Check",
                  description:
                    "Verify SLA math and read-scaling trade-offs.",
                  estimatedMinutes: 13,
                  assessmentId: "assess-sdf-fundamentals-check",
                },
              ],
              assessmentIds: ["assess-sdf-fundamentals-check"],
              completionThreshold: {
                minChaptersCompleted: 2,
                requiredAssessmentIds: ["assess-sdf-fundamentals-check"],
              },
            },
          ],
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Path 3: Backend & Microservices Architecture
// ---------------------------------------------------------------------------

const PATH_BACKEND_MICROSERVICES: LearningPath = {
  id: "path-backend-microservices",
  order: 3,
  slug: "backend-microservices-architecture",
  title: "Backend & Microservices Architecture",
  subtitle:
    "Design clean service boundaries, hexagonal adapters, and gateway API contracts.",
  description:
    "Focuses on low-level service structure, bounded contexts, contract governance at the API Gateway, and synchronous vs event-driven service integration.",
  domain: "lld",
  difficulty: "intermediate",
  status: "published",
  estimatedMinutes: 40,
  learningOutcomes: [
    "Structure microservices with clean separation between domain rules and infrastructure adapters.",
    "Enforce ingress policies and backward-compatible API contracts at the gateway.",
  ],
  prerequisitePathIds: [],
  courses: [
    {
      id: "course-bm-service-design",
      pathId: "path-backend-microservices",
      order: 1,
      title: "Service Boundaries & API Contracts",
      subtitle: "Layered internals and edge contract governance.",
      description:
        "Applies Phase 6 microservice and API gateway blueprints to service boundary design.",
      domain: "lld",
      difficulty: "intermediate",
      status: "published",
      estimatedMinutes: 40,
      prerequisiteCourseIds: [],
      modules: [
        {
          id: "mod-bm-contracts-boundaries",
          courseId: "course-bm-service-design",
          pathId: "path-backend-microservices",
          order: 1,
          title: "Hexagonal Services & Gateway Policies",
          description:
            "Build resilient backend services with explicit internal interfaces.",
          estimatedMinutes: 40,
          assessmentIds: ["assess-bm-service-boundaries"],
          lessons: [
            {
              id: "lesson-bm-hexagonal-service",
              moduleId: "mod-bm-contracts-boundaries",
              courseId: "course-bm-service-design",
              pathId: "path-backend-microservices",
              order: 1,
              title: "Layered Microservice & Repository Isolation",
              subtitle:
                "Keep domain logic decoupled from database and cache adapters.",
              description:
                "Examines controllers, validators, application services, domain models, and repository interfaces in the Microservice LLD.",
              domain: "lld",
              difficulty: "intermediate",
              status: "published",
              estimatedMinutes: 20,
              learningObjectives: [
                "Trace inbound requests across controller, validator, service, and domain layers.",
                "Invert persistence dependencies through repository interfaces.",
              ],
              prerequisiteLessonIds: [],
              lldBlueprintIds: ["lld-microservice"],
              scenarioPresetIds: ["nominal"],
              chapterRefs: [
                {
                  id: "ch-bm-service-layers",
                  order: 1,
                  title: "Controller to Domain Pipeline",
                  summary:
                    "Separate transport mapping from pure business logic.",
                  lldBlueprintId: "lld-microservice",
                  estimatedMinutes: 20,
                },
              ],
              activities: [
                {
                  id: "act-bm-ms-explore",
                  kind: "lld-exploration",
                  title: "Microservice Internals Walkthrough",
                  description:
                    "Inspect the Microservice LLD blueprint and stage transitions.",
                  estimatedMinutes: 20,
                  lldBlueprintId: "lld-microservice",
                },
              ],
              assessmentIds: [],
              completionThreshold: { minChaptersCompleted: 1 },
            },
            {
              id: "lesson-bm-gateway-contracts",
              moduleId: "mod-bm-contracts-boundaries",
              courseId: "course-bm-service-design",
              pathId: "path-backend-microservices",
              order: 2,
              title: "API Gateway Contracts & Cross-Cutting Policies",
              subtitle:
                "Centralize authentication, rate limiting, and routing rules cleanly.",
              description:
                "Studies how an API Gateway protects downstream microservices from malformed traffic and noisy neighbors.",
              domain: "lld",
              difficulty: "intermediate",
              status: "published",
              estimatedMinutes: 20,
              learningObjectives: [
                "Place authentication, authorization, and rate limiting at the ingress edge.",
                "Isolate internal service refactors behind stable gateway routes.",
              ],
              prerequisiteLessonIds: ["lesson-bm-hexagonal-service"],
              lldBlueprintIds: ["lld-api-gateway"],
              scenarioPresetIds: ["traffic-spike"],
              chapterRefs: [
                {
                  id: "ch-bm-gateway-edge",
                  order: 1,
                  title: "Ingress Safeguards & Routing",
                  summary:
                    "Coordinate parsing, policy filters, and upstream pooling.",
                  lldBlueprintId: "lld-api-gateway",
                  assessmentId: "assess-bm-service-boundaries",
                  estimatedMinutes: 20,
                },
              ],
              activities: [
                {
                  id: "act-bm-gw-explore",
                  kind: "lld-exploration",
                  title: "API Gateway Internals Walkthrough",
                  description:
                    "Inspect gateway filters, limiters, and breaker stages.",
                  estimatedMinutes: 12,
                  lldBlueprintId: "lld-api-gateway",
                },
                {
                  id: "act-bm-check",
                  kind: "assessment",
                  title: "Service Boundaries Assessment",
                  description:
                    "Check your grasp of service layering and ingress policies.",
                  estimatedMinutes: 8,
                  assessmentId: "assess-bm-service-boundaries",
                },
              ],
              assessmentIds: ["assess-bm-service-boundaries"],
              completionThreshold: {
                minChaptersCompleted: 1,
                requiredAssessmentIds: ["assess-bm-service-boundaries"],
              },
            },
          ],
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Path 4: Scalability, Caching & Reliability Engineering
// ---------------------------------------------------------------------------

const PATH_SCALABILITY_RELIABILITY: LearningPath = {
  id: "path-scalability-reliability",
  order: 4,
  slug: "scalability-reliability-engineering",
  title: "Scalability, Caching & Reliability Engineering",
  subtitle:
    "Prevent cascading failures with backpressure, circuit breakers, caching, and graceful degradation.",
  description:
    "Combines simulation stress presets with load balancer and cache cluster internals to teach resilient traffic management.",
  domain: "scalability-reliability",
  difficulty: "intermediate",
  status: "published",
  estimatedMinutes: 45,
  learningOutcomes: [
    "Design cache-aside and load-balancing tiers that absorb traffic spikes.",
    "Apply bounded timeouts, connection pools, and circuit breakers to stop failure amplification.",
  ],
  prerequisitePathIds: [],
  courses: [
    {
      id: "course-sr-resilience",
      pathId: "path-scalability-reliability",
      order: 1,
      title: "High-Throughput Scaling & Fault Isolation",
      subtitle: "Caching, load shedding, and failure recovery.",
      description:
        "Analyzes system behavior under bursts, cache failures, and slow dependencies.",
      domain: "scalability-reliability",
      difficulty: "intermediate",
      status: "published",
      estimatedMinutes: 45,
      prerequisiteCourseIds: [],
      modules: [
        {
          id: "mod-sr-traffic-failure",
          courseId: "course-sr-resilience",
          pathId: "path-scalability-reliability",
          order: 1,
          title: "Traffic Spikes & Cascading Failure Defense",
          description:
            "Use simulation experiments and LLD blueprints to eliminate single points of saturation.",
          estimatedMinutes: 45,
          assessmentIds: ["assess-sr-resilience-check"],
          lessons: [
            {
              id: "lesson-sr-caching-backpressure",
              moduleId: "mod-sr-traffic-failure",
              courseId: "course-sr-resilience",
              pathId: "path-scalability-reliability",
              order: 1,
              title: "Caching Tiers & Load Distribution Under Burst",
              subtitle:
                "Balance backend pools and protect caches from hot-key stampedes.",
              description:
                "Pairs the traffic-spike and cache-failure scenarios with Load Balancer and Cache Cluster LLD blueprints.",
              domain: "scalability-reliability",
              difficulty: "intermediate",
              status: "published",
              estimatedMinutes: 20,
              learningObjectives: [
                "Use least-connections balancing when request processing times vary.",
                "Mitigate cache stampedes with TTL jitter and bounded fallback.",
              ],
              prerequisiteLessonIds: [],
              lldBlueprintIds: ["lld-load-balancer", "lld-cache-cluster"],
              scenarioPresetIds: ["traffic-spike", "cache-failure"],
              chapterRefs: [
                {
                  id: "ch-sr-lb-burst",
                  order: 1,
                  title: "Adaptive Load Balancing",
                  summary:
                    "Route around saturated backends using active health checks.",
                  lldBlueprintId: "lld-load-balancer",
                  estimatedMinutes: 10,
                },
                {
                  id: "ch-sr-cache-burst",
                  order: 2,
                  title: "Cache Resilience",
                  summary:
                    "Manage eviction and miss bursts without overwhelming databases.",
                  lldBlueprintId: "lld-cache-cluster",
                  estimatedMinutes: 10,
                },
              ],
              activities: [
                {
                  id: "act-sr-spike-exp",
                  kind: "simulation-experiment",
                  title: "Traffic Spike Stress Observation",
                  description:
                    "Observe queue depth and throughput dynamics during a sudden burst.",
                  estimatedMinutes: 10,
                  phase5LessonId: REQUEST_JOURNEY_LESSON.id,
                  scenarioPresetId: "traffic-spike",
                },
                {
                  id: "act-sr-cache-exp",
                  kind: "simulation-experiment",
                  title: "Cache Outage Blast-Radius Observation",
                  description:
                    "Inspect database query load when cache hit ratio drops to zero.",
                  estimatedMinutes: 10,
                  phase5LessonId: REQUEST_JOURNEY_LESSON.id,
                  scenarioPresetId: "cache-failure",
                },
              ],
              assessmentIds: [],
              completionThreshold: { minChaptersCompleted: 2 },
            },
            {
              id: "lesson-sr-fault-isolation",
              moduleId: "mod-sr-traffic-failure",
              courseId: "course-sr-resilience",
              pathId: "path-scalability-reliability",
              order: 2,
              title: "Timeouts, Circuit Breakers & Node Recovery",
              subtitle:
                "Contain slow-dependency and node-crash blast radius automatically.",
              description:
                "Analyzes timeout budgets, pool isolation, and automatic recovery using slow-database and node-crash scenarios.",
              domain: "scalability-reliability",
              difficulty: "intermediate",
              status: "published",
              estimatedMinutes: 25,
              learningObjectives: [
                "Prevent retry storms with exponential backoff and open circuits.",
                "Verify automatic node recovery in deterministic simulation.",
              ],
              prerequisiteLessonIds: ["lesson-sr-caching-backpressure"],
              lldBlueprintIds: [],
              scenarioPresetIds: ["slow-database", "node-crash"],
              chapterRefs: [
                {
                  id: "ch-sr-isolation",
                  order: 1,
                  title: "Blast-Radius Containment",
                  summary:
                    "Cap connection pools and fail fast when dependencies degrade.",
                  assessmentId: "assess-sr-resilience-check",
                  estimatedMinutes: 25,
                },
              ],
              activities: [
                {
                  id: "act-sr-node-crash-exp",
                  kind: "simulation-experiment",
                  title: "Node Crash & Recovery Observation",
                  description:
                    "Watch load balancer isolation and recovery over the 24s timeline.",
                  estimatedMinutes: 12,
                  phase5LessonId: REQUEST_JOURNEY_LESSON.id,
                  scenarioPresetId: "node-crash",
                },
                {
                  id: "act-sr-check",
                  kind: "assessment",
                  title: "Reliability & Fault Isolation Check",
                  description:
                    "Verify mastery of timeouts, circuit breakers, and pool caps.",
                  estimatedMinutes: 13,
                  assessmentId: "assess-sr-resilience-check",
                },
              ],
              assessmentIds: ["assess-sr-resilience-check"],
              completionThreshold: {
                minChaptersCompleted: 1,
                requiredAssessmentIds: ["assess-sr-resilience-check"],
              },
            },
          ],
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Path 5: Advanced Real-World Systems (Locked behind Path 1)
// ---------------------------------------------------------------------------

const PATH_ADVANCED_SYSTEM_DESIGN: LearningPath = {
  id: "path-advanced-system-design",
  order: 5,
  slug: "advanced-real-world-systems",
  title: "Advanced Real-World Systems",
  subtitle:
    "Architect multi-region active-active topologies and high-throughput partitioned event platforms.",
  description:
    "Advanced capstone track requiring Distributed Systems Fundamentals. Synthesizes global traffic routing, geo-replication physics, and ordered event streaming at scale.",
  domain: "real-world-systems",
  difficulty: "advanced",
  status: "published",
  estimatedMinutes: 50,
  learningOutcomes: [
    "Design multi-region routing and replication architectures aware of cross-ocean latency.",
    "Scale ordered event pipelines via key-based broker partitioning and worker pools.",
  ],
  prerequisitePathIds: ["path-distributed-systems"],
  courses: [
    {
      id: "course-adv-global-systems",
      pathId: "path-advanced-system-design",
      order: 1,
      title: "Global Multi-Region & Event-Driven Architectures",
      subtitle: "Geo-distributed consistency and partitioned streaming.",
      description:
        "Capstone course synthesizing distributed infrastructure internals at global scale.",
      domain: "real-world-systems",
      difficulty: "advanced",
      status: "published",
      estimatedMinutes: 50,
      prerequisiteCourseIds: [],
      modules: [
        {
          id: "mod-adv-multi-region",
          courseId: "course-adv-global-systems",
          pathId: "path-advanced-system-design",
          order: 1,
          title: "Multi-Region Routing & Partitioned Streaming",
          description:
            "Balance consistency, latency, and throughput in planetary-scale platforms.",
          estimatedMinutes: 50,
          assessmentIds: ["assess-adv-architecture-review"],
          lessons: [
            {
              id: "lesson-adv-multi-region-routing",
              moduleId: "mod-adv-multi-region",
              courseId: "course-adv-global-systems",
              pathId: "path-advanced-system-design",
              order: 1,
              title: "Multi-Region Traffic Steering & Geo-Replication",
              subtitle:
                "Trade off local read latency against global write consensus.",
              description:
                "Evaluates active-passive vs active-active multi-region deployment models.",
              domain: "real-world-systems",
              difficulty: "advanced",
              status: "published",
              estimatedMinutes: 25,
              learningObjectives: [
                "Quantify speed-of-light RTT penalties in cross-region consensus.",
                "Design regional failover runbooks without split-brain writes.",
              ],
              prerequisiteLessonIds: [],
              lldBlueprintIds: ["lld-load-balancer", "lld-database"],
              scenarioPresetIds: ["node-crash"],
              chapterRefs: [
                {
                  id: "ch-adv-geo-routing",
                  order: 1,
                  title: "Global Anycast & Regional Pools",
                  summary:
                    "Steer users to healthy regional clusters with bounded failover.",
                  lldBlueprintId: "lld-load-balancer",
                  estimatedMinutes: 25,
                },
              ],
              activities: [
                {
                  id: "act-adv-geo-reading",
                  kind: "concept-reading",
                  title: "Cross-Region Latency & Consensus Physics",
                  description:
                    "Analyze regional quorum placement and read-local write-home tradeoffs.",
                  estimatedMinutes: 25,
                  conceptNotes: [
                    "Cross-continental RTTs (~70-150ms) dominate synchronous quorum writes.",
                    "Partitioning user home-regions enables local writes with async global replication.",
                  ],
                },
              ],
              assessmentIds: [],
              completionThreshold: { minChaptersCompleted: 1 },
            },
            {
              id: "lesson-adv-event-driven-platforms",
              moduleId: "mod-adv-multi-region",
              courseId: "course-adv-global-systems",
              pathId: "path-advanced-system-design",
              order: 2,
              title: "Partitioned Event Streaming & Idempotent Consumers",
              subtitle:
                "Scale ordered event processing with partitioned logs and bounded workers.",
              description:
                "Combines message broker partitioning with worker pool ack ordering for high-throughput event pipelines.",
              domain: "real-world-systems",
              difficulty: "advanced",
              status: "published",
              estimatedMinutes: 25,
              learningObjectives: [
                "Choose partition keys to guarantee entity ordering without hotspots.",
                "Pair at-least-once broker delivery with idempotent consumer handlers.",
              ],
              prerequisiteLessonIds: ["lesson-adv-multi-region-routing"],
              lldBlueprintIds: ["lld-message-broker", "lld-worker-pool"],
              scenarioPresetIds: ["traffic-spike"],
              chapterRefs: [
                {
                  id: "ch-adv-streaming-order",
                  order: 1,
                  title: "Partitioned Logs & Consumer Idempotency",
                  summary:
                    "Preserve per-key order while scaling consumer groups horizontally.",
                  lldBlueprintId: "lld-message-broker",
                  assessmentId: "assess-adv-architecture-review",
                  estimatedMinutes: 25,
                },
              ],
              activities: [
                {
                  id: "act-adv-broker-explore",
                  kind: "lld-exploration",
                  title: "Inspect Partitioned Broker & Worker Mechanics",
                  description:
                    "Review partition logs, offset commits, and DLQ routing.",
                  estimatedMinutes: 15,
                  lldBlueprintId: "lld-message-broker",
                },
                {
                  id: "act-adv-review-assessment",
                  kind: "assessment",
                  title: "Advanced Architecture Capstone Review",
                  description:
                    "Verify multi-region and partitioned streaming mastery.",
                  estimatedMinutes: 10,
                  assessmentId: "assess-adv-architecture-review",
                },
              ],
              assessmentIds: ["assess-adv-architecture-review"],
              completionThreshold: {
                minChaptersCompleted: 1,
                requiredAssessmentIds: ["assess-adv-architecture-review"],
              },
            },
          ],
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Public Curriculum Index (zero answer keys)
// ---------------------------------------------------------------------------

export const LEARNING_PATHS: readonly LearningPath[] = [
  PATH_DISTRIBUTED_SYSTEMS,
  PATH_SYSTEM_DESIGN_FUNDAMENTALS,
  PATH_BACKEND_MICROSERVICES,
  PATH_SCALABILITY_RELIABILITY,
  PATH_ADVANCED_SYSTEM_DESIGN,
];

export const PUBLIC_ASSESSMENT_SUMMARIES: readonly PublicAssessmentSummary[] = [
  ...PHASE5_ASSESSMENT_SUMMARIES,
  ...PHASE6_ASSESSMENT_SUMMARIES,
  ...STANDALONE_ASSESSMENT_SUMMARIES,
];

const PATH_BY_ID = new Map<string, LearningPath>();
const COURSE_BY_ID = new Map<string, CurriculumCourse>();
const MODULE_BY_ID = new Map<string, CurriculumModule>();
const LESSON_BY_ID = new Map<string, CurriculumLessonDefinition>();
const LESSON_BY_PHASE5_ID = new Map<string, CurriculumLessonDefinition>();
const SUMMARY_BY_ID = new Map<string, PublicAssessmentSummary>();

for (const summary of PUBLIC_ASSESSMENT_SUMMARIES) {
  SUMMARY_BY_ID.set(summary.id, summary);
}

for (const path of LEARNING_PATHS) {
  PATH_BY_ID.set(path.id, path);
  for (const course of path.courses) {
    COURSE_BY_ID.set(course.id, course);
    for (const mod of course.modules) {
      MODULE_BY_ID.set(mod.id, mod);
      for (const lesson of mod.lessons) {
        LESSON_BY_ID.set(lesson.id, lesson);
        if (
          lesson.phase5LessonId &&
          !LESSON_BY_PHASE5_ID.has(lesson.phase5LessonId)
        ) {
          LESSON_BY_PHASE5_ID.set(lesson.phase5LessonId, lesson);
        }
      }
    }
  }
}

export function listLearningPaths(): readonly LearningPath[] {
  return LEARNING_PATHS;
}

export function getLearningPath(pathId: string): LearningPath | undefined {
  return PATH_BY_ID.get(pathId);
}

export function getCourse(courseId: string): CurriculumCourse | undefined {
  return COURSE_BY_ID.get(courseId);
}

export function getModule(moduleId: string): CurriculumModule | undefined {
  return MODULE_BY_ID.get(moduleId);
}

export function getCurriculumLesson(
  lessonId: string
): CurriculumLessonDefinition | undefined {
  return LESSON_BY_ID.get(lessonId);
}

export function getCurriculumLessonByPhase5Id(
  phase5LessonId: string
): CurriculumLessonDefinition | undefined {
  return LESSON_BY_PHASE5_ID.get(phase5LessonId);
}

export function getPublicAssessmentSummary(
  assessmentId: string
): PublicAssessmentSummary | undefined {
  return SUMMARY_BY_ID.get(assessmentId);
}

export function listPublicAssessmentSummariesForLesson(
  lessonId: string
): readonly PublicAssessmentSummary[] {
  const lesson = LESSON_BY_ID.get(lessonId);
  if (!lesson) {
    return [];
  }

  const orderedIds = new Set<string>(lesson.assessmentIds);
  for (const chapter of lesson.chapterRefs) {
    if (chapter.assessmentId) {
      orderedIds.add(chapter.assessmentId);
    }
  }
  for (const activity of lesson.activities) {
    if (activity.assessmentId) {
      orderedIds.add(activity.assessmentId);
    }
  }

  const results: PublicAssessmentSummary[] = [];
  for (const id of orderedIds) {
    const summary = SUMMARY_BY_ID.get(id);
    if (summary) {
      results.push(summary);
    }
  }
  return results;
}
