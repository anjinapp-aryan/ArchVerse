# Visual Reuse Audit (Phase 15 refresh)

Research date 2026-12-18. One Sonnet research agent ran `gh api` / page reads; licenses below were read from the LICENSE file, the GitHub license API, or the license page, as noted. Findings are the agent's report; the lead re-checked only the items marked "lead".

| Candidate | Capability | Verified license | Maintenance | Compatibility | Decision |
|---|---|---|---|---|---|
| mrdoob/three.js `examples/jsm/utils/BufferGeometryUtils` (r187) | `mergeGeometries` | MIT (LICENSE) | pushed 2026-12-18 | already a dependency, exact version | **REUSE** (integrated: `componentPads.ts` merges all pads into one draw call) |
| three.js `UnrealBloomPass` / `OutlinePass` / `EffectComposer` | bloom, outline | MIT | same | works, but needs an alpha-preserving render target; ArchVerse draws on a transparent canvas | **REJECT for now** (risk to transparent canvas, extra full-screen passes vs. the draw-call/frame budget; selective glow achieved with SDF halos instead) |
| three.js `RoomEnvironment` | PBR env map | MIT | same | scene uses toon/ink ramps, env map would not change them | **REJECT** (no visible effect on current materials) |
| pmndrs/postprocessing 6.39.6 | selective bloom, SMAA | Zlib (LICENSE.md) | pushed 2026-12-18 | peer `three >=0.168 <0.188` OK | **REJECT** (new dependency; same alpha-canvas concern) |
| pmndrs/drei-vanilla 1.25.0 | vanilla helpers | MIT | pushed 2026-02-20 | peer `three >=0.137` | **REJECT** (nothing needed that three core lacks) |
| xyflow/xyflow (`@xyflow/react`) | Workbench canvas, edge examples | MIT | pushed 2026-12-17 | already a dependency | **REUSE** (unchanged; dark controls/minimap CSS from phase 1 visual work) |
| synergycodes/overflow-ui | node/edge UI patterns | MIT (API) | pushed 2026-08-12, no releases | not read in depth | **REJECT** (not evaluated beyond license; no code taken) |
| Inria-NERV/vizaj | brain connectome viz | BSD-3-Clause | 2026-06 | pinned three ^0.165, an app not a library | **REJECT** |
| splunk-3D-graph-network-topology-viz 1.4.3 | force-directed 3D graph | Apache-2.0 (package LICENSE; GitHub API shows none) | 2026-11 | Splunk-coupled | **REJECT** (idea source only) |
| whit3rabbit/reactflow-sidebar-template | template | **no license** | 2026-03 | n/a | **REJECT** |
| cherninlab/react-flow-visualizer | demo | MIT | stale 2025-02, 2 stars | n/a | **REJECT** |
| Server-rack GLB repos found by search (`go-laoji/3d-datacenter`, `thingraph/server-room`, `edda-labs/voxel-rack`) | models | **no license in GitHub metadata, none read** | n/a | n/a | **REJECT** |
| Poly Haven / ambientCG | CC0 textures, HDRIs, models | CC0 (license pages read) | n/a | no rack model located (not searched asset-by-asset) | **NOT USED**; no asset shipped |

## Actual reuse
- `mergeGeometries` from three's own addons (MIT, existing dependency).
- Existing React Flow, Tailwind v4 and Three.js 0.187.0 (unchanged).
- No new npm dependencies. No third-party assets, models, textures or shaders were copied. Attribution: none required.

## Gaps built in-house (no suitable verified source)
Component pad SDF shader, 2D category glyphs (hand-drawn SVG paths), packet and edge glow (SVG filters; 3D packets already instanced by `simulationAdapter`).

## Not done
No GLB server/database models, no bloom/postprocessing, no HDRI. The agent did not search Poly Haven or ambientCG for specific models.


## Phase 16 refresh (2026-12-18)

A bounded asset search (one Sonnet research agent, about 13 tool calls) looked for server-rack, data-center and network-equipment models.

| Source | What was checked | License | Result |
|---|---|---|---|
| Poly Haven models | API `c=electronics` list (33 assets) and the first part of the full model list | CC0 (license page read) | No server, rack, router or switch model. The closest assets (`power_box_01`, ~21k polygons, 8K textures; `exterior_aircon_unit`) do not read as IT gear and exceed the draw-call and texture budget. **Not used.** |
| Poly Haven HDRIs `studio_small_09`, `brown_photostudio_02` | file sizes at 1k (~1.6 MB .hdr) | CC0 | Bright photo studios. Toon materials ignore the environment, so they would cost a 1.6 MB download for no visible gain. **Not used.** |
| ambientCG | 3D-model list (food items only); material catalogue | CC0 (agent's knowledge; license page not fetched) | No equipment models. PBR metal textures not needed for flat-tinted toon parts. **Not used.** |
| Kenney, Quaternius | first search page only | CC0 | No confirmed server model. **Not used.** |
| Sketchfab / OpenGameArt racks (e.g. opengameart.org/node/158938) | listing pages | CC-BY / CC-BY-SA 4.0 | Attribution or share-alike obligations, OBJ only, high polygon counts. **Rejected.** |
| three.js `RoomEnvironment` (MIT, bundled) | used only in a throw-away PBR material study build | MIT | The PBR variant was not adopted (see decisions). **Not shipped.** |
| three.js `BufferGeometryUtils.mergeGeometries` | already a dependency | MIT | **Reused**: the infrastructure kit and the conduit builder merge all pieces with it. |

Decision: procedural geometry. No asset met the license, polygon, texture and draw-call constraints, and per-semantic tinting is free with vertex colours. No third-party model, texture or shader was copied, and no new dependency was added. Attribution: none required.
