import type * as THREE from "three";
import type { InfraKit } from "@/engine/geometry/infrastructureKit";
import { INK_PALETTE } from "@/engine/materials/inkMaterials";
import { SEMANTIC_COLORS } from "@/engine/theme/semanticColors";
import { joinGeometries, type GeometryJoinPart } from "../geometryFactory";
import type { PrimitiveAssemblyContext } from "../primitiveBuilder";

/**
 * Reusable infrastructure hardware models (Phase 16).
 *
 * Every builder here only appends pieces to an `InfraKit`; the kit bakes them
 * into one vertex-coloured mesh per assembly (see `infrastructureKit.ts`). The
 * same tones, scale rules and LED conventions are shared by every primitive so
 * racks, databases, caches, brokers, workers and network gear read as one
 * visual family. Coordinates are primitive-local; +Z is the front face (the
 * overview cameras look from +X/+Y/+Z).
 */

/** Neutral hardware tones, tuned for toon lighting on the dark navy sheet. */
export const INFRA_TONES = {
  /** Deep cabinet interior / recesses. */
  cavity: "#0e1526",
  /** Powder-coated chassis body. */
  body: "#2c3a5e",
  /** Server/appliance front bezel. */
  bezel: "#3a4a74",
  /** Lighter machined trim (handles, rails). */
  trim: "#8ea3c7",
  /** Drive caddies and module faces. */
  caddy: "#4f6390",
  /** Perforated vent slats. */
  vent: "#1a2440",
  /** RJ45 / SFP port openings. */
  port: "#070b16",
  /** LCD / display glass. */
  lcd: "#22d3ee",
  /** Idle LED body. */
  ledIdle: "#5d6f94",
  /** Network activity amber. */
  ledAmber: "#fbbf24",
  /** Static activity blue. */
  ledBlue: "#60a5fa",
} as const;

export type Vec3 = readonly [number, number, number];

export interface RackServerOptions {
  /** Bezel centre. */
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  /** Chassis depth behind the bezel. */
  readonly depth: number;
  /** Semantic accent (ears / ID strip). */
  readonly accent: string;
  /** Number of hot-swap drive caddies across the bezel. */
  readonly drives?: number;
  /** Rows of drive caddies (2U servers use 2). */
  readonly driveRows?: number;
  /** Vertical vent slats on the right of the bezel. */
  readonly ventSlats?: number;
}

/**
 * One rack-mounted server (1U/2U): chassis, bezel with ink edges, accent ears
 * with handles, hot-swap drive caddies with per-drive status LEDs, a vent
 * grille, a power LED (live health) and a static activity LED.
 */
