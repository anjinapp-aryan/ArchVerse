import * as THREE from "three";
import type { InfraKit } from "@/engine/geometry/infrastructureKit";
import { joinGeometries, type GeometryJoinPart } from "../geometryFactory";
import type { PrimitiveAssemblyContext } from "../primitiveBuilder";
import { INFRA_TONES, type Vec3 } from "./infraModels";

/**
 * Data-tier hardware models (Phase 16, Gate 2): database drums, memory
 * modules, capacity bars, WAL/log modules and message-broker lanes. Like
 * `infraModels.ts`, every builder only appends pieces to an `InfraKit`.
 * +Z is the front face.
 */

export const DATA_TONES = {
  pcb: "#14503f",
  gold: "#d6a84a",
  chip: "#0b1224",
  ledGreen: "#4ade80",
  ledRed: "#ff5d6c",
  copper: "#c98a52",
} as const;

/* ------------------------------------------------------------------ */
/* Open cabinet frame (X-Ray shell)                                     */
/* ------------------------------------------------------------------ */

export interface OpenFrameOptions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly baseY: number;
  readonly post?: number;
  readonly plinth?: number;
  readonly cap?: number;
}

export interface OpenFrameLayout {
  readonly geometry: THREE.BufferGeometry;
  readonly innerBottom: number;
  readonly innerTop: number;
  /** Front plane of the interior (mount faceplates here). */
  readonly frontZ: number;
  readonly innerWidth: number;
}

/**
 * Plinth, cap, four posts and a rear panel merged into ONE geometry. Sides and
 * front stay open so the equipment inside is visible from every overview
 * camera.
 */
export function buildOpenFrame(
  ctx: PrimitiveAssemblyContext,
  o: OpenFrameOptions
): OpenFrameLayout {
  const { assets } = ctx;
  const post = o.post ?? 0.075;
  const plinth = o.plinth ?? 0.1;
  const cap = o.cap ?? 0.08;
  const innerBottom = o.baseY + plinth;
  const innerTop = o.baseY + o.height - cap;
  const postH = innerTop - innerBottom;
  const postY = innerBottom + postH * 0.5;
  const panel = 0.022;
  const parts: GeometryJoinPart[] = [
    {
      geometry: assets.getBeveledBoxGeometry(o.width, plinth, o.depth, 0.018, 1),
      position: [0, o.baseY + plinth * 0.5, 0],
    },
    {
      geometry: assets.getBeveledBoxGeometry(o.width, cap, o.depth, 0.018, 1),
      position: [0, innerTop + cap * 0.5, 0],
    },
  ];
  const postGeo = assets.getBoxGeometry(post, postH, post);
  const px = o.width * 0.5 - post * 0.5;
  const pz = o.depth * 0.5 - post * 0.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push({ geometry: postGeo, position: [sx * px, postY, sz * pz] });
    }
  }
  parts.push({
    geometry: assets.getBoxGeometry(o.width - post * 2, postH, panel),
    position: [0, postY, -(o.depth * 0.5 - panel * 0.5)],
  });
  const geometry = joinGeometries(parts, ctx.resources, {
    groundToZero: false,
    layerSeparation: 0,
  });
  return {
    geometry,
    innerBottom,
    innerTop,
    frontZ: o.depth * 0.5 - post - 0.01,
    innerWidth: o.width - post * 2 - 0.04,
  };
}

/* ------------------------------------------------------------------ */
/* Database drum (primary / replica / shard)                            */
/* ------------------------------------------------------------------ */

export interface DatabaseDrumOptions {
  /** x, base y, z of the drum centre. */
  readonly center: Vec3;
  readonly radius: number;
  readonly tiers: number;
  readonly tierHeight: number;
  readonly accent: string;
  /** Direction of the drum front, radians from +Z towards +X. */
  readonly faceAngle?: number;
  /** Number of badge bars on the plinth (1 = replica, 2 = primary). */
  readonly badge?: number;
  readonly segments?: number;
}

/**
 * Stacked storage drum: a plinth, `tiers` layered platter housings separated
 * by glowing accent rings, a front plate on each tier (media slot, read LED
 * following live health, static write LED) and a glowing crown. Returns the
 * y of the drum top.
 */
