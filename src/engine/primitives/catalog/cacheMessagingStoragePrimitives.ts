import * as THREE from "three";
import { COPLANAR_SEPARATION_EPSILON, joinGeometries } from "../geometryFactory";
import {
  assembleOpenBayEnclosure,
  type PrimitiveBuildSpec,
} from "../primitiveBuilder";
import type { PrimitiveType } from "../primitiveTypes";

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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const radius = Math.min(w, d) * 0.44;

    // 1. Chamfered Emerald In-Memory Drum
    const drumH = bodyH * 0.62;
    const drumR = radius * 0.54;
    const memoryDrum = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(drumR, drumR, drumH, 24, 0.025),
      assets.getToonMaterial(accentPalette),
      { name: "memory-drum" }
    );
    memoryDrum.position.set(0, bodyBaseY + drumH * 0.5 + 0.12, 0);
    ctx.registerPart({
      partId: "memory-drum",
      label: "In-Memory Drum",
      role: "core",
      object: memoryDrum,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Key-Slot Index Rail + 3 Toroidal RAM Bank Rings
    const keyGroup = new THREE.Group();
    keyGroup.name = "key-slot-assembly";
    const keySlot = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(0.18, bodyH * 0.54, 0.14, 0.02, 2),
      assets.getToonMaterial("copperBus"),
      { name: "key-slot-rail" }
    );
    keySlot.position.set(0, bodyBaseY + bodyH * 0.45, drumR + 0.09);
    keyGroup.add(keySlot);

    const ringGeo = assets.getTorusGeometry(drumR * 1.14, 0.04, 24, 10);
    const ringTransforms = [0.28, 0.48, 0.68].map((ratio) => ({
      position: [0, bodyBaseY + bodyH * ratio, 0] as const,
      rotation: [Math.PI * 0.5, 0, 0] as const,
    }));
    keyGroup.add(
      ctx.createInstancedPart(
        ringGeo,
        assets.getToonMaterial("ceramicTrim"),
        ringTransforms,
        { name: "key-slot-rings" }
      )
    );

    ctx.registerPart({
      partId: "key-slot-assembly",
      label: "Key Slot Index & RAM Rings",
      role: "internal",
      object: keyGroup,
      explodedOffset: [0, 0.88, 0.24],
      stage: 2,
    });

    // 3. Open-Ribbed Cylindrical Shroud (Chamfered Base & Crown Rings + 4 Ribs + Glass Sleeve)
    const shroudGroup = new THREE.Group();
    shroudGroup.name = "cache-cylindrical-shroud";
    const shroudH = bodyH * 0.88;
    const ringH = 0.13;
    const ribH = Math.max(
      0.2,
      shroudH - ringH * 2 - COPLANAR_SEPARATION_EPSILON * 2
    );
    const ribY = bodyBaseY + ringH + ribH * 0.5 + COPLANAR_SEPARATION_EPSILON;

    const baseRing = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(radius, radius * 1.04, ringH, 24, 0.02),
      shellMaterial,
      { name: "cache-shroud-base", isShell: true }
    );
    baseRing.position.set(0, bodyBaseY + ringH * 0.5, 0);
    shroudGroup.add(baseRing);

    const ribGeo = assets.getBeveledBoxGeometry(0.1, ribH, 0.1, 0.014, 1);
    const ribOrbit = radius * 0.88;
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const rib = ctx.createOutlinedPart(ribGeo, shellMaterial, {
        name: `cache-shroud-rib-${i}`,
        isShell: true,
        silhouette: false,
      });
      rib.position.set(
        Math.cos(angle) * ribOrbit,
        ribY,
        Math.sin(angle) * ribOrbit
      );
      shroudGroup.add(rib);
    }

    const topRing = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(radius * 0.92, radius, ringH, 24, 0.02),
      shellMaterial,
      { name: "cache-shroud-cap", isShell: true }
    );
    topRing.position.set(
      0,
      bodyBaseY + ringH + ribH + ringH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
      0
    );
    shroudGroup.add(topRing);

    const glassSleeve = ctx.createOutlinedPart(
      assets.getCylinderGeometry(radius * 0.9, radius * 0.9, ribH * 0.88, 24),
      assets.getToonMaterial("panelGlass"),
      {
        name: "cache-glass-sleeve",
        silhouette: false,
        castShadow: false,
        receiveShadow: false,
      }
    );
    glassSleeve.position.set(0, ribY, 0);
    shroudGroup.add(glassSleeve);

    ctx.registerPart({
      partId: "cache-cylindrical-shroud",
      label: "Memory Drum Cage",
      role: "casing",
      object: shroudGroup,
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
    const { dimensions, assets, bodyBaseY, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Three Exposed Chamfered Cache Shard Drums + Base Collars
    const shardGroup = new THREE.Group();
    shardGroup.name = "cache-shard-cylinders";
    const shardH = bodyH * 0.54;
    const shardR = 0.26;
    const shardY = bodyBaseY + shardH * 0.5 + 0.13;
    const shardXs = [-w * 0.28, 0, w * 0.28];

    const shardGeo = assets.getChamferedCylinderGeometry(
      shardR,
      shardR * 1.06,
      shardH,
      20,
      0.025
    );
    shardGroup.add(
      ctx.createInstancedPart(
        shardGeo,
        assets.getToonMaterial(accentPalette),
        shardXs.map((x) => ({ position: [x, shardY, 0] as const })),
        { name: "cache-shard-drums" }
      )
    );

    const collarGeo = assets.getChamferedCylinderGeometry(
      shardR * 0.88,
      shardR * 0.88,
      0.055,
      18,
      0.012
    );
    shardGroup.add(
      ctx.createInstancedPart(
        collarGeo,
        assets.getToonMaterial("ceramicTrim"),
        shardXs.map((x) => ({
          position: [x, shardY + shardH * 0.5 + 0.03, 0] as const,
        })),
        { name: "cache-shard-caps" }
      )
    );

    ctx.registerPart({
      partId: "cache-shard-cylinders",
      label: "Cache Shard Drums (x3)",
      role: "core",
      object: shardGroup,
      explodedOffset: [0, 0.44, 0],
      stage: 1,
    });

    // 2. Sculpted Overhead Copper Replication Bridge + Drum Tap Collars
    const busGroup = new THREE.Group();
    busGroup.name = "cache-replication-bus";
    const busH = 0.14;
    const busY =
      shardY + shardH * 0.5 + busH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.08;
    const replBus = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.78, busH, 0.26, 0.02, 2),
      assets.getToonMaterial("copperBus"),
      { name: "cache-replication-bridge" }
    );
    replBus.position.set(0, busY, 0);
    busGroup.add(replBus);

    const tapGeo = assets.getChamferedCylinderGeometry(
      0.09,
      0.11,
      0.08,
      14,
      0.012
    );
    busGroup.add(
      ctx.createInstancedPart(
        tapGeo,
        assets.getToonMaterial("copper"),
        shardXs.map((x) => ({
          position: [x, busY - busH * 0.5 - 0.03, 0] as const,
        })),
        { name: "cache-replication-taps" }
      )
    );

    ctx.registerPart({
      partId: "cache-replication-bus",
      label: "Shard Replication Bridge",
      role: "connector",
      object: busGroup,
      explodedOffset: [0, 0.92, 0],
      stage: 2,
    });

    // 3. Open-Bay Cluster Gantry Frame (X-Ray shell)
    const housing = assembleOpenBayEnclosure(ctx, {
      name: "cache-cluster-housing",
      width: w * 0.92,
      height: bodyH * 0.88,
      depth: d * 0.86,
      postSize: 0.11,
      plinthHeight: 0.11,
      topFrameHeight: 0.1,
      topFrameThickness: 0.14,
    });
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
    const { dimensions, assets, bodyBaseY, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const laneZs = [-d * 0.24, 0, d * 0.24];

    // 1. Topic Ingress Manifold Block + 3 Partition Fan-Out Collars
    const manifoldGroup = new THREE.Group();
    manifoldGroup.name = "topic-manifold";
    const manifoldH = bodyH * 0.54;
    const manifoldY = bodyBaseY + manifoldH * 0.5 + 0.14;
    const manifold = ctx.createOutlinedPart(
      assets.getBeveledBoxGeometry(w * 0.24, manifoldH, d * 0.68, 0.024, 2),
      assets.getToonMaterial(accentPalette),
      { name: "topic-manifold-core" }
    );
    manifold.position.set(-w * 0.26, manifoldY, 0);
    manifoldGroup.add(manifold);

    const collarGeo = assets.getChamferedCylinderGeometry(
      0.065,
      0.075,
      0.12,
      12,
      0.012
    );
    manifoldGroup.add(
      ctx.createInstancedPart(
        collarGeo,
        assets.getToonMaterial("copper"),
        laneZs.map((z) => ({
          position: [-w * 0.12, bodyBaseY + 0.36, z] as const,
          rotation: [0, 0, Math.PI * 0.5] as const,
        })),
        { name: "topic-fanout-collars" }
      )
    );

    ctx.registerPart({
      partId: "topic-manifold",
      label: "Topic Routing Manifold",
      role: "core",
      object: manifoldGroup,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 2. Three Parallel Commit-Log Partition Lanes + Sliding Copper Offset Cursors
    const lanesGroup = new THREE.Group();
    lanesGroup.name = "partition-lanes";
    const laneH = bodyH * 0.28;
    const laneY = bodyBaseY + laneH * 0.5 + 0.2;
    const laneGeo = assets.getBeveledBoxGeometry(w * 0.5, laneH, 0.24, 0.02, 2);
    lanesGroup.add(
      ctx.createInstancedPart(
        laneGeo,
        assets.getToonMaterial("brushedAlloy"),
        laneZs.map((z) => ({ position: [w * 0.14, laneY, z] as const })),
        { name: "partition-lane-bars" }
      )
    );

    const cursorGeo = assets.getBeveledBoxGeometry(0.16, 0.12, 0.29, 0.018, 2);
    lanesGroup.add(
      ctx.createInstancedPart(
        cursorGeo,
        assets.getToonMaterial("copperBus"),
        laneZs.map((z, idx) => ({
          position: [w * (0.02 + idx * 0.1), laneY + laneH * 0.5 + 0.065, z] as const,
        })),
        { name: "partition-offset-cursors" }
      )
    );

    ctx.registerPart({
      partId: "partition-lanes",
      label: "Partition Log Lanes (x3)",
      role: "internal",
      object: lanesGroup,
      explodedOffset: [0.24, 0.8, 0],
      stage: 2,
    });

    // 3. Open-Bay Broker Chassis Frame (X-Ray shell)
    const frame = assembleOpenBayEnclosure(ctx, {
      name: "broker-outer-frame",
      width: w * 0.92,
      height: bodyH * 0.88,
      depth: d * 0.88,
      postSize: 0.11,
      plinthHeight: 0.11,
      topFrameHeight: 0.1,
      topFrameThickness: 0.14,
    });
    ctx.registerPart({
      partId: "broker-outer-frame",
      label: "Broker Chassis Frame",
      role: "casing",
      object: frame,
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Five Staggered Beveled FIFO Message Slot Blocks
    const slotsGroup = new THREE.Group();
    slotsGroup.name = "fifo-queue-slots";
    const slotH = bodyH * 0.46;
    const slotY = bodyBaseY + slotH * 0.5 + 0.14;
    const slotGeo = assets.getBeveledBoxGeometry(0.24, slotH, d * 0.42, 0.022, 2);
    const slotXs = [-0.68, -0.34, 0, 0.34, 0.68];
    slotsGroup.add(
      ctx.createInstancedPart(
        slotGeo,
        assets.getToonMaterial(accentPalette),
        slotXs.map((x, idx) => ({
          position: [x, slotY + (idx % 2 === 0 ? 0 : 0.03), 0] as const,
        })),
        { name: "fifo-message-blocks" }
      )
    );

    const capGeo = assets.getBoxGeometry(0.16, 0.036, d * 0.28);
    slotsGroup.add(
      ctx.createInstancedPart(
        capGeo,
        assets.getToonMaterial("ceramicTrim"),
        slotXs.map((x, idx) => ({
          position: [
            x,
            slotY + slotH * 0.5 + 0.02 + (idx % 2 === 0 ? 0 : 0.03),
            0,
          ] as const,
        })),
        { name: "fifo-slot-caps", includeEdges: false }
      )
    );

    ctx.registerPart({
      partId: "fifo-queue-slots",
      label: "FIFO Buffer Slots (x5)",
      role: "core",
      object: slotsGroup,
      explodedOffset: [0, 0.45, 0],
      stage: 1,
    });

    // 2. Dual Copper Conveyor Guide Rails
    const railH = bodyH * 0.28;
    const railGeo = assets.getBeveledBoxGeometry(w * 0.82, railH, 0.11, 0.018, 2);
    const rails = ctx.createInstancedPart(
      railGeo,
      assets.getToonMaterial("copperBus"),
      [
        { position: [0, bodyBaseY + railH * 0.5 + 0.14, -d * 0.3] },
        { position: [0, bodyBaseY + railH * 0.5 + 0.14, d * 0.3] },
      ],
      { name: "fifo-guide-rails" }
    );
    ctx.registerPart({
      partId: "fifo-guide-rails",
      label: "Channel Guide Rails",
      role: "internal",
      object: rails,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Open-Top Channeled Buffer Trough (Floor + Low Side Walls + End Brackets merged)
    const floorH = 0.11;
    const wallH = bodyH * 0.36;
    const wallY = bodyBaseY + floorH + wallH * 0.5 + COPLANAR_SEPARATION_EPSILON;
    const floorGeo = assets.getBeveledBoxGeometry(w * 0.92, floorH, d * 0.86, 0.02, 2);
    const wallGeo = assets.getBeveledBoxGeometry(w * 0.9, wallH, 0.1, 0.015, 1);
    const endGateGeo = assets.getBeveledBoxGeometry(
      0.1,
      wallH * 0.9,
      d * 0.68,
      0.014,
      1
    );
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
    const { dimensions, assets, bodyBaseY, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const platterR = Math.min(w, d) * 0.35;

    // 1. Three Stacked Chamfered Storage Platters + Central Spindle Core
    const platterGroup = new THREE.Group();
    platterGroup.name = "wal-storage-platter";
    const discH = bodyH * 0.11;
    const discGap = 0.032;
    const stackBottomY = bodyBaseY + 0.13;
    const stackSpan = discH * 3 + discGap * 2;

    const spindle = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(
        platterR * 0.72,
        platterR * 0.72,
        stackSpan * 0.92,
        20,
        0.015
      ),
      assets.getToonMaterial("anodizedSlate"),
      { name: "wal-spindle-core", silhouette: false }
    );
    spindle.position.set(0, stackBottomY + stackSpan * 0.5, 0);
    platterGroup.add(spindle);

    const discGeo = assets.getChamferedCylinderGeometry(
      platterR,
      platterR,
      discH,
      26,
      0.022
    );
    platterGroup.add(
      ctx.createInstancedPart(
        discGeo,
        assets.getToonMaterial(accentPalette),
        [0, 1, 2].map((idx) => ({
          position: [
            0,
            stackBottomY + discH * 0.5 + idx * (discH + discGap),
            0,
          ] as const,
        })),
        { name: "wal-platter-discs" }
      )
    );

    ctx.registerPart({
      partId: "wal-storage-platter",
      label: "Stacked WAL Storage Platters (x3)",
      role: "core",
      object: platterGroup,
      explodedOffset: [0, 0.32, 0],
      stage: 1,
    });

    // 2. B-Tree Index Disc (middle chamfered blue cylinder)
    const btreeH = bodyH * 0.16;
    const btreeY =
      stackBottomY + stackSpan + btreeH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.04;
    const btreeBlock = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(
        platterR * 0.92,
        platterR * 0.94,
        btreeH,
        24,
        0.02
      ),
      assets.getToonMaterial("accentBlue"),
      { name: "btree-index-block" }
    );
    btreeBlock.position.set(0, btreeY, 0);
    ctx.registerPart({
      partId: "btree-index-block",
      label: "B-Tree Index Layer",
      role: "internal",
      object: btreeBlock,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Query Parser Crown Disc (upper chamfered emerald cylinder)
    const parserH = bodyH * 0.14;
    const parserY =
      btreeY + btreeH * 0.5 + parserH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.04;
    const parserLayer = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(
        platterR * 0.82,
        platterR * 0.86,
        parserH,
        24,
        0.02
      ),
      assets.getToonMaterial("accentEmerald"),
      { name: "query-parser-layer" }
    );
    parserLayer.position.set(0, parserY, 0);
    ctx.registerPart({
      partId: "query-parser-layer",
      label: "Query Parser Layer",
      role: "internal",
      object: parserLayer,
      explodedOffset: [0, 1.12, 0],
      stage: 2,
    });

    // 4. Open-Bay 4-Post Storage Cage (X-Ray shell)
    const housing = assembleOpenBayEnclosure(ctx, {
      name: "database-outer-housing",
      width: w * 0.88,
      height: bodyH * 0.9,
      depth: d * 0.86,
      postSize: 0.11,
      plinthHeight: 0.11,
      topFrameHeight: 0.1,
      topFrameThickness: 0.14,
    });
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;
    const ringRadius = Math.min(w, d) * 0.26;

    // 1. Four Chamfered Radial Shard Cylinders + Status Caps
    const shardsGroup = new THREE.Group();
    shardsGroup.name = "radial-shard-nodes";
    const shardH = bodyH * 0.58;
    const shardR = 0.22;
    const shardY = bodyBaseY + shardH * 0.5 + 0.14;
    const shardAngles = [0, 1, 2, 3].map(
      (i) => (i / 4) * Math.PI * 2 + Math.PI * 0.25
    );

    const shardGeo = assets.getChamferedCylinderGeometry(
      shardR,
      shardR * 1.06,
      shardH,
      20,
      0.024
    );
    shardsGroup.add(
      ctx.createInstancedPart(
        shardGeo,
        assets.getToonMaterial("accentBlue"),
        shardAngles.map((angle) => ({
          position: [
            Math.cos(angle) * ringRadius,
            shardY,
            Math.sin(angle) * ringRadius,
          ] as const,
        })),
        { name: "radial-shard-cylinders" }
      )
    );

    const capGeo = assets.getChamferedCylinderGeometry(
      shardR * 0.72,
      shardR * 0.72,
      0.045,
      16,
      0.01
    );
    shardsGroup.add(
      ctx.createInstancedPart(
        capGeo,
        assets.getToonMaterial("ledActive"),
        shardAngles.map((angle) => ({
          position: [
            Math.cos(angle) * ringRadius,
            shardY + shardH * 0.5 + 0.025,
            Math.sin(angle) * ringRadius,
          ] as const,
        })),
        { name: "radial-shard-caps", includeEdges: false }
      )
    );

    ctx.registerPart({
      partId: "radial-shard-nodes",
      label: "Shard Nodes (x4)",
      role: "core",
      object: shardsGroup,
      explodedOffset: [0, 0.36, 0],
      stage: 1,
    });

    // 2. Central Copper Torus Ring Bus + Hash Hub Disc
    const busGroup = new THREE.Group();
    busGroup.name = "shard-ring-bus";
    const busY = bodyBaseY + bodyH * 0.56;

    const ringBus = ctx.createOutlinedPart(
      assets.getTorusGeometry(ringRadius, 0.072, 32, 14),
      assets.getToonMaterial(accentPalette),
      { name: "shard-ring-torus", silhouette: false }
    );
    ringBus.rotation.x = Math.PI * 0.5;
    ringBus.position.set(0, busY, 0);
    busGroup.add(ringBus);

    const hub = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(0.18, 0.22, 0.14, 16, 0.02),
      assets.getToonMaterial("copperBus"),
      { name: "shard-ring-hub" }
    );
    hub.position.set(0, bodyBaseY + 0.2, 0);
    busGroup.add(hub);

    ctx.registerPart({
      partId: "shard-ring-bus",
      label: "Consistent-Hash Ring Bus",
      role: "connector",
      object: busGroup,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Low-Profile Octagonal Plinth Shroud + Swept Guard Rail (X-Ray shell)
    const shroudGroup = new THREE.Group();
    shroudGroup.name = "shard-ring-shroud";
    const shroudR = Math.min(w, d) * 0.45;
    const plinthH = 0.13;

    const octPlinth = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(
        shroudR,
        shroudR * 1.03,
        plinthH,
        8,
        0.02
      ),
      shellMaterial,
      { name: "shard-octagonal-plinth", isShell: true }
    );
    octPlinth.position.set(0, bodyBaseY + plinthH * 0.5, 0);
    shroudGroup.add(octPlinth);

    const pierH = bodyH * 0.34;
    const pierGeo = assets.getBeveledBoxGeometry(0.12, pierH, 0.12, 0.015, 1);
    const pierOrbit = shroudR * 0.88;
    const pierY = bodyBaseY + plinthH + pierH * 0.5 + COPLANAR_SEPARATION_EPSILON;
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2;
      const pier = ctx.createOutlinedPart(pierGeo, shellMaterial, {
        name: `shard-pier-${i}`,
        isShell: true,
        silhouette: false,
      });
      pier.position.set(
        Math.cos(angle) * pierOrbit,
        pierY,
        Math.sin(angle) * pierOrbit
      );
      shroudGroup.add(pier);
    }

    const guardR = shroudR * 0.9;
    const octPath: [number, number][] = Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      return [Math.cos(a) * guardR, Math.sin(a) * guardR];
    });
    const railProfile: readonly (readonly [number, number])[] = [
      [-0.035, -0.04],
      [0.035, -0.04],
      [0.035, 0.04],
      [-0.035, 0.04],
      [-0.035, -0.04],
    ];
    const guardRail = ctx.createOutlinedPart(
      assets.getSweptProfileGeometry(
        railProfile,
        octPath,
        true,
        `shard-guard:${guardR.toFixed(2)}`,
        { y: 0 }
      ),
      shellMaterial,
      { name: "shard-guard-rail", isShell: true }
    );
    guardRail.position.set(0, bodyBaseY + plinthH + pierH + 0.04, 0);
    shroudGroup.add(guardRail);

    ctx.registerPart({
      partId: "shard-ring-shroud",
      label: "Octagonal Ring Cradle",
      role: "casing",
      object: shroudGroup,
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
    const { dimensions, assets, bodyBaseY, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Large Chamfered Primary Cylinder (left) + Leader Crown Collar
    const primaryGroup = new THREE.Group();
    primaryGroup.name = "replica-primary-cylinder";
    const primaryH = bodyH * 0.62;
    const primaryR = 0.34;
    const primaryY = bodyBaseY + primaryH * 0.5 + 0.12;
    const primaryCyl = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(
        primaryR,
        primaryR * 1.05,
        primaryH,
        24,
        0.03
      ),
      assets.getToonMaterial(accentPalette),
      { name: "replica-primary-drum" }
    );
    primaryCyl.position.set(-w * 0.22, primaryY, 0);
    primaryGroup.add(primaryCyl);

    const leaderCrown = ctx.createOutlinedPart(
      assets.getChamferedCylinderGeometry(
        primaryR * 0.78,
        primaryR * 0.84,
        0.07,
        20,
        0.015
      ),
      assets.getToonMaterial("ceramicTrim"),
      { name: "replica-leader-crown", silhouette: false }
    );
    leaderCrown.position.set(-w * 0.22, primaryY + primaryH * 0.5 + 0.038, 0);
    primaryGroup.add(leaderCrown);

    ctx.registerPart({
      partId: "replica-primary-cylinder",
      label: "Primary Storage Node",
      role: "core",
      object: primaryGroup,
      explodedOffset: [-0.28, 0.38, 0],
      stage: 1,
    });

    // 2. Two Smaller Chamfered Secondary Replicas (right)
    const secH = bodyH * 0.5;
    const secR = 0.24;
    const secY = bodyBaseY + secH * 0.5 + 0.12;
    const secGeo = assets.getChamferedCylinderGeometry(
      secR,
      secR * 1.05,
      secH,
      20,
      0.022
    );
    const secondaryCyls = ctx.createInstancedPart(
      secGeo,
      assets.getToonMaterial("accentBlue"),
      [
        { position: [w * 0.2, secY, -d * 0.21] },
        { position: [w * 0.2, secY, d * 0.21] },
      ],
      { name: "secondary-replica-cylinders" }
    );
    ctx.registerPart({
      partId: "secondary-replica-cylinders",
      label: "Secondary Replicas (x2)",
      role: "internal",
      object: secondaryCyls,
      explodedOffset: [0.28, 0.56, 0],
      stage: 1,
    });

    // 3. Elevated Emerald Replication Sync Bridge + Tap Collars
    const linkGroup = new THREE.Group();
    linkGroup.name = "replication-link-bridge";
    const linkY = bodyBaseY + bodyH * 0.7;

    const mainBarGeo = assets.getBeveledBoxGeometry(w * 0.58, 0.11, 0.15, 0.018, 2);
    const crossBarGeo = assets.getBeveledBoxGeometry(0.15, 0.11, d * 0.54, 0.018, 2);
    const mergedBridgeGeo = joinGeometries(
      [
        { geometry: mainBarGeo, position: [0, linkY, 0] },
        { geometry: crossBarGeo, position: [w * 0.2, linkY + 0.004, 0] },
      ],
      ctx.resources,
      { groundToZero: false, layerSeparation: 0 }
    );
    const bridgeBar = ctx.createOutlinedPart(
      mergedBridgeGeo,
      assets.getToonMaterial("accentEmerald"),
      { name: "replication-spine-bar" }
    );
    linkGroup.add(bridgeBar);

    const tapGeo = assets.getChamferedCylinderGeometry(
      0.075,
      0.095,
      0.14,
      14,
      0.012
    );
    linkGroup.add(
      ctx.createInstancedPart(
        tapGeo,
        assets.getToonMaterial("ledActive"),
        [
          { position: [-w * 0.22, linkY - 0.08, 0] },
          { position: [w * 0.2, linkY - 0.1, -d * 0.21] },
          { position: [w * 0.2, linkY - 0.1, d * 0.21] },
        ],
        { name: "replication-sync-taps" }
      )
    );

    ctx.registerPart({
      partId: "replication-link-bridge",
      label: "Replication Sync Bridge",
      role: "connector",
      object: linkGroup,
      explodedOffset: [0, 0.88, 0],
      stage: 2,
    });

    // 4. Open-Bay HA Enclosure Frame (X-Ray shell)
    const enclosure = assembleOpenBayEnclosure(ctx, {
      name: "replicaset-enclosure",
      width: w * 0.92,
      height: bodyH * 0.88,
      depth: d * 0.88,
      postSize: 0.11,
      plinthHeight: 0.11,
      topFrameHeight: 0.1,
      topFrameThickness: 0.14,
    });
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
