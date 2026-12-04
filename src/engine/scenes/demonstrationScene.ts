import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type {
  BlueprintSceneDefinition,
  IResourceManager,
  SceneAnnotationAnchor,
} from "@/engine/core/engineTypes";
import {
  createGroundedPad,
  createOutlinedBox,
  createOutlinedCylinder,
} from "@/engine/geometry/engineeringHelpers";
import { buildFlowRailGeometry } from "@/engine/primitives/connectivity";
import { applyInkRim } from "@/engine/primitives/flowMaterials";
import {
  FLOW_CONDUIT,
  FLOW_IDLE_CORE_PAPER_BLEND,
  FLOW_PAPER,
} from "@/engine/primitives/flowStyle";
import { DEMO_CONDUIT_ROUTES } from "@/engine/viewport/simulationAdapter";
import { defineDraftingScene } from "./draftingScene";

const PAD_TOP_Y = 0.04;

function buildMergedEdgesForPositions(
  baseEdgeGeometry: THREE.BufferGeometry,
  offsets: readonly (readonly [number, number, number])[],
  resources: IResourceManager
): THREE.BufferGeometry {
  const translated = offsets.map(([x, y, z]) => {
    const clone = baseEdgeGeometry.clone();
    clone.translate(x, y, z);
    return clone;
  });

  const merged = mergeGeometries(translated, false);
  for (const temp of translated) {
    temp.dispose();
  }

  if (!merged) {
    return resources.track(baseEdgeGeometry.clone(), "scene");
  }

  return resources.track(merged, "scene");
}

