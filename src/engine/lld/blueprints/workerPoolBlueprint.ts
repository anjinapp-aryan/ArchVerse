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
      id: "job-consumer",
      name: "Job Consumer",
      shortLabel: "Consumer",
      role: "consumer",
      visualPrimitiveType: "WorkerPool",
      responsibility:
        "Receives dispatched job envelopes from the queue channel, validates execution leases, and acknowledges receipt only after handoff.",
      whyItExists:
        "Separating consumption from execution decouples transport acknowledgements and lease heartbeats from domain task logic.",
      inputs: ["Queued job message", "Visibility lease token"],
      outputs: ["Leased job envelope", "Acknowledge or nack signal"],
      dependencies: ["Broker or queue channel", "Lease timeout configuration"],
      processingBehavior:
        "Fetches leased messages pushed or pulled from the queue, validates payload framing, and forwards the job envelope to the scheduler.",
      failureConditions: [
        "Broker disconnects while an unacknowledged job is in flight",
        "Message lease expires before worker handoff completes",
      ],
      relatedConcepts: ["Visibility timeout", "Lease renewal", "At-least-once delivery"],
      stageIds: ["poll-lease", "complete-ack"],
    },
    0
  ),
  component(
    {
      id: "queue-poller",
      name: "Queue Poller",
      shortLabel: "Poller",
      role: "listener",
      visualPrimitiveType: "QueueNode",
      responsibility:
        "Pulls batches from upstream queues according to free worker capacity and enforces backpressure when worker slots are full.",
      whyItExists:
        "Capacity-aware polling prevents a worker process from hoarding more leased jobs than its runtime slots can finish before lease expiry.",
      inputs: ["Free worker slot budget", "Upstream queue depth"],
      outputs: ["Poll pull trigger", "Backpressure pause signal"],
      dependencies: ["Worker Registry", "Upstream queue endpoint"],
      processingBehavior:
        "Checks available capacity in the registry before issuing a bounded poll request, backing off with jitter when queues are empty or saturated.",
      failureConditions: [
        "Polling too aggressively exhausts queue leases under spike load",
        "Backoff delay delays recovery when a burst suddenly drains",
      ],
      relatedConcepts: ["Backpressure", "Prefetch bound", "Pull-based dispatch"],
      stageIds: ["poll-lease"],
    },
    1
  ),
  component(
    {
      id: "scheduler",
      name: "Scheduler",
      shortLabel: "Scheduler",
      role: "scheduler",
      visualPrimitiveType: "WorkerPool",
      responsibility:
        "Matches leased jobs against eligible worker instances according to priority, concurrency limits, and affinity constraints.",
      whyItExists:
        "Explicit scheduling keeps high-priority or tenant-isolated work from starving behind slow background jobs.",
      inputs: ["Leased job envelope", "Available worker slots"],
      outputs: ["Worker assignment", "Deferred queue notice"],
      dependencies: ["Worker Registry", "Concurrency and priority policy"],
      processingBehavior:
        "Inspects active slot registrations, enforces per-job concurrency quotas, and assigns the job to an idle worker instance.",
      failureConditions: [
        "Low-priority flood starves urgent work when priority queues are disabled",
        "No healthy workers meet job capability constraints",
      ],
      relatedConcepts: ["Priority scheduling", "Fair queuing", "Concurrency caps"],
      stageIds: ["schedule-assign"],
    },
    2
  ),
  component(
    {
      id: "worker-registry",
      name: "Worker Registry",
      shortLabel: "Registry",
      role: "registry",
      responsibility:
        "Tracks registered worker instances, active slot occupancy, capability tags, and periodic health heartbeats.",
      whyItExists:
        "Without an authoritative view of live workers and free slots, the scheduler and poller cannot avoid overloading busy instances.",
      inputs: ["Worker heartbeat", "Slot acquire and release signals"],
      outputs: ["Free capacity count", "Unhealthy worker eviction notice"],
      dependencies: ["Heartbeat interval", "Worker process lifecycle"],
      processingBehavior:
        "Maintains live state for each worker slot, marks instances idle or busy, and removes instances whose heartbeat deadline lapses.",
      failureConditions: [
        "Stale heartbeat grace period keeps dead workers in circulation",
        "Heartbeat jitter causes healthy busy workers to look dead",
      ],
      relatedConcepts: ["Heartbeat lease", "Slot accounting", "Graceful drain"],
      stageIds: ["poll-lease", "schedule-assign"],
    },
    3
  ),
  component(
    {
      id: "worker-instance",
      name: "Worker Instance",
      shortLabel: "Worker",
      role: "worker",
      visualPrimitiveType: "WorkerPool",
      responsibility:
        "Provides the isolated execution slot or process runtime that runs one assigned job at a time and reports lease heartbeats.",
      whyItExists:
        "Explicit worker slots bound memory and CPU per host so background spikes cannot starve sibling services.",
      inputs: ["Worker assignment", "Cancellation or shutdown signal"],
      outputs: ["Task invocation", "Slot heartbeat"],
      dependencies: ["Worker Registry", "Runtime process limits"],
      processingBehavior:
        "Marks its slot busy, establishes cancellation deadlines, delegates task work to the executor, and releases the slot upon exit.",
      failureConditions: [
        "Out-of-memory kill aborts execution mid-job without reporting completion",
        "Worker receives SIGTERM before finishing in-flight task",
      ],
      relatedConcepts: ["Bulkhead isolation", "Graceful shutdown", "Execution slot"],
      stageIds: ["schedule-assign", "execute-job"],
    },
    4
  ),
  component(
    {
      id: "job-executor",
      name: "Job Executor",
      shortLabel: "Executor",
      role: "engine",
      visualPrimitiveType: "ServiceNode",
      responsibility:
        "Runs the actual background job handler with idempotency safeguards, bounded execution deadlines, and structured result capture.",
      whyItExists:
        "Centralizing deadline enforcement and idempotency checks protects downstream databases when jobs are redelivered after a lease timeout.",
      inputs: ["Assigned job context", "Idempotency store reference"],
      outputs: ["Execution result", "Execution error"],
      dependencies: ["Job handler code", "Idempotency ledger or state store"],
      processingBehavior:
        "Validates idempotency keys, runs handler steps within the configured timeout, and emits either a success result or a typed failure.",
      failureConditions: [
        "Downstream service timeout exceeds job execution deadline",
        "Missing idempotency check repeats side effects on redelivery",
      ],
      relatedConcepts: ["Idempotent consumer", "Deadline propagation", "Poison pill"],
      stageIds: ["execute-job", "retry-backoff"],
    },
    5
  ),
  component(
    {
      id: "retry-manager",
      name: "Retry Manager",
      shortLabel: "Retry Mgr",
      role: "resilience",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Retry attempts, exponential backoff with jitter, and dead-letter escalation thresholds depend on worker framework configuration.",
      responsibility:
        "Classifies transient vs terminal job errors, schedules exponential backoff retries, and routes exhausted jobs to dead-letter storage.",
      whyItExists:
        "Immediate tight-loop retries amplify downstream outages; structured backoff isolates transient faults safely.",
      inputs: ["Execution error", "Attempt counter and policy"],
      outputs: ["Scheduled retry instruction", "Dead-letter escalation"],
      dependencies: ["Backoff & jitter policy", "Dead-letter sink"],
      processingBehavior:
        "Checks whether the failure is retryable and under attempt caps, calculates jittered delay, or routes terminal failures out of the active loop.",
      failureConditions: [
        "Retry storm overwhelms a recovering dependency without jitter",
        "Non-retryable schema error loops until attempts are exhausted",
      ],
      relatedConcepts: ["Exponential backoff", "Jitter", "Dead-letter queue"],
      stageIds: ["retry-backoff"],
    },
    6
  ),
  component(
    {
      id: "completion-handler",
      name: "Completion Handler",
      shortLabel: "Complete",
      role: "handler",
      responsibility:
        "Persists terminal job status, triggers downstream callbacks or completion events, and instructs the consumer to commit the queue ack.",
      whyItExists:
        "Explicit completion guarantees that job status updates and queue acknowledgement happen in a safe, observable sequence.",
      inputs: ["Execution result", "Retry exhaustion outcome"],
      outputs: ["Queue acknowledgement signal", "Job completion event"],
      dependencies: ["Job Consumer", "Job status store"],
      processingBehavior:
        "Records final job outcome metrics, emits completion notifications if configured, and triggers final message acknowledgement.",
      failureConditions: [
        "Ack call fails after side effects succeeded, triggering duplicate delivery",
        "Completion callback timeout delays slot release if not decoupled",
      ],
      relatedConcepts: ["Two-phase ack", "Async notifications", "Observable outcomes"],
      stageIds: ["complete-ack"],
    },
    7
  ),
];

