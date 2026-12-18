import { createComponentPads } from "@/engine/geometry/componentPads";
import * as THREE from "three";
import {
  DEFAULT_CAMERA_PRESETS,
  cloneCameraPresets,
  computePortraitAdjustedFov,
} from "@/engine/camera/cameraPresets";
import {
  type FitVantageOptions,
  type IsometricFitSpec,
  computeContentBounds,
  fitVantageToBox,
} from "@/engine/camera/fitPresetToBounds";
import type {
  BlueprintSceneDefinition,
  BlueprintSceneInstance,
  CameraPresetId,
  CameraPresetMap,
  EngineQualityTier,
  ExplodableExtensionPoint,
  IResourceManager,
  SceneAnnotationAnchor,
  SceneBuildContext,
} from "@/engine/core/engineTypes";
import type {
  ConnectionInstance,
  PrimitiveInstance,
} from "@/engine/primitives/primitiveTypes";
import {
  type DraftingEnvironment,
  type DraftingEnvironmentOptions,
  createDraftingEnvironment,
} from "@/engine/geometry/draftingGrid";
import { InkMaterialLibrary } from "@/engine/materials/inkMaterials";
import {
  type DraftingLightingRig,
  createDraftingLighting,
} from "@/engine/materials/lighting";
import {
  createEdgeLineMaterial,
  createOutlineMaterial,
  updateOutlinePixelScale,
} from "@/engine/materials/outlineMaterials";
import type { ViewportDimensions } from "@/engines/visual/viewportContract";

export interface DraftingSceneOptions {
  readonly id: string;
  readonly title: string;
  readonly resources: IResourceManager;
  readonly qualityTier: EngineQualityTier;
  readonly cameraPresets?: Partial<CameraPresetMap>;
  readonly gridOptions?: Omit<
    DraftingEnvironmentOptions,
    "qualityTier" | "scope"
  >;
  readonly outlineStrokePx?: number;
  readonly includeLighting?: boolean;
  /**
   * When set, the isometric preset is re-fitted after the scene is populated
   * so its primitives fill ~70% of the viewport (keeping the preset's view
   * direction) with margins that keep content clear of the callout columns.
   */
  readonly fitIsometricToContent?: boolean | FitVantageOptions;
}

export interface DraftingSceneOutputs {
  readonly annotations?: readonly SceneAnnotationAnchor[];
  readonly explodableExtensionPoints?: readonly ExplodableExtensionPoint[];
  readonly xrayExtensionTargets?: readonly THREE.Mesh[];
  readonly primitives?: readonly PrimitiveInstance[];
  readonly connections?: readonly ConnectionInstance[];
  readonly setExplodeProgress?: (progress: number) => void;
  readonly setXrayEnabled?: (enabled: boolean, scopeId?: string | null) => void;
  readonly onDispose?: () => void;
}

export interface DraftingSceneScaffold {
  readonly id: string;
  readonly title: string;
  readonly root: THREE.Group;
  readonly contentGroup: THREE.Group;
  readonly environment: DraftingEnvironment;
  readonly materials: InkMaterialLibrary;
  readonly edgeMaterial: THREE.LineBasicMaterial;
  readonly outlineMaterial: THREE.ShaderMaterial;
  readonly lighting: DraftingLightingRig | null;
  readonly cameraPresets: CameraPresetMap;
  setGridVisible(visible: boolean): void;
  updateOutlineScale(vFovDeg: number, viewportHeight: number): void;
  toSceneInstance(outputs?: DraftingSceneOutputs): BlueprintSceneInstance;
}

const DEFAULT_OUTLINE_STROKE_PX = 1.35;

function mergeCameraPresets(
  overrides?: Partial<CameraPresetMap>
): CameraPresetMap {
  const base = cloneCameraPresets(DEFAULT_CAMERA_PRESETS);
  if (!overrides) {
    return base;
  }

  const keys: CameraPresetId[] = [
    "isometric",
    "top-blueprint",
    "front-elevation",
    "side-elevation",
  ];

  for (const key of keys) {
    const custom = overrides[key];
    if (custom) {
      base[key] = {
        position: [...custom.position] as [number, number, number],
        target: [...custom.target] as [number, number, number],
        fov: custom.fov,
      };
    }
  }

  return base;
}

/**
 * Composes the base drafting-sheet scene scaffold: ground environment
 * (shadow plane, 16x16 grid, registration brackets, XYZ triad), shared
 * ink/outline materials, preset registry, and resize-aware outline scaling.
 */