function buildServerRackAssembly(
  resources: IResourceManager,
  mats: {
    chassis: THREE.Material;
    alloy: THREE.Material;
    slate: THREE.Material;
    darkTrim: THREE.Material;
    accentBlue: THREE.Material;
    accentEmerald: THREE.Material;
    glass: THREE.Material;
    edge: THREE.LineBasicMaterial;
    outline: THREE.ShaderMaterial;
  }
): THREE.Group {
  const rack = new THREE.Group();
  rack.name = "server-rack-assembly";

  // 1. Grounded footprint pad
  const pad = createGroundedPad(
    2.9,
    2.4,
    mats.alloy,
    resources,
    mats.edge,
    "rack-footprint-pad"
  );
  rack.add(pad);

  // 2. Main rack cabinet housing
  const chassisHeight = 3.2;
  const chassis = createOutlinedBox(
    [2.1, chassisHeight, 1.5],
    mats.chassis,
    resources,
    mats.edge,
    mats.outline,
    "rack-chassis"
  );
  chassis.position.set(0, PAD_TOP_Y + chassisHeight * 0.5, -0.04);
  rack.add(chassis);

  // 3. Top-of-Rack (ToR) switch bar
  const torSwitch = createOutlinedBox(
    [1.86, 0.34, 1.58],
    mats.darkTrim,
    resources,
    mats.edge,
    mats.outline,
    "rack-tor-switch"
  );
  torSwitch.position.set(0, PAD_TOP_Y + 2.86, 0.02);
  rack.add(torSwitch);

  // Instanced ToR switch port bank (8 ports, 1 draw call)
  const portGeo = resources.track(new THREE.BoxGeometry(0.11, 0.09, 0.04), "scene");
  const portMesh = new THREE.InstancedMesh(portGeo, mats.accentBlue, 8);
  portMesh.name = "tor-switch-ports";
  portMesh.castShadow = false;
  portMesh.receiveShadow = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 8; i++) {
    dummy.position.set(-0.63 + i * 0.18, PAD_TOP_Y + 2.86, 0.82);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    portMesh.setMatrixAt(i, dummy.matrix);
  }
  portMesh.instanceMatrix.needsUpdate = true;
  resources.track(portMesh, "scene");
  rack.add(portMesh);

  // 4. Four stacked compute blades via InstancedMesh + merged EdgesGeometry
  const bladeSize: readonly [number, number, number] = [1.84, 0.42, 1.56];
  const bladeGeo = resources.track(
    new THREE.BoxGeometry(bladeSize[0], bladeSize[1], bladeSize[2]),
    "scene"
  );
  const bladeBaseEdges = new THREE.EdgesGeometry(bladeGeo, 30);
  const bladePositions: readonly [number, number, number][] = [
    [0, PAD_TOP_Y + 0.46, 0.02],
    [0, PAD_TOP_Y + 1.02, 0.02],
    [0, PAD_TOP_Y + 1.58, 0.02],
    [0, PAD_TOP_Y + 2.14, 0.02],
  ];

  const bladesInstanced = new THREE.InstancedMesh(
    bladeGeo,
    mats.alloy,
    bladePositions.length
  );
  bladesInstanced.name = "compute-blades-instanced";
  bladesInstanced.castShadow = true;
  bladesInstanced.receiveShadow = true;

  for (let i = 0; i < bladePositions.length; i++) {
    const pos = bladePositions[i];
    if (!pos) continue;
    dummy.position.set(pos[0], pos[1], pos[2]);
    dummy.updateMatrix();
    bladesInstanced.setMatrixAt(i, dummy.matrix);
  }
  bladesInstanced.instanceMatrix.needsUpdate = true;
  resources.track(bladesInstanced, "scene");
  rack.add(bladesInstanced);

  const mergedBladeEdgesGeo = buildMergedEdgesForPositions(
    bladeBaseEdges,
    bladePositions,
    resources
  );
  bladeBaseEdges.dispose();
  const bladeEdgeLines = new THREE.LineSegments(mergedBladeEdgesGeo, mats.edge);
  bladeEdgeLines.name = "compute-blades-edges";
  rack.add(bladeEdgeLines);

  // Instanced blade cooling louver fins (4 blades x 3 fins = 12 instances, 1 draw call)
  const finGeo = resources.track(new THREE.BoxGeometry(0.95, 0.055, 0.04), "scene");
  const finMesh = new THREE.InstancedMesh(finGeo, mats.slate, 12);
  finMesh.name = "compute-blade-fins";
  let finIndex = 0;
  for (const [bx, by, bz] of bladePositions) {
    for (let f = -1; f <= 1; f++) {
      dummy.position.set(bx - 0.24, by + f * 0.095, bz + 0.79);
      dummy.updateMatrix();
      finMesh.setMatrixAt(finIndex++, dummy.matrix);
    }
  }
  finMesh.instanceMatrix.needsUpdate = true;
  resources.track(finMesh, "scene");
  rack.add(finMesh);

  // Instanced emerald telemetry LED bars (4 instances, 1 draw call)
  const ledGeo = resources.track(new THREE.BoxGeometry(0.28, 0.06, 0.045), "scene");
  const ledMesh = new THREE.InstancedMesh(
    ledGeo,
    mats.accentEmerald,
    bladePositions.length
  );
  ledMesh.name = "compute-blade-leds";
  for (let i = 0; i < bladePositions.length; i++) {
    const pos = bladePositions[i];
    if (!pos) continue;
    dummy.position.set(pos[0] + 0.62, pos[1] + 0.06, pos[2] + 0.79);
    dummy.updateMatrix();
    ledMesh.setMatrixAt(i, dummy.matrix);
  }
  ledMesh.instanceMatrix.needsUpdate = true;
  resources.track(ledMesh, "scene");
  rack.add(ledMesh);

  // 5. Front glass inspection shield (subtle drafting overlay, no silhouette hull)
  const glassDoor = createOutlinedBox(
    [1.94, 2.9, 0.03],
    mats.glass,
    resources,
    mats.edge,
    undefined,
    "rack-glass-door"
  );
  glassDoor.position.set(0, PAD_TOP_Y + 1.62, 0.85);
  rack.add(glassDoor);

  return rack;
}

function buildIngressGatewayModule(
  resources: IResourceManager,
  mats: {
    alloy: THREE.Material;
    ceramic: THREE.Material;
    accentBlue: THREE.Material;
    edge: THREE.LineBasicMaterial;
    outline: THREE.ShaderMaterial;
  }
): THREE.Group {
  const group = new THREE.Group();
  group.name = "ingress-gateway-module";
  group.position.set(-4.0, 0, 1.4);

  const pad = createGroundedPad(
    2.1,
    1.9,
    mats.alloy,
    resources,
    mats.edge,
    "ingress-pad"
  );
  group.add(pad);

  const body = createOutlinedBox(
    [1.55, 0.96, 1.25],
    mats.ceramic,
    resources,
    mats.edge,
    mats.outline,
    "ingress-enclosure"
  );
  body.position.set(0, PAD_TOP_Y + 0.48, 0);
  group.add(body);

  const bezel = createOutlinedBox(
    [1.22, 0.16, 0.06],
    mats.accentBlue,
    resources,
    mats.edge,
    undefined,
    "ingress-status-bar"
  );
  bezel.position.set(0, PAD_TOP_Y + 0.66, 0.64);
  group.add(bezel);

  const transceiver = createOutlinedCylinder(
    0.22,
    0.26,
    0.34,
    20,
    mats.accentBlue,
    resources,
    mats.edge,
    mats.outline,
    "ingress-transceiver"
  );
  transceiver.position.set(0, PAD_TOP_Y + 0.96 + 0.17, 0);
  group.add(transceiver);

  return group;
}