const connections = [
  connection(
    "wp-conn-poller-consumer",
    "queue-poller",
    "job-consumer",
    "control-flow",
    "Bounded poll trigger",
    "Polls the upstream queue only within free worker capacity bounds."
  ),
  connection(
    "wp-conn-consumer-scheduler",
    "job-consumer",
    "scheduler",
    "data-flow",
    "Leased job",
    "Delivers the validated, leased job envelope for slot assignment."
  ),
  connection(
    "wp-conn-registry-poller",
    "worker-registry",
    "queue-poller",
    "dependency",
    "Slot capacity",
    "Provides free slot capacity so the poller avoids over-leasing work."
  ),
  connection(
    "wp-conn-registry-scheduler",
    "worker-registry",
    "scheduler",
    "dependency",
    "Healthy worker list",
    "Supplies available worker instances and heartbeat health state."
  ),
  connection(
    "wp-conn-scheduler-worker",
    "scheduler",
    "worker-instance",
    "control-flow",
    "Assign job slot",
    "Dispatches the job onto an eligible worker instance slot."
  ),
  connection(
    "wp-conn-worker-registry-hb",
    "worker-instance",
    "worker-registry",
    "event-flow",
    "Slot state & heartbeat",
    "Reports busy/idle transitions and liveness heartbeats back to the registry.",
    { routingStyle: "routed" }
  ),
  connection(
    "wp-conn-worker-executor",
    "worker-instance",
    "job-executor",
    "data-flow",
    "Execute handler",
    "Invokes the bounded job handler inside the worker runtime."
  ),
  connection(
    "wp-conn-executor-retry",
    "job-executor",
    "retry-manager",
    "failure-flow",
    "Execution error",
    "Routes failed job runs for retryability classification and backoff calculation.",
    { optional: true }
  ),
  connection(
    "wp-conn-retry-scheduler",
    "retry-manager",
    "scheduler",
    "event-flow",
    "Retry requeue",
    "Schedules retryable jobs back through dispatch after backoff delay.",
    { optional: true, routingStyle: "routed" }
  ),
  connection(
    "wp-conn-executor-completion",
    "job-executor",
    "completion-handler",
    "data-flow",
    "Job outcome",
    "Publishes completed execution results for final status tracking."
  ),
  connection(
    "wp-conn-retry-completion",
    "retry-manager",
    "completion-handler",
    "failure-flow",
    "Terminal failure",
    "Reports dead-lettered failure after retry exhaustion for final ack cleanup.",
    { optional: true }
  ),
  connection(
    "wp-conn-completion-consumer",
    "completion-handler",
    "job-consumer",
    "return-flow",
    "Commit queue ack",
    "Commits final queue acknowledgement so the message is not redelivered.",
    { routingStyle: "routed" }
  ),
];

