import type { InfraKit } from "@/engine/geometry/infrastructureKit";
import { INFRA_TONES, type RackFrameLayout, type Vec3 } from "./infraModels";

/**
 * Network / entry / compute hardware builders (Phase 16, Gate 2).
 *
 * Like `infraModels.ts`, every builder only appends pieces to an `InfraKit`.
 * Front face is +Z. Units are axis aligned so a whole cabinet bakes into a few
 * merged meshes.
 */

export const INFRA_GREEN = "#34d399";

export interface Slot {
  readonly cy: number;
  readonly h: number;
}

/** Splits [bottom, bottom+span] into stacked unit slots (fractions sum to 1). */
export function stackUnits<const N extends readonly number[]>(
  bottom: number,
  span: number,
  gap: number,
  fractions: N
): { -readonly [K in keyof N]: Slot } {
  const usable = span - gap * (fractions.length + 1);
  let y = bottom + gap;
  return fractions.map((f) => {
    const h = usable * f;
    const slot = { cy: y + h * 0.5, h };
    y += h + gap;
    return slot;
  }) as unknown as { -readonly [K in keyof N]: Slot };
}

export interface ApplianceOptions {
  readonly center: Vec3;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly accent: string;
  readonly edges?: boolean;
}

export interface ApplianceFace {
  readonly faceZ: number;
  /** Usable x-range between the rack ears. */
  readonly left: number;
  readonly right: number;
}

/** Rack-mount appliance shell: chassis, bezel, accent ears with handles. */
export function addApplianceChassis(kit: InfraKit, o: ApplianceOptions): ApplianceFace {
  const [cx, cy, cz] = o.center;
  const w = o.width;
  const h = o.height;
  const faceZ = cz + 0.012;
  kit.box(w * 0.98, h * 0.94, o.depth, [cx, cy, cz - o.depth * 0.5], INFRA_TONES.body);
  kit.box(w, h, 0.024, [cx, cy, faceZ], INFRA_TONES.bezel, { edges: o.edges ?? true });
  const earW = Math.min(0.05, w * 0.05);
  for (const side of [-1, 1] as const) {
    const ex = cx + side * (w * 0.5 - earW * 0.5);
    kit.box(earW, h * 0.92, 0.03, [ex, cy, faceZ + 0.006], o.accent, { glow: 0.22 });
    kit.box(earW * 0.45, h * 0.5, 0.03, [ex, cy, faceZ + 0.028], INFRA_TONES.trim);
  }
  return { faceZ, left: cx - w * 0.5 + earW + 0.03, right: cx + w * 0.5 - earW - 0.03 };
}

export interface PortRowOptions {
  /** Centre of the first port; z is the appliance face plane. */
  readonly start: Vec3;
  readonly count: number;
  readonly pitch: number;
  readonly portW: number;
  readonly portH: number;
  /** Every n-th link LED follows live health (default 2). */
  readonly statusEvery?: number;
  readonly leds?: boolean;
}

/** Row of dark ports each with a link LED above (health or amber activity). */
export function addPortRow(kit: InfraKit, o: PortRowOptions): void {
  const every = o.statusEvery ?? 2;
  for (let i = 0; i < o.count; i++) {
    const px = o.start[0] + o.pitch * i;
    kit.box(o.portW, o.portH, 0.02, [px, o.start[1], o.start[2] + 0.008], INFRA_TONES.port);
    if (o.leds === false) continue;
    const isStatus = i % every === 0;
    kit.box(
      o.portW * 0.34,
      Math.max(0.01, o.portH * 0.2),
      0.02,
      [px, o.start[1] + o.portH * 0.5 + 0.014, o.start[2] + 0.014],
      isStatus ? INFRA_TONES.ledIdle : INFRA_TONES.ledAmber,
      { glow: isStatus ? 1.1 : 0.9, status: isStatus }
    );
  }
}

export interface LedBarOptions {
  readonly start: Vec3;
  readonly count: number;
  readonly pitch: number;
  readonly size: number;
  readonly color: string;
  /** Pattern: status LEDs follow live health. */
  readonly statusEvery?: number;
}

