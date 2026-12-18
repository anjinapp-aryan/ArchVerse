// Adapted from inkworks-skill (https://github.com/Moh4696/inkworks-skill), MIT License, Copyright (c) 2026 exploraX.
// Adapted from open-3d-skills (https://github.com/Moh4696/open-3d-skills), MIT License, Copyright (c) 2026 exploraX.

import * as THREE from "three";
import type { IResourceManager, ResourceScope } from "@/engine/core/engineTypes";

/** Dark navy outline ink: reads as a deep edge against vivid fills. */
export const INK_HEX = "#050912";
/** Light blueprint line color for grids, ticks and datum marks on the dark sheet. */
export const GRID_LINE_HEX = "#4f86c6";
export const PAPER_HEX = "#070d1a";
export const INK_BRIGHTNESS_FLOOR_HEX = "#33415f";

export type InkPaletteColor =
  | "chassis"
  | "alloy"
  | "slate"
  | "darkTrim"
  | "ceramic"
  | "copper"
  | "accentBlue"
  | "accentEmerald"
  | "accentAmber"
  | "accentRed"
  | "glass"
  | "brushedAlloy"
  | "anodizedSlate"
  | "copperBus"
  | "ceramicTrim"
  | "panelGlass"
  | "ledActive"
  | "ledStandby"
  | "accentCyan"
  | "accentIndigo"
  | "accentViolet"
  | "accentMagenta"
  | "accentLime";

/**
 * Calibrated for crisp white engineering paper (`#ffffff` / `#f8f9fb`).
 * Primary solids respect the `#8f98a7` brightness floor so surfaces never
 * collapse into black voids beneath `#161b26` ink outlines.
 */
export const INK_PALETTE: Readonly<Record<InkPaletteColor, string>> = {
  chassis: "#5b7099",
  alloy: "#8ea3c7",
  slate: "#4a5d82",
  darkTrim: "#33415f",
  ceramic: "#cfdcf2",
  copper: "#fb923c",
  accentBlue: "#3b82f6",
  accentEmerald: "#10d9a0",
  accentAmber: "#fbbf24",
  accentRed: "#ff5d6c",
  glass: "#38bdf8",
  brushedAlloy: "#7388b0",
  anodizedSlate: "#3f5178",
  copperBus: "#f59a52",
  ceramicTrim: "#b6c7e6",
  panelGlass: "#22d3ee",
  ledActive: "#4ade80",
  ledStandby: "#5d6f94",
  // LLD role accents (vivid neon hues for the dark scene).
  accentCyan: "#22d3ee",
  accentIndigo: "#818cf8",
  accentViolet: "#a78bfa",
  accentMagenta: "#e879f9",
  accentLime: "#a3e635",
};

export type ToonRampPreset = "3-step" | "4-step";

export interface InkMaterialConfig {
  color?: string | number;
  palette?: InkPaletteColor;
  transparent?: boolean;
  opacity?: number;
  doubleSided?: boolean;
  rampPreset?: ToonRampPreset;
  map?: THREE.Texture | null;
}

export interface GhostFillMaterialOptions {
  color?: string | number;
  opacity?: number;
}

export interface GhostLineMaterialOptions {
  color?: string | number;
  opacity?: number;
  dashSize?: number;
  gapSize?: number;
}

export interface PanelTextureOptions {
  readonly width?: number;
  readonly height?: number;
  readonly baseColor?: string;
  readonly lineColor?: string;
  readonly accentColor?: string;
  readonly rows?: number;
  readonly cols?: number;
  readonly seed?: number;
  readonly repeat?: readonly [number, number];
  readonly anisotropy?: number;
}

export interface RackGrillTextureOptions {
  readonly width?: number;
  readonly height?: number;
  readonly baseColor?: string;
  readonly slotColor?: string;
  readonly borderColor?: string;
  readonly slots?: number;
  readonly columns?: number;
  readonly seed?: number;
  readonly repeat?: readonly [number, number];
  readonly anisotropy?: number;
}

export interface GhostHousingOptions {
  readonly fillColor?: string | number;
  readonly fillOpacity?: number;
  readonly lineColor?: string | number;
  readonly lineOpacity?: number;
  readonly dashSize?: number;
  readonly gapSize?: number;
  readonly edgeThresholdDeg?: number;
  readonly name?: string;
}

