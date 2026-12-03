import type { PrimitiveType } from "@/engine/primitives/primitiveTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

export interface ComponentLifecycleStage {
  readonly phase: "incoming" | "internal" | "outgoing";
  readonly label: string;
  readonly detail: string;
}

export interface ComponentInternalModuleRef {
  readonly partId: string;
  readonly name: string;
  readonly role: string;
  readonly lldModule?: string;
}

export interface ComponentFailureCase {
  readonly scenarioTag?: ScenarioPresetId;
  readonly trigger: string;
  readonly cascadeRisk: string;
  readonly mitigation: string;
}

export interface ComponentKnowledgeQuestion {
  readonly id: string;
  readonly question: string;
  readonly options: readonly {
    readonly id: string;
    readonly label: string;
    readonly feedback: string;
  }[];
  readonly correctOptionId: string;
  readonly explanation: string;
}

export interface ComponentLearningEntry {
  readonly primitiveType: PrimitiveType;
  readonly title: string;
  readonly tierLabel: string;
  readonly lldBlueprintId?: string;
  readonly lldBlueprintTitle?: string;
  /** A. What is this? */
  readonly whatIsThis: string;
  /** B. Why do we need it? */
  readonly whyWeNeedIt: string;
  /** C. How does it work? (numbered steps) */
  readonly howItWorks: readonly string[];
  /** D. Request lifecycle (incoming -> internal -> outgoing) */
  readonly requestLifecycle: readonly ComponentLifecycleStage[];
  /** E. Internal architecture (strictly grounded in ArchVerse primitives & LLD modules) */
  readonly internalArchitecture: {
    readonly summary: string;
    readonly modules: readonly ComponentInternalModuleRef[];
  };
  /** F. Real-world example */
  readonly realWorldExamples: readonly {
    readonly system: string;
    readonly context: string;
  }[];
  /** G. Failure scenarios */
  readonly failureScenarios: readonly ComponentFailureCase[];
  /** H. Performance considerations */
  readonly performanceConsiderations: {
    readonly latencyProfile: string;
    readonly throughputDriver: string;
    readonly primaryBottleneck: string;
    readonly scalingKnobs: readonly string[];
  };
  /** I. Interview perspective */
  readonly interviewPerspective: {
    readonly prompt: string;
    readonly tradeOffs: readonly string[];
  };
  /** J. Knowledge check */
  readonly knowledgeCheck: ComponentKnowledgeQuestion;
}

export const COMPONENT_LEARNING_GUIDE: Readonly<
  Record<PrimitiveType, ComponentLearningEntry>
