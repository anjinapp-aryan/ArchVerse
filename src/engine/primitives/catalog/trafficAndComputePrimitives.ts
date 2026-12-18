import * as THREE from "three";
import type { PrimitiveBuildSpec } from "../primitiveBuilder";
import type { PrimitiveType } from "../primitiveTypes";
import {
  INFRA_ACCENT,
  INFRA_TONES,
  addPowerUnit,
  addRackServer,
  addSwitchUnit,
  buildRackFrame,
  resolveInfraAccent,
} from "./infraModels";
import {
  INFRA_GREEN,
  addApplianceChassis,
  addDisplay,
  addLedBar,
  addPortRow,
  addVentBand,
  addWorkerBlade,
  firstBay,
  stackUnits,
} from "./infraModelsNetwork";

export const LOAD_BALANCER_SPEC: PrimitiveBuildSpec = {
  type: "LoadBalancer",
  category: "traffic",
  defaultDisplayName: "Load Balancer",
  defaultDimensions: { width: 2.2, height: 1.65, depth: 1.8 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentBlue",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Distributes incoming L4/L7 traffic across healthy backend pools using active health probes and weighted routing.",
    domainTags: ["traffic", "load-balancer", "l7", "health-check"],
    scalingNotes: "Active-active VIP pairs or BGP ECMP horizontal tier.",
    internalSummary:
      "Open-bay L7 rack frame housing a blue frontend VIP listener, emerald health probe unit, and split copper Pool A / Pool B distribution manifold.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.45;
    return [
      {
        id: "in-http",
        label: "VIP HTTP In",
        portType: "http",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 400,
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-a",
        label: "Pool A Out",
        portType: "http",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, -0.36],
        normal: [1, 0, 0],
        capacity: 200,
        compatibleWith: ["http"],
      },
      {
        id: "out-b",
        label: "Pool B Out",
        portType: "http",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0.36],
        normal: [1, 0, 0],
        capacity: 200,
        compatibleWith: ["http"],
      },
      {
        id: "out-net",
        label: "Discovery Probe Net",
        portType: "network",
        direction: "output",
        localPosition: [0, portY, dims.depth * 0.5],
        normal: [0, 0, 1],
        capacity: 120,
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

    // Phase 16: L7 load-balancer cabinet. Frontend VIP appliance, health-probe
    // unit and a distribution backplane fanning out to Pool A / Pool B.
    const cabW = w * 0.88;
    const cabD = d * 0.74;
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
    const [listenerSlot, probeSlot, poolSlot] = stackUnits(frame.innerBottom, span, 0.012, [0.38, 0.25, 0.37]);
    const sizeKey = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${accent}`;

    // 1. Frontend VIP listener appliance.
    const listener = ctx.createDetailPart(
      `lb-listener:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, listenerSlot.cy, z],
          width: uw,
          height: listenerSlot.h,
          depth: cd,
          accent,
        });
        const pitch = 0.1;
        for (const row of [0, 1]) {
          addPortRow(kit, {
            start: [face.left + 0.07, listenerSlot.cy + listenerSlot.h * (0.2 - row * 0.3), face.faceZ],
            count: 8,
            pitch,
            portW: 0.07,
            portH: listenerSlot.h * 0.18,
          });
        }
        addDisplay(kit, [bay.x + uw * 0.1, listenerSlot.cy, face.faceZ], uw * 0.2, listenerSlot.h * 0.5);
        addVentBand(kit, [face.right - uw * 0.14, listenerSlot.cy, face.faceZ], uw * 0.2, listenerSlot.h * 0.6, 6);
      },
      { name: "frontend-listener" }
    );
    ctx.registerPart({
      partId: "frontend-listener",
      label: "Frontend VIP Listener",
      role: "internal",
      object: listener,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 2. Health-probe unit with a live probe LED bank.
    const probe = ctx.createDetailPart(
      `lb-probe:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, probeSlot.cy, z],
          width: uw,
          height: probeSlot.h,
          depth: cd,
          accent: INFRA_GREEN,
          edges: false,
        });
        addLedBar(kit, {
          start: [face.left + 0.08, probeSlot.cy + probeSlot.h * 0.16, face.faceZ],
          count: 14,
          pitch: 0.095,
          size: 0.045,
          color: INFRA_GREEN,
          statusEvery: 2,
        });
        addLedBar(kit, {
          start: [face.left + 0.08, probeSlot.cy - probeSlot.h * 0.2, face.faceZ],
          count: 14,
          pitch: 0.095,
          size: 0.03,
          color: INFRA_TONES.ledAmber,
          statusEvery: 3,
        });
        addDisplay(kit, [face.right - 0.2, probeSlot.cy, face.faceZ], 0.28, probeSlot.h * 0.5, INFRA_GREEN);
      },
      { name: "health-probe-module", edges: false }
    );
    ctx.registerPart({
      partId: "health-probe-module",
      label: "Health Probe Module",
      role: "internal",
      object: probe,
      explodedOffset: [0, 0.84, 0.24],
      stage: 2,
    });

    // 3. Distribution backplane: fan-out to Pool A / Pool B.
    const pool = ctx.createDetailPart(
      `lb-pool:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, poolSlot.cy, z],
          width: uw,
          height: poolSlot.h,
          depth: cd,
          accent,
        });
        const cy = poolSlot.cy;
        // Fan-out bus: trunk, two branches and glowing nodes.
        kit.box(uw * 0.16, 0.03, 0.02, [bay.x, cy + poolSlot.h * 0.12, face.faceZ + 0.012], accent, { glow: 1.0 });
        kit.box(uw * 0.64, 0.02, 0.02, [bay.x, cy + poolSlot.h * 0.28, face.faceZ + 0.012], accent, { glow: 0.9 });
        for (const side of [-1, 1] as const) {
          const gx = bay.x + side * uw * 0.3;
          kit.box(0.02, poolSlot.h * 0.18, 0.02, [gx, cy + poolSlot.h * 0.19, face.faceZ + 0.012], accent, { glow: 0.9 });
          addPortRow(kit, {
            start: [gx - 0.27, cy - poolSlot.h * 0.12, face.faceZ],
            count: 6,
            pitch: 0.108,
            portW: 0.08,
            portH: poolSlot.h * 0.2,
          });
        }
        kit.box(0.05, 0.05, 0.022, [bay.x, cy - poolSlot.h * 0.1, face.faceZ + 0.012], INFRA_TONES.ledAmber, {
          glow: 1.0,
        });
      },
      { name: "routing-pool-bar" }
    );
    ctx.registerPart({
      partId: "routing-pool-bar",
      label: "Split Routing Manifold (Pool A/B)",
      role: "core",
      object: pool,
      explodedOffset: [0.34, 0.6, 0],
      stage: 2,
    });

    // 4. Cabinet frame (X-Ray shell).
    const casing = new THREE.Group();
    casing.name = "lb-outer-casing";
    casing.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "lb-rack-frame-merged",
        isShell: true,
        silhouette: true,
      })
    );
    ctx.registerPart({
      partId: "lb-outer-casing",
      label: "Load Balancer Rack Frame",
      role: "casing",
      object: casing,
      explodedOffset: [0, 1.25, 0],
      stage: 3,
    });
  },
};