export interface GhostRingsOptions {
  readonly color?: string | number;
  readonly opacity?: number;
  readonly dashSize?: number;
  readonly gapSize?: number;
  readonly count?: number;
  readonly radialSegments?: number;
  readonly lineMaterial?: THREE.LineDashedMaterial;
  readonly name?: string;
}

const TOON_RAMP_3_STEP = [150, 205, 255] as const;
const TOON_RAMP_4_STEP = [155, 192, 226, 255] as const;

const sharedRampsByManager = new WeakMap<
  IResourceManager,
  Map<ToonRampPreset, THREE.DataTexture>
>();

/**
 * Deterministic linear-congruential PRNG in `[0, 1)`.
 * Adapted from `open-3d-skills` (`rng`).
 */
export function createSeededRng(seed = 1): () => number {
  let s = (seed >>> 0) || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function createToonRampTexture(
  resources: IResourceManager,
  preset: ToonRampPreset,
  onDispose?: () => void
): THREE.DataTexture {
  const steps = preset === "4-step" ? TOON_RAMP_4_STEP : TOON_RAMP_3_STEP;
  const data = new Uint8Array(steps.length * 4);
  for (let i = 0; i < steps.length; i++) {
    const val = steps[i] ?? 255;
    const offset = i * 4;
    data[offset] = val;
    data[offset + 1] = val;
    data[offset + 2] = val;
    data[offset + 3] = 255;
  }

  const ramp = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  ramp.minFilter = THREE.NearestFilter;
  ramp.magFilter = THREE.NearestFilter;
  ramp.colorSpace = THREE.NoColorSpace;
  ramp.generateMipmaps = false;
  ramp.needsUpdate = true;

  if (onDispose) {
    const originalDispose = ramp.dispose.bind(ramp);
    ramp.dispose = () => {
      onDispose();
      originalDispose();
    };
  }

  return resources.track(ramp, "engine");
}

function getSharedToonRamp(
  resources: IResourceManager,
  preset: ToonRampPreset = "3-step"
): THREE.DataTexture {
  let byPreset = sharedRampsByManager.get(resources);
  if (!byPreset) {
    byPreset = new Map<ToonRampPreset, THREE.DataTexture>();
    sharedRampsByManager.set(resources, byPreset);
  }

  const existing = byPreset.get(preset);
  if (existing) {
    return existing;
  }

  const ramp = createToonRampTexture(resources, preset, () => {
    byPreset?.delete(preset);
  });
  byPreset.set(preset, ramp);
  return ramp;
}

function isTranslucentPalette(palette?: InkPaletteColor): boolean {
  return palette === "glass" || palette === "panelGlass";
}

function buildFallbackDataTexture(
  width: number,
  height: number,
  baseHex: string,
  accentHex: string,
  seed: number,
  repeat?: readonly [number, number]
): THREE.DataTexture {
  const w = Math.max(4, Math.min(32, width));
  const h = Math.max(4, Math.min(32, height));
  const data = new Uint8Array(w * h * 4);
  const base = new THREE.Color(baseHex);
  const accent = new THREE.Color(accentHex);
  const rand = createSeededRng(seed);

  const br = Math.round(base.r * 255);
  const bg = Math.round(base.g * 255);
  const bb = Math.round(base.b * 255);
  const ar = Math.round(accent.r * 255);
  const ag = Math.round(accent.g * 255);
  const ab = Math.round(accent.b * 255);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const isSeam = x === 0 || y === 0 || (y % 4 === 0 && rand() > 0.25);
      data[idx] = isSeam ? ar : br;
      data[idx + 1] = isSeam ? ag : bg;
      data[idx + 2] = isSeam ? ab : bb;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  tex.needsUpdate = true;
  return tex;
}

function createProceduralCanvasTexture(
  resources: IResourceManager,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  fallback: {
    readonly baseColor: string;
    readonly accentColor: string;
    readonly seed: number;
  },
  options: {
    readonly repeat?: readonly [number, number];
    readonly anisotropy?: number;
  },
  scope: ResourceScope
): THREE.Texture {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      draw(ctx, width, height);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      if (options.repeat) {
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(options.repeat[0], options.repeat[1]);
      }
      texture.anisotropy = options.anisotropy ?? 4;
      texture.needsUpdate = true;
      return resources.track(texture, scope);
    }
  }

  return resources.track(
    buildFallbackDataTexture(
      16,
      16,
      fallback.baseColor,
      fallback.accentColor,
      fallback.seed,
      options.repeat
    ),
    scope
  );
}

