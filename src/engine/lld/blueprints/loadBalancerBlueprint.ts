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
      id: "frontend-listener",
      name: "Frontend Listener",
      shortLabel: "Frontend",
      role: "listener",
      visualPrimitiveType: "LoadBalancer",
      responsibility:
        "Accepts client connections on the load balancer's virtual address and opens an internal session for each request or stream.",
      whyItExists:
        "The frontend decouples public connection handling from backend selection so clients see one stable endpoint while backends change.",
      inputs: ["Client TCP/TLS connection", "Virtual IP and listener configuration"],
      outputs: ["Admitted client session", "Request metadata"],
      dependencies: ["TLS certificate material", "Virtual IP routing"],
      processingBehavior:
        "Completes handshakes, applies connection limits, and forwards the request head to the connection manager without choosing a backend yet.",
      failureConditions: [
        "Listener backlog saturation during connection bursts",
        "Certificate or virtual-address misconfiguration",
      ],
      relatedConcepts: ["Virtual IP", "TLS termination", "Connection admission"],
      stageIds: ["accept-connection"],
    },
    0
  ),
  component(
    {
      id: "connection-manager",
      name: "Connection Manager",
      shortLabel: "Conn Mgr",
      role: "handler",
      visualPrimitiveType: "LoadBalancer",
      responsibility:
        "Tracks each client session end to end, correlating the inbound request with the selected backend response.",
      whyItExists:
        "A per-request state holder is needed so responses can be matched to the correct client connection after asynchronous backend selection.",
      inputs: ["Admitted client session", "Backend response"],
      outputs: ["Request dispatch context", "Client response"],
      dependencies: ["Frontend listener", "Backend connection pool"],
      processingBehavior:
        "Allocates a request context, waits for backend selection and completion, and writes the response back to the original client session.",
      failureConditions: [
        "Session state lost during a process restart",
        "Backend response arrives after the client has disconnected",
      ],
      relatedConcepts: ["Session correlation", "Streaming", "Graceful drain"],
      stageIds: ["accept-connection", "response-return"],
    },
    1
  ),
  component(
    {
      id: "backend-registry",
      name: "Backend Registry",
      shortLabel: "Registry",
      role: "registry",
      responsibility:
        "Maintains the authoritative set of backend instances, their weights, zones, and current health status.",
      whyItExists:
        "Algorithm selectors need one consistent view of eligible backends so scaling, draining, and zone changes are reflected everywhere.",
      inputs: ["Health probe results", "Service discovery updates"],
      outputs: ["Eligible backend set", "Backend metadata"],
      dependencies: ["Health checker", "Service discovery or static configuration"],
      processingBehavior:
        "Adds and removes instances as discovery changes, applies health status and drain flags, and supplies only eligible backends to the strategy.",
      failureConditions: [
        "Stale discovery data includes terminated instances",
        "Registry split-brain produces inconsistent backend sets",
      ],
      relatedConcepts: ["Service discovery", "Weighted backends", "Draining"],
      stageIds: ["health-aware-registry"],
    },
    2
  ),
  component(
    {
      id: "health-checker",
      name: "Health Checker",
      shortLabel: "Health",
      role: "validator",
      classification: "configurable-capability",
      configuredNote:
        "Active probes, passive outlier detection, or both may be configured per backend pool.",
      responsibility:
        "Probes backend liveness and readiness and publishes health transitions into the registry.",
      whyItExists:
        "Without independent health evidence the balancer would keep sending traffic to instances that are down or still warming up.",
      inputs: ["Backend probe targets", "Probe interval and timeout settings"],
      outputs: ["Health status transitions", "Probe latency samples"],
      dependencies: ["Backend health endpoint", "Outlier detection thresholds"],
      processingBehavior:
        "Runs periodic probes, marks consecutive failures as unhealthy, and restores an instance only after successful readiness checks.",
      failureConditions: [
        "Probe endpoint is too shallow to detect application failure",
        "Aggressive thresholds flap healthy backends out of rotation",
      ],
      relatedConcepts: ["Readiness", "Outlier detection", "Failure domains"],
      stageIds: ["health-aware-registry", "failover"],
    },
    3
  ),
  component(
    {
      id: "routing-strategy",
      name: "Routing Strategy",
      shortLabel: "Strategy",
      role: "strategy",
      visualPrimitiveType: "LoadBalancer",
      responsibility:
        "Owns the configured selection policy and asks exactly one algorithm selector to choose among healthy backends.",
      whyItExists:
        "The strategy is the stable seam between policy configuration and interchangeable algorithms, so operators can switch scheduling without changing the data plane.",
      inputs: ["Eligible backend set", "Active strategy configuration"],
      outputs: ["Selected backend", "Selection rationale"],
      dependencies: ["Backend registry", "Algorithm selector configuration"],
      processingBehavior:
        "Reads the configured algorithm, delegates the choice to that single selector, and records the selected backend for dispatch.",
      failureConditions: [
        "Configured algorithm name is unknown or unset",
        "Strategy receives an empty eligible backend set",
      ],
      relatedConcepts: ["Algorithm selection", "Traffic policy", "Canary weights"],
      stageIds: ["strategy-configuration", "backend-selection"],
    },
    4
  ),
  component(
    {
      id: "round-robin-selector",
      name: "Round-Robin Selector",
      shortLabel: "Round Robin",
      role: "strategy",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Available as one selectable algorithm; it is dormant unless round-robin is the active strategy.",
      responsibility:
        "Selects healthy backends in rotation so consecutive requests are distributed evenly across the eligible set.",
      whyItExists:
        "Round robin is a simple, predictable default when backends are homogeneous and request costs are similar.",
      inputs: ["Eligible backend set", "Rotation cursor"],
      outputs: ["Next backend in rotation"],
      dependencies: ["Backend registry ordering", "Shared selection cursor"],
      processingBehavior:
        "Advances a cursor over the eligible list and returns the next backend, skipping instances marked unhealthy or draining.",
      failureConditions: [
        "Cursor state is lost on restart, briefly skewing distribution",
        "Heterogeneous backend capacity makes even rotation suboptimal",
      ],
      relatedConcepts: ["Even distribution", "Stateless rotation", "Homogeneous capacity"],
      stageIds: ["strategy-configuration"],
    },
    5
  ),
  component(
    {
      id: "weighted-selector",
      name: "Weighted Selector",
      shortLabel: "Weighted",
      role: "strategy",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Available as one selectable algorithm; weights may represent capacity, zone preference, or canary share.",
      responsibility:
        "Selects backends in proportion to configured weights rather than uniformly.",
      whyItExists:
        "Real fleets are heterogeneous; weighting lets larger or healthier instances absorb proportionally more traffic.",
      inputs: ["Weighted backend set", "Random or smooth weighted state"],
      outputs: ["Backend chosen by weight"],
      dependencies: ["Backend weights", "Smooth weighted round-robin state"],
      processingBehavior:
        "Applies smooth weighted round-robin or weighted random selection so the observed distribution converges on the configured ratios.",
      failureConditions: [
        "Weights drift out of sync with real backend capacity",
        "Zero-weight backends accidentally remain eligible",
      ],
      relatedConcepts: ["Weighted round robin", "Canary", "Capacity matching"],
      stageIds: ["strategy-configuration"],
    },
    6
  ),
  component(
    {
      id: "least-connections-selector",
      name: "Least-Connections Selector",
      shortLabel: "Least Conn",
      role: "strategy",
      classification: "configurable-capability",
      optional: true,
      configuredNote:
        "Available as one selectable algorithm; useful for long-lived or highly variable request costs.",
      responsibility:
        "Chooses the eligible backend with the fewest in-flight requests, optionally scaled by weight.",
      whyItExists:
        "When request durations vary widely, connection count is a better load signal than request count or rotation.",
      inputs: ["Per-backend in-flight counts", "Eligible backend set"],
      outputs: ["Least-loaded backend"],
      dependencies: ["Real-time connection accounting", "Backend weights"],
      processingBehavior:
        "Compares in-flight counts across healthy backends and selects the minimum, using weighted least connections when weights are configured.",
      failureConditions: [
        "In-flight counters lag behind reality after crashes",
        "A slow backend accumulates connections and is incorrectly avoided or overloaded",
      ],
      relatedConcepts: ["In-flight requests", "Adaptive balancing", "Tail latency"],
      stageIds: ["strategy-configuration"],
    },
    7
  ),
  component(
    {
      id: "backend-connection-pool",
      name: "Backend Connection Pool",
      shortLabel: "Backend Pool",
      role: "pool",
      responsibility:
        "Maintains warm connections to each backend and checks out a connection to the selected instance.",
      whyItExists:
        "Per-backend pooling avoids connection churn and lets the balancer reuse upstream capacity efficiently.",
      inputs: ["Selected backend", "Pool limits per backend"],
      outputs: ["Backend connection", "Pool utilization metrics"],
      dependencies: ["Backend endpoints", "Keep-alive configuration"],
      processingBehavior:
        "Selects or opens a connection to the chosen backend, forwards the request, and returns the connection after the response completes.",
      failureConditions: [
        "Pool exhausted for the selected backend",
        "Backend closes keep-alive connections during a request",
      ],
      relatedConcepts: ["Keep-alive", "Per-backend pools", "Connection draining"],
      stageIds: ["backend-selection", "response-return", "failover"],
    },
    8
  ),
  component(
    {
      id: "failure-handler",
      name: "Failure Handler",
      shortLabel: "Failures",
      role: "handler",
      responsibility:
        "Applies retry, failover, or fail-fast behavior when a backend connection or health check fails.",
      whyItExists:
        "Failure policy should be explicit and observable instead of being scattered across listener, pool, and health-check code.",
      inputs: ["Backend failure signal", "Retry and failover policy"],
      outputs: ["Retry or alternate-backend action", "Client error response", "Failure metrics"],
      dependencies: ["Backend registry", "Retry budget configuration"],
      processingBehavior:
        "Classifies the failure, retries idempotent requests on another healthy backend when allowed, or returns a controlled error after the budget is spent.",
      failureConditions: [
        "Retry storm overwhelms remaining healthy backends",
        "All backends are unhealthy, leaving no alternate target",
      ],
      relatedConcepts: ["Retry budget", "Failover", "Outlier ejection"],
      stageIds: ["failover"],
    },
    9
  ),
];

