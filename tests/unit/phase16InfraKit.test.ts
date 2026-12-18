import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ResourceManager } from "@/engine/core/resourceManager";
import { PrimitiveAssetCache } from "@/engine/primitives/geometryFactory";
import { createPrimitive } from "@/engine/primitives/primitiveRegistry";
import {
  INFRA_STATUS_HEX,
  InfraKit,
} from "@/engine/geometry/infrastructureKit";
import type { PrimitiveSimulationBinding } from "@/engine/primitives/primitiveTypes";
import {
  buildFlowRailGeometry,
  flowRailStyleForPort,
} from "@/engine/primitives/connectivity";

function countDrawables(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    if (!o.visible) return;
    const r = o as THREE.Object3D & { isMesh?: boolean; isLine?: boolean };
    if (r.isMesh || r.isLine) n++;
  });
  return n;
}

function serviceNode(assets: PrimitiveAssetCache, resources: ResourceManager, id: string) {
  return createPrimitive(
    {
      id,
      type: "ServiceNode",
      displayName: id,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
    assets,
    resources,
    // Scenes batch port nubs into scene-wide instanced meshes.
    { omitPortMeshes: true }
  );
}

function binding(
  health: PrimitiveSimulationBinding["health"],
  utilization: number
): PrimitiveSimulationBinding {
  return {
    primitiveId: "svc",
    simulationNodeId: "svc",
    health,
    activeCount: utilization > 0 ? 3 : 0,
    queueDepth: 0,
    maxQueueCapacity: 10,
    utilization,
    processingLatencyMs: 10,
    requestCount: 5,
    errorCount: 0,
  };
}

describe("Phase 16 infrastructure kit", () => {
  it("bakes many pieces into one vertex-coloured geometry with fx attributes and merged edges", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);
    const kit = new InfraKit(assets);
    kit.box(1, 1, 1, [0, 0.5, 0], "#ff0000", { edges: true });
    kit.row(8, 0.1, 0.1, 0.1, [0, 1, 0], [0.12, 0, 0], "#00ff00", { glow: 1, status: true });
    const built = kit.build(resources, (g) => assets.getEdgesGeometry(g, 30));

    expect(built.pieceCount).toBe(9);
    const color = built.geometry.getAttribute("color");
    const fx = built.geometry.getAttribute("aFx");
    expect(color.itemSize).toBe(3);
    expect(fx.itemSize).toBe(2);
    expect(color.count).toBe(built.geometry.getAttribute("position").count);
    // First piece: red, matte, not status. Last piece: green, glowing, status.
    expect(color.getX(0)).toBeCloseTo(1);
    expect(fx.getX(0)).toBe(0);
    const last = fx.count - 1;
    expect(fx.getX(last)).toBe(1);
    expect(fx.getY(last)).toBe(1);
    // Only the edged piece contributes ink edges: 12 box edges = 24 vertices.
    expect(built.edges?.getAttribute("position").count).toBe(24);

    resources.disposeScope("scene");
    expect(resources.getTrackedCounts().scene).toBe(0);
    resources.disposeAll();
  });

  it("renders the server rack in fewer draw calls than the pre-Phase-16 pod (17) and shares buffers", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);
    const a = serviceNode(assets, resources, "svc-a");
    const b = serviceNode(assets, resources, "svc-b");

    expect(countDrawables(a.root)).toBeLessThanOrEqual(13);

    const detailMeshes = (root: THREE.Object3D) => {
      const out: THREE.Mesh[] = [];
      root.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.Material && o.material.userData.inkRole === "infra-detail") {
          out.push(o);
        }
      });
      return out;
    };
    const da = detailMeshes(a.root);
    const db = detailMeshes(b.root);
    // UPS base, servers, ToR switch.
    expect(da.length).toBe(3);
    // Same geometry buffers across both racks, separate per-primitive materials.
    expect(da.map((m) => m.geometry)).toEqual(db.map((m) => m.geometry));
    expect(da[0]!.material).not.toBe(db[0]!.material);
    // The servers part carries hundreds of baked pieces in a single draw call.
    const servers = da.find((m) => m.parent?.name === "worker-thread-bars")!;
    expect(servers.geometry.getAttribute("position").count).toBeGreaterThan(5000);

    // Part ids used by lessons/LLD are preserved, every mesh is pickable.
    expect(a.internalParts.map((p) => p.partId).sort()).toEqual(
      ["interface-bus", "runtime-block", "service-chassis-casing", "worker-thread-bars"].sort()
    );
    a.root.traverse((o) => {
      if (o instanceof THREE.Mesh) expect(o.userData.primitiveId).toBe("svc-a");
    });
    expect(a.xrayShellMeshes.length).toBeGreaterThan(0);

    a.dispose();
    b.dispose();
    resources.disposeScope("scene");
    expect(resources.getTrackedCounts().scene).toBe(0);
    resources.disposeAll();
  });

  it("drives status LEDs from the live simulation binding without touching geometry", () => {
    const resources = new ResourceManager();
    const assets = new PrimitiveAssetCache(resources);
    const svc = serviceNode(assets, resources, "svc");
    let detail: THREE.MeshToonMaterial | null = null;
    svc.root.traverse((o) => {
      if (o instanceof THREE.Mesh && (o.material as THREE.Material).userData.inkRole === "infra-detail") {
        detail = o.material as THREE.MeshToonMaterial;
      }
    });
    expect(detail).not.toBeNull();
    const mat = detail as unknown as THREE.MeshToonMaterial;
    expect(mat.vertexColors).toBe(true);

    // Compile hook exposes the uniforms; run it on a fake shader to read them.
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: "#include <common>\n#include <fog_vertex>",
      fragmentShader:
        "#include <common>\n#include <color_fragment>\n#include <emissivemap_fragment>",
    };
    mat.onBeforeCompile(shader as never, undefined as never);
    expect(shader.fragmentShader).toContain("uStatusColor");
    expect(shader.vertexShader).toContain("aFx");

    const color = shader.uniforms.uStatusColor!.value as THREE.Color;
    expect(color.getHexString()).toBe(new THREE.Color(INFRA_STATUS_HEX.healthy).getHexString());

    svc.applySimulationBinding!(binding("offline", 0));
    expect(color.getHexString()).toBe(new THREE.Color(INFRA_STATUS_HEX.offline).getHexString());
    svc.applySimulationBinding!(binding("degraded", 0.9));
    expect(color.getHexString()).toBe(new THREE.Color(INFRA_STATUS_HEX.degraded).getHexString());
    expect(shader.uniforms.uActivity!.value).toBeCloseTo(0.9);
    svc.applySimulationBinding!(binding("healthy", 0));
    expect(shader.uniforms.uActivity!.value).toBeCloseTo(0.2);

    svc.dispose();
    resources.disposeAll();
  });
});

