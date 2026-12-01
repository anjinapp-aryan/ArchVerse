# ArchVerse — Phase 5 Architecture & Technical Reference
## *How a Request Travels Through a Distributed System*

## 1. Lesson Architecture & Strict Boundaries

Phase 5 follows the uncoupled unidirectional flow:

```text
LessonDefinition (requestJourneyLesson.ts)
  → LessonController (lessonController.ts)
  → SimulationEngine (simulationEngine.ts, isRequestJourney mode)
  → SimulationFrameState
  → SimulationVisualOverlay (simulationAdapter.ts)
  → Phase 4 Infrastructure Primitives (requestJourneyScene.ts)
  → Single Persistent WebGLRenderer (viewportController.ts)
```

- **Pure TypeScript Domains:** `src/engine/lessons/` and `src/engine/simulation/` import zero Three.js, React, Zustand, or DOM APIs.
- **No Duplicate Simulation / Timeline / Renderer:** `SimulationEngine`, `TimelineTransport`, and `PersistentRenderer` remain single authoritative instances; lesson chapters and controls plug directly into them.

---

## 2. Declarative Lesson Definition Schema (`lessonTypes.ts`, `lessonSchema.ts`)

`LessonDefinitionSchema` + `validateLessonDefinition` enforce:
- Unique `chapter.id`, `step.id`, `knowledgeCheck.id`, `componentId`, `connectionId`, and `experiment.scenarioId`.
- Contiguous non-overlapping chapter intervals summing to `durationMs` (`24_000 ms`) and contiguous sub-step intervals within every chapter.
- Referential integrity checking every `primaryComponentId`, `highlightComponentIds`, `highlightConnectionIds`, `cameraCue.targetId`, and experiment focus target against the topology config (`REQUEST_JOURNEY_SIM_CONFIG`).
- Knowledge checks validated for unique options and valid `correctOptionId`, alongside explicit `ChapterCompletionCondition` and `LessonCompletionCondition` rules usable unchanged by future Phase 8 content pipelines.

---

## 3. Distributed System Topology (`lessonTopologies.ts`, `requestJourneyScene.ts`)

| Tier | Component IDs | Phase 4 Primitive Types | Simulation Roles |
| --- | --- | --- | --- |
| Entry & Edge | `client-cluster`, `dns-resolver`, `cdn-edge` | `ClientCluster`, `DNSResolver`, `CDNEdge` | `gateway`, `gateway`, `cache` |
| Gateway & Traffic | `api-gateway`, `load-balancer` | `APIGateway`, `LoadBalancer` | `gateway`, `compute` |
| Microservices | `user-service`, `product-service`, `order-service` | `ServiceNode` × 3 | `compute` × 3 |
| Cache & Async | `cache-cluster`, `message-broker`, `queue-node`, `worker-pool` | `CacheCluster`, `MessageBroker`, `QueueNode`, `WorkerPool` | `cache`, `compute` × 3 |
| Persistence | `database-node`, `replica-set` | `DatabaseNode`, `ReplicaSet` | `database` × 2 |

All **19 conduits** wire validated port contracts cleanly across `ConnectionManager` with zero pad overlaps and zero conduit clipping.

---

## 4. Multi-Branch Request, Response & Async Lifecycle (`simulationEngine.ts`)

When `config.id === "lesson-request-journey"`:
1. **Ingress & Periodic DNS (`rj-client`, `rj-dns`):** Arrivals start at `client-cluster` (`t = 100ms`); requests with `seq === 1 || seq % 3 === 1` traverse `conn-client-dns` to `dns-resolver` and return via `RESPONSE_RECEIVED` (`returnAction: "dns-to-cdn"`) before entering `cdn-edge`.
2. **CDN Hit vs Origin Miss (`rj-cdn`):** Static cacheable arrivals (`seq % 4 === 0`) emit `CACHE_HIT` at `cdn-edge` and respond immediately to `client-cluster`; origin misses emit `CACHE_MISS` and forward to `api-gateway`.
3. **API Gateway (`rj-gateway`):** Models configurable ingress processing (`PROCESSING_STARTED` / `PROCESSING_COMPLETED`), forwarding to `load-balancer`.
4. **Load Balancer & Failover (`rj-lb`):** Distributes deterministically across `user-service`, `product-service`, and `order-service`. Under `node-crash` (`user-service` offline `7s..15s`), initial hits to the crashed target record real `REQUEST_DROPPED` / `errorCount` increments while health checks steer subsequent traffic cleanly to remaining backends until `NODE_RECOVERED` at `15s`.
5. **Service Specialization & Async Decoupling:**
   - `user-service`: `cache-cluster` hit -> fast reverse return; miss/cache-offline -> `database-node` -> reverse return.
   - `product-service`: `cache-cluster` hit -> fast reverse return; miss -> `replica-set` read offload -> reverse return.
   - `order-service`: Synchronous catalog check (`conn-order-product` -> `product-service` -> `order-service`), synchronous transactional write to `database-node` (`conn-order-db`), followed upon `DATABASE_QUERY_COMPLETED` by immediate synchronous HTTP response return `[order-service, load-balancer, api-gateway, cdn-edge, client-cluster]` AND decoupled asynchronous WAL replication (`database-node -> replica-set`) + async domain event pipeline (`order-service -> message-broker -> queue-node -> worker-pool -> replica-set`) flagged with `isAsync = true` so background backlogs never inflate user HTTP response latency.