const connections = [
  connection(
    "lb-conn-frontend-conn",
    "frontend-listener",
    "connection-manager",
    "data-flow",
    "Admitted session",
    "Hands the accepted client session to the request correlation layer."
  ),
  connection(
    "lb-conn-conn-registry",
    "connection-manager",
    "backend-registry",
    "dependency",
    "Eligible target request",
    "The connection manager asks the registry for the current eligible backend set."
  ),
  connection(
    "lb-conn-conn-health",
    "connection-manager",
    "health-checker",
    "dependency",
    "Health context",
    "Exposes the active backend pool so probes target the same instances serving traffic."
  ),
  connection(
    "lb-conn-health-registry",
    "health-checker",
    "backend-registry",
    "control-flow",
    "Health transitions",
    "Publishes healthy, degraded, and draining transitions into the registry."
  ),
  connection(
    "lb-conn-registry-health",
    "backend-registry",
    "health-checker",
    "control-flow",
    "Probe targets",
    "Supplies newly discovered instances to the health checker for probing."
  ),
  connection(
    "lb-conn-registry-strategy",
    "backend-registry",
    "routing-strategy",
    "data-flow",
    "Eligible backends",
    "Provides only healthy, non-draining instances to the active strategy."
  ),
  connection(
    "lb-conn-strategy-rr",
    "routing-strategy",
    "round-robin-selector",
    "control-flow",
    "Round-robin request",
    "Used only when round robin is the configured algorithm.",
    { optional: true }
  ),
  connection(
    "lb-conn-strategy-weighted",
    "routing-strategy",
    "weighted-selector",
    "control-flow",
    "Weighted request",
    "Used only when weighted selection is the configured algorithm.",
    { optional: true }
  ),
  connection(
    "lb-conn-strategy-lc",
    "routing-strategy",
    "least-connections-selector",
    "control-flow",
    "Least-connections request",
    "Used only when least-connections is the configured algorithm.",
    { optional: true }
  ),
  connection(
    "lb-conn-rr-strategy",
    "round-robin-selector",
    "routing-strategy",
    "return-flow",
    "Rotated backend",
    "Returns the next backend from the rotation.",
    { optional: true, sourcePortId: "sig", targetPortId: "sig" }
  ),
  connection(
    "lb-conn-weighted-strategy",
    "weighted-selector",
    "routing-strategy",
    "return-flow",
    "Weighted backend",
    "Returns the backend chosen by the weight distribution.",
    { optional: true, sourcePortId: "sig", targetPortId: "sig" }
  ),
  connection(
    "lb-conn-lc-strategy",
    "least-connections-selector",
    "routing-strategy",
    "return-flow",
    "Least-loaded backend",
    "Returns the backend with the fewest in-flight requests.",
    { optional: true, sourcePortId: "sig", targetPortId: "sig" }
  ),
  connection(
    "lb-conn-strategy-pool",
    "routing-strategy",
    "backend-connection-pool",
    "data-flow",
    "Selected backend",
    "Commits the chosen backend to the pool for connection checkout."
  ),
  connection(
    "lb-conn-pool-conn",
    "backend-connection-pool",
    "connection-manager",
    "return-flow",
    "Backend response",
    "Returns the backend response to the waiting client session."
  ),
  connection(
    "lb-conn-pool-failure",
    "backend-connection-pool",
    "failure-handler",
    "failure-flow",
    "Connection failure",
    "Reports checkout, timeout, or reset failures for retry or fail-fast handling."
  ),
  connection(
    "lb-conn-health-failure",
    "health-checker",
    "failure-handler",
    "failure-flow",
    "Unhealthy backend",
    "Evicts failing instances and triggers failover if no healthy target remains."
  ),
];

