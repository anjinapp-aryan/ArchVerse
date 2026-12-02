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
      id: "request-listener",
      name: "Request Listener",
      shortLabel: "Listener",
      role: "listener",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Owns the inbound HTTP listener, accepts client connections, and admits each request into the gateway processing pipeline.",
      whyItExists:
        "Centralising socket acceptance gives the gateway one place to enforce connection limits, TLS termination, and backpressure before any parsing work begins.",
      inputs: ["Client TCP/TLS connection", "HTTP request bytes"],
      outputs: ["Admitted request stream", "Connection metadata"],
      dependencies: ["Operating-system socket layer", "TLS certificate material"],
      processingBehavior:
        "Accepts a connection, applies connection-level limits, reads the request head, and hands a framed request to the parser without blocking the event loop.",
      failureConditions: [
        "Listener backlog is exhausted under connection floods",
        "TLS handshake fails or certificate expires",
      ],
      relatedConcepts: ["Backpressure", "TLS termination", "Connection limits"],
      stageIds: ["ingress-accept"],
    },
    0
  ),
  component(
    {
      id: "request-parser",
      name: "Request Parser",
      shortLabel: "Parser",
      role: "parser",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Decodes the HTTP request line, headers, and body into a normalized request object that later filters and routers can inspect.",
      whyItExists:
        "Downstream policy stages should not each re-parse raw bytes; a single parser produces one canonical representation and rejects malformed traffic early.",
      inputs: ["Framed request bytes", "Content-type and encoding headers"],
      outputs: ["Normalized request object", "Validation diagnostics"],
      dependencies: ["HTTP protocol grammar", "Body size and timeout limits"],
      processingBehavior:
        "Parses the request line and headers, enforces size limits, decodes the body when configured, and emits either a normalized request or a parse error.",
      failureConditions: [
        "Malformed request line or invalid header syntax",
        "Body exceeds the configured maximum size or times out",
      ],
      relatedConcepts: ["HTTP semantics", "Input normalization", "Request smuggling"],
      stageIds: ["ingress-accept", "invalid-request"],
    },
    1
  ),
  component(
    {
      id: "authentication-filter",
      name: "Authentication Filter",
      shortLabel: "AuthN",
      role: "filter",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Enabled only when the gateway terminates identity; may be delegated to an external identity provider or disabled for public routes.",
      responsibility:
        "Verifies caller identity by validating credentials such as a bearer token, API key, or mutual-TLS certificate.",
      whyItExists:
        "Authentication establishes who is calling before authorization and routing decisions depend on identity claims.",
      inputs: ["Normalized request", "Authorization header or client certificate"],
      outputs: ["Authenticated principal", "Identity claims"],
      dependencies: ["Token issuer or identity provider", "Signing-key cache"],
      processingBehavior:
        "Extracts credentials, verifies signature and expiry against cached keys, and annotates the request with a principal or rejects it as unauthenticated.",
      failureConditions: [
        "Missing, expired, or tampered credentials",
        "Identity provider or key cache is unreachable",
      ],
      relatedConcepts: ["OIDC", "JWT validation", "mTLS"],
      stageIds: ["authenticate"],
    },
    2
  ),
  component(
    {
      id: "authorization-filter",
      name: "Authorization Filter",
      shortLabel: "AuthZ",
      role: "filter",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Enabled per route when coarse-grained policy checks are required; fine-grained domain authorization usually remains in the service.",
      responsibility:
        "Decides whether the authenticated principal may invoke the requested route or operation.",
      whyItExists:
        "Identity alone is insufficient; the gateway must stop requests that lack the scope, role, or tenant entitlement for the target route.",
      inputs: ["Authenticated principal", "Requested route and method"],
      outputs: ["Allow or deny decision", "Policy evaluation trace"],
      dependencies: ["Policy store", "Role and scope definitions"],
      processingBehavior:
        "Evaluates route policy against principal claims, short-circuits denied requests with a 403 response, and forwards allowed requests with policy context.",
      failureConditions: [
        "Policy store unavailable, forcing fail-open or fail-closed behavior",
        "Claims do not map to any known role or tenant",
      ],
      relatedConcepts: ["RBAC", "ABAC", "Least privilege"],
      stageIds: ["authorize"],
    },
    3
  ),
  component(
    {
      id: "rate-limiter",
      name: "Rate Limiter",
      shortLabel: "Limiter",
      role: "limiter",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Configured with a token-bucket or sliding-window policy per key; disabled when traffic policing happens at the edge instead.",
      responsibility:
        "Protects the gateway and upstream services by bounding how many requests a caller or tenant may issue in a time window.",
      whyItExists:
        "Without a limiter, a single noisy client or retry storm can consume the shared connection pool and starve healthy traffic.",
      inputs: ["Request identity or API key", "Configured rate policy"],
      outputs: ["Admit or throttle decision", "Remaining quota counters"],
      dependencies: ["Shared counter store", "Rate policy configuration"],
      processingBehavior:
        "Atomically increments the caller's window counter, admits requests while quota remains, and rejects excess requests with 429 plus retry metadata.",
      failureConditions: [
        "Counter store unavailable, requiring a documented fail-open or fail-closed choice",
        "Policy misconfigured so legitimate bursts are throttled",
      ],
      relatedConcepts: ["Token bucket", "Sliding window", "429 responses"],
      stageIds: ["rate-limit-decision", "throttled-request"],
    },
    4
  ),
  component(
    {
      id: "request-router",
      name: "Request Router",
      shortLabel: "Router",
      role: "router",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Selects the upstream service or handler for a request by matching its path, method, host, and policy attributes against the route table.",
      whyItExists:
        "The router is the decision point that turns a generic inbound request into a concrete upstream destination, isolating routing rules from transport and identity concerns.",
      inputs: ["Validated request", "Route table and upstream registry"],
      outputs: ["Selected route", "Resolved upstream target"],
      dependencies: ["Route table", "Upstream service registry"],
      processingBehavior:
        "Looks up candidate routes, applies path and method precedence, resolves the winning upstream, and passes the decision to the routing strategy and circuit breaker.",
      failureConditions: [
        "No route matches the request path",
        "Route points at an upstream that no longer exists",
      ],
      relatedConcepts: ["Route table", "Path matching", "Upstream resolution"],
      childBlueprintId: "lld-request-router-internals",
      hasInternalAssembly: true,
      stageIds: ["route-request"],
    },
    5
  ),
  component(
    {
      id: "routing-strategy",
      name: "Routing Strategy",
      shortLabel: "Strategy",
      role: "strategy",
      responsibility:
        "Applies the configured routing policy, such as path prefix, host, header, or weighted canary, on top of the matched route.",
      whyItExists:
        "Separating strategy from matching lets operators change traffic steering, canaries, and rewrites without rewriting route definitions.",
      inputs: ["Matched route", "Strategy configuration"],
      outputs: ["Effective upstream plan", "Rewrite and header mutations"],
      dependencies: ["Strategy configuration", "Canary weight settings"],
      processingBehavior:
        "Combines the matched route with the active strategy to produce the final upstream plan, including rewrites and header transformations.",
      failureConditions: [
        "Strategy references an unknown upstream or invalid weight set",
        "Conflicting rewrite rules produce an ambiguous target path",
      ],
      relatedConcepts: ["Canary routing", "Path rewrite", "Traffic splitting"],
      stageIds: ["route-request"],
    },
    6
  ),
  component(
    {
      id: "circuit-breaker",
      name: "Circuit Breaker",
      shortLabel: "Breaker",
      role: "resilience",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Configured per upstream with failure thresholds and half-open probes; disabled for low-risk or idempotent-only routes.",
      responsibility:
        "Stops forwarding requests to an upstream that is failing repeatedly, allowing it to recover instead of amplifying the failure.",
      whyItExists:
        "Prompt failure isolation prevents thread and connection exhaustion while a dependency is unhealthy and gives operators a clear degraded state.",
      inputs: ["Upstream selection", "Recent success and failure outcomes"],
      outputs: ["Closed, open, or half-open state", "Fail-fast decision"],
      dependencies: ["Per-upstream failure counters", "Breaker threshold configuration"],
      processingBehavior:
        "Tracks rolling failures, trips open when the threshold is crossed, rejects calls while open, and admits limited probes in the half-open state.",
      failureConditions: [
        "Threshold too low causes premature open circuits",
        "Half-open probes never succeed, keeping the breaker open",
      ],
      relatedConcepts: ["Fail fast", "Half-open probe", "Bulkhead isolation"],
      stageIds: ["resilience-check", "upstream-failure"],
    },
    7
  ),
  component(
    {
      id: "connection-pool",
      name: "Connection Pool",
      shortLabel: "Pool",
      role: "pool",
      responsibility:
        "Reuses a bounded set of upstream connections so request forwarding does not pay TCP and TLS setup cost on every call.",
      whyItExists:
        "Pooling caps resource usage per upstream and converts connection scarcity into an explicit, observable queue rather than unbounded socket creation.",
      inputs: ["Approved forwarding plan", "Per-upstream pool limits"],
      outputs: ["Checked-out connection", "Pool wait and saturation metrics"],
      dependencies: ["Upstream keep-alive settings", "Pool size configuration"],
      processingBehavior:
        "Checks out an idle connection or opens a new one within the cap, queues when saturated, and returns the connection to the pool after the response completes.",
      failureConditions: [
        "Pool exhaustion under sustained load",
        "Upstream closes idle connections without notice",
      ],
      relatedConcepts: ["Keep-alive", "Connection reuse", "Pool saturation"],
      stageIds: ["upstream-dispatch"],
    },
    8
  ),
  component(
    {
      id: "upstream-client",
      name: "Upstream Client",
      shortLabel: "Client",
      role: "client",
      responsibility:
        "Serializes the outbound request, sends it over the pooled connection, and reads the upstream response with a configured timeout.",
      whyItExists:
        "A dedicated client centralizes protocol details, retry-safe framing, and timeout behavior for every upstream call.",
      inputs: ["Checked-out connection", "Effective upstream plan"],
      outputs: ["Upstream response", "Transport error details"],
      dependencies: ["Upstream protocol contract", "Timeout and retry configuration"],
      processingBehavior:
        "Writes headers and body, waits for the response within the deadline, and classifies the result as success, upstream error, or transport failure.",
      failureConditions: [
        "Upstream timeout or connection reset",
        "Response exceeds the configured size or duration limit",
      ],
      relatedConcepts: ["Timeouts", "Idempotent retries", "Backend contracts"],
      stageIds: ["upstream-dispatch", "upstream-failure"],
    },
    9
  ),
  component(
    {
      id: "response-handler",
      name: "Response Handler",
      shortLabel: "Response",
      role: "handler",
      responsibility:
        "Normalizes the upstream response, applies gateway response policies, and returns the final status, headers, and body to the caller.",
      whyItExists:
        "A single response path keeps CORS, correlation headers, compression, and error envelopes consistent across every upstream.",
      inputs: ["Upstream response", "Generated error response"],
      outputs: ["Client response", "Response timing metrics"],
      dependencies: ["Response policy configuration", "Header allow-list"],
      processingBehavior:
        "Copies allowed headers, injects correlation and caching metadata, serializes the body, and completes the client connection.",
      failureConditions: [
        "Upstream response cannot be decoded or streamed",
        "Response policy strips a header the client requires",
      ],
      relatedConcepts: ["CORS", "Correlation IDs", "Response envelopes"],
      stageIds: ["response-return", "upstream-failure"],
    },
    10
  ),
  component(
    {
      id: "error-handler",
      name: "Error Handler",
      shortLabel: "Errors",
      role: "handler",
      responsibility:
        "Converts parse, policy, throttling, and upstream failures into consistent client-facing error responses without leaking internals.",
      whyItExists:
        "Central error translation prevents stack traces and vendor details from leaking while giving clients stable, retryable error semantics.",
      inputs: ["Failure signal", "Correlation context"],
      outputs: ["Sanitized error response", "Structured error log"],
      dependencies: ["Error taxonomy", "Logging and tracing pipeline"],
      processingBehavior:
        "Classifies the failure, chooses the status and retry guidance, emits a structured log with the correlation id, and routes a sanitized response to the response handler.",
      failureConditions: [
        "Error taxonomy misses a new failure class",
        "Logging pipeline is unavailable during an incident",
      ],
      relatedConcepts: ["Error taxonomy", "Retry-After", "Observability"],
      stageIds: ["invalid-request", "throttled-request", "upstream-failure"],
    },
    11
  ),
];

