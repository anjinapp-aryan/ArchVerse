# Phase 16 completion report

**Verdict: PASS WITH LIMITATIONS** (the limitations are listed at the end)

This report supersedes the earlier "BLOCKED / INCOMPLETE" Phase 16 report. The two fixes from that report are kept unchanged and were committed in `336933d`:
- the `useLayoutEffect` toolbar re-measure in `PersistentViewportHost.tsx`. The 1024px 3D screenshot `visual-screenshots/phase16/e2e-1024x900-3d.png` shows no overlap.
- the lighting tweak in `lighting.ts`.

## 1. Gate 1: server-rack vertical slice
`ServiceNode` is now a two-bay 19" server cabinet. It is used for the user, product and order services, both platform API services, and every LLD microservice role. The cabinet has:
- a frame with a plinth, top cap, four corner posts, vertical mounting rails per bay, a centre mullion, and side and rear panels. The frame is the X-Ray shell.
- 14 rack-mounted 1U/2U servers. Each has a bezel with ink edges, semantic-accent rack ears with chrome handles, hot-swap drive caddies with per-drive status LEDs, a vent grille, a power LED and an activity LED.
- a top-of-rack switch with 2×12 RJ45 ports, link LEDs, SFP cages and a glowing network ID strip.
- a UPS base with a glowing LCD, battery LEDs and a vent band.
- a glowing compute-blue header strip.

The existing component pad, health beacon and utilization meter are unchanged.

The status LEDs follow the live simulation binding: healthy is green, degraded amber, offline red and recovering blue. Their brightness follows utilization. Part ids (`runtime-block`, `worker-thread-bars`, `interface-bus`, `service-chassis-casing`), ports, dimensions, picking tags, explode and X-Ray are preserved, so lessons, LLD drill-down and inspection work unchanged (Phase 4/5/6/B e2e pass).

Cost: 13 draw calls per rack, down from 17. Screenshots: `after-rack-zoom.png` and `after-rack-closeup.png`, against `before-lesson-1440.png`.

## 2. Geometry strategy (reusable)
- **`src/engine/geometry/infrastructureKit.ts` (`InfraKit`):** bakes any number of boxes, bevelled boxes, cylinders and custom geometries into one merged, vertex-coloured mesh per assembly. Per-vertex `aFx` carries emissive glow and a status flag. Pieces flagged `edges` produce one merged ink-edge line set.
- **Detail material:** a toon material with `vertexColors`, patched with `onBeforeCompile` for emissive glow, status LEDs and a cool fresnel rim. All clones share one program; the uniforms are per primitive.
- **`primitiveBuilder.ts` `createDetailPart`:** caches geometry on `PrimitiveAssetCache` (type + dimensions + accent), so identical primitives share buffers. Detail parts skip the shadow pass by default.
- **Shared builders:**
  - `catalog/infraModels.ts`: tones, rack server, switch, UPS, rack frame and `resolveInfraAccent`.
  - `infraModelsNetwork.ts`: network and compute builders.
  - `infraModelsData.ts`: DB drums, DIMMs, partition lanes, queue blocks.
- **Instancing:** `InstancedMesh` was evaluated. Merging wins for heterogeneous detail, because instancing would need one draw call per shape and colour. Instancing stays where it already fits: port markers, packets, trails and chevrons.

## 3. Gate 2: all primitives rebuilt with the kit

| Primitive | Now depicts | Draw calls (incl. pad, beacon, meter) before → after |
|---|---|---|
| ServiceNode | two-bay server rack (above) | 17 → 13 |
| APIGateway | gateway rack: ingress patch panel, auth module, rate-limit gauge, routing core with egress ports | 19 → 13 |
| LoadBalancer | VIP appliance with port rows, health-probe LED bank, backplane fanning out to two pools | 20 → 12 |
| ServiceDiscovery | 3 Raft nodes, catalog appliance, heartbeat bar, sync mast | 28 → 11 |
| DNSResolver | resolver server, root/TLD/auth tier units, antenna array | 27 → 11 |
| CDNEdge | short PoP cabinet: cache servers, edge switch, sector panels | 14 → 10 |
| ClientCluster | desk with monitors, laptop, phone, uplink router | 28 → 11 (10 on the platform scene) |
| WorkerPool | 8 worker blades with execution LEDs under a queue feed rail | 26 → 10 |
| DatabaseNode | 6-tier storage drum, read/write LEDs, WAL/index module, emerald rings | 15 → 12 |
| ReplicaSet | primary and two replica drums with leader badges and replication bars | 17 → 12 |
| ShardRing | 6 shard drums on a hash ring with hub and chords | 25 → 10 |
| CacheNode | two DIMM tiers with chips, capacity bar, hit/miss LEDs | 26 → 11 |
| CacheCluster | 3 DIMM-bank nodes with interconnect and capacity bars | 15 → 10 |
| MessageBroker | topic manifold feeding 4 partition lanes with message blocks and offsets, consumer-group ports | 15 → 11 |
| QueueNode | trough of stacked message blocks (FIFO), enqueue gate, consumer LEDs | 12 → 10 |

