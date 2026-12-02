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
      id: "api-controller",
      name: "API Controller",
      shortLabel: "Controller",
      role: "handler",
      visualPrimitiveType: "ServiceNode",
      responsibility:
        "Adapts HTTP requests to application calls: it reads the request, invokes one application-service use case, and shapes the HTTP response.",
      whyItExists:
        "The controller isolates transport concerns such as status codes, headers, and body decoding from business orchestration so the domain stays protocol-agnostic.",
      inputs: ["HTTP request", "Route and content-type metadata"],
      outputs: ["Application command or query", "HTTP response envelope"],
      dependencies: ["Application service interface", "Response mapper"],
      processingBehavior:
        "Binds path, query, and body data into a command, calls the application service, and delegates success or error rendering to the mapper.",
      failureConditions: [
        "Request body does not match the declared transport shape",
        "Application service contract changes without updating the controller",
      ],
      relatedConcepts: ["Transport adapter", "Command binding", "HTTP status mapping"],
      stageIds: ["receive-http", "map-response"],
    },
    0
  ),
  component(
    {
      id: "request-validator",
      name: "Request Validator",
      shortLabel: "Validator",
      role: "validator",
      responsibility:
        "Checks syntactic and structural validity of the inbound command before any business logic runs.",
      whyItExists:
        "A dedicated validator keeps malformed input from reaching the domain and gives callers precise, consistent field-level errors.",
      inputs: ["Application command", "Validation schema"],
      outputs: ["Validated command", "Field-level validation errors"],
      dependencies: ["Validation schema", "Error taxonomy"],
      processingBehavior:
        "Validates required fields, formats, ranges, and cross-field rules, returning either a normalized command or a structured violation list.",
      failureConditions: [
        "Schema drifts from the actual command shape",
        "Validation rejects legitimate legacy clients",
      ],
      relatedConcepts: ["Input contracts", "Schema validation", "Fail-fast validation"],
      stageIds: ["validate-request", "handle-exception"],
    },
    1
  ),
  component(
    {
      id: "application-service",
      name: "Application Service",
      shortLabel: "App Service",
      role: "service",
      visualPrimitiveType: "ServiceNode",
      responsibility:
        "Orchestrates a single use case: loads domain objects, invokes domain behavior, coordinates repositories and caches, and decides transaction boundaries.",
      whyItExists:
        "Use-case orchestration is neither transport nor pure domain logic; a dedicated application layer keeps workflows testable and prevents controllers from scripting business rules.",
      inputs: ["Validated command or query", "Repository and cache interfaces"],
      outputs: ["Use-case result", "Domain events", "Transaction outcome"],
      dependencies: ["Domain logic", "Repository interface", "Cache adapter", "Event publisher"],
      processingBehavior:
        "Loads required aggregates, calls domain methods, persists the result through interfaces, publishes events after commit, and returns a use-case result.",
      failureConditions: [
        "Partial failure between persistence and event publication",
        "Use case becomes a dumping ground for unrelated workflows",
      ],
      relatedConcepts: ["Use-case orchestration", "Transaction boundary", "Hexagonal architecture"],
      stageIds: ["orchestrate-use-case", "handle-exception"],
    },
    2
  ),
  component(
    {
      id: "domain-logic",
      name: "Domain Logic",
      shortLabel: "Domain",
      role: "domain",
      visualPrimitiveType: "ServiceNode",
      responsibility:
        "Enforces business invariants and state transitions on domain entities and aggregates, independent of storage or transport.",
      whyItExists:
        "Business rules must live in one place that can be reasoned about and tested without a database, HTTP server, or message broker.",
      inputs: ["Loaded aggregate state", "Command intent"],
      outputs: ["Updated aggregate state", "Domain events", "Invariant violations"],
      dependencies: ["Domain model and value objects", "Business rule definitions"],
      processingBehavior:
        "Applies entity methods that validate invariants, mutate state only through legal transitions, and emit domain events for meaningful facts.",
      failureConditions: [
        "An invariant is bypassed by direct field mutation",
        "Concurrency allows two writers to violate the same rule",
      ],
      relatedConcepts: ["Aggregate", "Invariant", "Ubiquitous language"],
      stageIds: ["apply-domain-rules", "publish-domain-event"],
    },
    3
  ),
  component(
    {
      id: "repository-interface",
      name: "Repository Interface",
      shortLabel: "Repository",
      role: "repository",
      responsibility:
        "Expresses aggregate persistence and retrieval in domain terms, hiding whether the store is SQL, document, or in-memory.",
      whyItExists:
        "The interface inverts the dependency so application and domain code do not import a vendor database driver.",
      inputs: ["Aggregate identity or query criteria", "Aggregate state to persist"],
      outputs: ["Reconstituted aggregate", "Persistence confirmation"],
      dependencies: ["Database adapter implementation", "Transaction context"],
      processingBehavior:
        "Translates domain-oriented calls into adapter operations, participates in the current transaction, and returns reconstituted aggregates.",
      failureConditions: [
        "Leaky interface exposes SQL-specific concepts",
        "Adapter violates the interface's ordering or consistency guarantees",
      ],
      relatedConcepts: ["Dependency inversion", "Aggregate root", "Unit of work"],
      stageIds: ["cache-miss-load", "persist-state"],
    },
    4
  ),
  component(
    {
      id: "database-adapter",
      name: "Database Adapter",
      shortLabel: "DB Adapter",
      role: "adapter",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Implements the repository interface against a concrete database: connection handling, queries, row mapping, and transaction participation.",
      whyItExists:
        "Vendor-specific persistence details must be replaceable and testable without contaminating domain or application code.",
      inputs: ["Repository operation", "Transaction context"],
      outputs: ["Persisted rows", "Query result set", "Driver errors"],
      dependencies: ["Database driver", "Schema and migrations"],
      processingBehavior:
        "Binds parameters, executes parameterized queries, maps rows to aggregates, and translates driver errors into persistence failures.",
      failureConditions: [
        "Connection or query timeout",
        "Schema migration is out of step with the adapter mapping",
      ],
      relatedConcepts: ["Ports and adapters", "Row mapping", "Parameterized queries"],
      stageIds: ["persist-state", "handle-exception"],
    },
    5
  ),
  component(
    {
      id: "cache-adapter",
      name: "Cache Adapter",
      shortLabel: "Cache",
      role: "cache",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Enabled only for read-heavy use cases; cache-aside versus read-through and TTL values are configuration choices.",
      responsibility:
        "Provides an optional read-through or cache-aside path for hot aggregates and invalidates entries when state changes.",
      whyItExists:
        "Caching reduces database load and tail latency, but only when its consistency and invalidation behavior are explicit.",
      inputs: ["Cache key derived from aggregate identity", "Fresh aggregate state"],
      outputs: ["Cached aggregate or miss", "Invalidation confirmation"],
      dependencies: ["Cache client", "Key naming policy", "TTL configuration"],
      processingBehavior:
        "Attempts a keyed lookup, returns a hit immediately, or signals a miss so the application loads from the repository and populates the entry.",
      failureConditions: [
        "Stale entry survives an update because invalidation failed",
        "Cache outage adds latency without a bypass path",
      ],
      relatedConcepts: ["Cache-aside", "Read-through", "Invalidation"],
      stageIds: ["read-through-cache", "cache-hit-return", "cache-miss-load", "handle-exception"],
    },
    6
  ),
  component(
    {
      id: "event-publisher",
      name: "Event Publisher",
      shortLabel: "Publisher",
      role: "publisher",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Enabled when downstream consumers need domain facts; delivery may be in-process, transactional outbox, or broker-backed.",
      responsibility:
        "Publishes confirmed domain events after the use case commits so other components can react asynchronously.",
      whyItExists:
        "Decoupling side effects from the request path prevents downstream latency from becoming user-facing latency.",
      inputs: ["Confirmed domain events", "Aggregate identifiers"],
      outputs: ["Published event envelopes", "Publish acknowledgements"],
      dependencies: ["Message broker or outbox table", "Event schema registry"],
      processingBehavior:
        "Serializes events, publishes them after commit, and records failures for retry without rolling back an already successful transaction.",
      failureConditions: [
        "Dual-write gap between database commit and broker publish",
        "Event schema evolves without consumer compatibility",
      ],
      relatedConcepts: ["Transactional outbox", "Domain events", "At-least-once delivery"],
      stageIds: ["publish-domain-event"],
    },
    7
  ),
  component(
    {
      id: "exception-handler",
      name: "Exception Handler",
      shortLabel: "Exceptions",
      role: "handler",
      responsibility:
        "Maps validation, domain, persistence, and dependency failures into a stable application error taxonomy.",
      whyItExists:
        "A single translation point prevents infrastructure exceptions from leaking into transport responses and keeps error semantics consistent.",
      inputs: ["Raised exception or violation", "Use-case context"],
      outputs: ["Application error", "Correlated error log"],
      dependencies: ["Error taxonomy", "Logging and tracing"],
      processingBehavior:
        "Classifies the failure, attaches correlation and retry metadata, logs it once, and passes a typed error to the response mapper.",
      failureConditions: [
        "Unknown exception class falls through as a generic 500",
        "Retryable and non-retryable errors are conflated",
      ],
      relatedConcepts: ["Error taxonomy", "Correlation IDs", "Retry semantics"],
      stageIds: ["handle-exception"],
    },
    8
  ),
  component(
    {
      id: "response-mapper",
      name: "Response Mapper",
      shortLabel: "Mapper",
      role: "handler",
      responsibility:
        "Converts use-case results and application errors into the transport response shape expected by callers.",
      whyItExists:
        "Separating mapping from the controller prevents transport details from leaking into the application layer and keeps error and success envelopes consistent.",
      inputs: ["Use-case result", "Application error"],
      outputs: ["HTTP response envelope"],
      dependencies: ["API response schema", "Error taxonomy"],
      processingBehavior:
        "Projects domain data into response DTOs, chooses status codes, and produces a consistent error body for failures.",
      failureConditions: [
        "DTO mapping omits a required field",
        "Internal fields leak into the public response",
      ],
      relatedConcepts: ["DTO", "Response envelope", "Contract stability"],
      stageIds: ["cache-hit-return", "map-response", "handle-exception"],
    },
    9
  ),
];