export function addRackServer(kit: InfraKit, o: RackServerOptions): void {
  const [cx, cy, cz] = o.center;
  const w = o.width;
  const h = o.height;
  const faceZ = cz + 0.012;

  // Chassis body recessed behind the bezel (visible from the side).
  kit.box(w * 0.98, h * 0.94, o.depth, [cx, cy, cz - o.depth * 0.5], INFRA_TONES.body);
  // Bezel plate (ink edged so stacked units separate cleanly).
  kit.box(w, h, 0.024, [cx, cy, faceZ], INFRA_TONES.bezel, { edges: true });

  // Rack ears in the semantic accent + chrome handles.
  const earW = Math.min(0.05, w * 0.07);
  for (const side of [-1, 1] as const) {
    const ex = cx + side * (w * 0.5 - earW * 0.5);
    kit.box(earW, h * 0.92, 0.03, [ex, cy, faceZ + 0.006], o.accent, { glow: 0.22 });
    kit.box(earW * 0.45, h * 0.55, 0.03, [ex, cy, faceZ + 0.028], INFRA_TONES.trim);
  }

  const innerLeft = cx - w * 0.5 + earW + 0.02;
  const innerRight = cx + w * 0.5 - earW - 0.02;
  const innerW = innerRight - innerLeft;

  // Drive caddies (left ~62% of the bezel).
  const drives = o.drives ?? 4;
  const rows = o.driveRows ?? 1;
  const bayW = innerW * 0.62;
  const caddyW = bayW / drives - 0.01;
  const rowH = (h * 0.78) / rows;
  const caddyH = rowH - 0.012;
  for (let r = 0; r < rows; r++) {
    const ry = cy + h * 0.39 - rowH * (r + 0.5);
    for (let i = 0; i < drives; i++) {
      const dx = innerLeft + (bayW / drives) * (i + 0.5);
      kit.box(caddyW, caddyH, 0.016, [dx, ry, faceZ + 0.018], INFRA_TONES.caddy);
      // Caddy latch line.
      kit.box(caddyW * 0.7, Math.min(0.008, caddyH * 0.12), 0.02, [dx, ry - caddyH * 0.28, faceZ + 0.02], INFRA_TONES.cavity);
      // Drive status LED (live health).
      kit.box(0.014, 0.012, 0.02, [dx + caddyW * 0.34, ry + caddyH * 0.3, faceZ + 0.026], INFRA_TONES.ledIdle, {
        glow: 1.1,
        status: true,
      });
    }
  }

  // Vent grille: recessed panel with vertical slats.
  const ventLeft = innerLeft + bayW + 0.02;
  const ventW = innerRight - ventLeft - 0.07;
  const ventCx = ventLeft + ventW * 0.5;
  kit.box(ventW, h * 0.7, 0.012, [ventCx, cy, faceZ + 0.014], INFRA_TONES.cavity);
  const slats = o.ventSlats ?? 6;
  for (let i = 0; i < slats; i++) {
    const sx = ventLeft + (ventW / slats) * (i + 0.5);
    kit.box(Math.max(0.008, (ventW / slats) * 0.42), h * 0.64, 0.016, [sx, cy, faceZ + 0.02], INFRA_TONES.vent);
  }

  // Power LED (live health) + activity LED.
  const ledX = innerRight - 0.025;
  kit.box(0.022, 0.022, 0.02, [ledX, cy + h * 0.2, faceZ + 0.022], INFRA_TONES.ledIdle, {
    glow: 1.4,
    status: true,
  });
  kit.box(0.022, 0.022, 0.02, [ledX, cy - h * 0.2, faceZ + 0.022], INFRA_TONES.ledBlue, {
    glow: 1.0,
  });
}

export interface SwitchUnitOptions {
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly accent: string;
  /** Ports per row. */
  readonly ports?: number;
  readonly rows?: number;
}

/**
 * Top-of-rack / edge network switch: bezel, two rows of RJ45 ports each with
 * a link LED, SFP uplink cages on the right and a glowing semantic ID strip.
 */
export function addSwitchUnit(kit: InfraKit, o: SwitchUnitOptions): void {
  const [cx, cy, cz] = o.center;
  const w = o.width;
  const h = o.height;
  const faceZ = cz + 0.012;
  kit.box(w * 0.98, h * 0.92, o.depth, [cx, cy, cz - o.depth * 0.5], INFRA_TONES.body);
  kit.box(w, h, 0.024, [cx, cy, faceZ], INFRA_TONES.bezel, { edges: true });
  kit.box(w * 0.96, Math.min(0.014, h * 0.12), 0.02, [cx, cy + h * 0.5 - 0.012, faceZ + 0.008], o.accent, {
    glow: 0.9,
  });

  const ports = o.ports ?? 12;
  const rows = o.rows ?? 2;
  const portAreaW = w * 0.7;
  const left = cx - w * 0.47;
  const pitch = portAreaW / ports;
  const rowH = (h * 0.62) / rows;
  for (let r = 0; r < rows; r++) {
    const py = cy + h * 0.24 - rowH * (r + 0.5);
    for (let i = 0; i < ports; i++) {
      const px = left + pitch * (i + 0.5);
      kit.box(pitch * 0.72, rowH * 0.66, 0.02, [px, py, faceZ + 0.008], INFRA_TONES.port);
      kit.box(pitch * 0.22, rowH * 0.18, 0.02, [px - pitch * 0.2, py + rowH * 0.42, faceZ + 0.014], i % 3 === 0 ? INFRA_TONES.ledAmber : INFRA_TONES.ledIdle, {
        glow: i % 3 === 0 ? 0.9 : 1.0,
        status: i % 3 !== 0,
      });
    }
  }
  // SFP uplink cages.
  const sfpLeft = left + portAreaW + 0.03;
  const sfpW = (cx + w * 0.47 - sfpLeft) / 2;
  for (let i = 0; i < 2; i++) {
    kit.box(sfpW * 0.78, h * 0.4, 0.022, [sfpLeft + sfpW * (i + 0.5), cy - h * 0.04, faceZ + 0.01], INFRA_TONES.trim);
    kit.box(sfpW * 0.5, h * 0.18, 0.026, [sfpLeft + sfpW * (i + 0.5), cy - h * 0.04, faceZ + 0.014], INFRA_TONES.port);
  }
}