/** Small LED strip; every `statusEvery`-th LED is a live-health LED. */
export function addLedBar(kit: InfraKit, o: LedBarOptions): void {
  const every = o.statusEvery ?? 0;
  for (let i = 0; i < o.count; i++) {
    const status = every > 0 && i % every === 0;
    kit.box(o.size, o.size * 0.8, 0.02, [o.start[0] + o.pitch * i, o.start[1], o.start[2] + 0.016], status ? INFRA_TONES.ledIdle : o.color, {
      glow: status ? 1.2 : 1.0,
      status,
    });
  }
}

/** Recessed glowing LCD window. */
export function addDisplay(
  kit: InfraKit,
  center: Vec3,
  w: number,
  h: number,
  color: string = INFRA_TONES.lcd
): void {
  kit.box(w, h, 0.02, [center[0], center[1], center[2] + 0.012], INFRA_TONES.cavity);
  kit.box(w * 0.84, h * 0.7, 0.022, [center[0], center[1], center[2] + 0.018], color, { glow: 0.85 });
}

/** Vent band of vertical slats. */
export function addVentBand(kit: InfraKit, center: Vec3, w: number, h: number, slats: number): void {
  kit.box(w, h, 0.012, [center[0], center[1], center[2] + 0.014], INFRA_TONES.cavity);
  const pitch = w / slats;
  for (let i = 0; i < slats; i++) {
    kit.box(Math.max(0.008, pitch * 0.42), h * 0.82, 0.016, [center[0] - w * 0.5 + pitch * (i + 0.5), center[1], center[2] + 0.02], INFRA_TONES.vent);
  }
}

/** Vertical antenna mast with a glowing tip. */
export function addAntenna(kit: InfraKit, base: Vec3, height: number, color: string, radius = 0.018): void {
  kit.cylinder(radius * 0.7, radius, height, [base[0], base[1] + height * 0.5, base[2]], INFRA_TONES.trim, { segments: 8 });
  kit.box(radius * 2.4, radius * 2.4, radius * 2.4, [base[0], base[1] + height + radius, base[2]], color, { glow: 1.2 });
  kit.box(radius * 5, radius * 2, radius * 5, [base[0], base[1] + 0.012, base[2]], INFRA_TONES.caddy);
}

export interface MonitorOptions {
  /** Centre x/z; `baseY` is the desk surface. */
  readonly x: number;
  readonly z: number;
  readonly baseY: number;
  readonly width: number;
  readonly height: number;
  readonly accent: string;
}

/** Desktop monitor on a stand with a glowing screen and power LED. */
export function addMonitor(kit: InfraKit, o: MonitorOptions): void {
  const standH = o.height * 0.3;
  kit.cylinder(o.width * 0.16, o.width * 0.2, 0.03, [o.x, o.baseY + 0.015, o.z], INFRA_TONES.body, { segments: 14 });
  kit.box(0.05, standH, 0.04, [o.x, o.baseY + standH * 0.5, o.z - 0.02], INFRA_TONES.caddy);
  const sy = o.baseY + standH + o.height * 0.5;
  kit.bevelBox(o.width, o.height, 0.05, [o.x, sy, o.z], INFRA_TONES.bezel, { edges: true, bevel: 0.012 });
  kit.box(o.width * 0.9, o.height * 0.82, 0.02, [o.x, sy + o.height * 0.02, o.z + 0.027], INFRA_TONES.lcd, { glow: 0.7 });
  // Window chrome on the screen: title bar + content blocks.
  kit.box(o.width * 0.9, o.height * 0.08, 0.022, [o.x, sy + o.height * 0.36, o.z + 0.03], o.accent, { glow: 0.5 });
  kit.box(o.width * 0.34, o.height * 0.34, 0.022, [o.x - o.width * 0.22, sy - o.height * 0.06, o.z + 0.03], INFRA_TONES.cavity, { glow: 0.15 });
  kit.box(0.014, 0.014, 0.02, [o.x + o.width * 0.4, sy - o.height * 0.44, o.z + 0.028], INFRA_TONES.ledIdle, {
    glow: 1.3,
    status: true,
  });
}

export interface LaptopOptions {
  readonly x: number;
  readonly z: number;
  readonly baseY: number;
  readonly width: number;
  readonly depth: number;
  readonly accent: string;
}