---

## 5. Event Mapping, Timeline & Guided Camera Integration

- **Lesson Derivation (`lessonController.ts`):** `resolveActiveChapterAndStep`, `getAdjacentSteps`, and `deriveLessonState` map any `currentTimeMs ∈ [0, 24000]` cleanly to the active chapter (`1..11`), step (`1..22`), matched simulation events (`MAX_MATCHED_EVENTS = 12`), and live node metrics.
- **Timeline Integration (`TimelineTransport.tsx`):** Reuses the existing playback clock, scrubber, and step buttons while replacing the 4 placeholder phase tabs with interactive `C01..C11` chapter buttons on `lesson-request-journey`.
- **Guided vs Free Exploration (`CameraManager`, `ViewportController`, `LessonPlayer`):** `flyToVantage` drives smooth cubic component (`focusComponent`), link (`focusConnection`), and `fitOverview` transitions during guided navigation and resets/scrubs across steps without modifying simulation time. Dragging via `OrbitControls` automatically cancels active flights and transitions `lessonMode` to `"exploration"`, preserving progress with a one-click **Return to Guided Mode** button.

---

## 6. Metrics Definitions & Interactive Experiments

- **Categorized Metrics (`extractMetricsBreakdown`):**
  - **Instantaneous:** Active packets (`pkt`), queue depth vs total capacity, healthy/degraded/offline node counts.
  - **Windowed (`3,000 ms`):** Throughput (`req/s`) and mean end-to-end latency (`ms`).
  - **Average:** Global `p95` latency and mean active node processing latency.
  - **Cumulative:** Total arrived, successful, failed, and currently in-flight counts.
  - All readouts derive strictly from `SimulationFrameState` and remain accurate while paused (`PAUSED SNAPSHOT` vs `LIVE SIM`).
- **5 Experiments (`REQUEST_JOURNEY_SCENARIOS` + `compareExperimentFrames`):** `nominal`, `slow-database` (`7.5x` DB `4s..20s`), `cache-failure` (`cache-cluster` offline `5s..17s`, reduced hit rate & increased DB pressure), `traffic-spike` (`42ms` interval queue buildup), and `node-crash` (`user-service` offline `7s..15s`, clean recovery). Live UI comparison shows quantitative deltas vs `nominal`.

---

## 7. Learning Interactions & Inspection Gating

- **Knowledge Checks:** 7 comprehension-focused multiple-choice checks (Chapters 2, 3, 5, 7, 8, 9, 11) with `aria-live="polite"` immediate feedback, conceptual explanation, and completion progress badges.
- **Component Inspection (`InspectionPanel.tsx`):** Displays live node telemetry, `Inputs` vs `Outputs / Bidir` ports, connected links, `Important Concepts`, camera focus buttons (`Focus Component Camera`, `Focus Path Camera`), and gates internal-assembly UI (`Internal Assembly` summary, `Component Explode`, `Isolate X-Ray`) strictly when `hasInternalAssembly === true`.

---

## 8. Testing, Performance, Known Limitations & Phase 6 Extensions

- **Test Coverage:** `16` Vitest files / `91` tests + `13` Playwright E2E checks + `8` visually inspected live WebGL screenshots.
- **Performance Summary:** Scene build `16.89ms`, 720-step `nominal` cached eval `0.1632ms/eval`, browser steady state `70 FPS` (`416` draw calls, `10,630` triangles, `12.7 ms` frame time). Exact-frame `frameMemoCache` (32 entries) avoids 4× redundant frame evaluations during synchronized UI updates.
- **Known Limitations:** Port marker nubs remain discrete (`416` draw calls in `lesson-request-journey`, `465` in `demo-distributed-web-platform`)—batchable via `InstancedMesh` in Phase 6/9; `/` and `/lesson` run independent mounts until multi-route layout hoisting is needed in Phase 7.
- **Phase 6 Extension Points (LLD Visualization Engine):** Components in `REQUEST_JOURNEY_LESSON` (`api-gateway` rate limiter, `load-balancer` hashing/routing, `cache-cluster` LRU, `database-node` WAL + B-Tree) already expose `hasInternalAssembly`, `internalParts`, and `domainTags` ready to link directly into interactive Phase 6 LLD sub-scenes.
