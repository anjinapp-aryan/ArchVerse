import * as THREE from "three";
import type { PrimitiveBuildSpec } from "../primitiveBuilder";
import type { PrimitiveType } from "../primitiveTypes";
import {
  INFRA_ACCENT,
  INFRA_TONES,
  addRackServer,
  addSwitchUnit,
  buildRackFrame,
  resolveInfraAccent,
} from "./infraModels";
import {
  INFRA_GREEN,
  addAntenna,
  addApplianceChassis,
  addDisplay,
  addLaptop,
  addLedBar,
  addMonitor,
  addPhone,
  addPortRow,
  firstBay,
  stackUnits,
} from "./infraModelsNetwork";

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
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.client);
    const sizeKey = `${w.toFixed(2)}x${dimensions.height.toFixed(2)}x${d.toFixed(2)}:${accent}`;
    const plateH = 0.1;
    const deskY = bodyBaseY + plateH + 0.03;

    // 1. Shared desk / base plate (main outer silhouette: casts the shadow).
    const base = ctx.createDetailPart(
      `cc-base:${sizeKey}`,
      (kit) => {
        kit.bevelBox(w * 0.94, plateH, d * 0.9, [0, bodyBaseY + plateH * 0.5, 0], INFRA_TONES.body, { edges: true, bevel: 0.025 });
        kit.bevelBox(w * 0.84, 0.03, d * 0.78, [0, bodyBaseY + plateH + 0.015, 0], INFRA_TONES.caddy, { bevel: 0.01 });
        kit.box(w * 0.9, 0.018, 0.02, [0, bodyBaseY + plateH * 0.5, d * 0.45 + 0.01], accent, { glow: 0.7 });
      },
      { name: "client-base-plate", castShadow: true }
    );
    ctx.registerPart({
      partId: "client-base-plate",
      label: "Cluster Base Plate",
      role: "casing",
      object: base,
      explodedOffset: [0, 0.14, 0],
      stage: 1,
    });

    // 2. Client endpoints: two monitors, a laptop and a phone.
    const terminals = ctx.createDetailPart(
      `cc-terminals:${sizeKey}`,
      (kit) => {
        addMonitor(kit, { x: -w * 0.28, z: -d * 0.2, baseY: deskY, width: 0.56, height: 0.4, accent });
        addMonitor(kit, { x: w * 0.04, z: -d * 0.24, baseY: deskY, width: 0.56, height: 0.4, accent });
        kit.bevelBox(0.4, 0.03, 0.14, [-w * 0.28, deskY + 0.015, -d * 0.2 + 0.2], INFRA_TONES.bezel, { bevel: 0.008 });
        kit.bevelBox(0.4, 0.03, 0.14, [w * 0.04, deskY + 0.015, -d * 0.24 + 0.2], INFRA_TONES.bezel, { bevel: 0.008 });
        addLaptop(kit, { x: -w * 0.2, z: d * 0.2, baseY: deskY, width: 0.5, depth: 0.34, accent });
        addPhone(kit, w * 0.14, d * 0.22, deskY, 0.3, accent);
      },
      { name: "client-terminals" }
    );
    ctx.registerPart({
      partId: "client-terminals",
      label: "Client Workstations, Laptop & Phone",
      role: "core",
      object: terminals,
      explodedOffset: [0, 0.65, 0],
      stage: 2,
    });

    // 3. HTTP uplink hub: small router feeding the output port on +X.
    const hubX = w * 0.34;
    const uplink = ctx.createDetailPart(
      `cc-uplink:${sizeKey}`,
      (kit) => {
        const hubH = 0.18;
        const hubD = d * 0.5;
        kit.bevelBox(0.24, hubH, hubD, [hubX, deskY + hubH * 0.5, 0], INFRA_TONES.bezel, { edges: true, bevel: 0.014 });
        kit.box(0.2, 0.014, hubD * 0.9, [hubX, deskY + hubH + 0.004, 0], accent, { glow: 0.5 });
        for (let i = 0; i < 4; i++) {
          const pz = -hubD * 0.34 + (hubD * 0.68 * i) / 3;
          kit.box(0.02, hubH * 0.34, 0.07, [hubX + 0.12, deskY + hubH * 0.4, pz], INFRA_TONES.port);
          kit.box(0.02, 0.022, 0.03, [hubX + 0.12, deskY + hubH * 0.72, pz], i % 2 === 0 ? INFRA_TONES.ledIdle : INFRA_TONES.ledAmber, {
            glow: 1.1,
            status: i % 2 === 0,
          });
        }
        addAntenna(kit, [hubX - 0.06, deskY + hubH, -hubD * 0.38], 0.2, INFRA_TONES.lcd);
        addAntenna(kit, [hubX - 0.06, deskY + hubH, hubD * 0.38], 0.2, INFRA_TONES.lcd);
      },
      { name: "http-uplink-bus" }
    );
    ctx.registerPart({
      partId: "http-uplink-bus",
      label: "HTTP Uplink Router",
      role: "connector",
      object: uplink,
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
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.network);

    // Phase 16: resolver cabinet: TTL-cache resolver server over Root / TLD /
    // Authoritative tier units, with an antenna array on the roof.
    const antH = 0.38;
    const cabW = w * 0.86;
    const cabD = d * 0.78;
    const cabH = h - bodyBaseY - 0.05 - antH;
    const frame = buildRackFrame(ctx, {
      width: cabW,
      height: cabH,
      depth: cabD,
      baseY: bodyBaseY,
      bays: 1,
    });
    const span = frame.innerTop - frame.innerBottom;
    const bay = firstBay(frame);
    const uw = bay.width - 0.01;
    const z = frame.frontZ;
    const cd = frame.innerDepth * 0.82;
    const slots = stackUnits(frame.innerBottom, span, 0.012, [0.34, 0.22, 0.22, 0.22]);
    const sizeKey = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${accent}`;

    // 1. TTL zone-cache resolver server.
    const core = ctx.createDetailPart(
      `dns-core:${sizeKey}`,
      (kit) => {
        const s = slots[0];
        addRackServer(kit, {
          center: [bay.x, s.cy, z],
          width: uw,
          height: s.h,
          depth: cd,
          accent,
          drives: 4,
          driveRows: 2,
          ventSlats: 6,
        });
      },
      { name: "zone-cache-core" }
    );
    ctx.registerPart({
      partId: "zone-cache-core",
      label: "TTL Zone Cache Resolver",
      role: "core",
      object: core,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Root / TLD / Authoritative tier units.
    const tiers = ctx.createDetailPart(
      `dns-tiers:${sizeKey}`,
      (kit) => {
        for (let i = 1; i <= 3; i++) {
          const s = slots[i];
          if (!s) continue;
          const face = addApplianceChassis(kit, {
            center: [bay.x, s.cy, z],
            width: uw,
            height: s.h,
            depth: cd,
            accent,
            edges: false,
          });
          // Tier depth shown by the number of lit segments (Root=1 ... Auth=3).
          addLedBar(kit, {
            start: [face.left + 0.07, s.cy, face.faceZ],
            count: i,
            pitch: 0.11,
            size: 0.08,
            color: accent,
          });
          addPortRow(kit, {
            start: [bay.x + uw * 0.02, s.cy - s.h * 0.08, face.faceZ],
            count: 8,
            pitch: 0.1,
            portW: 0.07,
            portH: s.h * 0.34,
          });
        }
      },
      { name: "lookup-tier-plates", edges: false }
    );
    ctx.registerPart({
      partId: "lookup-tier-plates",
      label: "Hierarchical Lookup Tiers (Root/TLD/Auth)",
      role: "internal",
      object: tiers,
      explodedOffset: [0, 0.88, 0],
      stage: 2,
    });

    // 3. Cabinet frame (X-Ray shell).
    const shell = new THREE.Group();
    shell.name = "dns-tower-shell";
    shell.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "dns-cabinet-frame",
        isShell: true,
        silhouette: true,
      })
    );
    ctx.registerPart({
      partId: "dns-tower-shell",
      label: "Resolver Cabinet Frame",
      role: "casing",
      object: shell,
      explodedOffset: [0, 1.38, 0],
      stage: 3,
    });

    // 4. Anycast antenna array on the roof.
    const roofY = frame.innerTop + 0.08;
    const antennas = ctx.createDetailPart(
      `dns-antennas:${sizeKey}`,
      (kit) => {
        addAntenna(kit, [-cabW * 0.28, roofY, 0], antH * 0.85, accent);
        addAntenna(kit, [0, roofY, 0], antH, accent);
        addAntenna(kit, [cabW * 0.28, roofY, 0], antH * 0.85, accent);
      },
      { name: "resolver-beacon-fin", edges: false }
    );
    ctx.registerPart({
      partId: "resolver-beacon-fin",
      label: "Anycast Antenna Array",
      role: "connector",
      object: antennas,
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
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.network);

    // Phase 16: edge PoP cabinet: three cache servers under an edge switch,
    // with sector antennas on the roof.
    const roofH = 0.34;
    const cabW = w * 0.86;
    const cabD = d * 0.78;
    const cabH = h - bodyBaseY - 0.05 - roofH;
    const frame = buildRackFrame(ctx, {
      width: cabW,
      height: cabH,
      depth: cabD,
      baseY: bodyBaseY,
      bays: 1,
    });
    const span = frame.innerTop - frame.innerBottom;
    const bay = firstBay(frame);
    const uw = bay.width - 0.01;
    const z = frame.frontZ;
    const cd = frame.innerDepth * 0.82;
    const slots = stackUnits(frame.innerBottom, span, 0.012, [0.27, 0.27, 0.27, 0.19]);
    const sizeKey = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${accent}`;

    // 1. Edge cache servers (x3).
    const cache = ctx.createDetailPart(
      `cdn-cache:${sizeKey}`,
      (kit) => {
        for (let i = 0; i < 3; i++) {
          const s = slots[i];
          if (!s) continue;
          addRackServer(kit, {
            center: [bay.x, s.cy, z],
            width: uw,
            height: s.h,
            depth: cd,
            accent,
            drives: 4,
            driveRows: 2,
            ventSlats: 6,
          });
        }
      },
      { name: "edge-cache-buffer" }
    );
    ctx.registerPart({
      partId: "edge-cache-buffer",
      label: "Edge Cache Servers (x3)",
      role: "core",
      object: cache,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Edge switch + roof sector antennas (transceiver array).
    const roofY = frame.innerTop + 0.08;
    const transceivers = ctx.createDetailPart(
      `cdn-transceiver:${sizeKey}`,
      (kit) => {
        const s = slots[3];
        addSwitchUnit(kit, {
          center: [bay.x, s.cy, z],
          width: uw,
          height: s.h,
          depth: cd,
          accent,
          ports: 12,
          rows: 2,
        });
        for (const x of [-cabW * 0.3, 0, cabW * 0.3]) {
          kit.box(0.2, roofH * 0.8, 0.05, [x, roofY + roofH * 0.45, cabD * 0.1], INFRA_TONES.bezel);
          kit.box(0.15, roofH * 0.62, 0.02, [x, roofY + roofH * 0.45, cabD * 0.1 + 0.035], accent, { glow: 0.55 });
          kit.box(0.03, 0.03, 0.03, [x, roofY + roofH * 0.9, cabD * 0.1 + 0.04], INFRA_TONES.ledIdle, {
            glow: 1.3,
            status: true,
          });
        }
      },
      { name: "pop-transceiver-ring", edges: false }
    );
    ctx.registerPart({
      partId: "pop-transceiver-ring",
      label: "Edge Switch & Transceiver Array",
      role: "internal",
      object: transceivers,
      explodedOffset: [0, 0.84, 0],
      stage: 2,
    });

    // 3. Cabinet frame (X-Ray shell).
    const hexGroup = new THREE.Group();
    hexGroup.name = "cdn-hex-shell";
    hexGroup.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "cdn-pop-frame",
        isShell: true,
        silhouette: true,
      })
    );
    ctx.registerPart({
      partId: "cdn-hex-shell",
      label: "PoP Cabinet Frame",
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
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.network);

    // Phase 16: API gateway rack. Ingress patch panel, auth module, rate-limit
    // module and the routing core with egress ports.
    const cabW = w * 0.88;
    const cabD = d * 0.78;
    const cabH = h - bodyBaseY - 0.05;
    const frame = buildRackFrame(ctx, {
      width: cabW,
      height: cabH,
      depth: cabD,
      baseY: bodyBaseY,
      bays: 1,
    });
    const span = frame.innerTop - frame.innerBottom;
    const bay = firstBay(frame);
    const uw = bay.width - 0.01;
    const z = frame.frontZ;
    const cd = frame.innerDepth * 0.82;
    const [patch, auth, rate, route] = stackUnits(frame.innerBottom, span, 0.012, [0.2, 0.2, 0.2, 0.4]);
    const sizeKey = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${accent}`;

    // 1. Ingress patch panel.
    const collars = ctx.createDetailPart(
      `gw-patch:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, patch.cy, z],
          width: uw,
          height: patch.h,
          depth: cd,
          accent,
        });
        for (const row of [0, 1]) {
          addPortRow(kit, {
            start: [face.left + 0.08, patch.cy + patch.h * (0.2 - row * 0.4), face.faceZ],
            count: 14,
            pitch: (face.right - face.left - 0.16) / 13,
            portW: 0.08,
            portH: patch.h * 0.22,
          });
        }
      },
      { name: "gateway-conduit-collars" }
    );
    ctx.registerPart({
      partId: "gateway-conduit-collars",
      label: "Ingress Port Panel",
      role: "connector",
      object: collars,
      explodedOffset: [0, 0.28, 0.32],
      stage: 1,
    });

    // 2. Auth verification module.
    const authPart = ctx.createDetailPart(
      `gw-auth:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, auth.cy, z],
          width: uw,
          height: auth.h,
          depth: cd,
          accent: INFRA_GREEN,
          edges: false,
        });
        // Padlock glyph on a status display.
        addDisplay(kit, [face.left + 0.2, auth.cy, face.faceZ], 0.3, auth.h * 0.6, INFRA_GREEN);
        kit.box(0.06, 0.05, 0.026, [face.left + 0.2, auth.cy - auth.h * 0.08, face.faceZ + 0.026], INFRA_TONES.cavity);
        kit.box(0.04, 0.05, 0.026, [face.left + 0.2, auth.cy + auth.h * 0.1, face.faceZ + 0.026], INFRA_TONES.cavity);
        addLedBar(kit, {
          start: [bay.x + 0.1, auth.cy, face.faceZ],
          count: 10,
          pitch: 0.1,
          size: 0.05,
          color: INFRA_GREEN,
          statusEvery: 3,
        });
      },
      { name: "gateway-auth-plate", edges: false }
    );
    ctx.registerPart({
      partId: "gateway-auth-plate",
      label: "Auth Verification Module",
      role: "internal",
      object: authPart,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 3. Rate-limit throttle module: bar gauge.
    const ratePart = ctx.createDetailPart(
      `gw-rate:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, rate.cy, z],
          width: uw,
          height: rate.h,
          depth: cd,
          accent: INFRA_TONES.ledAmber,
          edges: false,
        });
        const n = 16;
        const pitch = (face.right - face.left - 0.2) / n;
        for (let i = 0; i < n; i++) {
          const bh = rate.h * (0.18 + 0.5 * (i / (n - 1)));
          kit.box(pitch * 0.62, bh, 0.02, [face.left + 0.1 + pitch * (i + 0.5), rate.cy - rate.h * 0.3 + bh * 0.5, face.faceZ + 0.014], INFRA_TONES.ledAmber, {
            glow: 0.35 + 0.65 * (i / (n - 1)),
          });
        }
      },
      { name: "gateway-ratelimit-plate", edges: false }
    );
    ctx.registerPart({
      partId: "gateway-ratelimit-plate",
      label: "Rate-Limit Throttle Module",
      role: "internal",
      object: ratePart,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 4. Routing core: policy LEDs, display and egress ports.
    const routing = ctx.createDetailPart(
      `gw-route:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, route.cy, z],
          width: uw,
          height: route.h,
          depth: cd,
          accent,
        });
        addDisplay(kit, [face.left + 0.28, route.cy + route.h * 0.12, face.faceZ], 0.45, route.h * 0.42);
        addLedBar(kit, {
          start: [face.left + 0.1, route.cy - route.h * 0.28, face.faceZ],
          count: 8,
          pitch: 0.085,
          size: 0.04,
          color: accent,
          statusEvery: 2,
        });
        // Egress port bank (routed HTTP + control plane).
        addPortRow(kit, {
          start: [bay.x + 0.15, route.cy + route.h * 0.18, face.faceZ],
          count: 8,
          pitch: (face.right - bay.x - 0.25) / 7,
          portW: 0.09,
          portH: route.h * 0.2,
        });
        addPortRow(kit, {
          start: [bay.x + 0.15, route.cy - route.h * 0.2, face.faceZ],
          count: 8,
          pitch: (face.right - bay.x - 0.25) / 7,
          portW: 0.09,
          portH: route.h * 0.2,
        });
      },
      { name: "gateway-routing-plate" }
    );
    ctx.registerPart({
      partId: "gateway-routing-plate",
      label: "Routing Core & Egress Ports",
      role: "core",
      object: routing,
      explodedOffset: [0.36, 0.96, 0],
      stage: 2,
    });

    // 5. Cabinet frame (X-Ray shell).
    const casing = new THREE.Group();
    casing.name = "gateway-outer-casing";
    casing.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "gateway-casing-frame",
        isShell: true,
        silhouette: true,
      })
    );
    ctx.registerPart({
      partId: "gateway-outer-casing",
      label: "Gateway Rack Frame",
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
