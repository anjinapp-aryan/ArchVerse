import * as THREE from "three";
import { COPLANAR_SEPARATION_EPSILON } from "../geometryFactory";
import type { PrimitiveBuildSpec } from "../primitiveBuilder";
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
      "Cylindrical shroud housing an internal memory drum and indexed key-slot bus rings.",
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

    // 1. Cylindrical Memory Drum
    const drumH = bodyH * 0.62;
    const drumR = radius * 0.56;
    const memoryDrum = ctx.createOutlinedPart(
      assets.getCylinderGeometry(drumR, drumR, drumH, 20),
      assets.getToonMaterial(accentPalette),
      { name: "memory-drum" }
    );
    memoryDrum.position.set(0, bodyBaseY + drumH * 0.5 + 0.08, 0);
    ctx.registerPart({
      partId: "memory-drum",
      label: "In-Memory Drum",
      role: "core",
      object: memoryDrum,
      explodedOffset: [0, 0.42, 0],
      stage: 1,
    });

    // 2. Key Slot Index Assembly (front key slot + instanced memory rings)
    const keyGroup = new THREE.Group();
    keyGroup.name = "key-slot-assembly";
    const keySlot = ctx.createOutlinedPart(
      assets.getBoxGeometry(0.18, bodyH * 0.54, 0.14),
      assets.getToonMaterial("copper"),
      { name: "key-slot-rail" }
    );
    keySlot.position.set(0, bodyBaseY + bodyH * 0.44, drumR + 0.09);
    keyGroup.add(keySlot);

    const ringGeo = assets.getTorusGeometry(drumR * 1.12, 0.038, 22, 10);
    const ringTransforms = [0.28, 0.48, 0.68].map((ratio) => ({
      position: [0, bodyBaseY + bodyH * ratio, 0] as const,
      rotation: [Math.PI * 0.5, 0, 0] as const,
    }));
    keyGroup.add(
      ctx.createInstancedPart(
        ringGeo,
        assets.getToonMaterial("alloy"),
        ringTransforms,
        { name: "key-slot-rings" }
      )
    );

    ctx.registerPart({
      partId: "key-slot-assembly",
      label: "Key Slot Index & Rings",
      role: "internal",
      object: keyGroup,
      explodedOffset: [0, 0.88, 0.24],
      stage: 2,
    });

    // 3. Cylindrical Outer Shroud (X-Ray shell)
    const shroudH = bodyH * 0.88;
    const shroud = ctx.createOutlinedPart(
      assets.getCylinderGeometry(radius, radius, shroudH, 24),
      shellMaterial,
      { name: "cache-cylindrical-shroud", isShell: true }
    );
    shroud.position.set(0, bodyBaseY + shroudH * 0.5, 0);
    ctx.registerPart({
      partId: "cache-cylindrical-shroud",
      label: "Memory Drum Shroud",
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
      "Outer housing enclosing 3 instanced cache shard cylinders coupled by an upper replication bus.",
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Three Internal Cache Shard Cylinders (Instanced)
    const shardH = bodyH * 0.54;
    const shardR = 0.26;
    const shardY = bodyBaseY + shardH * 0.5 + 0.08;
    const shardGeo = assets.getCylinderGeometry(shardR, shardR, shardH, 18);
    const shardXs = [-w * 0.28, 0, w * 0.28];
    const shards = ctx.createInstancedPart(
      shardGeo,
      assets.getToonMaterial(accentPalette),
      shardXs.map((x) => ({ position: [x, shardY, 0] })),
      { name: "cache-shard-cylinders" }
    );
    ctx.registerPart({
      partId: "cache-shard-cylinders",
      label: "Cache Shard Cylinders (x3)",
      role: "core",
      object: shards,
      explodedOffset: [0, 0.44, 0],
      stage: 1,
    });

    // 2. Internal Replication Bus Bar
    const busH = 0.14;
    const busY = shardY + shardH * 0.5 + busH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.03;
    const replBus = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.74, busH, 0.26),
      assets.getToonMaterial("copper"),
      { name: "cache-replication-bus" }
    );
    replBus.position.set(0, busY, 0);
    ctx.registerPart({
      partId: "cache-replication-bus",
      label: "Shard Replication Bus",
      role: "connector",
      object: replBus,
      explodedOffset: [0, 0.92, 0],
      stage: 2,
    });

    // 3. Outer Cluster Housing (X-Ray shell)
    const housingH = bodyH * 0.88;
    const housing = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.92, housingH, d * 0.86),
      shellMaterial,
      { name: "cache-cluster-housing", isShell: true }
    );
    housing.position.set(0, bodyBaseY + housingH * 0.5, 0);
    ctx.registerPart({
      partId: "cache-cluster-housing",
      label: "Cache Cluster Housing",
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
      "Outer frame enclosing an ingress topic manifold feeding 3 parallel commit-log partition lanes.",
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Topic Manifold Block
    const manifoldH = bodyH * 0.52;
    const manifold = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.24, manifoldH, d * 0.68),
      assets.getToonMaterial(accentPalette),
      { name: "topic-manifold" }
    );
    manifold.position.set(-w * 0.25, bodyBaseY + manifoldH * 0.5 + 0.1, 0);
    ctx.registerPart({
      partId: "topic-manifold",
      label: "Topic Routing Manifold",
      role: "core",
      object: manifold,
      explodedOffset: [-0.36, 0.42, 0],
      stage: 1,
    });

    // 2. Three Partition Lanes + Instanced Offset Cursors
    const lanesGroup = new THREE.Group();
    lanesGroup.name = "partition-lanes";
    const laneH = bodyH * 0.26;
    const laneY = bodyBaseY + laneH * 0.5 + 0.22;
    const laneGeo = assets.getBoxGeometry(w * 0.48, laneH, 0.24);
    const laneZs = [-d * 0.24, 0, d * 0.24];
    lanesGroup.add(
      ctx.createInstancedPart(
        laneGeo,
        assets.getToonMaterial("alloy"),
        laneZs.map((z) => ({ position: [w * 0.14, laneY, z] })),
        { name: "partition-lane-bars" }
      )
    );

    const cursorGeo = assets.getBoxGeometry(0.14, 0.1, 0.28);
    lanesGroup.add(
      ctx.createInstancedPart(
        cursorGeo,
        assets.getToonMaterial("copper"),
        laneZs.map((z, idx) => ({
          position: [w * (0.04 + idx * 0.08), laneY + laneH * 0.5 + 0.055, z],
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

    // 3. Outer Broker Frame (X-Ray shell)
    const frameH = bodyH * 0.88;
    const frame = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.92, frameH, d * 0.88),
      shellMaterial,
      { name: "broker-outer-frame", isShell: true }
    );
    frame.position.set(0, bodyBaseY + frameH * 0.5, 0);
    ctx.registerPart({
      partId: "broker-outer-frame",
      label: "Broker Outer Frame",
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
      "Channeled FIFO buffer trough housing 5 instanced message slots between copper guide rails.",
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

    // 1. Instanced FIFO Queue Slots (5 ordered slots along X)
    const slotH = bodyH * 0.42;
    const slotY = bodyBaseY + slotH * 0.5 + 0.14;
    const slotGeo = assets.getBoxGeometry(0.24, slotH, d * 0.46);
    const slotXs = [-0.68, -0.34, 0, 0.34, 0.68];
    const queueSlots = ctx.createInstancedPart(
      slotGeo,
      assets.getToonMaterial(accentPalette),
      slotXs.map((x) => ({ position: [x, slotY, 0] })),
      { name: "fifo-queue-slots" }
    );
    ctx.registerPart({
      partId: "fifo-queue-slots",
      label: "FIFO Buffer Slots (x5)",
      role: "core",
      object: queueSlots,
      explodedOffset: [0, 0.45, 0],
      stage: 1,
    });

    // 2. Dual Guide Rails (Instanced)
    const railH = bodyH * 0.24;
    const railGeo = assets.getBoxGeometry(w * 0.82, railH, 0.1);
    const rails = ctx.createInstancedPart(
      railGeo,
      assets.getToonMaterial("copper"),
      [
        { position: [0, bodyBaseY + railH * 0.5 + 0.12, -d * 0.32] },
        { position: [0, bodyBaseY + railH * 0.5 + 0.12, d * 0.32] },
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

    // 3. Outer Channeled Buffer Trough (X-Ray shell)
    const troughH = bodyH * 0.84;
    const trough = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.92, troughH, d * 0.86),
      shellMaterial,
      { name: "queue-buffer-trough", isShell: true }
    );
    trough.position.set(0, bodyBaseY + troughH * 0.5, 0);
    ctx.registerPart({
      partId: "queue-buffer-trough",
      label: "FIFO Buffer Trough",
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
      "Storage housing containing a bottom WAL/platter cylinder, mid B-Tree index block, and top query parser layer.",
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. WAL / Storage Platter Cylinder (bottom core)
    const platterH = bodyH * 0.26;
    const platterR = Math.min(w, d) * 0.34;
    const platterY = bodyBaseY + platterH * 0.5 + 0.08;
    const platterCyl = ctx.createOutlinedPart(
      assets.getCylinderGeometry(platterR, platterR, platterH, 24),
      assets.getToonMaterial(accentPalette),
      { name: "wal-storage-platter" }
    );
    platterCyl.position.set(0, platterY, 0);
    ctx.registerPart({
      partId: "wal-storage-platter",
      label: "WAL & Storage Platter",
      role: "core",
      object: platterCyl,
      explodedOffset: [0, 0.32, 0],
      stage: 1,
    });

    // 2. B-Tree Index Block (middle internal)
    const btreeH = bodyH * 0.22;
    const btreeY =
      platterY + platterH * 0.5 + btreeH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.06;
    const btreeBlock = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.64, btreeH, d * 0.62),
      assets.getToonMaterial("accentBlue"),
      { name: "btree-index-block" }
    );
    btreeBlock.position.set(0, btreeY, 0);
    ctx.registerPart({
      partId: "btree-index-block",
      label: "B-Tree Index Block",
      role: "internal",
      object: btreeBlock,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Query Parser Layer (upper internal)
    const parserH = bodyH * 0.18;
    const parserY =
      btreeY + btreeH * 0.5 + parserH * 0.5 + COPLANAR_SEPARATION_EPSILON + 0.06;
    const parserLayer = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.58, parserH, d * 0.56),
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

    // 4. Outer Database Housing (X-Ray shell)
    const housingH = bodyH * 0.9;
    const housing = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.88, housingH, d * 0.86),
      shellMaterial,
      { name: "database-outer-housing", isShell: true }
    );
    housing.position.set(0, bodyBaseY + housingH * 0.5, 0);
    ctx.registerPart({
      partId: "database-outer-housing",
      label: "Database Outer Housing",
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
      "Four radially arranged instanced shard nodes coupled by an equatorial ring bus inside an octagonal shroud.",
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

    // 1. Four Instanced Radial Shard Nodes (N, E, S, W)
    const shardH = bodyH * 0.52;
    const shardR = 0.22;
    const shardY = bodyBaseY + shardH * 0.5 + 0.08;
    const shardGeo = assets.getCylinderGeometry(shardR, shardR, shardH, 16);
    const shardTransforms = Array.from({ length: 4 }, (_, i) => {
      const angle = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      return {
        position: [
          Math.cos(angle) * ringRadius,
          shardY,
          Math.sin(angle) * ringRadius,
        ] as const,
      };
    });
    const shardNodes = ctx.createInstancedPart(
      shardGeo,
      assets.getToonMaterial("accentBlue"),
      shardTransforms,
      { name: "radial-shard-nodes" }
    );
    ctx.registerPart({
      partId: "radial-shard-nodes",
      label: "Shard Nodes (x4)",
      role: "core",
      object: shardNodes,
      explodedOffset: [0, 0.36, 0],
      stage: 1,
    });

    // 2. Ring Bus (Torus)
    const ringBus = ctx.createOutlinedPart(
      assets.getTorusGeometry(ringRadius, 0.065, 32, 12),
      assets.getToonMaterial(accentPalette),
      { name: "shard-ring-bus", silhouette: false }
    );
    ringBus.rotation.x = Math.PI * 0.5;
    ringBus.position.set(0, bodyBaseY + bodyH * 0.56, 0);
    ctx.registerPart({
      partId: "shard-ring-bus",
      label: "Consistent-Hash Ring Bus",
      role: "connector",
      object: ringBus,
      explodedOffset: [0, 0.72, 0],
      stage: 2,
    });

    // 3. Protective Octagonal Ring Shroud (X-Ray shell)
    const shroudH = bodyH * 0.86;
    const shroudR = Math.min(w, d) * 0.45;
    const shroud = ctx.createOutlinedPart(
      assets.getCylinderGeometry(shroudR, shroudR * 1.03, shroudH, 8),
      shellMaterial,
      { name: "shard-ring-shroud", isShell: true }
    );
    shroud.position.set(0, bodyBaseY + shroudH * 0.5, 0);
    ctx.registerPart({
      partId: "shard-ring-shroud",
      label: "Shard Ring Enclosure",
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
      "Enclosure housing 1 primary storage cylinder, 2 instanced secondary replica cylinders, and an overhead replication link.",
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
    const { dimensions, assets, bodyBaseY, shellMaterial, accentPalette } = ctx;
    const w = dimensions.width;
    const h = dimensions.height;
    const d = dimensions.depth;
    const bodyH = h - bodyBaseY;

    // 1. Primary Cylinder (larger left core)
    const primaryH = bodyH * 0.6;
    const primaryR = 0.34;
    const primaryY = bodyBaseY + primaryH * 0.5 + 0.08;
    const primaryCyl = ctx.createOutlinedPart(
      assets.getCylinderGeometry(primaryR, primaryR, primaryH, 20),
      assets.getToonMaterial(accentPalette),
      { name: "replica-primary-cylinder" }
    );
    primaryCyl.position.set(-w * 0.22, primaryY, 0);
    ctx.registerPart({
      partId: "replica-primary-cylinder",
      label: "Primary Storage Node",
      role: "core",
      object: primaryCyl,
      explodedOffset: [-0.28, 0.38, 0],
      stage: 1,
    });

    // 2. Two Secondary Replica Cylinders (Instanced on right)
    const secH = bodyH * 0.5;
    const secR = 0.24;
    const secY = bodyBaseY + secH * 0.5 + 0.08;
    const secGeo = assets.getCylinderGeometry(secR, secR, secH, 18);
    const secondaryCyls = ctx.createInstancedPart(
      secGeo,
      assets.getToonMaterial("accentBlue"),
      [
        { position: [w * 0.2, secY, -d * 0.2] },
        { position: [w * 0.2, secY, d * 0.2] },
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

    // 3. Replication Link Bridge
    const linkGroup = new THREE.Group();
    linkGroup.name = "replication-link-bridge";
    const linkY = bodyBaseY + bodyH * 0.68;
    const mainBar = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.58, 0.1, 0.14),
      assets.getToonMaterial("accentEmerald"),
      { name: "replication-spine-bar" }
    );
    mainBar.position.set(0, linkY, 0);
    linkGroup.add(mainBar);

    const crossBar = ctx.createOutlinedPart(
      assets.getBoxGeometry(0.14, 0.1, d * 0.52),
      assets.getToonMaterial("accentEmerald"),
      { name: "replication-branch-bar" }
    );
    crossBar.position.set(w * 0.2, linkY + 0.004, 0);
    linkGroup.add(crossBar);

    ctx.registerPart({
      partId: "replication-link-bridge",
      label: "Replication Sync Link",
      role: "connector",
      object: linkGroup,
      explodedOffset: [0, 0.88, 0],
      stage: 2,
    });

    // 4. Outer Enclosure (X-Ray shell)
    const enclosureH = bodyH * 0.88;
    const enclosure = ctx.createOutlinedPart(
      assets.getBoxGeometry(w * 0.92, enclosureH, d * 0.88),
      shellMaterial,
      { name: "replicaset-enclosure", isShell: true }
    );
    enclosure.position.set(0, bodyBaseY + enclosureH * 0.5, 0);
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
