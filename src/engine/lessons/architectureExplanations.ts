import type { PrimitiveType } from "@/engine/primitives/primitiveTypes";

export type LearningDepth = "beginner" | "developer" | "architect";

export const LEARNING_DEPTH_LABELS: Readonly<
  Record<LearningDepth, { readonly label: string; readonly tagline: string }>
> = {
  beginner: {
    label: "Beginner",
    tagline: "Plain language, analogies & concrete examples",
  },
  developer: {
    label: "Developer",
    tagline: "Internals, payloads, Spring Boot & config",
  },
  architect: {
    label: "Architect",
    tagline: "Trade-offs, CAP, scaling, security & cost",
  },
};

export type ComponentExplanationId = PrimitiveType | "Authentication" | "RateLimiter";

export interface ComponentAlternative {
  readonly name: string;
  readonly tradeOff: string;
}

export interface ComponentDeepExplanation {
  readonly id: ComponentExplanationId;
  readonly title: string;
  readonly categoryLabel: string;
  /** 1. What is this component? */
  readonly whatIsThis: string;
  /** 2. Why does the architecture need it? */
  readonly whyNeeded: string;
  /** 3. What problem does it solve? */
  readonly problemSolved: string;
  /** 4. What happens internally? */
  readonly internalBehavior: string;
  /** 5. What does it receive? */
  readonly receives: readonly string[];
  /** 6. What does it produce? */
  readonly produces: readonly string[];
  /** 7. How does it communicate with other components? */
  readonly communicatesWith: string;
  /** 8. What happens when it fails? */
  readonly whenItFails: string;
  /** 9. How does it scale? */
  readonly howItScales: string;
  /** 10. What are its limitations? */
  readonly limitations: readonly string[];
  /** 11. When should it be used? */
  readonly whenToUse: readonly string[];
  /** 12. When should it be avoided? */
  readonly whenToAvoid: readonly string[];
  /** 13. What are the alternatives? */
  readonly alternatives: readonly ComponentAlternative[];
  /** 14. What are the production considerations? */
  readonly productionConsiderations: readonly string[];
  readonly depths: {
    readonly beginner: {
      readonly summary: string;
      readonly analogy: string;
      readonly example: string;
    };
    readonly developer: {
      readonly internalProcessing: string;
      readonly apiOrEventExample: string;
      readonly springBootExample?: string;
      readonly implementationNotes: readonly string[];
    };
    readonly architect: {
      readonly designRationale: string;
      readonly tradeOffs: readonly string[];
      readonly scalability: string;
      readonly consistency: string;
      readonly availability: string;
      readonly security: string;
      readonly cost: string;
      readonly failureModes: readonly string[];
      readonly alternativeDesigns: readonly string[];
    };
  };
}

export const COMPONENT_DEEP_EXPLANATIONS: Readonly<
  Record<ComponentExplanationId, ComponentDeepExplanation>
