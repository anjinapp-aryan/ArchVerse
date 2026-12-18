import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { getLldBlueprint } from "@/engine/lld";
import { createLldSceneDefinition } from "@/engine/lld/visual/lldSceneDefinition";
import { FLOW_SEMANTIC_COLORS } from "@/engine/primitives/flowStyle";
import { REQUEST_JOURNEY_SCENE } from "@/engine/scenes/requestJourneyScene";
import {
  BEACON_IDLE_PAPER_BLEND,
  BEACON_RING,
  PACKET_VIEW_SCALE,
  SimulationVisualOverlay,
  computePacketViewScale,
} from "@/engine/viewport/simulationAdapter";

function loadRequestJourney() {
  const resources = new ResourceManager();
  const manager = new SceneManager(resources);
  const instance = manager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
  return { resources, manager, instance };
}

function chevronMesh(overlay: SimulationVisualOverlay): THREE.InstancedMesh {
  const mesh = overlay.group.getObjectByName("simulation-flow-chevrons-instanced");
  expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
  return mesh as THREE.InstancedMesh;
}

describe("Phase B flow playback budget", () => {
  it("connections no longer own a chevron strip and do not draw the 1px centre line", () => {
    const { instance } = loadRequestJourney();
    const connections = instance.connections ?? [];
    expect(connections.length).toBeGreaterThan(10);
    for (const connection of connections) {
      let strips = 0;
      connection.root.traverse((child) => {
        if (child.name.startsWith("connection-flow-chevrons-")) strips++;
      });
      expect(strips).toBe(0);
      const line = connection.root.getObjectByName(`connection-line-${connection.id}`);
      expect(line).toBeDefined();
      expect(line!.visible).toBe(false);
    }
  });

  it("highlighted and selected conduits share the overlay's single chevron InstancedMesh", () => {
    const { resources, instance } = loadRequestJourney();
    const connections = instance.connections ?? [];
    const overlay = new SimulationVisualOverlay(resources, {}, {
      nodePositions: {},
      connections,
      enableNodeBeacons: false,
    });
    const mesh = chevronMesh(overlay);

    overlay.syncFlowChevrons(0);
    expect(mesh.visible).toBe(false);

    // Highlight every conduit (end-of-lesson recap) and select one.
    for (const connection of connections) {
      connection.root.userData.highlightConnected = true;
    }
    connections[0]!.root.userData.selected = true;
    expect(overlay.syncFlowChevrons(1000)).toBe(true);
    expect(mesh.visible).toBe(true);
    expect(mesh.count).toBeGreaterThan(connections.length);

    // Still exactly one chevron mesh in the overlay, whatever the route count.
    let chevronMeshes = 0;
    overlay.group.traverse((child) => {
      if ((child as THREE.InstancedMesh).isInstancedMesh && child.name.includes("chevrons")) {
        chevronMeshes++;
      }
    });
    expect(chevronMeshes).toBe(1);

    // Idempotent while nothing changes (paused frame).
    expect(overlay.syncFlowChevrons(1000)).toBe(false);

    // Dimmed, unselected conduits drop out.
    for (const connection of connections) {
      connection.root.userData.highlightConnected = false;
      connection.root.userData.selected = false;
    }
    overlay.syncFlowChevrons(1000);
    expect(mesh.visible).toBe(false);
    overlay.dispose();
  });

  it("external (LLD-style) hops get packets, flowActive conduits, endpoints and chevrons deterministically", () => {
    const { resources, instance } = loadRequestJourney();
    const connections = instance.connections ?? [];
    const overlay = new SimulationVisualOverlay(resources, {}, {
      nodePositions: {},
      connections,
      enableNodeBeacons: false,
    });
    const hop = connections[2]!;
    const packets = overlay.group.getObjectByName(
      "simulation-packets-instanced"
    ) as THREE.InstancedMesh;

    expect(overlay.applyExternalFlows([{ connectionId: hop.id }], 1200)).toBe(true);
    expect(packets.visible).toBe(true);
    expect(packets.count).toBe(1);
    expect(hop.root.userData.flowActive).toBe(true);
    expect(overlay.getActiveFlowEndpoints()).toHaveLength(2);
    expect(chevronMesh(overlay).count).toBeGreaterThan(0);

    const first = new THREE.Matrix4();
    packets.getMatrixAt(0, first);
    overlay.applyExternalFlows([{ connectionId: hop.id }], 2400);
    overlay.applyExternalFlows([{ connectionId: hop.id }], 1200);
    const again = new THREE.Matrix4();
    packets.getMatrixAt(0, again);
    expect(again.equals(first)).toBe(true);

    overlay.applyExternalFlows([], 3000);
    expect(packets.visible).toBe(false);
    expect(hop.root.userData.flowActive).toBeUndefined();
    overlay.dispose();
  });

  it("an active LLD (generic-port) hop turns its rail request-blue", () => {
    const resources = new ResourceManager();
    const manager = new SceneManager(resources);
    const blueprint = getLldBlueprint("lld-microservice")!;
    const instance = manager.loadScene(createLldSceneDefinition(blueprint), "desktop");
    const connections = instance.connections ?? [];
    expect(connections.length).toBeGreaterThan(0);
    const overlay = new SimulationVisualOverlay(resources, {}, {
      nodePositions: {},
      connections,
      enableNodeBeacons: false,
    });
    const hop = connections[0]!;
    const rail = hop.root.getObjectByName(`connection-rail-${hop.id}`) as THREE.Mesh;
    expect(rail).toBeDefined();
    const railColor = () => (rail.material as THREE.MeshBasicMaterial).color.getHexString();
    const before = railColor();
    overlay.applyExternalFlows([{ connectionId: hop.id }], 500);
    // Same refresh the viewport's syncConnectionFlowStates runs before render.
    (hop as typeof hop & { refreshVisualState?: () => void }).refreshVisualState?.();
    const after = railColor();
    expect(after).toBe(new THREE.Color(FLOW_SEMANTIC_COLORS.request).getHexString());
    expect(after).not.toBe(before);
    overlay.dispose();
  });

  it("packet view scale grows with camera distance inside a safe clamp", () => {
    expect(computePacketViewScale(PACKET_VIEW_SCALE.referenceDistance)).toBeCloseTo(1);
    expect(computePacketViewScale(1)).toBe(PACKET_VIEW_SCALE.min);
    expect(computePacketViewScale(500)).toBe(PACKET_VIEW_SCALE.max);
    expect(computePacketViewScale(Number.NaN)).toBe(1);
    expect(computePacketViewScale(33)).toBeGreaterThan(computePacketViewScale(22));
  });

  it("server-rack status rings are thin and quiet at rest", () => {
    expect(BEACON_RING.outer - BEACON_RING.inner).toBeLessThanOrEqual(0.1);
    expect(BEACON_IDLE_PAPER_BLEND).toBeGreaterThan(0.5);
    const resources = new ResourceManager();
    const overlay = new SimulationVisualOverlay(resources);
    const beacons = overlay.group.getObjectByName(
      "simulation-node-beacons-instanced"
    ) as THREE.InstancedMesh;
    const idle = new THREE.Color();
    beacons.getColorAt(0, idle);
    const vivid = new THREE.Color("#10b981");
    const hslIdle = { h: 0, s: 0, l: 0 };
    const hslVivid = { h: 0, s: 0, l: 0 };
    idle.getHSL(hslIdle);
    vivid.getHSL(hslVivid);
    // Dark sheet: quiet rings blend toward the navy backdrop (darker than vivid).
    expect(hslIdle.l).toBeLessThan(hslVivid.l);
    overlay.dispose();
  });
});
