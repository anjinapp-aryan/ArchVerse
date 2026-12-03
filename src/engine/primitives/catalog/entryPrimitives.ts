import * as THREE from "three";
import { COPLANAR_SEPARATION_EPSILON, joinGeometries } from "../geometryFactory";
import type { PrimitiveBuildSpec } from "../primitiveBuilder";
import type { PrimitiveType } from "../primitiveTypes";

export const CLIENT_CLUSTER_SPEC: PrimitiveBuildSpec = {
  type: "ClientCluster",
  category: "entry",
  defaultDisplayName: "Client Cluster",
  defaultDimensions: { width: 2.2, height: 1.3, depth: 1.8 },
  defaultMaterial: {
    primaryPalette: "alloy",
    accentPalette: "accentBlue",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Represents concurrent end-user browsers, mobile apps, and edge SDK clients initiating ingress requests.",
    domainTags: ["edge", "clients", "ingress", "traffic-origin"],
    scalingNotes: "Scales horizontally across geographic user populations.",
    internalSummary:
      "Beveled workstation monitors, mobile tablet client dock, and copper HTTP uplink bus mounted on a shared telemetry base plate.",
  },
  hasInternalAssembly: false,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.28,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.34;
    return [
      {
        id: "out-http",
        label: "HTTP Out",
        portType: "http",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 250,
        compatibleWith: ["http", "network", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, assets, bodyBaseY, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;

    // 1. Beveled Cluster Base Plate + recessed equipment deck
    const plateH = 0.1;
    const baseGroup = new THREE.Group();
    baseGroup.name = "client-base-plate";

    const basePlate = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.94, plateH, d * 0.9, 0.025, 2),
      assets.getToonMaterial("anodizedSlate"),
      { name: "client-base-slab" }
    );
    basePlate.position.set(0, bodyBaseY + plateH * 0.5, 0);
    baseGroup.add(basePlate);

    const inlayH = 0.024;
    const inlay = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.84, inlayH, d * 0.78, 0.01, 1),
      assets.getToonMaterial("brushedAlloy"),
      { name: "client-desk-inlay", silhouette: false }
    );
    inlay.position.set(
      0,
      bodyBaseY + plateH + inlayH * 0.5 + COPLANAR_SEPARATION_EPSILON,
      0
    );
    baseGroup.add(inlay);

    ctx.registerPart({
      partId: "client-base-plate",
      label: "Cluster Base Plate",
      role: "casing",
      object: baseGroup,
      explodedOffset: [0, 0.14, 0],
      stage: 1,
    });

    const plateTopY =
      bodyBaseY + plateH + inlayH + COPLANAR_SEPARATION_EPSILON * 2;

    // 2. Workstation Monitors (x2) + Tablet/Mobile Client Dock (x1)
    const terminalGroup = new THREE.Group();
    terminalGroup.name = "client-terminals";

    const workstationPositions: readonly {
      readonly x: number;
      readonly z: number;
      readonly yaw: number;
    }[] = [
      { x: -w * 0.25, z: -d * 0.16, yaw: 0.14 },
      { x: w * 0.06, z: -d * 0.2, yaw: -0.1 },
    ];

    const deckH = 0.055;
    const deckGeo = assets.getBeveledBoxGeometry(0.46, deckH, 0.24, 0.012, 1);
    terminalGroup.add(
      ctx.createInstancedPart(
        deckGeo,
        assets.getToonMaterial("ceramicTrim"),
        workstationPositions.map((p) => ({
          position: [p.x, plateTopY + deckH * 0.5, p.z + 0.12],
          rotation: [0, p.yaw, 0],
        })),
        { name: "terminal-keyboards" }
      )
    );

    const standH = h * 0.24;
    const standGeo = assets.getChamferedCylinderGeometry(
      0.036,
      0.068,
      standH,
      12,
      0.01
    );
    terminalGroup.add(
      ctx.createInstancedPart(
        standGeo,
        assets.getToonMaterial("darkTrim"),
        workstationPositions.map((p) => ({
          position: [p.x, plateTopY + standH * 0.5, p.z - 0.06],
          rotation: [0, p.yaw, 0],
        })),
        { name: "terminal-stands" }
      )
    );

    const screenH = h * 0.42;
    const screenW = 0.56;
    const screenY = plateTopY + standH + screenH * 0.44;
    const screenGeo = assets.getBeveledBoxGeometry(
      screenW,
      screenH,
      0.058,
      0.016,
      2
    );
    terminalGroup.add(
      ctx.createInstancedPart(
        screenGeo,
        assets.getToonMaterial("alloy"),
        workstationPositions.map((p) => ({
          position: [p.x, screenY, p.z - 0.02],
          rotation: [-0.08, p.yaw, 0],
        })),
        { name: "terminal-screens" }
      )
    );

    const displayGeo = assets.getBeveledBoxGeometry(
      screenW * 0.84,
      screenH * 0.74,
      0.022,
      0.006,
      1
    );
    terminalGroup.add(
      ctx.createInstancedPart(
        displayGeo,
        assets.getToonMaterial(accentPalette),
        workstationPositions.map((p) => ({
          position: [p.x, screenY + 0.01, p.z + 0.012],
          rotation: [-0.08, p.yaw, 0],
        })),
        { name: "terminal-displays", includeEdges: false }
      )
    );

    // Front-left Mobile / Tablet Client Unit on chamfered dock
    const tabletX = -w * 0.13;
    const tabletZ = d * 0.2;
    const dockH = 0.075;
    const tabletDock = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(0.11, 0.15, dockH, 16, 0.014),
      assets.getToonMaterial("darkTrim"),
      { name: "tablet-client-dock", silhouette: false }
    );
    tabletDock.position.set(tabletX, plateTopY + dockH * 0.5, tabletZ);
    terminalGroup.add(tabletDock);

    const tabletH = h * 0.36;
    const tabletBody = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.28, tabletH, 0.042, 0.012, 2),
      assets.getToonMaterial("ceramic"),
      { name: "tablet-client-frame" }
    );
    tabletBody.position.set(tabletX, plateTopY + dockH + tabletH * 0.45, tabletZ);
    tabletBody.rotation.set(-0.18, 0.12, 0);
    terminalGroup.add(tabletBody);

    const tabletScreen = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.21, tabletH * 0.76, 0.016, 0.004, 1),
      assets.getToonMaterial("accentEmerald"),
      { name: "tablet-client-display", silhouette: false }
    );
    tabletScreen.position.set(
      tabletX + 0.003,
      plateTopY + dockH + tabletH * 0.45,
      tabletZ + 0.018
    );
    tabletScreen.rotation.set(-0.18, 0.12, 0);
    terminalGroup.add(tabletScreen);

    ctx.registerPart({
      partId: "client-terminals",
      label: "Client Workstations & Tablet (x3)",
      role: "core",
      object: terminalGroup,
      explodedOffset: [0, 0.65, 0],
      stage: 2,
    });

    // 3. Copper HTTP Uplink Aggregator Bus + Ingress Hub Strip
    const busGroup = new THREE.Group();
    busGroup.name = "http-uplink-bus";

    const busH = 0.16;
    const busX = w * 0.34;
    const uplinkBus = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.22, busH, d * 0.54, 0.022, 2),
      assets.getToonMaterial("copperBus"),
      { name: "uplink-copper-manifold" }
    );
    uplinkBus.position.set(busX, plateTopY + busH * 0.5, 0);
    busGroup.add(uplinkBus);

    const ledGeo = assets.getBoxGeometry(0.06, 0.03, 0.06);
    busGroup.add(
      ctx.createInstancedPart(
        ledGeo,
        assets.getToonMaterial("ledActive"),
        [-0.22, 0, 0.22].map((z) => ({
          position: [busX, plateTopY + busH + 0.018, z] as const,
        })),
        { name: "uplink-status-leds", includeEdges: false }
      )
    );

    ctx.registerPart({
      partId: "http-uplink-bus",
      label: "HTTP Uplink Aggregator",
      role: "connector",
      object: busGroup,
      explodedOffset: [0.35, 0.4, 0],
      stage: 2,
    });
  },
};