const connections = [
  connection(
    "ms-conn-controller-validator",
    "api-controller",
    "request-validator",
    "data-flow",
    "Bound command",
    "The controller passes the bound request command into structural validation."
  ),
  connection(
    "ms-conn-validator-app",
    "request-validator",
    "application-service",
    "data-flow",
    "Validated command",
    "Only structurally valid commands reach use-case orchestration."
  ),
  connection(
    "ms-conn-app-domain",
    "application-service",
    "domain-logic",
    "control-flow",
    "Domain invocation",
    "The application service invokes domain behavior inside the use-case boundary."
  ),
  connection(
    "ms-conn-domain-cache",
    "domain-logic",
    "cache-adapter",
    "data-flow",
    "Aggregate lookup",
    "The domain-facing path consults the optional cache for a hot aggregate.",
    { optional: true }
  ),
  connection(
    "ms-conn-cache-mapper",
    "cache-adapter",
    "response-mapper",
    "return-flow",
    "Cache hit",
    "A cache hit returns the aggregate without touching the database.",
    { optional: true }
  ),
  connection(
    "ms-conn-cache-repo",
    "cache-adapter",
    "repository-interface",
    "data-flow",
    "Cache miss",
    "A miss delegates loading to the repository and later populates the cache.",
    { optional: true }
  ),
  connection(
    "ms-conn-domain-repo",
    "domain-logic",
    "repository-interface",
    "dependency",
    "Aggregate load",
    "The domain requests aggregate reconstitution through the repository interface."
  ),
  connection(
    "ms-conn-repo-db",
    "repository-interface",
    "database-adapter",
    "data-flow",
    "Persistence operation",
    "The adapter executes the interface operation against the concrete database."
  ),
  connection(
    "ms-conn-db-mapper",
    "database-adapter",
    "response-mapper",
    "return-flow",
    "Persisted result",
    "The persisted or reconstituted result returns to the response projection.",
    { sourcePortId: "sig", targetPortId: "sig" }
  ),
  connection(
    "ms-conn-domain-publisher",
    "domain-logic",
    "event-publisher",
    "event-flow",
    "Domain event",
    "Confirmed domain facts are published after the use case completes.",
    { optional: true }
  ),
  connection(
    "ms-conn-validator-exception",
    "request-validator",
    "exception-handler",
    "failure-flow",
    "Validation violation",
    "Structural violations bypass orchestration and become typed application errors."
  ),
  connection(
    "ms-conn-app-exception",
    "application-service",
    "exception-handler",
    "failure-flow",
    "Use-case failure",
    "Orchestration failures are translated into the application error taxonomy."
  ),
  connection(
    "ms-conn-cache-exception",
    "cache-adapter",
    "exception-handler",
    "failure-flow",
    "Cache failure",
    "Cache outages are reported without fabricating a data result.",
    { optional: true }
  ),
  connection(
    "ms-conn-db-exception",
    "database-adapter",
    "exception-handler",
    "failure-flow",
    "Persistence failure",
    "Driver and transaction errors are translated before reaching transport."
  ),
  connection(
    "ms-conn-exception-mapper",
    "exception-handler",
    "response-mapper",
    "failure-flow",
    "Application error",
    "Typed errors are rendered through the same response mapping path."
  ),
  connection(
    "ms-conn-mapper-controller",
    "response-mapper",
    "api-controller",
    "return-flow",
    "HTTP envelope",
    "The mapper returns the final response envelope to the controller for the client."
  ),
];

