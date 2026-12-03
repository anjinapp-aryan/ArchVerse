# ArchVerse Phase 10 — 3D Infrastructure Modeling Guidelines

**Author:** Agent 3 — Infrastructure Modeling Specialist  
**Scope:** `src/engine/primitives/primitiveBuilder.ts`, `src/engine/primitives/catalog/*.ts`, `src/engine/primitives/geometryFactory.ts`, `src/engine/materials/inkMaterials.ts`  
**Core Mandate:** *Zero closed gray boxes.* Every one of the 15 canonical infrastructure primitives must be unmistakably recognizable by silhouette and visible internal mechanics in the default (non-X-Ray) isometric view.

---

## 1. Visual Recognition & Silhouette Principles

1. **Legibility Without X-Ray or Labels:**
   - Outer housings for `hasInternalAssembly: true` primitives must **never** wrap internal parts in opaque solid rectangular boxes.
   - Use **open-bay structural cages** (`assembleOpenBayEnclosure`), **open-ribbed cylindrical shrouds** (`CacheNode`), **stepped octagonal frames** (`DNSResolver`, `ServiceDiscovery`), **windowed front/rear portal bezels** (`APIGateway`, `LoadBalancer`), **open-top conveyor troughs** (`QueueNode`), or **low-profile radial cradles** (`ShardRing`) so core components read immediately.
2. **Tier-Specific Silhouette Grammar:**
   - **Entry & Edge (`entryPrimitives.ts`):** Angled workstations + tablet dock (`ClientCluster`), stepped octagonal tower + parabolic dish (`DNSResolver`), open hexagonal kiosk + radial antenna fins (`CDNEdge`), rounded twin-portal perimeter gatehouse (`APIGateway`).
   - **Traffic & Compute (`trafficAndComputePrimitives.ts`):** L7 rack with Y-split Pool A/B manifold (`LoadBalancer`), 3-column Raft quorum tower + amber heartbeat ring (`ServiceDiscovery`), 4-blade vertical compute pod (`ServiceNode`), 6-core wide worker rack with front job tray (`WorkerPool`).
   - **Cache, Messaging & Storage (`cacheMessagingStoragePrimitives.ts`):** Open-ribbed RAM drum + copper key rail (`CacheNode`), 3-drum gantry + copper replication bridge (`CacheCluster`), topic manifold + 3 commit-log lanes with cursors (`MessageBroker`), open FIFO trough with 5 staggered slots (`QueueNode`), 3-disc stacked WAL platters + B-Tree & parser caps (`DatabaseNode`), 4-shard radial ring + central copper torus (`ShardRing`), asymmetric 1-primary + 2-secondary assembly + emerald sync bridge (`ReplicaSet`).

---

## 2. Procedural Geometry Factory Rules (`geometryFactory.ts`)

All primitive meshes **must** be sourced from `PrimitiveAssetCache` (`ctx.assets`) so identical primitives share cached `BufferGeometry` and `EdgesGeometry` instances (`assets.getGeometryCacheKeyCount()` must not grow when instantiating a second primitive of the same type).

| Helper Method | Architectural Usage | Key Guardrails |
| --- | --- | --- |
| `assets.getBeveledBoxGeometry(w, h, d, bevelSize, bevelSegments)` | Chassis decks, stanchions, compute blades, manifolds, partition lanes, FIFO message blocks | Use `bevelSize = 0.014..0.025`, `bevelSegments = 1..2` for clean silhouette catches without excess vertices. |
| `assets.getChamferedCylinderGeometry(rt, rb, h, radialSegments, chamfer)` | Storage platters, cache drums, worker cores, shard cylinders, port flanges | Built via `LatheGeometry` + `toCreasedNormals(32°)`; `EdgesGeometry(30°)` cleanly accents top/bottom chamfer rims. |
| `assets.getLatheGeometry(points, segments, cacheKey)` | Parabolic radar dishes (`DNSResolver`) and stepped quorum spires (`ServiceDiscovery`) | Keep `r >= 0.001`, avoid duplicate adjacent points, and include quantized dimensions in `cacheKey` (e.g., `` `dns-dish:${w.toFixed(2)}:${bodyH.toFixed(2)}` ``). |
| `assets.getSweptProfileGeometry(profile, path, closed, cacheKey, options)` | Closed octagonal guard rails (`ShardRing`) and perimeter moldings | Close cross-section profiles by repeating the first `[offset, height]` point at the end; include dimensions in `cacheKey`. |
| `assets.getRoundedFrameGeometry(w, h, d, thickness)` | Upright front/rear rack bezels (`APIGateway`, `LoadBalancer`) and horizontal open-top gantry frames (`assembleOpenBayEnclosure`) | Centered in XY; rotate `rotation.x = Math.PI * 0.5` when used as a horizontal top bezel frame. |

**Batching Repeated Sub-Parts:** Use `ctx.createInstancedPart(geometry, material, transforms, options)` for arrays of 2+ identical elements (blade fins, worker cores, shard cylinders, FIFO slots, LED pips, heatsink caps) so mesh and edge draw calls remain compact.

---

