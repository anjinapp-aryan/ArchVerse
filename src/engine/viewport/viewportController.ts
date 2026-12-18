import * as THREE from "three";
import { CameraManager } from "@/engine/camera/cameraManager";
import { computeFocusDistance } from "@/engine/camera/cameraPresets";
import {
  isIsometricFitSpec,
  refitIsometricForAspect,
} from "@/engine/camera/fitPresetToBounds";
import type {
  ConnectionInstance,
  PrimitiveInstance,
} from "@/engine/primitives/primitiveTypes";
import type {
  BlueprintSceneDefinition,
  BlueprintSceneInstance,
  CameraPresetId,
  CameraPresetMap,
  CameraVantage,
  EngineQualityTier,
  EngineRenderStats,
  ProjectedAnnotation,
  ResourceCounts,
  ViewportStatus,
} from "@/engine/core/engineTypes";
import {
  PersistentRenderer,
  WebGLInitializationError,
  isWebGLAvailable,
} from "@/engine/core/renderer";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import {
  type DraftingLightingRig,
  createDraftingLighting,
} from "@/engine/materials/lighting";
import { updateOutlinePixelScale } from "@/engine/materials/outlineMaterials";
import type { ExplodeController } from "@/engine/primitives/explodeController";
import type { XrayController } from "@/engine/primitives/xrayController";
import {
  REQUEST_JOURNEY_LESSON,
  resolveActiveChapterAndStep,
} from "@/engine/lessons";
import {
  getLldBlueprint,
  getLldConnectedComponentIds,
  getLldConnectionsForComponent,
  getLldDependenciesForComponent,
} from "@/engine/lld/lldCatalog";
import {
  getLldNavigationCurrent,
  isLldNavigationInLld,
} from "@/engine/lld/lldNavigation";
import { projectLldSimulation } from "@/engine/lld/simulation/lldSimulationProjection";
import {
  createLldSceneDefinition,
  getLldSceneId,
} from "@/engine/lld/visual";
import { DEMONSTRATION_SCENE } from "@/engine/scenes/demonstrationScene";
import { DISTRIBUTED_WEB_PLATFORM_SCENE } from "@/engine/scenes/distributedWebPlatformScene";
import { buildGeneratedHldSceneDefinition } from "@/engine/scenes/generatedHldScene";
import { REQUEST_JOURNEY_SCENE } from "@/engine/scenes/requestJourneyScene";
import {
  getDynamicBundleByLldId,
  getDynamicBundleBySceneId,
} from "@/engine/factory/dynamicBundleStore";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";
import type {
  PersistentViewportHandle,
  ViewportDimensions,
} from "@/engines/visual/viewportContract";
import {
  type InspectedConnectionMeta,
  type InspectedPrimitiveMeta,
  type LessonCameraFocusRequest,
  type SceneId,
  type SceneInspectionCatalog,
  type SelectionTarget,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { InteractionPicker } from "./interactionPicker";
import { decideRenderLoop } from "./viewportModeState";
import {
  canvasMetricsReservedRects,
  layoutNodeBadges,
} from "./nodeBadgeLayout";
import {
  DEMO_CONDUIT_ROUTES,
  SimulationVisualOverlay,
  computePacketViewScale,
} from "./simulationAdapter";

/** XZ radius (world units) within which an active hop endpoint lights a badge. */
const ACTIVE_BADGE_RADIUS = 2.4;
/** LLD flow look-back: samples x step = ~1.4s of simulated history. */
const LLD_FLOW_LOOKBACK_STEPS = 4;
const LLD_FLOW_LOOKBACK_STEP_MS = 350;

const STATS_THROTTLE_MS = 250;
const SIM_STORE_SYNC_MS = 60;
const MAX_FRAME_DT_SEC = 0.1;

const PAPER_DIM_TINT = new THREE.Color("#0a1222");
const DIMMED_MESH_OPACITY = 0.42;
const DIMMED_EDGE_OPACITY = 0.35;
const DIMMED_CONDUIT_OPACITY = 0.22;
const DIMMED_CHEVRON_OPACITY = 0.25;

interface RestoredMeshState {
  readonly mesh: THREE.Mesh;
  readonly originalMaterial: THREE.Material | THREE.Material[];
  readonly originalCastShadow: boolean;
}

interface RestoredLineState {
  readonly line: THREE.Line | THREE.LineSegments;
  readonly originalMaterial: THREE.Material | THREE.Material[];
}

interface RestoredVisibilityState {
  readonly object: THREE.Object3D;
  readonly originalVisible: boolean;
}

interface RestoredConnectionMetadata {
  readonly root: THREE.Object3D;
  readonly hadHighlightFlag: boolean;
  readonly originalHighlightFlag: unknown;
  readonly hadDimmedFlag: boolean;
  readonly originalDimmedFlag: unknown;
}

/**
 * Reversible, leak-free per-scene helper that applies selection focus &
 * context dimming without mutating shared `PrimitiveAssetCache` palette
 * materials or leaking cloned GPU resources across scene switches.
 */
class SelectionFocusController {
  private readonly dimmedMeshMaterials = new Map<THREE.Material, THREE.Material>();
  private readonly dimmedLineMaterials = new Map<THREE.Material, THREE.Material>();

  private readonly restoredMeshes: RestoredMeshState[] = [];
  private readonly restoredLines: RestoredLineState[] = [];
  private readonly restoredVisibilities: RestoredVisibilityState[] = [];
  private readonly restoredConnectionMeta: RestoredConnectionMetadata[] = [];

  private active = false;

  public isActive(): boolean {
    return this.active;
  }

  public apply(
    scene: BlueprintSceneInstance,
    focusedPrimitiveIds: ReadonlySet<string>,
    focusedConnectionIds: ReadonlySet<string>,
    highlightIncidentConnections: boolean
  ): void {
    this.restoreAll();

    if (focusedPrimitiveIds.size === 0 && focusedConnectionIds.size === 0) {
      return;
    }

    if (scene.primitives) {
      for (const primitive of scene.primitives) {
        if (!focusedPrimitiveIds.has(primitive.id)) {
          this.dimPrimitive(primitive);
        }
      }
    }

    if (scene.connections) {
      for (const connection of scene.connections) {
        const isIncident = focusedConnectionIds.has(connection.id);
        this.recordConnectionMetadata(connection);

        if (isIncident) {
          if (highlightIncidentConnections) {
            connection.root.userData.highlightConnected = true;
          }
          delete connection.root.userData.dimmed;
        } else {
          delete connection.root.userData.highlightConnected;
          connection.root.userData.dimmed = true;
          this.dimConnection(connection);
        }
      }
    }

    this.active = true;
  }

  public restoreAll(): void {
    for (let i = this.restoredMeshes.length - 1; i >= 0; i--) {
      const state = this.restoredMeshes[i]!;
      state.mesh.material = state.originalMaterial;
      state.mesh.castShadow = state.originalCastShadow;
    }
    this.restoredMeshes.length = 0;

    for (let i = this.restoredLines.length - 1; i >= 0; i--) {
      const state = this.restoredLines[i]!;
      state.line.material = state.originalMaterial;
    }
    this.restoredLines.length = 0;

    for (let i = this.restoredVisibilities.length - 1; i >= 0; i--) {
      const state = this.restoredVisibilities[i]!;
      state.object.visible = state.originalVisible;
    }
    this.restoredVisibilities.length = 0;

    for (let i = this.restoredConnectionMeta.length - 1; i >= 0; i--) {
      const meta = this.restoredConnectionMeta[i]!;
      if (meta.hadHighlightFlag) {
        meta.root.userData.highlightConnected = meta.originalHighlightFlag;
      } else {
        delete meta.root.userData.highlightConnected;
      }
      if (meta.hadDimmedFlag) {
        meta.root.userData.dimmed = meta.originalDimmedFlag;
      } else {
        delete meta.root.userData.dimmed;
      }
    }
    this.restoredConnectionMeta.length = 0;

    this.active = false;
  }

  public invalidateCache(): void {
    for (const mat of this.dimmedMeshMaterials.values()) {
      mat.dispose();
    }
    this.dimmedMeshMaterials.clear();

    for (const mat of this.dimmedLineMaterials.values()) {
      mat.dispose();
    }
    this.dimmedLineMaterials.clear();
  }

  public clear(): void {
    this.restoreAll();
    this.invalidateCache();
  }

  private dimPrimitive(primitive: PrimitiveInstance): void {
    primitive.root.traverse((obj) => {
      if (obj.userData?.inkRole === "selection") {
        if (obj.visible) {
          this.restoredVisibilities.push({
            object: obj,
            originalVisible: true,
          });
          obj.visible = false;
        }
        return;
      }

      if (obj.userData?.nonPickable === true) {
        return;
      }

      if (obj instanceof THREE.Mesh) {
        if (obj.userData?.inkRole === "silhouette") {
          this.restoredVisibilities.push({
            object: obj,
            originalVisible: obj.visible,
          });
          obj.visible = false;
          return;
        }

        const originalMaterial = obj.material;
        const dimmedMaterial = Array.isArray(originalMaterial)
          ? originalMaterial.map((m) =>
              this.getDimmedMeshMaterial(m, DIMMED_MESH_OPACITY, 0.38)
            )
          : this.getDimmedMeshMaterial(
              originalMaterial,
              DIMMED_MESH_OPACITY,
              0.38
            );

        this.restoredMeshes.push({
          mesh: obj,
          originalMaterial,
          originalCastShadow: obj.castShadow,
        });
        obj.material = dimmedMaterial;
        obj.castShadow = false;
        return;
      }

      if (obj instanceof THREE.LineSegments) {
        const originalMaterial = obj.material;
        const dimmedMaterial = Array.isArray(originalMaterial)
          ? originalMaterial.map((m) =>
              this.getDimmedLineMaterial(m, DIMMED_EDGE_OPACITY, 0.25)
            )
          : this.getDimmedLineMaterial(
              originalMaterial,
              DIMMED_EDGE_OPACITY,
              0.25
            );

        this.restoredLines.push({
          line: obj,
          originalMaterial,
        });
        obj.material = dimmedMaterial;
      }
    });
  }

  private dimConnection(connection: ConnectionInstance): void {
    connection.root.traverse((obj) => {
      if (obj === connection.hitMesh) {
        return;
      }

      if (obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        const originalMaterial = obj.material;
        const dimmedMaterial = Array.isArray(originalMaterial)
          ? originalMaterial.map((m) =>
              this.getDimmedLineMaterial(m, DIMMED_CONDUIT_OPACITY, 0.35)
            )
          : this.getDimmedLineMaterial(
              originalMaterial,
              DIMMED_CONDUIT_OPACITY,
              0.35
            );

        this.restoredLines.push({
          line: obj,
          originalMaterial,
        });
        obj.material = dimmedMaterial;
        return;
      }

      if (obj instanceof THREE.Mesh) {
        const originalMaterial = obj.material;
        if (
          !Array.isArray(originalMaterial) &&
          originalMaterial.colorWrite === false
        ) {
          return;
        }
        const dimmedMaterial = Array.isArray(originalMaterial)
          ? originalMaterial.map((m) =>
              this.getDimmedMeshMaterial(m, DIMMED_CHEVRON_OPACITY, 0.35)
            )
          : this.getDimmedMeshMaterial(
              originalMaterial,
              DIMMED_CHEVRON_OPACITY,
              0.35
            );

        this.restoredMeshes.push({
          mesh: obj,
          originalMaterial,
          originalCastShadow: obj.castShadow,
        });
        obj.material = dimmedMaterial;
        obj.castShadow = false;
      }
    });
  }

  private recordConnectionMetadata(connection: ConnectionInstance): void {
    const userData = connection.root.userData;
    this.restoredConnectionMeta.push({
      root: connection.root,
      hadHighlightFlag: Object.prototype.hasOwnProperty.call(
        userData,
        "highlightConnected"
      ),
      originalHighlightFlag: userData.highlightConnected,
      hadDimmedFlag: Object.prototype.hasOwnProperty.call(userData, "dimmed"),
      originalDimmedFlag: userData.dimmed,
    });
  }

  private getDimmedMeshMaterial(
    source: THREE.Material,
    targetOpacity: number,
    paperBlend: number
  ): THREE.Material {
    let cloned = this.dimmedMeshMaterials.get(source);
    if (!cloned) {
      cloned = source.clone();
      if ("color" in cloned && cloned.color instanceof THREE.Color) {
        cloned.color.lerp(PAPER_DIM_TINT, paperBlend);
      }
      cloned.transparent = true;
      cloned.opacity = Math.min(source.opacity, targetOpacity);
      cloned.depthWrite = false;
      if ("polygonOffset" in cloned) {
        (
          cloned as THREE.Material & { polygonOffset: boolean }
        ).polygonOffset = false;
      }
      cloned.needsUpdate = true;
      this.dimmedMeshMaterials.set(source, cloned);
    }
    return cloned;
  }

  private getDimmedLineMaterial(
    source: THREE.Material,
    targetOpacity: number,
    paperBlend: number
  ): THREE.Material {
    let cloned = this.dimmedLineMaterials.get(source);
    if (!cloned) {
      cloned = source.clone();
      if ("color" in cloned && cloned.color instanceof THREE.Color) {
        cloned.color.lerp(PAPER_DIM_TINT, paperBlend);
      }
      cloned.transparent = true;
      cloned.opacity = Math.min(source.opacity, targetOpacity);
      cloned.needsUpdate = true;
      this.dimmedLineMaterials.set(source, cloned);
    }
    return cloned;
  }
}

export interface ViewportControllerOptions {
  readonly initialQualityTier?: EngineQualityTier;
  readonly resolveQualityTier?: (viewportWidth: number) => EngineQualityTier;
}

/**
 * Phase 3 renderer-identity / pause diagnostics exposed on
 * `window.__archverseViewportDiagnostics` for QA and e2e assertions.
 */
export interface ArchVerseViewportDiagnostics {
  /** Stable id of the single PersistentRenderer (also on canvas data-renderer-id). */
  readonly rendererId: number;
  /** Total PersistentRenderer instances ever constructed (must stay 1). */
  readonly rendererInstances: number;
  /** Frames actually drawn by WebGL. Frozen while paused. */
  readonly framesRendered: number;
  /** The WebGL render RAF loop is scheduled. */
  readonly rafActive: boolean;
  /** The draw-free playback clock RAF is scheduled (2D while playing). */
  readonly clockActive: boolean;
  readonly contextLost: boolean;
  /** WebGL draws are paused (2D mode or hidden page). */
  readonly paused: boolean;
}

export interface ArchVerseEngineDiagnostics {
  readonly getRenderStats: () => EngineRenderStats;
  readonly getTrackedCounts: () => ResourceCounts;
  readonly getStatus: () => ViewportStatus;
  readonly getActiveSceneId: () => string | null;
  readonly getDrawCalls: () => number;
  readonly selectTarget: (target: SelectionTarget) => void;
  readonly focusComponent: (componentId: string, immediate?: boolean) => void;
  readonly focusConnection: (connectionId: string, immediate?: boolean) => void;
  readonly fitOverview: (immediate?: boolean) => void;
  readonly getCameraVantage: () => CameraVantage;
  /**
   * Approximate draw-call breakdown of the active scene, grouped by owning
   * primitive id (or top-level object name). Counts visible Mesh, Line and
   * Points objects (frustum culling is ignored). Debug/QA only.
   */
  readonly getDrawBreakdown: () => Record<string, number>;
}

type StatusListener = (status: ViewportStatus) => void;
type StatsListener = (stats: EngineRenderStats) => void;
type AnnotationsListener = (annotations: readonly ProjectedAnnotation[]) => void;

function fallbackResolveQualityTier(viewportWidth: number): EngineQualityTier {
  if (Number.isFinite(viewportWidth) && viewportWidth > 0 && viewportWidth < 768) {
    return "mobile";
  }
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  ) {
    return "mobile";
  }
  return "desktop";
}

