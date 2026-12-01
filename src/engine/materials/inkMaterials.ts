import * as THREE from "three";
import type { IResourceManager, ResourceScope } from "@/engine/core/engineTypes";

export const INK_HEX = "#161b26";
export const PAPER_HEX = "#f8f9fb";
export const INK_BRIGHTNESS_FLOOR_HEX = "#8f98a7";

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
  | "glass";

/**
 * Calibrated for crisp white engineering paper (`#ffffff` / `#f8f9fb`).
 * Primary solids respect the `#8f98a7` brightness floor so surfaces never
 * collapse into black voids beneath `#161b26` ink outlines.
 */
export const INK_PALETTE: Readonly<Record<InkPaletteColor, string>> = {
  chassis: "#c3ccd8",
  alloy: "#eef1f5",
  slate: "#a4afbe",
  darkTrim: "#8f98a7",
  ceramic: "#ffffff",
  copper: "#d39a63",
  accentBlue: "#4d8fe0",
  accentEmerald: "#3ea882",
  accentAmber: "#d99626",
  accentRed: "#de5a47",
  glass: "#8dbcf2",
};

export interface InkMaterialConfig {
  color?: string | number;
  palette?: InkPaletteColor;
  transparent?: boolean;
  opacity?: number;
  doubleSided?: boolean;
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

const TOON_RAMP_STEPS = [150, 205, 255] as const;
const sharedRampByManager = new WeakMap<IResourceManager, THREE.DataTexture>();

function createToonRampTexture(
  resources: IResourceManager,
  onDispose?: () => void
): THREE.DataTexture {
  const data = new Uint8Array([
    TOON_RAMP_STEPS[0], TOON_RAMP_STEPS[0], TOON_RAMP_STEPS[0], 255,
    TOON_RAMP_STEPS[1], TOON_RAMP_STEPS[1], TOON_RAMP_STEPS[1], 255,
    TOON_RAMP_STEPS[2], TOON_RAMP_STEPS[2], TOON_RAMP_STEPS[2], 255,
  ]);
  const ramp = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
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

function getSharedToonRamp(resources: IResourceManager): THREE.DataTexture {
  const existing = sharedRampByManager.get(resources);
  if (existing) {
    return existing;
  }

  const ramp = createToonRampTexture(resources, () => {
    sharedRampByManager.delete(resources);
  });
  sharedRampByManager.set(resources, ramp);
  return ramp;
}

/**
 * Creates a cel-shaded technical drafting material using a 3-step toon gradient ramp.
 * Polygon offset is enabled on opaque solids to prevent edge-line z-fighting and
 * disabled when transparent.
 */
export function createInkMaterial(
  resources: IResourceManager,
  ramp: THREE.DataTexture,
  config: InkMaterialConfig = {},
  scope: ResourceScope = "scene"
): THREE.MeshToonMaterial {
  const isGlass = config.palette === "glass";
  const resolvedColor =
    config.color ?? INK_PALETTE[config.palette ?? "chassis"];
  const opacity = config.opacity ?? (isGlass ? 0.26 : 1);
  const transparent = config.transparent ?? (isGlass || opacity < 1);

  const material = new THREE.MeshToonMaterial({
    color: new THREE.Color(resolvedColor),
    gradientMap: ramp,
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
 * 3-step toon ramp for the given `IResourceManager` and returns a tracked material.
 */
export function createEngineeringMaterial(
  resources: IResourceManager,
  config: InkMaterialConfig = {},
  scope: ResourceScope = "scene"
): THREE.MeshToonMaterial {
  const ramp = getSharedToonRamp(resources);
  return createInkMaterial(resources, ramp, config, scope);
}

/**
 * Manages shared ink-drafting toon materials, ghost materials, and the lazy
 * `"engine"`-scoped 3-step toon gradient ramp.
 */
export class InkMaterialLibrary {
  private readonly resources: IResourceManager;
  private readonly materialScope: ResourceScope;
  private toonRamp: THREE.DataTexture | null = null;
  private readonly paletteMaterials = new Map<
    InkPaletteColor,
    THREE.MeshToonMaterial
  >();
  private readonly ownedMaterials = new Set<THREE.Material>();

  constructor(
    resources: IResourceManager,
    materialScope: ResourceScope = "scene"
  ) {
    this.resources = resources;
    this.materialScope = materialScope;
  }

  private ensureToonRamp(): THREE.DataTexture {
    if (!this.toonRamp) {
      this.toonRamp = getSharedToonRamp(this.resources);
    }
    return this.toonRamp;
  }

  getToonMaterial(palette: InkPaletteColor): THREE.MeshToonMaterial {
    const cached = this.paletteMaterials.get(palette);
    if (cached) {
      return cached;
    }

    const material = createInkMaterial(
      this.resources,
      this.ensureToonRamp(),
      { palette },
      this.materialScope
    );
    this.ownedMaterials.add(material);
    this.paletteMaterials.set(palette, material);
    return material;
  }

  createInkMaterial(config: InkMaterialConfig = {}): THREE.MeshToonMaterial {
    const material = createInkMaterial(
      this.resources,
      this.ensureToonRamp(),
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
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(options.color ?? 0x6b8ab0),
      transparent: true,
      opacity: options.opacity ?? 0.035,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ownedMaterials.add(material);
    return this.resources.track(material, this.materialScope);
  }

  /**
   * Dashed ink edge material for hidden-line ghost housings / X-ray extension points.
   */
  createGhostLineMaterial(
    options: GhostLineMaterialOptions = {}
  ): THREE.LineDashedMaterial {
    const material = new THREE.LineDashedMaterial({
      color: new THREE.Color(options.color ?? INK_HEX),
      transparent: true,
      opacity: options.opacity ?? 0.45,
      dashSize: options.dashSize ?? 0.09,
      gapSize: options.gapSize ?? 0.07,
    });
    this.ownedMaterials.add(material);
    return this.resources.track(material, this.materialScope);
  }

  dispose(): void {
    // Materials and the shared engine-scoped toon ramp are disposed by ResourceManager
    // when their respective scopes are torn down; clearing maps avoids double-dispose.
    this.ownedMaterials.clear();
    this.paletteMaterials.clear();
    this.toonRamp = null;
  }
}
