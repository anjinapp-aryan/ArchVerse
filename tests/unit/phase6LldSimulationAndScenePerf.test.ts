import { describe, expect, it } from "vitest";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { LLD_BLUEPRINT_CATALOGUE } from "@/engine/lld/lldCatalog";
import {
  compareLldProjections,
  projectLldSimulation,
} from "@/engine/lld/simulation";
import {
  createLldSceneDefinition,
  getLldSceneId,
} from "@/engine/lld/visual";
import { REQUEST_JOURNEY_SCENE } from "@/engine/scenes/requestJourneyScene";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import { auditMeshGeometry } from "../helpers/geometryAudit";

const ALL_SCENARIOS: readonly ScenarioPresetId[] = [
  "nominal",
  "slow-database",
  "node-crash",
  "traffic-spike",
  "cache-failure",
];

describe("ArchVerse Phase 6 LLD Simulation Projection, Scene Integrity & Lifecycle Benchmarks", () => {
  it("projects Phase 3 SimulationFrameState deterministically onto every LLD blueprint without fabricated metrics", () => {
    const timestamps = [0, 2_500, 5_500, 8_500, 12_500, 18_000, 23_500];

    for (const blueprint of LLD_BLUEPRINT_CATALOGUE) {
      const hldNodeId = blueprint.simulationMapping.hldNodeIds[0]!;
      for (const scenario of ALL_SCENARIOS) {
        const forward = timestamps.map((timeMs) =>
          projectLldSimulation({
            blueprint,
            frame: selectSceneSimulationFrame(
              "lesson-request-journey",
              timeMs,
              scenario
            ),
            hldNodeId,
          })
        );
        const backward = [...timestamps]
          .reverse()
          .map((timeMs) =>
            projectLldSimulation({
              blueprint,
              frame: selectSceneSimulationFrame(
                "lesson-request-journey",
                timeMs,
                scenario
              ),
              hldNodeId,
            })
          )
          .reverse();

        for (let i = 0; i < timestamps.length; i++) {
          expect(
            compareLldProjections(forward[i]!, backward[i]!),
            `Non-deterministic projection on ${blueprint.id} scenario=${scenario} t=${timestamps[i]}`
          ).toBe(true);

          const simFrame = selectSceneSimulationFrame(
            "lesson-request-journey",
            timestamps[i]!,
            scenario
          );
          const expectedNode = simFrame.nodes[hldNodeId];
          if (expectedNode) {
            expect(forward[i]!.simulatedMetricsAvailable).toBe(true);
            expect(forward[i]!.nodeMetrics?.queueDepth).toBe(
              expectedNode.metrics.queueDepth
            );
            expect(forward[i]!.nodeMetrics?.processingLatencyMs).toBe(
              expectedNode.metrics.processingLatencyMs
            );
          }
        }
      }
    }
  });

  it("builds valid 3D LLD scenes for all 8 blueprints and switches HLD <-> LLD 10x with zero GPU leaks", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);

    for (const blueprint of LLD_BLUEPRINT_CATALOGUE) {
      const def = createLldSceneDefinition(blueprint);
      expect(def.id).toBe(getLldSceneId(blueprint.id));

      const instance = sceneManager.loadScene(def, "desktop");
      expect(instance.primitives?.length).toBe(
        blueprint.internalComponents.length
      );
      expect(instance.connections?.length).toBe(
        blueprint.internalConnections.length
      );
      expect(instance.annotations.length).toBe(
        blueprint.internalComponents.length
      );
      expect(instance.cameraPresets.isometric).toBeDefined();

      // Verify all generated meshes contain valid finite bounding boxes & grounding
      const audit = auditMeshGeometry(instance.root);
      expect(audit.meshCount).toBeGreaterThan(0);
      expect(audit.passed).toBe(true);
      expect(audit.issues).toEqual([]);
    }

    // Repeated HLD <-> API Gateway LLD <-> Level 2 Router LLD <-> Database LLD cycles
    const gwDef = createLldSceneDefinition(
      LLD_BLUEPRINT_CATALOGUE.find((b) => b.id === "lld-api-gateway")!
    );
    const routerDef = createLldSceneDefinition(
      LLD_BLUEPRINT_CATALOGUE.find(
        (b) => b.id === "lld-request-router-internals"
      )!
    );
    const dbDef = createLldSceneDefinition(
      LLD_BLUEPRINT_CATALOGUE.find((b) => b.id === "lld-database")!
    );

    sceneManager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
    const startCounts = resources.getTrackedCounts();
    const t0 = performance.now();

    for (let i = 0; i < 10; i++) {
      sceneManager.loadScene(gwDef, "desktop");
      sceneManager.loadScene(routerDef, "desktop");
      sceneManager.loadScene(dbDef, "desktop");
      sceneManager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
    }

    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    const endCounts = resources.getTrackedCounts();

    console.info("[ArchVerse Phase 6 Lifecycle Benchmark]", {
      blueprintsCount: LLD_BLUEPRINT_CATALOGUE.length,
      cycles: 10,
      switchesPerCycle: 4,
      elapsedMs,
      startCounts,
      endCounts,
    });

    // Returning to HLD root must not leak scene-scoped GPU resources across cycles
    expect(endCounts.scene).toBe(startCounts.scene);

    sceneManager.unloadScene();
    sceneManager.dispose();
    const afterDispose = resources.getTrackedCounts();
    expect(afterDispose.scene).toBe(0);
    expect(afterDispose.engine).toBe(0);
  });
});