const GENERATED_HLD_SCENE_CACHE = new Map<
  string,
  { readonly cacheKey: string; readonly definition: BlueprintSceneDefinition }
>();

function getInteractiveLessonForScene(sceneId: string | null | undefined) {
  if (!sceneId) return null;
  if (sceneId === "lesson-request-journey") {
    return REQUEST_JOURNEY_LESSON;
  }
  return getDynamicBundleBySceneId(sceneId)?.lessonDefinition ?? null;
}

function resolveSceneDefinition(
  sceneId: SceneId | "lesson-request-journey"
): BlueprintSceneDefinition {
  switch (sceneId) {
    case "demo-distributed-web-platform":
      return DISTRIBUTED_WEB_PLATFORM_SCENE;
    case "lesson-request-journey":
      return REQUEST_JOURNEY_SCENE;
    case "demo-server-rack":
      return DEMONSTRATION_SCENE;
    default: {
      const dynamicEntry = getDynamicBundleBySceneId(sceneId);
      if (dynamicEntry) {
        const cacheKey = `${dynamicEntry.bundleId}:${dynamicEntry.runtimeRevision}`;
        const cached = GENERATED_HLD_SCENE_CACHE.get(sceneId);
        if (cached && cached.cacheKey === cacheKey) {
          return cached.definition;
        }
        const definition = buildGeneratedHldSceneDefinition(
          dynamicEntry.hldTopology,
          sceneId
        );
        GENERATED_HLD_SCENE_CACHE.set(sceneId, {
          cacheKey,
          definition,
        });
        return definition;
      }
      return DEMONSTRATION_SCENE;
    }
  }
}

type WorkspaceStateSnapshot = ReturnType<typeof useWorkspaceStore.getState>;

function isLldSceneId(sceneId: string): boolean {
  return sceneId.startsWith("lld-scene-");
}

/** Active blueprint id derived from the explicit navigation stack, if any. */
function getActiveLldBlueprintId(
  state: WorkspaceStateSnapshot
): string | null {
  const navigation = state.lldNavigation;
  if (!navigation || !isLldNavigationInLld(navigation)) {
    return null;
  }
  return getLldNavigationCurrent(navigation).blueprintId ?? null;
}

/**
 * Stable identity for the current stack entry. Time synchronisation mutates the
 * navigation object every playback tick, but only a structural entry change
 * should move the camera or reload a scene.
 */
function getNavigationEntryKey(state: WorkspaceStateSnapshot): string {
  const navigation = state.lldNavigation;
  if (!navigation) {
    return "none";
  }
  const current = getLldNavigationCurrent(navigation);
  return `${navigation.entries.length}:${current.level}:${
    current.blueprintId ?? ""
  }`;
}

/**
 * Resolves the scene that the explicit navigation stack requires. LLD scenes are
 * built lazily from validated declarative blueprints; the HLD scene id is used
 * only when the stack is at the HLD root or navigation is inactive.
 */
function resolveNavigationSceneDefinition(
  state: WorkspaceStateSnapshot,
  lldSceneCache: Map<string, BlueprintSceneDefinition>
): BlueprintSceneDefinition {
  const activeLldBlueprintId = getActiveLldBlueprintId(state);
  if (activeLldBlueprintId) {
    const dynamicOwner = getDynamicBundleByLldId(activeLldBlueprintId);
    const cacheKey = `${activeLldBlueprintId}:${dynamicOwner?.runtimeRevision ?? 0}`;
    const cached = lldSceneCache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const blueprint = getLldBlueprint(activeLldBlueprintId);
    if (blueprint) {
      const definition = createLldSceneDefinition(blueprint);
      lldSceneCache.set(cacheKey, definition);
      return definition;
    }
  }
  return resolveSceneDefinition(state.activeSceneId);
}

