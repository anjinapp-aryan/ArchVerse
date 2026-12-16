import { REQUEST_JOURNEY_SIM_CONFIG } from "@/engine/simulation/lessonTopologies";
import { validateLessonDefinition } from "./lessonSchema";
import type { LessonDefinition } from "./lessonTypes";

export const REQUEST_JOURNEY_COMPONENT_IDS: readonly string[] = [
  "client-cluster",
  "dns-resolver",
  "cdn-edge",
  "api-gateway",
  "load-balancer",
  "user-service",
  "product-service",
  "order-service",
  "cache-cluster",
  "message-broker",
  "queue-node",
  "worker-pool",
  "database-node",
  "replica-set",
];

export const REQUEST_JOURNEY_CONNECTION_IDS: readonly string[] = [
  "conn-client-dns",
  "conn-client-cdn",
  "conn-cdn-gateway",
  "conn-gateway-lb",
  "conn-lb-user",
  "conn-lb-product",
  "conn-lb-order",
  "conn-order-product",
  "conn-user-cache",
  "conn-product-cache",
  "conn-user-db",
  "conn-product-replica",
  "conn-order-db",
  "conn-cache-db",
  "conn-order-broker",
  "conn-broker-queue",
  "conn-queue-worker",
  "conn-db-replica",
  "conn-worker-replica",
];