export const SERVICE_DISCOVERY_SPEC: PrimitiveBuildSpec = {
  type: "ServiceDiscovery",
  category: "traffic",
  defaultDisplayName: "Service Discovery",
  defaultDimensions: { width: 1.75, height: 2.2, depth: 1.75 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentAmber",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Maintains live service instance endpoints, health leases, and metadata catalogs via consensus heartbeats.",
    domainTags: ["discovery", "registry", "heartbeat", "consul"],
    scalingNotes: "Deployed as an odd-numbered Raft consensus quorum.",
    internalSummary:
      "Open-bay octagonal quorum tower housing a central service catalog column, 3 Raft replica columns, an amber heartbeat ring, and a lathed sync spire.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.45;
    return [
      {
        id: "in-net",
        label: "Lookup In",
        portType: "network",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 220,
        compatibleWith: ["network", "generic"],
      },
      {
        id: "out-net",
        label: "Registry Out",
        portType: "network",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 220,
        compatibleWith: ["network", "generic"],
      },
      {
        id: "ctrl-sync",
        label: "Heartbeat Sync",
        portType: "generic",
        direction: "bidirectional",
        localPosition: [0, portY, dims.depth * 0.5],
        normal: [0, 0, 1],
        capacity: 160,
        compatibleWith: ["generic", "network", "replication"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.network);

    // Phase 16: registry cabinet. A catalog appliance over three Raft quorum
    // nodes, a heartbeat monitor and a sync mast on the roof.
    const mastH = 0.34;
    const cabW = w * 0.86;
    const cabD = d * 0.78;
    const cabH = h - bodyBaseY - 0.05 - mastH;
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
    const slots = stackUnits(frame.innerBottom, span, 0.012, [0.17, 0.17, 0.17, 0.2, 0.29]);
    const sizeKey = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${accent}`;

    // 1. Raft quorum nodes (x3) + catalog registry appliance.
    const catalog = ctx.createDetailPart(
      `sd-catalog:${sizeKey}`,
      (kit) => {
        for (let i = 0; i < 3; i++) {
          const s = slots[i];
          if (!s) continue;
          const face = addApplianceChassis(kit, {
            center: [bay.x, s.cy, z],
            width: uw,
            height: s.h,
            depth: cd,
            accent,
          });
          kit.box(0.05, 0.05, 0.02, [face.left + 0.04, s.cy, face.faceZ + 0.016], i === 0 ? INFRA_TONES.ledAmber : INFRA_TONES.ledIdle, {
            glow: 1.2,
            status: i !== 0,
          });
          addVentBand(kit, [bay.x + uw * 0.08, s.cy, face.faceZ], uw * 0.5, s.h * 0.6, 12);
          addLedBar(kit, {
            start: [face.right - 0.2, s.cy, face.faceZ],
            count: 3,
            pitch: 0.07,
            size: 0.035,
            color: INFRA_TONES.ledBlue,
            statusEvery: 1,
          });
        }
        const r = slots[3];
        const face = addApplianceChassis(kit, {
          center: [bay.x, r.cy, z],
          width: uw,
          height: r.h,
          depth: cd,
          accent,
        });
        addDisplay(kit, [face.left + 0.3, r.cy, face.faceZ], 0.5, r.h * 0.6);
        // Catalog table rows.
        for (let i = 0; i < 4; i++) {
          kit.box(uw * 0.34, 0.022, 0.02, [bay.x + uw * 0.18, r.cy + r.h * (0.24 - i * 0.16), face.faceZ + 0.014], INFRA_TONES.caddy);
        }
      },
      { name: "service-catalog-core" }
    );
    ctx.registerPart({
      partId: "service-catalog-core",
      label: "Service Catalog & Raft Quorum (x3)",
      role: "core",
      object: catalog,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Heartbeat monitor: pulse bars + live lease LEDs.
    const hb = slots[4];
    const heartbeat = ctx.createDetailPart(
      `sd-heartbeat:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, hb.cy, z],
          width: uw,
          height: hb.h,
          depth: cd,
          accent: INFRA_TONES.ledAmber,
          edges: false,
        });
        const bars = [0.3, 0.5, 0.9, 0.4, 0.7, 0.35, 0.6, 0.95, 0.45, 0.3, 0.55, 0.8];
        const pitch = (face.right - face.left - 0.1) / bars.length;
        bars.forEach((f, i) => {
          const bh = hb.h * 0.5 * f;
          kit.box(pitch * 0.6, bh, 0.02, [face.left + 0.05 + pitch * (i + 0.5), hb.cy - hb.h * 0.2 + bh * 0.5, face.faceZ + 0.014], INFRA_TONES.ledAmber, {
            glow: 0.9,
          });
        });
        addLedBar(kit, {
          start: [face.left + 0.06, hb.cy + hb.h * 0.36, face.faceZ],
          count: 10,
          pitch: 0.08,
          size: 0.04,
          color: INFRA_TONES.ledAmber,
          statusEvery: 2,
        });
      },
      { name: "heartbeat-ring", edges: false }
    );
    ctx.registerPart({
      partId: "heartbeat-ring",
      label: "Heartbeat Telemetry Ring",
      role: "internal",
      object: heartbeat,
      explodedOffset: [0, 0.96, 0],
      stage: 2,
    });

    // 3. Cabinet frame (X-Ray shell).
    const shell = new THREE.Group();
    shell.name = "registry-tower-shell";
    shell.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "registry-cabinet-frame",
        isShell: true,
        silhouette: true,
      })
    );
    ctx.registerPart({
      partId: "registry-tower-shell",
      label: "Registry Cabinet Frame",
      role: "casing",
      object: shell,
      explodedOffset: [0, 1.32, 0],
      stage: 3,
    });

    // 4. Quorum sync mast on the cabinet roof.
    const mastBaseY = frame.innerTop + 0.08;
    const spire = ctx.createDetailPart(
      `sd-mast:${sizeKey}`,
      (kit) => {
        kit.box(0.22, 0.04, 0.22, [0, mastBaseY + 0.02, 0], INFRA_TONES.body);
        kit.cylinder(0.02, 0.03, mastH - 0.08, [0, mastBaseY + 0.04 + (mastH - 0.08) * 0.5, 0], INFRA_TONES.trim, { segments: 10 });
        kit.box(0.2, 0.014, 0.014, [0, mastBaseY + mastH * 0.6, 0], accent, { glow: 0.9 });
        kit.box(0.14, 0.014, 0.014, [0, mastBaseY + mastH * 0.8, 0], accent, { glow: 0.9 });
        kit.box(0.045, 0.045, 0.045, [0, mastBaseY + mastH - 0.02, 0], INFRA_TONES.ledAmber, { glow: 1.3, status: true });
      },
      { name: "discovery-sync-spire", edges: false }
    );
    ctx.registerPart({
      partId: "discovery-sync-spire",
      label: "Quorum Sync Mast",
      role: "connector",
      object: spire,
      explodedOffset: [0, 1.65, 0],
      stage: 3,
    });
  },
};