/**
 * Creates a seeded procedural panel/wafer seam texture (`SRGBColorSpace`, tracked
 * in `resources`) for subtle chassis, blade, and silicon wafer detailing.
 */
export function createPanelTexture(
  resources: IResourceManager,
  options: PanelTextureOptions = {},
  scope: ResourceScope = "scene"
): THREE.Texture {
  const width = Math.max(32, Math.round(options.width ?? 256));
  const height = Math.max(32, Math.round(options.height ?? 256));
  const baseColor = options.baseColor ?? INK_PALETTE.alloy;
  const lineColor = options.lineColor ?? "#cfd6e0";
  const accentColor = options.accentColor ?? INK_PALETTE.slate;
  const rows = Math.max(1, Math.round(options.rows ?? 4));
  const cols = Math.max(1, Math.round(options.cols ?? 4));
  const seed = options.seed ?? 104729;

  return createProceduralCanvasTexture(
    resources,
    width,
    height,
    (ctx, w, h) => {
      const rand = createSeededRng(seed);
      ctx.fillStyle = baseColor;
      ctx.fillRect(0, 0, w, h);

      const cellW = w / cols;
      const cellH = h / rows;

      // Subtle deterministic micro-tonal variation per panel cell
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const tintAlpha = 0.02 + rand() * 0.04;
          ctx.fillStyle =
            rand() > 0.5
              ? `rgba(255, 255, 255, ${tintAlpha.toFixed(3)})`
              : `rgba(143, 152, 167, ${tintAlpha.toFixed(3)})`;
          ctx.fillRect(c * cellW + 2, r * cellH + 2, cellW - 4, cellH - 4);
        }
      }

      // Precision panel seam grid
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = Math.max(1, Math.round(w / 128));
      for (let c = 0; c <= cols; c++) {
        const x = Math.round(c * cellW) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        const y = Math.round(r * cellH) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Micro corner registration dots / rivets
      ctx.fillStyle = accentColor;
      const dotR = Math.max(1.25, w / 160);
      const inset = Math.max(5, Math.min(cellW, cellH) * 0.12);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x0 = c * cellW + inset;
          const y0 = r * cellH + inset;
          const x1 = (c + 1) * cellW - inset;
          const y1 = (r + 1) * cellH - inset;
          for (const [dx, dy] of [
            [x0, y0],
            [x1, y0],
            [x0, y1],
            [x1, y1],
          ] as const) {
            ctx.beginPath();
            ctx.arc(dx, dy, dotR, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    },
    { baseColor, accentColor: lineColor, seed },
    { repeat: options.repeat, anisotropy: options.anisotropy },
    scope
  );
}

/**
 * Creates a seeded procedural server-rack ventilation grill texture
 * (`SRGBColorSpace`, tracked in `resources`) for crisp rack and blade bezels.
 */
export function createRackGrillTexture(
  resources: IResourceManager,
  options: RackGrillTextureOptions = {},
  scope: ResourceScope = "scene"
): THREE.Texture {
  const width = Math.max(32, Math.round(options.width ?? 256));
  const height = Math.max(32, Math.round(options.height ?? 256));
  const baseColor = options.baseColor ?? INK_PALETTE.brushedAlloy;
  const slotColor = options.slotColor ?? INK_PALETTE.darkTrim;
  const borderColor = options.borderColor ?? "#b7c1d0";
  const slots = Math.max(2, Math.round(options.slots ?? 10));
  const columns = Math.max(1, Math.round(options.columns ?? 3));
  const seed = options.seed ?? 209917;

  return createProceduralCanvasTexture(
    resources,
    width,
    height,
    (ctx, w, h) => {
      const rand = createSeededRng(seed);
      ctx.fillStyle = baseColor;
      ctx.fillRect(0, 0, w, h);

      const padX = Math.max(8, w * 0.06);
      const padY = Math.max(8, h * 0.06);
      const innerW = w - padX * 2;
      const innerH = h - padY * 2;
      const colGap = Math.max(4, w * 0.03);
      const colW = (innerW - colGap * (columns - 1)) / columns;
      const rowStep = innerH / slots;
      const slotH = Math.max(2, rowStep * 0.44);

      ctx.strokeStyle = borderColor;
      ctx.lineWidth = Math.max(1, Math.round(w / 128));
      ctx.strokeRect(padX * 0.5, padY * 0.5, w - padX, h - padY);

      for (let c = 0; c < columns; c++) {
        const x = padX + c * (colW + colGap);
        for (let s = 0; s < slots; s++) {
          const y = padY + s * rowStep + (rowStep - slotH) * 0.5;
          ctx.fillStyle = slotColor;
          ctx.fillRect(x, y, colW, slotH);

          // Subtle top highlight edge on each recessed louver slot
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.28 + rand() * 0.14).toFixed(2)})`;
          ctx.fillRect(x, y + slotH, colW, 1);
        }
      }
    },
    { baseColor, accentColor: slotColor, seed },
    { repeat: options.repeat, anisotropy: options.anisotropy },
    scope
  );
}

/**
 * Creates a cel-shaded technical drafting material using a calibrated toon
 * gradient ramp (`3-step` `[150, 205, 255]` default, or `4-step` `[155, 192, 226, 255]`).
 * Polygon offset is enabled on opaque solids to prevent edge-line z-fighting and
 * disabled when transparent.
 */
export function createInkMaterial(
  resources: IResourceManager,
  ramp: THREE.DataTexture,
  config: InkMaterialConfig = {},
  scope: ResourceScope = "scene"
): THREE.MeshToonMaterial {
  const isGlass = isTranslucentPalette(config.palette);
  const resolvedColor =
    config.color ?? INK_PALETTE[config.palette ?? "chassis"];
  const defaultGlassOpacity = config.palette === "panelGlass" ? 0.28 : 0.26;
  const opacity = config.opacity ?? (isGlass ? defaultGlassOpacity : 1);
  const transparent = config.transparent ?? (isGlass || opacity < 1);

  const material = new THREE.MeshToonMaterial({
    color: new THREE.Color(resolvedColor),
    gradientMap: ramp,
    ...(config.map ? { map: config.map } : {}),
    transparent,
    opacity,
    depthWrite: !transparent,
    side: config.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    ...(transparent
      ? { polygonOffset: false }
      : {
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        }),
  });

  return resources.track(material, scope);
}

/**
 * Convenience factory that lazily provisions the shared `"engine"`-scoped
 * toon ramp (`"3-step"` or `"4-step"`) for the given `IResourceManager` and
 * returns a tracked material.
 */
export function createEngineeringMaterial(
  resources: IResourceManager,
  config: InkMaterialConfig = {},
  scope: ResourceScope = "scene"
): THREE.MeshToonMaterial {
  const ramp = getSharedToonRamp(resources, config.rampPreset ?? "3-step");
  return createInkMaterial(resources, ramp, config, scope);
}

/**
 * Standalone helper for subtle translucent hidden-line ghost housing fills.
 */
export function createGhostFillMaterial(
  resources: IResourceManager,
  options: GhostFillMaterialOptions = {},
  scope: ResourceScope = "scene"
): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(options.color ?? 0x6b8ab0),
    transparent: true,
    opacity: options.opacity ?? 0.035,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  return resources.track(material, scope);
}

/**
 * Standalone helper for dashed ink edges on hidden-line ghost housings and rings.
 */
export function createGhostLineMaterial(
  resources: IResourceManager,
  options: GhostLineMaterialOptions = {},
  scope: ResourceScope = "scene"
): THREE.LineDashedMaterial {
  const material = new THREE.LineDashedMaterial({
    color: new THREE.Color(options.color ?? INK_HEX),
    transparent: true,
    opacity: options.opacity ?? 0.45,
    dashSize: options.dashSize ?? 0.09,
    gapSize: options.gapSize ?? 0.07,
  });
  return resources.track(material, scope);
}

/**
 * Builds a hidden-line dashed casing group (subtle translucent fill + dashed
 * `EdgesGeometry` with `computeLineDistances()`). Adapted from `inkworks-skill` (`ghost()`).
 */
export function createGhostHousing(
  geometry: THREE.BufferGeometry,
  resources: IResourceManager,
  options: GhostHousingOptions = {},
  scope: ResourceScope = "scene"
): THREE.Group {
  const group = new THREE.Group();
  if (options.name) {
    group.name = options.name;
  }

  const fillMat = createGhostFillMaterial(
    resources,
    {
      color: options.fillColor,
      opacity: options.fillOpacity,
    },
    scope
  );
  const fillMesh = new THREE.Mesh(geometry, fillMat);
  fillMesh.castShadow = false;
  fillMesh.receiveShadow = false;
  fillMesh.userData.inkRole = "ghost-fill";
  group.add(fillMesh);

  const edgeGeo = resources.track(
    new THREE.EdgesGeometry(geometry, options.edgeThresholdDeg ?? 30),
    scope
  );
  const lineMat = createGhostLineMaterial(
    resources,
    {
      color: options.lineColor,
      opacity: options.lineOpacity,
      dashSize: options.dashSize,
      gapSize: options.gapSize,
    },
    scope
  );
  const lines = new THREE.LineSegments(edgeGeo, lineMat);
  lines.computeLineDistances();
  lines.castShadow = false;
  lines.receiveShadow = false;
  lines.userData.inkRole = "ghost-edges";
  group.add(lines);

  return group;
}

/**
 * Builds dashed concentric rings along a 3D curve or point path so translucent
 * pipes and hidden-line trunks read clearly in 3D space. Adapted from `inkworks-skill` (`ghostRings()`).
 */
export function createGhostRings(
  curveOrPoints: THREE.Curve<THREE.Vector3> | readonly THREE.Vector3[],
  radius: number,
  resources: IResourceManager,
  options: GhostRingsOptions = {},
  scope: ResourceScope = "scene"
): THREE.Group {
  const group = new THREE.Group();
  group.name = options.name ?? "ghost-pipe-rings";

  const curve = Array.isArray(curveOrPoints)
    ? new THREE.CatmullRomCurve3([...curveOrPoints], false, "centripetal")
    : (curveOrPoints as THREE.Curve<THREE.Vector3>);

  const r = Math.max(0.01, radius);
  const count = Math.max(2, Math.round(options.count ?? 5));
  const radialSegments = Math.max(8, Math.round(options.radialSegments ?? 24));
  const frameSamples = Math.max(count * 4, 24);
  const frames = curve.computeFrenetFrames(frameSamples, false);

  const lineMat =
    options.lineMaterial ??
    createGhostLineMaterial(
      resources,
      {
        color: options.color,
        opacity: options.opacity,
        dashSize: options.dashSize,
        gapSize: options.gapSize,
      },
      scope
    );

  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const frameIndex = Math.min(
      frameSamples,
      Math.max(0, Math.round(t * frameSamples))
    );
    const center = curve.getPointAt(t);
    const normal = frames.normals[frameIndex] ?? new THREE.Vector3(1, 0, 0);
    const binormal = frames.binormals[frameIndex] ?? new THREE.Vector3(0, 0, 1);

    const ringPoints: THREE.Vector3[] = [];
    for (let j = 0; j <= radialSegments; j++) {
      const angle = (j / radialSegments) * Math.PI * 2;
      ringPoints.push(
        center
          .clone()
          .addScaledVector(normal, Math.cos(angle) * r)
          .addScaledVector(binormal, Math.sin(angle) * r)
      );
    }

    const ringGeo = resources.track(
      new THREE.BufferGeometry().setFromPoints(ringPoints),
      scope
    );
    const ringLine = new THREE.Line(ringGeo, lineMat);
    ringLine.computeLineDistances();
    ringLine.castShadow = false;
    ringLine.receiveShadow = false;
    ringLine.userData.inkRole = "ghost-ring";
    group.add(ringLine);
  }

  return group;
}

/**
 * Manages shared ink-drafting toon materials, ghost materials, and lazy
 * `"engine"`-scoped toon gradient ramps (`"3-step"` default, optional `"4-step"`).
 */
export class InkMaterialLibrary {
  private readonly resources: IResourceManager;
  private readonly materialScope: ResourceScope;
  private readonly defaultRampPreset: ToonRampPreset;
  private toonRamp: THREE.DataTexture | null = null;
  private readonly paletteMaterials = new Map<
    string,
    THREE.MeshToonMaterial
  >();
  private readonly ownedMaterials = new Set<THREE.Material>();

  constructor(
    resources: IResourceManager,
    materialScope: ResourceScope = "scene",
    defaultRampPreset: ToonRampPreset = "3-step"
  ) {
    this.resources = resources;
    this.materialScope = materialScope;
    this.defaultRampPreset = defaultRampPreset;
  }

  private ensureToonRamp(
    preset: ToonRampPreset = this.defaultRampPreset
  ): THREE.DataTexture {
    if (preset === this.defaultRampPreset) {
      if (!this.toonRamp) {
        this.toonRamp = getSharedToonRamp(this.resources, preset);
      }
      return this.toonRamp;
    }
    return getSharedToonRamp(this.resources, preset);
  }

  getToonMaterial(
    palette: InkPaletteColor,
    rampPreset?: ToonRampPreset
  ): THREE.MeshToonMaterial {
    const resolvedPreset = rampPreset ?? this.defaultRampPreset;
    const cacheKey =
      resolvedPreset === this.defaultRampPreset
        ? palette
        : `${palette}:${resolvedPreset}`;
    const cached = this.paletteMaterials.get(cacheKey);
    if (cached) {
      return cached;
    }

    const material = createInkMaterial(
      this.resources,
      this.ensureToonRamp(resolvedPreset),
      { palette, rampPreset: resolvedPreset },
      this.materialScope
    );
    this.ownedMaterials.add(material);
    this.paletteMaterials.set(cacheKey, material);
    return material;
  }

  createInkMaterial(config: InkMaterialConfig = {}): THREE.MeshToonMaterial {
    const material = createInkMaterial(
      this.resources,
      this.ensureToonRamp(config.rampPreset ?? this.defaultRampPreset),
      config,
      this.materialScope
    );
    this.ownedMaterials.add(material);
    return material;
  }

  createEngineeringMaterial(
    config: InkMaterialConfig = {}
  ): THREE.MeshToonMaterial {
    return this.createInkMaterial(config);
  }

  /**
   * Subtle translucent fill for hidden-line ghost housings / X-ray extension points.
   */
  createGhostFillMaterial(
    options: GhostFillMaterialOptions = {}
  ): THREE.MeshBasicMaterial {
    const material = createGhostFillMaterial(
      this.resources,
      options,
      this.materialScope
    );
    this.ownedMaterials.add(material);
    return material;
  }

  /**
   * Dashed ink edge material for hidden-line ghost housings / X-ray extension points.
   */
  createGhostLineMaterial(
    options: GhostLineMaterialOptions = {}
  ): THREE.LineDashedMaterial {
    const material = createGhostLineMaterial(
      this.resources,
      options,
      this.materialScope
    );
    this.ownedMaterials.add(material);
    return material;
  }

  createGhostHousing(
    geometry: THREE.BufferGeometry,
    options: GhostHousingOptions = {}
  ): THREE.Group {
    return createGhostHousing(
      geometry,
      this.resources,
      options,
      this.materialScope
    );
  }

  createGhostRings(
    curveOrPoints: THREE.Curve<THREE.Vector3> | readonly THREE.Vector3[],
    radius: number,
    options: GhostRingsOptions = {}
  ): THREE.Group {
    return createGhostRings(
      curveOrPoints,
      radius,
      this.resources,
      options,
      this.materialScope
    );
  }

  dispose(): void {
    // Materials and the shared engine-scoped toon ramp are disposed by ResourceManager
    // when their respective scopes are torn down; clearing maps avoids double-dispose.
    this.ownedMaterials.clear();
    this.paletteMaterials.clear();
    this.toonRamp = null;
  }
}