function buildInspectionCatalog(
  instance: BlueprintSceneInstance
): SceneInspectionCatalog {
  const primitives: InspectedPrimitiveMeta[] = (instance.primitives ?? []).map(
    (primitive) => ({
      id: primitive.id,
      type: primitive.type,
      category: primitive.category,
      displayName: primitive.displayName,
      simulationNodeId: primitive.simulationNodeId,
      architecturalPurpose: primitive.metadata.architecturalPurpose,
      domainTags: [...primitive.metadata.domainTags],
      scalingNotes: primitive.metadata.scalingNotes,
      internalSummary: primitive.metadata.internalSummary,
      hasInternalAssembly: primitive.hasInternalAssembly,
      ports: primitive.ports.map((port) => ({
        id: port.id,
        label: port.label,
        portType: port.portType,
        direction: port.direction,
        capacity: port.capacity,
      })),
      internalParts: primitive.internalParts.map((part) => ({
        partId: part.partId,
        label: part.label,
        role: part.role,
      })),
    })
  );

  const connections: InspectedConnectionMeta[] = (
    instance.connections ?? []
  ).map((connection) => ({
    id: connection.id,
    label: connection.definition.label,
    sourcePrimitiveId: connection.definition.sourcePrimitiveId,
    sourcePortId: connection.definition.sourcePortId,
    targetPrimitiveId: connection.definition.targetPrimitiveId,
    targetPortId: connection.definition.targetPortId,
    portType: connection.sourcePort.portType,
    routingStyle: connection.definition.routingStyle ?? "elbow",
    simulationConnectionId: connection.definition.simulationConnectionId,
  }));

  return {
    sceneId: instance.id,
    title: instance.title,
    primitives,
    connections,
  };
}

function emptyStats(): EngineRenderStats {
  return {
    calls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    frameTimeMs: 0,
    fps: 0,
  };
}

/**
 * Coordinates the single persistent `PersistentRenderer`, `SceneManager`,
 * `CameraManager`, `ResourceManager`, and engine-scoped `DraftingLightingRig`.
 *
 * Operates outside React's render tree via a controlled `performance.now()`
 * `requestAnimationFrame` loop with dirty-frame skipping and throttled HUD
 * telemetry emissions.
 */
export class ViewportController {
  private readonly resources: ResourceManager;
  private readonly renderer: PersistentRenderer;
  private readonly sceneManager: SceneManager;
  private readonly cameraManager: CameraManager;
  private readonly lightingRig: DraftingLightingRig;
  private readonly picker: InteractionPicker;
  private readonly selectionFocus = new SelectionFocusController();
  private readonly resolveQualityTier: (viewportWidth: number) => EngineQualityTier;

  private qualityTier: EngineQualityTier;
  private status: ViewportStatus = "initializing";
  private handle: PersistentViewportHandle | null = null;
  private currentDims: ViewportDimensions = {
    width: 0,
    height: 0,
    devicePixelRatio: 1,
  };

  private needsRender = true;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private lastStatsEmitMs = 0;
  private lastFrameTimeMs = 0;
  private smoothedFps = 60;
  private latestStats: EngineRenderStats = emptyStats();
  private latestAnnotations: ProjectedAnnotation[] = [];
  private activeAnnotationIds: ReadonlySet<string> = new Set<string>();

  private unsubscribeStore: (() => void) | null = null;
  private simulationOverlay: SimulationVisualOverlay | null = null;
  private readonly lldSceneCache = new Map<string, BlueprintSceneDefinition>();
  private simPlaybackTimeMs = 0;
  private simLastStoreSyncMs = 0;
  private simSyncingStore = false;
  private lessonHighlightedComponentIds = new Set<string>();
  private lessonHighlightedConnectionIds = new Set<string>();
  private controlsStartListenerAttached = false;
  private controlsEndListenerAttached = false;
  private disposed = false;
  /** Effective viewport mode is 2D: WebGL hidden, draws paused. */
  private modePaused = false;
  /** Page is hidden (visibilitychange). */
  private pageHidden = false;
  private visibilityListenerAttached = false;
  /** Draw-free playback clock RAF (used only while draws are paused in 2D). */
  private clockRafId: number | null = null;
  private lastClockMs = 0;

  private readonly handleUserOrbitStart = (): void => {
    const state = useWorkspaceStore.getState();
    if (
      Boolean(getInteractiveLessonForScene(state.activeSceneId)) &&
      state.lessonMode === "guided"
    ) {
      state.setLessonMode("exploration");
    }
  };

  private readonly handleUserOrbitEnd = (): void => {
    const state = useWorkspaceStore.getState();
    if (!state.lldNavigation) {
      return;
    }
    state.recordLldCameraVantage(this.cameraManager.getCurrentVantage());
  };

  private readonly statusListeners = new Set<StatusListener>();
  private readonly statsListeners = new Set<StatsListener>();
  private readonly annotationListeners = new Set<AnnotationsListener>();
  private readonly diagnosticsHandle: ArchVerseEngineDiagnostics;

  private readonly handleRafTick = (): void => {
    this.rafId = null;
    if (this.disposed || this.status !== "ready" || this.isDrawPaused()) {
      return;
    }

    this.stepFrame();
    this.scheduleNextFrame();
  };

  /**
   * Draw-free clock tick: while WebGL draws are paused in 2D the render loop
   * (which normally owns the playback clock) is stopped, so this loop keeps
   * advancing `currentTimeMs` for the schematic view. It never touches WebGL.
   */
  private readonly handleClockTick = (): void => {
    this.clockRafId = null;
    if (this.disposed) {
      return;
    }
    const decision = decideRenderLoop(
      { modePaused: this.modePaused, pageHidden: this.pageHidden },
      useWorkspaceStore.getState().isPlaying
    );
    // TimelineTransport owns the clock in "fallback"; never double-advance.
    if (!decision.runClockLoop || this.status !== "ready") {
      return;
    }
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    const rawDtSec =
      this.lastClockMs > 0 ? (now - this.lastClockMs) / 1000 : 1 / 60;
    this.lastClockMs = now;
    const dtSec = Math.min(Math.max(rawDtSec, 0), MAX_FRAME_DT_SEC);
    this.advancePlaybackClock(now, dtSec, false);
    this.scheduleClockTick();
  };

  private readonly handleVisibilityChange = (): void => {
    const hidden =
      typeof document !== "undefined" && document.visibilityState === "hidden";
    if (hidden === this.pageHidden) {
      return;
    }
    this.pageHidden = hidden;
    this.applyLoopState();
  };

  constructor(options: ViewportControllerOptions = {}) {
    this.resolveQualityTier =
      options.resolveQualityTier ?? fallbackResolveQualityTier;
    const initialWidth =
      typeof window !== "undefined" ? window.innerWidth : 1024;
    this.qualityTier =
      options.initialQualityTier ?? this.resolveQualityTier(initialWidth);

    this.resources = new ResourceManager();
    this.renderer = new PersistentRenderer({
      antialias: true,
      alpha: true,
      maxPixelRatio: 2,
      enableShadows: this.qualityTier === "desktop",
      qualityTier: this.qualityTier,
    });
    this.sceneManager = new SceneManager(this.resources);
    this.cameraManager = new CameraManager({
      initialPreset: useWorkspaceStore.getState().cameraPreset,
    });

    this.lightingRig = createDraftingLighting(
      this.resources,
      this.qualityTier,
      "engine"
    );
    this.sceneManager.getLightingGroup().add(this.lightingRig.group);
    this.picker = new InteractionPicker();

    this.diagnosticsHandle = {
      getRenderStats: () => this.getRenderStats(),
      getTrackedCounts: () => this.getTrackedCounts(),
      getStatus: () => this.getStatus(),
      getActiveSceneId: () => this.getActiveSceneId(),
      getDrawCalls: () => this.getRenderStats().calls,
      selectTarget: (target: SelectionTarget) => {
        useWorkspaceStore.getState().setSelectedTarget(target);
      },
      focusComponent: (componentId: string, immediate = false) =>
        this.focusComponent(componentId, immediate),
      focusConnection: (connectionId: string, immediate = false) =>
        this.focusConnection(connectionId, immediate),
      fitOverview: (immediate = false) => this.fitOverview(immediate),
      getCameraVantage: () => this.cameraManager.getCurrentVantage(),
      getDrawBreakdown: () => this.getDrawBreakdown(),
    };

    this.publishDiagnostics();
  }

