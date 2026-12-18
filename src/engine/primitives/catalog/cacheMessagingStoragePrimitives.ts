import * as THREE from "three";
import { COPLANAR_SEPARATION_EPSILON, joinGeometries } from "../geometryFactory";
import type { PrimitiveBuildSpec } from "../primitiveBuilder";
import type { PrimitiveType } from "../primitiveTypes";
import { INFRA_ACCENT, INFRA_TONES, resolveInfraAccent } from "./infraModels";
import {
  DATA_TONES,
  addBrokerLane,
  addCapacityBar,
  addConsumerPorts,
  addDatabaseDrum,
  addHitMissLeds,
  addLogModule,
  addMemoryBank,
  addQueueStack,
  addTopicManifold,
  buildOpenFrame,
} from "./infraModelsData";

export const CACHE_NODE_SPEC: PrimitiveBuildSpec = {
  type: "CacheNode",
  category: "cache",
  defaultDisplayName: "Cache Node",
  defaultDimensions: { width: 1.75, height: 1.85, depth: 1.75 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentEmerald",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Provides sub-millisecond in-memory key-value caching to shield origin databases from hot read spikes.",
    domainTags: ["cache", "memory", "redis", "key-value"],
    scalingNotes: "Vertical RAM sizing or read-replica offloading.",
    internalSummary:
      "Open-ribbed cylindrical memory shroud framing a chamfered emerald RAM drum, 3 toroidal bank rings, and a front copper key-slot index rail.",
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
        id: "in-cache",
        label: "Cache Read/Write In",
        portType: "cache",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 350,
        compatibleWith: ["cache", "generic"],
      },
      {
        id: "out-db",
        label: "Origin Miss Out",
        portType: "database",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 150,
        compatibleWith: ["database", "cache"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.cache);
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;

    // In-memory cache appliance: open frame, two tiers of DIMM banks and a
    // front panel with capacity bar and hit/miss LEDs.
    const frame = buildOpenFrame(ctx, {
      width: w * 0.9,
      depth: d * 0.8,
      height: h - bodyBaseY - 0.05,
      baseY: bodyBaseY,
    });
    const span = frame.innerTop - frame.innerBottom;
    const panelH = 0.3;
    const tierH = (span - panelH - 0.06) / 2;
    const inW = frame.innerWidth;
    const z = frame.frontZ;

    const ram = ctx.createDetailPart(
      `cache-ram:${key}:${accent}`,
      (kit) => {
        kit.box(inW, span - panelH, 0.03, [0, frame.innerBottom + panelH + (span - panelH) * 0.5, z - 0.3], INFRA_TONES.cavity);
        for (let t = 0; t < 2; t++) {
          addMemoryBank(kit, {
            x: 0,
            y: frame.innerBottom + panelH + 0.03 + t * (tierH + 0.02),
            z: z - 0.14,
            trayWidth: inW * 0.96,
            count: 4,
            moduleHeight: tierH - 0.08,
            accent,
          });
        }
      },
      { name: "memory-drum" }
    );
    ctx.registerPart({
      partId: "memory-drum",
      label: "RAM Module Banks",
      role: "core",
      object: ram,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    const panel = ctx.createDetailPart(
      `cache-panel:${key}:${accent}`,
      (kit) => {
        const cy = frame.innerBottom + panelH * 0.5;
        kit.box(inW, panelH - 0.02, 0.03, [0, cy, z], INFRA_TONES.bezel, { edges: true });
        kit.box(inW * 0.96, 0.02, 0.02, [0, cy + panelH * 0.4, z + 0.02], accent, { glow: 1.0 });
        addCapacityBar(kit, {
          center: [-inW * 0.2, cy - 0.01, z + 0.02],
          width: inW * 0.5,
          height: 0.1,
          segments: 12,
          filled: 8,
          color: accent,
        });
        addHitMissLeds(kit, [inW * 0.22, cy - 0.01, z + 0.02], 0.04);
        kit.box(0.04, 0.04, 0.02, [inW * 0.36, cy - 0.01, z + 0.02], INFRA_TONES.ledIdle, { glow: 1.1, status: true });
        for (let i = 0; i < 10; i++) {
          kit.box(0.012, panelH * 0.2, 0.016, [-inW * 0.45 + i * 0.03, cy - panelH * 0.3, z + 0.018], INFRA_TONES.port);
        }
      },
      { name: "key-slot-assembly", edges: true }
    );
    ctx.registerPart({
      partId: "key-slot-assembly",
      label: "Capacity & Hit/Miss Panel",
      role: "internal",
      object: panel,
      explodedOffset: [0, 0.88, 0.24],
      stage: 2,
    });

    const shroud = new THREE.Group();
    shroud.name = "cache-cylindrical-shroud";
    shroud.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "cache-frame",
        isShell: true,
      })
    );
    ctx.registerPart({
      partId: "cache-cylindrical-shroud",
      label: "Cache Appliance Frame",
      role: "casing",
      object: shroud,
      explodedOffset: [0, 1.32, 0],
      stage: 3,
    });
  },
};

