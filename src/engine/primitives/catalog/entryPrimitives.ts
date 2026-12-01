import * as THREE from "three";
import { COPLANAR_SEPARATION_EPSILON } from "../geometryFactory";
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
      "Three workstation terminal units mounted on a shared telemetry base plate feeding an HTTP uplink bar.",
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

    // 1. Cluster base plate
    const plateH = 0.1;
    const basePlate = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.92, plateH, d * 0.88),
      assets.getToonMaterial("slate"),
      { name: "client-base-plate" }
    );
    basePlate.position.set(0, bodyBaseY + plateH * 0.5, 0);
    ctx.registerPart({
      partId: "client-base-plate",
      label: "Cluster Base Plate",
      role: "casing",
      object: basePlate,
      explodedOffset: [0, 0.14, 0],
      stage: 1,
    });

    const plateTopY = bodyBaseY + plateH + COPLANAR_SEPARATION_EPSILON;

    // 2. Three clustered client terminals (instanced stands + screens + decks)
    const terminalOffsets: readonly (readonly [number, number, number])[] = [
      [-w * 0.27, 0, -d * 0.14],
      [0, 0, d * 0.16],
      [w * 0.27, 0, -d * 0.14],
    ];

    const terminalGroup = new THREE.Group();
    terminalGroup.name = "client-terminals";

    const deckH = 0.08;
    const deckGeo = assets.getBoxGeometry(0.46, deckH, 0.38);
    const deckInstanced = ctx.createInstancedPart(
      deckGeo,
      assets.getToonMaterial("chassis"),
      terminalOffsets.map(([x, , z]) => ({
        position: [x, plateTopY + deckH * 0.5, z + 0.04],
      })),
      { name: "terminal-decks" }
    );
    terminalGroup.add(deckInstanced);

    const standH = h * 0.24;
    const standGeo = assets.getBoxGeometry(0.1, standH, 0.1);
    const standInstanced = ctx.createInstancedPart(
      standGeo,
      assets.getToonMaterial("darkTrim"),
      terminalOffsets.map(([x, , z]) => ({
        position: [x, plateTopY + deckH + standH * 0.5 + 0.002, z - 0.06],
      })),
      { name: "terminal-stands" }
    );
    terminalGroup.add(standInstanced);

    const screenH = h * 0.42;
    const screenGeo = assets.getBoxGeometry(0.48, screenH, 0.06);
    const screenY = plateTopY + deckH + standH + screenH * 0.48;
    const screenInstanced = ctx.createInstancedPart(
      screenGeo,
      assets.getToonMaterial("alloy"),
      terminalOffsets.map(([x, , z]) => ({
        position: [x, screenY, z - 0.03],
        rotation: [-0.08, 0, 0],
      })),
      { name: "terminal-screens" }
    );
    terminalGroup.add(screenInstanced);

    const bezelGeo = assets.getBoxGeometry(0.38, screenH * 0.72, 0.02);
    const bezelInstanced = ctx.createInstancedPart(
      bezelGeo,
      assets.getToonMaterial(accentPalette),
      terminalOffsets.map(([x, , z]) => ({
        position: [x, screenY, z + 0.012],
        rotation: [-0.08, 0, 0],
      })),
      { name: "terminal-displays", includeEdges: false }
    );
    terminalGroup.add(bezelInstanced);

    ctx.registerPart({
      partId: "client-terminals",
      label: "Client Terminals (x3)",
      role: "core",
      object: terminalGroup,
      explodedOffset: [0, 0.65, 0],
      stage: 2,
    });

    // 3. Egress HTTP uplink aggregator bar
    const busH = 0.12;
    const uplinkBus = ctx.createOutlinedPart(
      assets.getBoxGeometry(0.18, busH, d * 0.52),
      assets.getToonMaterial("copper"),
      { name: "http-uplink-bus" }
    );
    uplinkBus.position.set(w * 0.39, plateTopY + busH * 0.5, 0);
    ctx.registerPart({
      partId: "http-uplink-bus",
      label: "HTTP Uplink Aggregator",
      role: "connector",
      object: uplinkBus,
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
      "Stepped lookup tower casing enclosing a cylindrical zone cache core and 3 hierarchical resolution tier plates.",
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

    // 1. Internal Zone Cache Core
    const coreH = bodyH * 0.56;
    const coreRadius = Math.min(w, d) * 0.2;
    const zoneCore = ctx.createOutlinedPart(
      assets.getCylinderGeometry(coreRadius, coreRadius, coreH, 20),
      assets.getToonMaterial(accentPalette),
      { name: "zone-cache-core" }
    );
    zoneCore.position.set(0, bodyBaseY + coreH * 0.5 + 0.08, 0);
    ctx.registerPart({
      partId: "zone-cache-core",
      label: "Zone Cache Core",
      role: "core",
      object: zoneCore,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Layered Lookup Tier Plates (Root / TLD / Authoritative)
    const tierPlateGeo = assets.getBoxGeometry(w * 0.62, 0.08, d * 0.62);
    const tierYPositions = [
      bodyBaseY + bodyH * 0.22,
      bodyBaseY + bodyH * 0.46,
      bodyBaseY + bodyH * 0.7,
    ];
    const lookupTiers = ctx.createInstancedPart(
      tierPlateGeo,
      assets.getToonMaterial("alloy"),
      tierYPositions.map((y, idx) => ({
        position: [0, y, 0],
        scale: [1 - idx * 0.1, 1, 1 - idx * 0.1],
      })),
      { name: "lookup-tier-plates" }
    );
    ctx.registerPart({
      partId: "lookup-tier-plates",
      label: "Hierarchical Lookup Tiers",
      role: "internal",
      object: lookupTiers,
      explodedOffset: [0, 0.88, 0],
      stage: 2,
    });

    // 3. Outer Layered Tower Casing (X-Ray shell)
    const shellGroup = new THREE.Group();
    shellGroup.name = "dns-tower-shell";
    const lowerShellH = bodyH * 0.54;
    const upperShellH = bodyH * 0.34;
    const lowerShell = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.88, lowerShellH, d * 0.88),
      shellMaterial,
      { name: "tower-lower-casing", isShell: true }
    );
    lowerShell.position.set(0, bodyBaseY + lowerShellH * 0.5, 0);
    shellGroup.add(lowerShell);

    const upperShell = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.68, upperShellH, d * 0.68),
      shellMaterial,
      { name: "tower-upper-casing", isShell: true }
    );
    upperShell.position.set(
      0,
      bodyBaseY + lowerShellH + upperShellH * 0.5 + 0.01,
      0
    );
    shellGroup.add(upperShell);

    ctx.registerPart({
      partId: "dns-tower-shell",
      label: "Lookup Tower Housing",
      role: "casing",
      object: shellGroup,
      explodedOffset: [0, 1.38, 0],
      stage: 3,
    });

    // 4. Top Resolver Beacon Fin
    const finH = bodyH * 0.1;
    const topFin = ctx.createOutlinedPart(
      assets.getCylinderGeometry(0.06, 0.16, finH, 12),
      assets.getToonMaterial("copper"),
      { name: "resolver-beacon-fin" }
    );
    topFin.position.set(
      0,
      bodyBaseY + lowerShellH + upperShellH + finH * 0.5 + 0.02,
      0
    );
    ctx.registerPart({
      partId: "resolver-beacon-fin",
      label: "Anycast Beacon Fin",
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
      "Hexagonal edge PoP shell enclosing an internal edge cache buffer drum and radial transceiver collar.",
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

    // 1. Internal Edge Cache Buffer Drum
    const bufferH = bodyH * 0.58;
    const bufferR = hexRadius * 0.45;
    const cacheBuffer = ctx.createOutlinedPart(
      assets.getCylinderGeometry(bufferR, bufferR, bufferH, 20),
      assets.getToonMaterial("accentEmerald"),
      { name: "edge-cache-buffer" }
    );
    cacheBuffer.position.set(0, bodyBaseY + bufferH * 0.5 + 0.08, 0);
    ctx.registerPart({
      partId: "edge-cache-buffer",
      label: "Edge Cache Buffer",
      role: "core",
      object: cacheBuffer,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Internal PoP Routing Ring + 6 Transceiver Fins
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
      const angle = (i / 6) * Math.PI * 2;
      const r = hexRadius * 0.66;
      return {
        position: [
          Math.cos(angle) * r,
          bodyBaseY + bodyH * 0.52,
          Math.sin(angle) * r,
        ] as const,
        rotation: [0, -angle, 0] as const,
      };
    });
    const finGeo = assets.getBoxGeometry(0.12, bodyH * 0.34, 0.06);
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
      label: "Edge Transceiver Array",
      role: "internal",
      object: routingGroup,
      explodedOffset: [0, 0.84, 0],
      stage: 2,
    });

    // 3. Hexagonal Outer PoP Shell (6 radial segments)
    const hexShellH = bodyH * 0.88;
    const hexShell = ctx.createOutlinedPart(
      assets.getCylinderGeometry(hexRadius, hexRadius * 1.04, hexShellH, 6),
      shellMaterial,
      { name: "cdn-hex-shell", isShell: true }
    );
    hexShell.position.set(0, bodyBaseY + hexShellH * 0.5, 0);
    ctx.registerPart({
      partId: "cdn-hex-shell",
      label: "Hexagonal PoP Housing",
      role: "casing",
      object: hexShell,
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
      "Perimeter housing enclosing vertical Auth verification, Rate-Limit throttle, and Routing matrix plates.",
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
    const plateY = bodyBaseY + plateH * 0.5 + 0.1;

    // 1. Auth Verification Plate
    const authPlate = ctx.createOutlinedPart(
      assets.getBoxGeometry(0.14, plateH, d * 0.66),
      assets.getToonMaterial("accentEmerald"),
      { name: "gateway-auth-plate" }
    );
    authPlate.position.set(-w * 0.24, plateY, 0);
    ctx.registerPart({
      partId: "gateway-auth-plate",
      label: "Auth Verification Plate",
      role: "internal",
      object: authPlate,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 2. Rate-Limit Throttle Plate
    const ratePlate = ctx.createOutlinedPart(
      assets.getBoxGeometry(0.14, plateH, d * 0.66),
      assets.getToonMaterial("accentAmber"),
      { name: "gateway-ratelimit-plate" }
    );
    ratePlate.position.set(0, plateY, 0);
    ctx.registerPart({
      partId: "gateway-ratelimit-plate",
      label: "Rate-Limit Plate",
      role: "internal",
      object: ratePlate,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Routing Matrix Plate
    const routingPlate = ctx.createOutlinedPart(
      assets.getBoxGeometry(0.16, plateH, d * 0.66),
      assets.getToonMaterial(accentPalette),
      { name: "gateway-routing-plate" }
    );
    routingPlate.position.set(w * 0.24, plateY, 0);
    ctx.registerPart({
      partId: "gateway-routing-plate",
      label: "Routing Matrix Plate",
      role: "core",
      object: routingPlate,
      explodedOffset: [0.36, 0.96, 0],
      stage: 2,
    });

    // 4. Instanced Gateway Conduit Collars along front bezel
    const collarGeo = assets.getBoxGeometry(0.16, 0.12, 0.08);
    const collars = ctx.createInstancedPart(
      collarGeo,
      assets.getToonMaterial("copper"),
      [-0.36, -0.12, 0.12, 0.36].map((x) => ({
        position: [x, bodyBaseY + 0.18, d * 0.41],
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

    // 5. Outer Gateway Casing (X-Ray shell)
    const casingH = bodyH * 0.88;
    const casing = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.9, casingH, d * 0.86),
      shellMaterial,
      { name: "gateway-outer-casing", isShell: true }
    );
    casing.position.set(0, bodyBaseY + casingH * 0.5, 0);
    ctx.registerPart({
      partId: "gateway-outer-casing",
      label: "Gateway Outer Casing",
      role: "casing",
      object: casing,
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
