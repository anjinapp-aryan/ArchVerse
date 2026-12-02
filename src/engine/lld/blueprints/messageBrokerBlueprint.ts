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
      id: "producer-interface",
      name: "Producer Interface",
      shortLabel: "Producer",
      role: "client",
      visualPrimitiveType: "MessageBroker",
      responsibility:
        "Accepts publish calls from producers, applies client authentication and batching, and returns a durable acknowledgement.",
      whyItExists:
        "Producers need one stable contract for publishing that hides topic metadata, partition leadership, and broker internals.",
      inputs: ["Publish request", "Producer credentials"],
      outputs: ["Accepted message batch", "Publish acknowledgement"],
      dependencies: ["Topic metadata", "Producer authentication"],
      processingBehavior:
        "Authenticates the producer, batches messages according to configuration, and forwards each batch toward validation and topic routing.",
      failureConditions: [
        "Producer lacks write permission on the topic",
        "Acknowledgement is lost after the broker already persisted the message",
      ],
      relatedConcepts: ["Producer batching", "Acknowledgements", "Topic authorization"],
      stageIds: ["publish-ingress"],
    },
    0
  ),
  component(
    {
      id: "message-validator",
      name: "Message Validator",
      shortLabel: "Validator",
      role: "validator",
      responsibility:
        "Checks message shape, size, schema compatibility, and required headers before the broker commits the message to a topic.",
      whyItExists:
        "Rejecting malformed messages at ingress keeps poison payloads out of shared logs and protects every consumer group.",
      inputs: ["Produced message", "Schema registry and size limits"],
      outputs: ["Validated message", "Schema violation"],
      dependencies: ["Schema registry", "Message envelope contract"],
      processingBehavior:
        "Validates the envelope and payload against the registered schema, enforces size limits, and rejects or forwards the message.",
      failureConditions: [
        "Schema registry unavailable during validation",
        "A producer bypasses validation with an older client",
      ],
      relatedConcepts: ["Schema registry", "Poison message", "Envelope contract"],
      stageIds: ["publish-ingress"],
    },
    1
  ),
  component(
    {
      id: "topic-router",
      name: "Topic Router",
      shortLabel: "Topic",
      role: "router",
      visualPrimitiveType: "MessageBroker",
      responsibility:
        "Selects the destination topic and resolves its partition metadata from the message's routing key or headers.",
      whyItExists:
        "Topics are the logical publish/subscribe boundary; routing them centrally keeps producers from hard-coding partition leadership.",
      inputs: ["Validated message", "Topic name or routing key"],
      outputs: ["Resolved topic", "Partition metadata"],
      dependencies: ["Topic metadata catalogue", "Routing-key policy"],
      processingBehavior:
        "Resolves the topic, checks that it exists and is writable, and passes candidate partitions to the partition selector.",
      failureConditions: [
        "Topic does not exist or is marked read-only",
        "Routing key maps to no configured topic",
      ],
      relatedConcepts: ["Topic", "Routing key", "Metadata catalogue"],
      stageIds: ["topic-routing"],
    },
    2
  ),
  component(
    {
      id: "partition-selector",
      name: "Partition Selector",
      shortLabel: "Partition",
      role: "strategy",
      classification: "tech-specific-example",
      configuredNote:
        "Kafka-like example: partition choice may hash the key, use a sticky partitioner, or round-robin keyless messages.",
      responsibility:
        "Chooses the partition that will own the message, preserving per-key ordering when a key is present.",
      whyItExists:
        "Partitioning is what enables horizontal scale while still giving consumers a meaningful ordering guarantee.",
      inputs: ["Resolved topic", "Message key and partition metadata"],
      outputs: ["Selected partition", "Ordering guarantee note"],
      dependencies: ["Partition count", "Key hash policy", "Leader metadata"],
      processingBehavior:
        "Hashes the key to a stable partition or distributes keyless messages, then returns the partition leader for append.",
      failureConditions: [
        "Leader metadata is stale after a broker failover",
        "A single hot key overwhelms one partition",
      ],
      relatedConcepts: ["Partition key", "Ordering", "Leader election"],
      stageIds: ["topic-routing", "append-log"],
    },
    3
  ),
  component(
    {
      id: "message-log",
      name: "Message Log",
      shortLabel: "Log",
      role: "log",
      classification: "tech-specific-example",
      configuredNote:
        "Kafka-like example: an append-only, replicated commit log with configurable retention and segment files.",
      responsibility:
        "Appends accepted messages to an ordered, durable partition log and exposes sequential offsets.",
      whyItExists:
        "A durable ordered log decouples producer rate from consumer rate and lets multiple consumers replay the same history independently.",
      inputs: ["Selected partition", "Message batch"],
      outputs: ["Assigned offset", "Append acknowledgement", "Readable log segment"],
      dependencies: ["Partition leader", "Disk or replicated log storage"],
      processingBehavior:
        "Appends the batch under the partition lock, assigns monotonically increasing offsets, flushes according to durability policy, and acknowledges.",
      failureConditions: [
        "Disk full or fsync failure on the leader",
        "Retention deletes a segment a slow consumer still needs",
      ],
      relatedConcepts: ["Append-only log", "Offset", "Retention"],
      stageIds: ["append-log", "consumer-delivery", "offset-commit"],
    },
    4
  ),
  component(
    {
      id: "consumer-group",
      name: "Consumer Group",
      shortLabel: "Group",
      role: "consumer",
      classification: "tech-specific-example",
      configuredNote:
        "Kafka-like example: group membership, partition assignment, and rebalance protocol are broker-managed.",
      responsibility:
        "Coordinates a set of consumers so each partition is assigned to at most one member within the group.",
      whyItExists:
        "Group coordination provides parallel consumption without duplicate processing of the same partition.",
      inputs: ["Group membership", "Partition assignment plan"],
      outputs: ["Partition assignment", "Member liveness signal"],
      dependencies: ["Group coordinator", "Topic partition count"],
      processingBehavior:
        "Registers members, assigns partitions on join or rebalance, and revokes assignments when a member leaves or stalls.",
      failureConditions: [
        "Rebalance storm from repeated member failures",
        "More members than partitions leaves consumers idle",
      ],
      relatedConcepts: ["Consumer group", "Rebalance", "Partition assignment"],
      stageIds: ["consumer-delivery", "offset-commit"],
    },
    5
  ),
  component(
    {
      id: "offset-manager",
      name: "Offset Manager",
      shortLabel: "Offsets",
      role: "registry",
      classification: "tech-specific-example",
      configuredNote:
        "Kafka-like example: committed offsets are stored per group, topic, and partition with configurable retention.",
      responsibility:
        "Tracks the last committed offset per consumer group and partition so consumers resume without replaying everything.",
      whyItExists:
        "Offset commits are the durable progress marker that makes at-least-once delivery practical after restarts.",
      inputs: ["Delivery acknowledgement", "Log end offset"],
      outputs: ["Committed offset", "Resume position"],
      dependencies: ["Offset storage", "Consumer group assignment"],
      processingBehavior:
        "Records acknowledged progress, exposes the resume position on assignment, and reports consumer lag against the log end.",
      failureConditions: [
        "Commit happens before processing completes, causing data loss",
        "Offset metadata is corrupted or reset unintentionally",
      ],
      relatedConcepts: ["Committed offset", "Consumer lag", "At-least-once"],
      stageIds: ["offset-commit"],
    },
    6
  ),
  component(
    {
      id: "delivery-handler",
      name: "Delivery Handler",
      shortLabel: "Delivery",
      role: "handler",
      responsibility:
        "Fetches log records for an assigned partition and delivers them to the consumer at least once.",
      whyItExists:
        "Delivery policy determines ordering, batching, acknowledgement timing, and what happens when a consumer fails mid-batch.",
      inputs: ["Partition assignment", "Fetch position and batch limits"],
      outputs: ["Delivered record batch", "Acknowledgement or failure"],
      dependencies: ["Message log", "Consumer callback contract"],
      processingBehavior:
        "Reads from the current offset, invokes the consumer, waits for acknowledgement, and advances or retries based on the outcome.",
      failureConditions: [
        "Consumer callback throws after partial batch processing",
        "Delivery stalls beyond the session timeout, triggering rebalance",
      ],
      relatedConcepts: ["Fetch loop", "At-least-once", "Acknowledgement"],
      stageIds: ["consumer-delivery", "retry-delivery"],
    },
    7
  ),
  component(
    {
      id: "retry-handler",
      name: "Retry Handler",
      shortLabel: "Retry",
      role: "resilience",
      responsibility:
        "Applies bounded retry policy to failed deliveries, using backoff and optional retry topics before giving up.",
      whyItExists:
        "Transient consumer failures should not immediately poison the pipeline, but unbounded retries would stall the partition.",
      inputs: ["Delivery failure", "Retry policy and attempt count"],
      outputs: ["Redelivery instruction", "Exhausted-retry signal"],
      dependencies: ["Retry topic or delay queue", "Attempt tracking"],
      processingBehavior:
        "Schedules a delayed redelivery while attempts remain, then routes the exhausted record to the dead-letter path.",
      failureConditions: [
        "Retry policy retries a deterministic poison message forever",
        "Backoff is too short and amplifies downstream overload",
      ],
      relatedConcepts: ["Backoff", "Poison message", "Retry topic"],
      stageIds: ["retry-delivery", "dead-letter"],
    },
    8
  ),
  component(
    {
      id: "dead-letter-queue",
      name: "Dead-Letter Queue",
      shortLabel: "DLQ",
      role: "queue",
      classification: "tech-specific-example",
      optional: true,
      configuredNote:
        "Kafka-like example: a dedicated DLQ topic captures records that exhaust retries for later inspection and replay.",
      responsibility:
        "Stores records that cannot be processed after the retry budget so they can be inspected, repaired, and replayed.",
      whyItExists:
        "Without a DLQ, a poison record either blocks the partition forever or is silently discarded.",
      inputs: ["Exhausted-retry record", "Failure context and headers"],
      outputs: ["Retained poison record", "Operator alert signal"],
      dependencies: ["DLQ topic", "Alerting pipeline"],
      processingBehavior:
        "Appends the record with failure metadata and emits an alert, leaving normal partition progress unblocked.",
      failureConditions: [
        "DLQ is treated as a silent graveyard with no replay process",
        "DLQ grows unbounded without retention or triage",
      ],
      relatedConcepts: ["Poison record", "Replay", "Operational triage"],
      stageIds: ["dead-letter"],
    },
    9
  ),
];