export interface PowerUnitOptions {
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly accent: string;
}

/**
 * UPS / power-distribution base unit: heavy bezel, glowing LCD status panel,
 * battery-level LED bar (live health), and a vent band.
 */
export function addPowerUnit(kit: InfraKit, o: PowerUnitOptions): void {
  const [cx, cy, cz] = o.center;
  const w = o.width;
  const h = o.height;
  const faceZ = cz + 0.012;
  kit.box(w * 0.98, h * 0.94, o.depth, [cx, cy, cz - o.depth * 0.5], INFRA_TONES.body);
  kit.box(w, h, 0.026, [cx, cy, faceZ], INFRA_TONES.bezel, { edges: true });
  // LCD status window.
  kit.box(w * 0.26, h * 0.34, 0.02, [cx - w * 0.28, cy + h * 0.12, faceZ + 0.014], INFRA_TONES.cavity);
  kit.box(w * 0.22, h * 0.24, 0.022, [cx - w * 0.28, cy + h * 0.12, faceZ + 0.018], INFRA_TONES.lcd, { glow: 0.85 });
  // Battery level LEDs (live health).
  for (let i = 0; i < 4; i++) {
    kit.box(w * 0.05, h * 0.1, 0.02, [cx + w * 0.02 + i * w * 0.065, cy + h * 0.12, faceZ + 0.016], INFRA_TONES.ledIdle, {
      glow: 1.1,
      status: true,
    });
  }
  // Vent band.
  const slats = 10;
  for (let i = 0; i < slats; i++) {
    kit.box(w * 0.05, h * 0.16, 0.018, [cx - w * 0.4 + (w * 0.8 / slats) * (i + 0.5), cy - h * 0.24, faceZ + 0.012], INFRA_TONES.vent);
  }
  // Accent power button.
  kit.box(w * 0.04, w * 0.04, 0.024, [cx + w * 0.4, cy + h * 0.12, faceZ + 0.02], o.accent, { glow: 0.8 });
}

export interface RackFrameOptions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** Base Y of the cabinet (usually `ctx.bodyBaseY`). */
  readonly baseY: number;
  readonly post?: number;
  readonly plinth?: number;
  readonly cap?: number;
  /** Number of equal bays (adds centre mullions). */
  readonly bays?: number;
}

export interface RackFrameLayout {
  readonly geometry: THREE.BufferGeometry;
  /** Inner usable span (between plinth and cap). */
  readonly innerBottom: number;
  readonly innerTop: number;
  /** Centre X and width of each bay. */
  readonly bays: readonly { readonly x: number; readonly width: number }[];
  /** Front face plane of the rails (mount equipment bezels here). */
  readonly frontZ: number;
  readonly innerDepth: number;
}