  /**
   * Attaches the persistent renderer and OrbitControls to the host DOM handle,
   * loads the default demonstration scene if needed, and starts the rAF loop.
   */
  public attach(handle: PersistentViewportHandle): void {
    if (this.disposed) {
      return;
    }

    this.handle = handle;
    const dims = handle.getDimensions();
    this.currentDims = dims;

    const tierWidth =
      dims.width > 0
        ? dims.width
        : typeof window !== "undefined"
          ? window.innerWidth
          : 1024;
    this.qualityTier = this.resolveQualityTier(tierWidth);
    this.lightingRig.setQualityTier(this.qualityTier);

    this.publishDiagnostics();

    if (!isWebGLAvailable()) {
      this.setStatus("fallback");
      return;
    }

    this.renderer.setContextListeners(
      () => this.handleContextLost(),
      () => this.handleContextRestored()
    );

    try {
      this.renderer.attachToContainer(handle.container);
    } catch (error) {
      if (error instanceof WebGLInitializationError) {
        this.setStatus("fallback");
        return;
      }
      this.setStatus("fallback");
      return;
    }

    const canvas = this.renderer.getDomElement();
    if (canvas) {
      canvas.style.position = "absolute";
      canvas.style.inset = "0";
      canvas.style.display = "block";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.zIndex = "1";
      canvas.style.touchAction = "none";
      this.cameraManager.connect(canvas);
      if (!this.controlsStartListenerAttached) {
        this.cameraManager
          .getControls()
          .addEventListener("start", this.handleUserOrbitStart);
        this.controlsStartListenerAttached = true;
      }
      if (!this.controlsEndListenerAttached) {
        this.cameraManager
          .getControls()
          .addEventListener("end", this.handleUserOrbitEnd);
        this.controlsEndListenerAttached = true;
      }
    }

    const storeState = useWorkspaceStore.getState();
    const desiredScene = resolveNavigationSceneDefinition(
      storeState,
      this.lldSceneCache
    );
    const existingScene = this.sceneManager.getActiveScene();
    if (!existingScene || existingScene.id !== desiredScene.id) {
      this.loadScene(desiredScene);
      this.applyNavigationCamera(storeState, true);
    } else {
      this.applyGridVisibility(storeState.showGrid);
      if (storeState.lldNavigation) {
        this.applyNavigationCamera(storeState, true);
      } else if (
        this.cameraManager.getActivePreset() !== storeState.cameraPreset
      ) {
        this.cameraManager.applyPreset(storeState.cameraPreset, true);
      }
      storeState.setInspectionCatalog(buildInspectionCatalog(existingScene));
      this.applySimulationAt(storeState.currentTimeMs, storeState.activeScenario);
      this.applyExplodeState(
        storeState.explodeProgress,
        storeState.primitiveExplodeOverrides
      );
      this.applyXrayState(storeState.xrayMode, storeState.scopedXrayPrimitiveId);
      this.applySelectionState(storeState.selectedTarget);
    }

    if (canvas) {
      this.picker.connect(
        canvas,
        this.cameraManager.getCamera(),
        this.sceneManager.getActiveScene()?.root ?? null,
        (target) => {
          useWorkspaceStore.getState().setSelectedTarget(target);
        }
      );
    }

    this.resize(dims);
    this.subscribeToWorkspaceStore();
    this.attachVisibilityListener();
    this.applyCanvasVisibility();

    if (this.renderer.isContextLost()) {
      this.setStatus("context-lost");
      return;
    }

    this.needsRender = true;
    this.setStatus("ready");
    this.lastFrameMs =
      typeof performance !== "undefined" ? performance.now() : 0;
    this.lastStatsEmitMs = 0;
    this.applyLoopState();
  }

  /**
   * Pauses (2D mode) or resumes (3D mode) WebGL draws on the single persistent
   * renderer. Pausing stops the render RAF loop and hides the canvas but never
   * disposes the renderer, scene, camera, or GPU resources. Resuming restores
   * the canvas size, re-applies the simulation at the store's current time
   * (no elapsed-time jump), marks the frame dirty, and restarts exactly one
   * render loop.
   */
  public setRenderPaused(paused: boolean): void {
    if (this.disposed || this.modePaused === paused) {
      return;
    }
    this.modePaused = paused;
    this.applyCanvasVisibility();
    this.applyLoopState();
  }

  /** Whether WebGL draws are paused because the effective mode is 2D. */
  public isRenderPaused(): boolean {
    return this.modePaused;
  }

  /** Snapshot for `window.__archverseViewportDiagnostics`. */
  public getViewportDiagnostics(): ArchVerseViewportDiagnostics {
    return {
      rendererId: this.renderer.rendererId,
      rendererInstances: PersistentRenderer.getConstructedCount(),
      framesRendered: this.renderer.getFramesRendered(),
      rafActive: this.rafId !== null,
      clockActive: this.clockRafId !== null,
      contextLost: this.renderer.isContextLost(),
      paused: this.isDrawPaused(),
    };
  }

  private isDrawPaused(): boolean {
    return this.modePaused || this.pageHidden;
  }

  private applyCanvasVisibility(): void {
    const canvas = this.renderer.getDomElement();
    if (!canvas) {
      return;
    }
    // visibility (not display) keeps layout and drawing-buffer size intact.
    canvas.style.visibility = this.modePaused ? "hidden" : "visible";
    canvas.setAttribute("aria-hidden", this.modePaused ? "true" : "false");
  }

  /**
   * Single place that reconciles pause inputs with the render and clock RAF
   * loops. Idempotent: never schedules more than one of each loop.
   */
  private applyLoopState(): void {
    if (this.disposed) {
      return;
    }
    const wasPaused = this.renderer.isPaused();
    const decision = decideRenderLoop(
      { modePaused: this.modePaused, pageHidden: this.pageHidden },
      useWorkspaceStore.getState().isPlaying
    );
    this.renderer.setPaused(decision.renderPaused);

    if (decision.runClockLoop && this.status === "ready") {
      if (this.clockRafId === null) {
        this.lastClockMs =
          typeof performance !== "undefined" ? performance.now() : 0;
        this.simPlaybackTimeMs = useWorkspaceStore.getState().currentTimeMs;
      }
      this.scheduleClockTick();
    } else {
      this.stopClockLoop();
    }

    if (!decision.runRenderLoop) {
      this.stopLoop();
      return;
    }

    if (wasPaused) {
      this.resumeRendering();
    }
    if (this.status === "ready") {
      this.startLoop();
    }
  }

  /**
   * Resume path: restore size from the live container (ignoring 0-size
   * measurements), keep the camera exactly as it was, re-apply the simulation
   * at the store-driven time and reset frame timing so no delta accumulated
   * during the pause is integrated.
   */
  private resumeRendering(): void {
    const state = useWorkspaceStore.getState();
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    this.lastFrameMs = now;
    this.simLastStoreSyncMs = now;
    this.simPlaybackTimeMs = state.currentTimeMs;

    const dims = this.handle?.getDimensions();
    if (dims && dims.width > 0 && dims.height > 0) {
      const changed =
        dims.width !== this.currentDims.width ||
        dims.height !== this.currentDims.height ||
        dims.devicePixelRatio !== this.currentDims.devicePixelRatio;
      if (changed) {
        this.resize(dims);
      }
    }

    if (this.sceneManager.getActiveScene()) {
      this.applySimulationAt(state.currentTimeMs, state.activeScenario);
    }
    this.needsRender = true;
    this.updateProjectedAnnotations(state.showBalloons);
  }

  private attachVisibilityListener(): void {
    if (this.visibilityListenerAttached || typeof document === "undefined") {
      return;
    }
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    this.visibilityListenerAttached = true;
    this.pageHidden = document.visibilityState === "hidden";
  }

  private detachVisibilityListener(): void {
    if (!this.visibilityListenerAttached || typeof document === "undefined") {
      return;
    }
    document.removeEventListener(
      "visibilitychange",
      this.handleVisibilityChange
    );
    this.visibilityListenerAttached = false;
  }

  /**
   * Detaches DOM/input bindings and stops the render loop without disposing the
   * underlying `WebGLRenderer` or active scene (safe for StrictMode remounts).
   */
  public detach(): void {
    this.stopLoop();
    this.stopClockLoop();
    this.detachVisibilityListener();
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    this.picker.disconnect();
    if (this.controlsStartListenerAttached) {
      this.cameraManager
        .getControls()
        .removeEventListener("start", this.handleUserOrbitStart);
      this.controlsStartListenerAttached = false;
    }
    if (this.controlsEndListenerAttached) {
      this.cameraManager
        .getControls()
        .removeEventListener("end", this.handleUserOrbitEnd);
      this.controlsEndListenerAttached = false;
    }
    this.cameraManager.disconnect();
    this.renderer.detachFromContainer();
    this.handle = null;
  }

  /**
   * Re-attempts WebGL initialization after a fallback or context-loss state.
   */
  public retryInitialization(): void {
    if (this.disposed || !this.handle) {
      return;
    }
    this.setStatus("initializing");
    this.attach(this.handle);
  }

  /**
   * Forwards viewport dimension updates to renderer, camera, and active scene.
   */
  public resize(dims: ViewportDimensions): void {
    if (this.disposed) {
      return;
    }
    if (this.modePaused && (dims.width <= 0 || dims.height <= 0)) {
      // Hidden-mode measurements can collapse to 0; keep the last good size
      // so resume restores the exact framing.
      return;
    }

    this.currentDims = dims;

    if (dims.width > 0) {
      this.qualityTier = this.resolveQualityTier(dims.width);
      this.lightingRig.setQualityTier(this.qualityTier);
      this.renderer.setShadowsEnabled(this.qualityTier === "desktop");
      this.applyShadowPlaneVisibility(this.qualityTier === "desktop");
    }

    this.renderer.resize(dims);
    this.cameraManager.resize(dims);

    const activeScene = this.sceneManager.getActiveScene();
    if (activeScene && isIsometricFitSpec(activeScene.root.userData.isometricFit)) {
      // Refit the isometric preset to the real canvas aspect; follow it only
      // if the camera is still resting on the previous isometric framing.
      const before = this.cameraManager.getPresets().isometric;
      const current = this.cameraManager.getCurrentVantage();
      const atPreset =
        this.cameraManager.getActivePreset() === "isometric" &&
        !this.cameraManager.isTransitioning() &&
        Math.hypot(
          current.position[0] - before.position[0],
          current.position[1] - before.position[1],
          current.position[2] - before.position[2]
        ) < 1e-2;
      this.cameraManager.setPresets(this.presetsForAspect(activeScene));
      if (atPreset) {
        this.cameraManager.applyPreset("isometric", true);
      }
    }
    if (activeScene?.onResize && dims.width > 0 && dims.height > 0) {
      activeScene.onResize(dims);
    }
    this.updateOutlineScaleForCamera();

    this.needsRender = true;
  }