const connections = [
  connection(
    "gw-conn-listener-parser",
    "request-listener",
    "request-parser",
    "data-flow",
    "Framed request",
    "Moves accepted request bytes from the listener into the canonical parser."
  ),
  connection(
    "gw-conn-parser-auth",
    "request-parser",
    "authentication-filter",
    "data-flow",
    "Normalized request",
    "Supplies the parsed request and credentials to identity verification.",
    { optional: true }
  ),
  connection(
    "gw-conn-auth-authz",
    "authentication-filter",
    "authorization-filter",
    "data-flow",
    "Authenticated principal",
    "Passes verified identity claims into the authorization policy check.",
    { optional: true }
  ),
  connection(
    "gw-conn-authz-rate",
    "authorization-filter",
    "rate-limiter",
    "control-flow",
    "Admitted principal",
    "Only authorized callers reach the rate-limit decision point.",
    { optional: true }
  ),
  connection(
    "gw-conn-rate-router",
    "rate-limiter",
    "request-router",
    "data-flow",
    "Admitted request",
    "Forwards requests that still have quota to route resolution.",
    { optional: true }
  ),
  connection(
    "gw-conn-router-strategy",
    "request-router",
    "routing-strategy",
    "control-flow",
    "Matched route",
    "Hands the winning route to the strategy for upstream planning."
  ),
  connection(
    "gw-conn-router-circuit",
    "request-router",
    "circuit-breaker",
    "control-flow",
    "Upstream plan",
    "Asks the breaker whether the selected upstream is currently callable."
  ),
  connection(
    "gw-conn-circuit-strategy",
    "circuit-breaker",
    "routing-strategy",
    "control-flow",
    "Breaker verdict",
    "Returns the closed, open, or half-open verdict that refines the upstream plan."
  ),
  connection(
    "gw-conn-circuit-pool",
    "circuit-breaker",
    "connection-pool",
    "data-flow",
    "Approved call",
    "Releases approved calls to the connection pool for dispatch."
  ),
  connection(
    "gw-conn-pool-upstream",
    "connection-pool",
    "upstream-client",
    "data-flow",
    "Checked-out connection",
    "Provides a reusable connection and framing context for the outbound call."
  ),
  connection(
    "gw-conn-upstream-response",
    "upstream-client",
    "response-handler",
    "return-flow",
    "Upstream response",
    "Returns the upstream status, headers, and body to the response path."
  ),
  connection(
    "gw-conn-rate-error",
    "rate-limiter",
    "error-handler",
    "failure-flow",
    "Throttle signal",
    "Reports quota exhaustion so the error handler can emit a 429 response.",
    { optional: true }
  ),
  connection(
    "gw-conn-circuit-error",
    "circuit-breaker",
    "error-handler",
    "failure-flow",
    "Open-circuit signal",
    "Reports fail-fast rejection while the upstream is considered unhealthy.",
    { optional: true }
  ),
  connection(
    "gw-conn-upstream-error",
    "upstream-client",
    "error-handler",
    "failure-flow",
    "Transport failure",
    "Reports timeouts or resets that must become sanitized gateway errors."
  ),
  connection(
    "gw-conn-parser-error",
    "request-parser",
    "error-handler",
    "failure-flow",
    "Parse failure",
    "Short-circuits malformed requests before any policy or routing work."
  ),
  connection(
    "gw-conn-error-response",
    "error-handler",
    "response-handler",
    "failure-flow",
    "Error response",
    "Routes the sanitized error envelope through the same response path."
  ),
];