> = {
  ClientCluster: {
    id: "ClientCluster",
    title: "Client Cluster (Browser, Mobile & SDK)",
    categoryLabel: "ENTRY TIER",
    whatIsThis:
      "The untrusted external edge where user browsers, mobile apps, and API consumers construct requests and consume responses.",
    whyNeeded:
      "Explicitly modeling the client boundary separates untrusted public devices from internal trusted services and accounts for first-mile RTT and retry storms.",
    problemSolved:
      "Provides the user-facing interaction layer while isolating secrets, business invariants, and data persistence inside backend services.",
    internalBehavior:
      "Checks local browser/SDK cache, resolves DNS, opens a TLS 1.3 socket (HTTP/2 or HTTP/3), attaches auth/trace headers, and enforces client timeouts and jittered retries.",
    receives: [
      "User interaction events (clicks, form submits, polling ticks)",
      "DNS A/AAAA IP answers and HTTP responses (status, headers, JSON/HTML)",
    ],
    produces: [
      "DNS hostname lookups",
      "HTTPS requests with Trace-Id, Authorization, and Idempotency-Key headers",
    ],
    communicatesWith:
      "Queries DNSResolver to obtain an IP address, then connects via HTTPS to CDNEdge or APIGateway.",
    whenItFails:
      "Individual client crashes affect only one user, but synchronized client retry bugs or polling loops can DDoS the backend perimeter.",
    howItScales:
      "Horizontally across millions of user devices; backend protects itself via CDN caching, HTTP/2 multiplexing, and rate limiting.",
    limitations: [
      "Untrusted execution environment (secrets or validation cannot live here alone)",
      "Variable network quality, captive portals, and OS-level DNS cache behavior",
    ],
    whenToUse: [
      "Every user-facing web, mobile, or external partner integration entry point",
    ],
    whenToAvoid: [
      "Never place authoritative authorization checks, pricing rules, or database credentials on the client",
    ],
    alternatives: [
      {
        name: "Server-Side Rendering (SSR) / BFF",
        tradeOff: "Reduces client round trips and hides downstream APIs at the cost of edge/server compute.",
      },
    ],
    productionConsiderations: [
      "Enforce exponential backoff with full jitter on idempotent retries",
      "Propagate W3C traceparent headers for end-to-end observability",
      "Use Idempotency-Key headers on POST order/payment mutations",
    ],
    depths: {
      beginner: {
        summary: "The app or browser in a user's hands that starts every request.",
        analogy: "Like a customer stepping up to a restaurant counter to place an order and waiting for a receipt.",
        example: "Clicking 'Place Order' sends POST /api/orders with your cart items and login token.",
      },
      developer: {
        internalProcessing:
          "Browser fetch/SDK checks Cache-Control, acquires an HTTP/2 stream from the origin connection pool, sets AbortSignal timeout, and attaches Idempotency-Key.",
        apiOrEventExample:
          "POST /api/v1/orders\nAuthorization: Bearer <jwt>\nIdempotency-Key: 9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d\n{\"sku\":\"KB-100\",\"qty\":1}",
        implementationNotes: [
          "Always bound client fetch calls with an explicit timeout (e.g., 3–5 s).",
          "Only auto-retry GET/HEAD or POST with an Idempotency-Key on 502/503/network resets.",
        ],
      },
      architect: {
        designRationale:
          "Zero-trust boundary: assume any client payload can be replayed, forged, or delayed.",
        tradeOffs: [
          "Aggressive client timeouts fail fast for UX but risk orphaned backend work unless paired with cancellation/idempotency.",
        ],
        scalability: "Clients scale independently; ingress tiers must shed load before compute saturates.",
        consistency: "Optimistic UI updates require reconciliation against authoritative server responses.",
        availability: "Offline-capable clients queue mutations locally and sync when connectivity returns.",
        security: "Never trust client-supplied user IDs, prices, or roles; verify signed tokens server-side.",
        cost: "Offloading static bundles and read caches to clients cuts CDN and origin egress.",
        failureModes: ["Retry storms after brief outages", "Stale DNS pins after IP rotation"],
        alternativeDesigns: ["WebSocket/SSE push channels for real-time updates instead of polling"],
      },
    },
  },

  DNSResolver: {
    id: "DNSResolver",
    title: "DNS Resolver",
    categoryLabel: "ENTRY TIER",
    whatIsThis:
      "The distributed directory service that translates human-readable domain names (api.archverse.dev) into routable IP addresses.",
    whyNeeded:
      "Cloud servers and edge PoPs change IPs during autoscaling, deploys, and regional failovers. Hardcoding IPs would break clients immediately.",
    problemSolved:
      "Decouples stable service names from volatile network IP endpoints and steers users to the nearest healthy region via Anycast/GeoDNS.",
    internalBehavior:
      "Checks local resolver zone cache by record name and type; on a cache miss or expired TTL, walks Root -> TLD -> Authoritative nameservers and caches the result.",
    receives: ["UDP/TCP/DoH DNS queries (A, AAAA, CNAME, SRV records)"],
    produces: ["Resolved IP endpoint list with a Time-To-Live (TTL) expiry"],
    communicatesWith:
      "Responds to ClientCluster lookups before TCP/TLS traffic ever flows to CDNEdge or APIGateway.",
    whenItFails:
      "New clients cannot discover any backend IP at all; existing clients with cached entries keep running until TTL expiry.",
    howItScales:
      "Anycast BGP routing across globally distributed recursive and authoritative edge PoPs with aggressive in-memory TTL caching.",
    limitations: [
      "Not an instant failover mechanism because OS/JVM/ISP resolvers sometimes cache beyond short TTLs",
      "Cannot inspect HTTP health or per-instance queue depth",
    ],
    whenToUse: [
      "All public domain resolution, multi-region traffic steering, and internal Kubernetes service discovery",
    ],
    whenToAvoid: [
      "Do not rely on DNS round-robin alone for sub-second container failover; pair DNS with a Load Balancer or Anycast VIP",
    ],
    alternatives: [
      {
        name: "BGP Anycast VIP",
        tradeOff: "Routes packets to nearest healthy PoP at network layer without waiting for client DNS TTL expiry.",
      },
      {
        name: "Client-side Service Discovery (xDS / Consul)",
        tradeOff: "Instant endpoint updates for internal microservices, but adds SDK/sidecar complexity.",
      },
    ],
    productionConsiderations: [
      "Enable DNSSEC to prevent cache poisoning",
      "Use 30–60s TTLs for dynamic CNAME targets pointing to managed Anycast edge/LB",
      "Avoid single-provider authoritative DNS outages via secondary DNS",
    ],
    depths: {
      beginner: {
        summary: "The internet's phonebook that turns a website name into a numeric IP address.",
        analogy: "Looking up a friend's name in your phone contacts to find the exact number to dial.",
        example: "Asking 'where is shop.example.com?' returns 198.51.100.42 valid for 60 seconds.",
      },
      developer: {
        internalProcessing:
          "Checks Zone Cache Core hash table; on miss, performs iterative UDP/53 (or DoH) resolution across Root -> .com TLD -> Authoritative nameserver.",
        apiOrEventExample:
          "QUERY: api.archverse.dev IN A\nANSWER: api.archverse.dev. 60 IN A 203.0.113.10",
        implementationNotes: [
          "Configure JVM `networkaddress.cache.ttl` (default can cache forever on older setups!).",
          "Reuse HTTP clients so connections do not trigger a fresh DNS lookup per request.",
        ],
      },
      architect: {
        designRationale:
          "Global hierarchical delegation with TTL-bounded caching lets billions of queries resolve in <2 ms locally.",
        tradeOffs: [
          "Lower TTL speeds regional failover but increases authoritative QPS and cold-cache tail latency.",
        ],
        scalability: "Scales horizontally via hierarchical caching and Anycast PoPs.",
        consistency: "Eventually consistent up to max(TTL) across recursive caches.",
        availability: "Multi-provider authoritative DNS eliminates single control-plane outages.",
        security: "DNSSEC prevents forged records; DoT/DoH encrypts query privacy.",
        cost: "Managed DNS charges per million queries; higher TTLs directly lower query bills.",
        failureModes: ["Expired DNSSEC RRSIG", "Stale client DNS pinned to drained region"],
        alternativeDesigns: ["Anycast edge VIP with health-checked BGP withdrawal"],
      },
    },
  },

  CDNEdge: {
    id: "CDNEdge",
    title: "CDN Edge PoP",
    categoryLabel: "ENTRY TIER",
    whatIsThis:
      "A globally distributed edge proxy that terminates TLS close to users and serves cached static or edge-cacheable responses without hitting origin servers.",
    whyNeeded:
      "Cross-continent round trips add 80–250 ms of unavoidable speed-of-light delay, and serving static or popular read responses from origin wastes compute and database IOPS.",
    problemSolved:
      "Cuts user-perceived latency dramatically, absorbs traffic spikes at the edge, and shields origin API Gateways and databases.",
    internalBehavior:
      "Terminates TLS, inspects URL + Vary + Cache-Control key in Edge Cache Buffer; returns hits immediately or coalesces misses (Origin Shield) toward APIGateway.",
    receives: ["HTTPS requests from ClientCluster", "Origin responses with Cache-Control / ETag / Surrogate-Key headers"],
    produces: ["Cached edge HTTP responses (CACHE_HIT)", "Forwarded origin requests (CACHE_MISS)"],
    communicatesWith:
      "Accepts HTTPS from ClientCluster and forwards cache misses / mutations (POST/PUT) to APIGateway.",
    whenItFails:
      "If edge cache is purged or bypassed (Cache-Control: no-store), 100% of read load slams the origin API Gateway and database.",
    howItScales:
      "Scales across 200+ Anycast Edge PoPs worldwide; origin shielding collapses N concurrent regional misses into 1 origin fetch.",
    limitations: [
      "Cannot cache personalized authenticated mutations or real-time transactional writes",
      "Cache invalidation across hundreds of PoPs takes seconds to propagate",
    ],
    whenToUse: [
      "Static assets (JS/CSS/images/video), public catalog reads, and DDoS/TLS edge termination",
    ],
    whenToAvoid: [
      "Highly personalized private endpoints with zero reuse or strict real-time consistency",
    ],
    alternatives: [
      {
        name: "Direct Origin Reverse Proxy (NGINX/Envoy)",
        tradeOff: "Simpler cache invalidation, but higher latency for distant users and no edge DDoS absorption.",
      },
    ],
    productionConsiderations: [
      "Use `stale-while-revalidate` to prevent cache-expiry thundering herds",
      "Include content hashes in static filenames for `max-age=31536000, immutable`",
      "Never cache responses with `Set-Cookie` or private `Authorization` headers unless keyed safely",
    ],
    depths: {
      beginner: {
        summary: "Mini-warehouses placed near users worldwide so popular files don't travel across the ocean every time.",
        analogy: "Instead of ordering coffee beans from Brazil for every cup, local neighborhood cafes keep bags in stock.",
        example: "Product images and public catalog JSON load in 15 ms from a nearby PoP instead of 180 ms from origin.",
      },
      developer: {
        internalProcessing:
          "TLS termination -> WAF check -> Cache key lookup (scheme + host + path + Vary) -> Hit or Origin-Shield coalesced miss.",
        apiOrEventExample:
          "HTTP/2 200 OK\nCache-Control: public, max-age=60, stale-while-revalidate=30\nX-Cache: HIT",
        implementationNotes: [
          "Set `Vary: Accept-Encoding` carefully; avoid `Vary: User-Agent` which fragments cache hit ratio.",
          "Use Surrogate-Key headers for surgical purges when product prices change.",
        ],
      },
      architect: {
        designRationale:
          "Moves read serving and TLS handshakes to the network perimeter, reducing origin bandwidth by 70–95%.",
        tradeOffs: [
          "Longer edge TTLs maximize offload but serve stale catalog data until purge/expiry.",
        ],
        scalability: "Elastic edge capacity absorbs flash crowds before origin autoscaling even triggers.",
        consistency: "Eventual consistency governed by TTL and asynchronous purge propagation.",
        availability: "Anycast BGP drains unhealthy PoPs automatically; `stale-if-error` serves cached pages during origin outages.",
        security: "Edge WAF, bot mitigation, and DDoS scrubbing protect origin IPs (hide origin behind allowlists).",
        cost: "CDN egress is typically cheaper than origin compute + database scaling.",
        failureModes: ["Cache-busting query string storm", "Accidental `Vary: *` or `Set-Cookie` caching bug"],
        alternativeDesigns: ["Regional read replicas + origin reverse-proxy cache"],
      },
    },
  },

  APIGateway: {
    id: "APIGateway",
    title: "API Gateway",
    categoryLabel: "ENTRY TIER",
    whatIsThis:
      "The unified L7 ingress front door for origin APIs that authenticates callers, enforces rate limits, validates requests, and routes paths to backend services.",
    whyNeeded:
      "Without a gateway, every microservice would duplicate JWT verification, rate limiting, CORS, and routing logic, creating inconsistent security and tight client coupling.",
    problemSolved:
      "Centralizes cross-cutting perimeter policies and decouples public API contracts from internal service topology.",
    internalBehavior:
      "Accepts HTTP via Request Listener -> parses headers/path -> runs Auth Verification & Rate-Limit filter plates -> matches Route Table (radix tree) -> dispatches via Circuit Breaker & Connection Pool.",
    receives: ["Origin-bound HTTP/REST/gRPC requests from CDNEdge or ClientCluster"],
    produces: [
      "Validated, trace-tagged upstream calls to LoadBalancer or microservices",
      "Early 401/403/429/503 perimeter rejections when unauthorized or overloaded",
    ],
    communicatesWith:
      "Receives traffic from CDNEdge/ClientCluster and dispatches healthy requests to LoadBalancer (or directly to services).",
    whenItFails:
      "Becomes a total ingress blackhole unless deployed as a stateless multi-AZ cluster behind a VIP/LB.",
    howItScales:
      "Stateless horizontal scaling across multiple AZs; rate-limit counters sync via local sliding-window approximations or Redis.",
    limitations: [
      "Can become a latency bottleneck or 'distributed monolith' if overloaded with heavy business orchestration",
      "Single point of misconfiguration if route tables or auth rules are deployed unvalidated",
    ],
    whenToUse: [
      "Public or multi-service APIs needing unified authentication, rate limiting, and versioned routing",
    ],
    whenToAvoid: [
      "Internal service-to-service East-West calls inside a trusted cluster (adds unnecessary extra hop; use direct LB or service mesh)",
    ],
    alternatives: [
      {
        name: "Backend-for-Frontend (BFF)",
        tradeOff: "Tailors payloads per web/mobile client cleanly, but adds another deployable service per client type.",
      },
      {
        name: "L7 Load Balancer Only (ALB / NGINX)",
        tradeOff: "Lower latency and simpler ops when auth/rate-limiting live inside a single monolith.",
      },
    ],
    productionConsiderations: [
      "Keep gateway filters non-blocking; cache JWKS public keys locally",
      "Set strict upstream timeouts and per-route circuit breakers",
      "Deploy >=2 instances across availability zones behind DNS/Anycast",
    ],
    depths: {
      beginner: {
        summary: "The security reception desk that checks IDs, stops spammers, and directs visitors to the right department.",
        analogy: "Airport security + information desk: checks boarding pass before letting you toward your gate.",
        example: "Routes `/api/users/*` to User Service and `/api/orders/*` to Order Service after checking your JWT.",
      },
      developer: {
        internalProcessing:
          "Filter chain executes: RequestParser -> JwtAuthFilter -> TokenBucketRateLimiter -> RadixRouteMatcher -> CircuitBreakerProxy.",
        apiOrEventExample:
          "GET /api/orders/42 -> Gateway verifies Bearer JWT, checks 100 req/min quota, forwards X-User-Id: u-19 to Load Balancer.",
        springBootExample:
          "// Conceptual Spring Cloud Gateway route & filter example (illustrative only)\n@Bean\nRouteLocator gatewayRoutes(RouteLocatorBuilder builder) {\n  return builder.routes()\n    .route(\"orders\", r -> r.path(\"/api/orders/**\")\n      .filters(f -> f.requestRateLimiter(c -> c.setRateLimiter(redisRateLimiter()))\n        .circuitBreaker(c -> c.setName(\"ordersCb\")))\n      .uri(\"lb://order-service\"))\n    .build();\n}",
        implementationNotes: [
          "Strip untrusted client `X-User-Id` headers and inject verified claims from the gateway.",
          "Configure non-blocking Netty/Envoy worker pools and bounded upstream connection pools.",
        ],
      },
      architect: {
        designRationale:
          "Separates perimeter security and traffic governance from domain logic so microservices stay focused.",
        tradeOffs: [
          "Adds 1–5 ms per request and an operational choke point in exchange for uniform security and observability.",
        ],
        scalability: "Horizontally scalable stateless event-loop proxies; Redis-backed rate limits scale with sharding or local quota leasing.",
        consistency: "Rate-limit counters are often eventually consistent across gateway nodes to avoid blocking every request on Redis.",
        availability: "Must fail-open or degrade gracefully for non-critical filters if Redis rate-limit store blinks.",
        security: "Terminates public TLS, enforces OAuth2/JWT validation, WAF rules, and schema validation.",
        cost: "Managed gateways charge per million requests; self-hosted Envoy/Kong trades ops effort for lower unit cost.",
        failureModes: ["Expired JWKS cache causing 401 outage", "Slow upstream exhausting gateway connection pool"],
        alternativeDesigns: ["Edge Worker / BFF aggregation layer", "Direct L7 ALB + per-service auth library"],
      },
    },
  },

  Authentication: {
    id: "Authentication",
    title: "Authentication & Identity Layer",
    categoryLabel: "SECURITY / CROSS-CUTTING",
    whatIsThis:
      "The verification gate that confirms who a caller is (authentication) and which scopes/roles they hold (authorization) using tokens, sessions, or mTLS.",
    whyNeeded:
      "Internal services and databases should never process anonymous or spoofed mutations, and verifying identity once at the perimeter prevents costly downstream work on invalid calls.",
    problemSolved:
      "Prevents unauthorized access, account takeover, and identity spoofing without forcing every backend tier to query the users database synchronously on every request.",
    internalBehavior:
      "Extracts Bearer JWT or HttpOnly session cookie, verifies cryptographic signature against cached JWKS public keys (or looks up revocable session in Redis/DB), checks expiry/audience/scopes, and forwards signed identity context.",
    receives: ["Authorization: Bearer <JWT> or signed session cookies", "JWKS public key sets or session store lookups"],
    produces: ["Verified caller identity (`sub`, `roles`, `tenantId`)", "401 Unauthorized / 403 Forbidden rejections"],
    communicatesWith:
      "Executes inside APIGateway or Auth middleware before requests enter LoadBalancer and domain microservices.",
    whenItFails:
      "If JWKS cache expires while the identity provider is unreachable, valid callers suffer 401/503 lockouts; if fail-open, security is breached.",
    howItScales:
      "Stateless JWT verification scales linearly on local CPU with zero DB calls; stateful session revocation scales via Redis cluster.",
    limitations: [
      "Pure stateless JWTs cannot be immediately revoked before expiration without a revocation list or short TTL + refresh tokens",
    ],
    whenToUse: ["Every authenticated API endpoint and zero-trust internal service boundary (mTLS/JWT)"],
    whenToAvoid: ["Public unauthenticated static/catalog endpoints where token checks add unnecessary latency"],
    alternatives: [
      {
        name: "Opaque Session Tokens + Redis",
        tradeOff: "Instant revocation and small cookie size, but requires a fast Redis lookup on every request.",
      },
      {
        name: "Stateless Short-Lived JWT + Refresh Token",
        tradeOff: "Zero DB/Redis hit per API call; relies on 5–15 min access TTL for bounded revocation window.",
      },
    ],
    productionConsiderations: [
      "Use `HttpOnly; Secure; SameSite=Lax` cookies for browsers; never store long-lived tokens in unsafe JS globals",
      "Rotate signing keys with overlapping `kid` JWKS entries",
      "Rate-limit login/token endpoints strictly to stop credential stuffing",
    ],
    depths: {
      beginner: {
        summary: "Checks your digital badge at the door so only logged-in, authorized users can access or change data.",
        analogy: "A concert wristband checked at the entrance so staff don't have to look up your receipt at every stage.",
        example: "Validates your Bearer token and confirms you own Order #42 before Order Service loads it.",
      },
      developer: {
        internalProcessing:
          "Extracts token -> checks `alg` & `kid` -> verifies RS256/EdDSA signature with cached JWKS -> checks `exp`, `iss`, `aud` -> sets SecurityContext.",
        apiOrEventExample:
          "JWT Claims: {\"sub\":\"usr_104\",\"roles\":[\"USER\"],\"exp\":1797600000}\nDownstream Header: X-Auth-Subject: usr_104",
        springBootExample:
          "// Conceptual Spring Security Resource Server filter (illustrative only)\n@Bean\nSecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {\n  return http.authorizeHttpRequests(auth -> auth\n      .requestMatchers(\"/api/public/**\").permitAll()\n      .anyRequest().authenticated())\n    .oauth2ResourceServer(oauth2 -> oauth2.jwt(Customizer.withDefaults()))\n    .build();\n}",
        implementationNotes: [
          "Always enforce both authentication (401) and object-level authorization (403).",
          "Keep JWT payload small; avoid stuffing large permission matrices into headers.",
        ],
      },
      architect: {
        designRationale:
          "Asymmetric token verification decouples request-path latency from the central identity provider.",
        tradeOffs: [
          "Stateless JWTs maximize availability and speed but delay revocation until expiry.",
        ],
        scalability: "CPU-bound signature verification scales horizontally across gateway/service nodes.",
        consistency: "Revocation lists in Redis create a small eventual-consistency window unless checked synchronously.",
        availability: "Cache JWKS keys with grace periods so IdP maintenance does not drop live traffic.",
        security: "Validate `iss`, `aud`, and `alg` strictly (reject `alg: none`); use mTLS for internal East-West calls.",
        cost: "Stateless verification avoids paying per-request IdP introspection fees.",
        failureModes: ["Clock skew breaking `nbf`/`exp` checks", "IdP outage during key rotation"],
        alternativeDesigns: ["Centralized OAuth2 token introspection", "Edge session gateway with Redis"],
      },
    },
  },

  RateLimiter: {
    id: "RateLimiter",
    title: "Rate Limiter & Load Shedder",
    categoryLabel: "TRAFFIC PROTECTION",
    whatIsThis:
      "A protective traffic throttle that caps how many requests a user, IP, API key, or tenant may send within a time window.",
    whyNeeded:
      "Unbounded traffic bursts, buggy retry loops, or abusive scrapers quickly exhaust worker threads and database connections, taking down healthy tenants too.",
    problemSolved:
      "Prevents noisy-neighbor starvation and cascading saturation by failing fast (HTTP 429) at the edge before backend queues fill.",
    internalBehavior:
      "Computes quota key (e.g. `tenant:ip:route`), evaluates Token Bucket or Sliding Window Counter in local memory or atomic Redis Lua script, and either admits or rejects with `Retry-After`.",
    receives: ["Incoming request metadata (client IP, user/tenant ID, route tier)"],
    produces: ["Allow decision with remaining quota headers", "HTTP 429 Too Many Requests with `Retry-After`"],
    communicatesWith:
      "Runs inside APIGateway (and optionally inside services) backed by local memory or CacheCluster (Redis) atomic counters.",
    whenItFails:
      "If Redis backs the limiter and goes down, the limiter must choose between fail-open (risk overload) or fail-closed (drop legitimate traffic).",
    howItScales:
      "Local token-bucket approximation scales infinitely per node; Redis-backed global limits scale via consistent hashing / key sharding.",
    limitations: [
      "Fixed-window counters allow 2x boundary bursts unless sliding-window or token-bucket algorithms are used",
      "IP-based limits can penalize users behind shared corporate/mobile NATs",
    ],
    whenToUse: [
      "Public APIs, login/OTP endpoints, expensive search/AI routes, and multi-tenant SaaS platforms",
    ],
    whenToAvoid: [
      "Internal async worker consumption where broker backpressure / prefetch limits already govern pace",
    ],
    alternatives: [
      {
        name: "Adaptive Concurrency Limiter (AIMD)",
        tradeOff: "Dynamically adjusts in-flight concurrency based on measured latency without static RPS guesses.",
      },
    ],
    productionConsiderations: [
      "Return `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining` headers",
      "Partition limits by tenant/endpoint cost (heavy write vs cheap read)",
      "Fall back to local in-memory per-instance quotas if shared Redis is unavailable",
    ],
    depths: {
      beginner: {
        summary: "A bouncer with a clicker counter that keeps anyone from flooding the system all at once.",
        analogy: "A theme park turnstile that lets 10 people through per second so the ride queue never overflows the street.",
        example: "Allows bursts up to 20 requests, refills at 10 req/s, and returns HTTP 429 when exceeded.",
      },
      developer: {
        internalProcessing:
          "Token Bucket: `tokens = min(burst, tokens + elapsed * rate)`; if `tokens >= 1` decrement and allow, else return 429.",
        apiOrEventExample:
          "HTTP/1.1 429 Too Many Requests\nRetry-After: 2\nX-RateLimit-Remaining: 0",
        springBootExample:
          "// Conceptual Resilience4j RateLimiter / Redis Lua pattern (illustrative only)\nRateLimiterConfig config = RateLimiterConfig.custom()\n  .limitForPeriod(100)\n  .limitRefreshPeriod(Duration.ofSeconds(1))\n  .timeoutDuration(Duration.ZERO)\n  .build();",
        implementationNotes: [
          "Execute Redis check-and-decrement atomically via a Lua script to avoid race conditions.",
          "Fail-open with local fallback rather than failing all traffic if Redis glitches.",
        ],
      },
      architect: {
        designRationale:
          "Enforces fairness and protects finite downstream connection pools through cheap O(1) perimeter rejection.",
        tradeOffs: [
          "Centralized Redis limits are exact globally but add 1 network RTT; local limits are 0-RTT but approximate by N instances.",
        ],
        scalability: "Shard Redis counters by tenant key hash; batch quota leases (`100 tokens/sec`) to edge proxies for extreme scale.",
        consistency: "Approximate eventual consistency across PoPs is usually acceptable for DDoS/fairness protection.",
        availability: "Fail-open to local in-memory limiter preserves availability during cache outages.",
        security: "Defends against brute-force login, credential stuffing, and amplification attacks.",
        cost: "Rejecting excess traffic at the edge avoids autoscaling expensive compute and DB tiers.",
        failureModes: ["Shared NAT false-positives", "Redis hot-key contention on global unkeyed bucket"],
        alternativeDesigns: ["Concurrency-based load shedding (Little's Law)", "Queue-based traffic shaping"],
      },
    },
  },

  LoadBalancer: {
    id: "LoadBalancer",
    title: "Load Balancer",
    categoryLabel: "TRAFFIC TIER",
    whatIsThis:
      "A network/application traffic distributor that health-checks backend instances and spreads incoming requests across healthy pools.",
    whyNeeded:
      "Running multiple service instances is useless if callers target a single IP or keep sending requests to a crashed node.",
    problemSolved:
      "Eliminates single-server bottlenecks, enables zero-downtime rolling deploys, and automatically routes around failed instances.",
    internalBehavior:
      "Listens on a Virtual IP (VIP), runs periodic active health probes + passive 5xx outlier detection against Backend Registry, selects a healthy instance (Round-Robin / Weighted / Least-Connections), and proxies over keep-alive pools.",
    receives: ["HTTP/TCP requests from APIGateway", "Instance registration/health updates from ServiceDiscovery"],
    produces: ["Balanced upstream calls to healthy ServiceNode instances", "502/503 errors if zero healthy instances remain"],
    communicatesWith:
      "Sits between APIGateway and compute ServiceNodes (User, Product, Order); consults ServiceDiscovery for live pool membership.",
    whenItFails:
      "If a single LB fails without an active-active VIP pair, all backend services become unreachable even though they are healthy.",
    howItScales:
      "Active-active L4/L7 pairs via BGP ECMP or cloud managed elastic load balancers.",
    limitations: [
      "Sticky sessions (cookie affinity) can cause hot-spot imbalance on one backend node",
      "Shallow `/healthz` checks that ignore DB reachability can route traffic into a broken 'blackhole' instance",
    ],
    whenToUse: ["Every multi-instance stateless service tier, gateway tier, and read-replica pool"],
    whenToAvoid: ["Direct async message consumption (Kafka partitions / worker queues pull work instead)"],
    alternatives: [
      {
        name: "Client-Side Load Balancing (gRPC / Envoy xDS)",
        tradeOff: "Removes extra proxy hop for East-West calls, at the cost of smarter client SDKs or sidecars.",
      },
    ],
    productionConsiderations: [
      "Use Least-Connections when request processing durations vary widely",
      "Enable graceful connection draining (`SIGTERM` -> fail readiness -> drain in-flight)",
      "Separate liveness (`/livez`) from dependency readiness (`/readyz`)",
    ],
    depths: {
      beginner: {
        summary: "A traffic cop that sends each incoming request to whichever healthy server is least busy.",
        analogy: "A store host directing shoppers to open checkout lanes and closing any lane whose register broke.",
        example: "If User Service crashes, the Load Balancer detects failed health checks and routes around it.",
      },
      developer: {
        internalProcessing:
          "FrontendListener -> HealthChecker filter (`healthy == true`) -> LeastConnectionsSelector -> BackendConnectionPool.",
        apiOrEventExample:
          "GET /readyz -> 200 OK (pool active)\nGET /readyz -> 503 Service Unavailable (draining / ejected)",
        implementationNotes: [
          "Configure passive outlier ejection (e.g. eject for 15s after 3 consecutive 502/504 errors).",
          "Keep backend keep-alive idle timeouts slightly shorter than LB timeouts to avoid half-closed races.",
        ],
      },
      architect: {
        designRationale:
          "Decouples logical service endpoint from physical instance churn for horizontal scaling and rolling upgrades.",
        tradeOffs: [
          "L4 balancing is ultra-fast (no TLS/HTTP parsing) while L7 enables path/header routing and canary splits.",
        ],
        scalability: "L4 DSR / Maglev ECMP scales to millions of packets/sec; L7 scales horizontally behind L4.",
        consistency: "Stateless backends make any instance interchangeable; stateful sessions require external Redis.",
        availability: "Deploy active-active across multiple AZs with cross-zone health checks.",
        security: "Supports mTLS termination and strict internal security-group allowlists.",
        cost: "Managed L7 ALBs bill per LCU/hour; consolidating routes under one ALB saves fixed hourly fees.",
        failureModes: ["Thundering herd onto newly booted cold instance (mitigate with slow-start warmup)"],
        alternativeDesigns: ["Service mesh sidecar proxy", "DNS + Anycast VIP"],
      },
    },
  },

  ServiceDiscovery: {
    id: "ServiceDiscovery",
    title: "Service Discovery",
    categoryLabel: "TRAFFIC TIER",
    whatIsThis:
      "A dynamic, health-aware registry mapping logical service names (like `order-service`) to live IP:port endpoints.",
    whyNeeded:
      "Containers and autoscaled VMs spin up and terminate constantly; static config files go stale within minutes.",
    problemSolved:
      "Automates endpoint registration, heartbeat lease expiration, and instant watch notifications across dynamic fleets.",
    internalBehavior:
      "Stores service catalog across a Raft consensus quorum (or AP gossip ring), tracks periodic TTL heartbeat renewals, evicts dead leases, and pushes endpoint diffs to callers/LBs.",
    receives: ["Instance register/deregister + heartbeat lease renewals", "Service lookup / watch subscriptions"],
    produces: ["Filtered lists of healthy IP:port targets and metadata tags (zone, version)"],
    communicatesWith:
      "Observed by LoadBalancer, APIGateway, and microservices during East-West RPC calls.",
    whenItFails:
      "Existing cached endpoint maps continue working temporarily, but newly scaled or replaced instances cannot be discovered.",
    howItScales:
      "Odd-numbered consensus quorum (3 or 5 nodes) for strong writes + read-only watch caches at edges/sidecars.",
    limitations: [
      "Split-brain risk if consensus quorum is lost; AP registries (Eureka) may serve stale dead IPs during partitions",
    ],
    whenToUse: ["Dynamic container orchestrators (Kubernetes Endpoints, Consul, etcd) and multi-zone microservice fleets"],
    whenToAvoid: ["Small fixed-host setups where a single cloud Load Balancer DNS name is sufficient"],
    alternatives: [
      {
        name: "Platform-Native Internal Load Balancer",
        tradeOff: "Callers talk to one stable internal DNS/VIP without integrating discovery SDKs.",
      },
    ],
    productionConsiderations: [
      "Always cache last-known-good endpoints on clients so a registry blip doesn't cause an instant outage",
      "Use self-preservation thresholds carefully so transient network blips don't delist the entire fleet",
    ],
    depths: {
      beginner: {
        summary: "A live roster showing which server instances are currently alive and where to reach them.",
        analogy: "A hospital shift board showing which doctors are on duty right now and which room they are in.",
        example: "Order Service asks discovery for `product-service` and gets 3 healthy pod IPs.",
      },
      developer: {
        internalProcessing:
          "CatalogMap<ServiceName, Set<EndpointLease>> updated via gRPC/HTTP watch streams and Raft log replication.",
        apiOrEventExample:
          "WATCH /v1/catalog/product-service -> [{addr:\"10.2.4.18:8080\", zone:\"az-1\", status:\"passing\"}]",
        implementationNotes: [
          "Pair discovery with local client caching + passive health checks.",
          "Include zone metadata so callers prefer same-AZ endpoints to cut cross-AZ latency and egress cost.",
        ],
      },
      architect: {
        designRationale:
          "Replaces brittle static host configuration with self-healing topology awareness.",
        tradeOffs: [
          "CP registries (etcd/Consul) avoid stale reads at quorum cost; AP registries (Eureka) stay available during partitions.",
        ],
        scalability: "Watch streams push deltas instead of polling O(N^2) lookups.",
        consistency: "Tunable between strong quorum consistency and lease-cached eventual consistency.",
        availability: "Odd-numbered quorum across 3 AZs survives 1 AZ failure.",
        security: "Require mTLS / ACL tokens so rogue pods cannot register themselves under sensitive service names.",
        cost: "Lightweight control plane; reduces manual toil during autoscaling.",
        failureModes: ["Heartbeat storm after control-plane restart", "Mass false eviction during network partition"],
        alternativeDesigns: ["Kubernetes kube-proxy / Envoy xDS control plane"],
      },
    },
  },

  ServiceNode: {
    id: "ServiceNode",
    title: "Application Microservice",
    categoryLabel: "COMPUTE TIER",
    whatIsThis:
      "A stateless domain compute service (e.g., User, Product, or Order Service) that executes business rules, validates invariants, and coordinates cache, database, and messaging calls.",
    whyNeeded:
      "Separates domain logic from network edge concerns and data storage engines so teams can scale, deploy, and isolate failures per bounded business capability.",
    problemSolved:
      "Enforces domain invariants (stock checks, pricing, state transitions) and orchestrates synchronous reads/writes and asynchronous events cleanly.",
    internalBehavior:
      "Request enters bounded worker/thread pool -> Controller deserializes & validates DTO -> Service Layer runs domain rules -> checks Cache or calls Peer Service/Database -> emits domain event to MessageBroker -> returns HTTP response.",
    receives: ["Routed HTTP/gRPC requests from LoadBalancer or peer services", "Cache/DB/Peer responses"],
    produces: ["HTTP responses to caller", "SQL reads/writes, Redis lookups/sets, and domain events"],
    communicatesWith:
      "Called by LoadBalancer (or peer ServiceNodes); reads/writes CacheCluster, DatabaseNode/ReplicaSet, and publishes to MessageBroker.",
    whenItFails:
      "In-flight requests fail; if synchronous dependencies hang without timeouts, worker threads pile up and crash the whole service.",
    howItScales:
      "Stateless horizontal scaling (add instances behind LoadBalancer) up to the bottleneck of downstream DB/cache pools.",
    limitations: [
      "Synchronous service-to-service chains multiply tail latency and couple availability (`A_total = A_1 * A_2`)",
      "Scaling service instances without offloading a saturated DB only amplifies DB queue contention",
    ],
    whenToUse: ["Domain business logic, orchestration, validation, and stateless API execution"],
    whenToAvoid: ["Avoid splitting into tiny microservices when team size is small or calls are chatty synchronous loops"],
    alternatives: [
      {
        name: "Modular Monolith",
        tradeOff: "Zero network serialization overhead and ACID transactions across modules, at the cost of coupled deployments.",
      },
      {
        name: "Serverless Functions",
        tradeOff: "Scale-to-zero cost savings for spiky workloads, with cold-start latency and connection-pool limits.",
      },
    ],
    productionConsiderations: [
      "Enforce bounded thread/connection pools, explicit timeouts, and circuit breakers on every outbound call",
      "Use idempotency keys and database transactions + transactional outbox for reliable event publishing",
      "Keep services stateless so any instance can terminate gracefully on scale-in",
    ],
    depths: {
      beginner: {
        summary: "The worker brain of the backend that runs business rules—like checking inventory and creating an order.",
        analogy: "A chef in the kitchen who reads the ticket, checks the pantry (cache/DB), cooks the order, and rings the bell.",
        example: "Order Service verifies user & product stock, saves the order to Postgres, and emits OrderCreated.",
      },
      developer: {
        internalProcessing:
          "Bounded Queue -> Worker Pool -> Controller -> Service Layer (CircuitBreaker) -> Repository / CacheClient / KafkaProducer.",
        apiOrEventExample:
          "POST /orders -> 201 Created {\"orderId\":\"ord_881\",\"status\":\"CONFIRMED\",\"traceId\":\"tr-01\"}",
        springBootExample:
          "// Conceptual Spring Boot Controller -> Service -> Repository (illustrative only)\n@RestController\n@RequestMapping(\"/api/orders\")\nclass OrderController {\n  private final OrderService orders;\n  @PostMapping\n  ResponseEntity<OrderDto> create(@Valid @RequestBody CreateOrderCmd cmd) {\n    return ResponseEntity.status(201).body(orders.placeOrder(cmd));\n  }\n}",
        implementationNotes: [
          "Never hold an open DB transaction across an external HTTP call.",
          "Configure HikariCP `maximumPoolSize` conservatively to match DB core capacity.",
        ],
      },
      architect: {
        designRationale:
          "Bounded-context decomposition allows independent scaling (e.g., Product read-heavy vs Order write-heavy) and fault isolation.",
        tradeOffs: [
          "Independent deployability and scaling vs network serialization, distributed tracing, and eventual consistency across services.",
        ],
        scalability: "Scales horizontally via stateless replicas; watch downstream DB connection exhaustion (`instances * poolSize`).",
        consistency: "Local ACID within one service DB; cross-service workflows use Saga or Outbox + Kafka.",
        availability: "Bulkheads + timeouts + circuit breakers prevent one slow peer from exhausting all service threads.",
        security: "Least-privilege DB credentials, input schema validation, and propagated service-to-service mTLS/JWT.",
        cost: "Right-size instance CPU/RAM and avoid chattiness to minimize cross-AZ network transfer.",
        failureModes: ["Thread pool exhaustion on hung downstream dependency", "Cascading retries across service hops"],
        alternativeDesigns: ["Modular monolith for early-stage products", "Event-driven choreography"],
      },
    },
  },

  WorkerPool: {
    id: "WorkerPool",
    title: "Background Worker Pool",
    categoryLabel: "COMPUTE TIER",
    whatIsThis:
      "A dedicated pool of asynchronous consumer workers that pull queued jobs/events and execute heavy or slow work off the user-facing request path.",
    whyNeeded:
      "Sending emails, generating invoices, resizing media, or updating analytics synchronously inside HTTP handlers spikes p95 latency and times out user requests.",
    problemSolved:
      "Smooths traffic bursts through queue buffering and lets slow background tasks retry safely without blocking HTTP callers.",
    internalBehavior:
      "Polls QueueNode or MessageBroker partitions up to max concurrency, executes idempotent handler logic, writes results to DatabaseNode/ReplicaSet, and commits acks (or routes failed messages to DLQ after max retries).",
    receives: ["Buffered jobs/events from QueueNode or MessageBroker"],
    produces: ["Database/replica state updates, external webhooks/emails, ACK or DLQ routing"],
    communicatesWith:
      "Consumes asynchronously from QueueNode / MessageBroker and persists outcomes to DatabaseNode / ReplicaSet.",
    whenItFails:
      "HTTP ingress stays fast and healthy, while queue depth and consumer lag grow until workers recover or scale up.",
    howItScales:
      "Horizontal autoscaling triggered by queue depth / consumer lag (KEDA), bounded by broker partition count and downstream DB capacity.",
    limitations: [
      "Adding more Kafka consumers than partitions leaves extra workers idle",
      "At-least-once delivery means handlers MUST be idempotent",
    ],
    whenToUse: [
      "Any task taking >50–100 ms that the user does not need completed synchronously before receiving HTTP 202/201",
    ],
    whenToAvoid: [
      "Immediate synchronous validation or auth checks required to decide HTTP 200 vs 400/401",
    ],
    alternatives: [
      {
        name: "In-Process Thread Pool",
        tradeOff: "Zero broker overhead, but loses all queued jobs if the service process crashes or deploys.",
      },
    ],
    productionConsiderations: [
      "Make every consumer idempotent (dedupe by messageId/version)",
      "Configure bounded retries with exponential backoff and a Dead-Letter Queue (DLQ) alert",
      "Tune prefetch / concurrency so one poison message doesn't stall an entire partition",
    ],
    depths: {
      beginner: {
        summary: "Behind-the-scenes helpers that pick up tickets from a queue and finish slow work without making the user wait.",
        analogy: "Baristas making complex drinks from the ticket rail while the cashier keeps taking new orders smoothly.",
        example: "Sends order confirmation emails and updates inventory analytics 50 ms after the customer already got 'Order Placed!'.",
      },
      developer: {
        internalProcessing:
          "Consumer poll loop -> deserialize event -> idempotency check -> execute handler -> DB commit -> commit offset / ack.",
        apiOrEventExample:
          "EVENT: OrderCreated {orderId:\"ord_881\", attempt:1}\nRESULT: ACK (18ms) | RETRY_BACKOFF -> DLQ after 3 failures",
        springBootExample:
          "// Conceptual Spring Kafka @KafkaListener consumer (illustrative only)\n@KafkaListener(topics = \"orders.created\", concurrency = \"4\")\npublic void handleOrderCreated(OrderCreatedEvent event) {\n  if (dedupeRepo.alreadyProcessed(event.eventId())) return;\n  fulfillmentService.process(event);\n}",
        implementationNotes: [
          "Separate slow external calls into dedicated consumer groups so fast jobs aren't head-of-line blocked.",
          "Monitor consumer lag and DLQ depth continuously.",
        ],
      },
      architect: {
        designRationale:
          "Decouples user-facing latency SLA from background processing throughput and failure recovery.",
        tradeOffs: [
          "Greatly improves HTTP resilience and peak smoothing at the cost of eventual consistency and duplicate-handling complexity.",
        ],
        scalability: "Scale workers up to partition count (Kafka) or unlimited competing consumers (work queue) within DB write limits.",
        consistency: "Eventual consistency; pair with idempotent upserts and monotonic version checks.",
        availability: "Transient downstream outages pause acks safely inside durable broker storage.",
        security: "Validate message schemas and run workers with scoped service permissions.",
        cost: "Can run on spot/preemptible compute since interrupted jobs safely redeliver.",
        failureModes: ["Poison-pill message causing infinite crash loop", "Consumer lag snowballing beyond retention"],
        alternativeDesigns: ["Workflow engines (Temporal) for long multi-step sagas"],
      },
    },
  },

  CacheNode: {
    id: "CacheNode",
    title: "In-Memory Cache (Redis)",
    categoryLabel: "CACHE TIER",
    whatIsThis:
      "A single-instance sub-millisecond RAM key-value store (such as Redis) positioned ahead of slower disk-backed databases to absorb hot reads.",
    whyNeeded:
      "Database disk/pool operations take milliseconds and saturate under read-heavy traffic; serving repeated reads from RAM cuts latency 10–50x and protects DB concurrency.",
    problemSolved:
      "Eliminates redundant database queries for hot keys, session state, and rate-limit counters.",
    internalBehavior:
      "Hashes key -> checks TTL expiry -> returns cached value on CACHE_HIT (<1 ms); on CACHE_MISS, caller fetches from DB and populates cache with LRU eviction.",
    receives: ["GET/SET/DEL key-value lookups and TTL metadata from ServiceNode"],
    produces: ["Sub-millisecond cached payloads (CACHE_HIT) or miss signals (CACHE_MISS)"],
    communicatesWith:
      "Queried by ServiceNode via cache-aside or read-through; falls back to DatabaseNode on misses.",
    whenItFails:
      "Requests fall through to DatabaseNode ('cache miss storm'), suddenly multiplying DB QPS and risking connection pool exhaustion.",
    howItScales:
      "Vertical memory scaling up to machine RAM limits; beyond that, upgrade to CacheCluster (sharded Redis Cluster).",
    limitations: [
      "Single CacheNode is a SPOF for cache hit rate; volatile if not backed by persistence or DB fallback",
      "Stale reads possible between DB write and cache invalidation/TTL expiry",
    ],
    whenToUse: ["Read-heavy hot keys, session stores, feature flags, and rate-limit counters"],
    whenToAvoid: ["Write-heavy unshared keys (0% hit rate wastes RAM and adds an extra hop) or strict financial balances"],
    alternatives: [
      {
        name: "In-Process Local Cache (Caffeine)",
        tradeOff: "Nanosecond zero-network reads, but duplicates RAM per instance and diverges across nodes.",
      },
      {
        name: "Database Read Replicas",
        tradeOff: "Stronger query flexibility (SQL joins/filters) at higher latency than Redis.",
      },
    ],
    productionConsiderations: [
      "Always set explicit `maxmemory` and `allkeys-lru`/`volatile-ttl` eviction policy",
      "Protect cold/expired hot keys with singleflight/request coalescing and jittered TTLs",
      "Keep cache timeouts short (50–200 ms) so a hung cache fails fast to fallback",
    ],
    depths: {
      beginner: {
        summary: "Ultra-fast memory notepad keeping the most popular answers ready so the database doesn't have to recalculate them.",
        analogy: "Keeping your most-used ingredients on the kitchen counter instead of walking to the basement freezer every minute.",
        example: "90% of product-page reads hit Redis in 0.8 ms instead of hitting Postgres in 15 ms.",
      },
      developer: {
        internalProcessing:
          "Cache-aside: `val = redis.get(key)`; if null -> `val = db.query(id)` -> `redis.setex(key, ttl + jitter, val)`.",
        apiOrEventExample:
          "GET item:42 -> HIT (0.7 ms)\nSETEX item:42 60 \"{\\\"price\\\":29.99}\"",
        springBootExample:
          "// Conceptual Spring Cache / RedisTemplate cache-aside (illustrative only)\n@Cacheable(value = \"products\", key = \"#id\", unless = \"#result == null\")\npublic ProductDto findProduct(String id) {\n  return productRepository.findById(id).orElseThrow();\n}",
        implementationNotes: [
          "Cache negative lookups briefly (30s) or use a Bloom filter to stop cache penetration on invalid IDs.",
          "Add random +/- 10% jitter to TTLs to prevent synchronized cache stampedes.",
        ],
      },
      architect: {
        designRationale:
          "Trades bounded staleness and RAM cost for an order-of-magnitude latency drop and DB offload.",
        tradeOffs: [
          "Cache-aside keeps DB as source of truth and survives cache restart, whereas write-behind risks data loss on crash.",
        ],
        scalability: "Single Redis handles ~100k ops/s; scale out with CacheCluster hash slots when RAM or single-thread CPU saturates.",
        consistency: "Eventually consistent up to TTL unless explicitly invalidated on writes (beware race conditions).",
        availability: "Ensure DB capacity or graceful degradation can survive temporary cache cold-start.",
        security: "Enable TLS, AUTH ACLs, and avoid storing unencrypted PII if compliance forbids RAM exposure.",
        cost: "RAM is ~10–20x costlier per GB than SSD; cache only hot working sets.",
        failureModes: ["Cache stampede / thundering herd", "Hot-key saturation", "Eviction storm from undersized memory"],
        alternativeDesigns: ["Two-tier L1 Caffeine + L2 Redis Cluster", "CDN edge caching for public reads"],
      },
    },
  },

  CacheCluster: {
    id: "CacheCluster",
    title: "Distributed Cache Cluster",
    categoryLabel: "CACHE TIER",
    whatIsThis:
      "A partitioned, replicated in-memory cache cluster (such as Redis Cluster) distributing hash slots across multiple shards with replica failover.",
    whyNeeded:
      "A single Redis node is bounded by one node's RAM and single-threaded command loop and creates a cold-cache cliff if it restarts.",
    problemSolved:
      "Scales RAM capacity and throughput horizontally across shards while providing high availability via per-shard replicas.",
    internalBehavior:
      "Partitions keys across 16,384 hash slots mapped to primary shards, replicates writes asynchronously to shard replicas, and applies LRU/LFU eviction independently per shard.",
    receives: ["Partitioned key-value GET/SET/DEL commands from ServiceNode clients"],
    produces: ["Sub-millisecond shard-local responses (CACHE_HIT / CACHE_MISS)", "Cluster topology MOVED/ASK slot redirects"],
    communicatesWith:
      "Queried by User/Product ServiceNodes via cluster-aware Redis clients; misses fall back to DatabaseNode / ReplicaSet.",
    whenItFails:
      "If one shard loses both primary and replica, only 1/N of keys miss to DB; if the whole cluster fails or flushes, origin DB faces a miss storm.",
    howItScales:
      "Add shards and rebalance hash slots online; add read replicas per shard to scale read-heavy hot keys.",
    limitations: [
      "Multi-key operations (`MGET`, Lua scripts) require keys to share a `{hash_tag}` on the same slot",
      "Cross-shard hot keys can still overload a single shard unless replicated or L1-cached",
    ],
    whenToUse: ["Large working sets (>32 GB), high cache QPS (>100k ops/s), or HA caching requirements"],
    whenToAvoid: ["Small working sets (<5 GB) where one managed primary+replica suffices with simpler ops"],
    alternatives: [
      {
        name: "Memcached Pool + Consistent Hashing",
        tradeOff: "Multi-threaded raw key-value speed, but lacks built-in replication, Lua scripts, and rich data structures.",
      },
    ],
    productionConsiderations: [
      "Monitor per-shard memory, eviction rate, and hit ratio (not just cluster average)",
      "Use `{tenant}` hash tags sparingly to avoid lopsided shard memory skew",
    ],
    depths: {
      beginner: {
        summary: "A team of synchronized memory caches working together so no single cache server runs out of space.",
        analogy: "Instead of one giant bookshelf, an alphabetical row of shelves A–G, H–P, Q–Z each with a backup copy.",
        example: "Key `product:101` hashes to slot 4812 on Shard 2 and returns in <1 ms.",
      },
      developer: {
        internalProcessing:
          "CRC16(key) % 16384 -> Cluster Slot Map -> direct TCP connection to owning shard primary (or replica read).",
        apiOrEventExample:
          "CRC16(\"user:42\") % 16384 = 9120 -> Shard-B (10.0.2.14:6379) -> HIT",
        implementationNotes: [
          "Use cluster-aware pooling clients (Lettuce/JedisCluster) that refresh slot topology on MOVED responses.",
          "Pair with circuit breaker / bulkhead so slow cache failover never stalls app threads.",
        ],
      },
      architect: {
        designRationale:
          "Horizontal key-space partitioning removes single-node RAM/CPU ceilings while limiting single-shard blast radius.",
        tradeOffs: [
          "Higher operational complexity and restricted multi-key atomicity in exchange for linear capacity scaling.",
        ],
        scalability: "Add shards for RAM/writes; add replicas or client L1 caches for extreme hot-key reads.",
        consistency: "Async shard replication can drop recent writes during failover (acceptable for cache, not durable ledger).",
        availability: "Automatic shard failover promotes a replica within seconds.",
        security: "Cluster bus encryption (TLS) and ACL role isolation.",
        cost: "Multi-AZ shard replicas double memory footprint; tune TTLs to right-size working set.",
        failureModes: ["Hot-key single-shard saturation", "Slot migration latency spikes"],
        alternativeDesigns: ["Client-sharded Memcached + consistent hashing", "DynamoDB DAX / managed multi-AZ Redis"],
      },
    },
  },

  MessageBroker: {
    id: "MessageBroker",
    title: "Message Broker (Kafka / Event Log)",
    categoryLabel: "MESSAGING TIER",
    whatIsThis:
      "A durable, partitioned append-only event log (like Apache Kafka) that decouples event producers from independent downstream consumer groups.",
    whyNeeded:
      "Synchronous REST chains force the caller to wait for every downstream side effect (notifications, analytics, billing, search indexing) and fail if any one downstream service is offline.",
    problemSolved:
      "Decouples write-path latency from downstream fan-out, persists events durably for replay, and scales multiple independent consumer groups.",
    internalBehavior:
      "Appends events sequentially to topic partitions ordered by partition key -> commits replication quorum -> persists offset -> serves independent consumer groups reading at their own pace.",
    receives: ["Published domain events (`OrderCreated`, `PaymentSettled`) from producers like Order Service"],
    produces: ["Ordered partition streams consumed by QueueNode / WorkerPool consumer groups"],
    communicatesWith:
      "Receives asynchronous publishes from ServiceNode; feeds QueueNode or WorkerPool consumers without blocking the HTTP response.",
    whenItFails:
      "Producers cannot publish new events (or fall back to outbox table); existing HTTP reads stay unaffected, while async pipelines pause until broker quorum recovers.",
    howItScales:
      "Add partitions per topic and brokers per cluster; consumer parallelism scales up to 1 consumer per partition per group.",
    limitations: [
      "Ordering is guaranteed only within a single partition (partition key), never globally across partitions",
      "At-least-once delivery requires idempotent consumers; rebalancing pauses partition consumption briefly",
    ],
    whenToUse: ["Event-driven microservices, fan-out to multiple consumers, audit/event replay, and high-throughput ingestion"],
    whenToAvoid: ["Simple synchronous request/response queries or trivial 1-worker background jobs where a simple queue suffices"],
    alternatives: [
      {
        name: "QueueNode (SQS / RabbitMQ)",
        tradeOff: "Simpler competing-consumer job distribution and per-message ack, without long-term log replay.",
      },
      {
        name: "Synchronous REST / gRPC",
        tradeOff: "Immediate confirmation to caller, but couples latency and availability across services.",
      },
    ],
    productionConsiderations: [
      "Use the Transactional Outbox pattern so DB commit and event publish never diverge (dual-write bug)",
      "Monitor consumer group lag, under-replicated partitions, and DLQ rates",
      "Choose partition keys carefully to avoid hot partitions",
    ],
    depths: {
      beginner: {
        summary: "A durable event post office that records what happened and lets many independent teams read it whenever they're ready.",
        analogy: "A shared newspaper archive: the printer publishes once, and accounting, shipping, and analytics each read at their own pace.",
        example: "Order Service publishes `OrderCreated` in 3 ms; email, warehouse, and analytics workers process it independently.",
      },
      developer: {
        internalProcessing:
          "Producer hashes `orderId` -> selects partition `p` -> broker appends to commit log (`acks=all`) -> consumers poll & commit offsets.",
        apiOrEventExample:
          "TOPIC: orders.events | KEY: ord_881 | PARTITION: 2 | OFFSET: 49201\n{\"eventType\":\"OrderCreated\",\"orderId\":\"ord_881\",\"totalCents\":4900}",
        springBootExample:
          "// Conceptual Spring Kafka producer (illustrative only)\npublic void publishOrderCreated(OrderCreatedEvent event) {\n  kafkaTemplate.send(\"orders.events\", event.orderId(), event)\n    .whenComplete((res, ex) -> { if (ex != null) outbox.markRetry(event.id()); });\n}",
        implementationNotes: [
          "Set `acks=all` and `min.insync.replicas=2` for durable events.",
          "Route repeated poison-pill failures to a `.dlq` topic after bounded retries.",
        ],
      },
      architect: {
        designRationale:
          "Converts tight temporal coupling into durable log-based asynchronous architecture with replayability.",
        tradeOffs: [
          "Lower write latency and high resilience vs eventual consistency, schema evolution governance, and broker ops complexity.",
        ],
        scalability: "Partitioned log scales to millions of msgs/sec; sequential disk I/O + zero-copy `sendfile`.",
        consistency: "Per-partition total order; pair with Transactional Outbox + idempotent consumers for effective-once semantics.",
        availability: "Multi-AZ replication (`RF=3`, `min.isr=2`) survives broker/AZ failure without data loss.",
        security: "TLS in transit, SASL/IAM auth, topic-level ACLs, and schema registry validation.",
        cost: "Retaining days of logs requires disk and cross-AZ replication bandwidth; compress batches (`lz4`/`zstd`).",
        failureModes: ["Hot partition key skew", "Consumer group rebalance storm", "Unbounded lag exceeding retention"],
        alternativeDesigns: ["Managed cloud pub/sub + SQS fan-out (SNS->SQS)", "PostgreSQL/CDC Debezium outbox"],
      },
    },
  },

  QueueNode: {
    id: "QueueNode",
    title: "Work Queue (FIFO / Task Queue)",
    categoryLabel: "MESSAGING TIER",
    whatIsThis:
      "A point-to-point durable buffer (like SQS or RabbitMQ) holding pending work items until competing workers pull, process, and delete them.",
    whyNeeded:
      "Smooths sudden traffic spikes so downstream workers and databases run at steady sustainable concurrency instead of crashing.",
    problemSolved:
      "Prevents request loss during bursts via bounded buffering and isolates slow background tasks from synchronous HTTP responses.",
    internalBehavior:
      "Enqueues task at tail (applying backpressure rejection if backlog hits capacity) -> hands message with visibility timeout to an available worker -> deletes on ACK or redelivers/DLQs on timeout.",
    receives: ["Enqueued task messages from ServiceNode or MessageBroker"],
    produces: ["Dispatched jobs to competing WorkerPool consumers", "Dead-letter messages after retry exhaustion"],
    communicatesWith:
      "Buffers work between MessageBroker/ServiceNode and WorkerPool.",
    whenItFails:
      "Producers get enqueue failures or fall back to synchronous retries; queued tasks wait until queue/workers recover.",
    howItScales:
      "Add competing WorkerPool instances to drain backlog faster; shard queues or use managed distributed queues (SQS) for unbounded ingress.",
    limitations: [
      "Once a worker ACKs a message, it is deleted (unlike Kafka logs, queues do not support multi-group replay)",
      "Unbounded queues without backpressure/TTL can hide outages behind hours-old stale work",
    ],
    whenToUse: ["Task execution, job scheduling, load leveling, and single-owner background pipelines"],
    whenToAvoid: ["Multiple independent consumer groups needing to replay the same event history (use MessageBroker)"],
    alternatives: [
      {
        name: "MessageBroker (Kafka)",
        tradeOff: "Supports multi-subscriber fan-out and replay, with partition-count parallelism limits.",
      },
    ],
    productionConsiderations: [
      "Set visibility timeout > max expected job duration (or heartbeat extend)",
      "Configure a Dead-Letter Queue (`maxReceiveCount = 3..5`) and alert on any DLQ message",
      "Enforce queue capacity / age alerts so stale backlogs trigger autoscaling or load shedding",
    ],
    depths: {
      beginner: {
        summary: "A waiting line for background jobs so workers take one task at a time without getting overwhelmed.",
        analogy: "A ticket spike on a kitchen counter—orders stack neatly even during lunch rush while cooks pull the next ticket.",
        example: "1,000 image-resize jobs arrive in 2 seconds; QueueNode buffers them while 8 workers finish them steadily.",
      },
      developer: {
        internalProcessing:
          "Enqueue -> FIFO/priority buffer -> Visibility-locked pop to Worker -> ACK deletes item (or NACK/timeout retries -> DLQ).",
        apiOrEventExample:
          "ENQUEUE: {\"job\":\"send-receipt\",\"orderId\":\"ord_881\"}\nACK -> deleted | 3x failure -> moved to orders-dlq",
        implementationNotes: [
          "Make job payloads small (pass IDs, not multi-MB blobs).",
          "Use exponential backoff before retrying transient failures.",
        ],
      },
      architect: {
        designRationale:
          "Load-leveling buffer protects scarce downstream database/third-party quotas from bursty ingress.",
        tradeOffs: [
          "Absorbs spikes cleanly without dropping work, at the cost of queueing delay and eventual completion.",
        ],
        scalability: "Competing consumers scale horizontally without partition count ceilings.",
        consistency: "At-least-once delivery; deduplicate or design idempotent side effects.",
        availability: "Multi-AZ replicated queue metadata keeps accepted tasks durable across worker crashes.",
        security: "Encrypt payloads at rest and restrict publish/consume IAM roles.",
        cost: "Managed queues cost pennies per million operations and allow smaller steady-state worker fleets.",
        failureModes: ["Visibility timeout shorter than job time causing duplicate execution", "Backlog overflow backpressure"],
        alternativeDesigns: ["Kafka partitioned log", "Database-backed job table (`SKIP LOCKED`) for tiny workloads"],
      },
    },
  },

  DatabaseNode: {
    id: "DatabaseNode",
    title: "Primary Database",
    categoryLabel: "STORAGE TIER",
    whatIsThis:
      "The authoritative ACID relational/transactional store (e.g., PostgreSQL) responsible for durable writes, schema integrity, indexes, and concurrency control.",
    whyNeeded:
      "Caches and queues are temporary or derived; systems need one durable source of truth that guarantees committed writes survive crashes and respect constraints.",
    problemSolved:
      "Prevents lost writes, double-spending/race conditions, and data corruption via transactions, locks/MVCC, and write-ahead logging (WAL).",
    internalBehavior:
      "Acquires connection slot from pool -> parses/plans SQL query -> reads buffer pool or disk pages using B-Tree indexes -> appends write mutations to WAL -> commits transaction and streams WAL to replicas.",
    receives: ["SQL reads/writes and transaction commits from ServiceNode and WorkerPool", "Cache-miss fallback reads"],
    produces: ["Committed durable rows/query results", "Replication WAL stream to ReplicaSet"],
    communicatesWith:
      "Serves authoritative writes/reads for ServiceNodes and WorkerPool; streams replication log to ReplicaSet.",
    whenItFails:
      "All writes and uncached reads fail immediately; connection queues back up across every dependent service unless read replicas or fallback caches exist.",
    howItScales:
      "Scale vertically (CPU/RAM/NVMe), offload reads via CacheNode + ReplicaSet, and scale writes horizontally via ShardRing.",
    limitations: [
      "Finite connection pool slots (typically 20–200 active connections) saturate quickly under slow queries or missing indexes",
      "Single primary node is a write bottleneck and SPOF without automated failover",
    ],
    whenToUse: ["Transactional state (orders, payments, user accounts, inventory) needing ACID guarantees and rich queries"],
    whenToAvoid: ["Massive ephemeral telemetry streams or unstructured blobs better suited to object storage/time-series stores"],
    alternatives: [
      {
        name: "NoSQL Wide-Column / Document Store (DynamoDB / Cassandra)",
        tradeOff: "Seamless horizontal write scaling and high write availability, trading away ad-hoc joins and multi-table ACID.",
      },
    ],
    productionConsiderations: [
      "Always place a connection pooler (PgBouncer) in front of Postgres to cap active backend processes",
      "Index hot `WHERE`/`JOIN` columns and set strict `statement_timeout`",
      "Deploy synchronous/semi-sync standby in another AZ for automated failover + regular tested backups",
    ],
    depths: {
      beginner: {
        summary: "The permanent vault where critical records (users, orders, balances) are safely saved and never lost.",
        analogy: "A bank's master ledger book locked in a fireproof safe—slower to write in than a sticky note, but permanent and exact.",
        example: "Deducts 1 unit from inventory and creates Order #881 together inside one atomic transaction.",
      },
      developer: {
        internalProcessing:
          "ConnectionPool -> QueryParser/Planner -> BufferPool/B-Tree Index -> MVCC Snapshot -> Write-Ahead Log (WAL) fsync -> Commit.",
        apiOrEventExample:
          "BEGIN;\nUPDATE inventory SET qty = qty - 1 WHERE sku = 'KB-100' AND qty >= 1;\nINSERT INTO orders (id, user_id, status) VALUES ('ord_881', 'u_19', 'CONFIRMED');\nCOMMIT;",
        springBootExample:
          "// Conceptual Spring Data JPA transactional boundary (illustrative only)\n@Transactional\npublic OrderEntity createOrder(OrderCommand cmd) {\n  inventoryRepo.decrementStock(cmd.sku(), cmd.qty());\n  return orderRepo.save(OrderEntity.from(cmd));\n}",
        implementationNotes: [
          "Keep transactions short; never call remote HTTP APIs inside `@Transactional`.",
          "Inspect `EXPLAIN ANALYZE` to eliminate full table scans before scaling hardware.",
        ],
      },
      architect: {
        designRationale:
          "Single authoritative primary enforces serializability/snapshot isolation and foreign-key invariants cleanly.",
        tradeOffs: [
          "Strong consistency and relational modeling vs single-node write ceiling and cross-AZ failover latency.",
        ],
        scalability: "Offload reads first (Cache + ReplicaSet), pool connections, then partition/shard when write IOPS/storage max out.",
        consistency: "ACID / MVCC snapshot isolation on primary; read-your-writes guaranteed on primary.",
        availability: "Multi-AZ standby replica with automated leader election reduces RTO to 15–60s.",
        security: "TLS, least-privilege roles, encrypted volumes, parameterized queries against SQL injection.",
        cost: "Managed primary DBs are often the priciest tier; caching + read replicas optimize cost dramatically.",
        failureModes: ["Connection pool exhaustion", "Lock contention / deadlocks", "Disk/WAL IOPS saturation"],
        alternativeDesigns: ["CQRS split (Postgres write + Elasticsearch/Redis read)", "Distributed SQL (CockroachDB/Spanner)"],
      },
    },
  },

  ReplicaSet: {
    id: "ReplicaSet",
    title: "Database Read Replica Set",
    categoryLabel: "STORAGE TIER",
    whatIsThis:
      "One or more read-only standby copies of the primary database that asynchronously apply the primary's Write-Ahead Log (WAL) to serve read queries.",
    whyNeeded:
      "Most production systems are 80–95% reads. Sending all reporting, browsing, and lookup queries to the single primary database starves writes.",
    problemSolved:
      "Multiplies read throughput horizontally and provides warm failover candidates without changing the single-writer transaction model.",
    internalBehavior:
      "Receives continuous WAL stream from DatabaseNode -> replays committed changes after replication lag -> executes read-only SELECT queries across replica connection pools.",
    receives: ["Asynchronous WAL replication stream from DatabaseNode", "Read-only SELECT queries (conditional read routing)"],
    produces: ["Read query results (may reflect replication lag on recently written keys)", "Warm failover standby"],
    communicatesWith:
      "Receives replication stream from DatabaseNode; answers read queries from ServiceNodes (e.g. Product Service) and WorkerPool.",
    whenItFails:
      "Reads must fall back to remaining replicas or the primary DB (risking primary overload); writes remain unaffected unless failover is needed.",
    howItScales:
      "Add read replicas horizontally behind a read-only pool/LB; keep replication lag low by avoiding huge long-running analytic transactions on replicas.",
    limitations: [
      "Replication lag causes stale reads right after a write ('read-your-own-writes' violation if routed to a replica)",
      "Does NOT scale write throughput—all writes still hit the single primary",
    ],
    whenToUse: ["Read-heavy workloads (catalog browsing, feeds, dashboards) and high-availability standby readiness"],
    whenToAvoid: ["Immediately following a user's own write when they must see the updated state (route read-your-writes to primary)"],
    alternatives: [
      {
        name: "Redis Cache",
        tradeOff: "10x faster for key-value lookups, but cannot run arbitrary SQL filters, aggregations, or joins.",
      },
      {
        name: "ShardRing",
        tradeOff: "Scales both writes and reads, at the cost of cross-shard query and transaction complexity.",
      },
    ],
    productionConsiderations: [
      "Route writes and 'read-your-own-writes' session queries to primary; route general reads to replicas",
      "Monitor replication lag in ms and automatically shed replica reads if lag exceeds SLA",
    ],
    depths: {
      beginner: {
        summary: "Read-only clones of the main database that answer lookup questions so the main ledger can focus on saving new changes.",
        analogy: "Photocopies of the menu posted at every table so diners don't crowd the chef's master binder.",
        example: "Product catalog searches go to 3 Read Replicas while new orders write safely to the Primary Database.",
      },
      developer: {
        internalProcessing:
          "Primary WAL sender -> network stream -> Replica WAL receiver & redo apply -> ReadOnlyConnectionPool -> SELECT result.",
        apiOrEventExample:
          "WRITE (Primary): INSERT INTO orders ... -> COMMIT (t=0ms)\nREAD (Replica, lag=50ms): SELECT * FROM orders (may lag 50ms behind primary)",
        implementationNotes: [
          "Use Spring `AbstractRoutingDataSource` with `@Transactional(readOnly = true)` to route reads to replicas.",
          "Stick a user's session to primary for ~2s after a write to preserve read-your-writes UX.",
        ],
      },
      architect: {
        designRationale:
          "Separates read scaling from write consensus (CQRS at storage layer) without giving up relational ACID writes.",
        tradeOffs: [
          "Cheap linear read scaling vs eventual consistency (stale reads during replication lag).",
        ],
        scalability: "Scales read QPS linearly with replica count until primary WAL network/CPU overhead caps out (~5–15 replicas).",
        consistency: "Eventual consistency; synchronous replication guarantees zero data loss on failover at higher write latency.",
        availability: "Provides hot standby promotion targets during primary failure.",
        security: "Encrypt replication streams (SSL) and enforce `default_transaction_read_only = on` on replicas.",
        cost: "Each replica duplicates full storage volume and compute.",
        failureModes: ["Replication lag spike causing stale reads", "Replica promotion split-brain without fencing"],
        alternativeDesigns: ["CacheCluster for hot key-value reads", "ShardRing for write scaling"],
      },
    },
  },

  ShardRing: {
    id: "ShardRing",
    title: "Sharded Database Cluster",
    categoryLabel: "STORAGE TIER",
    whatIsThis:
      "A horizontally partitioned database architecture splitting rows/keys across independent shard primaries via consistent hashing or range partitioning.",
    whyNeeded:
      "When write volume or total dataset size exceeds what any single server's disk, RAM, or CPU can sustain, vertical scaling and read replicas hit a hard wall.",
    problemSolved:
      "Scales both write throughput and storage capacity horizontally beyond single-node hardware limits.",
    internalBehavior:
      "Hashes or maps the partition/shard key (`userId`, `tenantId`, `shortCode`) via consistent hash ring -> routes read/write straight to the owning shard primary.",
    receives: ["Shard-keyed read and write operations from ServiceNode"],
    produces: ["Partitioned query execution on owning shard", "Scatter-gather errors/overhead if shard key is missing"],
    communicatesWith:
      "Called by ServiceNode (or shard router proxy) when single-primary DatabaseNode write throughput or storage size saturates.",
    whenItFails:
      "If one shard goes down, only users/keys on that shard fail (blast radius 1/N) while other shards stay operational.",
    howItScales:
      "Add shards and rebalance virtual hash-ring tokens/ranges; each shard can itself carry read replicas.",
    limitations: [
      "Cross-shard JOINs, global uniqueness checks, and multi-shard ACID transactions are slow or unsupported",
      "Resharding live terabytes of data is operationally complex; bad shard keys create hot shards",
    ],
    whenToUse: ["Massive write throughput (>10k+ writes/s) or multi-terabyte datasets with a clear natural partition key"],
    whenToAvoid: ["Early-stage apps or small datasets (<500 GB) where indexing, caching, and read replicas still have headroom"],
    alternatives: [
      {
        name: "Vertical Scaling + Read Replicas + Caching",
        tradeOff: "Dramatically simpler SQL and transactions until single-primary writes truly saturate.",
      },
      {
        name: "NewSQL / Distributed SQL (CockroachDB / Vitess)",
        tradeOff: "Automates shard routing and distributed Raft consensus at higher cross-AZ write latency.",
      },
    ],
    productionConsiderations: [
      "Pick a high-cardinality shard key aligned with your dominant access pattern (`tenant_id`, `user_id`)",
      "Use virtual nodes (vnodes) on consistent hash rings for smooth balancing",
      "Never start with sharding prematurely—earn the complexity via measured write bottlenecks",
    ],
    depths: {
      beginner: {
        summary: "Splits one giant database into multiple smaller databases (shards) so writes can happen in parallel.",
        analogy: "Filing cabinets split A–F, G–M, N–Z across 3 rooms so 3 clerks can file new records simultaneously.",
        example: "Users A–M write to Shard 1 and Users N–Z write to Shard 2, doubling total write capacity.",
      },
      developer: {
        internalProcessing:
          "Extract shard key (`shortCode` / `tenantId`) -> MurmurHash3 / ConsistentHashRing -> route SQL to Shard Connection Pool `shard_k`.",
        apiOrEventExample:
          "hash(\"user_991\") -> vnode 14 -> Shard 3 (db-shard-03.internal)",
        implementationNotes: [
          "Always include the shard key in every hot query to avoid slow scatter-gather fan-outs across all shards.",
          "Generate globally unique IDs (Snowflake/UUIDv7) instead of single-DB auto-increment integers.",
        ],
      },
      architect: {
        designRationale:
          "Breaks the single-writer bottleneck by partitioning ownership of disjoint key spaces.",
        tradeOffs: [
          "Near-linear write and storage scalability at the steep cost of cross-shard transactions, joins, and resharding ops.",
        ],
        scalability: "Scales writes and RAM working sets horizontally across N independent primaries.",
        consistency: "Strong ACID within a single shard; cross-shard consistency requires Saga or 2PC.",
        availability: "Isolates single-shard outages to 1/N of the keyspace.",
        security: "Per-shard encryption and tenant isolation (great for data residency compliance).",
        cost: "Higher infra & engineering overhead; justified only once single-primary limits are reached.",
        failureModes: ["Celebrity/hotspot shard key skew", "Scatter-gather tail latency spikes"],
        alternativeDesigns: ["Managed DynamoDB / Cassandra", "Vitess / Citus automated Postgres sharding"],
      },
    },
  },
};

