import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { LLD_BLUEPRINTS } from "@/engine/lld/blueprints";
import { getLldCameraPresets } from "@/engine/lld/visual/lldCameraPresets";
import {
  createChevronGeometry,
  writeChevronsAlongPolyline,
} from "@/engine/primitives/flowChevrons";
import {
  FLOW_CONDUIT,
  FLOW_PACKET,
  polylineLength,
  samplePolylineAtDistance,
} from "@/engine/primitives/flowStyle";

/** Viewport aspect of the desktop drafting canvas (1160 x 628). */
const VIEWPORT_ASPECT = 1160 / 628;

/**
 * Projects the blueprint component footprint (with heights) through the
 * isometric preset and returns the fraction of the viewport it spans on the
 * wider screen axis.
 */
function measureIsometricFill(blueprintIndex: number): number {
  const blueprint = LLD_BLUEPRINTS[blueprintIndex]!;
  const preset = getLldCameraPresets(blueprint).isometric;
  const camera = new THREE.PerspectiveCamera(
    preset.fov ?? 44,
    VIEWPORT_ASPECT,
    0.1,
    500
  );
  camera.position.set(...preset.position);
  camera.lookAt(new THREE.Vector3(...preset.target));
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const v = new THREE.Vector3();
  for (const component of blueprint.internalComponents) {
    const w = component.dimensions?.width ?? 1.8;
    const h = component.dimensions?.height ?? 1.2;
    const d = component.dimensions?.depth ?? 1.8;
    const [x, , z] = component.position;
    for (const dx of [-w / 2, w / 2]) {
      for (const dz of [-d / 2, d / 2]) {
        for (const y of [0, h]) {
          v.set(x + dx, y, z + dz).project(camera);
          minX = Math.min(minX, v.x);
          maxX = Math.max(maxX, v.x);
          minY = Math.min(minY, v.y);
          maxY = Math.max(maxY, v.y);
        }
      }
    }
  }
  const fillX = (maxX - minX) / 2;
  const fillY = (maxY - minY) / 2;
  // Must not clip either axis.
  expect(minX).toBeGreaterThan(-1);
  expect(maxX).toBeLessThan(1);
  expect(minY).toBeGreaterThan(-1);
  expect(maxY).toBeLessThan(1);
  return Math.max(fillX, fillY);
}

describe("Flow readability grammar", () => {
  it("keeps packets clearly larger than thick conduits", () => {
    const conduitDiameter = FLOW_CONDUIT.coreRadius * 2;
    const packetDiameter = FLOW_PACKET.radius * 2 * FLOW_PACKET.outlineScale;
    expect(packetDiameter / conduitDiameter).toBeGreaterThanOrEqual(2.5);
    // Thick enough to never read as a hairline (old rail radius was 0.022).
    expect(FLOW_CONDUIT.coreRadius).toBeGreaterThanOrEqual(0.08);
  });

  it("samples polylines by distance and places chevrons along travel", () => {
    const points = [
      [0, 0, 0],
      [4, 0, 0],
      [4, 0, 2],
    ] as const;
    expect(polylineLength(points)).toBeCloseTo(6, 6);
    const mid = samplePolylineAtDistance(points, 5);
    expect(mid.position[0]).toBeCloseTo(4, 6);
    expect(mid.position[2]).toBeCloseTo(1, 6);
    expect(mid.tangent[2]).toBeCloseTo(1, 6);

    const geometry = createChevronGeometry();
    const material = new THREE.MeshBasicMaterial();
    const mesh = new THREE.InstancedMesh(geometry, material, 64);
    const forward = writeChevronsAlongPolyline(mesh, 0, points);
    expect(forward).toBeGreaterThan(5);
    expect(forward).toBeLessThanOrEqual(FLOW_CONDUIT.maxChevronsPerConduit);

    const capped = writeChevronsAlongPolyline(mesh, 60, points);
    expect(capped).toBe(4);
    geometry.dispose();
    material.dispose();
    mesh.dispose();
  });

  it("frames every LLD blueprint at ~55-82% of the viewport without clipping", () => {
    for (let i = 0; i < LLD_BLUEPRINTS.length; i++) {
      const fill = measureIsometricFill(i);
      expect(fill, LLD_BLUEPRINTS[i]!.id).toBeGreaterThanOrEqual(0.55);
      expect(fill, LLD_BLUEPRINTS[i]!.id).toBeLessThanOrEqual(0.82);
    }
  });
});