Close-ups are in `visual-screenshots/phase16/qa-*.png`.

## 4. Draw calls (measured in Chromium with `renderer.info.calls`, budget 415, not raised)

| Scene | Before | After |
|---|---|---|
| Request Journey, rest | 396 | 246 |
| Request Journey, 2× playback peak | 414 | 264 |
| Request Journey, recap (C11) | 408 | 258 |
| Microservice Internals LLD (Phase 6), playback | 285 | 197 |
| API Gateway LLD (Phase 6 e2e) | n/a | 215 |
| Distributed Web Platform, rest | **493 (over budget)** | 267 |
| Demo server-rack scene | 60 | 60 |

Raw data: `before-drawcalls.json`, `gate2-drawcalls.json`, `final-drawcalls.json`. The per-primitive breakdown comes from the new debug `__archverseEngine.getDrawBreakdown()`.

## 5. Asset reuse and licenses
A bounded search covered Poly Haven, ambientCG, Kenney, Quaternius, Sketchfab and OpenGameArt. It found no CC0 or permissive server, rack, router or switch model. The only candidates were CC-BY or CC-BY-SA, heavy, or did not read as IT gear. The decision was procedural geometry. The only third-party code reused is three.js `mergeGeometries` (MIT, existing dependency). No new dependencies, assets, textures or HDRIs were added. Details: `VISUAL_REUSE_AUDIT.md`.

## 6. Materials and lighting (Gate 3)
A throw-away build compared improved toon against PBR (`MeshStandardMaterial` with a `RoomEnvironment` PMREM): `study-toon-improved-rack.png` against `study-pbr-rack.png`. The original toon is in the `before-*.png` shots.

PBR gave only marginally darker bezels. It would also mix lighting models with the toon shells and outlines, and add a PMREM target and a program. The shipped result is improved toon: vertex-coloured detail, emissive LEDs, displays and ID strips, and a fresnel rim.

There is no bloom or postprocessing, and still one persistent renderer. See `VISUAL_ARCHITECTURE_DECISIONS.md` §Phase 16.

## 7. Network conduits and traffic
Conduits carry their semantics in geometry, and each is still one draw call:
- solid tube: synchronous calls.
- segmented tube: async messaging, now violet to match the semantic messaging colour and the async packet legend.
- twin stacked pipes: replication, teal.
- connector collars at both ports.

Packets, trails and chevrons are unchanged. They are still driven only by simulation frames (`simulationAdapter`), so replay, seek, pause, reset and speed are untouched. Nothing under `src/engine/simulation/` changed.

Status LEDs reflect real health and utilization from the same binding as the health beacon. Screenshots: `qa-failure-traffic-3d.png`, `qa-failure-traffic-2d.png`, `final-conduits-broker.png`.

## 8. Shared 2D/3D
There is no new topology, graph or engine. Selection sync was verified visually (`qa-selected-3d.png` and `qa-selected-2d.png` show Order Service) and by the Phase 11 e2e. Cache-hit consistency code is untouched.

## 9. Visual QA
- **3D, 1440:**
  - overview: lesson and platform
  - close-ups: rack, database, cache cluster/node, broker, workers, load balancer, gateway, DNS, client cluster, shard ring, service discovery
  - states: selected, failure plus traffic, explode, X-Ray
- **2D:** selected and failure.
- **Responsive (e2e captures):** 1440, 1024, 768, 390, 360.
- **Pages, at 1440 and 390:** home/lesson, dashboard, learn, learning-path detail, labs, a lab, workbench, challenges, login, register, account. Zero horizontal overflow at 1440/768/390/360 and no page errors.

Assessments are embedded in the lesson and path pages; Phase 7 e2e covers them. There is no standalone "architect" or "atlas" route. The Architect nav and the Atlas panel were seen inside these pages.

