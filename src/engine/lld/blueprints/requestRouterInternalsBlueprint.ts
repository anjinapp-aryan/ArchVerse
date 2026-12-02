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
      id: "route-table",
      name: "Route Table",
      shortLabel: "Routes",
      role: "registry",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Stores the declarative route definitions that associate path, method, host, and header predicates with an upstream target.",
      whyItExists:
        "Keeping routes as data lets operators add, remove, or reorder endpoints without changing the matching or forwarding code.",
      inputs: ["Route definitions", "Configuration reload signal"],
      outputs: ["Candidate route set", "Route precedence metadata"],
      dependencies: ["Configuration store", "Route version"],
      processingBehavior:
        "Loads and versions route definitions, then exposes the candidate set for the current request's path and method.",
      failureConditions: [
        "A malformed route is published and shadows a valid route",
        "Reload leaves the table partially updated",
      ],
      relatedConcepts: ["Route table", "Configuration reload", "Versioning"],
      stageIds: ["load-routes", "match-path"],
    },
    0,
    3
  ),
  component(
    {
      id: "path-matcher",
      name: "Path Matcher",
      shortLabel: "Matcher",
      role: "filter",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Evaluates request predicates against candidate routes and returns every route whose path, method, and host match.",
      whyItExists:
        "Matching is separate from precedence so the system can report ambiguity and choose deterministically instead of depending on declaration order.",
      inputs: ["Inbound request", "Candidate route set"],
      outputs: ["Matched route candidates", "Match diagnostics"],
      dependencies: ["Route table", "Path grammar"],
      processingBehavior:
        "Normalizes the request path, compares it with each route pattern, and collects matching candidates with their specificity scores.",
      failureConditions: [
        "No route matches the request path",
        "Two patterns have indistinguishable specificity",
      ],
      relatedConcepts: ["Path matching", "Route specificity", "Ambiguity"],
      stageIds: ["match-path"],
    },
    1,
    3
  ),
  component(
    {
      id: "precedence-resolver",
      name: "Precedence Resolver",
      shortLabel: "Precedence",
      role: "planner",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Selects the winning route from the candidate set using explicit precedence rules such as exact path before prefix and higher specificity first.",
      whyItExists:
        "A deterministic winner prevents the same request from routing differently across gateway replicas or restarts.",
      inputs: ["Matched route candidates", "Precedence policy"],
      outputs: ["Winning route", "Tie-break explanation"],
      dependencies: ["Precedence policy", "Route specificity scores"],
      processingBehavior:
        "Sorts candidates by precedence, resolves ties with a stable identifier, and emits the winning route plus an explanation for inspection.",
      failureConditions: [
        "Precedence policy changes without a migration note",
        "A tie-break falls back to a non-deterministic ordering",
      ],
      relatedConcepts: ["Precedence", "Determinism", "Tie-breaking"],
      stageIds: ["match-path", "resolve-upstream"],
    },
    2,
    3
  ),
  component(
    {
      id: "upstream-registry",
      name: "Upstream Registry",
      shortLabel: "Upstreams",
      role: "registry",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Resolves a winning route's upstream name to a live set of endpoints and healthy targets.",
      whyItExists:
        "Routes should reference logical upstreams rather than hard-coded hosts so discovery, health, and failover can evolve independently.",
      inputs: ["Winning route", "Discovery and health data"],
      outputs: ["Resolved upstream", "Healthy target set"],
      dependencies: ["Service discovery", "Health checks"],
      processingBehavior:
        "Looks up the logical upstream, filters unhealthy endpoints, and returns the resolved target set to the forwarding plan.",
      failureConditions: [
        "Registry returns no healthy targets for an upstream",
        "Route points at an upstream that no longer exists",
      ],
      relatedConcepts: ["Service discovery", "Logical upstream", "Health filtering"],
      stageIds: ["load-routes", "resolve-upstream"],
    },
    3,
    3
  ),
  component(
    {
      id: "rewrite-engine",
      name: "Rewrite Engine",
      shortLabel: "Rewrites",
      role: "adapter",
      visualPrimitiveType: "APIGateway",
      responsibility:
        "Applies path, header, and host rewrites declared on the winning route so the upstream receives the contract it expects.",
      whyItExists:
        "Front-end routes and upstream contracts change at different rates; rewrites decouple them without requiring client or service changes.",
      inputs: ["Winning route", "Resolved upstream target"],
      outputs: ["Effective upstream request plan"],
      dependencies: ["Rewrite rules", "Header allowlist"],
      processingBehavior:
        "Applies the route's rewrite rules in declaration order, validates the final path and headers, and returns the forwarding plan.",
      failureConditions: [
        "Conflicting rewrites produce an ambiguous target path",
        "A rewrite strips a required authentication header",
      ],
      relatedConcepts: ["Path rewrite", "Header transformation", "Upstream contract"],
      stageIds: ["resolve-upstream", "build-plan"],
    },
    4,
    3
  ),
];