const connections = [
  connection(
    "mb-conn-producer-validator",
    "producer-interface",
    "message-validator",
    "data-flow",
    "Produced batch",
    "The producer batch enters schema and size validation."
  ),
  connection(
    "mb-conn-validator-topic",
    "message-validator",
    "topic-router",
    "data-flow",
    "Validated message",
    "Only schema-valid messages proceed to topic resolution."
  ),
  connection(
    "mb-conn-topic-partition",
    "topic-router",
    "partition-selector",
    "control-flow",
    "Resolved topic",
    "Topic metadata constrains which partitions are eligible for the message."
  ),
  connection(
    "mb-conn-partition-topic",
    "partition-selector",
    "topic-router",
    "return-flow",
    "Partition choice",
    "The chosen partition and leader are returned for the append decision.",
    { sourcePortId: "sig", targetPortId: "sig" }
  ),
  connection(
    "mb-conn-partition-log",
    "partition-selector",
    "message-log",
    "data-flow",
    "Append request",
    "The selected partition leader appends the message to its ordered log."
  ),
  connection(
    "mb-conn-log-consumer",
    "message-log",
    "consumer-group",
    "event-flow",
    "Readable records",
    "Committed log segments become available to assigned consumer groups."
  ),
  connection(
    "mb-conn-consumer-delivery",
    "consumer-group",
    "delivery-handler",
    "control-flow",
    "Partition assignment",
    "The group tells the delivery handler which partitions this consumer owns."
  ),
  connection(
    "mb-conn-delivery-offset",
    "delivery-handler",
    "offset-manager",
    "event-flow",
    "Acknowledged progress",
    "Successful delivery acknowledges an offset for durable commit."
  ),
  connection(
    "mb-conn-offset-consumer",
    "offset-manager",
    "consumer-group",
    "control-flow",
    "Resume position",
    "The committed offset is supplied when a partition is assigned or resumed."
  ),
  connection(
    "mb-conn-log-offset",
    "message-log",
    "offset-manager",
    "data-flow",
    "Log end offset",
    "The log reports its high-water mark so consumer lag can be computed."
  ),
  connection(
    "mb-conn-delivery-retry",
    "delivery-handler",
    "retry-handler",
    "failure-flow",
    "Failed delivery",
    "A consumer failure is handed to retry policy instead of silently advancing."
  ),
  connection(
    "mb-conn-retry-delivery",
    "retry-handler",
    "delivery-handler",
    "control-flow",
    "Redelivery instruction",
    "The retry handler schedules another delivery attempt while budget remains."
  ),
  connection(
    "mb-conn-retry-dlq",
    "retry-handler",
    "dead-letter-queue",
    "failure-flow",
    "Exhausted retries",
    "Records that exceed the retry budget are parked in the dead-letter queue.",
    { optional: true }
  ),
];