export const SERVICE_NODE_SPEC: PrimitiveBuildSpec = {
  type: "ServiceNode",
  category: "compute",
  defaultDisplayName: "Service Node",
  defaultDimensions: { width: 2.1, height: 2.1, depth: 1.9 },
  defaultMaterial: {
    primaryPalette: "slate",
    accentPalette: "accentBlue",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Stateless microservice runtime executing business logic, cache lookups, DB queries, and async events.",
    domainTags: ["compute", "microservice", "runtime", "stateless"],
    scalingNotes: "Auto-scales horizontally via CPU, RPS, or queue depth.",
    internalSummary:
      "Two-bay 19-inch server rack: a UPS power base, 14 rack-mounted 1U/2U servers with hot-swap drives and live health LEDs, and a top-of-rack switch carrying the service's I/O.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.52;
    return [
      {
        id: "in-http",
        label: "RPC / HTTP In",
        portType: "http",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 200,
        compatibleWith: ["http", "network"],
      },
      {
        id: "out-cache",
        label: "Cache Out",
        portType: "cache",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, -0.45],
        normal: [1, 0, 0],
        capacity: 180,
        compatibleWith: ["cache"],
      },
      {
        id: "out-db",
        label: "Database Out",
        portType: "database",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 150,
        compatibleWith: ["database"],
      },
      {
        id: "out-msg",
        label: "Event Out",
        portType: "messaging",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0.45],
        normal: [1, 0, 0],
        capacity: 150,
        compatibleWith: ["messaging"],
      },
      {
        id: "out-net",
        label: "Service Mesh Net",
        portType: "network",
        direction: "bidirectional",
        localPosition: [0, portY, -dims.depth * 0.5],
        normal: [0, 0, -1],
        capacity: 120,
        compatibleWith: ["network", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.compute);

    // Phase 16 server-rack vertical slice: a two-bay 19" cabinet. The frame
    // is the X-Ray shell; every bay's servers, the ToR switch and the UPS are
    // baked by the infrastructure kit into one vertex-coloured mesh each.
    const cabW = w * 0.9;
    const cabD = d * 0.78;
    const cabH = h - bodyBaseY - 0.05;
    const frame = buildRackFrame(ctx, {
      width: cabW,
      height: cabH,
      depth: cabD,
      baseY: bodyBaseY,
      bays: 2,
    });
    const span = frame.innerTop - frame.innerBottom;
    const powerH = span * 0.16;
    const switchH = span * 0.1;
    const gap = 0.012;
    const serverBottom = frame.innerBottom + powerH + gap;
    const serverTop = frame.innerTop - switchH - gap * 2;
    const unitPlan = [2, 1, 1, 2, 1, 1, 2] as const; // 10U of servers per bay
    const u = (serverTop - serverBottom) / unitPlan.reduce((a, b) => a + b, 0);
    const z = frame.frontZ;
    const chassisDepth = frame.innerDepth * 0.82;
    const sizeKey = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${accent}`;

    // 1. UPS / power base ("runtime-block" keeps its id for lessons & LLD).
    const powerBase = ctx.createDetailPart(
      `rack-power:${sizeKey}`,
      (kit) => {
        for (const bay of frame.bays) {
          addPowerUnit(kit, {
            center: [bay.x, frame.innerBottom + powerH * 0.5, z],
            width: bay.width - 0.01,
            height: powerH - gap,
            depth: chassisDepth,
            accent,
          });
        }
      },
      { name: "runtime-block" }
    );
    ctx.registerPart({
      partId: "runtime-block",
      label: "Power & Runtime Base (UPS)",
      role: "core",
      object: powerBase,
      explodedOffset: [0, 0.36, 0],
      stage: 1,
    });

    // 2. Rack-mounted servers: 7 units (1U/2U) per bay, 14 in total.
    const servers = ctx.createDetailPart(
      `rack-servers:${sizeKey}`,
      (kit) => {
        for (const bay of frame.bays) {
          let y = serverBottom;
          for (const units of unitPlan) {
            const unitH = units * u;
            addRackServer(kit, {
              center: [bay.x, y + unitH * 0.5, z],
              width: bay.width - 0.01,
              height: unitH - gap,
              depth: chassisDepth,
              accent,
              drives: units === 2 ? 4 : 4,
              driveRows: units === 2 ? 2 : 1,
              ventSlats: units === 2 ? 7 : 6,
            });
            y += unitH;
          }
        }
      },
      { name: "worker-thread-bars" }
    );
    ctx.registerPart({
      partId: "worker-thread-bars",
      label: "Rack Servers (x14)",
      role: "internal",
      object: servers,
      explodedOffset: [0, 0.86, 0],
      stage: 2,
    });

    // 3. Top-of-rack switch: the service's I/O to cache, DB and broker.
    const torSwitch = ctx.createDetailPart(
      `rack-switch:${sizeKey}`,
      (kit) => {
        for (const bay of frame.bays) {
          addSwitchUnit(kit, {
            center: [bay.x, frame.innerTop - gap - switchH * 0.5, z],
            width: bay.width - 0.01,
            height: switchH - gap,
            depth: chassisDepth,
            accent: INFRA_ACCENT.network,
            ports: 12,
            rows: 2,
          });
        }
        // Glowing semantic header strip across the cabinet top.
        kit.box(cabW * 0.92, 0.022, 0.02, [0, frame.innerTop + 0.045, cabD * 0.5 + 0.012], accent, {
          glow: 1.0,
        });
      },
      { name: "interface-bus" }
    );
    ctx.registerPart({
      partId: "interface-bus",
      label: "Top-of-Rack Switch (I/O)",
      role: "connector",
      object: torSwitch,
      explodedOffset: [0, 0.52, 0.36],
      stage: 2,
    });

    // 4. Cabinet frame: plinth, posts, rails, side/rear panels (X-Ray shell).
    const chassis = new THREE.Group();
    chassis.name = "service-chassis-casing";
    chassis.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "service-chassis-casing-frame",
        isShell: true,
        silhouette: true,
      })
    );
    ctx.registerPart({
      partId: "service-chassis-casing",
      label: "Rack Cabinet Frame",
      role: "casing",
      object: chassis,
      explodedOffset: [0, 1.38, 0],
      stage: 3,
    });
  },
};

export const WORKER_POOL_SPEC: PrimitiveBuildSpec = {
  type: "WorkerPool",
  category: "compute",
  defaultDisplayName: "Worker Pool",
  defaultDimensions: { width: 2.4, height: 1.75, depth: 1.9 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentEmerald",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Consumes asynchronous jobs from queues or brokers and executes parallel batch or background tasks.",
    domainTags: ["workers", "async", "compute", "pool"],
    scalingNotes: "Queue-depth autoscaling across isolated worker containers.",
    internalSummary:
      "Wide open-bay compute rack showcasing 6 chamfered cylindrical worker cores with heatsink caps behind a slotted copper task intake tray.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.45;
    return [
      {
        id: "in-msg",
        label: "Job Queue In",
        portType: "messaging",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 250,
        compatibleWith: ["messaging", "generic"],
      },
      {
        id: "out-db",
        label: "Persistence Out",
        portType: "database",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, -0.35],
        normal: [1, 0, 0],
        capacity: 150,
        compatibleWith: ["database"],
      },
      {
        id: "out-cache",
        label: "Cache State Out",
        portType: "cache",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0.35],
        normal: [1, 0, 0],
        capacity: 150,
        compatibleWith: ["cache"],
      },
      {
        id: "out-net",
        label: "Telemetry Net",
        portType: "network",
        direction: "output",
        localPosition: [0, portY, -dims.depth * 0.5],
        normal: [0, 0, -1],
        capacity: 100,
        compatibleWith: ["network", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.worker);

    // Phase 16: worker cabinet. A queue feed rail over a blade enclosure of
    // eight worker blades, each with execution LEDs.
    const cabW = w * 0.9;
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
    const [feedSlot, bladeSlot] = stackUnits(frame.innerBottom, span, 0.012, [0.22, 0.78]);
    const sizeKey = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}:${accent}`;

    // 1. Queue-consumption feed rail.
    const tray = ctx.createDetailPart(
      `wp-feed:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, feedSlot.cy, z],
          width: uw,
          height: feedSlot.h,
          depth: cd,
          accent,
          edges: false,
        });
        // Glowing feed rail + intake slots.
        kit.box(uw * 0.84, 0.03, 0.02, [bay.x, feedSlot.cy + feedSlot.h * 0.28, face.faceZ + 0.012], accent, { glow: 1.0 });
        addPortRow(kit, {
          start: [face.left + 0.14, feedSlot.cy - feedSlot.h * 0.12, face.faceZ],
          count: 8,
          pitch: (face.right - face.left - 0.28) / 7,
          portW: 0.16,
          portH: feedSlot.h * 0.3,
        });
      },
      { name: "task-queue-tray", edges: false }
    );
    ctx.registerPart({
      partId: "task-queue-tray",
      label: "Task Queue Feed Rail",
      role: "internal",
      object: tray,
      explodedOffset: [0, 0.34, 0.32],
      stage: 1,
    });

    // 2. Blade enclosure with eight worker blades.
    const cores = ctx.createDetailPart(
      `wp-blades:${sizeKey}`,
      (kit) => {
        const face = addApplianceChassis(kit, {
          center: [bay.x, bladeSlot.cy, z],
          width: uw,
          height: bladeSlot.h,
          depth: cd,
          accent,
        });
        const n = 8;
        const pitch = (face.right - face.left - 0.04) / n;
        for (let i = 0; i < n; i++) {
          addWorkerBlade(kit, {
            x: face.left + 0.02 + pitch * (i + 0.5),
            y: bladeSlot.cy,
            faceZ: face.faceZ,
            width: pitch - 0.02,
            height: bladeSlot.h * 0.86,
            accent,
            leds: 8,
          });
        }
      },
      { name: "worker-cores-instanced" }
    );
    ctx.registerPart({
      partId: "worker-cores-instanced",
      label: "Parallel Worker Blades (x8)",
      role: "core",
      object: cores,
      explodedOffset: [0, 0.78, 0],
      stage: 2,
    });

    // 3. Cabinet frame (X-Ray shell).
    const enc = new THREE.Group();
    enc.name = "worker-pool-enclosure";
    enc.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "worker-rack-frame",
        isShell: true,
        silhouette: true,
      })
    );
    ctx.registerPart({
      partId: "worker-pool-enclosure",
      label: "Worker Pool Rack Frame",
      role: "casing",
      object: enc,
      explodedOffset: [0, 1.28, 0],
      stage: 3,
    });
  },
};

export const TRAFFIC_AND_COMPUTE_SPECS: readonly PrimitiveBuildSpec[] = [
  LOAD_BALANCER_SPEC,
  SERVICE_DISCOVERY_SPEC,
  SERVICE_NODE_SPEC,
  WORKER_POOL_SPEC,
];

export type TrafficAndComputePrimitiveType = Extract<
  PrimitiveType,
  "LoadBalancer" | "ServiceDiscovery" | "ServiceNode" | "WorkerPool"
>;