  /**
   * Unloads any active scene and mounts a new `BlueprintSceneDefinition`.
   */
  public loadScene(def: BlueprintSceneDefinition): BlueprintSceneInstance {
    if (this.disposed) {
      throw new Error("Cannot load scene on a disposed ViewportController.");
    }

    this.simulationOverlay?.dispose();
    this.simulationOverlay = null;
    this.selectionFocus.clear();
    this.lessonHighlightedComponentIds.clear();
    this.lessonHighlightedConnectionIds.clear();

    const instance = this.sceneManager.loadScene(def, this.qualityTier);
    this.cameraManager.setPresets(this.presetsForAspect(instance));

    const state = useWorkspaceStore.getState();
    this.cameraManager.applyPreset(state.cameraPreset, true);
    this.applyGridVisibility(state.showGrid);

    const conduitRoutes = instance.root.userData.conduitRoutes as
      | Readonly<Record<string, readonly (readonly [number, number, number])[]>>
      | undefined;
    const nodePositions = instance.root.userData.nodePositions as
      | Readonly<Record<string, readonly [number, number, number]>>
      | undefined;

    const isLldScene = isLldSceneId(def.id);
    if (
      !isLldScene &&
      (def.id === "demo-server-rack" || conduitRoutes !== undefined)
    ) {
      const hasPrimitives =
        instance.primitives !== undefined && instance.primitives.length > 0;
      const overlay = new SimulationVisualOverlay(
        this.resources,
        conduitRoutes ?? DEMO_CONDUIT_ROUTES,
        {
          nodePositions,
          connections: instance.connections,
          primitives: instance.primitives,
          enableNodeBeacons: !hasPrimitives,
        }
      );
      instance.root.add(overlay.group);
      this.simulationOverlay = overlay;
      this.simPlaybackTimeMs = state.currentTimeMs;
      overlay.applySimulationFrame(
        selectSceneSimulationFrame(
          instance.id,
          state.currentTimeMs,
          state.activeScenario,
          state.labInterventions
        )
      );
    } else if (
      isLldScene &&
      instance.connections !== undefined &&
      instance.connections.length > 0
    ) {
      // LLD blueprints have no packet-level simulation; the overlay renders
      // their projected active hops (packets, chevrons, flowActive) through
      // the same pooled instanced meshes.
      const overlay = new SimulationVisualOverlay(this.resources, {}, {
        nodePositions: {},
        connections: instance.connections,
        enableNodeBeacons: false,
      });
      instance.root.add(overlay.group);
      this.simulationOverlay = overlay;
      this.simPlaybackTimeMs = state.currentTimeMs;
    }

    this.picker.setTargetRoot(instance.root);
    state.setInspectionCatalog(buildInspectionCatalog(instance));
    this.applyExplodeState(
      state.explodeProgress,
      state.primitiveExplodeOverrides
    );
    this.applyXrayState(state.xrayMode, state.scopedXrayPrimitiveId);
    this.applySelectionState(state.selectedTarget);
    if (isLldScene) {
      this.applyLldHighlightsAt(state.currentTimeMs, state.activeScenario);
    } else if (getInteractiveLessonForScene(def.id)) {
      this.applyLessonHighlightsForTime(def.id, state.currentTimeMs);
    } else {
      this.setLessonHighlights([], []);
    }

    if (
      instance.onResize &&
      this.currentDims.width > 0 &&
      this.currentDims.height > 0
    ) {
      instance.onResize(this.currentDims);
    }
    this.updateOutlineScaleForCamera();

    this.needsRender = true;
    this.updateProjectedAnnotations(state.showBalloons);

    return instance;
  }

  /**
   * Unloads the active scene and clears scene-scoped GPU resources.
   */
  public unloadScene(): void {
    if (this.disposed) {
      return;
    }
    this.picker.setTargetRoot(null);
    this.selectionFocus.clear();
    this.simulationOverlay?.dispose();
    this.simulationOverlay = null;
    this.lessonHighlightedComponentIds.clear();
    this.lessonHighlightedConnectionIds.clear();
    this.sceneManager.unloadScene();
    useWorkspaceStore.getState().setInspectionCatalog(null);
    this.latestAnnotations = [];
    this.emitAnnotations();
    this.needsRender = true;
  }

  public setCameraPreset(preset: CameraPresetId, immediate = false): void {
    if (this.disposed) {
      return;
    }
    this.cameraManager.applyPreset(preset, immediate);
    this.needsRender = true;
  }

  public resetCamera(immediate = false): void {
    if (this.disposed) {
      return;
    }
    this.cameraManager.reset(immediate);
    this.needsRender = true;
  }

  /**
   * Computes the world bounding box of the target primitive and smoothly
   * frames it at an isometric 3/4 offset via `CameraManager.flyToVantage`.
   */
  public focusComponent(componentId: string, immediate = false): void {
    if (this.disposed) {
      return;
    }
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene?.primitives) {
      return;
    }

    const primitive = activeScene.primitives.find(
      (p) => p.id === componentId || p.simulationNodeId === componentId
    );
    if (!primitive) {
      return;
    }

    primitive.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(primitive.root);
    if (box.isEmpty()) {
      const anchor = primitive.getWorldAnchor();
      box.setFromCenterAndSize(anchor, new THREE.Vector3(2, 2, 2));
    }