/**
 * Open-front rack cabinet frame: plinth, top cap with cable slot, four corner
 * posts, vertical mounting rails per bay, side and rear panels. Returned as
 * ONE merged geometry for the per-primitive X-Ray shell material.
 */
export function buildRackFrame(
  ctx: PrimitiveAssemblyContext,
  o: RackFrameOptions
): RackFrameLayout {
  const { assets } = ctx;
  const W = o.width;
  const H = o.height;
  const D = o.depth;
  const post = o.post ?? 0.075;
  const plinth = o.plinth ?? 0.1;
  const cap = o.cap ?? 0.08;
  const bays = Math.max(1, o.bays ?? 1);
  const mullion = 0.05;
  const y0 = o.baseY;
  const innerBottom = y0 + plinth;
  const innerTop = y0 + H - cap;
  const postH = innerTop - innerBottom;
  const postY = innerBottom + postH * 0.5;
  const panel = 0.022;

  const parts: GeometryJoinPart[] = [
    { geometry: assets.getBeveledBoxGeometry(W, plinth, D, 0.018, 1), position: [0, y0 + plinth * 0.5, 0] },
    { geometry: assets.getBeveledBoxGeometry(W, cap, D, 0.018, 1), position: [0, innerTop + cap * 0.5, 0] },
  ];
  const px = W * 0.5 - post * 0.5;
  const pz = D * 0.5 - post * 0.5;
  const postGeo = assets.getBoxGeometry(post, postH, post);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push({ geometry: postGeo, position: [sx * px, postY, sz * pz] });
    }
  }
  // Side + rear panels.
  const sideGeo = assets.getBoxGeometry(panel, postH, D - post * 2);
  parts.push({ geometry: sideGeo, position: [-(W * 0.5 - panel * 0.5), postY, 0] });
  parts.push({ geometry: sideGeo, position: [W * 0.5 - panel * 0.5, postY, 0] });
  parts.push({
    geometry: assets.getBoxGeometry(W - post * 2, postH, panel),
    position: [0, postY, -(D * 0.5 - panel * 0.5)],
  });

  // Bays + mullions + front mounting rails.
  const innerW = W - post * 2 - mullion * (bays - 1);
  const bayW = innerW / bays;
  const frontZ = D * 0.5 - post - 0.01;
  const bayList: { x: number; width: number }[] = [];
  const railGeo = assets.getBoxGeometry(0.028, postH, 0.03);
  for (let b = 0; b < bays; b++) {
    const x = -W * 0.5 + post + b * (bayW + mullion) + bayW * 0.5;
    bayList.push({ x, width: bayW });
    parts.push({ geometry: railGeo, position: [x - bayW * 0.5 + 0.014, postY, frontZ - 0.03] });
    parts.push({ geometry: railGeo, position: [x + bayW * 0.5 - 0.014, postY, frontZ - 0.03] });
    if (b > 0) {
      const mx = x - bayW * 0.5 - mullion * 0.5;
      parts.push({ geometry: assets.getBoxGeometry(mullion, postH, post), position: [mx, postY, pz] });
    }
  }

  const geometry = joinGeometries(parts, ctx.resources, {
    groundToZero: false,
    layerSeparation: 0,
  });
  return {
    geometry,
    innerBottom,
    innerTop,
    bays: bayList,
    frontZ,
    innerDepth: D - post * 2 - panel,
  };
}

/** Semantic accent per primitive family (mirrors the pad / 2D colours). */
export const INFRA_ACCENT = SEMANTIC_COLORS;

/**
 * Accent colour for a primitive's kit pieces: an explicit
 * `materialConfig.accentPalette` (e.g. the LLD role accents that tell the ten
 * Microservice Internals apart) wins; otherwise the semantic family colour.
 * Include the result in the detail-part cache key.
 */
export function resolveInfraAccent(
  ctx: PrimitiveAssemblyContext,
  semanticFallback: string
): string {
  return ctx.config.materialConfig?.accentPalette
    ? INK_PALETTE[ctx.accentPalette]
    : semanticFallback;
}
