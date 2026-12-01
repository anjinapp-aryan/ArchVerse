import { beforeEach, describe, expect, it } from "vitest";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { REQUEST_JOURNEY_LESSON } from "@/engine/lessons";
import { ConnectionValidationError } from "@/engine/primitives/connectivity";
import type { ExplodeController } from "@/engine/primitives/explodeController";
import type { XrayController } from "@/engine/primitives/xrayController";
import {
  REQUEST_JOURNEY_CONNECTIONS,
  REQUEST_JOURNEY_PRIMITIVES,
  REQUEST_JOURNEY_SCENE,
  REQUEST_JOURNEY_SCENARIOS,
  REQUEST_JOURNEY_SIM_CONFIG,
} from "@/engine/scenes/requestJourneyScene";
import {
  createSeededRng,
  createSimulationEngine,
} from "@/engine/simulation";
import {
  SimulationVisualOverlay,
  buildConduitRoutesMap,
} from "@/engine/viewport/simulationAdapter";
import { ViewportController } from "@/engine/viewport/viewportController";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";
import {
  auditMeshGeometry,
  auditPrimitiveFootprints,
} from "../helpers/geometryAudit";

function buildSweepTimestamps(): readonly number[] {
  const timestamps: number[] = [];
  const stepMs = REQUEST_JOURNEY_SIM_CONFIG.tickResolutionMs; // 50ms -> 480 steps
  for (let i = 1; i <= 480; i++) {
    timestamps.push(i * stepMs);
  }

  const rng = createSeededRng(20261205);
  for (let i = 0; i < 240; i++) {
    timestamps.push(rng.nextInt(0, REQUEST_JOURNEY_SIM_CONFIG.durationMs));
  }

  return timestamps;
}