const connections = [
  connection(
    "rr-conn-table-matcher",
    "route-table",
    "path-matcher",
    "data-flow",
    "Candidate routes",
    "The matcher compares each request against the route table's candidate set."
  ),
  connection(
    "rr-conn-matcher-precedence",
    "path-matcher",
    "precedence-resolver",
    "control-flow",
    "Match candidates",
    "The precedence resolver receives every route that matched the request."
  ),
  connection(
    "rr-conn-table-registry",
    "route-table",
    "upstream-registry",
    "dependency",
    "Upstream reference",
    "Route definitions name logical upstreams that the registry resolves to live targets."
  ),
  connection(
    "rr-conn-precedence-registry",
    "precedence-resolver",
    "upstream-registry",
    "control-flow",
    "Winning route",
    "The winning route's upstream name is resolved against the registry."
  ),
  connection(
    "rr-conn-registry-rewrite",
    "upstream-registry",
    "rewrite-engine",
    "data-flow",
    "Resolved target",
    "The rewrite engine receives the resolved upstream target and applies route rewrites."
  ),
];

const stages = [
  stage(
    "load-routes",
    1,
    "Load Route Definitions",
    "mandatory",
    ["route-table", "upstream-registry"],
    ["rr-conn-table-registry"],
    "Versioned route definitions and their logical upstream references are loaded for matching.",
    ["REQUEST_RECEIVED"],
    [0.75, 1]
  ),
  stage(
    "match-path",
    2,
    "Match Request Path",
    "mandatory",
    ["route-table", "path-matcher", "precedence-resolver"],
    ["rr-conn-table-matcher", "rr-conn-matcher-precedence"],
    "The request is compared against candidate routes and the winner is chosen by explicit precedence.",
    ["REQUEST_RECEIVED", "PROCESSING_STARTED"],
    [0.45, 0.8]
  ),
  stage(
    "resolve-upstream",
    3,
    "Resolve Upstream Targets",
    "mandatory",
    ["precedence-resolver", "upstream-registry", "rewrite-engine"],
    ["rr-conn-precedence-registry", "rr-conn-registry-rewrite"],
    "The winning route's logical upstream is resolved to healthy endpoints and rewritten into the upstream contract.",
    ["PROCESSING_STARTED", "PROCESSING_COMPLETED", "REQUEST_FORWARDED"],
    [0.2, 0.55]
  ),
  stage(
    "build-plan",
    4,
    "Build Forwarding Plan",
    "mandatory",
    ["rewrite-engine"],
    [],
    "The validated rewrite result becomes the immutable forwarding plan handed to the proxy layer.",
    ["REQUEST_FORWARDED"],
    [0.05, 0.25]
  ),
];