export interface ConnectionExplanationInput {
  readonly id?: string;
  readonly label?: string;
  readonly sourceLabel: string;
  readonly targetLabel: string;
  readonly sourceType?: PrimitiveType | string;
  readonly targetType?: PrimitiveType | string;
  readonly portType?: string;
  readonly routingStyle?: string;
  readonly mode?: "sync" | "publish" | "consume" | "replication";
  readonly condition?: "always" | "read" | "write";
  readonly optional?: boolean;
  readonly timeoutMs?: number;
  readonly latencyMs?: number;
}

export interface ConnectionExplanation {
  readonly title: string;
  readonly sourceLabel: string;
  readonly targetLabel: string;
  readonly whyExists: string;
  readonly requestDirection: string;
  readonly protocolAndStyle: string;
  readonly dataExchanged: string;
  readonly syncOrAsync: string;
  readonly timeoutAndRetry: string;
  readonly failurePropagation: string;
  readonly securityImplications: string;
}

function inferProtocolFromPort(portType?: string, mode?: string): string {
  if (mode === "publish" || mode === "consume" || portType === "messaging") {
    return "Binary TCP broker protocol (Kafka / AMQP / SQS) with persistent framing";
  }
  if (mode === "replication" || portType === "replication") {
    return "Database replication stream (PostgreSQL WAL / binlog over TLS TCP)";
  }
  if (portType === "cache") {
    return "RESP / TCP persistent pipelined cache protocol";
  }
  if (portType === "database") {
    return "Pooled TLS/TCP SQL wire protocol (Postgres / MySQL)";
  }
  if (portType === "network") {
    return "UDP/53 or DoH DNS lookup / discovery control plane";
  }
  return "HTTPS / HTTP/2 or gRPC over persistent TLS connections";
}

