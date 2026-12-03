import * as THREE from "three";
import { COPLANAR_SEPARATION_EPSILON, joinGeometries } from "../geometryFactory";
import {
  assembleOpenBayEnclosure,
  type PrimitiveBuildSpec,
} from "../primitiveBuilder";
import type { PrimitiveType } from "../primitiveTypes";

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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Frontend VIP Listener Module (left ingress block + filter fins)
    const listenerGroup = new THREE.Group();
    listenerGroup.name = "frontend-listener";
    const listenerH = bodyH * 0.46;
    const listenerY = bodyBaseY + listenerH * 0.5 + 0.14;
    const listener = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.24, listenerH, d * 0.56, 0.02, 2),
      assets.getToonMaterial(accentPalette),
      { name: "frontend-listener-core" }
    );
    listener.position.set(-w * 0.25, listenerY, 0);
    listenerGroup.add(listener);

    const finGeo = assets.getBoxGeometry(w * 0.16, 0.06, d * 0.46);
    listenerGroup.add(
      ctx.createInstancedPart(
        finGeo,
        assets.getToonMaterial("ceramicTrim"),
        [
          { position: [-w * 0.25, listenerY + listenerH * 0.5 + 0.032, 0] },
          { position: [-w * 0.25, listenerY + listenerH * 0.5 + 0.11, 0] },
        ],
        { name: "listener-ingress-fins" }
      )
    );

    ctx.registerPart({
      partId: "frontend-listener",
      label: "Frontend VIP Listener",
      role: "internal",
      object: listenerGroup,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 2. Emerald Health Probe Module + Active Probe LEDs
    const probeGroup = new THREE.Group();
    probeGroup.name = "health-probe-module";
    const probeH = bodyH * 0.28;
    const probeY = bodyBaseY + bodyH * 0.54;
    const probe = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.26, probeH, d * 0.36, 0.02, 2),
      assets.getToonMaterial("accentEmerald"),
      { name: "health-probe-chassis" }
    );
    probe.position.set(-0.02, probeY, d * 0.12);
    probeGroup.add(probe);

    const ledGeo = assets.getBoxGeometry(0.06, 0.036, 0.05);
    probeGroup.add(
      ctx.createInstancedPart(
        ledGeo,
        assets.getToonMaterial("ledActive"),
        [-0.14, 0, 0.14].map((dx) => ({
          position: [-0.02 + dx, probeY + probeH * 0.5 + 0.02, d * 0.12] as const,
        })),
        { name: "health-probe-leds", includeEdges: false }
      )
    );

    ctx.registerPart({
      partId: "health-probe-module",
      label: "Health Probe Module",
      role: "internal",
      object: probeGroup,
      explodedOffset: [0, 0.84, 0.24],
      stage: 2,
    });

    // 3. Split Distribution Manifold Arms (Pool A / Pool B) + Selector Cylinders
    const poolGroup = new THREE.Group();
    poolGroup.name = "routing-pool-bar";
    const barH = bodyH * 0.24;
    const barY = bodyBaseY + barH * 0.5 + 0.14;

    const bar = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.2, barH, d * 0.68, 0.02, 2),
      assets.getToonMaterial("copper"),
      { name: "pool-distributor-bar" }
    );
    bar.position.set(w * 0.24, barY, 0);
    poolGroup.add(bar);

    // 2. Split Output Manifold Arms (merged)
    const armGeo = assets.getBeveledBoxGeometry(w * 0.26, 0.1, 0.13, 0.015, 1);
    const mergedArmsGeo = joinGeometries(
      [
        {
          geometry: armGeo,
          position: [w * 0.1, barY + barH * 0.5 + 0.055, -0.24],
          rotation: [0, 0.34, 0],
        },
        {
          geometry: armGeo,
          position: [w * 0.1, barY + barH * 0.5 + 0.055, 0.24],
          rotation: [0, -0.34, 0],
        },
      ],
      ctx.resources,
      { groundToZero: false, layerSeparation: 0 }
    );
    poolGroup.add(
      ctx.createOutlinedPart(mergedArmsGeo, assets.getToonMaterial("copperBus"), {
        name: "pool-split-arms",
        silhouette: false,
      })
    );

    const nodeGeo = assets.getChamferedCylinderGeometry(
      0.085,
      0.095,
      0.24,
      14,
      0.015
    );
    const nodeTransforms = [-0.36, 0, 0.36].map((z) => ({
      position: [w * 0.26, barY + barH * 0.5 + 0.14, z] as const,
    }));
    poolGroup.add(
      ctx.createInstancedPart(
        nodeGeo,
        assets.getToonMaterial("alloy"),
        nodeTransforms,
        { name: "pool-selector-nodes" }
      )
    );

    ctx.registerPart({
      partId: "routing-pool-bar",
      label: "Split Routing Manifold (Pool A/B)",
      role: "core",
      object: poolGroup,
      explodedOffset: [0.34, 0.6, 0],
      stage: 2,
    });

    // 4. Open-Bay L7 Rack Chassis (Beveled Sled + Rounded Front/Rear Bezel Frames + Top Hood merged)
    const casingGroup = new THREE.Group();
    casingGroup.name = "lb-outer-casing";
    const casingH = bodyH * 0.88;
    const sledH = 0.11;
    const hoodH = 0.1;
    const bezelH = Math.max(
      0.24,
      casingH - sledH - hoodH - COPLANAR_SEPARATION_EPSILON * 2
    );
    const bezelY = bodyBaseY + sledH + bezelH * 0.5 + COPLANAR_SEPARATION_EPSILON;
    const sledGeo = assets.getBeveledBoxGeometry(w * 0.92, sledH, d * 0.88, 0.02, 2);
    const frameGeo = assets.getRoundedFrameGeometry(w * 0.92, bezelH, 0.1, 0.13);
    const topFrameGeo = assets.getRoundedFrameGeometry(w * 0.9, d * 0.84, hoodH, 0.16);
    const mergedLbShellGeo = joinGeometries(
      [
        { geometry: sledGeo, position: [0, bodyBaseY + sledH * 0.5, 0] },
        { geometry: frameGeo, position: [0, bezelY, d * 0.38] },
        { geometry: frameGeo, position: [0, bezelY, -d * 0.38] },
        {
          geometry: topFrameGeo,
          position: [
            0,
            bodyBaseY + sledH + bezelH + hoodH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
            0,
          ],
          rotation: [Math.PI * 0.5, 0, 0],
        },
      ],
      ctx.resources,
      { groundToZero: false, layerSeparation: 0 }
    );
    casingGroup.add(
      ctx.createOutlinedPart(mergedLbShellGeo, shellMaterial, {
        name: "lb-rack-frame-merged",
        isShell: true,
      })
    );

    ctx.registerPart({
      partId: "lb-outer-casing",
      label: "Load Balancer Rack Frame",
      role: "casing",
      object: casingGroup,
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const towerH = bodyH * 0.84;

    // 1. Central Catalog Column + 3 Raft Quorum Replica Columns + Index Collars
    const catalogGroup = new THREE.Group();
    catalogGroup.name = "service-catalog-core";
    const coreH = bodyH * 0.58;
    const coreR = Math.min(w, d) * 0.14;
    const coreY = bodyBaseY + coreH * 0.5 + 0.12;
    const coreCyl = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(coreR, coreR, coreH, 20, 0.02),
      assets.getToonMaterial("anodizedSlate"),
      { name: "catalog-core-column" }
    );
    coreCyl.position.set(0, coreY, 0);
    catalogGroup.add(coreCyl);

    // 3 visible Raft quorum columns at 120-degree intervals
    const raftR = 0.1;
    const raftH = coreH * 0.88;
    const raftOrbit = Math.min(w, d) * 0.25;
    const raftGeo = assets.getChamferedCylinderGeometry(
      raftR,
      raftR,
      raftH,
      14,
      0.016
    );
    const raftTransforms = Array.from({ length: 3 }, (_, i) => {
      const angle = (i / 3) * Math.PI * 2 - Math.PI * 0.5;
      return {
        position: [
          Math.cos(angle) * raftOrbit,
          bodyBaseY + raftH * 0.5 + 0.12,
          Math.sin(angle) * raftOrbit,
        ] as const,
      };
    });
    catalogGroup.add(
      ctx.createInstancedPart(
        raftGeo,
        assets.getToonMaterial("ceramicTrim"),
        raftTransforms,
        { name: "raft-quorum-columns" }
      )
    );

    // Horizontal catalog index disc rings
    const bladeGeo = assets.getChamferedCylinderGeometry(
      w * 0.28,
      w * 0.28,
      0.055,
      12,
      0.012
    );
    const bladeTransforms = [0.24, 0.42].map((ratio) => ({
      position: [0, bodyBaseY + bodyH * ratio, 0] as const,
    }));
    catalogGroup.add(
      ctx.createInstancedPart(
        bladeGeo,
        assets.getToonMaterial("brushedAlloy"),
        bladeTransforms,
        { name: "catalog-index-blades" }
      )
    );

    ctx.registerPart({
      partId: "service-catalog-core",
      label: "Service Catalog & Raft Quorum (x3)",
      role: "core",
      object: catalogGroup,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Heartbeat Telemetry Ring (prominent amber torus ring)
    const ringRadius = Math.min(w, d) * 0.34;
    const heartbeatRing = ctx.createOutlinedPart(
      assets.getTorusGeometry(ringRadius, 0.058, 28, 12),
      assets.getToonMaterial(accentPalette),
      { name: "heartbeat-ring", silhouette: false }
    );
    heartbeatRing.rotation.x = Math.PI * 0.5;
    heartbeatRing.position.set(0, bodyBaseY + bodyH * 0.64, 0);
    ctx.registerPart({
      partId: "heartbeat-ring",
      label: "Heartbeat Telemetry Ring",
      role: "internal",
      object: heartbeatRing,
      explodedOffset: [0, 0.96, 0],
      stage: 2,
    });

    // 3. Open-Frame Octagonal Registry Cage (X-Ray shell)
    const shellGroup = new THREE.Group();
    shellGroup.name = "registry-tower-shell";
    const plinthH = 0.13;
    const crownH = 0.12;
    const postH = Math.max(
      0.2,
      towerH - plinthH - crownH - COPLANAR_SEPARATION_EPSILON * 2
    );

    const plinth = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(w * 0.43, w * 0.46, plinthH, 8, 0.02),
      shellMaterial,
      { name: "registry-plinth", isShell: true }
    );
    plinth.position.set(0, bodyBaseY + plinthH * 0.5, 0);
    shellGroup.add(plinth);

    const postGeo = assets.getBeveledBoxGeometry(0.09, postH, 0.09, 0.012, 1);
    const postOrbit = Math.min(w, d) * 0.37;
    const postY = bodyBaseY + plinthH + postH * 0.5 + COPLANAR_SEPARATION_EPSILON;
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const post = ctx.createOutlinedPart(postGeo, shellMaterial, {
        name: `registry-post-${i}`,
        isShell: true,
        silhouette: false,
      });
      post.position.set(
        Math.cos(angle) * postOrbit,
        postY,
        Math.sin(angle) * postOrbit
      );
      shellGroup.add(post);
    }

    const crown = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(w * 0.34, w * 0.4, crownH, 8, 0.02),
      shellMaterial,
      { name: "registry-crown", isShell: true }
    );
    crown.position.set(
      0,
      bodyBaseY + plinthH + postH + crownH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
      0
    );
    shellGroup.add(crown);

    ctx.registerPart({
      partId: "registry-tower-shell",
      label: "Registry Tower Frame",
      role: "casing",
      object: shellGroup,
      explodedOffset: [0, 1.32, 0],
      stage: 3,
    });

    // 4. Lathed Copper Quorum Sync Spire
    const spireH = Math.max(0.24, bodyH * 0.16);
    const spirePoints: readonly (readonly [number, number])[] = [
      [0.002, 0],
      [0.15, 0],
      [0.16, spireH * 0.1],
      [0.1, spireH * 0.2],
      [0.09, spireH * 0.42],
      [0.13, spireH * 0.48],
      [0.085, spireH * 0.56],
      [0.045, spireH * 0.82],
      [0.07, spireH * 0.88],
      [0.002, spireH],
    ];
    const spire = ctx.createOutlinedPart(
      assets.getLatheGeometry(
        spirePoints,
        20,
        `discovery-spire:${bodyH.toFixed(2)}`
      ),
      assets.getToonMaterial("copper"),
      { name: "discovery-sync-spire" }
    );
    spire.position.set(0, bodyBaseY + towerH + COPLANAR_SEPARATION_EPSILON * 2, 0);
    ctx.registerPart({
      partId: "discovery-sync-spire",
      label: "Quorum Sync Spire",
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
    primaryPalette: "chassis",
    accentPalette: "accentBlue",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Stateless microservice runtime executing business logic, cache lookups, DB queries, and async events.",
    domainTags: ["compute", "microservice", "runtime", "stateless"],
    scalingNotes: "Auto-scales horizontally via CPU, RPS, or queue depth.",
    internalSummary:
      "Open-bay microservice compute pod displaying an alloy runtime base, 4 vertical compute blade fins with LED headers, and a front copper I/O bus.",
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
    const { dimensions, assets, bodyBaseY, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Beveled Application Runtime Block
    const runtimeH = bodyH * 0.22;
    const runtimeY = bodyBaseY + runtimeH * 0.5 + 0.13;
    const runtimeBlock = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.68, runtimeH, d * 0.6, 0.02, 2),
      assets.getToonMaterial("brushedAlloy"),
      { name: "runtime-block" }
    );
    runtimeBlock.position.set(0, runtimeY, -0.05);
    ctx.registerPart({
      partId: "runtime-block",
      label: "Application Runtime Block",
      role: "core",
      object: runtimeBlock,
      explodedOffset: [0, 0.36, 0],
      stage: 1,
    });

    // 2. Four Vertical Compute Blade Fins + Top Handle Grips & Status LEDs
    const bladesGroup = new THREE.Group();
    bladesGroup.name = "worker-thread-bars";
    const threadH = bodyH * 0.42;
    const threadY =
      runtimeY + runtimeH * 0.5 + threadH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.03;
    const threadGeo = assets.getBeveledBoxGeometry(0.17, threadH, d * 0.52, 0.02, 2);
    const threadOffsets = [-0.48, -0.16, 0.16, 0.48];
    bladesGroup.add(
      ctx.createInstancedPart(
        threadGeo,
        assets.getToonMaterial(accentPalette),
        threadOffsets.map((x) => ({
          position: [x, threadY, -0.05] as const,
        })),
        { name: "compute-blade-fins" }
      )
    );

    const capGeo = assets.getBeveledBoxGeometry(0.14, 0.05, d * 0.44, 0.01, 1);
    bladesGroup.add(
      ctx.createInstancedPart(
        capGeo,
        assets.getToonMaterial("ceramicTrim"),
        threadOffsets.map((x) => ({
          position: [x, threadY + threadH * 0.5 + 0.028, -0.05] as const,
        })),
        { name: "compute-blade-caps" }
      )
    );

    const ledGeo = assets.getBoxGeometry(0.06, 0.035, 0.04);
    bladesGroup.add(
      ctx.createInstancedPart(
        ledGeo,
        assets.getToonMaterial("ledActive"),
        threadOffsets.map((x) => ({
          position: [x, threadY + threadH * 0.32, d * 0.22] as const,
        })),
        { name: "compute-blade-leds", includeEdges: false }
      )
    );

    ctx.registerPart({
      partId: "worker-thread-bars",
      label: "Compute Blade Fins (x4)",
      role: "internal",
      object: bladesGroup,
      explodedOffset: [0, 0.86, 0],
      stage: 2,
    });

    // 3. Copper I/O Interface Bus Strip
    const busH = bodyH * 0.18;
    const interfaceBus = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.72, busH, 0.18, 0.02, 2),
      assets.getToonMaterial("copperBus"),
      { name: "interface-bus" }
    );
    interfaceBus.position.set(0, bodyBaseY + busH * 0.5 + 0.13, d * 0.31);
    ctx.registerPart({
      partId: "interface-bus",
      label: "I/O Interface Bus",
      role: "connector",
      object: interfaceBus,
      explodedOffset: [0, 0.52, 0.36],
      stage: 2,
    });

    // 4. Open-Bay Compute Pod Exoskeleton (X-Ray shell)
    const chassis = assembleOpenBayEnclosure(ctx, {
      name: "service-chassis-casing",
      width: w * 0.9,
      height: bodyH * 0.9,
      depth: d * 0.88,
      postSize: 0.11,
      plinthHeight: 0.11,
      topFrameHeight: 0.1,
      topFrameThickness: 0.15,
      includeGlassSidePanels: true,
    });
    ctx.registerPart({
      partId: "service-chassis-casing",
      label: "Service Chassis Frame",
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Slotted Front Task Intake Tray + 4 Beveled Copper Job Slots
    const trayGroup = new THREE.Group();
    trayGroup.name = "task-queue-tray";
    const trayH = 0.13;
    const trayY = bodyBaseY + trayH * 0.5 + 0.12;
    const tray = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.8, trayH, d * 0.28, 0.018, 2),
      assets.getToonMaterial("anodizedSlate"),
      { name: "queue-tray-base" }
    );
    tray.position.set(0, trayY, d * 0.26);
    trayGroup.add(tray);

    const slotGeo = assets.getBeveledBoxGeometry(0.22, 0.095, 0.22, 0.014, 1);
    const slotTransforms = [-0.66, -0.22, 0.22, 0.66].map((x) => ({
      position: [x, trayY + trayH * 0.5 + 0.05, d * 0.26] as const,
    }));
    trayGroup.add(
      ctx.createInstancedPart(
        slotGeo,
        assets.getToonMaterial("copperBus"),
        slotTransforms,
        { name: "queue-tray-slots" }
      )
    );

    ctx.registerPart({
      partId: "task-queue-tray",
      label: "Task Queue Intake Tray",
      role: "internal",
      object: trayGroup,
      explodedOffset: [0, 0.34, 0.32],
      stage: 1,
    });

    // 2. Six Chamfered Worker Cores (3 x 2 grid) + Brushed-Alloy Heatsink Caps
    const coresGroup = new THREE.Group();
    coresGroup.name = "worker-cores-instanced";
    const coreH = bodyH * 0.48;
    const coreR = 0.16;
    const coreY = bodyBaseY + coreH * 0.5 + 0.24;
    const coreGeo = assets.getChamferedCylinderGeometry(
      coreR,
      coreR * 1.08,
      coreH,
      18,
      0.025
    );
    const coreTransforms: { position: readonly [number, number, number] }[] = [];
    const capTransforms: { position: readonly [number, number, number] }[] = [];
    const xs = [-w * 0.26, 0, w * 0.26];
    const zs = [-d * 0.22, -d * 0.02];
    for (const z of zs) {
      for (const x of xs) {
        coreTransforms.push({ position: [x, coreY, z] });
        capTransforms.push({ position: [x, coreY + coreH * 0.5 + 0.032, z] });
      }
    }
    coresGroup.add(
      ctx.createInstancedPart(
        coreGeo,
        assets.getToonMaterial(accentPalette),
        coreTransforms,
        { name: "worker-core-cylinders" }
      )
    );

    const capGeo = assets.getChamferedCylinderGeometry(
      coreR * 0.84,
      coreR * 0.84,
      0.06,
      16,
      0.012
    );
    coresGroup.add(
      ctx.createInstancedPart(
        capGeo,
        assets.getToonMaterial("brushedAlloy"),
        capTransforms,
        { name: "worker-core-heatsinks" }
      )
    );

    ctx.registerPart({
      partId: "worker-cores-instanced",
      label: "Parallel Worker Cores (x6)",
      role: "core",
      object: coresGroup,
      explodedOffset: [0, 0.78, 0],
      stage: 2,
    });

    // 3. Open-Bay Worker Rack Enclosure (Base Deck + Rear Gantry Wall + Side Rails + Top Frame)
    const encGroup = new THREE.Group();
    encGroup.name = "worker-pool-enclosure";
    const enclosureH = bodyH * 0.88;
    const baseH = 0.11;
    const frameH = 0.1;
    const wallH = Math.max(
      0.2,
      enclosureH - baseH - frameH - COPLANAR_SEPARATION_EPSILON * 2
    );
    const wallY = bodyBaseY + baseH + wallH * 0.5 + COPLANAR_SEPARATION_EPSILON;

    const rackBase = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.92, baseH, d * 0.88, 0.02, 2),
      shellMaterial,
      { name: "worker-rack-base", isShell: true }
    );
    rackBase.position.set(0, bodyBaseY + baseH * 0.5, 0);
    encGroup.add(rackBase);

    // Side structural rails + rear spine posts
    const postGeo = assets.getBeveledBoxGeometry(0.11, wallH, 0.11, 0.014, 1);
    const px = w * 0.46 - 0.06;
    const pz = d * 0.44 - 0.06;
    for (let i = 0; i < 4; i++) {
      const sx = i % 2 === 0 ? -px : px;
      const sz = i < 2 ? -pz : pz;
      const post = ctx.createOutlinedPart(postGeo, shellMaterial, {
        name: `worker-post-${i}`,
        isShell: true,
        silhouette: false,
      });
      post.position.set(sx, wallY, sz);
      encGroup.add(post);
    }

    const topBezel = ctx.createOutlinedPart(
      assets.getRoundedFrameGeometry(w * 0.92, d * 0.88, frameH, 0.14),
      shellMaterial,
      { name: "worker-top-frame", isShell: true }
    );
    topBezel.rotation.x = Math.PI * 0.5;
    topBezel.position.set(
      0,
      bodyBaseY + baseH + wallH + frameH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
      0
    );
    encGroup.add(topBezel);

    ctx.registerPart({
      partId: "worker-pool-enclosure",
      label: "Worker Pool Rack Frame",
      role: "casing",
      object: encGroup,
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