const stages = [
  stage(
    "receive-http",
    1,
    "Receive HTTP Request",
    "mandatory",
    ["api-controller"],
    [],
    "The controller accepts the request and binds route, query, and body data into an application command.",
    ["REQUEST_RECEIVED"],
    [0.85, 1]
  ),
  stage(
    "validate-request",
    2,
    "Validate Command",
    "mandatory",
    ["request-validator"],
    ["ms-conn-controller-validator"],
    "Structural and field-level validation rejects malformed input before business logic.",
    ["PROCESSING_STARTED"],
    [0.2, 0.4]
  ),
  stage(
    "orchestrate-use-case",
    3,
    "Orchestrate Use Case",
    "mandatory",
    ["application-service"],
    ["ms-conn-validator-app"],
    "The application service coordinates loading, domain invocation, persistence, and event publication.",
    ["PROCESSING_STARTED"],
    [0.3, 0.55]
  ),
  stage(
    "apply-domain-rules",
    4,
    "Apply Domain Rules",
    "mandatory",
    ["domain-logic"],
    ["ms-conn-app-domain"],
    "Domain methods enforce invariants and legal state transitions independently of storage.",
    ["PROCESSING_STARTED"],
    [0.4, 0.65]
  ),
  stage(
    "read-through-cache",
    5,
    "Read Through Cache",
    "optional-configurable",
    ["cache-adapter"],
    ["ms-conn-domain-cache"],
    "When caching is enabled, the adapter attempts a keyed lookup before the database path.",
    ["CACHE_LOOKUP_STARTED"],
    [0.1, 0.3]
  ),
  stage(
    "cache-hit-return",
    6,
    "Return Cache Hit",
    "branch-hit",
    ["cache-adapter", "response-mapper"],
    ["ms-conn-cache-mapper"],
    "A hit skips repository and database work and projects the cached aggregate into the response.",
    ["CACHE_HIT"],
    [0.05, 0.22]
  ),
  stage(
    "cache-miss-load",
    7,
    "Load on Cache Miss",
    "branch-miss",
    ["cache-adapter", "repository-interface"],
    ["ms-conn-cache-repo", "ms-conn-domain-repo"],
    "A miss delegates aggregate loading to the repository and prepares the cache fill.",
    ["CACHE_MISS"],
    [0.08, 0.25]
  ),
  stage(
    "persist-state",
    8,
    "Persist State",
    "mandatory",
    ["repository-interface", "database-adapter"],
    ["ms-conn-repo-db", "ms-conn-db-mapper"],
    "The repository interface and adapter persist or reconstitute the aggregate within a transaction.",
    ["DATABASE_QUERY_STARTED", "DATABASE_QUERY_COMPLETED"],
    [0.5, 0.8]
  ),
  stage(
    "publish-domain-event",
    9,
    "Publish Domain Event",
    "async-background",
    ["event-publisher"],
    ["ms-conn-domain-publisher"],
    "After commit, confirmed domain events are published asynchronously for downstream consumers.",
    ["PROCESSING_COMPLETED"],
    [0.02, 0.15]
  ),
  stage(
    "map-response",
    10,
    "Map Response",
    "mandatory",
    ["response-mapper", "api-controller"],
    ["ms-conn-db-mapper", "ms-conn-mapper-controller"],
    "The mapper projects the result into the transport envelope and the controller completes the response.",
    ["RESPONSE_RECEIVED", "RESPONSE_RETURNED"],
    [0.75, 1]
  ),
  stage(
    "handle-exception",
    11,
    "Handle Failure",
    "failure-path",
    [
      "request-validator",
      "application-service",
      "cache-adapter",
      "database-adapter",
      "exception-handler",
      "response-mapper",
    ],
    [
      "ms-conn-validator-exception",
      "ms-conn-app-exception",
      "ms-conn-cache-exception",
      "ms-conn-db-exception",
      "ms-conn-exception-mapper",
    ],
    "Validation, domain, cache, and persistence failures are classified and rendered through the error envelope.",
    ["REQUEST_DROPPED", "NODE_FAILURE"],
    [0, 0.12]
  ),
];