export function createDraftingSceneScaffold(
  options: DraftingSceneOptions
): DraftingSceneScaffold {
  const strokePx = options.outlineStrokePx ?? DEFAULT_OUTLINE_STROKE_PX;
  const cameraPresets = mergeCameraPresets(options.cameraPresets);

  const root = new THREE.Group();
  root.name = `scene-${options.id}`;

  const environment = createDraftingEnvironment(options.resources, {
    ...options.gridOptions,
    qualityTier: options.qualityTier,
    scope: "scene",
  });
  root.add(environment.root);

  const contentGroup = new THREE.Group();
  contentGroup.name = "scene-content";
  root.add(contentGroup);

  const materials = new InkMaterialLibrary(options.resources, "scene");
  const edgeMaterial = createEdgeLineMaterial(options.resources);
  const outlineMaterial = createOutlineMaterial(options.resources, {
    strokePx,
  });

  // Expose outline material on root userData so external engine loops can
  // synchronize uPx against live camera FOV changes as well as resizes.
  root.userData.outlineMaterial = outlineMaterial;
  root.userData.outlineStrokePx = strokePx;

  let lighting: DraftingLightingRig | null = null;
  if (options.includeLighting) {
    lighting = createDraftingLighting(
      options.resources,
      options.qualityTier,
      "scene"
    );
    root.add(lighting.group);
  }

  const baseFovDeg = cameraPresets.isometric.fov ?? 38;

  const updateOutlineScale = (
    vFovDeg: number,
    viewportHeight: number
  ): void => {
    updateOutlinePixelScale(
      outlineMaterial,
      vFovDeg,
      viewportHeight,
      strokePx
    );
  };

  return {
    id: options.id,
    title: options.title,
    root,
    contentGroup,
    environment,
    materials,
    edgeMaterial,
    outlineMaterial,
    lighting,
    cameraPresets,
    setGridVisible(visible: boolean) {
      environment.setGridVisible(visible);
    },
    updateOutlineScale,
    toSceneInstance(outputs: DraftingSceneOutputs = {}): BlueprintSceneInstance {
      return {
        id: options.id,
        title: options.title,
        root,
        cameraPresets,
        annotations: outputs.annotations ?? [],
        explodableExtensionPoints: outputs.explodableExtensionPoints ?? [],
        xrayExtensionTargets: outputs.xrayExtensionTargets ?? [],
        ...(outputs.primitives !== undefined
          ? { primitives: outputs.primitives }
          : {}),
        ...(outputs.connections !== undefined
          ? { connections: outputs.connections }
          : {}),
        ...(outputs.setExplodeProgress !== undefined
          ? { setExplodeProgress: outputs.setExplodeProgress }
          : {}),
        ...(outputs.setXrayEnabled !== undefined
          ? { setXrayEnabled: outputs.setXrayEnabled }
          : {}),
        onResize(dims: ViewportDimensions) {
          const safeHeight = Math.max(dims.height, 1);
          const aspect = Math.max(dims.width, 1) / safeHeight;
          const adjustedFov = computePortraitAdjustedFov(baseFovDeg, aspect);
          updateOutlineScale(adjustedFov, safeHeight);
        },
        dispose() {
          outputs.onDispose?.();
          materials.dispose();
        },
      };
    },
  };
}

/**
 * Convenience helper to define a `BlueprintSceneDefinition` backed by the
 * standard drafting-sheet scaffold and preset registry.
 */
export function defineDraftingScene(
  config: Omit<DraftingSceneOptions, "resources" | "qualityTier">,
  populate: (
    scaffold: DraftingSceneScaffold,
    ctx: SceneBuildContext
  ) => DraftingSceneOutputs
): BlueprintSceneDefinition {
  return {
    id: config.id,
    title: config.title,
    build(ctx: SceneBuildContext): BlueprintSceneInstance {
      const scaffold = createDraftingSceneScaffold({
        ...config,
        resources: ctx.resources,
        qualityTier: ctx.qualityTier,
      });
      const outputs = populate(scaffold, ctx);
      if (outputs.primitives && outputs.primitives.length > 0) {
        scaffold.contentGroup.add(
          createComponentPads(ctx.resources, outputs.primitives, "scene")
        );
      }
      const fit = config.fitIsometricToContent;
      if (fit) {
        // Prefer primitive roots (excludes labels/pads); fall back to the
        // content group for hand-built scenes without primitive instances.
        const fitRoots =
          outputs.primitives && outputs.primitives.length > 0
            ? outputs.primitives.map((primitive) => primitive.root)
            : [scaffold.contentGroup];
        const bounds = computeContentBounds(fitRoots);
        const fitOptions = fit === true ? {} : fit;
        const cornerBoxes = fitOptions.perPrimitiveCorners
          ? fitRoots.map((object) => computeContentBounds([object]))
          : undefined;
        const baseVantage = scaffold.cameraPresets.isometric;
        scaffold.cameraPresets.isometric = fitVantageToBox(
          baseVantage,
          bounds,
          fitOptions,
          cornerBoxes
        );
        if (fitOptions.perPrimitiveCorners) {
          // Lets the viewport refit to the real canvas aspect on resize.
          const spec: IsometricFitSpec = {
            baseVantage,
            bounds,
            cornerBoxes: cornerBoxes ?? [],
            options: fitOptions,
          };
          scaffold.root.userData.isometricFit = spec;
        }
      }
      return scaffold.toSceneInstance(outputs);
    },
  };
}
