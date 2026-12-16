import { describe, expect, it } from "vitest";
import {
  buildSchematicLayout,
  getSceneSchematicLayout,
  simulationFrameToSchematic,
} from "@/engine/schematic/schematicAdapter";
import { validateSchematicFrame } from "@/engine/schematic/schematicTypes";
import {
  DEFAULT_DEMO_TOPOLOGY_CONFIG,
  DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  REQUEST_JOURNEY_SIM_CONFIG,
  createSimulationEngine,
  type SimulationConfig,
} from "@/engine/simulation";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

const SCENES: ReadonlyArray<[string, SimulationConfig]> = [
  ["demo-server-rack", DEFAULT_DEMO_TOPOLOGY_CONFIG],
  ["demo-distributed-web-platform", DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG],
  ["lesson-request-journey", REQUEST_JOURNEY_SIM_CONFIG],
];
const PRESETS: readonly ScenarioPresetId[] = [
  "nominal",
  "slow-database",
  "node-crash",
  "traffic-spike",
  "cache-failure",
];
const TIMES = [0, 1_500, 4_000, 9_000, 15_000];

describe("phase 11 schematic adapter", () => {
  for (const [sceneId, config] of SCENES) {
    describe(sceneId, () => {
      const layout = getSceneSchematicLayout(sceneId)!;
      const engine = createSimulationEngine();

      it("has a layout with all coordinates in [0,1]", () => {
        expect(layout).toBeTruthy();
        expect(Object.keys(layout.nodes)).toHaveLength(config.nodes.length);
        for (const n of Object.values(layout.nodes)) {
          expect(n.x).toBeGreaterThanOrEqual(0);
          expect(n.x).toBeLessThanOrEqual(1);
          expect(n.y).toBeGreaterThanOrEqual(0);
          expect(n.y).toBeLessThanOrEqual(1);
        }
        expect(buildSchematicLayout(config)).toEqual(layout);
      });

      for (const preset of PRESETS) {
        it(`valid, deterministic and consistent for ${preset}`, () => {
          for (const t of TIMES) {
            const sim = engine.evaluateAt(t, preset, config);
            const a = simulationFrameToSchematic(sim, layout);
            const b = simulationFrameToSchematic(sim, layout);
            expect(b).toEqual(a);
            expect(() => validateSchematicFrame(a)).not.toThrow();

            const edgeIds = new Set(a.edges.map((e) => e.id));
            for (const p of a.packets) expect(edgeIds.has(p.edgeId)).toBe(true);

            const mappable = sim.packets.filter((p) =>
              edgeIds.has(p.connectionId)
            );
            expect(a.packets).toHaveLength(mappable.length);
            for (const n of a.nodes) {
              expect(n.health).toBe(sim.nodes[n.id]?.metrics.health);
            }
            expect(a.timeMs).toBe(sim.time.currentMs);
          }
        });
      }
    });
  }

  it("returns null for unknown scenes", () => {
    expect(getSceneSchematicLayout("nope")).toBeNull();
  });
});