export const DNS_RESOLVER_SPEC: PrimitiveBuildSpec = {
  type: "DNSResolver",
  category: "entry",
  defaultDisplayName: "DNS Resolver",
  defaultDimensions: { width: 1.7, height: 2.3, depth: 1.7 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentBlue",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Resolves domain hostnames into routed IP endpoints using recursive lookup tiers and TTL zone caching.",
    domainTags: ["dns", "naming", "lookup", "entry"],
    scalingNotes: "Anycast edge distribution with aggressive TTL cache hits.",
    internalSummary:
      "Open-bay octagonal resolver tower showcasing a chamfered TTL cache core, 3 stepped Root/TLD/Auth tier discs, and a lathed parabolic Anycast beacon spire.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => [
    {
      id: "in-net",
      label: "Network In",
      portType: "network",
      direction: "input",
      localPosition: [-dims.width * 0.5, 0.45, 0],
      normal: [-1, 0, 0],
      capacity: 300,
      compatibleWith: ["network", "http", "generic"],
    },
    {
      id: "out-net",
      label: "Network Out",
      portType: "network",
      direction: "output",
      localPosition: [dims.width * 0.5, 0.45, 0],
      normal: [1, 0, 0],
      capacity: 300,
      compatibleWith: ["network", "http", "generic"],
    },
  ],
  assemble: (ctx) => {
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const towerH = bodyH * 0.84;

    // 1. Chamfered Zone Cache Core + Retention Torus Collars
    const coreGroup = new THREE.Group();
    coreGroup.name = "zone-cache-core";
    const coreH = bodyH * 0.58;
    const coreR = Math.min(w, d) * 0.18;
    const coreY = bodyBaseY + coreH * 0.5 + 0.12;
    const zoneCore = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(coreR, coreR, coreH, 24, 0.025),
      assets.getToonMaterial(accentPalette),
      { name: "zone-cache-cylinder" }
    );
    zoneCore.position.set(0, coreY, 0);
    coreGroup.add(zoneCore);

    const collarGeo = assets.getTorusGeometry(coreR * 1.08, 0.026, 20, 8);
    coreGroup.add(
      ctx.createInstancedPart(
        collarGeo,
        assets.getToonMaterial("copperBus"),
        [
          { position: [0, coreY - coreH * 0.34, 0], rotation: [Math.PI * 0.5, 0, 0] },
          { position: [0, coreY + coreH * 0.34, 0], rotation: [Math.PI * 0.5, 0, 0] },
        ],
        { name: "zone-cache-collars", includeEdges: false }
      )
    );

    ctx.registerPart({
      partId: "zone-cache-core",
      label: "TTL Zone Cache Core",
      role: "core",
      object: coreGroup,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Stepped Octagonal Lookup Tier Discs (Root / TLD / Authoritative)
    const tierDiscGeo = assets.getChamferedCylinderGeometry(
      w * 0.33,
      w * 0.34,
      0.075,
      8,
      0.015
    );
    const tierRatios = [0.22, 0.44, 0.66];
    const lookupTiers = ctx.createInstancedPart(
      tierDiscGeo,
      assets.getToonMaterial("ceramicTrim"),
      tierRatios.map((ratio, idx) => ({
        position: [0, bodyBaseY + bodyH * ratio, 0] as const,
        scale: [1 - idx * 0.12, 1, 1 - idx * 0.12] as const,
      })),
      { name: "lookup-tier-plates" }
    );
    ctx.registerPart({
      partId: "lookup-tier-plates",
      label: "Hierarchical Lookup Tiers (Root/TLD/Auth)",
      role: "internal",
      object: lookupTiers,
      explodedOffset: [0, 0.88, 0],
      stage: 2,
    });

    // 3. Open-Bay Octagonal Tower Cage (X-Ray shell with corner stanchions + stepped crown)
    const shellGroup = new THREE.Group();
    shellGroup.name = "dns-tower-shell";
    const plinthH = 0.14;
    const crownH = 0.14;
    const pillarH = Math.max(
      0.2,
      towerH - plinthH - crownH - COPLANAR_SEPARATION_EPSILON * 2
    );

    const lowerPlinth = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(w * 0.43, w * 0.46, plinthH, 8, 0.02),
      shellMaterial,
      { name: "tower-lower-plinth", isShell: true }
    );
    lowerPlinth.position.set(0, bodyBaseY + plinthH * 0.5, 0);
    shellGroup.add(lowerPlinth);

    const pillarGeo = assets.getBeveledBoxGeometry(0.1, pillarH, 0.1, 0.014, 1);
    const pillarRadius = Math.min(w, d) * 0.37;
    const pillarY =
      bodyBaseY + plinthH + pillarH * 0.5 + COPLANAR_SEPARATION_EPSILON;
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const pillar = ctx.createOutlinedPart(pillarGeo, shellMaterial, {
        name: `tower-pillar-${i}`,
        isShell: true,
        silhouette: false,
      });
      pillar.position.set(
        Math.cos(angle) * pillarRadius,
        pillarY,
        Math.sin(angle) * pillarRadius
      );
      shellGroup.add(pillar);
    }

    const upperCrown = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(w * 0.31, w * 0.37, crownH, 8, 0.02),
      shellMaterial,
      { name: "tower-upper-crown", isShell: true }
    );
    upperCrown.position.set(
      0,
      bodyBaseY + plinthH + pillarH + crownH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
      0
    );
    shellGroup.add(upperCrown);

    // Translucent glazed telemetry sleeve inside pillars
    const glassSleeve = ctx.createOutlinedPart(
      assets.getCylinderGeometry(w * 0.36, w * 0.38, pillarH * 0.86, 8),
      assets.getToonMaterial("panelGlass"),
      {
        name: "tower-glass-bay",
        silhouette: false,
        castShadow: false,
        receiveShadow: false,
      }
    );
    glassSleeve.position.set(0, pillarY, 0);
    shellGroup.add(glassSleeve);

    ctx.registerPart({
      partId: "dns-tower-shell",
      label: "Lookup Tower Housing",
      role: "casing",
      object: shellGroup,
      explodedOffset: [0, 1.38, 0],
      stage: 3,
    });

    // 4. Lathed Parabolic Anycast Dish + Beacon Spire
    const dishScale = Math.min(w, d) * 0.18;
    const spireH = Math.max(0.24, bodyH * 0.16);
    const dishPoints: readonly (readonly [number, number])[] = [
      [0.002, 0],
      [dishScale * 0.45, 0],
      [dishScale * 0.48, spireH * 0.12],
      [dishScale * 0.28, spireH * 0.28],
      [dishScale * 0.92, spireH * 0.52],
      [dishScale, spireH * 0.6],
      [dishScale * 0.86, spireH * 0.6],
      [dishScale * 0.18, spireH * 0.38],
      [dishScale * 0.13, spireH * 0.78],
      [dishScale * 0.24, spireH * 0.84],
      [0.002, spireH],
    ];
    const topFin = ctx.createOutlinedPart(
      assets.getLatheGeometry(
        dishPoints,
        24,
        `dns-dish:${w.toFixed(2)}:${bodyH.toFixed(2)}`
      ),
      assets.getToonMaterial("copper"),
      { name: "resolver-beacon-fin" }
    );
    topFin.position.set(
      0,
      bodyBaseY + towerH + COPLANAR_SEPARATION_EPSILON * 2,
      0
    );
    ctx.registerPart({
      partId: "resolver-beacon-fin",
      label: "Anycast Parabolic Beacon",
      role: "connector",
      object: topFin,
      explodedOffset: [0, 1.72, 0],
      stage: 3,
    });
  },
};