## 10. Tests
- `npm run typecheck`: pass.
- `npm run build`: pass.
- Vitest: **790/790**, including the new `tests/unit/phase16InfraKit.test.ts` (6 tests):
  - kit baking
  - rack draw calls, buffer sharing and part ids
  - status LEDs following the binding
  - conduit styles and the overshoot regression
- `phaseCPolish.test.ts` was adapted. The LLD role-accent check now reads the accent baked into the rack's vertex colours instead of the removed blade-fin mesh; the assertion is not weaker (≥ 8 distinct accents).
- **Full Playwright: 82/82 passed.** It was run before the review fixes. After the fixes, the focused re-run of the budget, Phase 4, Phase 6, Phase 11 visual and labs, simulation and visual-engine specs passed 25/25. The earlier Phase 7 flake did not recur.
- E2E-overwritten screenshots in phase11-4, phase12 and phase13 were restored with `git restore`.

## 11. Agents
- **Lead (Opus):** recon, Gate 1 kit and rack, conduits, material study, measurement, QA, integration, docs.
- **Asset-research agent (Sonnet):** licenses and candidates.
- **Gate 2 network/compute agent (Sonnet):** owned `entryPrimitives.ts`, the non-ServiceNode specs in `trafficAndComputePrimitives.ts`, and `infraModelsNetwork.ts`.
- **Gate 2 data/messaging agent (Sonnet):** owned `cacheMessagingStoragePrimitives.ts` and `infraModelsData.ts`.
- **Independent reviewer (Sonnet):** read-only review of the integrated diff.

The agent count was kept lean per the standing usage preference.

## 12. Independent review
No critical or high findings.
- **Medium, fixed:** segmented rails overshot on segments shorter than one dash; twin rails collapsed on vertical risers. Fixes: clamp, whole-tube short segments, a single full pipe on risers, and one junction knuckle covering both lanes. Covered by the new unit tests.
- **Low, no change:** one tracked detail material per primitive (shared program); redundant cast in `dispose`. The reviewer confirmed:
  - scene-scoped asset caches, so there is no cross-scene leak
  - shader anchors and per-material uniforms
  - cache keys include dimensions and accent
  - part ids and ports identical to HEAD
  - simulation untouched

## 13. Changed files
- **New:**
  - `src/engine/geometry/infrastructureKit.ts`
  - `src/engine/primitives/catalog/infraModels.ts`
  - `src/engine/primitives/catalog/infraModelsNetwork.ts`
  - `src/engine/primitives/catalog/infraModelsData.ts`
  - `tests/unit/phase16InfraKit.test.ts`
  - `docs/phases/visual-screenshots/phase16/*`
- **Edited:**
  - `src/engine/primitives/primitiveBuilder.ts` (createDetailPart, status binding)
  - `src/engine/primitives/geometryFactory.ts` (detail cache)
  - the three catalog files
  - `src/engine/primitives/connectivity.ts` (rail styles, conduit colours)
  - `src/engine/viewport/viewportController.ts` (`getDrawBreakdown`)
  - `tests/unit/phaseCPolish.test.ts`
  - the three VISUAL_* docs and this report

## 14. Limitations (acceptance criteria not fully met)
1. **No external asset adopted (criterion 5).** None suitable and permissively licensed was found in the bounded search. Its coverage was partial: the tail of Poly Haven's full list and later Kenney pages were not read.
2. **Generated HLD (studio preview) draw calls were not measured separately.** It builds from the same primitive catalog, so it inherits the per-primitive reduction, and the Phase 8 preview e2e passes.
3. **Materials:** improved toon, not PBR. There is no contact-shadow, AO or bloom pass (rejected on evidence and budget, not attempted at full scale).
4. **Some silhouettes are similar.** Several network and compute primitives share the rack-cabinet frame, so they are told apart by front detail and accent rather than by outline. The DB drums, client desk, broker lanes and queue trough have distinct silhouettes.
5. **Failure LEDs were verified by unit test, not clearly in a screenshot.** The "Kill User Service" window is short, and the lesson dims non-focused nodes.
6. **Traffic:** no new packet behaviours (retries, timeouts and recovery use the existing packet colours and states). Only conduit presentation changed.

## Git
Branch `feature/phase-11`. Nothing committed, pushed, stashed or reset. The working tree has the edits listed above, plus untracked new files and screenshots.