export const CACHE_CLUSTER_SPEC: PrimitiveBuildSpec = {
  type: "CacheCluster",
  category: "cache",
  defaultDisplayName: "Cache Cluster",
  defaultDimensions: { width: 2.5, height: 1.85, depth: 1.9 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentEmerald",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Partitions hot keyspace across multiple in-memory cache shards with replication bus synchronization.",
    domainTags: ["cache", "cluster", "sharded", "replication"],
    scalingNotes: "Consistent hashing across N cache shards.",
    internalSummary:
      "Open-bay cluster gantry exposing 3 chamfered emerald memory drums beneath an overhead copper replication bridge.",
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
        id: "in-cache",
        label: "Cluster Cache In",
        portType: "cache",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 500,
        compatibleWith: ["cache", "generic"],
      },
      {
        id: "out-db",
        label: "Origin Read-Through Out",
        portType: "database",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 220,
        compatibleWith: ["database", "cache"],
      },
      {
        id: "repl-sync",
        label: "Shard Replication Sync",
        portType: "replication",
        direction: "bidirectional",
        localPosition: [0, portY, dims.depth * 0.5],
        normal: [0, 0, 1],
        capacity: 240,
        compatibleWith: ["replication", "cache", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.cache);
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;

    const frame = buildOpenFrame(ctx, {
      width: w * 0.92,
      depth: d * 0.84,
      height: h - bodyBaseY - 0.05,
      baseY: bodyBaseY,
    });
    const span = frame.innerTop - frame.innerBottom;
    const panelH = 0.26;
    const busSpace = 0.2;
    const tierH = (span - panelH - busSpace - 0.06) / 2;
    const pitch = frame.innerWidth / 3;
    const nodeW = pitch - 0.05;
    const z = frame.frontZ;
    const xs = [-pitch, 0, pitch];

    const banks = ctx.createDetailPart(
      `cache-cluster-banks:${key}:${accent}`,
      (kit) => {
        for (const x of xs) {
          const bodyH = span - busSpace;
          kit.box(nodeW, bodyH, 0.03, [x, frame.innerBottom + bodyH * 0.5, z - 0.3], INFRA_TONES.cavity);
          for (let t = 0; t < 2; t++) {
            addMemoryBank(kit, {
              x,
              y: frame.innerBottom + panelH + 0.03 + t * (tierH + 0.02),
              z: z - 0.14,
              trayWidth: nodeW * 0.96,
              count: 3,
              moduleHeight: tierH - 0.08,
              accent,
            });
          }
          const cy = frame.innerBottom + panelH * 0.5;
          kit.box(nodeW, panelH - 0.02, 0.03, [x, cy, z], INFRA_TONES.bezel, { edges: true });
          addCapacityBar(kit, {
            center: [x - nodeW * 0.12, cy, z + 0.02],
            width: nodeW * 0.6,
            height: 0.08,
            segments: 8,
            filled: 5,
            color: accent,
          });
          addHitMissLeds(kit, [x + nodeW * 0.28, cy, z + 0.02], 0.03);
          kit.box(0.03, 0.03, 0.02, [x + nodeW * 0.4, cy, z + 0.02], INFRA_TONES.ledIdle, { glow: 1.1, status: true });
        }
      },
      { name: "cache-shard-cylinders" }
    );
    ctx.registerPart({
      partId: "cache-shard-cylinders",
      label: "Cache Node Banks (x3)",
      role: "core",
      object: banks,
      explodedOffset: [0, 0.44, 0],
      stage: 1,
    });

    const bus = ctx.createDetailPart(
      `cache-cluster-bus:${key}:${accent}`,
      (kit) => {
        const busY = frame.innerTop - 0.07;
        kit.box(frame.innerWidth * 0.94, 0.07, 0.08, [0, busY, z - 0.14], DATA_TONES.copper, { glow: 0.3 });
        kit.box(frame.innerWidth * 0.94, 0.02, 0.02, [0, busY, z - 0.1], accent, { glow: 1.0 });
        for (const x of xs) {
          kit.box(0.06, 0.1, 0.06, [x, busY - 0.08, z - 0.14], INFRA_TONES.trim);
          kit.box(0.04, 0.04, 0.02, [x, busY, z - 0.095], INFRA_TONES.ledIdle, { glow: 1.1, status: true });
        }
        // Replication-sync socket at the front centre.
        kit.box(0.22, 0.12, 0.08, [0, frame.innerBottom + 0.06, z + 0.04], INFRA_TONES.trim);
        kit.box(0.12, 0.06, 0.09, [0, frame.innerBottom + 0.06, z + 0.045], INFRA_TONES.port);
      },
      { name: "cache-replication-bus", edges: false }
    );
    ctx.registerPart({
      partId: "cache-replication-bus",
      label: "Cluster Interconnect",
      role: "connector",
      object: bus,
      explodedOffset: [0, 0.92, 0],
      stage: 2,
    });

    const housing = new THREE.Group();
    housing.name = "cache-cluster-housing";
    housing.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "cache-cluster-frame",
        isShell: true,
      })
    );
    ctx.registerPart({
      partId: "cache-cluster-housing",
      label: "Cache Cluster Gantry",
      role: "casing",
      object: housing,
      explodedOffset: [0, 1.32, 0],
      stage: 3,
    });
  },
};