export function addDatabaseDrum(kit: InfraKit, o: DatabaseDrumOptions): number {
  const [cx, baseY, cz] = o.center;
  const r = o.radius;
  const a = o.faceAngle ?? 0;
  const seg = o.segments ?? 24;
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  const at = (rad: number, lat: number, y: number): [number, number, number] => [
    cx + sin * rad + cos * lat,
    y,
    cz + cos * rad - sin * lat,
  ];
  const rot: [number, number, number] = [0, a, 0];

  const plinthH = 0.07;
  kit.cylinder(r * 1.08, r * 1.12, plinthH, [cx, baseY + plinthH * 0.5, cz], INFRA_TONES.bezel, {
    segments: seg,
    edges: true,
  });
  for (let i = 0; i < (o.badge ?? 0); i++) {
    const lat = (i - ((o.badge ?? 1) - 1) * 0.5) * r * 0.2;
    kit.box(r * 0.14, plinthH * 0.5, 0.022, at(r * 1.11, lat, baseY + plinthH * 0.5), o.accent, {
      glow: 1.3,
      rotation: rot,
    });
  }

  const ringH = 0.026;
  let y = baseY + plinthH;
  for (let i = 0; i < o.tiers; i++) {
    kit.cylinder(r, r, o.tierHeight, [cx, y + o.tierHeight * 0.5, cz], i % 2 === 0 ? INFRA_TONES.body : INFRA_TONES.caddy, {
      segments: seg,
      edges: true,
    });
    const midY = y + o.tierHeight * 0.5;
    // Media-slot plate with a read LED (live health) and a static write LED.
    kit.box(r * 0.9, o.tierHeight * 0.62, 0.014, at(r * 0.97, 0, midY), INFRA_TONES.cavity, {
      rotation: rot,
    });
    kit.box(r * 0.5, o.tierHeight * 0.14, 0.018, at(r * 0.985, -r * 0.14, midY - o.tierHeight * 0.1), INFRA_TONES.port, {
      rotation: rot,
    });
    kit.box(r * 0.07, o.tierHeight * 0.16, 0.02, at(r * 0.99, r * 0.3, midY + o.tierHeight * 0.14), INFRA_TONES.ledIdle, {
      glow: 1.1,
      status: true,
      rotation: rot,
    });
    kit.box(r * 0.07, o.tierHeight * 0.16, 0.02, at(r * 0.99, r * 0.18, midY + o.tierHeight * 0.14), INFRA_TONES.ledAmber, {
      glow: i % 2 === 0 ? 1.0 : 0.3,
      rotation: rot,
    });
    y += o.tierHeight;
    if (i < o.tiers - 1) {
      kit.cylinder(r * 1.03, r * 1.03, ringH, [cx, y + ringH * 0.5, cz], o.accent, {
        segments: seg,
        glow: 0.55,
      });
      y += ringH;
    }
  }
  kit.cylinder(r * 0.94, r * 0.98, 0.045, [cx, y + 0.0225, cz], INFRA_TONES.trim, { segments: seg, edges: true });
  y += 0.045;
  kit.cylinder(r * 0.6, r * 0.6, 0.014, [cx, y + 0.007, cz], o.accent, { segments: seg, glow: 0.9 });
  return y + 0.014;
}

/* ------------------------------------------------------------------ */
/* WAL / log module                                                     */
/* ------------------------------------------------------------------ */

export interface LogModuleOptions {
  /** x, base y, z of the module front-face centre. */
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly accent: string;
  readonly slabs?: number;
}

/**
 * Write-ahead-log appliance: stacked slabs, each with a row of sequential log
 * segments (static glow), a live-health LED, and an LCD on the top slab.
 */