const dependencies = [
  dependency(
    "ms-dep-controller-app",
    "api-controller",
    "application-service",
    "interface",
    "The controller invokes the application service through its use-case interface."
  ),
  dependency(
    "ms-dep-app-repo",
    "application-service",
    "repository-interface",
    "interface",
    "Orchestration depends only on the repository abstraction, not the database driver."
  ),
  dependency(
    "ms-dep-app-cache",
    "application-service",
    "cache-adapter",
    "runtime",
    "The use case consults the optional cache before the persistence path."
  ),
  dependency(
    "ms-dep-repo-db",
    "repository-interface",
    "database-adapter",
    "runtime",
    "The adapter is the runtime implementation behind the repository interface."
  ),
  dependency(
    "ms-dep-publisher-schema",
    "event-publisher",
    "domain-logic",
    "data",
    "Published events must match the domain facts and schema owned by the domain model."
  ),
  dependency(
    "ms-dep-mapper-taxonomy",
    "response-mapper",
    "exception-handler",
    "config",
    "Response rendering depends on the shared error taxonomy for status and retry metadata."
  ),
];

export const microserviceBlueprint = {
  id: "lld-microservice",
  parentHldComponentIds: [
    "user-service",
    "product-service",
    "order-service",
    "service-api-1",
    "service-api-2",
  ],
  parentComponentTypeHint: "ServiceNode",
  hierarchyLevel: 1,
  title: "Microservice Internals",
  subtitle: "Controller, application, domain, and persistence layers",
  description:
    "A layered service blueprint: the controller adapts HTTP, the application service orchestrates one use case, the domain enforces business invariants, and repository, cache, and event adapters connect the use case to infrastructure.",
  responsibility:
    "Serve one bounded business capability through a clean separation of transport adaptation, use-case orchestration, domain rules, and replaceable infrastructure adapters.",
  conceptualDistinctionNote:
    "Controller, application service, and domain logic are deliberately distinct. The controller handles transport only; the application service coordinates a use case and transactions; the domain enforces business invariants and owns the meaning of state changes.",
  learningObjectives: [
    "Distinguish controller responsibilities from application-service orchestration and domain invariants.",
    "Trace validation, use-case execution, cache branching, persistence, and response mapping.",
    "Explain why repository and cache adapters sit behind interfaces.",
    "Identify where domain events are published relative to the transaction boundary.",
  ],
  visualLayout: {
    sheetSize: 36,
    tierLabels: [
      tierLabel("Transport", [-5.1, 0.2, -6.4]),
      tierLabel("Application & Domain", [-5.1, 0.2, -2.6]),
      tierLabel("Infrastructure Adapters", [-5.1, 0.2, 1.2]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "ms-iface-http",
      name: "Service HTTP API",
      kind: "inbound",
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      contractSummary:
        "Transport contract exposed by the controller for one bounded business capability.",
    },
    {
      id: "ms-iface-usecase",
      name: "Application Use-Case Interface",
      kind: "internal-spi",
      methods: ["executeCommand", "executeQuery"],
      contractSummary:
        "Internal contract through which controllers invoke exactly one orchestrated use case.",
    },
    {
      id: "ms-iface-repository",
      name: "Repository Contract",
      kind: "outbound",
      methods: ["findById", "save", "delete"],
      contractSummary:
        "Domain-oriented persistence contract implemented by the database adapter and optionally fronted by a cache.",
    },
    {
      id: "ms-iface-events",
      name: "Domain Event Contract",
      kind: "outbound",
      methods: ["publish"],
      contractSummary:
        "Asynchronous contract for confirmed domain facts consumed by other services.",
    },
  ],
  processingStages: stages,
  dependencies,
  simulationMapping: {
    hldNodeIds: [
      "user-service",
      "product-service",
      "order-service",
      "service-api-1",
      "service-api-2",
    ],
    supportedScenarios: LESSON_SCENARIOS,
    metricsSourceNote: METRICS_SOURCE_NOTE,
    eventToStageRules: [
      {
        eventType: "REQUEST_RECEIVED",
        stageId: "receive-http",
        note: "A request reaching any service node activates controller adaptation.",
      },
      {
        eventType: "PROCESSING_STARTED",
        stageId: "orchestrate-use-case",
        note: "Processing start on the service node projects onto use-case orchestration.",
      },
      {
        eventType: "CACHE_LOOKUP_STARTED",
        stageId: "read-through-cache",
        note: "A cache lookup event activates the optional read-through stage.",
      },
      {
        eventType: "CACHE_HIT",
        stageId: "cache-hit-return",
        note: "A real cache hit projects onto the hit branch; no fabricated hit rate is used.",
      },
      {
        eventType: "CACHE_MISS",
        stageId: "cache-miss-load",
        note: "A real cache miss projects onto the repository load branch.",
      },
      {
        eventType: "DATABASE_QUERY_COMPLETED",
        stageId: "persist-state",
        note: "Completed database work activates persistence and result mapping.",
      },
      {
        eventType: "RESPONSE_RETURNED",
        stageId: "map-response",
        note: "A returned response projects onto response mapping.",
      },
      {
        eventType: "REQUEST_DROPPED",
        stageId: "handle-exception",
        note: "Dropped requests project onto the exception-handling path.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("ms-quiz-layers", {
      question: "Which statement best distinguishes the application service from domain logic?",
      correctLabel:
        "The application service orchestrates a use case and transaction, while domain logic enforces business invariants.",
      distractors: [
        "The application service parses HTTP, while domain logic writes SQL queries.",
        "They are interchangeable names for the same controller class.",
      ],
      feedbackCorrect:
        "Correct. Orchestration and invariant enforcement are different responsibilities.",
      feedbackWrong:
        "HTTP parsing belongs to the controller and SQL belongs to the adapter; the application and domain layers have distinct jobs.",
      explanation:
        "The application service loads aggregates, calls domain behavior, and decides transaction boundaries. The domain layer owns the rules that decide whether a state change is legal.",
    }),
    quiz("ms-quiz-repository", {
      question: "Why does the domain use a repository interface instead of a database driver?",
      correctLabel:
        "It inverts the dependency so business code stays independent of a specific storage technology.",
      distractors: [
        "It guarantees that no database query can ever fail.",
        "It automatically caches every aggregate in memory.",
      ],
      feedbackCorrect:
        "Correct. The interface is a port; the database adapter supplies the implementation.",
      feedbackWrong:
        "Repositories do not eliminate failures or imply caching; they isolate persistence details.",
      explanation:
        "Dependency inversion lets tests substitute an in-memory repository and lets production swap database vendors without touching domain or application code.",
    }),
    quiz("ms-quiz-events", {
      question: "When should a domain event be published?",
      correctLabel:
        "After the use case's state change is committed, so consumers never observe a fact that was rolled back.",
      distractors: [
        "Before validation, so consumers can reject the request first.",
        "Only when the cache misses, because hits are not real state changes.",
      ],
      feedbackCorrect:
        "Correct. Publication follows commit to avoid announcing changes that did not persist.",
      feedbackWrong:
        "Events describe committed facts; publishing before commit can announce a rolled-back change.",
      explanation:
        "A transactional outbox or post-commit publisher keeps event publication consistent with the database transaction.",
    }),
  ],
} satisfies LLDBlueprint;