export const MESSAGE_BROKER_SPEC: PrimitiveBuildSpec = {
  type: "MessageBroker",
  category: "messaging",
  defaultDisplayName: "Message Broker",
  defaultDimensions: { width: 2.4, height: 1.75, depth: 1.9 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentAmber",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Routes pub/sub event streams across durable topic partitions to decouple producers and consumer groups.",
    domainTags: ["messaging", "kafka", "pubsub", "broker", "partitions"],
    scalingNotes: "Partition count scales consumer parallelism.",
    internalSummary:
      "Open-bay broker frame showcasing an amber topic ingress manifold feeding 3 parallel commit-log partition lanes with sliding copper offset cursors.",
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
        label: "Producer Publish In",
        portType: "messaging",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 350,
        compatibleWith: ["messaging", "generic"],
      },
      {
        id: "out-msg",
        label: "Consumer Group Out",
        portType: "messaging",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, -0.36],
        normal: [1, 0, 0],
        capacity: 300,
        compatibleWith: ["messaging"],
      },
      {
        id: "out-sub",
        label: "Subscriber Stream Out",
        portType: "messaging",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0.36],
        normal: [1, 0, 0],
        capacity: 300,
        compatibleWith: ["messaging"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.messaging);
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;

    const frame = buildOpenFrame(ctx, {
      width: w * 0.92,
      depth: d * 0.88,
      height: h - bodyBaseY - 0.05,
      baseY: bodyBaseY,
    });
    const span = frame.innerTop - frame.innerBottom;
    const laneCount = 4;
    const laneStep = (span - 0.06) / laneCount;
    const laneH = laneStep - 0.05;
    const laneBase = frame.innerBottom + 0.03;
    const laneYs = Array.from({ length: laneCount }, (_, i) => laneBase + laneStep * i + laneH * 0.45);
    const halfW = frame.innerWidth * 0.5;
    const manifoldW = 0.36;
    const manifoldX = -halfW + manifoldW * 0.5 + 0.02;
    const pipeLen = 0.2;
    const laneLeft = manifoldX + manifoldW * 0.5 + pipeLen - 0.02;
    const portX = halfW - 0.12;
    const laneW = portX - 0.12 - laneLeft;
    const laneZ = frame.frontZ - 0.3;

    const manifold = ctx.createDetailPart(
      `broker-manifold:${key}:${accent}`,
      (kit) => {
        addTopicManifold(kit, {
          center: [manifoldX, laneBase, laneZ],
          width: manifoldW,
          height: span - 0.06,
          depth: 0.5,
          accent,
          laneYs,
          laneZ,
          pipeLength: pipeLen,
        });
        // Producer publish plate on the front.
        kit.box(0.2, 0.04, 0.02, [manifoldX, laneBase + 0.03, laneZ + 0.28], accent, { glow: 0.9 });
      },
      { name: "topic-manifold" }
    );
    ctx.registerPart({
      partId: "topic-manifold",
      label: "Topic Routing Manifold",
      role: "core",
      object: manifold,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    const lanes = ctx.createDetailPart(
      `broker-lanes:${key}:${accent}`,
      (kit) => {
        for (let i = 0; i < laneCount; i++) {
          addBrokerLane(kit, {
            center: [laneLeft + laneW * 0.5, laneBase + laneStep * i, laneZ],
            width: laneW,
            height: laneH,
            depth: 0.5,
            accent,
            blocks: 4 + ((i * 2) % 4),
          });
        }
        addConsumerPorts(kit, { x: portX, z: laneZ, ys: laneYs, accent });
      },
      { name: "partition-lanes" }
    );
    ctx.registerPart({
      partId: "partition-lanes",
      label: "Partition Lanes (x4)",
      role: "internal",
      object: lanes,
      explodedOffset: [0.24, 0.8, 0],
      stage: 2,
    });

    const group = new THREE.Group();
    group.name = "broker-outer-frame";
    group.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "broker-frame",
        isShell: true,
      })
    );
    ctx.registerPart({
      partId: "broker-outer-frame",
      label: "Broker Chassis Frame",
      role: "casing",
      object: group,
      explodedOffset: [0, 1.28, 0],
      stage: 3,
    });
  },
};