    this.flyToFramedBounds(box, {
      minRadius: 0.9,
      paddingScale: 1.55,
      minDistance: 2.6,
      maxDistance: 28,
      offsetDirection: new THREE.Vector3(0.58, 0.52, 0.63),
      baseFov: activeScene.cameraPresets.isometric.fov ?? 42,
      immediate,
    });
  }

  /**
   * Computes the midpoint and span of the target conduit's points and
   * smoothly frames both endpoints via `CameraManager.flyToVantage`.
   */
  public focusConnection(connectionId: string, immediate = false): void {
    if (this.disposed) {
      return;
    }
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene?.connections) {
      return;
    }

    const connection = activeScene.connections.find(
      (c) =>
        c.id === connectionId ||
        c.definition.simulationConnectionId === connectionId
    );
    if (!connection || connection.points.length === 0) {
      return;
    }

    const box = new THREE.Box3();
    const pointScratch = new THREE.Vector3();
    for (const pt of connection.points) {
      pointScratch.set(pt[0], pt[1], pt[2]);
      box.expandByPoint(pointScratch);
    }
    // Expand bounds slightly so both connected endpoint primitives frame cleanly.
    box.expandByScalar(1.35);

    this.flyToFramedBounds(box, {
      minRadius: 1.6,
      paddingScale: 1.35,
      minDistance: 3.2,
      maxDistance: 29,
      offsetDirection: new THREE.Vector3(0.52, 0.56, 0.64),
      baseFov: activeScene.cameraPresets.isometric.fov ?? 42,
      immediate,
    });
  }

  /**
   * Applies conduit highlight / dim / flow-active flags to their materials and
   * chevron strips before the render list is built, so active-hop visuals
   * never lag one frame behind (the on-demand loop may not render again).
   */
  private syncConnectionFlowStates(): void {
    const connections = this.sceneManager.getActiveScene()?.connections;
    if (connections) {
      for (const connection of connections) {
        (
          connection as typeof connection & { refreshVisualState?: () => void }
        ).refreshVisualState?.();
      }
    }
    const overlay = this.simulationOverlay;
    if (overlay) {
      // Selection / lesson-highlight changes while paused still get their
      // chevrons (single shared InstancedMesh; idempotent when unchanged).
      overlay.syncFlowChevrons();
      // Distance-adaptive packet size keeps packets legible when zoomed out.
      const camera = this.cameraManager.getCamera();
      const target = this.cameraManager.getControls().target;
      overlay.setViewScale(
        computePacketViewScale(camera.position.distanceTo(target))
      );
    }
  }

  /**
   * Smoothly frames the full active scene isometric overview.
   */
  public fitOverview(immediate = false): void {
    if (this.disposed) {
      return;
    }
    this.cameraManager.applyPreset("isometric", immediate);
    this.needsRender = true;
  }

  /**
   * Applies guided lesson component/connection highlights without overwriting
   * explicit user `selectedTarget` state. Passing empty arrays clears lesson
   * highlights and restores the default look for non-selected items.
   */
  public setLessonHighlights(
    componentIds: readonly string[],
    connectionIds: readonly string[]
  ): void {
    if (this.disposed) {
      return;
    }
    this.lessonHighlightedComponentIds = new Set(componentIds);
    this.lessonHighlightedConnectionIds = new Set(connectionIds);
    this.applySelectionState(useWorkspaceStore.getState().selectedTarget);
  }

  public getRenderStats(): EngineRenderStats {
    return { ...this.latestStats };
  }

  public getStatus(): ViewportStatus {
    return this.status;
  }

  public getQualityTier(): EngineQualityTier {
    return this.qualityTier;
  }

  public getActiveSceneId(): string | null {
    return this.sceneManager.getActiveScene()?.id ?? null;
  }

  public getDrawBreakdown(): Record<string, number> {
    const out: Record<string, number> = {};
    const root = this.sceneManager.getActiveScene()?.root;
    if (!root) return out;
    const visit = (node: THREE.Object3D, owner: string): void => {
      if (!node.visible) return;
      const key =
        typeof node.userData.primitiveId === "string"
          ? `primitive:${node.userData.primitiveId as string}`
          : owner;
      const renderable = node as THREE.Object3D & {
        isMesh?: boolean;
        isLine?: boolean;
        isPoints?: boolean;
      };
      if (renderable.isMesh || renderable.isLine || renderable.isPoints) {
        out[key] = (out[key] ?? 0) + 1;
      }
      for (const child of node.children) visit(child, key);
    };
    for (const child of root.children) visit(child, child.name || "unnamed");
    return out;
  }

  public getTrackedCounts(): ResourceCounts {
    return this.resources.getTrackedCounts();
  }

  public getProjectedAnnotations(): readonly ProjectedAnnotation[] {
    return this.latestAnnotations;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public subscribeStats(listener: StatsListener): () => void {
    this.statsListeners.add(listener);
    listener(this.getRenderStats());
    return () => {
      this.statsListeners.delete(listener);
    };
  }

  public subscribeAnnotations(listener: AnnotationsListener): () => void {
    this.annotationListeners.add(listener);
    listener(this.latestAnnotations);
    return () => {
      this.annotationListeners.delete(listener);
    };
  }

  /**
   * Fully tears down the rAF loop, OrbitControls, active scene, lighting,
   * WebGLRenderer, and all tracked GPU resources.
   */
  public destroy(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.detach();
    this.picker.dispose();
    this.selectionFocus.clear();
    this.simulationOverlay?.dispose();
    this.simulationOverlay = null;
    this.sceneManager.dispose();
    this.lldSceneCache.clear();
    this.cameraManager.dispose();
    this.renderer.dispose();
    this.statusListeners.clear();
    this.statsListeners.clear();
    this.annotationListeners.clear();

    if (typeof window !== "undefined") {
      const win = window as unknown as Record<string, unknown>;
      if (win.__archverseEngine === this.diagnosticsHandle) {
        delete win.__archverseEngine;
      }
      if (win.__archverseViewportDiagnostics === this.viewportDiagnosticsFn) {
        delete win.__archverseViewportDiagnostics;
      }
    }
  }

  private subscribeToWorkspaceStore(): void {
    this.unsubscribeStore?.();

    const initial = useWorkspaceStore.getState();
    const initialScene = resolveNavigationSceneDefinition(
      initial,
      this.lldSceneCache
    );
    if (this.getActiveSceneId() !== initialScene.id) {
      this.loadScene(initialScene);
      this.applyNavigationCamera(initial, true);
    } else if (initial.lldNavigation) {
      this.applyNavigationCamera(initial, true);
    } else if (this.cameraManager.getActivePreset() !== initial.cameraPreset) {
      this.cameraManager.applyPreset(initial.cameraPreset, true);
      this.needsRender = true;
    }
    this.applyGridVisibility(initial.showGrid);
    this.simPlaybackTimeMs = initial.currentTimeMs;
    this.applySimulationAt(initial.currentTimeMs, initial.activeScenario);
    this.applyExplodeState(
      initial.explodeProgress,
      initial.primitiveExplodeOverrides
    );
    this.applyXrayState(initial.xrayMode, initial.scopedXrayPrimitiveId);
    this.applySelectionState(initial.selectedTarget);

    this.unsubscribeStore = useWorkspaceStore.subscribe((state, prevState) => {
      const cameraPresetChanged = state.cameraPreset !== prevState.cameraPreset;
      const focusRequestChanged =
        state.lessonCameraFocusRequest !== prevState.lessonCameraFocusRequest;
      const navigationEntryChanged =
        getNavigationEntryKey(state) !== getNavigationEntryKey(prevState);

      const desiredScene = resolveNavigationSceneDefinition(
        state,
        this.lldSceneCache
      );
      const sceneChanged = this.getActiveSceneId() !== desiredScene.id;
      if (sceneChanged) {
        this.loadScene(desiredScene);
        this.applyNavigationCamera(state, true);
        this.updateProjectedAnnotations(state.showBalloons);
        if (focusRequestChanged) {
          this.handleLessonCameraFocusRequest(
            state.lessonCameraFocusRequest,
            cameraPresetChanged
          );
        }
        return;
      }

      if (navigationEntryChanged) {
        // Structural navigation change that reuses a loaded scene (for example
        // a future same-blueprint bookmark) still restores its stored view.
        this.applyNavigationCamera(state, true);
      }

      if (cameraPresetChanged) {
        this.setCameraPreset(state.cameraPreset);
      }
      if (focusRequestChanged) {
        this.handleLessonCameraFocusRequest(
          state.lessonCameraFocusRequest,
          cameraPresetChanged
        );
      }
      if (state.cameraResetNonce !== prevState.cameraResetNonce) {
        this.resetCamera();
      }
      if (state.showGrid !== prevState.showGrid) {
        this.applyGridVisibility(state.showGrid);
      }
      if (state.showBalloons !== prevState.showBalloons) {
        this.needsRender = true;
        this.updateProjectedAnnotations(state.showBalloons);
      }

      if (
        state.explodeProgress !== prevState.explodeProgress ||
        state.primitiveExplodeOverrides !== prevState.primitiveExplodeOverrides
      ) {
        this.applyExplodeState(
          state.explodeProgress,
          state.primitiveExplodeOverrides
        );
      }

      if (
        state.xrayMode !== prevState.xrayMode ||
        state.scopedXrayPrimitiveId !== prevState.scopedXrayPrimitiveId
      ) {
        this.applyXrayState(state.xrayMode, state.scopedXrayPrimitiveId);
      }

      if (
        state.selectedTarget !== prevState.selectedTarget ||
        state.lldHighlightDependencies !== prevState.lldHighlightDependencies
      ) {
        this.applySelectionState(state.selectedTarget);
      }

      if (this.simSyncingStore) {
        return;
      }

      const timeChanged = state.currentTimeMs !== prevState.currentTimeMs;
      const scenarioChanged = state.activeScenario !== prevState.activeScenario;
      const playingChanged = state.isPlaying !== prevState.isPlaying;
      // Reference-stable in the store: changes only when a learner moves a
      // live control or triggers / clears chaos.
      const interventionsChanged =
        state.labInterventions !== prevState.labInterventions;

      if (playingChanged) {
        this.simPlaybackTimeMs = state.currentTimeMs;
        this.simLastStoreSyncMs =
          typeof performance !== "undefined" ? performance.now() : 0;
        if (state.isPlaying) {
          this.needsRender = true;
        }
        // Start/stop the draw-free clock loop when paused in 2D.
        this.applyLoopState();
      }

      if (timeChanged) {
        this.simPlaybackTimeMs = state.currentTimeMs;
      }

      if (
        timeChanged ||
        scenarioChanged ||
        interventionsChanged ||
        (playingChanged && !state.isPlaying)
      ) {
        const evalTimeMs = state.isPlaying
          ? this.simPlaybackTimeMs
          : state.currentTimeMs;
        this.applySimulationAt(evalTimeMs, state.activeScenario);
        if (interventionsChanged) {
          this.needsRender = true;
        }
      }
    });
  }

  /**
   * Restores the exact camera recorded on the current navigation entry. When an
   * entry has no recorded vantage (fresh descent) it opens on the blueprint's
   * own isometric preset, never on the parent's framing.
   */
  private applyNavigationCamera(
    state: WorkspaceStateSnapshot,
    immediate: boolean
  ): void {
    const navigation = state.lldNavigation;
    if (!navigation) {
      return;
    }
    const current = getLldNavigationCurrent(navigation);
    if (current.cameraVantage) {
      this.cameraManager.flyToVantage(current.cameraVantage, immediate);
    } else if (current.level === "lld") {
      this.cameraManager.applyPreset("isometric", immediate);
    }
    this.updateOutlineScaleForCamera();
    this.needsRender = true;
  }

  /**
   * Projects the real Phase 3 HLD simulation frame onto the active blueprint and
   * applies the resulting stage component/connection activation as highlights.
   */
  private applyLldHighlightsAt(
    timeMs: number,
    scenario: ScenarioPresetId
  ): void {
    const state = useWorkspaceStore.getState();
    const navigation = state.lldNavigation;
    if (!navigation || !isLldNavigationInLld(navigation)) {
      return;
    }
    const current = getLldNavigationCurrent(navigation);
    const blueprint = current.blueprintId
      ? getLldBlueprint(current.blueprintId)
      : undefined;
    if (!blueprint) {
      return;
    }
    const hldNodeId =
      current.hldComponentId ?? blueprint.simulationMapping.hldNodeIds[0];
    if (!hldNodeId) {
      this.setLessonHighlights([], []);
      return;
    }

    // Union of the stage projections over a short deterministic look-back
    // (events in the last ~1.4s of simulated time), so an internal hop stays
    // lit long enough to read instead of flashing for a single 350ms window.
    const componentSet = new Set<string>();
    const connectionSet = new Set<string>();
    for (let step = 0; step <= LLD_FLOW_LOOKBACK_STEPS; step++) {
      const sampleMs = timeMs - step * LLD_FLOW_LOOKBACK_STEP_MS;
      if (sampleMs < 0) break;
      const frame = selectSceneSimulationFrame(
        current.sceneId ?? state.activeSceneId,
        sampleMs,
        scenario,
        state.labInterventions
      );
      const projection = projectLldSimulation({ blueprint, frame, hldNodeId });
      projection.activeComponentIds.forEach((id) => componentSet.add(id));
      projection.activeConnectionIds.forEach((id) => connectionSet.add(id));
    }
    // Keep blueprint order for stable highlight / packet assignment.
    const nextComponents = blueprint.internalComponents
      .map((component) => component.id)
      .filter((id) => componentSet.has(id));
    const nextConnections = blueprint.internalConnections
      .map((connection) => connection.id)
      .filter((id) => connectionSet.has(id));

    if (this.simulationOverlay) {
      const flowChanged = this.simulationOverlay.applyExternalFlows(
        nextConnections.map((connectionId) => ({ connectionId })),
        timeMs
      );
      if (flowChanged) {
        this.needsRender = true;
      }
    }

    const sameComponents =
      nextComponents.length === this.lessonHighlightedComponentIds.size &&
      nextComponents.every((id) => this.lessonHighlightedComponentIds.has(id));
    const sameConnections =
      nextConnections.length === this.lessonHighlightedConnectionIds.size &&
      nextConnections.every((id) => this.lessonHighlightedConnectionIds.has(id));

    if (!sameComponents || !sameConnections) {
      this.setLessonHighlights(nextComponents, nextConnections);
    }
    // Active LLD components drive the pill-badge accent.
    this.refreshActiveBadges();
  }

  private applySimulationAt(
    timeMs: number,
    scenario: ScenarioPresetId
  ): void {
    const activeSceneId = this.getActiveSceneId();
    if (activeSceneId !== null && isLldSceneId(activeSceneId)) {
      this.applyLldHighlightsAt(timeMs, scenario);
      return;
    }
    if (getInteractiveLessonForScene(activeSceneId)) {
      this.applyLessonHighlightsForTime(activeSceneId, timeMs);
    } else if (
      this.lessonHighlightedComponentIds.size > 0 ||
      this.lessonHighlightedConnectionIds.size > 0
    ) {
      this.setLessonHighlights([], []);
    }

    if (!this.simulationOverlay) {
      return;
    }
    const frame = selectSceneSimulationFrame(
      activeSceneId,
      timeMs,
      scenario,
      useWorkspaceStore.getState().labInterventions
    );
    if (this.selectionFocus.isActive()) {
      // Restore original health-indicator materials before simulation updates,
      // then re-apply context dimming so live health transitions stay synced.
      this.selectionFocus.restoreAll();
      const changed = this.simulationOverlay.applySimulationFrame(frame);
      this.applySelectionState(useWorkspaceStore.getState().selectedTarget);
      if (changed) {
        this.needsRender = true;
      }
      this.refreshActiveBadges();
      return;
    }
    if (this.simulationOverlay.applySimulationFrame(frame)) {
      this.needsRender = true;
    }
    this.refreshActiveBadges();
  }

  private applyLessonHighlightsForTime(
    sceneId: string | null | undefined,
    timeMs: number
  ): void {
    const lessonDef = getInteractiveLessonForScene(sceneId);
    if (!lessonDef) {
      return;
    }
    const { step } = resolveActiveChapterAndStep(lessonDef, timeMs);
    const nextComponents = step.highlightComponentIds;
    const nextConnections = step.highlightConnectionIds;

    const sameComponents =
      nextComponents.length === this.lessonHighlightedComponentIds.size &&
      nextComponents.every((id) => this.lessonHighlightedComponentIds.has(id));
    const sameConnections =
      nextConnections.length === this.lessonHighlightedConnectionIds.size &&
      nextConnections.every((id) => this.lessonHighlightedConnectionIds.has(id));

    if (!sameComponents || !sameConnections) {
      this.setLessonHighlights(nextComponents, nextConnections);
    }
  }

  private handleLessonCameraFocusRequest(
    request: LessonCameraFocusRequest | null,
    cameraPresetChanged: boolean
  ): void {
    if (!request) {
      return;
    }
    const immediate = Boolean(request.immediate);
    if (request.mode === "focus-component" && request.targetId) {
      this.focusComponent(request.targetId, immediate);
      return;
    }
    if (request.mode === "focus-connection" && request.targetId) {
      this.focusConnection(request.targetId, immediate);
      return;
    }
    if (!cameraPresetChanged) {
      this.fitOverview(immediate);
    }
  }

  private applyExplodeState(
    explodeProgress: number,
    overrides: Readonly<Record<string, number>>
  ): void {
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene) {
      return;
    }

    const explodeCtrl = activeScene.root.userData.explodeController as
      | ExplodeController
      | undefined;
    if (explodeCtrl) {
      explodeCtrl.setExplodeProgress(explodeProgress);
      for (const [primitiveId, progress] of Object.entries(overrides)) {
        explodeCtrl.setPrimitiveExplodeProgress(primitiveId, progress);
      }
    } else {
      activeScene.setExplodeProgress?.(explodeProgress);
    }

    this.needsRender = true;
  }

  private applyXrayState(
    xrayMode: boolean,
    scopedPrimitiveId: string | null
  ): void {
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene) {
      return;
    }

    // Restore dimmed material overrides before XrayController mutates shell
    // materials, then re-apply selection dimming over the updated X-Ray state.
    this.selectionFocus.restoreAll();
    this.selectionFocus.invalidateCache();

    const enabled = xrayMode || scopedPrimitiveId !== null;
    const xrayCtrl = activeScene.root.userData.xrayController as
      | XrayController
      | undefined;
    if (xrayCtrl) {
      xrayCtrl.setXrayEnabled(enabled, scopedPrimitiveId);
    } else {
      activeScene.setXrayEnabled?.(enabled, scopedPrimitiveId);
    }

    this.applySelectionState(useWorkspaceStore.getState().selectedTarget);
    this.needsRender = true;
  }

  /** Scene presets with the isometric fit redone for the current canvas aspect. */
  private presetsForAspect(instance: BlueprintSceneInstance): CameraPresetMap {
    const spec = instance.root.userData.isometricFit;
    if (!isIsometricFitSpec(spec) || this.currentDims.width <= 0) {
      return instance.cameraPresets;
    }
    return {
      ...instance.cameraPresets,
      isometric: refitIsometricForAspect(spec, this.getViewportAspect()),
    };
  }

  private getViewportAspect(): number {
    if (this.currentDims.width > 0 && this.currentDims.height > 0) {
      return this.currentDims.width / this.currentDims.height;
    }
    const camAspect = this.cameraManager.getCamera().aspect;
    return Number.isFinite(camAspect) && camAspect > 0 ? camAspect : 1;
  }

  private flyToFramedBounds(
    box: THREE.Box3,
    options: {
      readonly minRadius: number;
      readonly paddingScale: number;
      readonly minDistance: number;
      readonly maxDistance: number;
      readonly offsetDirection: THREE.Vector3;
      readonly baseFov: number;
      readonly immediate: boolean;
    }
  ): void {
    const center = new THREE.Vector3();
    box.getCenter(center);

    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);

    const radius = Math.max(sphere.radius, options.minRadius);
    const distance = computeFocusDistance(
      radius,
      options.baseFov,
      this.getViewportAspect(),
      options.paddingScale,
      options.minDistance,
      options.maxDistance
    );

    const direction = options.offsetDirection.clone().normalize();
    const position = center.clone().addScaledVector(direction, distance);

    this.cameraManager.flyToVantage(
      {
        position: [position.x, position.y, position.z],
        target: [center.x, center.y, center.z],
        fov: options.baseFov,
      },
      options.immediate
    );
    this.needsRender = true;
  }

  private applySelectionState(target: SelectionTarget): void {
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene) {
      return;
    }

    this.selectionFocus.restoreAll();

    const storeState = useWorkspaceStore.getState();
    const activeLldBlueprintId = getActiveLldBlueprintId(storeState);
    const depComponentIds = new Set<string>();
    const depConnectionIds = new Set<string>();

    if (
      activeLldBlueprintId &&
      storeState.lldHighlightDependencies &&
      target?.kind === "primitive"
    ) {
      for (const connectedId of getLldConnectedComponentIds(
        activeLldBlueprintId,
        target.id
      )) {
        depComponentIds.add(connectedId);
      }
      for (const conn of getLldConnectionsForComponent(
        activeLldBlueprintId,
        target.id
      )) {
        depConnectionIds.add(conn.id);
      }
      for (const dep of getLldDependenciesForComponent(
        activeLldBlueprintId,
        target.id
      )) {
        depComponentIds.add(dep.fromComponentId);
        depComponentIds.add(dep.toComponentId);
      }
    }

    const focusedPrimitiveIds = new Set<string>();
    const focusedConnectionIds = new Set<string>();

    if (target?.kind === "primitive") {
      const hasMatchingPrimitive = (activeScene.primitives ?? []).some(
        (p) => p.id === target.id
      );
      if (hasMatchingPrimitive) {
        focusedPrimitiveIds.add(target.id);
        for (const conn of activeScene.connections ?? []) {
          const { sourcePrimitiveId, targetPrimitiveId } = conn.definition;
          if (
            sourcePrimitiveId === target.id ||
            targetPrimitiveId === target.id
          ) {
            focusedConnectionIds.add(conn.id);
            focusedPrimitiveIds.add(sourcePrimitiveId);
            focusedPrimitiveIds.add(targetPrimitiveId);
          }
        }
        for (const depId of depComponentIds) {
          focusedPrimitiveIds.add(depId);
        }
        for (const depConnId of depConnectionIds) {
          focusedConnectionIds.add(depConnId);
        }
      }
    } else if (target?.kind === "connection") {
      const matchingConn = (activeScene.connections ?? []).find(
        (c) => c.id === target.id
      );
      if (matchingConn) {
        focusedConnectionIds.add(matchingConn.id);
        focusedPrimitiveIds.add(matchingConn.definition.sourcePrimitiveId);
        focusedPrimitiveIds.add(matchingConn.definition.targetPrimitiveId);
      }
    }

    if (activeScene.primitives) {
      for (const primitive of activeScene.primitives) {
        const isUserSelected =
          target?.kind === "primitive" && target.id === primitive.id;
        const isLessonHighlighted =
          this.lessonHighlightedComponentIds.has(primitive.id) ||
          (primitive.simulationNodeId !== undefined &&
            this.lessonHighlightedComponentIds.has(primitive.simulationNodeId));
        const isDependencyHighlighted = depComponentIds.has(primitive.id);
        primitive.setSelected?.(
          isUserSelected || isLessonHighlighted || isDependencyHighlighted
        );
      }
    }

    if (activeScene.connections) {
      for (const connection of activeScene.connections) {
        const isUserSelected =
          target?.kind === "connection" && target.id === connection.id;
        const isLessonHighlighted =
          this.lessonHighlightedConnectionIds.has(connection.id) ||
          (connection.definition.simulationConnectionId !== undefined &&
            this.lessonHighlightedConnectionIds.has(
              connection.definition.simulationConnectionId
            ));
        const isDependencyHighlighted = depConnectionIds.has(connection.id);
        connection.setSelected?.(
          isUserSelected || isLessonHighlighted || isDependencyHighlighted
        );
      }
    }

    if (target !== null && (focusedPrimitiveIds.size > 0 || focusedConnectionIds.size > 0)) {
      this.selectionFocus.apply(
        activeScene,
        focusedPrimitiveIds,
        focusedConnectionIds,
        target.kind === "primitive"
      );
    }

    this.needsRender = true;
  }

  private applyGridVisibility(visible: boolean): void {
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene) {
      return;
    }

    const gridObject =
      activeScene.root.getObjectByName("drafting-grid-lines") ??
      activeScene.root.getObjectByName("drafting-grid");

    if (gridObject && gridObject.visible !== visible) {
      gridObject.visible = visible;
      this.needsRender = true;
    }
  }

  private updateOutlineScaleForCamera(): void {
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene || this.currentDims.height <= 0) {
      return;
    }

    const outlineMat = activeScene.root.userData.outlineMaterial;
    if (outlineMat instanceof THREE.ShaderMaterial) {
      const strokePx =
        typeof activeScene.root.userData.outlineStrokePx === "number"
          ? activeScene.root.userData.outlineStrokePx
          : 1.35;
      updateOutlinePixelScale(
        outlineMat,
        this.cameraManager.getCamera().fov,
        this.currentDims.height,
        strokePx
      );
    }
  }

  private stepFrame(): void {
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    const rawDtSec =
      this.lastFrameMs > 0 ? (now - this.lastFrameMs) / 1000 : 1 / 60;
    this.lastFrameMs = now;

    const dtSec = Math.min(Math.max(rawDtSec, 0), MAX_FRAME_DT_SEC);
    this.advancePlaybackClock(now, dtSec, true);

    const cameraMoved = this.cameraManager.update(dtSec);
    const shouldRender = this.needsRender || cameraMoved;

    if (
      shouldRender &&
      this.currentDims.width > 0 &&
      this.currentDims.height > 0
    ) {
      this.needsRender = false;
      this.updateOutlineScaleForCamera();
      this.syncConnectionFlowStates();

      const renderStart =
        typeof performance !== "undefined" ? performance.now() : now;
      this.renderer.render(
        this.sceneManager.getThreeScene(),
        this.cameraManager.getCamera()
      );
      const renderEnd =
        typeof performance !== "undefined" ? performance.now() : now;

      this.lastFrameTimeMs = Number(
        Math.max(0.01, renderEnd - renderStart).toFixed(2)
      );

      if (rawDtSec > 0.001 && rawDtSec < 0.25) {
        const instantFps = Math.min(144, 1 / rawDtSec);
        this.smoothedFps =
          this.smoothedFps > 0
            ? this.smoothedFps * 0.8 + instantFps * 0.2
            : instantFps;
      }

      this.latestStats = this.renderer.getStats(
        this.lastFrameTimeMs,
        Math.round(this.smoothedFps)
      );

      this.updateProjectedAnnotations(useWorkspaceStore.getState().showBalloons);

      if (
        this.lastStatsEmitMs === 0 ||
        now - this.lastStatsEmitMs >= STATS_THROTTLE_MS
      ) {
        this.lastStatsEmitMs = now;
        this.emitStats();
      }
    }
  }

  /**
   * Advances the playback clock by one (clamped) frame delta and throttles
   * syncing it into the store. `applyVisuals` is false for the draw-free 2D
   * clock loop: the 3D overlay is re-synced from the store time on resume.
   */
  private advancePlaybackClock(
    now: number,
    dtSec: number,
    applyVisuals: boolean
  ): void {
    const storeState = useWorkspaceStore.getState();
    if (!storeState.isPlaying) {
      return;
    }
    const scaledDeltaMs = dtSec * 1000 * storeState.playbackSpeed;
    this.simPlaybackTimeMs = Math.min(
      storeState.durationMs,
      this.simPlaybackTimeMs + scaledDeltaMs
    );

    const reachedEnd = this.simPlaybackTimeMs >= storeState.durationMs;
    const evalTimeMs = Math.round(this.simPlaybackTimeMs);

    if (
      reachedEnd ||
      this.simLastStoreSyncMs === 0 ||
      now - this.simLastStoreSyncMs >= SIM_STORE_SYNC_MS
    ) {
      this.simLastStoreSyncMs = now;
      this.simSyncingStore = true;
      try {
        storeState.syncPlaybackTime(evalTimeMs);
      } finally {
        this.simSyncingStore = false;
      }
    }

    if (applyVisuals) {
      this.applySimulationAt(evalTimeMs, storeState.activeScenario);
    }
  }

  private applyShadowPlaneVisibility(enabled: boolean): void {
    const activeScene = this.sceneManager.getActiveScene();
    if (!activeScene) {
      return;
    }
    const shadowPlane = activeScene.root.getObjectByName(
      "ground-shadow-catcher"
    );
    if (shadowPlane) {
      shadowPlane.visible = enabled;
      shadowPlane.receiveShadow = enabled;
    }
  }

  private updateProjectedAnnotations(showBalloons: boolean): void {
    const activeScene = this.sceneManager.getActiveScene();
    if (
      !showBalloons ||
      !activeScene ||
      activeScene.annotations.length === 0 ||
      this.currentDims.width <= 0 ||
      this.currentDims.height <= 0
    ) {
      if (this.latestAnnotations.length > 0) {
        this.latestAnnotations = [];
        this.emitAnnotations();
      }
      return;
    }

    const isCompactWidth = this.currentDims.width < 700;
    const isCompactHeight = this.currentDims.height < 520;

    this.latestAnnotations = layoutNodeBadges(
      activeScene.annotations,
      this.cameraManager.getCamera(),
      this.currentDims.width,
      this.currentDims.height,
      {
        marginX: isCompactWidth ? 16 : 28,
        marginTop: isCompactHeight ? 52 : 64,
        marginBottom: isCompactHeight ? 46 : 54,
        activeIds: this.activeAnnotationIds,
        reservedRects: canvasMetricsReservedRects(this.currentDims.width),
      }
    );
    this.emitAnnotations();
  }

  /**
   * Recomputes which annotation badges sit on an active request hop. Only
   * re-emits when the set changes, so playback does not re-render React on
   * every frame.
   */
  private refreshActiveBadges(): void {
    const activeScene = this.sceneManager.getActiveScene();
    // In guided lessons the current step's focused components define "where
    // the request is" (one clear accent); otherwise fall back to the hops that
    // are carrying packets right now.
    const endpoints: Array<readonly [number, number, number]> = [];
    if (activeScene?.primitives && this.lessonHighlightedComponentIds.size > 0) {
      for (const primitive of activeScene.primitives) {
        if (this.lessonHighlightedComponentIds.has(primitive.id)) {
          const p = primitive.root.position;
          endpoints.push([p.x, p.y, p.z]);
        }
      }
    }
    if (endpoints.length === 0) {
      endpoints.push(...(this.simulationOverlay?.getActiveFlowEndpoints() ?? []));
    }
    const next = new Set<string>();
    if (activeScene && endpoints.length > 0) {
      const radiusSq = ACTIVE_BADGE_RADIUS * ACTIVE_BADGE_RADIUS;
      for (const anchor of activeScene.annotations) {
        const [ax, , az] = anchor.worldPosition;
        for (const [ex, , ez] of endpoints) {
          const dx = ax - ex;
          const dz = az - ez;
          if (dx * dx + dz * dz <= radiusSq) {
            next.add(anchor.id);
            break;
          }
        }
      }
    }
    if (
      next.size === this.activeAnnotationIds.size &&
      [...next].every((id) => this.activeAnnotationIds.has(id))
    ) {
      return;
    }
    this.activeAnnotationIds = next;
    if (this.latestAnnotations.length > 0) {
      this.latestAnnotations = this.latestAnnotations.map((annotation) => ({
        ...annotation,
        active: next.has(annotation.id),
      }));
      this.emitAnnotations();
    }
  }

  private startLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== "function") {
      return;
    }
    this.scheduleNextFrame();
  }

  private scheduleNextFrame(): void {
    if (
      this.disposed ||
      this.status !== "ready" ||
      this.isDrawPaused() ||
      this.rafId !== null ||
      typeof requestAnimationFrame !== "function"
    ) {
      return;
    }
    this.rafId = requestAnimationFrame(this.handleRafTick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private scheduleClockTick(): void {
    if (
      this.disposed ||
      this.clockRafId !== null ||
      typeof requestAnimationFrame !== "function"
    ) {
      return;
    }
    this.clockRafId = requestAnimationFrame(this.handleClockTick);
  }

  private stopClockLoop(): void {
    if (this.clockRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.clockRafId);
    }
    this.clockRafId = null;
  }

  private handleContextLost(): void {
    this.stopLoop();
    this.setStatus("context-lost");
  }

  private handleContextRestored(): void {
    this.lightingRig.setQualityTier(this.qualityTier);
    this.needsRender = true;
    this.setStatus("ready");
    this.lastFrameMs =
      typeof performance !== "undefined" ? performance.now() : 0;
    this.applyLoopState();
  }

  private setStatus(nextStatus: ViewportStatus): void {
    if (this.status === nextStatus) {
      return;
    }
    this.status = nextStatus;
    for (const listener of this.statusListeners) {
      listener(nextStatus);
    }
  }

  private emitStats(): void {
    const snapshot = this.getRenderStats();
    for (const listener of this.statsListeners) {
      listener(snapshot);
    }
  }

  private emitAnnotations(): void {
    for (const listener of this.annotationListeners) {
      listener(this.latestAnnotations);
    }
  }

  private readonly viewportDiagnosticsFn = (): ArchVerseViewportDiagnostics =>
    this.getViewportDiagnostics();

  private publishDiagnostics(): void {
    if (typeof window !== "undefined") {
      const win = window as unknown as Record<string, unknown>;
      win.__archverseEngine = this.diagnosticsHandle;
      win.__archverseViewportDiagnostics = this.viewportDiagnosticsFn;
    }
  }
}
