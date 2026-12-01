# ArchVerse Phase 3 — Deterministic Simulation Engine

**Canonical Directory:** `src/engine/simulation/`  
**Renderer Adapter:** `src/engine/viewport/simulationAdapter.ts`  
**Boundary Rule:** `src/engine/simulation/` is 100% pure TypeScript + Zod (`zero` Three.js, React, Zustand, DOM, `requestAnimationFrame`, `setInterval`, `Date.now`, or `Math.random`).

---

## 1. Simulation Architecture

```mermaid
flowchart LR
    Config["SimulationConfig + SimulationScenario (Zod Validated)"] --> Plan["PreparedSimulationPlan (Sorted Faults, TopologyPlan, Seeded Arrivals)"]
    Plan --> Engine["SimulationEngine.evaluateAt(timeMs, scenario)"]
    Cache["Bounded LRU SnapshotCache (500ms Checkpoints)"] <--> Engine
    Engine --> Events["EventLogBuilder (15 Discriminated Event Types)"]
    Engine --> Packets["packetTrajectory.ts ([startTimeMs, endTimeMs) Continuous Progress)"]
    Engine --> Metrics["metricsEngine.ts (Node & Windowed Network Metrics)"]
    Engine -->|"Immutable SimulationFrameState"| Adapter["simulationAdapter.ts (Renderer-Neutral Mapping)"]
    Engine -->|"Immutable SimulationFrameState"| Telemetry["TelemetryRail.tsx (Live Readouts & Node Health)"]
    Adapter -->|"InstancedMesh Packets & Node Rings"| Controller["ViewportController.ts (Single Persistent WebGLRenderer)"]
```

---

## 2. Time Model & Determinism Guarantees

- **Discrete-Tick Execution:** State transitions (fault activations/recoveries, bounded FIFO queue pops, worker completions, cache hit/miss branching, arrivals) execute at fixed `tickResolutionMs = 50ms` steps (`tickIndex = Math.floor(clampedTimeMs / 50)`), over a bounded horizon (`durationMs = 24_000ms` by default).
- **Continuous Packet Interpolation:** `evaluateAt(timeMs, scenario)` clamps `timeMs` to `[0, durationMs]` and evaluates active `PacketTransitSpan`s at the exact continuous `timeMs`, yielding smooth packet movement across sub-tick timestamps (e.g. `1234ms`) without modifying discrete simulation state.
- **Seeded PRNG (`prng.ts`):** Uses `mulberry32` seeded from `effectiveConfig.seed` (`42` default) with integer millisecond quantization (`quantizeMs`) and decimal metric rounding (`quantizeValue`).
- **Guaranteed Invariants:**
  - `evaluateAt(t)` produces bit-identical output whether scrubbed forward (`0 -> t`), backward (`T -> t`), or jumped arbitrarily (`1000 -> 500 -> 1000`).
  - `evaluateAt(t)` and `evaluateUncachedAt(t)` produce identical `nodes`, `packets`, `events`, `recentEvents`, `networkMetrics`, `time`, and `activePhaseIndex`.
- **Intentional Simplifications / Limitations:**
  - Models a pedagogical discrete-tick request pipeline (gateway → compute → cache/database → return) rather than packet-level TCP congestion control, Raft consensus, or dynamic autoscaling.
  - Scenarios operate over a bounded horizon (`durationMs`) rather than infinite unbounded streams.

---

## 3. Event Scheduling Model (`eventScheduler.ts`)

- Supports 15 discriminated `SimulationEvent` variants:
  `REQUEST_RECEIVED`, `REQUEST_FORWARDED`, `PROCESSING_STARTED`, `PROCESSING_COMPLETED`, `CACHE_LOOKUP_STARTED`, `CACHE_HIT`, `CACHE_MISS`, `DATABASE_QUERY_STARTED`, `DATABASE_QUERY_COMPLETED`, `RESPONSE_RECEIVED`, `RESPONSE_RETURNED`, `NODE_FAILURE`, `NODE_RECOVERED`, `QUEUE_UPDATED`, `REQUEST_DROPPED`.
- `EventLogBuilder` assigns monotonic `sequenceId` (`1, 2, ...`), prevents duplicate event `id`s, and orders events deterministically via `(timestampMs ASC, sequenceId ASC, id.localeCompare)`.

---

## 4. Packet Trajectory Semantics (`packetTrajectory.ts`)

- Each hop between nodes generates a `PacketTransitSpan` (`sourceNodeId`, `targetNodeId`, `connectionId`, `startTimeMs`, `endTimeMs`, `direction: "forward" | "return"`, `delayed?`, `failed?`).
- `computePacketAtTime(span, timeMs)` evaluates active packets over the half-open interval `[startTimeMs, endTimeMs)`:
  - `progress = Math.round(((timeMs - startTimeMs) / (endTimeMs - startTimeMs)) * 10_000) / 10_000` clamped to `[0, 1]`.
  - Packets appear cleanly at `startTimeMs`, travel deterministically, and vanish upon arrival at `endTimeMs` (or when interrupted by a mid-flight node crash).

---

## 5. Metrics Definitions & Windows (`metricsEngine.ts`)