> = {
  ClientCluster: {
    primitiveType: "ClientCluster",
    title: "Client Cluster (Browser & Edge Terminals)",
    tierLabel: "ENTRY TIER",
    whatIsThis:
      "The Client Cluster represents concurrent user browsers, mobile apps, and SDK terminals where every HTTP/HTTPS request originates and every user-facing response terminates.",
    whyWeNeedIt:
      "Distributed backends cannot execute inside user devices due to security, shared state, and data scale. Modeling the client boundary explicitly separates untrusted public ingress from internal service tiers.",
    howItWorks: [
      "A user action constructs an HTTP method, path, headers (Host, Authorization, Trace-Id), and optional JSON payload.",
      "The terminal resolves the target domain via DNS before opening a TLS/TCP socket.",
      "Once the socket connects to a CDN Edge PoP or API Gateway, the client awaits the synchronous HTTP status and payload.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "User Intent & Local Cache Check",
        detail:
          "Browser checks local HTTP cache and DNS TTL entries before emitting network packets.",
      },
      {
        phase: "internal",
        label: "HTTP Uplink Aggregation",
        detail:
          "Three terminal stations serialize requests onto the shared HTTP Uplink Aggregator over TLS.",
      },
      {
        phase: "outgoing",
        label: "DNS Lookup & Edge Egress",
        detail:
          "Emits DNS queries over network links and HTTP requests out of port out-http toward CDN Edge.",
      },
    ],
    internalArchitecture: {
      summary:
        "Modeled in ArchVerse as a single terminal cluster assembly without a server cutaway: Cluster Base Plate, Client Terminals (x3), and HTTP Uplink Aggregator feeding port out-http.",
      modules: [
        {
          partId: "client-base-plate",
          name: "Cluster Base Plate",
          role: "Shared telemetry reference plinth for user terminals",
        },
        {
          partId: "client-terminals",
          name: "Client Terminals (x3)",
          role: "Concurrent browser and mobile request originators",
        },
        {
          partId: "http-uplink-bus",
          name: "HTTP Uplink Aggregator",
          role: "Multiplexes outbound HTTP/TLS frames onto out-http",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Chrome / iOS URLSession",
        context:
          "Maintains HTTP/2 & HTTP/3 connection pools, local cache headers (ETag/Cache-Control), and DNS prefetching.",
      },
      {
        system: "Browser Fetch + Retry SDK",
        context:
          "Attaches idempotency keys and correlation headers so backend retries remain safe under flaky mobile networks.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "traffic-spike",
        trigger: "Synchronized client polling or retry storm after a brief outage",
        cascadeRisk:
          "Millions of clients retrying without jitter multiply ingress RPS by 5–10x and exhaust gateway sockets.",
        mitigation:
          "Enforce exponential backoff with full jitter, circuit breakers, and Respect Retry-After headers.",
      },
      {
        trigger: "Stale client DNS or long-lived keep-alive pinned to drained IP",
        cascadeRisk: "Clients keep hitting terminated edge nodes and see connection resets.",
        mitigation: "Honor DNS TTLs and reconnect cleanly on HTTP GOAWAY frames.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "First-hop RTT (15–120 ms depending on geography and TLS handshake)",
      throughputDriver: "HTTP/2 multiplexing and persistent connection reuse",
      primaryBottleneck: "TCP slow start, TLS handshakes, and mobile packet loss",
      scalingKnobs: [
        "HTTP/3 QUIC 0-RTT connection resumption",
        "Client-side response caching with Cache-Control",
        "Payload compression (Brotli/gzip) and pagination",
      ],
    },
    interviewPerspective: {
      prompt:
        "How do you prevent client retries from turning a minor backend hiccup into a full outage?",
      tradeOffs: [
        "Aggressive client timeouts improve perceived responsiveness but amplify duplicate backend work if non-idempotent.",
        "Exponential backoff with jitter spreads retry load at the cost of slightly longer tail recovery.",
      ],
    },
    knowledgeCheck: {
      id: "kc-client-cluster",
      question:
        "Why should client SDKs combine exponential backoff with random jitter when retrying failed requests?",
      options: [
        {
          id: "a",
          label: "To desynchronize retry bursts so recovering servers are not hit simultaneously",
          feedback: "Correct — jitter spreads retry waves across time instead of creating thundering herds.",
        },
        {
          id: "b",
          label: "To bypass DNS resolution on every retry attempt",
          feedback: "Jitter controls retry timing, not DNS resolution.",
        },
        {
          id: "c",
          label: "To disable TLS encryption during fallback",
          feedback: "Retries always preserve transport encryption.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Without jitter, thousands of clients that failed at the same millisecond will retry in lockstep, creating repeating traffic spikes.",
    },
  },

  DNSResolver: {
    primitiveType: "DNSResolver",
    title: "DNS Resolver",
    tierLabel: "ENTRY TIER",
    whatIsThis:
      "The Domain Name System (DNS) Resolver translates human-readable hostnames like api.archverse.dev into numeric IPv4/IPv6 addresses so network sockets can route packets.",
    whyWeNeedIt:
      "IP addresses change whenever servers scale, fail over, or shift regions. DNS provides an indirection layer with Time-To-Live (TTL) caching so clients never hardcode volatile server IPs.",
    howItWorks: [
      "Client checks its OS/browser cache; on a miss, it sends a lookup to the recursive DNS Resolver.",
      "The resolver checks its Zone Cache Core; if expired, it walks Root -> TLD -> Authoritative nameservers.",
      "The authoritative IP record returns with a TTL (e.g., 60s) and is cached for subsequent requests.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Hostname Query (in-net)",
        detail: "Receives DNS A/AAAA/CNAME lookup requests from Client Cluster.",
      },
      {
        phase: "internal",
        label: "Zone Cache & Hierarchical Lookup",
        detail:
          "Checks the Zone Cache Core first; on cold cache, steps through the 3 Hierarchical Lookup Tiers.",
      },
      {
        phase: "outgoing",
        label: "Routable IP Answer (out-net)",
        detail:
          "Returns resolved IP endpoints and TTL metadata so clients connect straight to CDN Edge.",
      },
    ],
    internalArchitecture: {
      summary:
        "Stepped tower housing (Lookup Tower Housing) enclosing a cylindrical Zone Cache Core, 3 Hierarchical Lookup Tiers (Root/TLD/Authoritative), and an Anycast Beacon Fin.",
      modules: [
        {
          partId: "zone-cache-core",
          name: "Zone Cache Core",
          role: "In-memory TTL record cache absorbing repeat lookups",
        },
        {
          partId: "lookup-tier-plates",
          name: "Hierarchical Lookup Tiers",
          role: "Root, TLD, and Authoritative delegation stages",
        },
        {
          partId: "dns-tower-shell",
          name: "Lookup Tower Housing",
          role: "Stepped protective enclosure (X-Ray cutaway shell)",
        },
        {
          partId: "resolver-beacon-fin",
          name: "Anycast Beacon Fin",
          role: "Anycast BGP announcement interface for nearest-resolver routing",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Cloudflare 1.1.1.1 / Route 53",
        context:
          "Anycast-routed recursive and authoritative DNS with health-checked weighted failover records.",
      },
      {
        system: "CoreDNS in Kubernetes",
        context:
          "In-cluster DNS translating service names to ClusterIP virtual endpoints with short TTLs.",
      },
    ],
    failureScenarios: [
      {
        trigger: "DNS cache poisoning or misconfigured low/zero TTL",
        cascadeRisk:
          "Every request stalls on recursive upstream resolution, saturating authoritative nameservers.",
        mitigation:
          "Sign zones with DNSSEC, enforce sane minimum TTLs (30–300s), and deploy Anycast resolver pools.",
      },
      {
        scenarioTag: "node-crash",
        trigger: "Origin endpoint fails while high DNS TTL (e.g., 3600s) is still cached",
        cascadeRisk: "Clients continue routing to dead IPs long after DNS records update.",
        mitigation:
          "Point DNS to an Anycast CDN/Load Balancer VIP rather than volatile individual compute IPs.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "< 2 ms on warm local/ISP cache; 20–90 ms on cold recursive walk",
      throughputDriver: "Cache hit ratio across Zone Cache Core and Anycast edge PoPs",
      primaryBottleneck: "Cold-cache recursive walks and UDP packet fragmentation",
      scalingKnobs: [
        "TTL tuning (failover agility vs lookup QPS)",
        "Anycast BGP routing to nearest resolver PoP",
        "DNS prefetching and EDNS Client Subnet",
      ],
    },
    interviewPerspective: {
      prompt:
        "Why isn't DNS alone sufficient as your primary load-balancing and failover mechanism?",
      tradeOffs: [
        "High TTLs reduce DNS query load and latency but delay failover cutover.",
        "Low TTLs speed propagation yet many client OS/JVM caches ignore very short TTLs—so pair DNS with an Anycast VIP or L4/L7 Load Balancer.",
      ],
    },
    knowledgeCheck: {
      id: "kc-dns-resolver",
      question:
        "What trade-off governs the Time-To-Live (TTL) value on a DNS A record?",
      options: [
        {
          id: "a",
          label: "Shorter TTLs speed up IP failover but increase recursive lookup traffic and cold latency",
          feedback: "Correct — TTL balances failover responsiveness against cache efficiency.",
        },
        {
          id: "b",
          label: "Longer TTLs increase TLS key rotation frequency",
          feedback: "TLS certificates and DNS TTLs operate independently.",
        },
        {
          id: "c",
          label: "TTL only applies to SQL database replication lag",
          feedback: "DNS TTL controls how long resolvers and browsers cache hostname-to-IP mappings.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "A short TTL causes clients to refresh records sooner during failover, whereas a long TTL maximizes cache hits and avoids lookup latency.",
    },
  },

  CDNEdge: {
    primitiveType: "CDNEdge",
    title: "CDN Edge PoP",
    tierLabel: "ENTRY TIER",
    whatIsThis:
      "A Content Delivery Network (CDN) Edge Point of Presence terminates TLS close to users and serves cached static assets or edge-cacheable responses without hitting the origin.",
    whyWeNeedIt:
      "Speed-of-light latency across continents hurts user experience, and sending every image, bundle, or read response to origin servers wastes backend compute and database IOPS.",
    howItWorks: [
      "Client connects over HTTPS to the geographically nearest Anycast Edge PoP.",
      "The PoP checks its Edge Cache Buffer by URL + Vary key.",
      "On a CACHE_HIT it returns immediately; on a CACHE_MISS it forwards upstream to the Origin API Gateway.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "TLS Termination (in-http)",
        detail: "Accepts regional client HTTPS traffic and inspects Cache-Control / ETag keys.",
      },
      {
        phase: "internal",
        label: "Edge Cache Lookup",
        detail:
          "Edge Transceiver Array queries the Edge Cache Buffer; hits short-circuit straight back to the client.",
      },
      {
        phase: "outgoing",
        label: "Origin Shield Miss Forward (out-http)",
        detail:
          "Uncached dynamic API requests exit out-http toward the API Gateway (or out-cache for regional cache spill).",
      },
    ],
    internalArchitecture: {
      summary:
        "Hexagonal PoP Housing enclosing a central Edge Cache Buffer drum surrounded by an Edge Transceiver Array ring and 6 copper transceiver fins.",
      modules: [
        {
          partId: "edge-cache-buffer",
          name: "Edge Cache Buffer",
          role: "NVMe/RAM edge store holding cached static and edge-cached responses",
        },
        {
          partId: "pop-transceiver-ring",
          name: "Edge Transceiver Array",
          role: "TLS termination and request-coalescing routing collar",
        },
        {
          partId: "cdn-hex-shell",
          name: "Hexagonal PoP Housing",
          role: "Perimeter PoP shell (X-Ray cutaway shell)",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Cloudflare / Fastly / CloudFront",
        context:
          "300+ global edge PoPs offloading 80–95% of static asset and cacheable API bandwidth from origin clusters.",
      },
      {
        system: "Origin Shielding",
        context:
          "Collapses simultaneous edge cache misses into a single origin fetch per region.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "cache-failure",
        trigger: "Mass cache purge or misconfigured Cache-Control: no-store header",
        cascadeRisk:
          "Edge hit ratio collapses to 0%, slamming the origin API Gateway and databases with full user traffic.",
        mitigation:
          "Use stale-while-revalidate, surrogate-key targeted purges, and origin-shield request collapsing.",
      },
      {
        trigger: "Regional Edge PoP outage",
        cascadeRisk: "Local users lose nearest ingress endpoint.",
        mitigation: "BGP Anycast withdraws unhealthy PoP prefixes within seconds, shifting users to neighbor PoPs.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "5–25 ms on edge cache hits vs 80–250 ms on cross-region origin misses",
      throughputDriver: "Edge cache hit ratio and TLS session resumption",
      primaryBottleneck: "Origin bandwidth during cold cache or uncacheable POST bursts",
      scalingKnobs: [
        "Cache-Control max-age & stale-while-revalidate",
        "Request coalescing / origin shield tier",
        "Versioned immutable asset URLs for long TTLs",
      ],
    },
    interviewPerspective: {
      prompt:
        "How do you invalidate stale content on a global CDN without triggering a thundering herd against the origin?",
      tradeOffs: [
        "Content-hashed URLs give instant immutable updates for assets without purges, whereas dynamic APIs need short TTLs + surrogate keys.",
        "Request collapsing at an Origin Shield protects origin DBs at the cost of one extra regional hop on cold misses.",
      ],
    },
    knowledgeCheck: {
      id: "kc-cdn-edge",
      question:
        "How does CDN Origin Shielding + request collapsing protect backend origin servers during a cache miss spike?",
      options: [
        {
          id: "a",
          label: "It merges concurrent misses for the same key into a single origin request and caches the result",
          feedback: "Correct — request collapsing prevents N identical misses from hitting origin simultaneously.",
        },
        {
          id: "b",
          label: "It routes every static asset directly to the Primary Database",
          feedback: "CDNs shield origin databases rather than forwarding static fetches to them.",
        },
        {
          id: "c",
          label: "It disables HTTPS between the client and the PoP",
          feedback: "CDNs terminate TLS securely at the edge.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Coalescing concurrent cache misses ensures only one in-flight origin request fetches a cold object per PoP/shield.",
    },
  },

  APIGateway: {
    primitiveType: "APIGateway",
    title: "API Gateway",
    tierLabel: "ENTRY TIER",
    lldBlueprintId: "lld-api-gateway",
    lldBlueprintTitle: "API Gateway Internals",
    whatIsThis:
      "The API Gateway is the unified ingress front door for origin API traffic, centralizing request parsing, authentication, rate limiting, and path-based routing before requests reach internal services.",
    whyWeNeedIt:
      "Without a gateway, every microservice must re-implement JWT validation, rate limiting, CORS, and TLS/protocol translation—leading to inconsistent security policies and tight client coupling to internal topology.",
    howItWorks: [
      "Request Listener and Request Parser accept and normalize the incoming HTTP request.",
      "Optional Auth Verification and Rate-Limit plates enforce identity, permissions, and token-bucket quotas.",
      "Request Router matches URL path/method precedence rules and dispatches through a Circuit Breaker & Connection Pool to upstream pools.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Ingress Accept & Parse (in-http)",
        detail:
          "Request Listener accepts origin-bound HTTP calls and parses headers, path, and trace metadata.",
      },
      {
        phase: "internal",
        label: "Filter Chain & Route Resolution",
        detail:
          "Passes sequentially through Auth Verification Plate, Rate-Limit Plate, and Routing Matrix Plate (backed by Request Router Internals).",
      },
      {
        phase: "outgoing",
        label: "Upstream Dispatch (out-http / out-net)",
        detail:
          "Forwards accepted calls via Connection Pool out-http toward the Load Balancer; rejects excess traffic with 429/401.",
      },
    ],
    internalArchitecture: {
      summary:
        "Perimeter casing enclosing vertical Auth Verification, Rate-Limit, and Routing Matrix plates plus Ingress Conduit Bank; drills down into the 12-module `API Gateway Internals` LLD and Level-2 `Request Router Internals`.",
      modules: [
        {
          partId: "gateway-auth-plate",
          name: "Auth Verification Plate",
          role: "Identity & policy check",
          lldModule: "Authentication Filter & Authorization Filter (lld-api-gateway)",
        },
        {
          partId: "gateway-ratelimit-plate",
          name: "Rate-Limit Plate",
          role: "Quota enforcement & shedding",
          lldModule: "Rate Limiter (lld-api-gateway)",
        },
        {
          partId: "gateway-routing-plate",
          name: "Routing Matrix Plate",
          role: "Path matching & upstream plan",
          lldModule: "Request Router -> lld-request-router-internals (Route Table, Path Matcher)",
        },
        {
          partId: "gateway-conduit-collars",
          name: "Ingress Conduit Bank",
          role: "Keep-alive socket & upstream pooling",
          lldModule: "Request Listener, Connection Pool & Circuit Breaker",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Envoy / Kong / AWS API Gateway",
        context:
          "Terminates public APIs, validates OAuth2/JWT tokens, enforces per-tenant rate limits, and routes `/users/*` vs `/orders/*`.",
      },
      {
        system: "Netflix Zuul / Spring Cloud Gateway",
        context:
          "Pluggable filter pipeline isolating upstream failures with circuit breakers and canary routing.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "traffic-spike",
        trigger: "Unbounded burst exceeds upstream capacity without rate limiting",
        cascadeRisk:
          "Gateway threads/connections block waiting on slow backends, exhausting file descriptors across the entire API perimeter.",
        mitigation:
          "Enforce token-bucket Rate Limiter quotas, strict upstream timeouts, and Circuit Breaker fail-fast responses.",
      },
      {
        scenarioTag: "node-crash",
        trigger: "Misconfigured route precedence or expired auth public-key cache",
        cascadeRisk: "Valid traffic returns 401/404 or hits the wrong downstream service.",
        mitigation:
          "Validate route tables via deterministic precedence tests (Request Router Internals) and warm-cache JWKS keys.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "1–5 ms overhead for non-blocking parsing, JWT verify, and radix-tree route lookup",
      throughputDriver: "Event-loop / async I/O concurrency and upstream Connection Pool reuse",
      primaryBottleneck: "Remote auth/rate-limit store round-trips on every request",
      scalingKnobs: [
        "Stateless horizontal scaling of gateway instances",
        "Local JWT signature verification + cached JWKS",
        "Trie/radix-tree path matching (O(path length))",
      ],
    },
    interviewPerspective: {
      prompt:
        "How do you distinguish an API Gateway's responsibilities from a Load Balancer's?",
      tradeOffs: [
        "API Gateways handle cross-cutting L7 product concerns (auth, rate limits, schema/path rewrites, aggregation), while Load Balancers focus on healthy instance distribution.",
        "Adding heavy payload aggregation inside a gateway risks turning it into a distributed monolith—keep business logic in microservices.",
      ],
    },
    knowledgeCheck: {
      id: "kc-api-gateway",
      question:
        "Why does ArchVerse model Authentication and Rate Limiting as explicit filter stages inside the API Gateway before Request Routing?",
      options: [
        {
          id: "a",
          label: "To reject unauthorized or excessive traffic at the perimeter before consuming backend compute or DB connections",
          feedback: "Correct — early perimeter shedding protects every downstream tier.",
        },
        {
          id: "b",
          label: "Because backend databases require JWT tokens in SQL queries",
          feedback: "Databases execute queries using internal service credentials, not client JWTs.",
        },
        {
          id: "c",
          label: "To replace DNS resolution for browsers",
          feedback: "DNS happens before traffic ever reaches the API Gateway.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Running auth and rate-limit filters ahead of upstream dispatch prevents unauthenticated or abusive bursts from saturating microservices and storage.",
    },
  },

  LoadBalancer: {
    primitiveType: "LoadBalancer",
    title: "Load Balancer",
    tierLabel: "TRAFFIC TIER",
    lldBlueprintId: "lld-load-balancer",
    lldBlueprintTitle: "Load Balancer Internals",
    whatIsThis:
      "A Load Balancer sits in front of pools of compute instances, monitors instance health continuously, and distributes incoming requests across healthy backends.",
    whyWeNeedIt:
      "Horizontal scaling only works if clients do not target a single server IP. Without health-aware distribution, one overloaded or crashed instance causes outages even when healthy peers are idle.",
    howItWorks: [
      "Frontend Listener accepts incoming HTTP/TCP traffic on a Virtual IP (VIP).",
      "Health Checker probes registered backends in the Backend Registry and removes unhealthy instances from rotation.",
      "Routing Strategy (Round-Robin, Weighted, or Least-Connections) picks a healthy target and dispatches via Backend Connection Pool.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "VIP Ingress (in-http)",
        detail: "Frontend Listener receives routed HTTP traffic from the API Gateway.",
      },
      {
        phase: "internal",
        label: "Health Filtering & Strategy Selection",
        detail:
          "Health Probe Module filters out degraded/offline nodes; Routing Pool Bar executes the active selection algorithm.",
      },
      {
        phase: "outgoing",
        label: "Backend Pool Fan-Out (out-a / out-b)",
        detail:
          "Streams packets across healthy User, Product, and Order service instances.",
      },
    ],
    internalArchitecture: {
      summary:
        "Chassis enclosing a Frontend Listener, Health Probe Module, and Routing Pool Bar; drills into `Load Balancer Internals` (Connection Manager, Backend Registry, Health Checker, Round-Robin/Weighted/Least-Connections Selectors, Failure Handler).",
      modules: [
        {
          partId: "frontend-listener",
          name: "Frontend Listener",
          role: "VIP ingress accept & connection tracking",
          lldModule: "Frontend Listener & Connection Manager (lld-load-balancer)",
        },
        {
          partId: "health-probe-module",
          name: "Health Probe Module",
          role: "Active & passive liveness checks",
          lldModule: "Health Checker & Backend Registry (lld-load-balancer)",
        },
        {
          partId: "routing-pool-bar",
          name: "Routing Pool Bar",
          role: "Strategy-driven backend selection",
          lldModule: "Routing Strategy + Round-Robin / Weighted / Least-Connections Selectors",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "NGINX / HAProxy / AWS ALB & NLB",
        context:
          "L4/L7 balancing with active HTTP `/healthz` probes, slow-start warmup, and connection draining during deploys.",
      },
      {
        system: "Google Maglev",
        context:
          "Consistent-hashing software L4 load balancer handling millions of packets per second across fleets.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "node-crash",
        trigger: "A compute node crashes mid-flight (e.g., User Service OFFLINE at t=7s)",
        cascadeRisk:
          "In-flight connections to that node fail until health probes trip; remaining healthy backends absorb higher load.",
        mitigation:
          "Use fast passive outlier detection + active probes, idempotent retries, and capacity headroom across remaining nodes.",
      },
      {
        trigger: "Health check endpoint returns 200 OK even though downstream DB is unreachable",
        cascadeRisk: "Load balancer keeps routing traffic to a broken instance ('blackhole' node).",
        mitigation: "Combine shallow liveness probes with readiness checks and passive 5xx circuit breaking.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "< 1 ms forwarding overhead at L4; 1–3 ms at L7",
      throughputDriver: "Kernel bypass / epoll concurrency and backend keep-alive pooling",
      primaryBottleneck: "Single active-passive LB saturation or sticky-session skew",
      scalingKnobs: [
        "Least-Connections for variable-duration API calls",
        "Active-active VIP pairs via BGP ECMP",
        "Graceful connection draining on instance scale-in",
      ],
    },
    interviewPerspective: {
      prompt:
        "When would you choose Least-Connections over Round-Robin inside a Load Balancer?",
      tradeOffs: [
        "Round-Robin is O(1) and ideal for uniform fast requests, but can overload nodes stuck on slow DB queries.",
        "Least-Connections adapts dynamically to heterogeneous request latencies at the cost of tracking active in-flight counts.",
      ],
    },
    knowledgeCheck: {
      id: "kc-load-balancer",
      question:
        "Why must a Load Balancer pair its Routing Strategy with an active Health Checker?",
      options: [
        {
          id: "a",
          label: "So crashed or failing instances are ejected from the routing pool instead of receiving blackholed traffic",
          feedback: "Correct — routing algorithms only preserve availability if unhealthy targets are excluded.",
        },
        {
          id: "b",
          label: "To replicate database write-ahead logs across backend services",
          feedback: "Load balancers distribute requests; they do not replicate storage.",
        },
        {
          id: "c",
          label: "To encrypt browser cookies inside DNS records",
          feedback: "Health probes check backend readiness, unrelated to DNS or cookies.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Without health checks, Round-Robin would blindly keep sending 1/N of all user requests to a dead instance.",
    },
  },

  ServiceDiscovery: {
    primitiveType: "ServiceDiscovery",
    title: "Service Discovery",
    tierLabel: "TRAFFIC TIER",
    whatIsThis:
      "Service Discovery maintains a live registry of healthy service instances, network addresses, and metadata leases so callers resolve dynamic targets without static config files.",
    whyWeNeedIt:
      "In containerized and autoscaling platforms, instance IPs appear and disappear every minute. Hardcoding host lists breaks during deploys, node replacements, or autoscaling events.",
    howItWorks: [
      "Service instances register their IP/port and metadata on startup and renew periodic heartbeat leases.",
      "The registry replicates membership state across an odd-numbered consensus quorum (e.g., Raft).",
      "Callers or Load Balancers query or watch the catalog to refresh live healthy endpoint lists.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Lookup & Registration (in-net)",
        detail: "Receives service resolution queries and instance lease registrations.",
      },
      {
        phase: "internal",
        label: "Catalog Index & Heartbeat Quorum",
        detail:
          "Service Catalog Core indexes instances while the Heartbeat Telemetry Ring expires missed leases.",
      },
      {
        phase: "outgoing",
        label: "Healthy Endpoint Set (out-net / ctrl-sync)",
        detail: "Pushes updated endpoint watches to gateways, load balancers, and peer mesh proxies.",
      },
    ],
    internalArchitecture: {
      summary:
        "Octagonal Registry Tower Shell housing a Service Catalog Core with 3 Catalog Index Blades, a Heartbeat Telemetry Ring, and a Quorum Sync Spire.",
      modules: [
        {
          partId: "service-catalog-core",
          name: "Service Catalog Core",
          role: "Indexed map of service names to healthy instance endpoints",
        },
        {
          partId: "heartbeat-ring",
          name: "Heartbeat Telemetry Ring",
          role: "Monitors lease TTL renewals and evicts expired instances",
        },
        {
          partId: "discovery-sync-spire",
          name: "Quorum Sync Spire",
          role: "Replicates catalog updates across consensus quorum peers",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "HashiCorp Consul / etcd + Kubernetes Endpoints",
        context:
          "Raft-backed service registry with health-check watches and DNS/gRPC xDS endpoint distribution.",
      },
      {
        system: "Netflix Eureka",
        context:
          "AP-oriented discovery registry with self-preservation mode during network partitions.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "node-crash",
        trigger: "Network partition prevents instances from renewing heartbeats",
        cascadeRisk:
          "Over-eager lease eviction removes healthy services from the catalog simultaneously (self-preservation failure).",
        mitigation:
          "Enable self-preservation thresholds when massive simultaneous lease expirations occur, and cache last-known endpoints on clients.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "< 1 ms via local watch caches; 2–10 ms on direct registry lookup",
      throughputDriver: "Push/watch streams instead of tight polling loops",
      primaryBottleneck: "Consensus write amplification under rapid pod churn",
      scalingKnobs: [
        "Long-lived gRPC/HTTP watch subscriptions",
        "Client-side endpoint caching with graceful fallback",
        "3- or 5-node Raft quorum sizing",
      ],
    },
    interviewPerspective: {
      prompt:
        "In CAP theorem terms, should a Service Discovery registry prefer CP (etcd/Consul) or AP (Eureka) during a network partition?",
      tradeOffs: [
        "CP prevents stale routing after splits but may reject registrations if quorum is lost.",
        "AP keeps serving cached endpoints during partitions at the risk of temporarily routing to unreachable nodes—often mitigated by client-side health probing.",
      ],
    },
    knowledgeCheck: {
      id: "kc-service-discovery",
      question:
        "Why do modern service meshes subscribe to discovery watch streams rather than querying the registry on every single RPC?",
      options: [
        {
          id: "a",
          label: "To keep registry lookups off the hot request path and survive brief control-plane outages",
          feedback: "Correct — local cached endpoint tables make per-request routing sub-millisecond and resilient.",
        },
        {
          id: "b",
          label: "Because discovery registries cannot store IPv4 addresses",
          feedback: "Registries store IP/port endpoints natively; caching avoids per-RPC network hops.",
        },
        {
          id: "c",
          label: "To eliminate the need for database indexes",
          feedback: "Service discovery manages network endpoints, not storage indexes.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Watching catalog updates asynchronously lets data-plane proxies route from local memory even if the registry experiences transient stalls.",
    },
  },

  ServiceNode: {
    primitiveType: "ServiceNode",
    title: "Microservice Node",
    tierLabel: "COMPUTE TIER",
    lldBlueprintId: "lld-microservice",
    lldBlueprintTitle: "Microservice Internals",
    whatIsThis:
      "A Microservice Node is a stateless, domain-bounded application runtime (such as User, Product, or Order Service) that executes business rules and orchestrates cache, database, and event calls.",
    whyWeNeedIt:
      "Splitting a monolith into domain-focused services lets teams deploy, scale concurrency, and isolate faults independently per workload (for example, read-heavy Product vs transactional Order).",
    howItWorks: [
      "API Controller and Request Validator verify the inbound RPC/HTTP contract.",
      "Application Service and Domain Logic execute business rules and coordinate peer calls.",
      "Repository Interface calls Cache Adapter (fast read), Database Adapter (authoritative state), or Event Publisher (async side-effects), then Response Mapper formats the reply.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "RPC / HTTP Ingress (in-http)",
        detail: "Receives balanced requests from the Load Balancer or peer services.",
      },
      {
        phase: "internal",
        label: "Runtime Threads & Domain Execution",
        detail:
          "4 Worker Execution Threads inside the Application Runtime Block process validation, domain rules, and I/O calls.",
      },
      {
        phase: "outgoing",
        label: "Cache / DB / Async Fan-Out",
        detail:
          "Queries Cache via out-cache, persists via out-db, emits domain events via out-msg, and returns HTTP responses.",
      },
    ],
    internalArchitecture: {
      summary:
        "Service Chassis Casing enclosing an Application Runtime Block, 4 Worker Execution Threads, and an I/O Interface Bus; drills into the 10-module `Microservice Internals` LLD.",
      modules: [
        {
          partId: "runtime-block",
          name: "Application Runtime Block",
          role: "Controller, validation & domain orchestration",
          lldModule: "API Controller, Request Validator, Application Service, Domain Logic",
        },
        {
          partId: "worker-thread-bars",
          name: "Worker Execution Threads (x4)",
          role: "Bounded concurrent request execution slots",
          lldModule: "Concurrent request handlers + Exception Handler / Response Mapper",
        },
        {
          partId: "interface-bus",
          name: "I/O Interface Bus",
          role: "Outbound ports to cache, DB & broker",
          lldModule: "Repository Interface, Database Adapter, Cache Adapter, Event Publisher",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Order / Checkout Microservice (Go / Java / Node.js)",
        context:
          "Validates cart items against Product Service, writes ACID order rows to Primary DB, and publishes OrderCreated asynchronously.",
      },
      {
        system: "User Profile Service",
        context:
          "Uses Cache-Aside reads against Cache Cluster to serve >70% of profile lookups without touching SQL storage.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "slow-database",
        trigger: "Downstream database latency spikes 7.5x",
        cascadeRisk:
          "Bounded worker threads block waiting on DB sockets, filling the service's inbound queue and spiking upstream p95 latency.",
        mitigation:
          "Apply strict query timeouts, bounded connection pools, bulkheads, and cache fallbacks.",
      },
      {
        scenarioTag: "node-crash",
        trigger: "Instance OOM or unhandled crash (`NODE_FAILURE`)",
        cascadeRisk: "In-flight requests drop immediately.",
        mitigation:
          "Keep services stateless so Load Balancers reroute traffic to healthy replicas cleanly.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "2–15 ms local compute + downstream cache/DB/RPC time",
      throughputDriver: "Bounded concurrency slots and non-blocking I/O",
      primaryBottleneck: "Synchronous serial service-to-service calls and DB lock waits",
      scalingKnobs: [
        "Horizontal Pod Autoscaling (CPU / RPS / queue depth)",
        "Offload non-critical side-effects to Message Broker",
        "Parallelize independent downstream reads",
      ],
    },
    interviewPerspective: {
      prompt:
        "How do you avoid turning microservices into a 'distributed monolith' with terrible tail latency?",
      tradeOffs: [
        "Deep synchronous call chains multiply tail latency and failure probability (`p_total = p1 * p2 * ...`).",
        "Prefer shallow synchronous hops + asynchronous event propagation where eventual consistency is acceptable.",
      ],
    },
    knowledgeCheck: {
      id: "kc-service-node",
      question:
        "What happens inside a bounded-concurrency Microservice when a downstream database suddenly slows down by 7.5x?",
      options: [
        {
          id: "a",
          label: "Worker execution threads stay occupied longer, causing the inbound request queue to back up",
          feedback: "Correct — Little's Law (`L = λW`) means longer service time `W` fills queues even at constant arrival rate `λ`.",
        },
        {
          id: "b",
          label: "The microservice automatically migrates its schema to DNS",
          feedback: "DNS does not execute database queries.",
        },
        {
          id: "c",
          label: "Queue depth drops to zero because packets accelerate",
          feedback: "Slower downstream processing increases queue occupancy, not reduces it.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "By Little's Law, when processing time spikes while request arrivals continue, active threads saturate and queues build rapidly.",
    },
  },

  WorkerPool: {
    primitiveType: "WorkerPool",
    title: "Worker Pool",
    tierLabel: "COMPUTE TIER",
    lldBlueprintId: "lld-worker-pool",
    lldBlueprintTitle: "Worker Pool Internals",
    whatIsThis:
      "A Worker Pool runs a fleet of capacity-bounded background workers that pull asynchronous jobs from queues, execute heavy or slow tasks, handle retries/backoff, and commit results.",
    whyWeNeedIt:
      "Sending emails, generating invoices, resizing media, or updating analytics projections inside an HTTP handler would block users for seconds and crash under traffic bursts.",
    howItWorks: [
      "Job Consumer and Queue Poller lease messages from the upstream Queue Node with visibility timeouts.",
      "Scheduler assigns each leased job to an idle Worker Instance inside the Worker Registry.",
      "Job Executor processes the task; Completion Handler acknowledges success, or Retry Manager schedules exponential backoff on transient faults.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Job Lease Pull (in-msg)",
        detail: "Job Consumer pulls queued background events from Queue Node.",
      },
      {
        phase: "internal",
        label: "Task Queue Tray & 6 Parallel Cores",
        detail:
          "Slots jobs into the Task Queue Tray and executes across 6 Parallel Worker Cores with retry accounting.",
      },
      {
        phase: "outgoing",
        label: "Projection & Ack (out-db / out-cache)",
        detail:
          "Updates secondary read replicas or cache entries and acknowledges message completion.",
      },
    ],
    internalArchitecture: {
      summary:
        "Worker Pool Enclosure housing a slotted Task Queue Tray and 6 Parallel Worker Cores; drills into the 8-module `Worker Pool Internals` LLD.",
      modules: [
        {
          partId: "task-queue-tray",
          name: "Task Queue Tray",
          role: "Bounded local work lease buffer",
          lldModule: "Job Consumer, Queue Poller & Scheduler (lld-worker-pool)",
        },
        {
          partId: "worker-cores-instanced",
          name: "Parallel Worker Cores (x6)",
          role: "Concurrent job execution slots",
          lldModule: "Worker Registry, Worker Instance & Job Executor (lld-worker-pool)",
        },
        {
          partId: "worker-pool-enclosure",
          name: "Worker Pool Enclosure",
          role: "Isolated retry & completion boundary",
          lldModule: "Retry Manager & Completion Handler (lld-worker-pool)",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Celery / BullMQ / Temporal Workers",
        context:
          "Drains order-confirmation, webhook delivery, and billing settlement jobs with bounded concurrency.",
      },
      {
        system: "AWS Lambda / ECS SQS Consumers",
        context:
          "Autoscales worker containers proportionally to queue backlog depth without impacting API response latency.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "traffic-spike",
        trigger: "Burst arrivals fill queue backlog faster than worker execution rate",
        cascadeRisk:
          "Queue age grows and downstream projections lag behind real-time user writes (eventual consistency delay).",
        mitigation:
          "Scale worker replicas on queue depth, enforce idempotent job handlers, and route poison pills to a Dead-Letter Queue.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "Decoupled from user HTTP latency; background completion in 50 ms – several seconds",
      throughputDriver: "Worker core count × per-job throughput, bounded by downstream DB capacity",
      primaryBottleneck: "Downstream database write locks when too many workers run unchecked",
      scalingKnobs: [
        "Max concurrency cap per worker node (prevents DB stampede)",
        "Queue-depth-driven horizontal autoscaling",
        "Visibility timeout tuned above P99 job duration",
      ],
    },
    interviewPerspective: {
      prompt:
        "Why must background job handlers executed by a Worker Pool be idempotent?",
      tradeOffs: [
        "At-least-once delivery guarantees no lost jobs if a worker crashes before ack, but means a job may execute twice.",
        "Tracking idempotency keys or using conditional DB writes avoids duplicate charges/emails at minimal storage cost.",
      ],
    },
    knowledgeCheck: {
      id: "kc-worker-pool",
      question:
        "Why should Worker Pool handlers be designed as idempotent operations?",
      options: [
        {
          id: "a",
          label: "At-least-once queue delivery can re-deliver a leased job if a worker crashes before acknowledging",
          feedback: "Correct — idempotency ensures retries do not create duplicate side-effects.",
        },
        {
          id: "b",
          label: "Because queues deliver every message in reverse chronological order",
          feedback: "Idempotency protects against duplicate execution, not ordering.",
        },
        {
          id: "c",
          label: "To allow browsers to connect straight to worker cores via DNS",
          feedback: "Workers are internal async consumers isolated from browsers.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "If a worker completes work and crashes right before sending the ack, the queue visibility timeout expires and another worker re-runs the job.",
    },
  },

  CacheNode: {
    primitiveType: "CacheNode",
    title: "Cache Node",
    tierLabel: "CACHE TIER",
    whatIsThis:
      "A Cache Node is a single in-memory key-value store that serves frequently accessed records from RAM in sub-millisecond time to reduce database load.",
    whyWeNeedIt:
      "Disk-backed databases face strict IOPS and lock-contention limits on hot read keys. An in-memory cache answers repetitive reads 10–50x faster.",
    howItWorks: [
      "Service builds a deterministic key (e.g., `session:891`) and queries the Cache Node.",
      "On a hit, the In-Memory Drum returns the serialized value immediately.",
      "On a miss, the caller reads from Primary DB and writes the entry back with a TTL.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Key Lookup (in-cache)",
        detail: "Accepts GET/SET/DEL commands over persistent TCP connections.",
      },
      {
        phase: "internal",
        label: "RAM Drum & Key Slot Index",
        detail:
          "Key Slot Index & Rings resolve hash-table buckets inside the In-Memory Drum in O(1).",
      },
      {
        phase: "outgoing",
        label: "Hit Return or Origin Miss (out-db)",
        detail:
          "Returns cached payloads immediately on hit, or triggers origin fallback on miss.",
      },
    ],
    internalArchitecture: {
      summary:
        "Cylindrical Memory Drum Shroud enclosing a single In-Memory Drum and Key Slot Index & Rings.",
      modules: [
        {
          partId: "memory-drum",
          name: "In-Memory Drum",
          role: "RAM key-value slab allocator & hash storage",
        },
        {
          partId: "key-slot-assembly",
          name: "Key Slot Index & Rings",
          role: "O(1) hash bucket lookup and LRU eviction metadata",
        },
        {
          partId: "cache-cylindrical-shroud",
          name: "Memory Drum Shroud",
          role: "Single-node cache housing (X-Ray cutaway shell)",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Single-Instance Redis / Memcached",
        context:
          "Stores session tokens, rate-limit counters, and hot feature flags in RAM.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "cache-failure",
        trigger: "Single Cache Node restarts or exhausts RAM and triggers aggressive eviction",
        cascadeRisk:
          "Cold memory causes a sudden cache-miss stampede straight onto the origin database.",
        mitigation:
          "Upgrade to a replicated Cache Cluster (`CacheCluster`), set bounded TTLs with jitter, and use singleflight on misses.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "0.2–1.5 ms inside VPC",
      throughputDriver: "Single-threaded or multi-threaded RAM hash lookups + pipelining",
      primaryBottleneck: "RAM capacity ceiling and single-node network NIC saturation",
      scalingKnobs: [
        "LRU/LFU eviction policy tuning",
        "Compact serialization (MessagePack/Protobuf)",
        "Promote to sharded CacheCluster when RAM or RPS outgrows one node",
      ],
    },
    interviewPerspective: {
      prompt:
        "When is a single Cache Node sufficient, and when must you migrate to a sharded Cache Cluster?",
      tradeOffs: [
        "A single Cache Node has zero cross-shard routing complexity and supports multi-key atomic operations natively.",
        "Once working-set size exceeds one machine's RAM or a single node becomes a SPOF, you need CacheCluster replication and sharding.",
      ],
    },
    knowledgeCheck: {
      id: "kc-cache-node",
      question:
        "What happens to an application using the Cache-Aside pattern if a single Cache Node loses its in-memory state?",
      options: [
        {
          id: "a",
          label: "Requests miss the cache and fall back to the authoritative Database, raising latency and DB load",
          feedback: "Correct — data durability lives in the database, so cache loss degrades performance rather than losing authoritative truth.",
        },
        {
          id: "b",
          label: "All persisted database tables are permanently deleted",
          feedback: "Authoritative data resides in persistent database storage, not the cache.",
        },
        {
          id: "c",
          label: "The Load Balancer stops routing HTTP requests",
          feedback: "Load balancing continues, though backend latency rises during cache warm-up.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Because a cache holds ephemeral copies, a cold restart shifts read traffic back to origin storage until hot keys repopulate.",
    },
  },

  CacheCluster: {
    primitiveType: "CacheCluster",
    title: "Distributed Cache Cluster",
    tierLabel: "CACHE TIER",
    lldBlueprintId: "lld-cache-cluster",
    lldBlueprintTitle: "Cache Cluster Internals",
    whatIsThis:
      "A Distributed Cache Cluster partitions hot keys across multiple RAM shards via consistent hashing while synchronizing replicas so caching scales beyond one node without a single point of failure.",
    whyWeNeedIt:
      "Hot keyspaces (catalogs, user profiles, feeds) outgrow single-node RAM and bandwidth. Sharded caching absorbs huge read spikes while shielding databases from catastrophic load.",
    howItWorks: [
      "Client Interface and Key Lookup parse the request and pass the key to the Hash-Partition Router.",
      "Consistent hashing maps the key to one of the Cache Shard Cylinders; TTL Manager & Eviction Policy keep RAM bounded.",
      "On a hit, data returns immediately; on a miss, Cache Miss Handler triggers origin DB read-through, and Replication Handler syncs replicas.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Partitioned Cache Lookup (in-cache)",
        detail: "User and Product services dispatch `GET key` requests.",
      },
      {
        phase: "internal",
        label: "Hash Routing & 3 Shard Cylinders",
        detail:
          "Consistent hashing selects one of 3 Cache Shard Cylinders while the Shard Replication Bus syncs state.",
      },
      {
        phase: "outgoing",
        label: "Hit Reply or Origin Read-Through (out-db)",
        detail:
          "Hits return fast green responses; misses traverse out-db to Primary Database.",
      },
    ],
    internalArchitecture: {
      summary:
        "Cache Cluster Housing enclosing 3 Cache Shard Cylinders coupled by a Shard Replication Bus; drills into the 8-module `Cache Cluster Internals` LLD.",
      modules: [
        {
          partId: "cache-shard-cylinders",
          name: "Cache Shard Cylinders (x3)",
          role: "Partitioned in-memory keyspace shards",
          lldModule: "Client Interface, Key Lookup, Hash-Partition Router, Cache Node",
        },
        {
          partId: "cache-replication-bus",
          name: "Shard Replication Bus",
          role: "Primary-to-replica cache sync & miss fallback",
          lldModule: "Replication Handler, TTL Manager, Eviction Policy, Cache Miss Handler",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Redis Cluster / AWS ElastiCare",
        context:
          "16,384 hash slots distributed across primary/replica shards serving sub-millisecond reads at millions of ops/sec.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "cache-failure",
        trigger: "Cache Cluster goes OFFLINE (Experiment C: t=5s–17s)",
        cascadeRisk:
          "Cache hit ratio drops to 0%; every read falls through to Primary Database & Replicas, spiking DB queue depth and p95 latency.",
        mitigation:
          "Replicate each shard across availability zones, warm caches before cutover, and rate-limit or coalesce origin DB fallback queries.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "0.5–2 ms per shard hit; 20–80+ ms when falling through on misses",
      throughputDriver: "Shard count and hit ratio (~72%+ nominal in Request Journey)",
      primaryBottleneck: "Hot-key skew targeting a single shard (celebrity key problem)",
      scalingKnobs: [
        "Read replicas per shard for hot keys",
        "Local L1 in-process micro-cache for ultra-hot read-only keys",
        "TTL jitter to prevent synchronized expiration waves",
      ],
    },
    interviewPerspective: {
      prompt:
        "How do you handle a 'hot key' that saturates a single shard in a Redis Cache Cluster?",
      tradeOffs: [
        "Adding shards helps uniform load, not a single key hashed to one slot.",
        "Mitigate via key salting (`key#0..N`), shard read replicas, or a tiny-TTL local in-memory cache—trading slight staleness for shard protection.",
      ],
    },
    knowledgeCheck: {
      id: "kc-cache-cluster",
      question:
        "In the Cache Failure experiment, why does Primary Database latency surge immediately when Cache Cluster goes offline?",
      options: [
        {
          id: "a",
          label: "Read requests that previously hit RAM now fall through to query disk-backed storage concurrently",
          feedback: "Correct — removing the 72% cache hit shield multiplies DB query arrival rate.",
        },
        {
          id: "b",
          label: "Because Cache Cluster stores the database's SQL parser binary",
          feedback: "Database nodes run their own SQL parser; cache failure increases query volume.",
        },
        {
          id: "c",
          label: "Because clients stop sending DNS queries",
          feedback: "DNS happens at the edge, independent of internal cache availability.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "When the cache layer stops absorbing hot reads, origin databases suddenly receive the full uncached read traffic and queue up.",
    },
  },

  MessageBroker: {
    primitiveType: "MessageBroker",
    title: "Message Broker",
    tierLabel: "MESSAGING TIER",
    lldBlueprintId: "lld-message-broker",
    lldBlueprintTitle: "Message Broker Internals",
    whatIsThis:
      "A Message Broker routes published domain events across durable topic partitions, decoupling event producers from multiple independent consumer groups.",
    whyWeNeedIt:
      "When Order Service commits an order, billing, receipts, inventory analytics, and notifications all care—but calling them synchronously makes checkout slow and fragile if any downstream system is down.",
    howItWorks: [
      "Producer Handler receives an event (e.g., `OrderCreated`) and Topic Router resolves the target topic.",
      "Partition Selector hashes the partition key (e.g., `orderId`) to preserve per-entity order across Partition Log Lanes.",
      "Message Log persists the event durably; Consumer Group & Offset Manager track read positions while Retry Handler & Dead-Letter Queue handle failures.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Producer Publish (in-msg)",
        detail: "Order Service publishes asynchronous events immediately after DB commit.",
      },
      {
        phase: "internal",
        label: "Topic Manifold & 3 Partition Log Lanes",
        detail:
          "Topic Routing Manifold appends events to Partition Log Lanes with independent Offset Cursors.",
      },
      {
        phase: "outgoing",
        label: "Consumer & Subscriber Fan-Out (out-msg / out-sub)",
        detail:
          "Dispatches event streams to Queue Node and downstream subscriber groups asynchronously.",
      },
    ],
    internalArchitecture: {
      summary:
        "Broker Outer Frame enclosing a Topic Routing Manifold and 3 Partition Log Lanes with Offset Cursors; drills into the 9-module `Message Broker Internals` LLD.",
      modules: [
        {
          partId: "topic-manifold",
          name: "Topic Routing Manifold",
          role: "Topic routing & key-based partition selection",
          lldModule: "Producer Handler, Topic Router, Partition Selector (lld-message-broker)",
        },
        {
          partId: "partition-lanes",
          name: "Partition Log Lanes (x3)",
          role: "Append-only partitioned commit logs & consumer offsets",
          lldModule: "Message Log, Consumer Group, Offset Manager, Delivery/Retry/DLQ",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Apache Kafka / Redpanda",
        context:
          "Durable partitioned commit log supporting replayable event streams at millions of messages/sec.",
      },
      {
        system: "RabbitMQ / AWS SNS+SQS",
        context:
          "Topic exchange routing domain events to decoupled service queues with dead-letter inspection.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "traffic-spike",
        trigger: "Consumer lag climbs or a poison-pill payload repeatedly fails deserialization",
        cascadeRisk:
          "Partition head-of-line blocking stalls all subsequent events in that partition.",
        mitigation:
          "Bound retries with backoff and route unprocessable events to the Dead-Letter Queue (DLQ).",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "2–10 ms publish ack; asynchronous consumer lag depends on worker throughput",
      throughputDriver: "Sequential disk append I/O, batching, and partition parallelism",
      primaryBottleneck: "Consumer count cannot exceed partition count within one consumer group",
      scalingKnobs: [
        "Increase topic partitions to scale consumer parallelism",
        "Batch producer writes and tune `acks` durability vs latency",
        "Choose partition keys carefully to avoid hot partitions",
      ],
    },
    interviewPerspective: {
      prompt:
        "How do you guarantee both ordering per entity (e.g., per orderId) and high consumer throughput in a Message Broker?",
      tradeOffs: [
        "Global FIFO across an entire topic limits concurrency to 1 consumer.",
        "Partitioning by entity key preserves strict per-entity order within each partition while scaling horizontally across partitions.",
      ],
    },
    knowledgeCheck: {
      id: "kc-message-broker",
      question:
        "What is the purpose of a Dead-Letter Queue (DLQ) inside Message Broker Internals?",
      options: [
        {
          id: "a",
          label: "To isolate messages that repeatedly fail processing so they stop blocking healthy events",
          feedback: "Correct — DLQs quarantine poison pills for inspection without stalling the main partition.",
        },
        {
          id: "b",
          label: "To cache HTML pages for nearby browser clients",
          feedback: "HTML edge caching belongs to the CDN Edge tier.",
        },
        {
          id: "c",
          label: "To compile SQL queries into B-Tree indexes",
          feedback: "SQL planning belongs to the Database node.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Moving failing messages to a DLQ after max retries prevents infinite retry loops from starving healthy downstream traffic.",
    },
  },

  QueueNode: {
    primitiveType: "QueueNode",
    title: "Queue Node",
    tierLabel: "MESSAGING TIER",
    whatIsThis:
      "A Queue Node is a bounded FIFO buffer that absorbs bursty producer traffic and smooths job delivery to downstream workers at a sustainable pace.",
    whyWeNeedIt:
      "Traffic spikes arrive in sudden bursts, whereas databases and workers have fixed concurrency limits. Without a queue buffer, bursts immediately trigger HTTP 503 drops or resource exhaustion.",
    howItWorks: [
      "Upstream producers or brokers enqueue messages into ordered FIFO Buffer Slots.",
      "Messages wait safely inside the buffer when all downstream Worker Pool cores are busy.",
      "Workers dequeue items in order, honoring visibility timeouts and max-queue-depth backpressure.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Enqueue (in-msg)",
        detail: "Accepts routed events from the Message Broker into the FIFO Buffer Trough.",
      },
      {
        phase: "internal",
        label: "5 FIFO Buffer Slots",
        detail:
          "Holds pending work between Channel Guide Rails while smoothing arrival spikes.",
      },
      {
        phase: "outgoing",
        label: "Dequeue to Worker Pool (out-msg)",
        detail: "Drains buffered jobs at steady pace to Worker Pool consumers.",
      },
    ],
    internalArchitecture: {
      summary:
        "FIFO Buffer Trough containing 5 ordered FIFO Buffer Slots guided between two copper Channel Guide Rails.",
      modules: [
        {
          partId: "fifo-queue-slots",
          name: "FIFO Buffer Slots (x5)",
          role: "Ordered in-flight queue buffer slots",
        },
        {
          partId: "fifo-guide-rails",
          name: "Channel Guide Rails",
          role: "Enforces ordered enqueue/dequeue flow & backpressure bounds",
        },
        {
          partId: "queue-buffer-trough",
          name: "FIFO Buffer Trough",
          role: "Protective buffer housing (X-Ray cutaway shell)",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Amazon SQS / Redis Streams",
        context:
          "Decouples spiky webhook/order ingestion from rate-limited downstream fulfillment workers.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "traffic-spike",
        trigger: "Sustained arrival rate exceeds worker drain rate until maxQueueCapacity fills",
        cascadeRisk:
          "Queue memory/disk saturates and new arrivals begin dropping or blocking producers.",
        mitigation:
          "Autoscale Worker Pool consumers on queue depth, shed low-priority jobs, and alert on queue-age SLOs.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "Queue wait time `W_q` scales sharply as utilization approaches 100%",
      throughputDriver: "Batch dequeue size and worker drain rate vs enqueue rate",
      primaryBottleneck: "Bounded queue depth when consumers stall",
      scalingKnobs: [
        "Set explicit maxQueueCapacity + backpressure policy",
        "Monitor queue age (oldest item age), not just item count",
        "Separate high-priority and bulk queues to avoid head-of-line starvation",
      ],
    },
    interviewPerspective: {
      prompt:
        "Why is monitoring 'oldest message age' often better than monitoring raw queue depth alone?",
      tradeOffs: [
        "10,000 items drained in 2 seconds is healthy; 100 items stuck for 20 minutes indicates stalled workers or poison pills.",
        "Pairing queue depth with oldest-message age gives immediate visibility into consumer health.",
      ],
    },
    knowledgeCheck: {
      id: "kc-queue-node",
      question:
        "How does a Queue Node act as a 'shock absorber' during a sudden Traffic Spike?",
      options: [
        {
          id: "a",
          label: "It buffers excess jobs in FIFO slots so downstream workers process them steadily without crashing",
          feedback: "Correct — queues level peak arrival bursts into steady consumer throughput.",
        },
        {
          id: "b",
          label: "It caches DNS A-records for browser clients",
          feedback: "DNS caching belongs to DNS Resolver, not internal job queues.",
        },
        {
          id: "c",
          label: "It eliminates the need for database durability",
          feedback: "Queues buffer async work; databases still persist transactional state.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Load leveling lets workers stay near optimal concurrency rather than failing under instantaneous burst spikes.",
    },
  },

  DatabaseNode: {
    primitiveType: "DatabaseNode",
    title: "Primary Database Node",
    tierLabel: "STORAGE TIER",
    lldBlueprintId: "lld-database",
    lldBlueprintTitle: "Relational Database Internals",
    whatIsThis:
      "The Primary Database Node is the authoritative ACID transactional storage engine that parses SQL, optimizes indexed query plans, manages buffer-pool pages, and commits writes durably to a Write-Ahead Log.",
    whyWeNeedIt:
      "Caches and queues are ephemeral or eventually consistent. Applications require a durable source of truth that guarantees atomic commits, isolation, and indexed lookups across relational records.",
    howItWorks: [
      "Connection Listener & Connection Pool accept bounded backend DB connections.",
      "Query Parser, Query Planner, and Optimizer build an execution plan using B-Tree Index lookups.",
      "Execution Engine updates Buffer Cache pages, Transaction Manager coordinates locks/MVCC, Write-Ahead Log fsyncs durability, and Replication Handler streams WAL to replicas.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "SQL / Transactional Write (in-db)",
        detail: "Accepts queries and order commits from services and cache misses.",
      },
      {
        phase: "internal",
        label: "Parser -> B-Tree Index -> WAL Platter",
        detail:
          "Flows top-down through Query Parser Layer, B-Tree Index Block, and WAL & Storage Platter.",
      },
      {
        phase: "outgoing",
        label: "Commit Ack & WAL Stream (out-repl)",
        detail:
          "Returns committed rows to services and streams WAL records out-repl to Read Replicas.",
      },
    ],
    internalArchitecture: {
      summary:
        "Database Outer Housing enclosing a Query Parser Layer, B-Tree Index Block, and copper WAL & Storage Platter; drills into the 12-module `Relational Database Internals` LLD.",
      modules: [
        {
          partId: "query-parser-layer",
          name: "Query Parser Layer",
          role: "SQL parsing, planning & cost optimization",
          lldModule: "Connection Listener, Connection Pool, Query Parser, Query Planner, Optimizer",
        },
        {
          partId: "btree-index-block",
          name: "B-Tree Index Block",
          role: "Logarithmic key lookup & buffer pool cache",
          lldModule: "Execution Engine, Buffer Cache Manager, Index Manager",
        },
        {
          partId: "wal-storage-platter",
          name: "WAL & Storage Platter",
          role: "ACID commits, WAL durability & replication stream",
          lldModule: "Storage Engine, Transaction Manager, Write-Ahead Log, Replication Handler",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "PostgreSQL / MySQL InnoDB",
        context:
          "Uses MVCC, shared buffer pools, B-Tree indexes, and WAL/redo logs for durable OLTP workloads.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "slow-database",
        trigger: "Missing index or uncached full-table scan degrades DB latency 7.5x (Experiment B)",
        cascadeRisk:
          "Database queue fills (`DEGRADED` status) and upstream microservices stall waiting for DB connections.",
        mitigation:
          "Add composite B-Tree indexes, tune connection pool bounds, offload reads to ReplicaSet, and shield hot reads with CacheCluster.",
      },
      {
        scenarioTag: "cache-failure",
        trigger: "Upstream Cache Cluster fails, doubling direct SQL read QPS",
        cascadeRisk: "Buffer pool evictions and disk IOPS spike.",
        mitigation: "Ensure Read Replicas and connection limits protect Primary write capacity.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "1–5 ms on buffer-hit indexed queries; 50–500+ ms on unindexed scans or disk contention",
      throughputDriver: "Buffer pool hit rate, NVMe IOPS, and short transaction lock duration",
      primaryBottleneck: "Single-primary write serialization and connection-pool exhaustion",
      scalingKnobs: [
        "B-Tree / covering indexes to eliminate table scans",
        "Connection pooling (e.g., PgBouncer) to bound backend processes",
        "Read/write split to ReplicaSet or horizontal ShardRing",
      ],
    },
    interviewPerspective: {
      prompt:
        "Why does PostgreSQL/MySQL append every write to a Write-Ahead Log (WAL) before updating heap data pages?",
      tradeOffs: [
        "Sequential WAL appends are orders of magnitude faster to fsync than random B-Tree page writes while guaranteeing crash recovery.",
        "Replication Handler can also tail the same WAL stream to keep Read Replicas synchronized.",
      ],
    },
    knowledgeCheck: {
      id: "kc-database-node",
      question:
        "Why does the Write-Ahead Log (WAL) sit at the core of Primary Database durability?",
      options: [
        {
          id: "a",
          label: "Committed changes are flushed sequentially to the WAL first so crashes can replay committed state safely",
          feedback: "Correct — sequential WAL fsync guarantees durability before random data-page flushes.",
        },
        {
          id: "b",
          label: "Because WAL stores browser JavaScript bundles for the CDN",
          feedback: "WAL is an internal database durability log, unrelated to browser assets.",
        },
        {
          id: "c",
          label: "So the database can skip B-Tree indexes on every query",
          feedback: "B-Tree indexes accelerate lookups; WAL ensures write durability and replication.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Writing sequentially to the WAL avoids expensive random disk seeks on commit while allowing crash recovery and replica streaming.",
    },
  },

  ShardRing: {
    primitiveType: "ShardRing",
    title: "Shard Ring",
    tierLabel: "STORAGE TIER",
    whatIsThis:
      "A Shard Ring horizontally partitions large datasets across multiple independent storage shards arranged on a consistent-hash ring.",
    whyWeNeedIt:
      "Once write throughput or dataset size exceeds what a single Primary Database machine can hold or index in RAM, vertical scaling hits hard physical and cost ceilings.",
    howItWorks: [
      "A partition key (such as `tenant_id` or `user_id`) is hashed onto a 32/64-bit ring space.",
      "The Consistent-Hash Ring Bus routes each query straight to the owning radial Shard Node.",
      "Adding a new shard only moves ~1/N of keys around virtual nodes on the ring rather than reshuffling the entire dataset.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "Partitioned Query (in-db)",
        detail: "Receives keyed read/write queries routed by shard key.",
      },
      {
        phase: "internal",
        label: "Consistent-Hash Ring & 4 Shard Nodes",
        detail:
          "Consistent-Hash Ring Bus maps keys cleanly to one of 4 radial Shard Nodes.",
      },
      {
        phase: "outgoing",
        label: "Ring Gossip & Replication (out-repl)",
        detail: "Synchronizes ring membership and replica quorum state across peers.",
      },
    ],
    internalArchitecture: {
      summary:
        "Octagonal Shard Ring Enclosure housing 4 radial Shard Nodes coupled by an equatorial Consistent-Hash Ring Bus.",
      modules: [
        {
          partId: "radial-shard-nodes",
          name: "Shard Nodes (x4)",
          role: "Autonomous storage partitions holding disjoint key ranges",
        },
        {
          partId: "shard-ring-bus",
          name: "Consistent-Hash Ring Bus",
          role: "Virtual-node hash ring mapping keys to owning shards",
        },
        {
          partId: "shard-ring-shroud",
          name: "Shard Ring Enclosure",
          role: "Protective ring housing (X-Ray cutaway shell)",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Apache Cassandra / DynamoDB / Vitess",
        context:
          "Uses consistent hashing and virtual nodes (vnodes) to scale write throughput linearly across dozens of storage shards.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "traffic-spike",
        trigger: "Poor shard key choice (e.g., timestamp or celebrity tenant) creates a hot shard",
        cascadeRisk:
          "One shard saturates at 100% CPU/IOPS while the other three shards sit nearly idle.",
        mitigation:
          "Choose high-cardinality uniform partition keys or composite keys (`tenant_id#bucket`) and monitor per-shard skew.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "Single-shard queries stay fast (2–10 ms); cross-shard scatter-gather queries multiply latency",
      throughputDriver: "Linear write scaling with shard count when partition keys distribute evenly",
      primaryBottleneck: "Cross-shard joins, distributed transactions, and shard resharding",
      scalingKnobs: [
        "Virtual nodes (vnodes) to balance token distribution",
        "Co-locate related records under the same partition key",
        "Avoid unbounded scatter-gather queries on hot paths",
      ],
    },
    interviewPerspective: {
      prompt:
        "What makes a good shard key, and what is the biggest hidden cost of horizontal database sharding?",
      tradeOffs: [
        "High-cardinality uniform keys scale writes linearly, but cross-shard joins and multi-shard ACID transactions become expensive or require 2PC/Sagas.",
        "Defer sharding until read replicas, caching, and vertical tuning are exhausted.",
      ],
    },
    knowledgeCheck: {
      id: "kc-shard-ring",
      question:
        "Why do distributed storage rings use consistent hashing with virtual nodes instead of `hash(key) % N`?",
      options: [
        {
          id: "a",
          label: "Adding or removing a shard only relocates ~1/N of keys instead of remapping almost every key",
          feedback: "Correct — consistent hashing avoids catastrophic data movement when cluster size changes.",
        },
        {
          id: "b",
          label: "Because modulo arithmetic cannot hash string keys",
          feedback: "Modulo works on hashed integers, but shifts nearly all keys whenever N changes.",
        },
        {
          id: "c",
          label: "To disable replication across storage nodes",
          feedback: "Consistent hashing works alongside replication factors to place replicas on successor nodes.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Changing `N` in `hash(key) % N` invalidates almost every key's placement, whereas a consistent-hash ring moves only the fraction owned by the added/removed node.",
    },
  },

  ReplicaSet: {
    primitiveType: "ReplicaSet",
    title: "Read Replica Set",
    tierLabel: "STORAGE TIER",
    whatIsThis:
      "A Read Replica Set pairs a Primary storage node with synchronized Secondary Replicas so read-heavy queries scale horizontally while preserving high-availability failover.",
    whyWeNeedIt:
      "Most web platforms have 10x–50x more reads than writes. Running catalog/search reads on the single Primary Database steals CPU and buffer locks needed for transactional writes.",
    howItWorks: [
      "Primary Database commits authoritative writes and streams WAL records over the Replication Sync Link.",
      "Secondary Replicas continuously apply the WAL stream to stay nearly up to date.",
      "Read-heavy services (like Product Service) route read queries to Secondary Replicas (`out-db`), freeing the Primary for writes.",
    ],
    requestLifecycle: [
      {
        phase: "incoming",
        label: "WAL Replication & Queries (in-repl / in-db)",
        detail: "Ingests WAL changes from Primary Database and read/write queries.",
      },
      {
        phase: "internal",
        label: "Primary Node & 2 Secondary Replicas",
        detail:
          "Replication Sync Link bridges the Primary Storage Node to Secondary Replicas (x2).",
      },
      {
        phase: "outgoing",
        label: "Scaled Read Results (out-db)",
        detail: "Serves concurrent read traffic to Product Service and Worker Pool.",
      },
    ],
    internalArchitecture: {
      summary:
        "Replica Set Enclosure containing 1 Primary Storage Node, 2 Secondary Replicas, and an overhead Replication Sync Link bridge.",
      modules: [
        {
          partId: "replica-primary-cylinder",
          name: "Primary Storage Node",
          role: "Authoritative write target and WAL source",
        },
        {
          partId: "secondary-replica-cylinders",
          name: "Secondary Replicas (x2)",
          role: "Read-only followers serving scaled query traffic",
        },
        {
          partId: "replication-link-bridge",
          name: "Replication Sync Link",
          role: "Continuous WAL streaming conduit from Primary to Secondaries",
        },
      ],
    },
    realWorldExamples: [
      {
        system: "Amazon RDS Read Replicas / MongoDB Replica Sets",
        context:
          "Separates OLTP write primary from read pools and enables automated promotion during primary failure.",
      },
    ],
    failureScenarios: [
      {
        scenarioTag: "slow-database",
        trigger: "Heavy write burst causes asynchronous replication lag on Secondaries",
        cascadeRisk:
          "A user writes an update and immediately reads stale data from a lagging replica (read-your-own-writes anomaly).",
        mitigation:
          "Route immediate post-write reads to Primary (or track LSN/session tokens) while keeping general catalog reads on replicas.",
      },
    ],
    performanceConsiderations: {
      latencyProfile: "2–8 ms for replica reads; async replication lag typically 5–100 ms",
      throughputDriver: "Number of read replicas and network WAL bandwidth",
      primaryBottleneck: "Write throughput still bounded by the single Primary; async lag under bulk writes",
      scalingKnobs: [
        "Read-your-own-writes pinning to Primary after mutations",
        "Async vs semi-synchronous replication for RPO=0 durability",
        "Promote secondary automatically via consensus/lease fencing",
      ],
    },
    interviewPerspective: {
      prompt:
        "How do you solve 'read-your-own-writes' consistency when an app uses Read Replicas?",
      tradeOffs: [
        "Synchronous replication to all replicas removes lag but increases write latency and ties availability to replica health.",
        "Pinning a user's reads to Primary for a short post-write window—or checking WAL LSN position—keeps writes fast and reads consistent.",
      ],
    },
    knowledgeCheck: {
      id: "kc-replica-set",
      question:
        "How does Read/Write splitting with a Replica Set help Product Service scale without hurting Order Service?",
      options: [
        {
          id: "a",
          label: "Catalog reads go to Secondary Replicas, preserving Primary Database CPU and locks for Order writes",
          feedback: "Correct — isolating read traffic protects transactional write headroom on Primary.",
        },
        {
          id: "b",
          label: "Secondary Replicas handle all browser DNS resolution",
          feedback: "Replicas execute database reads, not DNS.",
        },
        {
          id: "c",
          label: "Replication Sync Link replaces the Message Broker for HTTP responses",
          feedback: "WAL replication syncs storage state, whereas brokers decouple domain events.",
        },
      ],
      correctOptionId: "a",
      explanation:
        "Offloading high-volume reads onto Secondary Replicas leaves the Primary focused on consistent ACID writes.",
    },
  },
};

const NODE_OR_COMPONENT_TO_PRIMITIVE: Readonly<Record<string, PrimitiveType>> = {
  "client-cluster": "ClientCluster",
  "dns-resolver": "DNSResolver",
  "cdn-edge": "CDNEdge",
  "api-gateway": "APIGateway",
  "ingress-gateway": "APIGateway",
  "load-balancer": "LoadBalancer",
  "service-discovery": "ServiceDiscovery",
  "user-service": "ServiceNode",
  "product-service": "ServiceNode",
  "order-service": "ServiceNode",
  "compute-rack": "ServiceNode",
  "service-api-1": "ServiceNode",
  "service-api-2": "ServiceNode",
  "worker-pool": "WorkerPool",
  "cache-node": "CacheNode",
  "cache-cluster": "CacheCluster",
  "message-broker": "MessageBroker",
  "queue-node": "QueueNode",
  "database-node": "DatabaseNode",
  "storage-stack": "DatabaseNode",
  "shard-ring": "ShardRing",
  "replica-set": "ReplicaSet",
};

const LLD_BLUEPRINT_TO_PRIMITIVE: Readonly<Record<string, PrimitiveType>> = {
  "lld-api-gateway": "APIGateway",
  "lld-request-router-internals": "APIGateway",
  "lld-load-balancer": "LoadBalancer",
  "lld-microservice": "ServiceNode",
  "lld-cache-cluster": "CacheCluster",
  "lld-message-broker": "MessageBroker",
  "lld-database": "DatabaseNode",
  "lld-worker-pool": "WorkerPool",
};

export function resolveComponentLearningEntry(params: {
  readonly primitiveType?: PrimitiveType;
  readonly componentId?: string;
  readonly lldBlueprintId?: string;
}): ComponentLearningEntry {
  if (params.primitiveType && COMPONENT_LEARNING_GUIDE[params.primitiveType]) {
    return COMPONENT_LEARNING_GUIDE[params.primitiveType];
  }
  if (params.lldBlueprintId) {
    const mapped = LLD_BLUEPRINT_TO_PRIMITIVE[params.lldBlueprintId];
    if (mapped) {
      return COMPONENT_LEARNING_GUIDE[mapped];
    }
  }
  if (params.componentId) {
    const exact = NODE_OR_COMPONENT_TO_PRIMITIVE[params.componentId];
    if (exact) {
      return COMPONENT_LEARNING_GUIDE[exact];
    }
    const idLower = params.componentId.toLowerCase();
    if (idLower.includes("gateway")) return COMPONENT_LEARNING_GUIDE.APIGateway;
    if (idLower.includes("balancer") || idLower.includes("lb")) {
      return COMPONENT_LEARNING_GUIDE.LoadBalancer;
    }
    if (idLower.includes("dns")) return COMPONENT_LEARNING_GUIDE.DNSResolver;
    if (idLower.includes("cdn") || idLower.includes("edge")) {
      return COMPONENT_LEARNING_GUIDE.CDNEdge;
    }
    if (idLower.includes("cache-cluster")) return COMPONENT_LEARNING_GUIDE.CacheCluster;
    if (idLower.includes("cache")) return COMPONENT_LEARNING_GUIDE.CacheNode;
    if (idLower.includes("broker")) return COMPONENT_LEARNING_GUIDE.MessageBroker;
    if (idLower.includes("queue")) return COMPONENT_LEARNING_GUIDE.QueueNode;
    if (idLower.includes("worker")) return COMPONENT_LEARNING_GUIDE.WorkerPool;
    if (idLower.includes("replica")) return COMPONENT_LEARNING_GUIDE.ReplicaSet;
    if (idLower.includes("shard")) return COMPONENT_LEARNING_GUIDE.ShardRing;
    if (idLower.includes("database") || idLower.includes("db")) {
      return COMPONENT_LEARNING_GUIDE.DatabaseNode;
    }
    if (idLower.includes("discovery")) {
      return COMPONENT_LEARNING_GUIDE.ServiceDiscovery;
    }
    if (idLower.includes("client")) return COMPONENT_LEARNING_GUIDE.ClientCluster;
    if (idLower.includes("service")) return COMPONENT_LEARNING_GUIDE.ServiceNode;
  }
  return COMPONENT_LEARNING_GUIDE.APIGateway;
}