function inferDataExchanged(
  sourceType?: string,
  targetType?: string,
  portType?: string,
  condition?: string
): string {
  const condPrefix =
    condition === "read" ? "[Reads only] " : condition === "write" ? "[Writes only] " : "";
  if (targetType === "DNSResolver" || portType === "network") {
    return `${condPrefix}Hostname query (A/AAAA/CNAME) -> resolved IPv4/IPv6 list + TTL`;
  }
  if (targetType === "CacheNode" || targetType === "CacheCluster" || portType === "cache") {
    return `${condPrefix}Cache key lookups (GET/SETEX), serialized JSON/binary values, and TTL expiry metadata`;
  }
  if (targetType === "MessageBroker" || targetType === "QueueNode" || sourceType === "MessageBroker" || sourceType === "QueueNode" || portType === "messaging") {
    return `${condPrefix}Immutable domain event / task JSON or Protobuf payload + partition key, offset, and correlation Trace-Id`;
  }
  if (targetType === "ReplicaSet" && (sourceType === "DatabaseNode" || portType === "replication")) {
    return "Committed Write-Ahead Log (WAL) frames and LSN position checkpoints";
  }
  if (targetType === "DatabaseNode" || targetType === "ReplicaSet" || targetType === "ShardRing" || portType === "database") {
    return `${condPrefix}Parameterized SQL queries, transaction statements, and typed result rows`;
  }
  return `${condPrefix}HTTP/gRPC request headers (Authorization, Trace-Id, Idempotency-Key), JSON payload, and status response`;
}