const stages = [
  stage(
    "ingress-accept",
    1,
    "Accept and Parse Request",
    "mandatory",
    ["request-listener", "request-parser"],
    ["gw-conn-listener-parser"],
    "The listener admits a client connection and the parser produces one normalized request object.",
    ["REQUEST_RECEIVED"],
    [0.9, 1]
  ),
  stage(
    "authenticate",
    2,
    "Authenticate Caller",
    "optional-configurable",
    ["authentication-filter"],
    ["gw-conn-parser-auth"],
    "When identity termination is enabled, credentials are verified and a principal is attached.",
    ["PROCESSING_STARTED"],
    [0.15, 0.35]
  ),
  stage(
    "authorize",
    3,
    "Authorize Route",
    "optional-configurable",
    ["authorization-filter"],
    ["gw-conn-auth-authz"],
    "When route policy is enabled, the principal is checked against the requested operation.",
    ["PROCESSING_STARTED"],
    [0.1, 0.25]
  ),
  stage(
    "rate-limit-decision",
    4,
    "Check Rate Limit",
    "optional-configurable",
    ["rate-limiter"],
    ["gw-conn-authz-rate", "gw-conn-rate-router"],
    "A configured limiter admits or throttles the request based on the caller's remaining quota.",
    ["PROCESSING_STARTED", "QUEUE_UPDATED"],
    [0.05, 0.2]
  ),
  stage(
    "route-request",
    5,
    "Resolve Route and Strategy",
    "mandatory",
    ["request-router", "routing-strategy"],
    ["gw-conn-rate-router", "gw-conn-router-strategy"],
    "The router matches path, host, and method, then the strategy produces the effective upstream plan.",
    ["REQUEST_RECEIVED", "REQUEST_FORWARDED"],
    [0.35, 0.6]
  ),
  stage(
    "resilience-check",
    6,
    "Check Circuit Breaker",
    "optional-configurable",
    ["circuit-breaker"],
    ["gw-conn-router-circuit", "gw-conn-circuit-strategy"],
    "When enabled, the breaker gates the selected upstream before any connection is checked out.",
    ["NODE_FAILURE"],
    [0.02, 0.15]
  ),
  stage(
    "upstream-dispatch",
    7,
    "Dispatch to Upstream",
    "mandatory",
    ["connection-pool", "upstream-client"],
    ["gw-conn-circuit-pool", "gw-conn-pool-upstream"],
    "A pooled connection is checked out and the upstream client performs the outbound call.",
    ["REQUEST_FORWARDED"],
    [0.55, 0.85]
  ),
  stage(
    "response-return",
    8,
    "Return Response",
    "mandatory",
    ["response-handler"],
    ["gw-conn-upstream-response"],
    "The upstream response is normalized and streamed back to the waiting client.",
    ["RESPONSE_RECEIVED", "RESPONSE_RETURNED"],
    [0.7, 1]
  ),
  stage(
    "invalid-request",
    9,
    "Reject Invalid Request",
    "failure-path",
    ["request-parser", "error-handler"],
    ["gw-conn-parser-error"],
    "Parse failures bypass policy and routing and become a sanitized client error.",
    ["REQUEST_DROPPED"],
    [0, 0.08]
  ),
  stage(
    "throttled-request",
    10,
    "Reject Throttled Request",
    "failure-path",
    ["rate-limiter", "error-handler"],
    ["gw-conn-rate-error"],
    "Requests without remaining quota are rejected with retry guidance instead of reaching upstreams.",
    ["REQUEST_DROPPED"],
    [0, 0.1]
  ),
  stage(
    "upstream-failure",
    11,
    "Isolate Upstream Failure",
    "failure-path",
    ["circuit-breaker", "upstream-client", "error-handler", "response-handler"],
    ["gw-conn-circuit-error", "gw-conn-upstream-error", "gw-conn-error-response"],
    "Breaker trips or transport errors short-circuit to a structured error response while the upstream recovers.",
    ["NODE_FAILURE", "REQUEST_DROPPED"],
    [0.02, 0.18]
  ),
];