const stages = [
  stage(
    "poll-lease",
    1,
    "Capacity-Aware Poll & Lease",
    "mandatory",
    ["queue-poller", "worker-registry", "job-consumer"],
    ["wp-conn-registry-poller", "wp-conn-poller-consumer"],
    "Poller verifies free slots in the registry and leases a bounded batch through the job consumer.",
    ["REQUEST_RECEIVED", "QUEUE_UPDATED"],
    [0.08, 0.25]
  ),
  stage(
    "schedule-assign",
    2,
    "Schedule to Healthy Worker Slot",
    "mandatory",
    ["scheduler", "worker-registry", "worker-instance"],
    [
      "wp-conn-consumer-scheduler",
      "wp-conn-registry-scheduler",
      "wp-conn-scheduler-worker",
    ],
    "Scheduler picks an idle healthy worker instance and binds a leased slot.",
    ["REQUEST_FORWARDED"],
    [0.25, 0.45]
  ),
  stage(
    "execute-job",
    3,
    "Idempotent Job Execution",
    "mandatory",
    ["worker-instance", "job-executor"],
    ["wp-conn-worker-registry-hb", "wp-conn-worker-executor"],
    "Worker slot maintains heartbeat while executor invokes idempotent handler logic within its deadline.",
    ["PROCESSING_COMPLETED"],
    [0.45, 0.78]
  ),
  stage(
    "retry-backoff",
    4,
    "Retry Classification & Backoff",
    "failure-path",
    ["job-executor", "retry-manager"],
    [
      "wp-conn-executor-retry",
      "wp-conn-retry-scheduler",
      "wp-conn-retry-completion",
    ],
    "Transient errors trigger jittered backoff requeue; exhausted jobs move to terminal completion cleanup.",
    ["REQUEST_DROPPED", "NODE_FAILURE"],
    [0.05, 0.2]
  ),
  stage(
    "complete-ack",
    5,
    "Finalize Outcome & Acknowledge",
    "mandatory",
    ["completion-handler", "job-consumer"],
    ["wp-conn-executor-completion", "wp-conn-completion-consumer"],
    "Records terminal job outcome and commits queue acknowledgement so the lease closes cleanly.",
    ["PROCESSING_COMPLETED"],
    [0.78, 1]
  ),
];

