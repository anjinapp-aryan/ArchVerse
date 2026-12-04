import type * as THREE from "three";
import type {
  ConnectionInstance,
  PrimitiveInstance,
} from "@/engine/primitives/primitiveTypes";
import type { CameraPreset } from "@/engines/content/shellSchema";
import type { ViewportDimensions } from "@/engines/visual/viewportContract";

export type ResourceScope = "engine" | "scene";

export interface DisposableResource {
  dispose(): void;
}

export interface ResourceCounts {
  engine: number;
  scene: number;
}

export interface IResourceManager {
  track<T extends DisposableResource>(resource: T, scope?: ResourceScope): T;
  trackObject3D(root: THREE.Object3D, scope?: ResourceScope): void;
  disposeScope(scope: ResourceScope): void;
  disposeAll(): void;
  getTrackedCounts(): ResourceCounts;
}

export type EngineQualityTier = "desktop" | "mobile";

export interface RendererConfig {
  antialias?: boolean;
  alpha?: boolean;
  maxPixelRatio?: number;
  enableShadows?: boolean;
  qualityTier?: EngineQualityTier;
}

export interface EngineRenderStats {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  frameTimeMs: number;
  fps: number;
}

export type ViewportStatus =
  | "initializing"
  | "ready"
  | "context-lost"
  | "fallback";

export type CameraPresetId = CameraPreset;

export interface CameraVantage {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov?: number;
}

export type CameraPresetMap = Record<CameraPresetId, CameraVantage>;

export interface SceneAnnotationAnchor {
  readonly id: string;
  readonly number: number;
  readonly label: string;
  readonly category?: string;
  readonly worldPosition: readonly [number, number, number];
  /** Concise on-node badge text; falls back to `label`. */
  readonly shortLabel?: string;
  /** Optional role accent (hex) for the badge dot, matching the 3D accent. */
  readonly accentColor?: string;
}

export interface ProjectedAnnotation {
  readonly id: string;
  readonly number: number;
  readonly label: string;
  readonly category?: string;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly side: "left" | "right";
  readonly visible: boolean;
  /** On-node badge text (short label). Present for badge layouts. */
  readonly badgeLabel?: string;
  /** Estimated badge width in CSS px (badge layouts). */
  readonly badgeWidth?: number;
  /** True while a simulated request is arriving at / leaving this node. */
  readonly active?: boolean;
  /** Role accent (hex) for the badge dot, when the scene provides one. */
  readonly accentColor?: string;
}

/**
 * Extension points reserved for Phase 4/6 (not executed in Phase 2).
 */
export interface ExplodableExtensionPoint {
  readonly id: string;
  readonly object: THREE.Object3D;
  readonly restPosition: THREE.Vector3;
  readonly explodedOffset: THREE.Vector3;
}

export interface SceneBuildContext {
  readonly resources: IResourceManager;
  readonly qualityTier: EngineQualityTier;
}

export interface BlueprintSceneInstance {
  readonly id: string;
  readonly title: string;
  readonly root: THREE.Group;
  readonly cameraPresets: CameraPresetMap;
  readonly annotations: readonly SceneAnnotationAnchor[];
  readonly explodableExtensionPoints?: readonly ExplodableExtensionPoint[];
  readonly xrayExtensionTargets?: readonly THREE.Mesh[];
  readonly primitives?: readonly PrimitiveInstance[];
  readonly connections?: readonly ConnectionInstance[];
  setExplodeProgress?(progress: number): void;
  setXrayEnabled?(enabled: boolean, scopeId?: string | null): void;
  onResize?(dims: ViewportDimensions): void;
  dispose?(): void;
}

export interface BlueprintSceneDefinition {
  readonly id: string;
  readonly title: string;
  build(ctx: SceneBuildContext): BlueprintSceneInstance;
}
