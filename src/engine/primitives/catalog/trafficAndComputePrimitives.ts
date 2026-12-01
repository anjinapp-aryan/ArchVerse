import * as THREE from "three";
import { COPLANAR_SEPARATION_EPSILON } from "../geometryFactory";
import type { PrimitiveBuildSpec } from "../primitiveBuilder";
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
      "Chassis housing enclosing a frontend listener block, health probe module, and routing pool distribution bar.",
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

    // 1. Frontend Listener Module
    const listenerH = bodyH * 0.44;
    const listener = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.24, listenerH, d * 0.62),
      assets.getToonMaterial(accentPalette),
      { name: "frontend-listener" }
    );
    listener.position.set(-w * 0.24, bodyBaseY + listenerH * 0.5 + 0.1, 0);
    ctx.registerPart({
      partId: "frontend-listener",
      label: "Frontend Listener",
      role: "internal",
      object: listener,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 2. Health Probe Module
    const probeH = bodyH * 0.26;
    const probe = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.28, probeH, d * 0.48),
      assets.getToonMaterial("accentEmerald"),
      { name: "health-probe-module" }
    );
    probe.position.set(0.02, bodyBaseY + bodyH * 0.56, d * 0.12);
    ctx.registerPart({
      partId: "health-probe-module",
      label: "Health Probe Module",
      role: "internal",
      object: probe,
      explodedOffset: [0, 0.84, 0.24],
      stage: 2,
    });

    // 3. Routing Pool Bar + Instanced Backend Selectors
    const poolGroup = new THREE.Group();
    poolGroup.name = "routing-pool-bar";
    const barH = bodyH * 0.22;
    const barY = bodyBaseY + barH * 0.5 + 0.12;
    const bar = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.24, barH, d * 0.68),
      assets.getToonMaterial("copper"),
      { name: "pool-distributor-bar" }
    );
    bar.position.set(w * 0.24, barY, 0);
    poolGroup.add(bar);

    const nodeGeo = assets.getCylinderGeometry(0.08, 0.08, 0.22, 12);
    const nodeTransforms = [-0.34, 0, 0.34].map((z) => ({
      position: [w * 0.24, barY + barH * 0.5 + 0.12, z] as const,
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
      label: "Routing Pool Bar",
      role: "core",
      object: poolGroup,
      explodedOffset: [0.34, 0.6, 0],
      stage: 2,
    });

    // 4. Outer Casing (X-Ray shell)
    const casingH = bodyH * 0.88;
    const casing = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.9, casingH, d * 0.88),
      shellMaterial,
      { name: "lb-outer-casing", isShell: true }
    );
    casing.position.set(0, bodyBaseY + casingH * 0.5, 0);
    ctx.registerPart({
      partId: "lb-outer-casing",
      label: "Load Balancer Casing",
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
      "Registry tower housing a central service catalog core encircled by a heartbeat telemetry ring.",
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

    // 1. Internal Service Catalog Core + Instanced Registry Blades
    const catalogGroup = new THREE.Group();
    catalogGroup.name = "service-catalog-core";
    const coreH = bodyH * 0.58;
    const coreR = Math.min(w, d) * 0.2;
    const coreCyl = ctx.createOutlinedPart(
      assets.getCylinderGeometry(coreR, coreR, coreH, 16),
      assets.getToonMaterial("slate"),
      { name: "catalog-core-column" }
    );
    coreCyl.position.set(0, bodyBaseY + coreH * 0.5 + 0.08, 0);
    catalogGroup.add(coreCyl);

    const bladeGeo = assets.getBoxGeometry(w * 0.5, 0.06, d * 0.5);
    const bladeTransforms = [0.22, 0.38, 0.54].map((ratio) => ({
      position: [0, bodyBaseY + bodyH * ratio, 0] as const,
    }));
    catalogGroup.add(
      ctx.createInstancedPart(
        bladeGeo,
        assets.getToonMaterial("alloy"),
        bladeTransforms,
        { name: "catalog-index-blades" }
      )
    );

    ctx.registerPart({
      partId: "service-catalog-core",
      label: "Service Catalog Core",
      role: "core",
      object: catalogGroup,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Heartbeat Torus Ring
    const ringRadius = Math.min(w, d) * 0.34;
    const heartbeatRing = ctx.createOutlinedPart(
      assets.getTorusGeometry(ringRadius, 0.055, 28, 10),
      assets.getToonMaterial(accentPalette),
      { name: "heartbeat-ring", silhouette: false }
    );
    heartbeatRing.rotation.x = Math.PI * 0.5;
    heartbeatRing.position.set(0, bodyBaseY + bodyH * 0.68, 0);
    ctx.registerPart({
      partId: "heartbeat-ring",
      label: "Heartbeat Telemetry Ring",
      role: "internal",
      object: heartbeatRing,
      explodedOffset: [0, 0.96, 0],
      stage: 2,
    });

    // 3. Outer Registry Tower Casing (X-Ray shell)
    const towerH = bodyH * 0.84;
    const towerShell = ctx.createOutlinedPart(
      assets.getCylinderGeometry(w * 0.4, w * 0.44, towerH, 8),
      shellMaterial,
      { name: "registry-tower-shell", isShell: true }
    );
    towerShell.position.set(0, bodyBaseY + towerH * 0.5, 0);
    ctx.registerPart({
      partId: "registry-tower-shell",
      label: "Registry Tower Shell",
      role: "casing",
      object: towerShell,
      explodedOffset: [0, 1.32, 0],
      stage: 3,
    });

    // 4. Top Sync Spire
    const spireH = bodyH * 0.14;
    const spire = ctx.createOutlinedPart(
      assets.getCylinderGeometry(0.03, 0.08, spireH, 10),
      assets.getToonMaterial("copper"),
      { name: "discovery-sync-spire" }
    );
    spire.position.set(0, bodyBaseY + towerH + spireH * 0.5 + 0.005, 0);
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
      "Compute chassis housing an internal runtime block, 4 instanced worker thread bars, and an interface bus.",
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Internal Runtime Block
    const runtimeH = bodyH * 0.24;
    const runtimeY = bodyBaseY + runtimeH * 0.5 + 0.1;
    const runtimeBlock = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.66, runtimeH, d * 0.62),
      assets.getToonMaterial("alloy"),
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

    // 2. Instanced Worker Thread Bars (4 vertical compute threads)
    const threadH = bodyH * 0.38;
    const threadY =
      runtimeY + runtimeH * 0.5 + threadH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.04;
    const threadGeo = assets.getBoxGeometry(0.16, threadH, d * 0.46);
    const threadOffsets = [-0.48, -0.16, 0.16, 0.48];
    const workerThreads = ctx.createInstancedPart(
      threadGeo,
      assets.getToonMaterial(accentPalette),
      threadOffsets.map((x) => ({
        position: [x, threadY, -0.05],
      })),
      { name: "worker-thread-bars" }
    );
    ctx.registerPart({
      partId: "worker-thread-bars",
      label: "Worker Execution Threads (x4)",
      role: "internal",
      object: workerThreads,
      explodedOffset: [0, 0.86, 0],
      stage: 2,
    });

    // 3. Interface Bus Strip
    const busH = bodyH * 0.22;
    const interfaceBus = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.72, busH, 0.18),
      assets.getToonMaterial("copper"),
      { name: "interface-bus" }
    );
    interfaceBus.position.set(0, bodyBaseY + busH * 0.5 + 0.12, d * 0.3);
    ctx.registerPart({
      partId: "interface-bus",
      label: "I/O Interface Bus",
      role: "connector",
      object: interfaceBus,
      explodedOffset: [0, 0.52, 0.36],
      stage: 2,
    });

    // 4. Outer Service Chassis Casing (X-Ray shell)
    const chassisH = bodyH * 0.9;
    const chassis = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.9, chassisH, d * 0.88),
      shellMaterial,
      { name: "service-chassis-casing", isShell: true }
    );
    chassis.position.set(0, bodyBaseY + chassisH * 0.5, 0);
    ctx.registerPart({
      partId: "service-chassis-casing",
      label: "Service Chassis Casing",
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
      "Wide compute enclosure containing 6 instanced worker cores arranged over a slotted task queue tray.",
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

    // 1. Task Queue Tray + Instanced Job Slots
    const trayGroup = new THREE.Group();
    trayGroup.name = "task-queue-tray";
    const trayH = 0.14;
    const trayY = bodyBaseY + trayH * 0.5 + 0.08;
    const tray = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.78, trayH, d * 0.28),
      assets.getToonMaterial("slate"),
      { name: "queue-tray-base" }
    );
    tray.position.set(0, trayY, d * 0.24);
    trayGroup.add(tray);

    const slotGeo = assets.getBoxGeometry(0.2, 0.08, 0.26);
    const slotTransforms = [-0.66, -0.22, 0.22, 0.66].map((x) => ({
      position: [x, trayY + trayH * 0.5 + 0.042, d * 0.24] as const,
    }));
    trayGroup.add(
      ctx.createInstancedPart(
        slotGeo,
        assets.getToonMaterial("copper"),
        slotTransforms,
        { name: "queue-tray-slots" }
      )
    );

    ctx.registerPart({
      partId: "task-queue-tray",
      label: "Task Queue Tray",
      role: "internal",
      object: trayGroup,
      explodedOffset: [0, 0.34, 0.32],
      stage: 1,
    });

    // 2. Instanced Worker Cores (3 x 2 grid = 6 worker cores)
    const coreH = bodyH * 0.46;
    const coreR = 0.16;
    const coreY = bodyBaseY + coreH * 0.5 + 0.26;
    const coreGeo = assets.getCylinderGeometry(coreR, coreR, coreH, 16);
    const coreTransforms: { position: readonly [number, number, number] }[] = [];
    const xs = [-w * 0.26, 0, w * 0.26];
    const zs = [-d * 0.22, -d * 0.02];
    for (const z of zs) {
      for (const x of xs) {
        coreTransforms.push({ position: [x, coreY, z] });
      }
    }
    const workerCores = ctx.createInstancedPart(
      coreGeo,
      assets.getToonMaterial(accentPalette),
      coreTransforms,
      { name: "worker-cores-instanced" }
    );
    ctx.registerPart({
      partId: "worker-cores-instanced",
      label: "Parallel Worker Cores (x6)",
      role: "core",
      object: workerCores,
      explodedOffset: [0, 0.78, 0],
      stage: 2,
    });

    // 3. Outer Pool Enclosure (X-Ray shell)
    const enclosureH = bodyH * 0.88;
    const enclosure = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.92, enclosureH, d * 0.88),
      shellMaterial,
      { name: "worker-pool-enclosure", isShell: true }
    );
    enclosure.position.set(0, bodyBaseY + enclosureH * 0.5, 0);
    ctx.registerPart({
      partId: "worker-pool-enclosure",
      label: "Worker Pool Enclosure",
      role: "casing",
      object: enclosure,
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
