import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { getLldBlueprint } from "@/engine/lld/lldCatalog";
import { createLldSceneDefinition } from "@/engine/lld/visual";
import {
  resolveLldAccentHex,
  resolveLldAccentPalette,
} from "@/engine/lld/visual/lldRoleAccents";
import { extractCanvasMetrics } from "@/engine/simulation/canvasMetrics";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import {
  CANVAS_METRICS_STRIP,
  canvasMetricsReservedRects,
  layoutNodeBadges,
} from "@/engine/viewport/nodeBadgeLayout";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";

describe("Phase C live canvas metrics", () => {
  it("derives four deterministic tiles from the simulation frame", () => {
    const frame = selectSceneSimulationFrame(
      "lesson-request-journey",
      12_000,
      "nominal"
    );
    const tiles = extractCanvasMetrics(frame);
    expect(tiles.map((t) => t.key)).toEqual(["p95", "cache-hit", "queue", "db-load"]);
    expect(extractCanvasMetrics(frame)).toEqual(tiles);
    const p95 = tiles.find((t) => t.key === "p95")!;
    expect(p95.unit).toBe("ms");
    expect(Number(p95.value)).toBeGreaterThan(0);
    const cache = tiles.find((t) => t.key === "cache-hit")!;
    expect(Number(cache.value)).toBeGreaterThanOrEqual(0);
    expect(Number(cache.value)).toBeLessThanOrEqual(100);
    for (const tile of tiles) {
      expect(tile.description.length).toBeGreaterThan(0);
    }
  });

  it("updates as the timeline progresses and reports idle before traffic", () => {
    const early = extractCanvasMetrics(
      selectSceneSimulationFrame("lesson-request-journey", 0, "nominal")
    );
    const late = extractCanvasMetrics(
      selectSceneSimulationFrame("lesson-request-journey", 20_000, "nominal")
    );
    expect(early.find((t) => t.key === "p95")!.tone).toBe("idle");
    expect(late).not.toEqual(early);
  });

  it("surfaces database stress in the slow-database scenario", () => {
    const nominal = extractCanvasMetrics(
      selectSceneSimulationFrame("lesson-request-journey", 14_000, "nominal")
    );
    const slow = extractCanvasMetrics(
      selectSceneSimulationFrame("lesson-request-journey", 14_000, "slow-database"),
      selectSceneSimulationFrame("lesson-request-journey", 14_000, "nominal")
    );
    const p95 = (tiles: typeof nominal) => tiles.find((t) => t.key === "p95")!;
    expect(Number(p95(slow).value)).toBeGreaterThan(Number(p95(nominal).value));
    // Nominal is judged against itself; the slow run reads as degraded.
    expect(p95(nominal).tone).toBe("ok");
    expect(p95(slow).tone).not.toBe("ok");
  });
});

describe("Phase C badge layout keeps clear of the metrics strip", () => {
  it("reserves the strip only on canvases wide enough to show it", () => {
    expect(canvasMetricsReservedRects(CANVAS_METRICS_STRIP.minCanvasWidth - 1)).toEqual([]);
    expect(canvasMetricsReservedRects(1224)).toEqual([CANVAS_METRICS_STRIP.reserve]);
  });

  it("pushes a badge that lands inside a reserved rect below it", () => {
    const camera = new THREE.PerspectiveCamera(42, 1224 / 802, 0.1, 500);
    camera.position.set(10, 10, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const anchors = [
      { id: "n", number: 1, label: "Node", worldPosition: [0, 0, 0] as const },
    ];
    const [free] = layoutNodeBadges(anchors, camera, 1224, 802);
    const rect = {
      x: free!.labelX - 80,
      y: free!.labelY - 40,
      width: 160,
      height: 80,
    };
    const [pushed] = layoutNodeBadges(anchors, camera, 1224, 802, {
      reservedRects: [rect],
    });
    expect(pushed!.labelY - 12).toBeGreaterThanOrEqual(rect.y + rect.height);
    expect(pushed!.labelX).toBeCloseTo(free!.labelX, 5);
  });
});

describe("Phase C LLD role accents", () => {
  const blueprint = getLldBlueprint("lld-microservice")!;

  it("gives the ten Microservice Internals roles distinct accents", () => {
    expect(blueprint).toBeDefined();
    const palettes = blueprint.internalComponents.map((c) =>
      resolveLldAccentPalette(c)
    );
    expect(blueprint.internalComponents.length).toBe(10);
    expect(new Set(palettes).size).toBe(10);
    const hexes = blueprint.internalComponents.map((c) => resolveLldAccentHex(c));
    for (const hex of hexes) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("applies accents to the existing fin meshes and badge dots", () => {
    const resources = new ResourceManager();
    const manager = new SceneManager(resources);
    const instance = manager.loadScene(createLldSceneDefinition(blueprint), "desktop");
    let renderables = 0;
    // Phase 16: ServiceNodes render as server racks whose accent pieces (rack
    // ears, header strip) are baked into the kit's vertex colours.
    const accentHexes = new Set(
      blueprint.internalComponents.map((c) => resolveLldAccentHex(c).replace("#", "").toLowerCase())
    );
    const shownAccents = new Set<string>();
    const tmp = new THREE.Color();
    instance.root.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.LineSegments ||
        obj instanceof THREE.InstancedMesh
      ) {
        renderables++;
      }
      if (obj instanceof THREE.Mesh && obj.name === "worker-thread-bars-detail") {
        const color = obj.geometry.getAttribute("color");
        for (let i = 0; i < color.count; i += 3) {
          const hex = tmp.setRGB(color.getX(i), color.getY(i), color.getZ(i)).getHexString();
          if (accentHexes.has(hex)) shownAccents.add(hex);
        }
      }
    });
    // Every ServiceNode-backed component shows its own role accent.
    expect(shownAccents.size).toBeGreaterThanOrEqual(8);
    const annotations = instance.annotations;
    expect(annotations.every((a) => typeof a.accentColor === "string")).toBe(true);
    expect(renderables).toBeGreaterThan(0);
    manager.dispose?.();
    resources.disposeAll?.();
  });
});

describe("Phase C Server Rack phase copy", () => {
  it("has no placeholder text left in the shell phases", () => {
    for (const phase of SHELL_BLUEPRINT_PLACEHOLDER.phases) {
      expect(phase.summary).not.toMatch(/shell slot/i);
      expect(phase.summary.length).toBeGreaterThan(80);
    }
  });
});