describe("ArchVerse Phase 5 Request Journey Scene Audit & Performance Benchmarks", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeSceneId: "demo-server-rack",
      activeDomain: SHELL_BLUEPRINT_PLACEHOLDER.domain,
      viewMode: SHELL_BLUEPRINT_PLACEHOLDER.mode,
      isPlaying: false,
      currentTimeMs: 0,
      durationMs: SHELL_BLUEPRINT_PLACEHOLDER.durationMs,
      playbackSpeed: 1,
      cameraPreset: "isometric",
      selectedTarget: null,
      explodedView: false,
      explodeProgress: 0,
      xrayMode: false,
      scopedXrayPrimitiveId: null,
      primitiveExplodeOverrides: {},
      inspectionCatalog: null,
    });
  });

  it("loads REQUEST_JOURNEY_SCENE with 14 primitives, 19 connections, 9 annotations, zero ConnectionValidationError, and clean geometry & footprint audits", () => {
    const resources = new ResourceManager();
    const sceneManager = new SceneManager(resources);

    let loadError: unknown = null;
    let instance!: ReturnType<SceneManager["loadScene"]>;
    const buildStart = performance.now();
    try {
      instance = sceneManager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
    } catch (err) {
      loadError = err;
    }
    const buildMs = Number((performance.now() - buildStart).toFixed(2));

    expect(loadError).toBeNull();
    expect(loadError instanceof ConnectionValidationError).toBe(false);
    expect(instance.id).toBe("lesson-request-journey");
    expect(instance.primitives).toHaveLength(14);
    expect(instance.primitives).toHaveLength(REQUEST_JOURNEY_PRIMITIVES.length);
    expect(instance.connections).toHaveLength(19);
    expect(instance.connections).toHaveLength(REQUEST_JOURNEY_CONNECTIONS.length);
    expect(instance.annotations).toHaveLength(9);

    // Audit every THREE.Mesh in REQUEST_JOURNEY_SCENE for NaN/Infinity, zero normals, degenerate triangles, and y >= 0 grounding
    const geometryAudit = auditMeshGeometry(instance.root);
    expect(geometryAudit.issues).toEqual([]);
    expect(geometryAudit.passed).toBe(true);
    expect(geometryAudit.nonFiniteVertices).toBe(0);
    expect(geometryAudit.nonFiniteNormals).toBe(0);
    expect(geometryAudit.emptyPositionMeshes).toBe(0);
    expect(geometryAudit.degenerateTriangles).toBe(0);
    expect(geometryAudit.zeroLengthNormals).toBe(0);
    expect(geometryAudit.grounded).toBe(true);
    expect(geometryAudit.minY).toBeGreaterThanOrEqual(-0.01);

    // Audit pairwise XZ footprints for zero overlap
    const footprintAudit = auditPrimitiveFootprints(instance.primitives!);
    expect(footprintAudit.overlaps).toEqual([]);
    expect(footprintAudit.ok).toBe(true);

    // Verify ClientCluster has no internal assembly while DatabaseNode / LoadBalancer / MessageBroker do
    const clientPrim = instance.primitives!.find(
      (p) => p.id === "client-cluster"
    )!;
    const dbPrim = instance.primitives!.find((p) => p.id === "database-node")!;
    expect(clientPrim.hasInternalAssembly).toBe(false);
    expect(dbPrim.hasInternalAssembly).toBe(true);

    // Verify overlay binding maps every active packet without throwing
    const routesMap = buildConduitRoutesMap(instance.connections!);
    const nodePositions = instance.root.userData.nodePositions as Record<
      string,
      readonly [number, number, number]
    >;
    const overlay = new SimulationVisualOverlay(resources, routesMap, {
      nodePositions,
      connections: instance.connections!,
      primitives: instance.primitives!,
      enableNodeBeacons: false,
    });
    const simEngine = createSimulationEngine();
    const sampleFrame = simEngine.evaluateAt(
      15_200,
      REQUEST_JOURNEY_SCENARIOS.nominal,
      REQUEST_JOURNEY_SIM_CONFIG
    );
    expect(overlay.applySimulationFrame(sampleFrame)).toBe(true);
    expect(overlay.getActivePacketCount()).toBeGreaterThan(0);

    overlay.dispose();
    sceneManager.dispose();
    expect(resources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });
    expect(buildMs).toBeLessThan(5_000);
  });

  it(
    "benchmarks simulation sweeps, 50x explode/X-Ray/selection + setLessonHighlights cycles, and 10x reload/dispose cycles with zero leaks",
    { timeout: 30_000 },
    () => {
    // 1. Simulation warm/cold sweep across nominal & traffic-spike
    const timestamps = buildSweepTimestamps();
    expect(timestamps).toHaveLength(720);

    const simSweeps: Array<{
      scenarioId: "nominal" | "traffic-spike";
      evalCount: number;
      uncachedMs: number;
      cachedMs: number;
      avgPerEvalMs: number;
      cacheHits: number;
      cacheMisses: number;
    }> = [];

    for (const scenarioId of ["nominal", "traffic-spike"] as const) {
      const scenario = REQUEST_JOURNEY_SCENARIOS[scenarioId];
      const coldEngine = createSimulationEngine();
      const warmEngine = createSimulationEngine();

      const coldStart = performance.now();
      let sink = 0;
      for (const t of timestamps) {
        const frame = coldEngine.evaluateUncachedAt(
          t,
          scenario,
          REQUEST_JOURNEY_SIM_CONFIG
        );
        sink += frame.networkMetrics.requestCount;
      }
      const uncachedMs = Number((performance.now() - coldStart).toFixed(2));

      const warmStart = performance.now();
      for (const t of timestamps) {
        const frame = warmEngine.evaluateAt(
          t,
          scenario,
          REQUEST_JOURNEY_SIM_CONFIG
        );
        sink += frame.networkMetrics.requestCount;
      }
      const cachedMs = Number((performance.now() - warmStart).toFixed(2));

      if (sink < 0) {
        throw new Error("Unreachable");
      }

      const stats = warmEngine.getCacheStats();
      const avgPerEvalMs = Number((cachedMs / timestamps.length).toFixed(4));
      simSweeps.push({
        scenarioId,
        evalCount: timestamps.length,
        uncachedMs,
        cachedMs,
        avgPerEvalMs,
        cacheHits: stats.hits,
        cacheMisses: stats.misses,
      });

      expect(stats.hits).toBeGreaterThan(0);
      expect(cachedMs).toBeLessThan(uncachedMs);
      expect(avgPerEvalMs).toBeLessThan(15);
    }

    // 2. Scene build + 50x explode / X-Ray / selection + setLessonHighlights cycles via ViewportController
    const controller = new ViewportController({ initialQualityTier: "desktop" });
    const buildStart = performance.now();
    const instance = controller.loadScene(REQUEST_JOURNEY_SCENE);
    const buildMs = Number((performance.now() - buildStart).toFixed(2));

    const primitives = instance.primitives!;
    const explodeCtrl = instance.root.userData
      .explodeController as ExplodeController;
    const xrayCtrl = instance.root.userData.xrayController as XrayController;

    const restSnapshot = primitives.map((p) =>
      p.internalParts.map((part) => part.object.position.clone())
    );
    const allSteps = REQUEST_JOURNEY_LESSON.chapters.flatMap((c) => c.steps);

    const interactionStart = performance.now();
    for (let i = 0; i < 50; i++) {
      const step = allSteps[i % allSteps.length]!;
      const prim = primitives[i % primitives.length]!;

      // Explode cycle
      explodeCtrl.setExplodeProgress(0.5);
      explodeCtrl.setExplodeProgress(1);
      explodeCtrl.setExplodeProgress(0);

      // X-Ray global & scoped cycle
      xrayCtrl.setXrayEnabled(true);
      xrayCtrl.setXrayEnabled(true, prim.id);
      xrayCtrl.setXrayEnabled(false);

      // Selection + setLessonHighlights cycle
      useWorkspaceStore.getState().setSelectedTarget({
        kind: "primitive",
        id: prim.id,
      });
      controller.setLessonHighlights(
        step.highlightComponentIds,
        step.highlightConnectionIds
      );
      controller.setLessonHighlights([], []);
      useWorkspaceStore.getState().setSelectedTarget(null);
    }
    const cycle50Ms = Number((performance.now() - interactionStart).toFixed(2));

    // Confirm exact rest positions and clean neutral state after 50 cycles
    for (let pIdx = 0; pIdx < primitives.length; pIdx++) {
      const p = primitives[pIdx]!;
      for (let partIdx = 0; partIdx < p.internalParts.length; partIdx++) {
        const part = p.internalParts[partIdx]!;
        const rest = restSnapshot[pIdx]![partIdx]!;
        expect(part.object.position.distanceTo(rest)).toBeLessThan(1e-6);
      }
    }
    expect(xrayCtrl.isXrayEnabled()).toBe(false);
    expect(useWorkspaceStore.getState().selectedTarget).toBeNull();

    controller.destroy();
    expect(controller.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });

    // 3. 10x SceneManager reload/dispose cycles verifying zero tracked scene leaks
    const reloadResources = new ResourceManager();
    const sceneManager = new SceneManager(reloadResources);

    sceneManager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
    sceneManager.unloadScene();
    const baselineEngineCount = reloadResources.getTrackedCounts().engine;
    expect(reloadResources.getTrackedCounts().scene).toBe(0);

    const reloadStart = performance.now();
    for (let i = 0; i < 10; i++) {
      const reloaded = sceneManager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
      expect(reloaded.primitives).toHaveLength(14);
      expect(reloaded.connections).toHaveLength(19);
      expect(reloaded.annotations).toHaveLength(9);
      sceneManager.unloadScene();
      const counts = reloadResources.getTrackedCounts();
      expect(counts.scene).toBe(0);
      expect(counts.engine).toBe(baselineEngineCount);
    }
    const reload10Ms = Number((performance.now() - reloadStart).toFixed(2));

    sceneManager.dispose();
    expect(reloadResources.getTrackedCounts()).toEqual({ engine: 0, scene: 0 });

    const benchmarkTelemetry = {
      sceneId: REQUEST_JOURNEY_SCENE.id,
      primitivesCount: 14,
      connectionsCount: 19,
      annotationsCount: 9,
      buildMs,
      cycle50Ms,
      reload10Ms,
      simSweeps,
    };

    console.log(
      "[ArchVerse Phase 5 Benchmark]",
      JSON.stringify(benchmarkTelemetry)
    );

    expect(buildMs).toBeLessThan(5_000);
    expect(cycle50Ms).toBeLessThan(3_000);
    expect(reload10Ms).toBeLessThan(5_000);
  });
});