export function explainConnection(input: ConnectionExplanationInput): ConnectionExplanation {
  const mode =
    input.mode ??
    (input.portType === "messaging"
      ? input.sourceType === "MessageBroker" || input.sourceType === "QueueNode"
        ? "consume"
        : "publish"
      : input.portType === "replication"
        ? "replication"
        : "sync");

  const isAsync = mode === "consume" || mode === "replication";
  const isPublish = mode === "publish";
  const isDatabaseOrStorage =
    input.targetType === "DatabaseNode" ||
    input.targetType === "ReplicaSet" ||
    input.targetType === "ShardRing" ||
    input.portType === "database";

  const syncOrAsync =
    mode === "consume"
      ? "Asynchronous background delivery — consumer lag does not block the original HTTP caller."
      : mode === "replication"
        ? "Asynchronous background replication — primary commits before replicas apply, introducing brief replication lag."
        : mode === "publish"
          ? "Asynchronous producer append — caller waits only for the broker/queue ACK (~2–5 ms), never for downstream consumers."
          : "Synchronous request/response — caller holds a thread/connection open until the target responds or times out.";

  const timeoutAndRetry =
    mode === "consume"
      ? "Managed via consumer visibility timeouts / commit intervals and exponential backoff retries into a Dead-Letter Queue (DLQ) after max retries."
      : mode === "replication"
        ? "Continuously reconnected streaming channel with LSN catch-up; no per-request HTTP retry."
        : input.timeoutMs !== undefined
          ? `Configured explicit timeout of ${input.timeoutMs} ms. Retry only idempotent reads or mutations carrying an Idempotency-Key, with jittered backoff.`
          : "Bind with a strict call timeout (e.g. 200–2000 ms) and circuit breaker; never perform unbounded retries on saturated downstream queues.";

  const failurePropagation =
    input.optional
      ? `Optional branch: if ${input.targetLabel} fails or times out, ${input.sourceLabel} degrades gracefully instead of failing the parent request.`
      : isAsync
        ? `Fault-isolated: if ${input.targetLabel} slows or goes offline, messages/WAL frames buffer safely in ${input.sourceLabel} (increasing lag) without dropping live HTTP ingress.`
        : isPublish
          ? `If ${input.targetLabel} is unreachable, publish fails fast; use a Transactional Outbox in DB so accepted writes are not lost.`
          : `Direct blast radius: if ${input.targetLabel} stalls or crashes, calls from ${input.sourceLabel} fail or pile up in waiting queues unless shielded by a timeout, cache fallback, or circuit breaker.`;

  const securityImplications = isDatabaseOrStorage
    ? "Enforce TLS encryption, least-privilege DB credentials, private VPC subnet isolation, and parameterized queries."
    : input.sourceType === "ClientCluster"
      ? "Public untrusted boundary: require HTTPS/TLS 1.3, strict CORS/CSRF, input validation, and edge rate limiting."
      : "Internal service boundary: enforce mTLS or verified internal JWT claims, zero-trust network policies, and PII redaction in logs.";

  const whyExists =
    mode === "replication"
      ? `Replicates committed writes from ${input.sourceLabel} to ${input.targetLabel} so read load can scale off the primary and provide standby readiness.`
      : mode === "consume"
        ? `Delivers buffered events/jobs asynchronously from ${input.sourceLabel} to ${input.targetLabel} so heavy processing happens off the user request path.`
        : mode === "publish"
          ? `Appends domain events from ${input.sourceLabel} into ${input.targetLabel} to decouple user latency from downstream side effects.`
          : `Connects ${input.sourceLabel} to ${input.targetLabel} to handle ${input.condition === "read" ? "read queries" : input.condition === "write" ? "write mutations" : "synchronous request traffic"} along the active request path.`;

  const latencyHint =
    input.latencyMs !== undefined ? ` (~${input.latencyMs} ms one-way transit)` : "";

  return {
    title: input.label ?? `${input.sourceLabel} → ${input.targetLabel}`,
    sourceLabel: input.sourceLabel,
    targetLabel: input.targetLabel,
    whyExists,
    requestDirection: `${input.sourceLabel} ──▶ ${input.targetLabel}${
      mode === "sync" ? " (with synchronous return response)" : ""
    }${latencyHint}`,
    protocolAndStyle: `${inferProtocolFromPort(input.portType, mode)}${
      input.routingStyle ? ` · ${input.routingStyle} conduit` : ""
    }`,
    dataExchanged: inferDataExchanged(
      input.sourceType,
      input.targetType,
      input.portType,
      input.condition
    ),
    syncOrAsync,
    timeoutAndRetry,
    failurePropagation,
    securityImplications,
  };
}