const stages = [
  stage(
    "publish-ingress",
    1,
    "Accept and Validate Publish",
    "mandatory",
    ["producer-interface", "message-validator"],
    ["mb-conn-producer-validator"],
    "A producer batch is authenticated, validated against its schema, and admitted.",
    ["REQUEST_RECEIVED"],
    [0.85, 1]
  ),
  stage(
    "topic-routing",
    2,
    "Route Topic and Partition",
    "mandatory",
    ["topic-router", "partition-selector"],
    ["mb-conn-validator-topic", "mb-conn-topic-partition", "mb-conn-partition-topic"],
    "The topic is resolved and a key-aware partition is chosen to preserve ordering.",
    ["PROCESSING_STARTED"],
    [0.3, 0.6]
  ),
  stage(
    "append-log",
    3,
    "Append to Message Log",
    "mandatory",
    ["partition-selector", "message-log"],
    ["mb-conn-partition-log"],
    "The partition leader appends the batch, assigns offsets, and durably acknowledges the write.",
    ["REQUEST_FORWARDED"],
    [0.5, 0.85]
  ),
  stage(
    "consumer-delivery",
    4,
    "Deliver to Consumer",
    "mandatory",
    ["message-log", "consumer-group", "delivery-handler"],
    ["mb-conn-log-consumer", "mb-conn-consumer-delivery"],
    "An assigned consumer fetches records from its offset and processes them at least once.",
    ["PROCESSING_STARTED", "REQUEST_FORWARDED"],
    [0.35, 0.7]
  ),
  stage(
    "offset-commit",
    5,
    "Commit Consumer Offset",
    "async-background",
    ["delivery-handler", "offset-manager", "consumer-group", "message-log"],
    ["mb-conn-delivery-offset", "mb-conn-offset-consumer", "mb-conn-log-offset"],
    "Acknowledged progress is committed so a restarted consumer resumes near the failure point.",
    ["PROCESSING_COMPLETED", "QUEUE_UPDATED"],
    [0.1, 0.3]
  ),
  stage(
    "retry-delivery",
    6,
    "Retry Failed Delivery",
    "failure-path",
    ["delivery-handler", "retry-handler"],
    ["mb-conn-delivery-retry", "mb-conn-retry-delivery"],
    "Transient consumer failures are retried with backoff while the retry budget remains.",
    ["REQUEST_DROPPED", "PROCESSING_COMPLETED"],
    [0.02, 0.15]
  ),
  stage(
    "dead-letter",
    7,
    "Park Exhausted Record",
    "failure-path",
    ["retry-handler", "dead-letter-queue"],
    ["mb-conn-retry-dlq"],
    "A record that cannot be processed after retries is parked for inspection and replay.",
    ["REQUEST_DROPPED"],
    [0, 0.08]
  ),
];