const dependencies = [
  dependency(
    "rr-dep-matcher-table",
    "path-matcher",
    "route-table",
    "data",
    "The matcher can only evaluate the route data currently loaded in the table."
  ),
  dependency(
    "rr-dep-precedence-matcher",
    "precedence-resolver",
    "path-matcher",
    "interface",
    "The resolver consumes the candidate set produced by the matcher contract."
  ),
  dependency(
    "rr-dep-registry-discovery",
    "upstream-registry",
    "route-table",
    "config",
    "Logical upstream names come from route definitions and must resolve to live targets."
  ),
  dependency(
    "rr-dep-rewrite-registry",
    "rewrite-engine",
    "upstream-registry",
    "runtime",
    "Rewrites are applied against the resolved upstream contract and target."
  ),
];

export const requestRouterInternalsBlueprint = {
  id: "lld-request-router-internals",
  parentHldComponentIds: ["api-gateway"],
  parentComponentTypeHint: "APIGateway",
  hierarchyLevel: 2,
  title: "Request Router Internals",
  subtitle: "Route loading, matching, precedence, upstream resolution, and rewrites",
  description:
    "A level-2 blueprint of the API gateway's request router: versioned routes are loaded, matched against the request, resolved to a deterministic winner, mapped to healthy upstream targets, and rewritten into the forwarding plan.",
  responsibility:
    "Turn an inbound request into a deterministic upstream forwarding plan while keeping route data, matching, precedence, discovery, and rewrites independently inspectable.",
  conceptualDistinctionNote:
    "This is a conceptual router internals view, not a vendor configuration. Precedence and rewrite behavior are configurable capabilities; the separation between matching and resolution is the general concept.",
  learningObjectives: [
    "Sequence route loading, path matching, precedence resolution, upstream resolution, and rewriting.",
    "Explain why matching and precedence are separate decisions.",
    "Describe what happens when no route matches or no healthy upstream exists.",
  ],
  visualLayout: {
    sheetSize: 28,
    tierLabels: [
      tierLabel("Route Data", [-5.1, 0.2, -6.2]),
      tierLabel("Matching & Precedence", [-5.1, 0.2, -2.4]),
      tierLabel("Upstream & Rewrites", [-5.1, 0.2, 1.4]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "rr-iface-match",
      name: "Route Match SPI",
      kind: "internal-spi",
      methods: ["match", "scoreSpecificity", "listCandidates"],
      contractSummary:
        "Internal contract that returns candidate routes and their specificity for one request.",
    },
    {
      id: "rr-iface-resolve",
      name: "Upstream Resolver SPI",
      kind: "internal-spi",
      methods: ["resolveUpstream", "listHealthyTargets"],
      contractSummary:
        "Internal contract that maps a logical upstream name to healthy endpoints.",
    },
    {
      id: "rr-iface-forward",
      name: "Forwarding Plan",
      kind: "outbound",
      methods: ["buildPlan", "validatePlan"],
      contractSummary:
        "Immutable plan describing the target, path, and headers the proxy layer will use.",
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
        stageId: "match-path",
        note: "An actual request at the gateway activates path matching against the current route table.",
      },
      {
        eventType: "PROCESSING_STARTED",
        stageId: "resolve-upstream",
        note: "Gateway processing projects onto upstream resolution for the winning route.",
      },
      {
        eventType: "REQUEST_FORWARDED",
        stageId: "build-plan",
        note: "Only a real forwarded request produces an active forwarding plan.",
      },
      {
        eventType: "REQUEST_DROPPED",
        stageId: "match-path",
        note: "A dropped request projects onto a failed match or resolution decision.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("rr-quiz-precedence", {
      question: "Why resolve route precedence after matching instead of during matching?",
      correctLabel:
        "Matching can report every candidate, while precedence applies a deterministic, explainable winner rule.",
      distractors: [
        "Matching cannot compare more than one route at a time.",
        "Precedence resolution loads the route table from disk on every request.",
      ],
      feedbackCorrect:
        "Correct. Separating the two keeps candidate reporting and winner selection independently testable.",
      feedbackWrong:
        "Matching collects candidates; precedence decides the winner deterministically.",
      explanation:
        "Splitting the steps lets the gateway surface ambiguity and apply explicit tie-break rules without hiding them inside pattern comparison.",
    }),
  ],
} satisfies LLDBlueprint;