describe("Phase 16 conduit styles", () => {
  const route = [
    [0, 0.5, 0],
    [3, 0.5, 0],
    [3, 0.5, 0.1],
    [3, 2, 0.1],
    [6, 2, 0.1],
  ] as const;

  function bounds(style: "solid" | "segmented" | "twin") {
    const resources = new ResourceManager();
    const g = buildFlowRailGeometry(route, resources, 0.09, style);
    g.computeBoundingBox();
    const box = g.boundingBox!.clone();
    const verts = g.getAttribute("position").count;
    resources.disposeAll();
    return { box, verts };
  }

  it("maps port semantics to styles", () => {
    expect(flowRailStyleForPort("messaging")).toBe("segmented");
    expect(flowRailStyleForPort("replication")).toBe("twin");
    expect(flowRailStyleForPort("http")).toBe("solid");
    expect(flowRailStyleForPort("database")).toBe("solid");
  });

  it("keeps every style inside the route envelope (no dash overshoot on short segments)", () => {
    for (const style of ["solid", "segmented", "twin"] as const) {
      const { box, verts } = bounds(style);
      expect(verts).toBeGreaterThan(0);
      // Route spans x 0..6; tube radius + collar/junction margin < 0.3.
      expect(box.min.x).toBeGreaterThan(-0.3);
      expect(box.max.x).toBeLessThan(6.3);
      expect(box.min.y).toBeGreaterThan(0.5 - 0.3);
    }
  });

  it("segmented async rails differ from solid rails (dashes are real gaps)", () => {
    expect(bounds("segmented").verts).not.toBe(bounds("solid").verts);
  });
});