/** Laptop: keyboard deck + tilted lid with glowing screen. */
export function addLaptop(kit: InfraKit, o: LaptopOptions): void {
  const deckH = 0.035;
  kit.bevelBox(o.width, deckH, o.depth, [o.x, o.baseY + deckH * 0.5, o.z], INFRA_TONES.bezel, { edges: true, bevel: 0.008 });
  kit.box(o.width * 0.8, 0.008, o.depth * 0.42, [o.x, o.baseY + deckH + 0.002, o.z + o.depth * 0.08], INFRA_TONES.cavity);
  kit.box(o.width * 0.22, 0.008, o.depth * 0.22, [o.x, o.baseY + deckH + 0.003, o.z + o.depth * 0.34], INFRA_TONES.vent);
  const lidH = o.depth * 0.95;
  const tilt = 0.28;
  const hingeY = o.baseY + deckH;
  const hingeZ = o.z - o.depth * 0.5;
  const cy = hingeY + (lidH * 0.5) * Math.cos(tilt);
  const cz = hingeZ - (lidH * 0.5) * Math.sin(tilt);
  kit.bevelBox(o.width, lidH, 0.022, [o.x, cy, cz], INFRA_TONES.bezel, { edges: true, bevel: 0.006, rotation: [-tilt, 0, 0] });
  kit.box(o.width * 0.9, lidH * 0.84, 0.014, [o.x, cy + 0.012 * Math.sin(tilt), cz + 0.012 * Math.cos(tilt)], INFRA_TONES.lcd, {
    glow: 0.7,
    rotation: [-tilt, 0, 0],
  });
  kit.box(o.width * 0.5, lidH * 0.08, 0.016, [o.x, cy + lidH * 0.3 * Math.cos(tilt), cz - lidH * 0.3 * Math.sin(tilt) + 0.016], o.accent, {
    glow: 0.3,
    rotation: [-tilt, 0, 0],
  });
}

/** Smartphone standing on a small dock. */
export function addPhone(kit: InfraKit, x: number, z: number, baseY: number, h: number, accent: string): void {
  kit.cylinder(0.07, 0.09, 0.025, [x, baseY + 0.0125, z], INFRA_TONES.body, { segments: 14 });
  const cy = baseY + 0.025 + h * 0.5;
  kit.bevelBox(h * 0.5, h, 0.03, [x, cy, z], INFRA_TONES.bezel, { edges: true, bevel: 0.01 });
  kit.box(h * 0.42, h * 0.86, 0.012, [x, cy, z + 0.018], INFRA_TONES.lcd, { glow: 0.7 });
  kit.box(h * 0.3, h * 0.1, 0.014, [x, cy + h * 0.28, z + 0.024], accent, { glow: 0.5 });
  kit.box(h * 0.1, 0.012, 0.014, [x, cy - h * 0.42, z + 0.022], INFRA_TONES.ledIdle, { glow: 1.2, status: true });
}

export interface WorkerBladeOptions {
  /** Blade centre x, bottom-centre y/z handled by caller via `y` (centre). */
  readonly x: number;
  readonly y: number;
  readonly faceZ: number;
  readonly width: number;
  readonly height: number;
  readonly accent: string;
  readonly leds: number;
}

/** Vertical worker blade: face plate, accent handle, vents, execution LEDs. */
export function addWorkerBlade(kit: InfraKit, o: WorkerBladeOptions): void {
  kit.box(o.width, o.height, 0.02, [o.x, o.y, o.faceZ + 0.01], INFRA_TONES.caddy);
  kit.box(o.width * 0.72, 0.03, 0.03, [o.x, o.y + o.height * 0.5 - 0.045, o.faceZ + 0.03], o.accent, { glow: 0.55 });
  for (let i = 0; i < 3; i++) {
    kit.box(o.width * 0.62, 0.012, 0.014, [o.x, o.y + o.height * 0.5 - 0.12 - i * 0.035, o.faceZ + 0.02], INFRA_TONES.vent);
  }
  const step = Math.min(0.065, (o.height - 0.34) / Math.max(1, o.leds));
  for (let i = 0; i < o.leds; i++) {
    const status = i % 2 === 0;
    kit.box(o.width * 0.34, 0.028, 0.02, [o.x, o.y - o.height * 0.5 + 0.07 + i * step, o.faceZ + 0.022], status ? INFRA_TONES.ledIdle : o.accent, {
      glow: 1.15,
      status,
    });
  }
}

/** First bay of a rack frame (always at least one). */
export function firstBay(frame: RackFrameLayout): { readonly x: number; readonly width: number } {
  return frame.bays[0] ?? { x: 0, width: 1 };
}