function buildCacheBufferModule(
  resources: IResourceManager,
  mats: {
    alloy: THREE.Material;
    ceramic: THREE.Material;
    accentAmber: THREE.Material;
    edge: THREE.LineBasicMaterial;
    outline: THREE.ShaderMaterial;
  }
): THREE.Group {
  const group = new THREE.Group();
  group.name = "cache-buffer-module";
  group.position.set(3.8, 0, -1.4);

  const pad = createGroundedPad(
    2.0,
    1.85,
    mats.alloy,
    resources,
    mats.edge,
    "cache-pad"
  );
  group.add(pad);

  const base = createOutlinedBox(
    [1.45, 0.72, 1.25],
    mats.ceramic,
    resources,
    mats.edge,
    mats.outline,
    "cache-base"
  );
  base.position.set(0, PAD_TOP_Y + 0.36, 0);
  group.add(base);

  const drum = createOutlinedCylinder(
    0.46,
    0.46,
    0.82,
    24,
    mats.accentAmber,
    resources,
    mats.edge,
    mats.outline,
    "cache-memory-drum"
  );
  drum.position.set(0, PAD_TOP_Y + 0.72 + 0.41, 0);
  group.add(drum);

  return group;
}

function buildStorageArrayStack(
  resources: IResourceManager,
  mats: {
    alloy: THREE.Material;
    slate: THREE.Material;
    ceramic: THREE.Material;
    copper: THREE.Material;
    edge: THREE.LineBasicMaterial;
    outline: THREE.ShaderMaterial;
  }
): THREE.Group {
  const group = new THREE.Group();
  group.name = "storage-array-stack";
  group.position.set(3.8, 0, 1.8);

  const pad = createGroundedPad(
    2.15,
    1.95,
    mats.alloy,
    resources,
    mats.edge,
    "storage-pad"
  );
  group.add(pad);

  const frame = createOutlinedBox(
    [1.65, 1.56, 1.32],
    mats.slate,
    resources,
    mats.edge,
    mats.outline,
    "storage-chassis"
  );
  frame.position.set(0, PAD_TOP_Y + 0.78, 0);
  group.add(frame);

  // 3 stacked storage drive trays via InstancedMesh + merged edges
  const trayGeo = resources.track(
    new THREE.BoxGeometry(1.4, 0.34, 1.38),
    "scene"
  );
  const trayBaseEdges = new THREE.EdgesGeometry(trayGeo, 30);
  const trayPositions: readonly [number, number, number][] = [
    [0, PAD_TOP_Y + 0.3, 0.03],
    [0, PAD_TOP_Y + 0.78, 0.03],
    [0, PAD_TOP_Y + 1.26, 0.03],
  ];

  const trays = new THREE.InstancedMesh(
    trayGeo,
    mats.ceramic,
    trayPositions.length
  );
  trays.name = "storage-drive-trays";
  trays.castShadow = true;
  trays.receiveShadow = true;
  const dummy = new THREE.Object3D();

  for (let i = 0; i < trayPositions.length; i++) {
    const pos = trayPositions[i];
    if (!pos) continue;
    dummy.position.set(pos[0], pos[1], pos[2]);
    dummy.updateMatrix();
    trays.setMatrixAt(i, dummy.matrix);
  }
  trays.instanceMatrix.needsUpdate = true;
  resources.track(trays, "scene");
  group.add(trays);

  const mergedTrayEdges = buildMergedEdgesForPositions(
    trayBaseEdges,
    trayPositions,
    resources
  );
  trayBaseEdges.dispose();
  const trayEdgeLines = new THREE.LineSegments(mergedTrayEdges, mats.edge);
  trayEdgeLines.name = "storage-drive-tray-edges";
  group.add(trayEdgeLines);

  // Instanced copper bus latches across the 3 trays (1 draw call)
  const latchGeo = resources.track(
    new THREE.BoxGeometry(0.42, 0.08, 0.045),
    "scene"
  );
  const latches = new THREE.InstancedMesh(
    latchGeo,
    mats.copper,
    trayPositions.length
  );
  latches.name = "storage-copper-latches";
  for (let i = 0; i < trayPositions.length; i++) {
    const pos = trayPositions[i];
    if (!pos) continue;
    dummy.position.set(pos[0] + 0.36, pos[1], pos[2] + 0.71);
    dummy.updateMatrix();
    latches.setMatrixAt(i, dummy.matrix);
  }
  latches.instanceMatrix.needsUpdate = true;
  resources.track(latches, "scene");
  group.add(latches);

  return group;
}