export function addLogModule(kit: InfraKit, o: LogModuleOptions): void {
  const [cx, baseY, cz] = o.center;
  const n = o.slabs ?? 3;
  const slabH = o.height / n;
  kit.box(o.width * 0.98, o.height, o.depth, [cx, baseY + o.height * 0.5, cz - o.depth * 0.5], INFRA_TONES.body);
  for (let s = 0; s < n; s++) {
    const cy = baseY + slabH * (s + 0.5);
    const fz = cz + 0.012;
    kit.box(o.width, slabH - 0.012, 0.024, [cx, cy, fz], INFRA_TONES.bezel, { edges: true });
    kit.box(o.width * 0.92, 0.012, 0.02, [cx, cy + slabH * 0.36, fz + 0.01], o.accent, { glow: 0.8 });
    const segs = 5;
    for (let i = 0; i < segs; i++) {
      const filled = i < 2 + ((s + 1) % 3);
      kit.box(o.width * 0.13, slabH * 0.26, 0.018, [cx - o.width * 0.32 + i * o.width * 0.15, cy - slabH * 0.05, fz + 0.012], filled ? o.accent : INFRA_TONES.vent, {
        glow: filled ? 0.6 : 0,
      });
    }
    kit.box(o.width * 0.06, slabH * 0.16, 0.02, [cx + o.width * 0.4, cy + slabH * 0.12, fz + 0.016], INFRA_TONES.ledIdle, {
      glow: 1.1,
      status: true,
    });
    if (s === n - 1) {
      kit.box(o.width * 0.5, slabH * 0.2, 0.018, [cx, cy - slabH * 0.33, fz + 0.012], INFRA_TONES.lcd, { glow: 0.8 });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Memory modules                                                       */
/* ------------------------------------------------------------------ */

export interface MemoryModuleOptions {
  /** x, base y, z centre of the module. */
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly accent: string;
}

/** Upright DIMM: PCB, gold contacts, chip rows, accent strip and health LED. */
export function addMemoryModule(kit: InfraKit, o: MemoryModuleOptions): void {
  const [x, y, z] = o.center;
  const w = o.width;
  const h = o.height;
  kit.box(w, h, 0.02, [x, y + h * 0.5, z], DATA_TONES.pcb, { edges: true });
  kit.box(w * 0.92, h * 0.07, 0.024, [x, y + h * 0.035, z], DATA_TONES.gold);
  for (const side of [-1, 1]) {
    for (let r = 0; r < 3; r++) {
      kit.box(w * 0.36, h * 0.13, 0.014, [x + side * w * 0.22, y + h * (0.28 + r * 0.2), z + 0.016], DATA_TONES.chip);
    }
  }
  kit.box(w * 0.9, h * 0.045, 0.022, [x, y + h * 0.95, z + 0.002], o.accent, { glow: 0.9 });
  kit.box(w * 0.12, h * 0.04, 0.02, [x + w * 0.3, y + h * 0.88, z + 0.015], INFRA_TONES.ledIdle, {
    glow: 1.1,
    status: true,
  });
}

export interface MemoryBankOptions {
  /** Left-to-right centre x, tray centre z, tray top y. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly trayWidth: number;
  readonly count: number;
  readonly moduleHeight: number;
  readonly accent: string;
}

/** A tray with `count` DIMMs evenly spread across it. */
export function addMemoryBank(kit: InfraKit, o: MemoryBankOptions): void {
  kit.box(o.trayWidth, 0.03, 0.12, [o.x, o.y + 0.015, o.z], INFRA_TONES.bezel, { edges: true });
  const pitch = o.trayWidth / o.count;
  for (let i = 0; i < o.count; i++) {
    addMemoryModule(kit, {
      center: [o.x - o.trayWidth * 0.5 + pitch * (i + 0.5), o.y + 0.03, o.z],
      width: Math.min(pitch * 0.78, 0.3),
      height: o.moduleHeight,
      accent: o.accent,
    });
  }
}

export interface CapacityBarOptions {
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly segments: number;
  readonly filled: number;
  readonly color: string;
}

/** Segmented capacity bar in a recessed slot (static glow, decorative). */
export function addCapacityBar(kit: InfraKit, o: CapacityBarOptions): void {
  const [cx, cy, cz] = o.center;
  kit.box(o.width, o.height, 0.018, [cx, cy, cz], INFRA_TONES.port);
  const pitch = (o.width - 0.02) / o.segments;
  for (let i = 0; i < o.segments; i++) {
    const on = i < o.filled;
    kit.box(pitch * 0.74, o.height * 0.6, 0.02, [cx - o.width * 0.5 + 0.01 + pitch * (i + 0.5), cy, cz + 0.008], on ? o.color : INFRA_TONES.vent, {
      glow: on ? 0.95 : 0,
    });
  }
}

/** Hit (green) and miss (red) indicator LEDs. */
export function addHitMissLeds(kit: InfraKit, center: Vec3, size = 0.03): void {
  const [x, y, z] = center;
  kit.box(size, size, 0.02, [x, y, z], DATA_TONES.ledGreen, { glow: 1.2 });
  kit.box(size, size, 0.02, [x + size * 1.6, y, z], DATA_TONES.ledRed, { glow: 0.55 });
}

/* ------------------------------------------------------------------ */
/* Messaging lanes                                                      */
/* ------------------------------------------------------------------ */

export interface BrokerLaneOptions {
  /** x centre, y base, z centre of the lane tray. */
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly accent: string;
  /** Number of message blocks (decorative capacity cue). */
  readonly blocks: number;
}

function tinted(color: string, amount: number): THREE.Color {
  return new THREE.Color(color).lerp(new THREE.Color("#ffffff"), amount);
}

/** Topic partition: a tray with a run of message blocks and an offset cursor. */
export function addBrokerLane(kit: InfraKit, o: BrokerLaneOptions): void {
  const [cx, baseY, cz] = o.center;
  kit.box(o.width, 0.035, o.depth, [cx, baseY + 0.0175, cz], INFRA_TONES.bezel, { edges: true });
  kit.box(o.width, o.height * 0.5, 0.025, [cx, baseY + o.height * 0.25, cz - o.depth * 0.5 + 0.0125], INFRA_TONES.body);
  const left = cx - o.width * 0.5 + 0.04;
  const pitch = (o.width - 0.1) / Math.max(1, o.blocks + 1);
  for (let i = 0; i < o.blocks; i++) {
    kit.bevelBox(pitch * 0.8, o.height * 0.7, o.depth * 0.7, [left + pitch * (i + 0.5), baseY + 0.035 + o.height * 0.35, cz], i % 2 === 0 ? o.accent : tinted(o.accent, 0.2), {
      glow: 0.3,
      bevel: 0.01,
    });
  }
  kit.box(0.03, o.height * 0.95, o.depth * 0.92, [left + pitch * (o.blocks + 0.6), baseY + 0.035 + o.height * 0.475, cz], DATA_TONES.copper, { glow: 0.35 });
}

export interface TopicManifoldOptions {
  /** Centre x/z and base y; height spans the lanes. */
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly accent: string;
  /** Y of each lane centre (fan-out pipes). */
  readonly laneYs: readonly number[];
  readonly laneZ: number;
  readonly pipeLength: number;
}

/** Ingress manifold with an ID strip, status LED and one fan-out pipe per lane. */
export function addTopicManifold(kit: InfraKit, o: TopicManifoldOptions): void {
  const [cx, baseY, cz] = o.center;
  kit.bevelBox(o.width, o.height, o.depth, [cx, baseY + o.height * 0.5, cz], INFRA_TONES.bezel, {
    edges: true,
    bevel: 0.02,
  });
  kit.box(o.width * 0.5, o.height * 0.9, 0.02, [cx, baseY + o.height * 0.5, cz + o.depth * 0.5 + 0.004], INFRA_TONES.cavity);
  kit.box(o.width * 0.12, o.height * 0.86, 0.024, [cx - o.width * 0.32, baseY + o.height * 0.5, cz + o.depth * 0.5 + 0.01], o.accent, { glow: 1.0 });
  kit.box(o.width * 0.12, 0.05, 0.024, [cx + o.width * 0.25, baseY + o.height * 0.9, cz + o.depth * 0.5 + 0.014], INFRA_TONES.ledIdle, {
    glow: 1.1,
    status: true,
  });
  for (const ly of o.laneYs) {
    kit.cylinder(0.045, 0.045, o.pipeLength, [cx + o.width * 0.5 + o.pipeLength * 0.5 - 0.01, ly, o.laneZ], DATA_TONES.copper, {
      segments: 12,
      rotation: [0, 0, Math.PI * 0.5],
    });
  }
}

export interface ConsumerPortsOptions {
  readonly x: number;
  readonly z: number;
  readonly ys: readonly number[];
  readonly accent: string;
}

/** Consumer-group sockets (one per lane) with live-health LEDs. */
export function addConsumerPorts(kit: InfraKit, o: ConsumerPortsOptions): void {
  for (const y of o.ys) {
    kit.box(0.2, 0.17, 0.2, [o.x, y, o.z], INFRA_TONES.trim, { edges: true });
    kit.box(0.1, 0.09, 0.22, [o.x + 0.02, y, o.z], INFRA_TONES.port);
    kit.box(0.03, 0.03, 0.22, [o.x - 0.07, y + 0.055, o.z], o.accent, { glow: 1.0 });
    kit.box(0.03, 0.03, 0.22, [o.x - 0.07, y - 0.055, o.z], INFRA_TONES.ledIdle, {
      glow: 1.1,
      status: true,
    });
  }
}

export interface QueueStackOptions {
  readonly startX: number;
  readonly pitch: number;
  readonly floorY: number;
  readonly z: number;
  readonly blockW: number;
  readonly blockH: number;
  readonly blockD: number;
  /** Stack height (in blocks) per column, enqueue end first. */
  readonly heights: readonly number[];
  readonly accent: string;
}

/** FIFO accumulation: columns of message blocks tapering towards the head. */
export function addQueueStack(kit: InfraKit, o: QueueStackOptions): void {
  o.heights.forEach((count, col) => {
    for (let level = 0; level < count; level++) {
      kit.bevelBox(
        o.blockW,
        o.blockH * 0.88,
        o.blockD,
        [o.startX + col * o.pitch, o.floorY + o.blockH * (level + 0.5), o.z],
        (col + level) % 2 === 0 ? o.accent : tinted(o.accent, 0.22),
        { glow: 0.3, bevel: 0.012, edges: level === 0 }
      );
    }
  });
}