| Metric | Scope | Window / Type | Unit | Zero-Time / Empty Behavior |
| --- | --- | --- | --- | --- |
| `health` | Node | Instantaneous | `"healthy" \| "degraded" \| "offline"` | `"healthy"` |
| `queueDepth` | Node | Instantaneous | requests | `0` |
| `activeCount` | Node | Instantaneous | active workers | `0` |
| `utilization` | Node | Instantaneous (`activeCount / maxConcurrency`) | `0..1` | `0` |
| `processingLatencyMs` | Node | Cumulative mean (`0` when `"offline"`) | `ms` | `0` (or base when idle) |
| `requestCount` / `completedCount` / `errorCount` | Node | Cumulative since `t = 0` | requests | `0` |
| `throughputRps` | Network | Sliding `3000ms` window (`(t - 3000, t]`) | `req/s` | `0` |
| `endToEndLatencyMs` & `p95LatencyMs` | Network | Windowed completed requests (fallback to cumulative completed if window empty) | `ms` | `0` |
| `latencyBreakdown` | Network | Per-node processing average & normalized `share` | `ms`, `0..1` | `0` |

---

## 6. Deterministic Scenarios (`scenarios.ts`)

| Scenario ID | Name | Configuration & Fault Schedule | Observed Behavior |
| --- | --- | --- | --- |
| `nominal` | Normal Operation | `arrivalIntervalMs: 360`, `cacheHitRate: 0.75`, 0 faults | Steady baseline flow, healthy nodes, zero drops |
| `slow-database` | Slow Database | `arrivalIntervalMs: 210`, `cacheHitRate: 0.35`, `storage-stack` `slowdown` (`4s..20s`, `7.5x`) | Storage `degraded`, DB queue buildup & latency spike, recovery at `20s+` |
| `node-crash` | Node Failure & Recovery | `compute-rack` `offline` (`7s..15s`) | `NODE_FAILURE`, `compute-rack` `offline` (`0ms` processing), request drops, `NODE_RECOVERED` at `15s` |
| `traffic-spike` | High Traffic / Queue Pressure | `arrivalIntervalMs: 26`, `arrivalJitterMs: 6`, `cacheHitRate: 0.35` | Downstream worker saturation, real FIFO `queueDepth` buildup, `QUEUE_UPDATED`, overflow `REQUEST_DROPPED` |
| `cache-failure` | Cache Eviction Storm | `cache-node` `offline` (`5s..17s`) | `cache-node` `offline`, `CACHE_MISS` (`cache-offline`) bypass directly to `storage-stack`, recovery at `17s+` |

---

## 7. Snapshot Caching Strategy (`snapshotCache.ts`)

- `SnapshotCache` stores deep-cloned internal simulation checkpoints every `snapshotIntervalMs = 500ms` (`10` ticks), keyed by canonical `buildSimulationCacheKey(config, scenario)`, bounded to `maxCachedSnapshots = 256` with LRU eviction.
- `SimulationEngine` also caches up to `16` `PreparedSimulationPlan`s (parsed config, sorted faults, topology plan, seeded arrival schedule) to eliminate per-frame Zod/PRNG overhead during 60 FPS playback.
- Cache invalidation is automatic via the canonical cache key whenever any config field, node, connection, override, or fault changes.

---

## 8. UI & Renderer Integration

- **Playback Clock (`ViewportController` + `useWorkspaceStore`):** When `isPlaying` is true, `ViewportController` advances `simPlaybackTimeMs` smoothly at 60 FPS and calls `syncPlaybackTime(Math.round(simPlaybackTimeMs))` every ~60ms (stopping cleanly at `durationMs`). If WebGL is in `"fallback"` mode, `TimelineTransport` runs a reactive fallback rAF driver tied to `viewportStatus === "fallback"`.
- **3D Packet Overlay (`simulationAdapter.ts`):** `SimulationVisualOverlay` renders up to `64` active packets (`SphereGeometry` `InstancedMesh`, `0` draw calls at `t = 0`, `1` draw call when active) and `4` node health beacon rings (`1` draw call) inside the single persistent `WebGLRenderer`, tracked in `"scene"` scope.
- **Telemetry (`TelemetryRail.tsx`):** Derives live metrics directly from `selectSimulationFrame(currentTimeMs, activeScenario)` via `useMemo`.

---

## 9. Testing Commands

```bash
npm run typecheck    # Strict TypeScript verification
npm test             # Full Vitest suite (determinism, engine, cache, metrics, benchmarks)
npm run build        # Production build (next build --webpack)
npm run test:e2e     # Playwright browser suite (timeline, 5 scenarios, WEBGL_lose_context, responsive)
```

---

## 10. Phase 4 Extension Points

- Custom multi-node topologies via `SimulationConfigSchema` + generic pipeline execution (`buildTopologyPlan`).
- `SimulationNodeRole` (`"gateway" | "compute" | "cache" | "database"`) ready to map onto Phase 4 procedural primitive classes (`APIGateway`, `LoadBalancer`, `ServiceNode`, `CacheCluster`, `DatabaseNode`).
- `SimulationVisualOverlay` route map (`conduitRoutes`) accepts arbitrary conduit polylines from Phase 4 `NetworkLink` primitives.