const dependencies = [
  dependency(
    "wp-dep-poller-registry",
    "queue-poller",
    "worker-registry",
    "runtime",
    "Poller reads free slot counts from the registry to avoid pulling more messages than workers can execute."
  ),
  dependency(
    "wp-dep-scheduler-registry",
    "scheduler",
    "worker-registry",
    "data",
    "Scheduler selects workers solely from live registered instances with active heartbeats."
  ),
  dependency(
    "wp-dep-executor-retry",
    "job-executor",
    "retry-manager",
    "config",
    "Executor error taxonomy determines whether Retry Manager treats failures as retryable or terminal."
  ),
  dependency(
    "wp-dep-completion-consumer",
    "completion-handler",
    "job-consumer",
    "interface",
    "Completion Handler delegates broker ack commit to the consumer after side effects settle."
  ),
];

export const workerPoolBlueprint = {
  id: "lld-worker-pool",
  parentHldComponentIds: ["worker-pool"],
  parentComponentTypeHint: "WorkerPool",
  hierarchyLevel: 1,
  title: "Worker Pool Internals",
  subtitle: "Capacity-bounded polling, scheduling, execution, retry, and ack",
  description:
    "Asynchronous workers pull jobs within slot limits, dispatch work onto isolated worker instances, enforce idempotent execution deadlines, and route failures through jittered retry or completion cleanup.",
  responsibility:
    "Process background jobs reliably with bounded concurrency, liveness heartbeats, safe retries, and ordered queue acknowledgement.",
  conceptualDistinctionNote:
    "This conceptual worker pool fits Sidekiq, Celery, BullMQ, SQS consumers, or Temporal task workers. Specific backoff curves, lease renewals, and worker IPC transports vary by implementation.",
  learningObjectives: [
    "Explain why Queue Poller consults Worker Registry before leasing messages from a queue.",
    "Trace how Worker Instance isolation and Job Executor deadlines protect downstream dependencies.",
    "Distinguish transient retry backoff from terminal dead-letter escalation and final ack commit.",
  ],
  visualLayout: {
    sheetSize: 34,
    tierLabels: [
      tierLabel("Lease & Schedule", [-5.1, 0.2, -5.6]),
      tierLabel("Execute & Finalize", [-5.1, 0.2, -1.8]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "wp-iface-queue",
      name: "Queue Lease Contract",
      kind: "inbound",
      methods: ["pollBatch", "extendLease", "ack", "nack"],
      contractSummary:
        "Pull-based queue interface providing leased jobs and final acknowledgement semantics.",
    },
    {
      id: "wp-iface-handler",
      name: "Job Handler SPI",
      kind: "internal-spi",
      methods: ["execute", "onRetry", "onDeadLetter"],
      contractSummary:
        "Application task contract executed inside isolated worker slots under an explicit deadline.",
    },
  ],
  processingStages: stages,
  dependencies,
  simulationMapping: {
    hldNodeIds: ["worker-pool"],
    supportedScenarios: LESSON_SCENARIOS,
    metricsSourceNote: METRICS_SOURCE_NOTE,
    eventToStageRules: [
      {
        eventType: "REQUEST_RECEIVED",
        stageId: "poll-lease",
        note: "Queued work arriving at the worker pool triggers capacity-aware polling and leasing.",
      },
      {
        eventType: "QUEUE_UPDATED",
        stageId: "poll-lease",
        note: "Queue backlog changes modulate polling rate and backpressure behavior.",
      },
      {
        eventType: "REQUEST_FORWARDED",
        stageId: "schedule-assign",
        note: "Leased work advances to the scheduler and an idle worker instance.",
      },
      {
        eventType: "PROCESSING_COMPLETED",
        stageId: "complete-ack",
        note: "Successful job execution drives completion recording and final acknowledgement.",
      },
      {
        eventType: "REQUEST_DROPPED",
        stageId: "retry-backoff",
        note: "Dropped or failed work projects onto retry backoff and exhaustion escalation.",
      },
      {
        eventType: "NODE_FAILURE",
        stageId: "retry-backoff",
        note: "Worker or downstream failure drives lease recovery and retry routing.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("wp-quiz-backpressure", {
      question:
        "Why does Queue Poller query Worker Registry for free slots before leasing jobs?",
      correctLabel:
        "It prevents one worker from leasing more jobs than it can finish before lease expiry.",
      distractors: [
        "It eliminates the need for the queue broker to persist messages.",
        "It forces every job across the cluster to execute sequentially.",
      ],
      feedbackCorrect:
        "Correct. Prefetching unbounded jobs causes false lease timeouts and duplicate executions.",
      feedbackWrong:
        "Bounded polling ties lease count to actual free worker slots.",
      explanation:
        "When workers hoard leased jobs locally while busy, visibility timeouts expire before execution starts, forcing the broker to redeliver work elsewhere.",
    }),
    quiz("wp-quiz-ack-order", {
      question:
        "When should Completion Handler signal Job Consumer to acknowledge a message?",
      correctLabel:
        "After the job handler completes (or dead-letter handling commits), never before execution finishes.",
      distractors: [
        "Immediately upon receiving the payload from Queue Poller.",
        "Before the Scheduler picks a Worker Instance.",
      ],
      feedbackCorrect:
        "Correct. Late acknowledgement preserves at-least-once recovery if a worker crashes mid-job.",
      feedbackWrong:
        "Acknowledging before execution risks losing the job permanently on a worker crash.",
      explanation:
        "Withholding acknowledgement until execution completes ensures an unexpected worker crash allows another worker to recover the job after lease expiration.",
    }),
  ],
} satisfies LLDBlueprint;