const dependencies = [
  dependency(
    "gw-dep-router-registry",
    "request-router",
    "routing-strategy",
    "config",
    "The router's matched route is interpreted using the currently configured routing strategy."
  ),
  dependency(
    "gw-dep-circuit-config",
    "circuit-breaker",
    "upstream-client",
    "runtime",
    "Breaker state gates whether the upstream client is allowed to open a new call."
  ),
  dependency(
    "gw-dep-pool-upstream",
    "connection-pool",
    "upstream-client",
    "interface",
    "The client depends on the pool's checkout interface for every outbound connection."
  ),
  dependency(
    "gw-dep-ratelimit-store",
    "rate-limiter",
    "error-handler",
    "config",
    "Throttle policy and retry metadata must agree on the client-facing error contract."
  ),
  dependency(
    "gw-dep-response-error",
    "error-handler",
    "response-handler",
    "interface",
    "Both success and failure paths share the response handler's serialization contract."
  ),
];

export const apiGatewayBlueprint = {
  id: "lld-api-gateway",
  parentHldComponentIds: ["api-gateway"],
  parentComponentTypeHint: "APIGateway",
  hierarchyLevel: 1,
  title: "API Gateway Internals",
  subtitle: "Ingress policy, routing, resilience, and upstream dispatch",
  description:
    "A conceptual tour of a reverse-proxy API gateway: requests are accepted, parsed, optionally authenticated, authorized, and rate limited, then routed through a resilience check to an upstream connection pool and back through a normalized response path.",
  responsibility:
    "Terminate client traffic, enforce cross-cutting ingress policy, and route each request to the correct upstream service while isolating upstream failures.",
  conceptualDistinctionNote:
    "This is a conceptual gateway, not one vendor's product. Auth, rate limiting, and circuit breaking are configurable capabilities that may be disabled or delegated to an edge, mesh, or identity service.",
  learningObjectives: [
    "Trace a request from listener acceptance through parsing, policy, routing, and upstream dispatch.",
    "Explain why authentication, authorization, rate limiting, and circuit breaking are optional configurable capabilities.",
    "Distinguish route matching from the routing strategy and from upstream connection management.",
    "Recognise where failures are contained and converted into consistent client errors.",
  ],
  visualLayout: {
    sheetSize: 36,
    tierLabels: [
      tierLabel("Ingress", [-5.1, 0.2, -6.4]),
      tierLabel("Policy", [-5.1, 0.2, -2.6]),
      tierLabel("Routing & Resilience", [-5.1, 0.2, 1.2]),
      tierLabel("Upstream & Response", [-5.1, 0.2, 5.0]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "gw-iface-public",
      name: "Public HTTP API",
      kind: "inbound",
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      contractSummary:
        "Client-facing HTTP surface that accepts REST requests and returns normalized status, headers, and JSON or streamed bodies.",
    },
    {
      id: "gw-iface-upstream",
      name: "Upstream Service Contract",
      kind: "outbound",
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      contractSummary:
        "Pooled HTTP contract used to call registered upstream services with deadlines and correlation metadata.",
    },
    {
      id: "gw-iface-filter",
      name: "Filter Chain SPI",
      kind: "internal-spi",
      methods: ["authenticate", "authorize", "rateLimit", "rewrite"],
      contractSummary:
        "Internal extension point where optional policy filters observe or short-circuit an admitted request.",
    },
  ],
  processingStages: stages,
  dependencies,
  simulationMapping: {
    hldNodeIds: ["api-gateway"],
    supportedScenarios: LESSON_SCENARIOS,
    metricsSourceNote: METRICS_SOURCE_NOTE,
    eventToStageRules: [
      {
        eventType: "REQUEST_RECEIVED",
        stageId: "ingress-accept",
        note: "An HLD request arriving at the gateway activates listener acceptance and parsing.",
      },
      {
        eventType: "PROCESSING_STARTED",
        stageId: "authenticate",
        note: "Processing start projects onto the configured identity and policy checks.",
      },
      {
        eventType: "REQUEST_FORWARDED",
        stageId: "upstream-dispatch",
        note: "Forwarding from the gateway node activates the pooled upstream call stage.",
      },
      {
        eventType: "RESPONSE_RECEIVED",
        stageId: "response-return",
        note: "An upstream response entering the gateway activates the response normalization stage.",
      },
      {
        eventType: "RESPONSE_RETURNED",
        stageId: "response-return",
        note: "A completed response projects onto the client return path.",
      },
      {
        eventType: "QUEUE_UPDATED",
        stageId: "rate-limit-decision",
        note: "Queue pressure projects onto limiter and admission behavior without inventing counters.",
      },
      {
        eventType: "REQUEST_DROPPED",
        stageId: "throttled-request",
        note: "Dropped requests project onto the throttling or invalid-request failure path.",
      },
      {
        eventType: "NODE_FAILURE",
        stageId: "upstream-failure",
        note: "An upstream failure event activates breaker isolation and the error response path.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("gw-quiz-router", {
      question: "What is the Request Router primarily responsible for?",
      correctLabel:
        "Selecting the upstream service or handler by matching the request against routing rules.",
      distractors: [
        "Parsing raw HTTP bytes into headers and a body.",
        "Storing the client's session state for later requests.",
      ],
      feedbackCorrect:
        "Correct. The router owns route matching and upstream resolution, not byte parsing or session storage.",
      feedbackWrong:
        "Review the router stage: its job is to map an already-parsed request to a concrete upstream destination.",
      explanation:
        "The request router uses path, method, host, and policy attributes to choose a route and resolve an upstream. Parsing belongs to the parser, and session storage belongs to a session store or the service itself.",
    }),
    quiz("gw-quiz-rate-limit", {
      question: "Why does a gateway apply rate limiting?",
      correctLabel:
        "To bound how much traffic one caller or tenant can send so shared capacity remains available.",
      distractors: [
        "To encrypt request bodies before they reach the upstream.",
        "To permanently block any client that has ever retried a request.",
      ],
      feedbackCorrect:
        "Correct. Rate limiting protects shared pools and upstreams from noisy-neighbor and retry-storm effects.",
      feedbackWrong:
        "Rate limiting is about bounded admission over time, not encryption or permanent bans.",
      explanation:
        "A limiter admits requests only while a caller's quota remains and rejects excess traffic with a throttling response, preserving capacity for other callers.",
    }),
    quiz("gw-quiz-breaker", {
      question: "What does an open circuit breaker protect?",
      correctLabel:
        "It fails fast for an unhealthy upstream so threads, connections, and queue capacity are not exhausted.",
      distractors: [
        "It increases retry counts so every failed call is attempted again immediately.",
        "It reorders requests to guarantee strict global fairness.",
      ],
      feedbackCorrect:
        "Correct. An open circuit stops amplification of a dependency failure while recovery is attempted.",
      feedbackWrong:
        "A breaker reduces calls to a failing dependency; it does not multiply retries or provide fairness scheduling.",
      explanation:
        "After repeated failures the breaker opens and rejects calls immediately. After a cool-down, limited half-open probes test recovery before traffic resumes.",
    }),
  ],
} satisfies LLDBlueprint;