export interface ArchitectureDecisionExplanation {
  readonly id: string;
  readonly decision: string;
  readonly problemSolved: string;
  readonly benefits: readonly string[];
  readonly drawbacks: readonly string[];
  readonly alternatives: readonly string[];
  readonly whenInappropriate: string;
  readonly relatedComponents: readonly ComponentExplanationId[];
}

export const ARCHITECTURE_DECISIONS: readonly ArchitectureDecisionExplanation[] = [
  {
    id: "redis-vs-direct-db",
    decision: "Use Redis Cache instead of direct database access for hot reads",
    problemSolved:
      "Repeated identical read queries saturate finite database connection pools and disk IOPS, driving up p95 latency.",
    benefits: [
      "Cuts read latency from ~10–30 ms to <1 ms in RAM",
      "Offloads 70–95% of read QPS from the primary database",
      "Protects DB capacity during read-heavy traffic spikes",
    ],
    drawbacks: [
      "Introduces cache invalidation complexity and potential stale reads until TTL expiry",
      "Cache cold-starts or flushes can trigger a thundering herd onto the database",
      "Adds another stateful component to monitor and size for RAM",
    ],
    alternatives: [
      "Database Read Replicas (better when queries need complex SQL filters/joins)",
      "In-process local cache (Caffeine) for small read-only config",
    ],
    whenInappropriate:
      "When workloads are write-heavy with low key reuse (<20% hit rate) or require strict read-your-writes consistency for financial balances.",
    relatedComponents: ["CacheNode", "CacheCluster", "DatabaseNode", "ServiceNode"],
  },
  {
    id: "kafka-vs-sync-rest",
    decision: "Use Kafka / Async Messaging instead of synchronous REST between services",
    problemSolved:
      "Chaining synchronous HTTP calls across order, email, billing, and analytics couples their availability and adds every hop's tail latency to the user's request.",
    benefits: [
      "Decouples user-facing HTTP latency from slow downstream processing",
      "Buffers traffic bursts safely inside durable broker partitions",
      "Enables independent consumer groups and event replay without modifying producers",
    ],
    drawbacks: [
      "Introduces eventual consistency — the caller only knows the event was queued, not finished",
      "Requires idempotent consumers, schema evolution governance, and DLQ handling",
      "Debugging distributed async traces and consumer lag is harder than a single HTTP call stack",
    ],
    alternatives: [
      "Synchronous REST/gRPC with tight timeouts (better when caller immediately needs the computed answer)",
      "Point-to-point QueueNode (SQS) for simple single-consumer background jobs",
    ],
    whenInappropriate:
      "When the user cannot proceed without an immediate synchronous answer (e.g., login verification, payment authorization, real-time stock reservation).",
    relatedComponents: ["MessageBroker", "QueueNode", "WorkerPool", "ServiceNode"],
  },
  {
    id: "database-replication",
    decision: "Add Read Replicas alongside a Primary Database",
    problemSolved:
      "A single database node must handle both transactional writes and heavy read traffic, causing read queries to contend with write locks and connection limits.",
    benefits: [
      "Scales SQL read throughput horizontally across multiple replicas",
      "Isolates heavy catalog/analytics reads from transactional writes",
      "Provides warm standby replicas for faster disaster recovery failover",
    ],
    drawbacks: [
      "Asynchronous WAL replication causes replication lag and possible stale reads right after a write",
      "Does not increase write capacity (all writes still go through the single primary)",
      "Multiplies storage and compute costs per replica",
    ],
    alternatives: [
      "Redis cache for simple key-value read offload",
      "ShardRing partitioning when writes themselves saturate",
    ],
    whenInappropriate:
      "When the bottleneck is write throughput (use Sharding) or every read immediately follows a user write and cannot tolerate replication lag.",
    relatedComponents: ["ReplicaSet", "DatabaseNode", "ServiceNode"],
  },
  {
    id: "api-gateway-perimeter",
    decision: "Centralize ingress policies in an API Gateway",
    problemSolved:
      "Implementing auth, rate limiting, TLS termination, and versioning inside every microservice duplicates security code and couples clients to internal service IPs.",
    benefits: [
      "Enforces consistent authentication and rate limiting at the perimeter before backend compute is spent",
      "Allows internal service refactoring and routing splits without breaking client URLs",
      "Provides unified ingress metrics, trace injection, and circuit breaking",
    ],
    drawbacks: [
      "Adds an extra network hop (1–5 ms) and potential perimeter SPOF if not deployed multi-AZ",
      "Risk of turning the gateway into a 'distributed monolith' if business logic creeps into gateway filters",
    ],
    alternatives: [
      "Simple L7 Load Balancer + shared auth middleware library in a modular monolith",
      "Backend-for-Frontend (BFF) proxies tailored per client platform",
    ],
    whenInappropriate:
      "For internal East-West microservice calls inside a private cluster, or single-monolith apps where an ALB + middleware is simpler.",
    relatedComponents: ["APIGateway", "Authentication", "RateLimiter", "LoadBalancer"],
  },
  {
    id: "service-mesh",
    decision: "Introduce a Service Mesh for internal service-to-service traffic",
    problemSolved:
      "Managing mTLS rotation, retries, circuit breaking, and observability consistently across polyglot microservices (Java, Go, Node, Python) is error-prone in application code.",
    benefits: [
      "Automates zero-trust mTLS identity and certificate rotation transparently",
      "Standardizes retries, timeouts, canary traffic splitting, and telemetry across languages",
    ],
    drawbacks: [
      "Every pod gains a sidecar proxy (extra CPU, memory, and 2 proxy hops per RPC)",
      "Significant operational and debugging complexity for small engineering teams",
    ],
    alternatives: [
      "Shared language SDK / Resilience4j library + standard Kubernetes Ingress/LB",
      "Ambient/node-level eBPF mesh to avoid per-pod sidecar overhead",
    ],
    whenInappropriate:
      "Small architectures (<10 services) or single-language stacks where library-level resilience + managed LBs meet requirements with far less operational tax.",
    relatedComponents: ["ServiceDiscovery", "LoadBalancer", "ServiceNode"],
  },
  {
    id: "eventual-consistency",
    decision: "Adopt Eventual Consistency instead of distributed Two-Phase Commit (2PC)",
    problemSolved:
      "Cross-service synchronous 2PC locks hold resources across network partitions, collapsing availability and throughput at scale.",
    benefits: [
      "Keeps services independently available and fast even when downstream peers lag",
      "Matches real-world distributed boundaries (order accepted -> fulfillment -> receipt)",
    ],
    drawbacks: [
      "Users or views can temporarily observe stale or intermediate states",
      "Requires idempotency, compensating Saga actions on failure, and reconciliation jobs",
    ],
    alternatives: [
      "Local single-database ACID transactions inside a modular monolith",
      "Synchronous Saga orchestrator for bounded multi-step workflows",
    ],
    whenInappropriate:
      "Strict atomic invariants within a single ledger (e.g., double-entry accounting debit/credit) where ACID local transactions are mandatory.",
    relatedComponents: ["MessageBroker", "ReplicaSet", "WorkerPool", "DatabaseNode"],
  },
  {
    id: "database-sharding",
    decision: "Partition (Shard) a database across multiple primaries",
    problemSolved:
      "A single database primary eventually hits physical limits on write IOPS, lock contention, or index RAM size.",
    benefits: [
      "Scales write throughput and total storage linearly across N independent shards",
      "Limits single-shard failure blast radius to 1/N of the keyspace",
    ],
    drawbacks: [
      "Breaks cross-shard JOINs, global foreign keys, and simple multi-row ACID transactions",
      "Resharding live data and rebalancing hot-spot keys is expensive and risky",
    ],
    alternatives: [
      "Caching + Read Replicas + query/index optimization first",
      "Archiving cold historical rows to object storage",
    ],
    whenInappropriate:
      "Before exhausting vertical scaling, indexing, caching, and read replicas — premature sharding creates permanent complexity for little gain.",
    relatedComponents: ["ShardRing", "DatabaseNode", "ReplicaSet"],
  },
];