const RAW_REQUEST_JOURNEY_LESSON: LessonDefinition = {
  id: "lesson-request-journey",
  sheetCode: "AV-L01-RJ",
  title: "How a Request Travels Through a Distributed System",
  subtitle:
    "Follow a real request from a user's browser through a distributed application, understand every infrastructure component, observe the network flow, and experiment with system behavior.",
  description:
    "An interactive, deterministic 3D walkthrough tracing synchronous HTTP request/response lifecycles, DNS and CDN edge routing, load-balanced microservices, cache hits and misses, asynchronous queue decoupling, database read/write separation, and failure recovery.",
  domain: "distributed-systems",
  mode: "hld",
  durationMs: 24_000,
  learningObjectives: [
    "Trace a complete HTTP request from the client browser across edge, gateway, compute, cache, messaging, and persistence tiers.",
    "Distinguish synchronous client-blocking hops from asynchronous background event pipelines.",
    "Evaluate why DNS, CDN, caching, and load balancing reduce tail latency and isolate failures.",
    "Observe measurable latency, queue-depth, throughput, and health effects across controlled failure scenarios.",
  ],
  componentIds: REQUEST_JOURNEY_COMPONENT_IDS,
  connectionIds: REQUEST_JOURNEY_CONNECTION_IDS,
  chapters: [
    {
      id: "ch-01-user-request",
      order: 1,
      title: "The User Sends a Request",
      startMs: 0,
      endMs: 1_800,
      summary:
        "A client initiates an HTTP request with method, path, headers, and optional payload over the client/server boundary.",
      focusArea: "Browser / Client Cluster",
      completionCondition: {
        kind: "all-steps-visited",
        requiredStepIds: ["step-01-http-intent", "step-01-request-headers"],
      },
      steps: [
        {
          id: "step-01-http-intent",
          chapterId: "ch-01-user-request",
          order: 1,
          title: "Initiating the Client/Server Request",
          startMs: 0,
          endMs: 900,
          summary:
            "When a user navigates to a URL or triggers an action, the browser constructs an HTTP request targeting a remote server cluster.",
          deepDive:
            "In the client/server model, clients initiate communication and wait for a structured server response. Rather than sending raw UI pixels back first, modern web applications separate client rendering from backend APIs over stateless HTTP/HTTPS exchanges.",
          keyTakeaways: [
            "HTTP requests pair a verb (GET, POST) and target URI with structured metadata.",
            "Clients initiate requests independently; backend tiers remain decoupled from client hardware.",
          ],
          highlightComponentIds: ["client-cluster"],
          highlightConnectionIds: ["conn-client-dns", "conn-client-cdn"],
          primaryComponentId: "client-cluster",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-component",
            targetId: "client-cluster",
            preset: "isometric",
          },
          eventTypes: ["REQUEST_RECEIVED", "PROCESSING_STARTED"],
          inspectHint:
            "Browser / Client represents external terminals (single terminal group without internal server cutaway).",
        },
        {
          id: "step-01-request-headers",
          chapterId: "ch-01-user-request",
          order: 2,
          title: "Headers, Payload & Response Contract",
          startMs: 900,
          endMs: 1_800,
          summary:
            "Request headers carry Host, Authorization, Content-Type, and trace correlation IDs so downstream infrastructure can route and measure the request.",
          deepDive:
            "Before a single byte of application JSON returns, headers inform proxies, CDNs, and gateways how to authenticate, compress, or cache the exchange. Every synchronous HTTP request closes with a matching response containing a status code and body.",
          keyTakeaways: [
            "Headers hold routing and policy metadata without altering the payload body.",
            "HTTP follows a request/response contract paired cleanly over TCP/TLS connections.",
          ],
          highlightComponentIds: ["client-cluster", "dns-resolver"],
          highlightConnectionIds: ["conn-client-dns"],
          primaryComponentId: "client-cluster",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-connection",
            targetId: "conn-client-dns",
            preset: "isometric",
          },
          eventTypes: ["REQUEST_FORWARDED"],
        },
      ],
    },
    {
      id: "ch-02-dns-resolution",
      order: 2,
      title: "DNS Resolution",
      startMs: 1_800,
      endMs: 3_600,
      summary:
        "Human-readable domain names are translated into routable IP addresses via hierarchical DNS lookup and TTL-based DNS caching.",
      focusArea: "DNS Resolver",
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: ["step-02-dns-lookup", "step-02-dns-caching"],
      },
      steps: [
        {
          id: "step-02-dns-lookup",
          chapterId: "ch-02-dns-resolution",
          order: 1,
          title: "Translating Domain Name to IP",
          startMs: 1_800,
          endMs: 2_700,
          summary:
            "Network sockets connect to IP addresses, not hostnames; the browser queries a recursive DNS Resolver to discover where the domain lives.",
          deepDive:
            "If neither browser nor OS cache holds a fresh record, a recursive DNS Resolver walks root, Top-Level Domain (TLD), and authoritative nameservers to resolve a hostname such as api.archverse.dev into an IPv4/IPv6 endpoint.",
          keyTakeaways: [
            "DNS decouples human-friendly domain names from changeable server IP addresses.",
            "Traffic routing and failover can shift IPs seamlessly via DNS updates.",
          ],
          highlightComponentIds: ["client-cluster", "dns-resolver"],
          highlightConnectionIds: ["conn-client-dns"],
          primaryComponentId: "dns-resolver",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-component",
            targetId: "dns-resolver",
            preset: "isometric",
          },
          eventTypes: [
            "REQUEST_FORWARDED",
            "PROCESSING_STARTED",
            "PROCESSING_COMPLETED",
          ],
        },
        {
          id: "step-02-dns-caching",
          chapterId: "ch-02-dns-resolution",
          order: 2,
          title: "DNS Response & TTL Caching",
          startMs: 2_700,
          endMs: 3_600,
          summary:
            "Once resolved, the IP answer returns to the client and stays cached for its Time-To-Live (TTL), allowing subsequent requests to skip DNS lookup.",
          deepDive:
            "Notice in the simulation that periodic requests perform the DNS round-trip while warm-cache requests jump directly across the edge connection. Lower TTLs accelerate failover cutover; higher TTLs reduce lookup overhead.",
          keyTakeaways: [
            "DNS caching eliminates repeated resolver hops on consecutive user requests.",
            "TTL governs the tradeoff between fast DNS failover and low lookup overhead.",
          ],
          highlightComponentIds: ["dns-resolver", "client-cluster", "cdn-edge"],
          highlightConnectionIds: ["conn-client-dns", "conn-client-cdn"],
          primaryComponentId: "dns-resolver",
          flowKind: "synchronous-response",
          cameraCue: {
            mode: "focus-connection",
            targetId: "conn-client-cdn",
            preset: "isometric",
          },
          eventTypes: ["RESPONSE_RECEIVED", "REQUEST_FORWARDED"],
        },
      ],
      knowledgeCheck: {
        id: "quiz-ch-02-dns",
        question: "Why does DNS resolution happen before the HTTP request reaches the application?",
        options: [
          {
            id: "a",
            label: "To encrypt HTTP payloads before TLS negotiation",
            feedback: "Encryption happens during TLS after a destination IP is already known.",
          },
          {
            id: "b",
            label: "To map the human-readable domain name into a routable IP address",
            feedback: "Correct — network transport needs an IP address before opening TCP/TLS.",
          },
          {
            id: "c",
            label: "To balance database write transactions across primary shards",
            feedback: "Sharding and writes are handled inside backend data infrastructure, not DNS.",
          },
        ],
        correctOptionId: "b",
        explanation:
          "IP routing requires a numeric network address. DNS bridges human hostnames to routable IPs and caches the result with a TTL.",
      },
    },
    {
      id: "ch-03-cdn-edge",
      order: 3,
      title: "CDN and Edge Network",
      startMs: 3_600,
      endMs: 5_800,
      summary:
        "Geographically distributed Edge Points of Presence serve cached static assets close to users and forward origin-bound API calls downstream.",
      focusArea: "CDN Edge Network",
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: ["step-03-cdn-hit", "step-03-cdn-miss-origin"],
      },
      steps: [
        {
          id: "step-03-cdn-hit",
          chapterId: "ch-03-cdn-edge",
          order: 1,
          title: "Edge Cache Hit (Short-Circuit Response)",
          startMs: 3_600,
          endMs: 4_700,
          summary:
            "A CDN (Content Delivery Network) caches static media and cacheable responses at edge PoPs near the user, returning immediately on a cache hit.",
          deepDive:
            "When the CDN holds a valid cached copy (CACHE_HIT), it responds straight back over the edge link without waking the API Gateway, microservices, or databases—cutting round-trip latency dramatically.",
          keyTakeaways: [
            "Edge locations slash physical network distance for static and cacheable responses.",
            "CDN hits protect origin compute and databases from unnecessary load.",
          ],
          highlightComponentIds: ["cdn-edge", "client-cluster"],
          highlightConnectionIds: ["conn-client-cdn"],
          primaryComponentId: "cdn-edge",
          flowKind: "synchronous-response",
          cameraCue: {
            mode: "focus-component",
            targetId: "cdn-edge",
            preset: "isometric",
          },
          eventTypes: ["CACHE_LOOKUP_STARTED", "CACHE_HIT", "RESPONSE_RETURNED"],
        },
        {
          id: "step-03-cdn-miss-origin",
          chapterId: "ch-03-cdn-edge",
          order: 2,
          title: "Cache Miss & Origin Shield Forwarding",
          startMs: 4_700,
          endMs: 5_800,
          summary:
            "Dynamic or uncached API requests trigger an edge cache miss (CACHE_MISS) and traverse onward from the CDN to the origin API Gateway.",
          deepDive:
            "Compare the short green return packets on CDN hits against the deeper blue forward packets continuing past the CDN to the API Gateway when dynamic state must be computed at origin.",
          keyTakeaways: [
            "Cache misses forward requests downstream to the origin API Gateway.",
            "Edge vs origin separation isolates static asset bandwidth from dynamic business logic.",
          ],
          highlightComponentIds: ["cdn-edge", "api-gateway"],
          highlightConnectionIds: ["conn-cdn-gateway"],
          primaryComponentId: "cdn-edge",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-connection",
            targetId: "conn-cdn-gateway",
            preset: "isometric",
          },
          eventTypes: ["CACHE_MISS", "REQUEST_FORWARDED"],
        },
      ],
      knowledgeCheck: {
        id: "quiz-ch-03-cdn",
        question: "What is the key performance difference between a CDN hit and a CDN miss?",
        options: [
          {
            id: "a",
            label: "A CDN hit responds directly from the nearby edge without contacting origin servers",
            feedback: "Correct — skipping downstream gateway, microservice, and DB tiers yields low latency.",
          },
          {
            id: "b",
            label: "A CDN hit bypasses TLS and skips TCP entirely",
            feedback: "CDN connections still use secure transport; they bypass origin round-trips, not TLS.",
          },
          {
            id: "c",
            label: "A CDN miss drops the packet instead of calling the origin",
            feedback: "On a miss, the edge forwards the request to the origin API Gateway.",
          },
        ],
        correctOptionId: "a",
        explanation:
          "Serving from a geographically close edge PoP avoids origin network traversal and backend processing.",
      },
    },
    {
      id: "ch-04-api-gateway",
      order: 4,
      title: "API Gateway",
      startMs: 5_800,
      endMs: 7_800,
      summary:
        "The API Gateway provides a unified ingress boundary where configurable routing, authentication checks, and rate-limiting policies can run before internal forwarding.",
      focusArea: "API Gateway",
      completionCondition: {
        kind: "all-steps-visited",
        requiredStepIds: ["step-04-gateway-policies", "step-04-gateway-routing"],
      },
      steps: [
        {
          id: "step-04-gateway-policies",
          chapterId: "ch-04-api-gateway",
          order: 1,
          title: "Configurable Ingress Safeguards",
          startMs: 5_800,
          endMs: 6_800,
          summary:
            "As the single API front door, a gateway often hosts configurable stages such as token validation, rate limiting, and request normalization.",
          deepDive:
            "Not every API Gateway enables every capability—simple topologies may only route paths, whereas multi-tenant public APIs configure JWT verification, per-key rate limits, and payload transformation at the gateway.",
          keyTakeaways: [
            "Authentication, authorization, and rate limiting are configurable capabilities, not mandatory for all gateways.",
            "Centralizing cross-cutting ingress rules prevents duplicate logic across microservices.",
          ],
          highlightComponentIds: ["api-gateway"],
          highlightConnectionIds: ["conn-cdn-gateway"],
          primaryComponentId: "api-gateway",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-component",
            targetId: "api-gateway",
            preset: "isometric",
          },
          eventTypes: ["REQUEST_RECEIVED", "PROCESSING_STARTED"],
        },
        {
          id: "step-04-gateway-routing",
          chapterId: "ch-04-api-gateway",
          order: 2,
          title: "Path Matching & Internal Forwarding",
          startMs: 6_800,
          endMs: 7_800,
          summary:
            "After policy evaluation completes, the gateway matches the route prefix and forwards the request inward toward the Load Balancer.",
          deepDive:
            "Notice inside the exploded/X-Ray API Gateway assembly how the route table, auth filter, and rate limiter sit cleanly inline along the forward ingress pipe.",
          keyTakeaways: [
            "External clients interact with one logical endpoint even when dozens of services exist behind it.",
            "Gateways forward accepted requests cleanly toward load balancing and internal compute pools.",
          ],
          highlightComponentIds: ["api-gateway", "load-balancer"],
          highlightConnectionIds: ["conn-gateway-lb"],
          primaryComponentId: "api-gateway",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-connection",
            targetId: "conn-gateway-lb",
            preset: "isometric",
          },
          eventTypes: ["PROCESSING_COMPLETED", "REQUEST_FORWARDED"],
        },
      ],
    },
    {
      id: "ch-05-load-balancer",
      order: 5,
      title: "Load Balancer",
      startMs: 7_800,
      endMs: 10_000,
      summary:
        "Load Balancers monitor backend health and distribute incoming requests across multiple application service instances to prevent single-node saturation.",
      focusArea: "Load Balancer",
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: ["step-05-lb-distribution", "step-05-lb-healthcheck"],
      },
      steps: [
        {
          id: "step-05-lb-distribution",
          chapterId: "ch-05-load-balancer",
          order: 1,
          title: "Traffic Distribution Across Backend Pools",
          startMs: 7_800,
          endMs: 8_900,
          summary:
            "Using routing strategies such as round-robin or least-connections, the Load Balancer spreads incoming traffic evenly across User, Product, and Order backends.",
          deepDive:
            "Horizontal scaling only works if traffic fans out reliably. Watch requests alternate deterministically across the three service conduits instead of overloading a single compute instance.",
          keyTakeaways: [
            "Load balancing decouples logical endpoints from individual server processes.",
            "Round-robin and health-aware strategies maximize aggregate throughput.",
          ],
          highlightComponentIds: [
            "load-balancer",
            "user-service",
            "product-service",
            "order-service",
          ],
          highlightConnectionIds: [
            "conn-lb-user",
            "conn-lb-product",
            "conn-lb-order",
          ],
          primaryComponentId: "load-balancer",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-component",
            targetId: "load-balancer",
            preset: "isometric",
          },
          eventTypes: ["PROCESSING_STARTED", "REQUEST_FORWARDED"],
        },
        {
          id: "step-05-lb-healthcheck",
          chapterId: "ch-05-load-balancer",
          order: 2,
          title: "Health Checks & Unhealthy Node Isolation",
          startMs: 8_900,
          endMs: 10_000,
          summary:
            "Active health checks detect degraded or offline service instances and steer new arrivals toward healthy backends.",
          deepDive:
            "Try running the Node Failure & Recovery experiment: when User Service goes offline at t = 7s, traffic targeting it drops in flight while the Load Balancer reroutes subsequent arrivals across remaining healthy nodes until recovery at 15s.",
          keyTakeaways: [
            "Health probes turn single-node crashes into bounded partial degradation.",
            "Exploding or X-Raying the Load Balancer reveals its frontend listener, health probe, and routing bar.",
          ],
          highlightComponentIds: ["load-balancer", "user-service"],
          highlightConnectionIds: ["conn-lb-user", "conn-lb-product"],
          primaryComponentId: "load-balancer",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-connection",
            targetId: "conn-lb-user",
            preset: "isometric",
          },
          eventTypes: ["NODE_FAILURE", "REQUEST_DROPPED", "REQUEST_FORWARDED"],
        },
      ],
      knowledgeCheck: {
        id: "quiz-ch-05-lb",
        question: "What happens if a backend instance crashes behind a health-checking Load Balancer?",
        options: [
          {
            id: "a",
            label: "The Load Balancer stops sending new requests to the unhealthy instance and shifts load to healthy ones",
            feedback: "Correct — health checks isolate failed backends while keeping the service online.",
          },
          {
            id: "b",
            label: "The Load Balancer stores the failed instance's database tables locally",
            feedback: "Load balancers route network traffic; they do not replicate storage state.",
          },
          {
            id: "c",
            label: "The client browser must manually pick another backend IP",
            feedback: "Clients target the virtual IP/gateway; backend failover stays transparent.",
          },
        ],
        correctOptionId: "a",
        explanation:
          "Continuous health probes allow a Load Balancer to eject failed nodes from rotation until they recover cleanly.",
      },
    },
    {
      id: "ch-06-microservices",
      order: 6,
      title: "Microservices",
      startMs: 10_000,
      endMs: 12_400,
      summary:
        "Domain-focused services (User, Product, Order) encapsulate bounded business logic behind explicit API boundaries and communicate over well-defined contracts.",
      focusArea: "Application Services Tier",
      completionCondition: {
        kind: "all-steps-visited",
        requiredStepIds: ["step-06-domain-boundaries", "step-06-service-calls"],
      },
      steps: [
        {
          id: "step-06-domain-boundaries",
          chapterId: "ch-06-microservices",
          order: 1,
          title: "Service Responsibilities & Independent Scaling",
          startMs: 10_000,
          endMs: 11_200,
          summary:
            "Splitting an application into User, Product, and Order services allows each domain to deploy, scale concurrency, and fail independently.",
          deepDive:
            "Each microservice maintains its own request queue and bounded worker concurrency pool. Notice in telemetry how read-heavy catalog lookups on Product Service behave differently from transactional Order Service flows.",
          keyTakeaways: [
            "API boundaries enforce clear ownership across teams and runtime workloads.",
            "Each node exposes queue depth, active worker count, and latency telemetry independently.",
          ],
          highlightComponentIds: [
            "user-service",
            "product-service",
            "order-service",
          ],
          highlightConnectionIds: ["conn-lb-user", "conn-lb-product", "conn-lb-order"],
          primaryComponentId: "user-service",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-component",
            targetId: "user-service",
            preset: "isometric",
          },
          eventTypes: ["PROCESSING_STARTED", "PROCESSING_COMPLETED"],
        },
        {
          id: "step-06-service-calls",
          chapterId: "ch-06-microservices",
          order: 2,
          title: "Synchronous Service-to-Service Communication",
          startMs: 11_200,
          endMs: 12_400,
          summary:
            "Services frequently invoke peer APIs synchronously (such as Order Service verifying item metadata via Product Service) before committing writes.",
          deepDive:
            "Synchronous service-to-service calls add sequential network + processing latency to the user's critical path, which is why timeouts, retries, and decoupling non-critical work matter.",
          keyTakeaways: [
            "Watch Order Service call Product Service synchronously along conn-order-product.",
            "Every synchronous RPC hop adds directly to total tail latency.",
          ],
          highlightComponentIds: ["order-service", "product-service"],
          highlightConnectionIds: ["conn-order-product"],
          primaryComponentId: "order-service",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-connection",
            targetId: "conn-order-product",
            preset: "isometric",
          },
          eventTypes: ["REQUEST_FORWARDED", "PROCESSING_COMPLETED"],
        },
      ],
    },
    {
      id: "ch-07-cache",
      order: 7,
      title: "Cache",
      startMs: 12_400,
      endMs: 14_800,
      summary:
        "In-memory Cache Clusters answer hot key lookups in tens of milliseconds, shielding origin databases while relying on TTL expiration or explicit invalidation.",
      focusArea: "Cache Cluster",
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: ["step-07-cache-hit-path", "step-07-cache-miss-fallback"],
      },
      steps: [
        {
          id: "step-07-cache-hit-path",
          chapterId: "ch-07-cache",
          order: 1,
          title: "Cache Keys, TTL & Fast Cache Hits",
          startMs: 12_400,
          endMs: 13_600,
          summary:
            "Services construct deterministic cache keys (e.g., user:42) and check RAM-backed Cache Cluster nodes first for fast sub-second hits.",
          deepDive:
            "Under the Cache-Aside pattern, a CACHE_HIT immediately satisfies the lookup and starts the green synchronous response path back through the service tier—completely sparing disk-backed databases.",
          keyTakeaways: [
            "Cache hits avoid expensive database queries and reduce origin CPU/IOPS pressure.",
            "Time-To-Live (TTL) and invalidation on writes bound stale data windows.",
          ],
          highlightComponentIds: ["cache-cluster", "user-service", "product-service"],
          highlightConnectionIds: ["conn-user-cache", "conn-product-cache"],
          primaryComponentId: "cache-cluster",
          flowKind: "synchronous-response",
          cameraCue: {
            mode: "focus-component",
            targetId: "cache-cluster",
            preset: "isometric",
          },
          eventTypes: ["CACHE_LOOKUP_STARTED", "CACHE_HIT"],
        },
        {
          id: "step-07-cache-miss-fallback",
          chapterId: "ch-07-cache",
          order: 2,
          title: "Cache Miss, Database Fallback & Invalidation",
          startMs: 13_600,
          endMs: 14_800,
          summary:
            "On a CACHE_MISS—or when the cache cluster fails—traffic falls through to Primary Database or Replicas, trading higher latency for authoritative reads.",
          deepDive:
            "Use the Cache Miss / Failure experiment to compare telemetry side-by-side: removing the cache forces database query count, queue depth, and end-to-end p95 latency sharply upward.",
          keyTakeaways: [
            "Cache misses add both lookup overhead and downstream database latency.",
            "High cache hit ratios preserve headroom against sudden read spikes.",
          ],
          highlightComponentIds: ["cache-cluster", "database-node"],
          highlightConnectionIds: ["conn-cache-db"],
          primaryComponentId: "cache-cluster",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-connection",
            targetId: "conn-cache-db",
            preset: "isometric",
          },
          eventTypes: ["CACHE_MISS", "DATABASE_QUERY_STARTED"],
        },
      ],
      knowledgeCheck: {
        id: "quiz-ch-07-cache",
        question: "What happens immediately after a cache miss in a read-through/cache-aside backend?",
        options: [
          {
            id: "a",
            label: "The client displays an HTTP 500 error permanently",
            feedback: "A cache miss is normal when a key is cold or expired—not a fatal failure.",
          },
          {
            id: "b",
            label: "The request falls back to query the authoritative database, raising latency and DB load",
            feedback: "Correct — origin DB queries fulfill the miss at higher latency cost.",
          },
          {
            id: "c",
            label: "DNS re-resolves the browser hostname",
            feedback: "DNS occurred before ingress and is unrelated to application cache misses.",
          },
        ],
        correctOptionId: "b",
        explanation:
          "Cache misses fall through to database storage (and typically repopulate the cache with a fresh TTL).",
      },
    },
    {
      id: "ch-08-messaging-queue",
      order: 8,
      title: "Message Broker and Queue",
      startMs: 14_800,
      endMs: 17_400,
      summary:
        "Producers publish asynchronous domain events to a Message Broker and FIFO Queue so background Worker Pools process side-effects without blocking the client HTTP response.",
      focusArea: "Broker, Queue & Worker Pool",
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: ["step-08-async-publish", "step-08-async-workers"],
      },
      steps: [
        {
          id: "step-08-async-publish",
          chapterId: "ch-08-messaging-queue",
          order: 1,
          title: "Publishing Events & Decoupling Producers",
          startMs: 14_800,
          endMs: 16_100,
          summary:
            "After Order Service commits an order to Primary Database, it publishes an asynchronous OrderCreated event to the Message Broker.",
          deepDive:
            "CRITICAL DISTINCTION: Not every packet in the 3D diagram belongs to the blocking HTTP response! Once Primary Database persists the order, Order Service can immediately respond to the user while downstream billing/receipt tasks travel asynchronously through the broker.",
          keyTakeaways: [
            "Producers hand off durable messages without waiting for slow consumers.",
            "Synchronous HTTP latency stays bounded even when background jobs take seconds.",
          ],
          highlightComponentIds: ["order-service", "message-broker", "queue-node"],
          highlightConnectionIds: ["conn-order-broker", "conn-broker-queue"],
          primaryComponentId: "message-broker",
          flowKind: "asynchronous-background",
          cameraCue: {
            mode: "focus-component",
            targetId: "message-broker",
            preset: "isometric",
          },
          eventTypes: ["REQUEST_FORWARDED", "QUEUE_UPDATED"],
        },
        {
          id: "step-08-async-workers",
          chapterId: "ch-08-messaging-queue",
          order: 2,
          title: "Queue Buffering & Worker Pool Execution",
          startMs: 16_100,
          endMs: 17_400,
          summary:
            "Queues absorb bursty traffic spikes smoothly, letting concurrent Worker Pool consumers drain jobs and update downstream read projections at a steady pace.",
          deepDive:
            "Watch Queue Node buffer queued jobs when concurrency fills up under a Traffic Spike—acting as a shock absorber that prevents downstream workers or replicas from collapsing.",
          keyTakeaways: [
            "Queues buffer load spikes and isolate consumer failures via retries.",
            "Asynchronous worker completion updates secondary projections independently of the user response.",
          ],
          highlightComponentIds: ["queue-node", "worker-pool", "replica-set"],
          highlightConnectionIds: ["conn-queue-worker", "conn-worker-replica"],
          primaryComponentId: "worker-pool",
          flowKind: "asynchronous-background",
          cameraCue: {
            mode: "focus-component",
            targetId: "worker-pool",
            preset: "isometric",
          },
          eventTypes: ["PROCESSING_STARTED", "PROCESSING_COMPLETED", "QUEUE_UPDATED"],
        },
      ],
      knowledgeCheck: {
        id: "quiz-ch-08-async",
        question: "Why publish heavy post-order work (receipts, analytics) through a Message Broker & Queue instead of inside the synchronous HTTP handler?",
        options: [
          {
            id: "a",
            label: "To reduce user-facing response latency and decouple slow or bursty background work",
            feedback: "Correct — clients get fast confirmation while workers absorb spikes asynchronously.",
          },
          {
            id: "b",
            label: "Because browsers cannot understand HTTP 200 responses without a message broker",
            feedback: "Browsers communicate purely over HTTP; message brokers decouple internal backend work.",
          },
          {
            id: "c",
            label: "To make DNS resolution happen on every background job",
            feedback: "Internal queues operate inside backend infrastructure, unrelated to client DNS.",
          },
        ],
        correctOptionId: "a",
        explanation:
          "Asynchronous queues isolate non-critical side-effects from the client's critical response path and buffer traffic bursts.",
      },
    },
    {
      id: "ch-09-database",
      order: 9,
      title: "Database",
      startMs: 17_400,
      endMs: 19_800,
      summary:
        "Durable storage handles indexed queries, separates transactional writes on Primary Database from read-only traffic on Replicas, and replicates state continuously.",
      focusArea: "Database & Replicas",
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: ["step-09-db-query-indexing", "step-09-db-replication"],
      },
      steps: [
        {
          id: "step-09-db-query-indexing",
          chapterId: "ch-09-database",
          order: 1,
          title: "Query Execution, Writes & B-Tree Indexing",
          startMs: 17_400,
          endMs: 18_600,
          summary:
            "Primary Database parses SQL, locates rows cleanly using B-Tree indexes rather than full table scans, and records writes durably via its Write-Ahead Log (WAL).",
          deepDive:
            "Inspect Primary Database in Exploded or X-Ray mode to see its SQL parser, B-Tree index page stack, and copper WAL cylinder. When slow queries degrade DB throughput (Slow Database experiment), queues cascade back upstream quickly.",
          keyTakeaways: [
            "Indexes turn O(N) disk scans into fast logarithmic lookups.",
            "Write-Ahead Logging guarantees durability before acknowledging writes.",
          ],
          highlightComponentIds: ["database-node"],
          highlightConnectionIds: ["conn-order-db", "conn-user-db", "conn-cache-db"],
          primaryComponentId: "database-node",
          flowKind: "synchronous-request",
          cameraCue: {
            mode: "focus-component",
            targetId: "database-node",
            preset: "isometric",
          },
          eventTypes: ["DATABASE_QUERY_STARTED", "DATABASE_QUERY_COMPLETED"],
        },
        {
          id: "step-09-db-replication",
          chapterId: "ch-09-database",
          order: 2,
          title: "Primary-to-Replica Replication & Read Scaling",
          startMs: 18_600,
          endMs: 19_800,
          summary:
            "Writes commit on the Primary Database and stream WAL changes to Read Replicas, allowing read services (like Product Service) to scale independently.",
          deepDive:
            "Read/write separation shields the authoritative primary from catalog read storms, though asynchronous replication introduces brief replication lag under heavy write bursts.",
          keyTakeaways: [
            "Primary handles consistent writes; Read Replicas absorb read scalability.",
            "Replication decouples read capacity from single-node write throughput.",
          ],
          highlightComponentIds: ["database-node", "replica-set", "product-service"],
          highlightConnectionIds: ["conn-db-replica", "conn-product-replica"],
          primaryComponentId: "replica-set",
          flowKind: "mixed",
          cameraCue: {
            mode: "focus-component",
            targetId: "replica-set",
            preset: "isometric",
          },
          eventTypes: ["REQUEST_FORWARDED", "DATABASE_QUERY_COMPLETED"],
        },
      ],
      knowledgeCheck: {
        id: "quiz-ch-09-db",
        question: "Why do distributed systems separate a Primary Database from Read Replicas?",
        options: [
          {
            id: "a",
            label: "To offload read-heavy queries onto replicas while keeping authoritative writes coordinated on Primary",
            feedback: "Correct — read/write splitting scales read throughput without write-conflict chaos.",
          },
          {
            id: "b",
            label: "So Replicas can serve HTTP images without a Load Balancer or Cache",
            feedback: "Databases run data queries, not HTTP asset distribution.",
          },
          {
            id: "c",
            label: "Because Primary Databases cannot use indexes",
            feedback: "Both Primary and Replicas rely heavily on B-Tree and secondary indexes.",
          },
        ],
        correctOptionId: "a",
        explanation:
          "Read replicas absorb high-volume queries so the primary node preserves capacity for ACID writes and WAL replication.",
      },
    },
    {
      id: "ch-10-response-return",
      order: 10,
      title: "Response Returns to Client",
      startMs: 19_800,
      endMs: 22_000,
      summary:
        "Completed service payloads travel back along the reverse network path—Service -> Load Balancer -> API Gateway -> CDN Edge -> Client—recording HTTP status and end-to-end latency.",
      focusArea: "Reverse Synchronous Egress Path",
      completionCondition: {
        kind: "all-steps-visited",
        requiredStepIds: ["step-10-reverse-path", "step-10-latency-budget"],
      },
      steps: [
        {
          id: "step-10-reverse-path",
          chapterId: "ch-10-response-return",
          order: 1,
          title: "Reverse Network Traversal",
          startMs: 19_800,
          endMs: 20_900,
          summary:
            "Follow the green response packets unwinding backwards through each traversed synchronous hop back to the Browser / Client Cluster.",
          deepDive:
            "Synchronous HTTP calls maintain open connection state along the proxy chain so responses fold back through Load Balancer, API Gateway, and CDN Edge cleanly, carrying an HTTP status code (e.g., 200 OK or 202 Accepted).",
          keyTakeaways: [
            "Blue packets denote forward ingress/processing; green packets denote completed responses returning to client.",
            "HTTP 202/200 signals completion even while asynchronous queue workers finish separately.",
          ],
          highlightComponentIds: [
            "load-balancer",
            "api-gateway",
            "cdn-edge",
            "client-cluster",
          ],
          highlightConnectionIds: [
            "conn-lb-user",
            "conn-gateway-lb",
            "conn-cdn-gateway",
            "conn-client-cdn",
          ],
          primaryComponentId: "client-cluster",
          flowKind: "synchronous-response",
          cameraCue: {
            mode: "overview",
            preset: "isometric",
          },
          eventTypes: ["RESPONSE_RECEIVED", "RESPONSE_RETURNED"],
        },
        {
          id: "step-10-latency-budget",
          chapterId: "ch-10-response-return",
          order: 2,
          title: "Measuring End-to-End Latency & Status",
          startMs: 20_900,
          endMs: 22_000,
          summary:
            "Once Client receives RESPONSE_RETURNED, the simulation closes the request timer and updates windowed end-to-end and p95 latency readouts.",
          deepDive:
            "Total latency sums client-to-edge transit, gateway/balancer routing, service execution, cache/DB wait + processing time, and return transit—making latency attribution transparent across every stage.",
          keyTakeaways: [
            "Tail latency (p95) rises sharply whenever any synchronous stage queues under load.",
            "Every telemetry readout reflects live simulation state at the selected scrub timestamp.",
          ],
          highlightComponentIds: ["client-cluster", "api-gateway", "database-node"],
          highlightConnectionIds: ["conn-client-cdn", "conn-cdn-gateway"],
          primaryComponentId: "client-cluster",
          flowKind: "synchronous-response",
          cameraCue: {
            mode: "overview",
            preset: "top-blueprint",
          },
          eventTypes: ["RESPONSE_RETURNED"],
        },
      ],
    },
    {
      id: "ch-11-arch-recap",
      order: 11,
      title: "Architecture Recap",
      startMs: 22_000,
      endMs: 24_000,
      summary:
        "Review the complete distributed request/response lifecycle, synchronous vs asynchronous boundaries, bottleneck indicators, and failure-isolation strategies.",
      focusArea: "Full Distributed Blueprint",
      completionCondition: {
        kind: "steps-or-quiz",
        requiredStepIds: ["step-11-sync-vs-async", "step-11-bottlenecks-replay"],
      },
      steps: [
        {
          id: "step-11-sync-vs-async",
          chapterId: "ch-11-arch-recap",
          order: 1,
          title: "Synchronous Core vs Asynchronous Edge",
          startMs: 22_000,
          endMs: 23_000,
          summary:
            "Resilient distributed systems keep only essential lookups synchronous (DNS, Edge, Gateway, LB, Service, Cache/Primary DB) and offload secondary work cleanly onto brokers and queues.",
          deepDive:
            "From Client to Replicas, every architectural layer trades extra hops for horizontal scalability, security, caching leverage, or fault isolation.",
          keyTakeaways: [
            "Cache hits and edge hits prune critical-path depth dramatically.",
            "Async queues protect fast user responses from heavy worker backlogs.",
          ],
          highlightComponentIds: [
            "client-cluster",
            "cdn-edge",
            "api-gateway",
            "load-balancer",
            "cache-cluster",
            "message-broker",
            "worker-pool",
            "database-node",
          ],
          highlightConnectionIds: [
            "conn-client-cdn",
            "conn-gateway-lb",
            "conn-order-broker",
            "conn-db-replica",
          ],
          primaryComponentId: "api-gateway",
          flowKind: "mixed",
          cameraCue: {
            mode: "overview",
            preset: "isometric",
          },
          eventTypes: ["REQUEST_FORWARDED", "RESPONSE_RETURNED"],
        },
        {
          id: "step-11-bottlenecks-replay",
          chapterId: "ch-11-arch-recap",
          order: 2,
          title: "Bottlenecks, Reliability & Experimentation",
          startMs: 23_000,
          endMs: 24_000,
          summary:
            "Replay the timeline or launch Slow Database, Cache Failure, Traffic Spike, and Node Failure experiments in the Telemetry & Experiments rail to test architecture resilience.",
          deepDive:
            "Because the simulation engine is 100% deterministic, scrubbing backward or comparing scenarios side-by-side lets you verify exact cause-and-effect relationships across queues, latency, and error rates.",
          keyTakeaways: [
            "Single points without caching or replication amplify p95 tail latency under load.",
            "Use Restart Lesson or Experiment scenarios to explore failure modes interactively.",
          ],
          highlightComponentIds: REQUEST_JOURNEY_COMPONENT_IDS,
          highlightConnectionIds: REQUEST_JOURNEY_CONNECTION_IDS,
          primaryComponentId: "database-node",
          flowKind: "mixed",
          cameraCue: {
            mode: "overview",
            preset: "isometric",
          },
          eventTypes: ["RESPONSE_RETURNED", "NODE_RECOVERED"],
        },
      ],
      knowledgeCheck: {
        id: "quiz-ch-11-recap",
        question: "Which combination best protects a Primary Database from surging user traffic?",
        options: [
          {
            id: "a",
            label: "Edge/cluster caching, read replicas for reads, and async queues for non-blocking writes",
            feedback: "Correct — caching reduces misses, replicas spread reads, and queues smooth write bursts.",
          },
          {
            id: "b",
            label: "Disabling DNS caching so every click waits for root DNS resolution",
            feedback: "Disabling DNS caching increases latency without protecting database load.",
          },
          {
            id: "c",
            label: "Removing the Load Balancer and routing all users to one compute server",
            feedback: "That creates a single point of failure and saturation bottleneck.",
          },
        ],
        correctOptionId: "a",
        explanation:
          "Layered defenses—CDN/cluster caching, load balancing, read replicas, and queue buffering—work together to protect primary storage.",
      },
    },
  ],
  experiments: [
    {
      scenarioId: "nominal",
      title: "Experiment A — Normal Operation",
      whatToWatch:
        "Balanced round-robin traffic across User, Product, and Order services with ~72% cache hits and zero active faults.",
      expectedImpact:
        "Low queue depth across all nodes, fast green return packets on CDN/cache hits, and near-zero dropped requests.",
      recommendedInspectTimeMs: 13_200,
      focusComponentIds: ["load-balancer", "cache-cluster", "database-node"],
      focusConnectionIds: ["conn-user-cache", "conn-order-broker"],
    },
    {
      scenarioId: "slow-database",
      title: "Experiment B — Slow Database (7.5x Latency)",
      whatToWatch:
        "From t = 4s to 20s, Primary Database degrades 7.5x with elevated cache misses; watch queue buildup and upstream delay propagation.",
      expectedImpact:
        "Sharp rise in Primary Database latency/queue depth and p95 end-to-end latency compared to Normal Operation.",
      recommendedInspectTimeMs: 12_000,
      focusComponentIds: ["database-node", "user-service", "order-service"],
      focusConnectionIds: ["conn-cache-db", "conn-order-db"],
    },
    {
      scenarioId: "cache-failure",
      title: "Experiment C — Cache Hit vs Cache Miss",
      whatToWatch:
        "From t = 5s to 17s, Cache Cluster goes offline (red OFFLINE badge) and cache hit rate drops; requests bypass straight to Primary Database & Replicas.",
      expectedImpact:
        "Database request volume and end-to-end response latency jump visibly relative to baseline cache-hit throughput.",
      recommendedInspectTimeMs: 11_000,
      focusComponentIds: ["cache-cluster", "database-node", "replica-set"],
      focusConnectionIds: ["conn-user-db", "conn-cache-db"],
    },
    {
      scenarioId: "traffic-spike",
      title: "Experiment D — Traffic Spike",
      whatToWatch:
        "Rapid burst arrivals (every ~42ms) saturate compute and database worker concurrency limits.",
      expectedImpact:
        "High queue depth and utilization across services, Message Broker/Queue buffering, and capacity-driven drops.",
      recommendedInspectTimeMs: 10_500,
      focusComponentIds: ["load-balancer", "queue-node", "database-node"],
      focusConnectionIds: ["conn-lb-user", "conn-broker-queue"],
    },
    {
      scenarioId: "node-crash",
      title: "Experiment E — Node Failure and Recovery",
      whatToWatch:
        "User Service goes OFFLINE at t = 7s (drops in-flight work, Load Balancer steers around it), then emits NODE_RECOVERED and resumes at t = 15s.",
      expectedImpact:
        "Transient dropped-request spike between 7s and 15s followed by healthy restoration above t = 15s.",
      recommendedInspectTimeMs: 11_500,
      focusComponentIds: ["user-service", "load-balancer", "product-service"],
      focusConnectionIds: ["conn-lb-user", "conn-lb-product"],
    },
  ],
  liveControls: [
    {
      id: "rj-request-rate",
      label: "Request rate",
      unit: "req/s",
      min: 1,
      max: 22,
      step: 0.1,
      defaultValue: 2.2,
      parameterKey: "rps",
    },
    {
      id: "rj-cache-ttl",
      label: "Cache TTL",
      unit: "ms",
      min: 0,
      max: 300_000,
      step: 5_000,
      defaultValue: 60_000,
      parameterKey: "cacheTtlMs",
    },
    {
      id: "rj-db-workers",
      label: "Primary DB workers",
      unit: "workers",
      min: 1,
      max: 8,
      step: 1,
      defaultValue: 3,
      parameterKey: "workerCount",
      targetNodeId: "database-node",
    },
    {
      id: "rj-request-timeout",
      label: "Client timeout (max = off)",
      unit: "ms",
      min: 100,
      max: 5_000,
      step: 50,
      defaultValue: 5_000,
      parameterKey: "timeoutMs",
    },
  ],
  chaosTriggers: [
    {
      id: "rj-kill-user-service",
      label: "Kill User Service",
      severity: "critical",
      actionType: "KILL_NODE",
      targetId: "user-service",
      durationMs: 4_000,
      cooldownMs: 8_000,
    },
    {
      id: "rj-db-latency",
      label: "Slow Primary DB (6x)",
      severity: "warning",
      actionType: "INJECT_LATENCY",
      targetId: "database-node",
      durationMs: 5_000,
      cooldownMs: 9_000,
      payload: { latencyMultiplier: 6 },
    },
    {
      id: "rj-flush-cache",
      label: "Flush cache",
      severity: "warning",
      actionType: "FLUSH_CACHE",
      durationMs: 8_000,
      cooldownMs: 12_000,
    },
    {
      id: "rj-traffic-spike",
      label: "Traffic spike (4x)",
      severity: "critical",
      actionType: "SPIKE_TRAFFIC",
      durationMs: 3_000,
      cooldownMs: 8_000,
      payload: { multiplier: 4 },
    },
  ],
  guidedExperiments: [
    {
      id: "rj-try-overload-gateway",
      title: "Push the front door",
      instruction:
        "Drag Request rate toward 15+ req/s and watch the API Gateway and Load Balancer queues.",
      expectedOutcome:
        "Queue depth and p95 latency climb; past saturation the gateway starts dropping requests.",
      highlightControlId: "rj-request-rate",
      chapterId: "ch-04-api-gateway",
    },
    {
      id: "rj-try-kill-service",
      title: "Lose a service instance",
      instruction:
        "Press Kill User Service and watch how the Load Balancer copes while it is offline.",
      expectedOutcome:
        "Requests routed to User Service are dropped until it recovers, then traffic returns to normal.",
      highlightControlId: "rj-kill-user-service",
      chapterId: "ch-05-load-balancer",
    },
    {
      id: "rj-try-flush-cache",
      title: "Cold cache",
      instruction:
        "Press Flush cache (or set Cache TTL to 0) and compare cache hit % with the Primary Database load.",
      expectedOutcome:
        "Hit rate falls toward zero and recovers over the 8s warm-up; misses push extra reads onto the database.",
      highlightControlId: "rj-flush-cache",
      chapterId: "ch-07-cache",
    },
    {
      id: "rj-try-slow-db",
      title: "Slow database, fewer workers",
      instruction:
        "Raise Request rate to ~10 req/s, trigger Slow Primary DB, then cut Primary DB workers to 1.",
      expectedOutcome:
        "Slow queries pile up in the Primary Database queue and p95 jumps; restoring workers drains it.",
      highlightControlId: "rj-db-latency",
      chapterId: "ch-09-database",
    },
    {
      id: "rj-try-timeout",
      title: "Tight timeouts",
      instruction:
        "Lower Client timeout below the typical end-to-end latency and watch the error rate.",
      expectedOutcome:
        "Slow requests are abandoned as timeouts, so error % rises even though the system is healthy.",
      highlightControlId: "rj-request-timeout",
    },
  ],
  completionCondition: {
    minimumChaptersCompleted: 11,
    requiredChapterIds: [
      "ch-01-user-request",
      "ch-02-dns-resolution",
      "ch-03-cdn-edge",
      "ch-04-api-gateway",
      "ch-05-load-balancer",
      "ch-06-microservices",
      "ch-07-cache",
      "ch-08-messaging-queue",
      "ch-09-database",
      "ch-10-response-return",
      "ch-11-arch-recap",
    ],
    allowReplayAfterCompletion: true,
  },
};

/**
 * Declarative lesson definition for ArchVerse's first complete interactive
 * learning journey: "How a Request Travels Through a Distributed System".
 */
export const REQUEST_JOURNEY_LESSON: LessonDefinition = validateLessonDefinition(
  RAW_REQUEST_JOURNEY_LESSON,
  {
    validComponentIds: REQUEST_JOURNEY_SIM_CONFIG.nodes.map((n) => n.id),
    validConnectionIds: REQUEST_JOURNEY_SIM_CONFIG.connections.map((c) => c.id),
    expectedDurationMs: REQUEST_JOURNEY_SIM_CONFIG.durationMs,
  }
);