const stages = [
  stage(
    "accept-connection",
    1,
    "Accept Client Connection",
    "mandatory",
    ["frontend-listener", "connection-manager"],
    ["lb-conn-frontend-conn"],
    "The frontend admits the client and the connection manager allocates request correlation state.",
    ["REQUEST_RECEIVED"],
    [0.85, 1]
  ),
  stage(
    "health-aware-registry",
    2,
    "Maintain Health-Aware Backend Set",
    "mandatory",
    ["backend-registry", "health-checker"],
    ["lb-conn-conn-health", "lb-conn-health-registry", "lb-conn-registry-health"],
    "Discovery populates the registry while probes continuously update instance health and drain state.",
    ["PROCESSING_STARTED", "NODE_RECOVERED"],
    [0.4, 0.7]
  ),
  stage(
    "strategy-configuration",
    3,
    "Apply Configured Strategy",
    "optional-configurable",
    [
      "routing-strategy",
      "round-robin-selector",
      "weighted-selector",
      "least-connections-selector",
    ],
    [
      "lb-conn-registry-strategy",
      "lb-conn-strategy-rr",
      "lb-conn-strategy-weighted",
      "lb-conn-strategy-lc",
    ],
    "Exactly one algorithm selector is active according to configuration; the other selectors are dormant alternatives, never simultaneous executors.",
    ["PROCESSING_STARTED"],
    [0.25, 0.55]
  ),
  stage(
    "backend-selection",
    4,
    "Select Backend",
    "mandatory",
    ["routing-strategy", "backend-connection-pool"],
    [
      "lb-conn-rr-strategy",
      "lb-conn-weighted-strategy",
      "lb-conn-lc-strategy",
      "lb-conn-strategy-pool",
    ],
    "The active strategy returns one backend and the pool checks out a connection to that target.",
    ["REQUEST_FORWARDED"],
    [0.55, 0.8]
  ),
  stage(
    "response-return",
    5,
    "Return Backend Response",
    "mandatory",
    ["backend-connection-pool", "connection-manager"],
    ["lb-conn-pool-conn"],
    "The backend response flows back through the connection manager to the original client session.",
    ["RESPONSE_RECEIVED", "RESPONSE_RETURNED"],
    [0.75, 1]
  ),
  stage(
    "failover",
    6,
    "Handle Backend Failure",
    "failure-path",
    ["failure-handler", "health-checker", "backend-connection-pool"],
    ["lb-conn-pool-failure", "lb-conn-health-failure"],
    "Connection or health failures trigger controlled retry, alternative selection, or a fail-fast client error.",
    ["NODE_FAILURE", "REQUEST_DROPPED"],
    [0, 0.15]
  ),
];