export const CDN_EDGE_SPEC: PrimitiveBuildSpec = {
  type: "CDNEdge",
  category: "entry",
  defaultDisplayName: "CDN Edge PoP",
  defaultDimensions: { width: 1.9, height: 1.9, depth: 1.9 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentBlue",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Terminates TLS near users and serves cached static or edge-computed responses with origin fallback.",
    domainTags: ["cdn", "edge", "cache", "pop"],
    scalingNotes: "Globally replicated Point-of-Presence nodes.",
    internalSummary:
      "Open-bay hexagonal PoP enclosure revealing an emerald edge cache drum, toroidal transceiver ring, and 6 radial copper antenna fins.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.48;
    return [
      {
        id: "in-http",
        label: "HTTP In",
        portType: "http",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 400,
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-http",
        label: "Origin HTTP Out",
        portType: "http",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 250,
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-cache",
        label: "Cache Spill Out",
        portType: "cache",
        direction: "output",
        localPosition: [0, portY, dims.depth * 0.5],
        normal: [0, 0, 1],
        capacity: 200,
        compatibleWith: ["cache", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const hexRadius = Math.min(w, d) * 0.46;

    // 1. Chamfered Emerald Edge Cache Buffer Drum
    const bufferH = bodyH * 0.58;
    const bufferR = hexRadius * 0.44;
    const cacheBuffer = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(bufferR, bufferR, bufferH, 20, 0.025),
      assets.getToonMaterial("accentEmerald"),
      { name: "edge-cache-buffer" }
    );
    cacheBuffer.position.set(0, bodyBaseY + bufferH * 0.5 + 0.12, 0);
    ctx.registerPart({
      partId: "edge-cache-buffer",
      label: "Edge Cache Buffer",
      role: "core",
      object: cacheBuffer,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. PoP Routing Ring + 6 Radial Transceiver Antenna Fins
    const routingGroup = new THREE.Group();
    routingGroup.name = "pop-transceiver-ring";
    const ringRadius = hexRadius * 0.62;
    const ringGeo = assets.getTorusGeometry(ringRadius, 0.055, 24, 10);
    const ringPart = ctx.createOutlinedPart(
      ringGeo,
      assets.getToonMaterial(accentPalette),
      { name: "pop-ring-mesh", silhouette: false }
    );
    ringPart.rotation.x = Math.PI * 0.5;
    ringPart.position.set(0, bodyBaseY + bodyH * 0.52, 0);
    routingGroup.add(ringPart);

    const finTransforms = Array.from({ length: 6 }, (_, i) => {
      const angle = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const r = hexRadius * 0.72;
      return {
        position: [
          Math.cos(angle) * r,
          bodyBaseY + bodyH * 0.5,
          Math.sin(angle) * r,
        ] as const,
        rotation: [0, -angle, 0] as const,
      };
    });
    const finGeo = assets.getBeveledBoxGeometry(
      0.16,
      bodyH * 0.4,
      0.058,
      0.01,
      1
    );
    routingGroup.add(
      ctx.createInstancedPart(
        finGeo,
        assets.getToonMaterial("copper"),
        finTransforms,
        { name: "pop-transceiver-fins" }
      )
    );

    ctx.registerPart({
      partId: "pop-transceiver-ring",
      label: "Edge Transceiver Array (x6)",
      role: "internal",
      object: routingGroup,
      explodedOffset: [0, 0.84, 0],
      stage: 2,
    });

    // 3. Open-Bay Hexagonal PoP Enclosure (Plinth + 6 Hex Struts + Chamfered Roof Cap merged)
    const hexGroup = new THREE.Group();
    hexGroup.name = "cdn-hex-shell";
    const hexShellH = bodyH * 0.88;
    const plinthH = 0.13;
    const capH = 0.14;
    const strutH = Math.max(
      0.2,
      hexShellH - plinthH - capH - COPLANAR_SEPARATION_EPSILON * 2
    );

    const hexPlinthGeo = assets.getChamferedCylinderGeometry(
      hexRadius * 1.0,
      hexRadius * 1.04,
      plinthH,
      6,
      0.02
    );
    const strutGeo = assets.getBeveledBoxGeometry(0.09, strutH, 0.09, 0.012, 1);
    const hexCapGeo = assets.getChamferedCylinderGeometry(
      hexRadius * 0.84,
      hexRadius * 1.0,
      capH,
      6,
      0.025
    );
    const strutY =
      bodyBaseY + plinthH + strutH * 0.5 + COPLANAR_SEPARATION_EPSILON;
    const hexParts = [
      {
        geometry: hexPlinthGeo,
        position: [0, bodyBaseY + plinthH * 0.5, 0] as const,
      },
      ...Array.from({ length: 6 }, (_, i) => {
        const angle = (i / 6) * Math.PI * 2;
        const r = hexRadius * 0.88;
        return {
          geometry: strutGeo,
          position: [Math.cos(angle) * r, strutY, Math.sin(angle) * r] as const,
          rotation: [0, -angle, 0] as const,
        };
      }),
      {
        geometry: hexCapGeo,
        position: [
          0,
          bodyBaseY + plinthH + strutH + capH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
          0,
        ] as const,
      },
    ];
    const mergedHexGeo = joinGeometries(hexParts, ctx.resources, {
      groundToZero: false,
      layerSeparation: 0,
    });
    hexGroup.add(
      ctx.createOutlinedPart(mergedHexGeo, shellMaterial, {
        name: "cdn-hex-cage-merged",
        isShell: true,
      })
    );

    // Top status LED collar
    const statusRing = ctx.createOutlinedPart(
      assets.getTorusGeometry(hexRadius * 0.58, 0.025, 18, 8),
      assets.getToonMaterial("ledActive"),
      { name: "cdn-roof-status-ring", includeEdges: false, silhouette: false }
    );
    statusRing.rotation.x = Math.PI * 0.5;
    statusRing.position.set(0, bodyBaseY + hexShellH + 0.015, 0);
    hexGroup.add(statusRing);

    ctx.registerPart({
      partId: "cdn-hex-shell",
      label: "Hexagonal PoP Housing",
      role: "casing",
      object: hexGroup,
      explodedOffset: [0, 1.32, 0],
      stage: 3,
    });
  },
};

export const API_GATEWAY_SPEC: PrimitiveBuildSpec = {
  type: "APIGateway",
  category: "entry",
  defaultDisplayName: "API Gateway",
  defaultDimensions: { width: 2.1, height: 1.85, depth: 1.7 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentBlue",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Enforces authentication, rate limiting, request transformation, and protocol routing at the API perimeter.",
    domainTags: ["api", "gateway", "auth", "rate-limit", "routing"],
    scalingNotes: "Stateless gateway nodes scale horizontally behind DNS/CDN.",
    internalSummary:
      "Windowed security perimeter housing displaying vertical Auth, Rate-Limit throttle, and Routing matrix blades behind a sculpted front portal frame.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.48;
    return [
      {
        id: "in-http",
        label: "HTTP Ingress",
        portType: "http",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 350,
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-http",
        label: "Routed HTTP Out",
        portType: "http",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, -0.28],
        normal: [1, 0, 0],
        capacity: 300,
        compatibleWith: ["http"],
      },
      {
        id: "out-net",
        label: "Control Plane Net",
        portType: "network",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0.28],
        normal: [1, 0, 0],
        capacity: 150,
        compatibleWith: ["network", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    const plateH = bodyH * 0.56;
    const plateY = bodyBaseY + plateH * 0.5 + 0.14;

    // 1. Auth Verification Shield Plate
    const authGroup = new THREE.Group();
    authGroup.name = "gateway-auth-plate";
    const authPlate = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.16, plateH, d * 0.58, 0.02, 2),
      assets.getToonMaterial("accentEmerald"),
      { name: "gateway-auth-slab" }
    );
    authPlate.position.set(-w * 0.23, plateY, -0.02);
    authGroup.add(authPlate);

    const authCrest = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.18, 0.06, d * 0.34, 0.01, 1),
      assets.getToonMaterial("ceramic"),
      { name: "gateway-auth-crest", silhouette: false }
    );
    authCrest.position.set(-w * 0.23, plateY + plateH * 0.5 + 0.035, -0.02);
    authGroup.add(authCrest);

    ctx.registerPart({
      partId: "gateway-auth-plate",
      label: "Auth Verification Plate",
      role: "internal",
      object: authGroup,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 2. Rate-Limit Throttle Plate + Gauge Bars
    const rateGroup = new THREE.Group();
    rateGroup.name = "gateway-ratelimit-plate";
    const ratePlate = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.16, plateH, d * 0.58, 0.02, 2),
      assets.getToonMaterial("accentAmber"),
      { name: "gateway-ratelimit-slab" }
    );
    ratePlate.position.set(0, plateY, -0.02);
    rateGroup.add(ratePlate);

    const gaugeGeo = assets.getBoxGeometry(0.18, 0.05, 0.06);
    rateGroup.add(
      ctx.createInstancedPart(
        gaugeGeo,
        assets.getToonMaterial("copperBus"),
        [-0.18, 0, 0.18].map((dy) => ({
          position: [0, plateY + dy, d * 0.28] as const,
        })),
        { name: "gateway-throttle-gauges", includeEdges: false }
      )
    );

    ctx.registerPart({
      partId: "gateway-ratelimit-plate",
      label: "Rate-Limit Throttle Plate",
      role: "internal",
      object: rateGroup,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Routing Matrix Plate
    const routingPlate = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.18, plateH, d * 0.58, 0.02, 2),
      assets.getToonMaterial(accentPalette),
      { name: "gateway-routing-plate" }
    );
    routingPlate.position.set(w * 0.23, plateY, -0.02);
    ctx.registerPart({
      partId: "gateway-routing-plate",
      label: "Routing Matrix Plate",
      role: "core",
      object: routingPlate,
      explodedOffset: [0.36, 0.96, 0],
      stage: 2,
    });

    // 4. Instanced Chamfered Ingress Conduit Manifold along front apron
    const collarGeo = assets.getChamferedCylinderGeometry(
      0.06,
      0.075,
      0.13,
      12,
      0.012
    );
    const collars = ctx.createInstancedPart(
      collarGeo,
      assets.getToonMaterial("copper"),
      [-0.36, -0.12, 0.12, 0.36].map((x) => ({
        position: [x, bodyBaseY + 0.19, d * 0.4] as const,
        rotation: [Math.PI * 0.5, 0, 0] as const,
      })),
      { name: "gateway-conduit-collars" }
    );
    ctx.registerPart({
      partId: "gateway-conduit-collars",
      label: "Ingress Conduit Bank",
      role: "connector",
      object: collars,
      explodedOffset: [0, 0.28, 0.32],
      stage: 1,
    });

    // 5. Windowed Security Perimeter Housing (Beveled Deck + Front/Rear Portal Frames + Canopy merged)
    const casingGroup = new THREE.Group();
    casingGroup.name = "gateway-outer-casing";
    const casingH = bodyH * 0.88;
    const deckH = 0.11;
    const canopyH = 0.11;
    const portalH = Math.max(
      0.24,
      casingH - deckH - canopyH - COPLANAR_SEPARATION_EPSILON * 2
    );
    const portalY =
      bodyBaseY + deckH + portalH * 0.5 + COPLANAR_SEPARATION_EPSILON;

    const baseDeckGeo = assets.getBeveledBoxGeometry(w * 0.92, deckH, d * 0.88, 0.02, 2);
    const portalFrameGeo = assets.getRoundedFrameGeometry(
      w * 0.9,
      portalH,
      0.11,
      0.13
    );
    const canopyGeo = assets.getBeveledBoxGeometry(w * 0.9, canopyH, d * 0.86, 0.02, 2);
    const mergedGatewayShellGeo = joinGeometries(
      [
        { geometry: baseDeckGeo, position: [0, bodyBaseY + deckH * 0.5, 0] },
        { geometry: portalFrameGeo, position: [0, portalY, d * 0.38] },
        { geometry: portalFrameGeo, position: [0, portalY, -d * 0.38] },
        {
          geometry: canopyGeo,
          position: [
            0,
            bodyBaseY + deckH + portalH + canopyH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
            0,
          ],
        },
      ],
      ctx.resources,
      { groundToZero: false, layerSeparation: 0 }
    );
    casingGroup.add(
      ctx.createOutlinedPart(mergedGatewayShellGeo, shellMaterial, {
        name: "gateway-casing-merged",
        isShell: true,
      })
    );

    const sideGlass = assets.getBoxGeometry(0.018, portalH * 0.72, d * 0.56);
    const mergedGlassGeo = joinGeometries(
      [
        { geometry: sideGlass, position: [-(w * 0.44), portalY, 0] },
        { geometry: sideGlass, position: [w * 0.44, portalY, 0] },
      ],
      ctx.resources,
      { groundToZero: false, layerSeparation: 0 }
    );
    casingGroup.add(
      ctx.createOutlinedPart(mergedGlassGeo, assets.getToonMaterial("panelGlass"), {
        name: "gateway-glass-panels",
        includeEdges: false,
        silhouette: false,
        castShadow: false,
        receiveShadow: false,
      })
    );

    ctx.registerPart({
      partId: "gateway-outer-casing",
      label: "Gateway Perimeter Housing",
      role: "casing",
      object: casingGroup,
      explodedOffset: [0, 1.32, 0],
      stage: 3,
    });
  },
};

export const ENTRY_PRIMITIVE_SPECS: readonly PrimitiveBuildSpec[] = [
  CLIENT_CLUSTER_SPEC,
  DNS_RESOLVER_SPEC,
  CDN_EDGE_SPEC,
  API_GATEWAY_SPEC,
];

export type EntryPrimitiveType = Extract<
  PrimitiveType,
  "ClientCluster" | "DNSResolver" | "CDNEdge" | "APIGateway"
>;