## 3. Material Palette, Outlines & Brightness Floor (`inkMaterials.ts`)

- **Toon + Ink Linework:** All solid parts use `assets.getToonMaterial(palette)` (`MeshToonMaterial` with 3-step ramp `[150, 205, 255]`) paired with `EdgesGeometry(30°)` in `#161b26` (`INK_HEX`) and view-space inverted-hull silhouettes (`outlineMaterial`, `1.35px`).
- **Brightness Floor (`#8f98a7`):** Never use opaque solid colors darker than `darkTrim` (`#8f98a7`) on `#f8f9fb` drafting paper; darker fills collapse into black blobs under `#161b26` ink edges.
- **Role-Consistent Palette Assignments:**
  - `chassis`, `alloy`, `brushedAlloy`, `ceramicTrim`: Structural housings, decks, heatsink caps, lookup discs.
  - `slate`, `anodizedSlate`, `darkTrim`: Base sleds, recessed spindles, dock pedestals, structural frames.
  - `copper`, `copperBus`: Uplink manifolds, WAL storage platters, replication bridges, partition offset cursors, guide rails, output ports.
  - `accentBlue`: Routing matrices, compute blades, shard cylinders, TTL cache cores, input ports.
  - `accentEmerald`: Memory drums, worker cores, health probes, auth plates, replication sync bridges, bidirectional ports.
  - `accentAmber`: Topic manifolds, heartbeat rings, rate-limit plates, FIFO message slots.
  - `panelGlass` (`opacity: 0.28`): Recessed inspection window panes (never marked `isShell: true`).
  - `ledActive` / `ledStandby` / `accentRed`: Status pips and simulation-reactive utilization bars.
- **No Additive Blending:** All viewport overlays and status indicators use standard `NormalBlending` so graphics never vanish against `#f8f9fb` paper.

---

## 4. X-Ray Shells, Raycast Picking & Simulation Reactivity

1. **Per-Primitive `shellMaterial` Isolation:**
   - Every `hasInternalAssembly: true` primitive **must** register at least one `isShell: true` mesh using `ctx.shellMaterial` via `ctx.createOutlinedPart(..., shellMaterial, { isShell: true })`.
   - `shellMaterial` starts opaque (`opacity: 1`, `transparent: false`, `depthWrite: true`) and is cloned per primitive so `XrayController` toggling never bleeds across sibling primitives.
2. **Translucent Inspection Windows (`panelGlass`):**
   - Because `panelGlass` uses `opacity: 0.28 < XRAY_OPACITY_THRESHOLD (0.3)` in `InteractionPicker` (`src/engine/viewport/interactionPicker.ts`), clicks pass through glass panes directly onto internal parts even when X-Ray is off.
   - Keep `panelGlass` inside `role: "casing"` groups without `isShell: true` so `XrayController` leaves its translucency intact.
3. **Simulation-Reactive Status Feedback (`primitiveBuilder.ts`):**
   - `health-indicator-beacon` updates via `assets.getHealthMaterial(binding.health)`.
   - `utilization-meter-bar` sits atop the beacon (`COPLANAR_SEPARATION_EPSILON * 2`) and deterministically updates `scale.x` (`0.18..1.0`) and shared material (`ledActive` / `ledStandby` / `accentRed`) in `applySimulationBinding(binding)` with zero allocations and zero bounding-box expansion.
4. **Canonical `partId` & `portId` Stability:**
   - All `partId`s registered via `ctx.registerPart(...)` are referenced by `src/engine/lessons/componentLearningGuide.ts` and `ExplodeController`. Never rename or remove existing `partId`s or `portId`s when refining 3D geometry.

---

## 5. Grounding, Footprint & Geometry Audit Checklist

Before merging any primitive change, verify all invariants enforced by `tests/helpers/geometryAudit.ts`, `tests/unit/primitivesCatalog.test.ts`, `tests/unit/primitiveControllers.test.ts`, `tests/unit/phase4ConnectivityAndAudit.test.ts`, and `tests/unit/phase4Performance.test.ts`:

- **Grounding:** Every mesh and root bounding box satisfies `minY >= 0` (body parts start at `bodyBaseY = PRIMITIVE_PAD_HEIGHT + COPLANAR_SEPARATION_EPSILON = 0.042`).
- **Footprint Containment:** Keep all solid geometry within `[dimensions.width, dimensions.depth]` so adjacent nodes never overlap (`padWidth = dimensions.width + 0.24`).
- **Coplanar Separation:** Separate stacked flush faces by at least `COPLANAR_SEPARATION_EPSILON` (`0.002`) to eliminate z-fighting.
- **Clean Topology:** Zero degenerate triangles (`cross.length() > 1e-9`), zero non-finite vertices, and zero zero-length normals (`> 1e-6`).
- **Budget:** Keep `totalPrimitiveRenderables` and build/reload times well within `phase4Performance.test.ts` budgets (`buildMs < 5000`, `explodeCycleMs < 2000`, `xrayCycleMs < 2000`, `reloadCycleMs < 5000`) with zero `ResourceManager` leaks on `disposeScope("scene")`.