const dependencies = [
  dependency(
    "mb-dep-validator-schema",
    "message-validator",
    "topic-router",
    "config",
    "Topic routing assumes the message passed the schema contract associated with that topic."
  ),
  dependency(
    "mb-dep-selector-metadata",
    "partition-selector",
    "topic-router",
    "data",
    "Partition selection consumes topic metadata such as partition count and leader."
  ),
  dependency(
    "mb-dep-log-offset",
    "message-log",
    "offset-manager",
    "data",
    "Offsets are meaningful only relative to the partition log's record sequence."
  ),
  dependency(
    "mb-dep-group-log",
    "consumer-group",
    "message-log",
    "interface",
    "Consumers fetch records through the log's read contract at their assigned offset."
  ),
  dependency(
    "mb-dep-retry-policy",
    "retry-handler",
    "delivery-handler",
    "config",
    "The delivery loop obeys the active retry, backoff, and acknowledgement policy."
  ),
  dependency(
    "mb-dep-dlq-retention",
    "dead-letter-queue",
    "offset-manager",
    "runtime",
    "Parking a record must not stall committed progress for the partition."
  ),
];

export const messageBrokerBlueprint = {
  id: "lld-message-broker",
  parentHldComponentIds: ["message-broker"],
  parentComponentTypeHint: "MessageBroker",
  hierarchyLevel: 1,
  title: "Message Broker Internals",
  subtitle: "Publish, partition, persist, deliver, retry, and dead-letter",
  description:
    "A Kafka-like conceptual broker: producers publish validated messages, a key-aware partitioner selects an ordered log, consumers in a group fetch at committed offsets, and failed records flow through retry to a dead-letter queue.",
  responsibility:
    "Decouple producers from consumers through durable ordered logs while making partitioning, offset progress, retry, and dead-letter behavior explicit.",
  conceptualDistinctionNote:
    "This is a conceptual message broker with Kafka-like examples, not a claim about one vendor's internals. Partitioning, log storage, consumer groups, offsets, and dead-letter topics are labelled as technology-specific examples.",
  learningObjectives: [
    "Trace a publish from producer ingress through validation, topic routing, partition selection, and log append.",
    "Explain how partition choice provides ordering while enabling horizontal scale.",
    "Describe the relationship between delivery acknowledgement, offset commit, and consumer resume.",
    "Distinguish transient retry from terminal dead-letter handling.",
  ],
  visualLayout: {
    sheetSize: 36,
    tierLabels: [
      tierLabel("Produce", [-5.1, 0.2, -6.4]),
      tierLabel("Route & Persist", [-5.1, 0.2, -2.6]),
      tierLabel("Consume", [-5.1, 0.2, 1.2]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "mb-iface-producer",
      name: "Producer Publish API",
      kind: "inbound",
      methods: ["publish", "sendBatch", "flush"],
      contractSummary:
        "Producer-facing contract that accepts keyed or keyless records and returns a durable acknowledgement.",
    },
    {
      id: "mb-iface-consumer",
      name: "Consumer Poll API",
      kind: "outbound",
      methods: ["poll", "acknowledge", "commit"],
      contractSummary:
        "Consumer-facing contract that returns record batches at the group's committed offset and accepts progress commits.",
    },
    {
      id: "mb-iface-admin",
      name: "Topic Administration SPI",
      kind: "internal-spi",
      methods: ["createTopic", "describePartitions", "resetOffsets"],
      contractSummary:
        "Internal operations for topic creation, partition metadata, and controlled offset reset.",
    },
  ],
  processingStages: stages,
  dependencies,
  simulationMapping: {
    hldNodeIds: ["message-broker"],
    supportedScenarios: LESSON_SCENARIOS,
    metricsSourceNote: METRICS_SOURCE_NOTE,
    eventToStageRules: [
      {
        eventType: "REQUEST_RECEIVED",
        stageId: "publish-ingress",
        note: "A request entering the broker node activates publish validation.",
      },
      {
        eventType: "REQUEST_FORWARDED",
        stageId: "append-log",
        note: "Forwarding from the broker projects onto log append and partition persistence.",
      },
      {
        eventType: "PROCESSING_COMPLETED",
        stageId: "offset-commit",
        note: "Completed broker processing projects onto acknowledged offset progress.",
      },
      {
        eventType: "QUEUE_UPDATED",
        stageId: "offset-commit",
        note: "Queue depth changes project onto consumer lag and offset visibility.",
      },
      {
        eventType: "REQUEST_DROPPED",
        stageId: "dead-letter",
        note: "A dropped record projects onto retry exhaustion and dead-letter parking.",
      },
      {
        eventType: "NODE_FAILURE",
        stageId: "retry-delivery",
        note: "A broker or consumer failure projects onto retry and recovery behavior.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("mb-quiz-partition", {
      question: "Why does a broker partition a topic?",
      correctLabel:
        "Partitions enable parallel consumption while preserving ordering within each partition key.",
      distractors: [
        "Partitions guarantee global ordering across every key in the topic.",
        "Partitions remove the need to store offsets.",
      ],
      feedbackCorrect:
        "Correct. Partitioning scales consumption and scopes order to a partition.",
      feedbackWrong:
        "Ordering is per partition, and offsets are still required to track progress.",
      explanation:
        "A keyed message always maps to the same partition, so consumers of that partition observe its order. Different partitions can be consumed in parallel.",
    }),
    quiz("mb-quiz-dlq", {
      question: "What is the purpose of a dead-letter queue?",
      correctLabel:
        "It retains records that exhaust retries so they can be inspected and replayed without blocking the partition.",
      distractors: [
        "It permanently deletes every record that fails once.",
        "It increases the retry budget indefinitely for poison messages.",
      ],
      feedbackCorrect:
        "Correct. The DLQ isolates poison records from normal progress.",
      feedbackWrong:
        "A DLQ is for parking exhausted records, not immediate deletion or infinite retry.",
      explanation:
        "After bounded retries, the broker moves the record with failure context to a DLQ topic and alerts operators, allowing the main partition to continue.",
    }),
    quiz("mb-quiz-offset", {
      question: "What does a committed consumer offset represent?",
      correctLabel:
        "The durable progress marker for a group and partition, used to resume after restart.",
      distractors: [
        "The number of producers currently connected to the broker.",
        "A copy of the message payload stored inside the consumer.",
      ],
      feedbackCorrect:
        "Correct. Offsets are progress markers, not payload copies or connection counts.",
      feedbackWrong:
        "Offsets track how far a consumer group has processed a partition.",
      explanation:
        "Committing an offset after acknowledgement lets a restarted or reassigned consumer resume from that position, at the cost of possible at-least-once redelivery.",
    }),
  ],
} satisfies LLDBlueprint;