export const QUEUE_NODE_SPEC: PrimitiveBuildSpec = {
  type: "QueueNode",
  category: "messaging",
  defaultDisplayName: "Queue Node",
  defaultDimensions: { width: 2.3, height: 1.4, depth: 1.6 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "accentAmber",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Buffers burst traffic in ordered FIFO slots, providing backpressure smoothing and retry isolation.",
    domainTags: ["queue", "fifo", "buffer", "backpressure"],
    scalingNotes: "Partitioned or sharded queues absorb producer spikes.",
    internalSummary:
      "Open-top FIFO conveyor trough with copper guide rails flanking 5 beveled message blocks along the queue lane.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.4;
    return [
      {
        id: "in-msg",
        label: "Enqueue In",
        portType: "messaging",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 300,
        compatibleWith: ["messaging", "generic"],
      },
      {
        id: "out-msg",
        label: "Dequeue Out",
        portType: "messaging",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 250,
        compatibleWith: ["messaging", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, assets, bodyBaseY, shellMaterial } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.messaging);
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;
    const floorH = 0.11;
    const blockH = 0.14;

    // 1. Message blocks accumulating towards the enqueue end (FIFO).
    const slots = ctx.createDetailPart(
      `queue-blocks:${key}:${accent}`,
      (kit) => {
        addQueueStack(kit, {
          startX: -0.75,
          pitch: 0.25,
          floorY: bodyBaseY + floorH,
          z: 0,
          blockW: 0.22,
          blockH,
          blockD: d * 0.34,
          heights: [3, 3, 2, 2, 2, 1, 1],
          accent,
        });
      },
      { name: "fifo-queue-slots" }
    );
    ctx.registerPart({
      partId: "fifo-queue-slots",
      label: "FIFO Message Blocks",
      role: "core",
      object: slots,
      explodedOffset: [0, 0.45, 0],
      stage: 1,
    });

    // 2. Guide rails, enqueue gate light and consumer activity LEDs.
    const rails = ctx.createDetailPart(
      `queue-rails:${key}:${accent}`,
      (kit) => {
        const railY = bodyBaseY + floorH + 0.04;
        for (const sz of [-1, 1]) {
          kit.box(w * 0.8, 0.05, 0.05, [0, railY, sz * d * 0.26], DATA_TONES.copper, { glow: 0.25 });
        }
        kit.box(0.05, 0.3, d * 0.5, [-w * 0.43, bodyBaseY + floorH + 0.15, 0], accent, { glow: 0.8 });
        for (let i = 0; i < 3; i++) {
          kit.box(0.05, 0.05, 0.05, [w * 0.43, bodyBaseY + floorH + 0.1 + i * 0.09, d * 0.22 - i * 0.22], INFRA_TONES.ledIdle, {
            glow: 1.1,
            status: i !== 1,
          });
        }
      },
      { name: "fifo-guide-rails", edges: false }
    );
    ctx.registerPart({
      partId: "fifo-guide-rails",
      label: "Gate & Consumer LEDs",
      role: "internal",
      object: rails,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Open-top buffer trough (X-Ray shell).
    const wallH = bodyH * 0.36;
    const wallY = bodyBaseY + floorH + wallH * 0.5 + COPLANAR_SEPARATION_EPSILON;
    const floorGeo = assets.getBeveledBoxGeometry(w * 0.92, floorH, d * 0.86, 0.02, 2);
    const wallGeo = assets.getBeveledBoxGeometry(w * 0.9, wallH, 0.1, 0.015, 1);
    const endGateGeo = assets.getBeveledBoxGeometry(0.1, wallH * 0.9, d * 0.68, 0.014, 1);
    const mergedTroughGeo = joinGeometries(
      [
        { geometry: floorGeo, position: [0, bodyBaseY + floorH * 0.5, 0] },
        { geometry: wallGeo, position: [0, wallY, d * 0.38] },
        { geometry: wallGeo, position: [0, wallY, -d * 0.38] },
        { geometry: endGateGeo, position: [-w * 0.41, wallY, 0] },
        { geometry: endGateGeo, position: [w * 0.41, wallY, 0] },
      ],
      ctx.resources,
      { groundToZero: false, layerSeparation: 0 }
    );
    const trough = ctx.createOutlinedPart(mergedTroughGeo, shellMaterial, {
      name: "queue-buffer-trough",
      isShell: true,
    });
    ctx.registerPart({
      partId: "queue-buffer-trough",
      label: "Open FIFO Buffer Trough",
      role: "casing",
      object: trough,
      explodedOffset: [0, 1.05, 0],
      stage: 3,
    });
  },
};

export const DATABASE_NODE_SPEC: PrimitiveBuildSpec = {
  type: "DatabaseNode",
  category: "storage",
  defaultDisplayName: "Database Node",
  defaultDimensions: { width: 2.1, height: 2.25, depth: 1.9 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "copper",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Durable transactional storage engine combining SQL/query parsing, B-Tree index lookup, and WAL platter persistence.",
    domainTags: ["database", "storage", "acid", "wal", "btree"],
    scalingNotes: "Scale via read replicas, partitioning, or NVMe IOPS.",
    internalSummary:
      "Open-bay structural cage framing a 3-disc chamfered WAL storage platter stack, blue B-Tree index disc, and emerald query parser crown.",
  },
  hasInternalAssembly: true,
  xrayConfig: {
    enabledByDefault: false,
    shellOpacity: 0.24,
    preserveOutlines: true,
  },
  createPorts: (dims) => {
    const portY = 0.5;
    return [
      {
        id: "in-db",
        label: "Query / Write In",
        portType: "database",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 200,
        compatibleWith: ["database", "generic"],
      },
      {
        id: "out-repl",
        label: "WAL Replication Out",
        portType: "replication",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 180,
        compatibleWith: ["replication", "database"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.database);
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;

    const frame = buildOpenFrame(ctx, {
      width: w * 0.9,
      depth: d * 0.8,
      height: h - bodyBaseY - 0.05,
      baseY: bodyBaseY,
    });
    const halfW = frame.innerWidth * 0.5;
    const drumR = 0.5;
    const drumX = -halfW + drumR + 0.12;
    const tierH = 0.2;
    const tiers = Math.min(6, Math.floor((frame.innerTop - frame.innerBottom - 0.4) / (tierH + 0.026)));
    const drumTop =
      frame.innerBottom + 0.07 + tiers * tierH + (tiers - 1) * 0.026 + 0.045 + 0.014;

    // 1. Layered storage drum with media slots and read/write LEDs.
    const drum = ctx.createDetailPart(
      `db-drum:${key}:${accent}`,
      (kit) => {
        addDatabaseDrum(kit, {
          center: [drumX, frame.innerBottom, 0],
          radius: drumR,
          tiers,
          tierHeight: tierH,
          accent,
          badge: 2,
        });
      },
      { name: "wal-storage-platter" }
    );
    ctx.registerPart({
      partId: "wal-storage-platter",
      label: "Layered Storage Drum",
      role: "core",
      object: drum,
      explodedOffset: [0, 0.32, 0],
      stage: 1,
    });

    // 2. WAL / B-tree index module beside the drum.
    const modW = 0.55;
    const modX = halfW - modW * 0.5 - 0.06;
    const modH = Math.min(1.0, frame.innerTop - frame.innerBottom - 0.3);
    const wal = ctx.createDetailPart(
      `db-wal:${key}:${accent}`,
      (kit) => {
        addLogModule(kit, {
          center: [modX, frame.innerBottom, frame.frontZ - 0.3],
          width: modW,
          height: modH,
          depth: 0.7,
          accent: resolveInfraAccent(ctx, INFRA_ACCENT.storage),
          slabs: 4,
        });
      },
      { name: "btree-index-block" }
    );
    ctx.registerPart({
      partId: "btree-index-block",
      label: "WAL & Index Module",
      role: "internal",
      object: wal,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Query parser crown + replication tap above the drum.
    const parser = ctx.createDetailPart(
      `db-parser:${key}:${accent}`,
      (kit) => {
        kit.cylinder(drumR * 0.7, drumR * 0.78, 0.07, [drumX, drumTop + 0.035, 0], INFRA_TONES.bezel, { segments: 24, edges: true });
        kit.cylinder(drumR * 0.5, drumR * 0.5, 0.025, [drumX, drumTop + 0.0825, 0], accent, { segments: 24, glow: 1.1 });
        kit.box(0.05, 0.05, 0.03, [drumX + drumR * 0.55, drumTop + 0.04, drumR * 0.45], INFRA_TONES.ledIdle, { glow: 1.1, status: true });
        // Replication tap out to the +X port.
        kit.box(halfW - drumX - drumR - 0.1, 0.06, 0.06, [(drumX + drumR + halfW) * 0.5 - 0.05, frame.innerBottom + 0.18, 0], INFRA_TONES.trim);
      },
      { name: "query-parser-layer", edges: false }
    );
    ctx.registerPart({
      partId: "query-parser-layer",
      label: "Query Parser & Replication Tap",
      role: "internal",
      object: parser,
      explodedOffset: [0, 1.12, 0],
      stage: 2,
    });

    const housing = new THREE.Group();
    housing.name = "database-outer-housing";
    housing.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "database-frame",
        isShell: true,
      })
    );
    ctx.registerPart({
      partId: "database-outer-housing",
      label: "Database Structural Cage",
      role: "casing",
      object: housing,
      explodedOffset: [0, 1.48, 0],
      stage: 3,
    });
  },
};

export const SHARD_RING_SPEC: PrimitiveBuildSpec = {
  type: "ShardRing",
  category: "storage",
  defaultDisplayName: "Shard Ring",
  defaultDimensions: { width: 2.4, height: 1.65, depth: 2.4 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "copper",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Horizontally partitions state across a consistent-hash ring of autonomous storage shards.",
    domainTags: ["sharding", "hash-ring", "partitioning", "storage"],
    scalingNotes: "Add shard nodes along the ring to expand capacity.",
    internalSummary:
      "Low-profile octagonal plinth shroud exposing 4 radial chamfered shard cylinders coupled by a central copper torus ring bus.",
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
        id: "in-db",
        label: "Partitioned Query In",
        portType: "database",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0],
        normal: [-1, 0, 0],
        capacity: 320,
        compatibleWith: ["database", "generic"],
      },
      {
        id: "out-repl",
        label: "Ring Gossip / Repl",
        portType: "replication",
        direction: "bidirectional",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 260,
        compatibleWith: ["replication", "database", "generic"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.storage);
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;

    const frame = buildOpenFrame(ctx, {
      width: w * 0.92,
      depth: d * 0.92,
      height: h - bodyBaseY - 0.05,
      baseY: bodyBaseY,
    });
    const ringR = 0.74;
    const shardR = 0.22;
    const count = 6;
    const angles = Array.from({ length: count }, (_, i) => (i / count) * Math.PI * 2);
    const base = frame.innerBottom;

    // 1. Six shard drums on the ring, each facing outward with its own LEDs.
    const shards = ctx.createDetailPart(
      `shard-drums:${key}:${accent}`,
      (kit) => {
        for (const a of angles) {
          addDatabaseDrum(kit, {
            center: [Math.sin(a) * ringR, base, Math.cos(a) * ringR],
            radius: shardR,
            tiers: 3,
            tierHeight: 0.2,
            accent,
            faceAngle: a,
            badge: 1,
            segments: 20,
          });
        }
      },
      { name: "radial-shard-nodes" }
    );
    ctx.registerPart({
      partId: "radial-shard-nodes",
      label: "Shard Nodes (x6)",
      role: "core",
      object: shards,
      explodedOffset: [0, 0.36, 0],
      stage: 1,
    });

    // 2. Hash ring bus: hub, spokes and chord bars between neighbouring shards.
    const bus = ctx.createDetailPart(
      `shard-bus:${key}:${accent}`,
      (kit) => {
        const busY = base + 0.3;
        const chord = 2 * ringR * Math.sin(Math.PI / count);
        const apothem = ringR * Math.cos(Math.PI / count);
        kit.cylinder(0.2, 0.24, 0.5, [0, base + 0.25, 0], INFRA_TONES.bezel, { segments: 6, edges: true });
        kit.cylinder(0.14, 0.14, 0.02, [0, base + 0.51, 0], accent, { segments: 6, glow: 1.0 });
        kit.box(0.04, 0.04, 0.02, [0.1, base + 0.3, 0.2], INFRA_TONES.ledIdle, { glow: 1.1, status: true });
        for (let i = 0; i < count; i++) {
          const a = (angles[i] ?? 0) + Math.PI / count;
          kit.box(0.05, 0.05, chord - shardR * 1.6, [Math.sin(a) * apothem, busY, Math.cos(a) * apothem], accent, {
            glow: 0.8,
            rotation: [0, a + Math.PI * 0.5, 0],
          });
          const s = angles[i] ?? 0;
          kit.box(0.04, 0.04, ringR - shardR - 0.2, [Math.sin(s) * (ringR + 0.2 - shardR) * 0.5, base + 0.15, Math.cos(s) * (ringR + 0.2 - shardR) * 0.5], DATA_TONES.copper, {
            rotation: [0, s, 0],
          });
        }
      },
      { name: "shard-ring-bus", edges: false }
    );
    ctx.registerPart({
      partId: "shard-ring-bus",
      label: "Consistent-Hash Ring Bus",
      role: "connector",
      object: bus,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    const shroud = new THREE.Group();
    shroud.name = "shard-ring-shroud";
    shroud.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "shard-ring-frame",
        isShell: true,
      })
    );
    ctx.registerPart({
      partId: "shard-ring-shroud",
      label: "Ring Cradle Frame",
      role: "casing",
      object: shroud,
      explodedOffset: [0, 1.15, 0],
      stage: 3,
    });
  },
};

export const REPLICA_SET_SPEC: PrimitiveBuildSpec = {
  type: "ReplicaSet",
  category: "storage",
  defaultDisplayName: "Replica Set",
  defaultDimensions: { width: 2.5, height: 1.85, depth: 2.0 },
  defaultMaterial: {
    primaryPalette: "chassis",
    accentPalette: "copper",
  },
  defaultMetadata: {
    architecturalPurpose:
      "Maintains a primary read/write store synchronized with redundant secondary replicas for high availability.",
    domainTags: ["replication", "ha", "failover", "storage"],
    scalingNotes: "Offloads read traffic to secondaries while preserving quorum.",
    internalSummary:
      "Open-bay HA enclosure displaying 1 large chamfered Primary cylinder on the left and 2 smaller Secondary cylinders on the right joined by an emerald replication sync bridge.",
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
        id: "in-repl",
        label: "Replication Stream In",
        portType: "replication",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, 0.35],
        normal: [-1, 0, 0],
        capacity: 220,
        compatibleWith: ["replication", "database"],
      },
      {
        id: "in-db",
        label: "Write / Query In",
        portType: "database",
        direction: "input",
        localPosition: [-dims.width * 0.5, portY, -0.35],
        normal: [-1, 0, 0],
        capacity: 220,
        compatibleWith: ["database", "generic"],
      },
      {
        id: "out-db",
        label: "Read Replica Out",
        portType: "database",
        direction: "output",
        localPosition: [dims.width * 0.5, portY, 0],
        normal: [1, 0, 0],
        capacity: 280,
        compatibleWith: ["database", "replication"],
      },
    ];
  },
  assemble: (ctx) => {
    const { dimensions, bodyBaseY } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const accent = resolveInfraAccent(ctx, INFRA_ACCENT.database);
    const key = `${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}`;

    const frame = buildOpenFrame(ctx, {
      width: w * 0.92,
      depth: d * 0.88,
      height: h - bodyBaseY - 0.05,
      baseY: bodyBaseY,
    });
    const base = frame.innerBottom;
    const primaryX = -0.58;
    const replicaX = 0.55;
    const replicaZ = 0.42;

    // 1. Primary drum (large, two-bar leader badge).
    const primary = ctx.createDetailPart(
      `replica-primary:${key}:${accent}`,
      (kit) => {
        addDatabaseDrum(kit, {
          center: [primaryX, base, 0],
          radius: 0.4,
          tiers: 4,
          tierHeight: 0.22,
          accent,
          badge: 2,
        });
      },
      { name: "replica-primary-cylinder" }
    );
    ctx.registerPart({
      partId: "replica-primary-cylinder",
      label: "Primary Storage Node",
      role: "core",
      object: primary,
      explodedOffset: [-0.28, 0.38, 0],
      stage: 1,
    });

    // 2. Two smaller replica drums (single-bar replica badge).
    const replicas = ctx.createDetailPart(
      `replica-secondaries:${key}:${accent}`,
      (kit) => {
        for (const z of [-replicaZ, replicaZ]) {
          addDatabaseDrum(kit, {
            center: [replicaX, base, z],
            radius: 0.28,
            tiers: 3,
            tierHeight: 0.2,
            accent,
            badge: 1,
            segments: 20,
          });
        }
      },
      { name: "secondary-replica-cylinders" }
    );
    ctx.registerPart({
      partId: "secondary-replica-cylinders",
      label: "Secondary Replicas (x2)",
      role: "internal",
      object: replicas,
      explodedOffset: [0.28, 0.56, 0],
      stage: 1,
    });

    // 3. Replication link bars with sync LEDs.
    const link = ctx.createDetailPart(
      `replica-link:${key}:${accent}`,
      (kit) => {
        const y = base + 0.4;
        const x0 = primaryX + 0.4;
        const xm = (x0 + replicaX) * 0.5;
        kit.box(replicaX - x0 - 0.2, 0.06, 0.06, [(x0 + replicaX - 0.2) * 0.5, y, 0], accent, { glow: 0.9 });
        kit.box(0.06, 0.06, replicaZ * 2, [xm + 0.1, y, 0], accent, { glow: 0.9 });
        for (const z of [-replicaZ, replicaZ]) {
          kit.box(replicaX - 0.28 - xm - 0.1, 0.06, 0.06, [(xm + 0.1 + replicaX - 0.28) * 0.5, y, z], accent, { glow: 0.9 });
          kit.box(0.05, 0.05, 0.05, [replicaX - 0.28 - 0.06, y + 0.07, z], INFRA_TONES.ledIdle, { glow: 1.1, status: true });
        }
        kit.box(0.05, 0.05, 0.05, [x0 + 0.04, y + 0.07, 0], INFRA_TONES.ledBlue, { glow: 1.0 });
      },
      { name: "replication-link-bridge", edges: false }
    );
    ctx.registerPart({
      partId: "replication-link-bridge",
      label: "Replication Sync Bars",
      role: "connector",
      object: link,
      explodedOffset: [0, 0.88, 0],
      stage: 2,
    });

    const enclosure = new THREE.Group();
    enclosure.name = "replicaset-enclosure";
    enclosure.add(
      ctx.createOutlinedPart(frame.geometry, ctx.shellMaterial, {
        name: "replicaset-frame",
        isShell: true,
      })
    );
    ctx.registerPart({
      partId: "replicaset-enclosure",
      label: "Replica Set Enclosure",
      role: "casing",
      object: enclosure,
      explodedOffset: [0, 1.28, 0],
      stage: 3,
    });
  },
};

export const CACHE_MESSAGING_STORAGE_SPECS: readonly PrimitiveBuildSpec[] = [
  CACHE_NODE_SPEC,
  CACHE_CLUSTER_SPEC,
  MESSAGE_BROKER_SPEC,
  QUEUE_NODE_SPEC,
  DATABASE_NODE_SPEC,
  SHARD_RING_SPEC,
  REPLICA_SET_SPEC,
];

export type CacheMessagingStoragePrimitiveType = Extract<
  PrimitiveType,
  | "CacheNode"
  | "CacheCluster"
  | "MessageBroker"
  | "QueueNode"
  | "DatabaseNode"
  | "ShardRing"
  | "ReplicaSet"
>;