const dependencies = [
  dependency(
    "lb-dep-registry-health",
    "backend-registry",
    "health-checker",
    "runtime",
    "The registry depends on live health transitions to exclude failing instances."
  ),
  dependency(
    "lb-dep-strategy-registry",
    "routing-strategy",
    "backend-registry",
    "data",
    "The strategy consumes the registry's eligible backend snapshot for every selection."
  ),
  dependency(
    "lb-dep-selector-config",
    "round-robin-selector",
    "routing-strategy",
    "config",
    "Selector availability and parameters are supplied by the active strategy configuration."
  ),
  dependency(
    "lb-dep-pool-endpoints",
    "backend-connection-pool",
    "backend-registry",
    "interface",
    "The pool resolves connection endpoints through the registry's instance contract."
  ),
  dependency(
    "lb-dep-failure-registry",
    "failure-handler",
    "backend-registry",
    "config",
    "Failover targets must respect the registry's health and drain state."
  ),
];

export const loadBalancerBlueprint = {
  id: "lld-load-balancer",
  parentHldComponentIds: ["load-balancer"],
  parentComponentTypeHint: "LoadBalancer",
  hierarchyLevel: 1,
  title: "Load Balancer Internals",
  subtitle: "Health-aware backend selection and connection distribution",
  description:
    "A conceptual L4/L7 load balancer: client connections are admitted, healthy backends are tracked, exactly one configured algorithm selects a target, and a per-backend pool forwards the request while failure policy handles unhealthy instances.",
  responsibility:
    "Distribute client traffic across healthy backend instances according to a configured algorithm while keeping selection, health, and connection management independent.",
  conceptualDistinctionNote:
    "This is a conceptual load balancer, not a specific vendor. Round-robin, weighted, and least-connections selectors are alternative configurable algorithms; only the configured one is active at a time.",
  learningObjectives: [
    "Trace connection acceptance, backend eligibility, algorithm selection, and response return.",
    "Explain why algorithm selectors are configuration alternatives rather than simultaneous stages.",
    "Describe how health checking changes the eligible backend set.",
    "Distinguish backend selection from per-backend connection pooling and failure policy.",
  ],
  visualLayout: {
    sheetSize: 36,
    tierLabels: [
      tierLabel("Client Edge", [-5.1, 0.2, -6.4]),
      tierLabel("Backend Awareness", [-5.1, 0.2, -2.6]),
      tierLabel("Selection Policy", [-5.1, 0.2, 1.2]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "lb-iface-virtual",
      name: "Virtual Service Endpoint",
      kind: "inbound",
      methods: ["connect", "http-request", "stream"],
      contractSummary:
        "Stable virtual address that accepts client traffic regardless of the number or identity of healthy backends.",
    },
    {
      id: "lb-iface-backend",
      name: "Backend Instance Contract",
      kind: "outbound",
      methods: ["connect", "request", "health-probe"],
      contractSummary:
        "Per-instance contract used for health probes, connection checkout, and request forwarding.",
    },
    {
      id: "lb-iface-strategy",
      name: "Algorithm Selector SPI",
      kind: "internal-spi",
      methods: ["selectBackend", "onFeedback", "reset"],
      contractSummary:
        "Internal interface implemented by each algorithm selector so the strategy can invoke exactly one of them.",
    },
  ],
  processingStages: stages,
  dependencies,
  simulationMapping: {
    hldNodeIds: ["load-balancer"],
    supportedScenarios: LESSON_SCENARIOS,
    metricsSourceNote: METRICS_SOURCE_NOTE,
    eventToStageRules: [
      {
        eventType: "REQUEST_RECEIVED",
        stageId: "accept-connection",
        note: "A request arriving at the load-balancer node activates frontend acceptance.",
      },
      {
        eventType: "PROCESSING_STARTED",
        stageId: "strategy-configuration",
        note: "Processing start projects onto the active algorithm configuration stage.",
      },
      {
        eventType: "REQUEST_FORWARDED",
        stageId: "backend-selection",
        note: "Forwarding from the balancer activates backend selection and pool checkout.",
      },
      {
        eventType: "RESPONSE_RETURNED",
        stageId: "response-return",
        note: "A completed response projects onto the backend return path.",
      },
      {
        eventType: "NODE_FAILURE",
        stageId: "failover",
        note: "A backend failure event activates health-driven failover handling.",
      },
      {
        eventType: "NODE_RECOVERED",
        stageId: "health-aware-registry",
        note: "A recovered backend is re-admitted to the eligible set.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("lb-quiz-strategy", {
      question:
        "How should round-robin, weighted, and least-connections selectors run in this blueprint?",
      correctLabel:
        "Exactly one is active according to configuration; the rest are dormant alternatives.",
      distractors: [
        "All three run for every request and their results are averaged.",
        "The listener picks one at random for each connection with no configuration.",
      ],
      feedbackCorrect:
        "Correct. They are interchangeable configuration choices, so only the configured selector executes.",
      feedbackWrong:
        "The selectors are alternatives. Running all of them would multiply work and produce conflicting targets.",
      explanation:
        "The routing strategy reads configuration and delegates to one selector. Operators switch algorithms without changing listener or pool code.",
    }),
    quiz("lb-quiz-health", {
      question: "What is the health checker's role in backend selection?",
      correctLabel:
        "It updates which instances are eligible so the selector only chooses healthy, ready backends.",
      distractors: [
        "It encrypts traffic between the balancer and each backend.",
        "It permanently pins each client to one backend for the session.",
      ],
      feedbackCorrect:
        "Correct. Health evidence gates eligibility before any algorithm runs.",
      feedbackWrong:
        "Health checking is about eligibility, not encryption or permanent session pinning.",
      explanation:
        "Probes and outlier detection mark instances unhealthy or draining. The registry removes them from the eligible set until recovery.",
    }),
    quiz("lb-quiz-least-conn", {
      question: "When is least-connections a better choice than round robin?",
      correctLabel:
        "When request durations vary widely and in-flight count reflects real load better than rotation.",
      distractors: [
        "When every backend has identical capacity and constant request cost.",
        "When the balancer has no way to observe backend health.",
      ],
      feedbackCorrect:
        "Correct. Least connections adapts to uneven request cost and slow backends.",
      feedbackWrong:
        "Round robin is usually fine for homogeneous, constant-cost workloads; least connections shines when load is uneven.",
      explanation:
        "Least connections selects the backend with the fewest active requests, which helps long-lived or variable-duration traffic avoid hot spots.",
    }),
  ],
} satisfies LLDBlueprint;