export function resolveDeepComponentExplanation(input: {
  readonly primitiveType?: PrimitiveType | string;
  readonly componentId?: string;
}): ComponentDeepExplanation {
  const { primitiveType, componentId } = input;
  if (primitiveType && primitiveType in COMPONENT_DEEP_EXPLANATIONS) {
    return COMPONENT_DEEP_EXPLANATIONS[primitiveType as ComponentExplanationId];
  }
  const normalized = (componentId ?? "").toLowerCase();
  if (normalized.includes("auth")) return COMPONENT_DEEP_EXPLANATIONS.Authentication;
  if (normalized.includes("rate")) return COMPONENT_DEEP_EXPLANATIONS.RateLimiter;
  if (normalized.includes("dns")) return COMPONENT_DEEP_EXPLANATIONS.DNSResolver;
  if (normalized.includes("cdn")) return COMPONENT_DEEP_EXPLANATIONS.CDNEdge;
  if (normalized.includes("gateway") || normalized.includes("ingress")) {
    return COMPONENT_DEEP_EXPLANATIONS.APIGateway;
  }
  if (normalized.includes("balancer") || normalized === "lb") {
    return COMPONENT_DEEP_EXPLANATIONS.LoadBalancer;
  }
  if (normalized.includes("discovery")) return COMPONENT_DEEP_EXPLANATIONS.ServiceDiscovery;
  if (normalized.includes("worker")) return COMPONENT_DEEP_EXPLANATIONS.WorkerPool;
  if (normalized.includes("broker") || normalized.includes("kafka")) {
    return COMPONENT_DEEP_EXPLANATIONS.MessageBroker;
  }
  if (normalized.includes("queue")) return COMPONENT_DEEP_EXPLANATIONS.QueueNode;
  if (normalized.includes("replica")) return COMPONENT_DEEP_EXPLANATIONS.ReplicaSet;
  if (normalized.includes("shard")) return COMPONENT_DEEP_EXPLANATIONS.ShardRing;
  if (normalized.includes("cache-cluster")) return COMPONENT_DEEP_EXPLANATIONS.CacheCluster;
  if (normalized.includes("cache")) return COMPONENT_DEEP_EXPLANATIONS.CacheNode;
  if (normalized.includes("db") || normalized.includes("database") || normalized.includes("storage")) {
    return COMPONENT_DEEP_EXPLANATIONS.DatabaseNode;
  }
  if (normalized.includes("client") || normalized.includes("browser")) {
    return COMPONENT_DEEP_EXPLANATIONS.ClientCluster;
  }
  return COMPONENT_DEEP_EXPLANATIONS.ServiceNode;
}

export function getDecisionsForComponent(
  id: ComponentExplanationId
): readonly ArchitectureDecisionExplanation[] {
  const direct = ARCHITECTURE_DECISIONS.filter((d) => d.relatedComponents.includes(id));
  if (direct.length > 0) {
    return direct;
  }
  return ARCHITECTURE_DECISIONS.slice(0, 2);
}