const DEMO_ANNOTATIONS: readonly SceneAnnotationAnchor[] = [
  {
    id: "ingress-gateway",
    number: 1,
    label: "Ingress Gateway",
    category: "Edge",
    worldPosition: [-4.0, 1.42, 1.4],
  },
  {
    id: "compute-rack",
    number: 2,
    label: "Compute Rack",
    category: "Compute",
    worldPosition: [0, 3.35, 0],
  },
  {
    id: "cache-node",
    number: 3,
    label: "Cache Node",
    category: "Memory",
    worldPosition: [3.8, 1.68, -1.4],
  },
  {
    id: "storage-stack",
    number: 4,
    label: "Storage Stack",
    category: "Persistence",
    worldPosition: [3.8, 1.72, 1.8],
  },
];

/**
 * Representative Phase 2 demonstration blueprint scene:
 * Server Rack Assembly + Ingress Gateway + Cache Buffer + Storage Stack
 * connected by dashed architectural conduits on grounded footprint pads.
 */
export const DEMONSTRATION_SCENE: BlueprintSceneDefinition =
  defineDraftingScene(
    {
      id: "demo-server-rack",
      title: "Compute Rack & Edge Assembly",
      fitIsometricToContent: true,
    },
    (scaffold, ctx) => {
      const { resources } = ctx;
      const { materials, edgeMaterial, outlineMaterial, contentGroup } =
        scaffold;

      const paletteMats = {
        chassis: materials.getToonMaterial("chassis"),
        alloy: materials.getToonMaterial("alloy"),
        slate: materials.getToonMaterial("slate"),
        darkTrim: materials.getToonMaterial("darkTrim"),
        ceramic: materials.getToonMaterial("ceramic"),
        copper: materials.getToonMaterial("copper"),
        accentBlue: materials.getToonMaterial("accentBlue"),
        accentEmerald: materials.getToonMaterial("accentEmerald"),
        accentAmber: materials.getToonMaterial("accentAmber"),
        glass: materials.getToonMaterial("glass"),
        edge: edgeMaterial,
        outline: outlineMaterial,
      };

      contentGroup.add(buildServerRackAssembly(resources, paletteMats));
      contentGroup.add(buildIngressGatewayModule(resources, paletteMats));
      contentGroup.add(buildCacheBufferModule(resources, paletteMats));
      contentGroup.add(buildStorageArrayStack(resources, paletteMats));

      // Thick inked flow conduits connecting subsystems along the floor plane.
      // WebGL clamps THREE.Line to 1px, so conduits are real tubes with an
      // ink silhouette rim. Active hops get scrolling chevrons from the
      // simulation overlay.
      const conduitMat = resources.track(
        applyInkRim(
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(0x2563eb).lerp(
              new THREE.Color(FLOW_PAPER),
              FLOW_IDLE_CORE_PAPER_BLEND * 0.5
            ),
          })
        ),
        "scene"
      );

      scaffold.root.userData.conduitRoutes = DEMO_CONDUIT_ROUTES;

      for (const [name, points] of Object.entries(DEMO_CONDUIT_ROUTES)) {
        const conduit = new THREE.Mesh(
          buildFlowRailGeometry(points, resources, FLOW_CONDUIT.coreRadius),
          conduitMat
        );
        conduit.name = name;
        conduit.renderOrder = 1;
        contentGroup.add(conduit);
      }

      return {
        annotations: DEMO_ANNOTATIONS,
        explodableExtensionPoints: [],
        xrayExtensionTargets: [],
      };
    }
  );
