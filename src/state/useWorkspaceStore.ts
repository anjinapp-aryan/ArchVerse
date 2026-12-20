import { create } from "zustand";
import {
  type CameraPreset,
  type LearningDomainId,
  type ScenarioPresetId,
  SHELL_BLUEPRINT_PLACEHOLDER,
  type ViewMode,
} from "@/engines/content/shellSchema";

import {
  type ViewportStatus,
} from "@/engine/core/engineTypes";
import type {
  ConnectionRoutingStyle,
  PortDirection,
  PortType,
  PrimitiveCategory,
  PrimitiveInternalPart,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import {
  type LearningDepth,
  type LessonCameraCue,
  type LessonDefinition,
  type LessonMode,
  REQUEST_JOURNEY_LESSON,
  getAdjacentSteps,
  getFailureScenarioById,
  resolveActiveChapterAndStep,
} from "@/engine/lessons";
import {
  getDynamicBundleBySceneId,
  listDynamicBundles,
} from "@/engine/factory/runtimeRegistry";
import {
  selectSimulationFrame,
  sharedSimulationEngine,
} from "@/engine/simulation/simulationRuntime";
import {
  type ChaosEvent,
  type LabInterventionSet,
  type ParameterOverride,
  EMPTY_LAB_INTERVENTIONS,
} from "@/engine/simulation/labInterventions";
import type {
  LessonChaosTrigger,
  LessonLiveControl,
} from "@/engine/lessons/lessonTypes";
import {
  type LldBreadcrumb,
  type LldNavigationState,
  getLldNavigationBreadcrumbs,
  getLldNavigationCurrent,
  isLldNavigationInLld,
} from "@/engine/lld/lldNavigation";
import type {
  LLDNavigationCameraVantage,
  LLDNavigationSelectedTarget,
} from "@/engine/lld/lldTypes";
import {
  createLldNavigationState,
  enterLldBlueprint,
  enterNestedLldBlueprint,
  focusLldTarget,
  navigateBack,
  navigateToBreadcrumb,
  navigateToHld,
  recordLldCameraVantage as recordLldCameraVantageState,
  recordLldCameraVantageForEntry,
  syncLldNavigationLessonTime,
} from "@/engine/lld/lldNavigation";
import {
  LLD_BLUEPRINT_CATALOGUE,
  getLldBlueprint,
  getLldInternalComponent,
  resolveLldBlueprintForHldComponent,
} from "@/engine/lld/lldCatalog";

export { selectSimulationFrame, sharedSimulationEngine };

export type PlaybackSpeed = 0.5 | 1 | 2;
export type ViewportMode = "3d" | "2d";

export const VIEWPORT_MODE_STORAGE_KEY = "archverse.viewportMode";

function readStoredViewportMode(): ViewportMode | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(VIEWPORT_MODE_STORAGE_KEY);
    return value === "2d" || value === "3d" ? value : null;
  } catch {
    return null;
  }
}

function writeStoredViewportMode(mode: ViewportMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIEWPORT_MODE_STORAGE_KEY, mode);
  } catch {
    // Storage unavailable (private mode / quota): keep in-memory value only.
  }
}

/** Builds the engine intervention set from store-level lab state (stable order). */
export function buildLabInterventions(
  overrides: Readonly<Record<string, ParameterOverride>>,
  chaosEvents: readonly ChaosEvent[]
): LabInterventionSet {
  const keys = Object.keys(overrides).sort();
  if (keys.length === 0 && chaosEvents.length === 0) {
    return EMPTY_LAB_INTERVENTIONS;
  }
  return {
    overrides: keys
      .map((key) => overrides[key])
      .filter((o): o is ParameterOverride => o !== undefined),
    chaosEvents,
  };
}

const EMPTY_LAB_STATE = {
  activeOverrides: {} as Record<string, ParameterOverride>,
  activeChaosEvents: [] as readonly ChaosEvent[],
  labInterventions: EMPTY_LAB_INTERVENTIONS,
  highlightedControlId: null as string | null,
};
export type MobilePanelTab = "explanation" | "telemetry" | "inspection";

export type SceneId =
  | "demo-server-rack"
  | "demo-distributed-web-platform"
  | "lesson-request-journey"
  | (string & {});

export function isInteractiveLessonSceneId(sceneId: string): boolean {
  return (
    sceneId === "lesson-request-journey" ||
    Boolean(getDynamicBundleBySceneId(sceneId))
  );
}

export function getActiveLessonDefinition(sceneId: string): LessonDefinition {
  return (
    getDynamicBundleBySceneId(sceneId)?.lessonDefinition ??
    REQUEST_JOURNEY_LESSON
  );
}

export interface LessonCameraFocusRequest {
  readonly nonce: number;
  readonly mode: "overview" | "focus-component" | "focus-connection";
  readonly targetId?: string;
  readonly immediate?: boolean;
}

export interface KnowledgeCheckAnswerRecord {
  readonly selectedOptionId: string;
  readonly isCorrect: boolean;
}

export interface LldUnavailableState {
  readonly hldComponentId: string;
  readonly primitiveType?: string;
  readonly message: string;
}

export const SCENE_OPTIONS: ReadonlyArray<{
  readonly id: SceneId;
  readonly label: string;
}> = [
  { id: "demo-server-rack", label: "01 · Server Rack Demo" },
  {
    id: "demo-distributed-web-platform",
    label: "02 · Distributed Web Platform",
  },
  {
    id: "lesson-request-journey",
    label: "03 · Lesson 01: Request Journey",
  },
];

export interface InspectedPortMeta {
  readonly id: string;
  readonly label?: string;
  readonly portType: PortType;
  readonly direction: PortDirection;
  readonly capacity: number;
}

export interface InspectedInternalPartMeta {
  readonly partId: string;
  readonly label: string;
  readonly role: PrimitiveInternalPart["role"];
}

export interface InspectedPrimitiveMeta {
  readonly id: string;
  readonly type: PrimitiveType;
  readonly category: PrimitiveCategory;
  readonly displayName: string;
  readonly simulationNodeId?: string;
  readonly architecturalPurpose: string;
  readonly domainTags: readonly string[];
  readonly scalingNotes?: string;
  readonly internalSummary?: string;
  readonly hasInternalAssembly: boolean;
  readonly ports: readonly InspectedPortMeta[];
  readonly internalParts: readonly InspectedInternalPartMeta[];
}

export interface InspectedConnectionMeta {
  readonly id: string;
  readonly label?: string;
  readonly sourcePrimitiveId: string;
  readonly sourcePortId: string;
  readonly targetPrimitiveId: string;
  readonly targetPortId: string;
  readonly portType: PortType;
  readonly routingStyle: ConnectionRoutingStyle;
  readonly simulationConnectionId?: string;
}

export interface SceneInspectionCatalog {
  readonly sceneId: string;
  readonly title: string;
  readonly primitives: readonly InspectedPrimitiveMeta[];
  readonly connections: readonly InspectedConnectionMeta[];
}

export interface FailurePreviousContext {
  readonly activeSceneId: SceneId;
  readonly activeDomain: LearningDomainId;
  readonly durationMs: number;
  readonly currentTimeMs: number;
  readonly isPlaying: boolean;
  readonly activeScenario: ScenarioPresetId;
  readonly viewMode: ViewMode;
  readonly selectedTarget: SelectionTarget;
  readonly lessonMode: LessonMode;
  readonly cameraPreset: CameraPreset;
  readonly viewportMode: ViewportMode;
  readonly explodedView: boolean;
  readonly explodeProgress: number;
  readonly xrayMode: boolean;
  readonly scopedXrayPrimitiveId: string | null;
  readonly primitiveExplodeOverrides: Record<string, number>;
  readonly lldNavigation: LldNavigationState | null;
  readonly lldUnavailable: LldUnavailableState | null;
  readonly lldHighlightDependencies: boolean;
  readonly activeOverrides: Record<string, ParameterOverride>;
  readonly activeChaosEvents: readonly ChaosEvent[];
  readonly highlightedControlId: string | null;
  readonly activeCurriculumLessonId: string;
  readonly mobilePanelTab: MobilePanelTab;
  readonly showRequestTrace: boolean;
  readonly wasInLld: boolean;
  readonly lldBlueprintId: string | null;
  readonly externalReturnHref: string | null;
}

export type SelectionTarget =
  | { kind: "primitive"; id: string; internalPartId?: string }
  | { kind: "connection"; id: string }
  | null;

export interface WorkspaceShellState {
  activeSceneId: SceneId;
  activeDomain: LearningDomainId;
  viewMode: ViewMode;
  viewportStatus: ViewportStatus;
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  playbackSpeed: PlaybackSpeed;
  cameraPreset: CameraPreset;
  cameraResetNonce: number;
  explodedView: boolean;
  explodeProgress: number;
  xrayMode: boolean;
  scopedXrayPrimitiveId: string | null;
  primitiveExplodeOverrides: Record<string, number>;
  selectedTarget: SelectionTarget;
  inspectionCatalog: SceneInspectionCatalog | null;
  showGrid: boolean;
  showBalloons: boolean;
  activeScenario: ScenarioPresetId;
  isSideRailOpen: boolean;
  mobilePanelTab: MobilePanelTab;

  // Phase 5 Lesson Player state
  lessonMode: LessonMode;
  visitedStepIds: string[];
  completedChapterIds: string[];
  knowledgeCheckAnswers: Record<string, KnowledgeCheckAnswerRecord>;
  showLessonDetails: boolean;
  lessonCameraFocusRequest: LessonCameraFocusRequest | null;

  // Phase 6 LLD Navigation state
  lldNavigation: LldNavigationState | null;
  lldUnavailable: LldUnavailableState | null;
  lldHighlightDependencies: boolean;
  lldKnowledgeCheckAnswers: Record<
    string,
    { readonly selectedOptionId: string; readonly isCorrect: boolean }
  >;

  // Phase 7 Curriculum Sync state
  activeCurriculumLessonId: string;

  // Phase 11 Lab state
  viewportMode: ViewportMode;
  /** Slider overrides keyed by LessonLiveControl id. */
  activeOverrides: Record<string, ParameterOverride>;
  activeChaosEvents: readonly ChaosEvent[];
  /** Derived engine input; reference-stable between lab changes. */
  labInterventions: LabInterventionSet;
  highlightedControlId: string | null;

  setActiveSceneId: (id: SceneId) => void;
  setActiveDomain: (domain: LearningDomainId) => void;
  setViewMode: (mode: ViewMode) => void;
  setViewportStatus: (status: ViewportStatus) => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  advancePlayback: (deltaMs: number) => void;
  syncPlaybackTime: (nextTimeMs: number) => void;
  scrubTo: (timeMs: number) => void;
  stepForward: (deltaMs?: number) => void;
  stepBackward: (deltaMs?: number) => void;
  resetTimeline: () => void;
  setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  requestCameraReset: () => void;
  toggleExplodedView: () => void;
  setExplodeProgress: (progress: number) => void;
  setPrimitiveExplodeProgress: (primitiveId: string, progress: number) => void;
  toggleXrayMode: () => void;
  setScopedXrayPrimitiveId: (id: string | null) => void;
  setSelectedTarget: (target: SelectionTarget) => void;
  setInspectionCatalog: (catalog: SceneInspectionCatalog | null) => void;
  toggleGrid: () => void;
  toggleBalloons: () => void;
  setActiveScenario: (scenario: ScenarioPresetId) => void;
  toggleSideRail: () => void;
  setMobilePanelTab: (tab: MobilePanelTab) => void;

  // Phase 5 Lesson Player actions
  startRequestJourneyLesson: () => void;
  startDynamicLesson: (
    lesson: LessonDefinition,
    sceneId: string,
    curriculumLessonId?: string
  ) => void;
  setLessonMode: (mode: LessonMode) => void;
  jumpToLessonTime: (
    timeMs: number,
    options?: {
      stepId?: string;
      chapterId?: string;
      cameraCue?: LessonCameraCue;
      keepGuided?: boolean;
    }
  ) => void;
  nextLessonStep: () => void;
  prevLessonStep: () => void;
  restartLesson: () => void;
  answerKnowledgeCheck: (chapterId: string, optionId: string) => void;
  toggleLessonDetails: () => void;
  requestCameraFocus: (
    mode: LessonCameraFocusRequest["mode"],
    targetId?: string,
    immediate?: boolean
  ) => void;
  returnToGuidedMode: () => void;

  // Phase 6 LLD Navigation actions
  startLldNavigationForLesson: () => void;
  enterLldForHldComponent: (
    hldComponentId: string,
    primitiveType?: string
  ) => boolean;
  enterLldForSelectedComponent: () => boolean;
  enterNestedLld: (componentId: string) => boolean;
  navigateLldBack: () => void;
  returnToLldHld: () => void;
  navigateLldBreadcrumb: (index: number) => void;
  selectLldTarget: (target: LLDNavigationSelectedTarget) => void;
  toggleLldHighlightDependencies: () => void;
  recordLldCameraVantage: (
    vantage: LLDNavigationCameraVantage,
    entryIndex?: number
  ) => void;
  dismissLldUnavailable: () => void;
  answerLldKnowledgeCheck: (
    blueprintId: string,
    quizId: string,
    optionId: string
  ) => void;

  // Phase 11 Lab actions
  setViewportMode: (mode: ViewportMode) => void;
  toggleViewportMode: () => void;
  /** Reads the persisted viewport mode (call once on the client after mount). */
  hydrateViewportMode: () => void;
  setLiveControlValue: (control: LessonLiveControl, value: number | null) => void;
  triggerChaos: (trigger: LessonChaosTrigger) => void;
  resetLab: () => void;
  setHighlightedControlId: (controlId: string | null) => void;

  // Phase 17 Learning Experience state (preserves selection & progress on level switch)
  learningDepth: LearningDepth;
  activeFailureScenarioId: string | null;
  failurePreviousContext: FailurePreviousContext | null;
  externalReturnHref: string | null;
  showRequestTrace: boolean;

  setLearningDepth: (depth: LearningDepth) => void;
  setShowRequestTrace: (open: boolean) => void;
  setExternalReturnHref: (href: string | null) => void;
  runFailureScenario: (scenarioId: string) => void;
  clearFailureScenario: () => void;
  returnFromFailureScenario: () => void;

  // Phase 7 Curriculum Sync actions
  setActiveCurriculumLessonId: (lessonId: string) => void;
  enterLldByBlueprintId: (blueprintId: string) => boolean;
  hydrateLessonProgressSnapshot: (snapshot: {
    readonly visitedStepIds?: readonly string[];
    readonly completedChapterIds?: readonly string[];
    readonly knowledgeCheckAnswers?: Readonly<
      Record<string, KnowledgeCheckAnswerRecord>
    >;
    readonly lldKnowledgeCheckAnswers?: Readonly<
      Record<string, KnowledgeCheckAnswerRecord>
    >;
    readonly resumeTimeMs?: number;
  }) => void;
}

const DEFAULT_STEP_MS = 1_000;
const INITIAL_LESSON_STEP_ID =
  REQUEST_JOURNEY_LESSON.chapters[0]?.steps[0]?.id ?? "step-01-http-intent";

let nextCameraFocusNonce = 0;

function createCameraFocusRequest(
  mode: LessonCameraFocusRequest["mode"],
  targetId?: string,
  immediate?: boolean
): LessonCameraFocusRequest {
  nextCameraFocusNonce += 1;
  return {
    nonce: nextCameraFocusNonce,
    mode,
    targetId,
    immediate,
  };
}

const LLD_LESSON_SCENE_ID = "lesson-request-journey";
const LLD_LESSON_HLD_TITLE = "How a Request Travels";

function getHldSceneTitle(sceneId: SceneId): string {
  if (sceneId === LLD_LESSON_SCENE_ID) {
    return LLD_LESSON_HLD_TITLE;
  }
  if (sceneId === "demo-distributed-web-platform") {
    return "Distributed Web Platform";
  }
  if (isInteractiveLessonSceneId(sceneId)) {
    return getActiveLessonDefinition(sceneId).title;
  }
  return "HLD System Overview";
}

/** Creates an authoritative HLD root for HLD -> LLD drill-down navigation. */
function createHldLldNavigation(
  sceneId: SceneId,
  lessonTimeMs: number
): LldNavigationState {
  const normalizedTime = Number.isFinite(lessonTimeMs)
    ? Math.max(0, Math.round(lessonTimeMs))
    : 0;
  return createLldNavigationState({
    hldSceneId: sceneId,
    hldTitle: getHldSceneTitle(sceneId),
    lessonTimeMs: normalizedTime,
  });
}

/** Creates the authoritative HLD root for the Phase 5 Request Journey lesson. */
function createLessonLldNavigation(
  lessonTimeMs: number
): LldNavigationState {
  return createHldLldNavigation(LLD_LESSON_SCENE_ID, lessonTimeMs);
}

/**
 * Keeps every navigation level aligned with the authoritative lesson clock.
 * Returns the original object when nothing changed to avoid extra rerenders.
 */
function syncLldLessonTime(
  navigation: LldNavigationState | null,
  timeMs: number
): LldNavigationState | null {
  if (!navigation) {
    return null;
  }
  const normalized = Number.isFinite(timeMs)
    ? Math.max(0, Math.round(timeMs))
    : 0;
  const alreadySynced = navigation.entries.every(
    (entry) => entry.lessonTimeMs === normalized
  );
  return alreadySynced
    ? navigation
    : syncLldNavigationLessonTime(navigation, normalized);
}

/** Returns only the navigation patch for a timeline change in lesson mode. */
function withSyncedLldTime(
  state: WorkspaceShellState,
  timeMs: number
): Partial<WorkspaceShellState> {
  if (!isInteractiveLessonSceneId(state.activeSceneId)) {
    return {};
  }
  const nextNavigation = syncLldLessonTime(state.lldNavigation, timeMs);
  if (!nextNavigation || nextNavigation === state.lldNavigation) {
    return {};
  }
  return { lldNavigation: nextNavigation };
}

function isSameCameraVantage(
  a: LLDNavigationCameraVantage | undefined,
  b: LLDNavigationCameraVantage
): boolean {
  if (!a) {
    return false;
  }
  const sameTriple = (
    left: readonly [number, number, number],
    right: readonly [number, number, number]
  ) =>
    left.length === right.length &&
    left[0] === right[0] &&
    left[1] === right[1] &&
    left[2] === right[2];
  return (
    sameTriple(a.position, b.position) &&
    sameTriple(a.target, b.target) &&
    a.fov === b.fov
  );
}

function clampTime(valueMs: number, durationMs: number): number {
  if (!Number.isFinite(valueMs)) return 0;
  return Math.min(Math.max(0, Math.round(valueMs)), durationMs);
}

function clampProgress01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** Reads the live viewport camera so entering LLD can restore the HLD view. */
function readViewportCameraVantage(): LLDNavigationCameraVantage | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  const engine = (
    window as unknown as {
      __archverseEngine?: {
        getCameraVantage?: () => LLDNavigationCameraVantage | null;
      };
    }
  ).__archverseEngine;
  const vantage = engine?.getCameraVantage?.();
  if (!vantage) {
    return undefined;
  }
  return {
    position: [
      vantage.position[0],
      vantage.position[1],
      vantage.position[2],
    ],
    target: [vantage.target[0], vantage.target[1], vantage.target[2]],
    ...(typeof vantage.fov === "number" ? { fov: vantage.fov } : {}),
  };
}

function getPrimitiveTypeForSelection(
  state: WorkspaceShellState,
  primitiveId: string
): string | undefined {
  return state.inspectionCatalog?.primitives.find(
    (primitive) => primitive.id === primitiveId
  )?.type;
}

function isLldActiveInState(state: WorkspaceShellState): boolean {
  return state.lldNavigation !== null && isLldNavigationInLld(state.lldNavigation);
}

/** True when the workspace is currently showing an LLD blueprint. */
export function selectIsLldActive(state: WorkspaceShellState): boolean {
  return isLldActiveInState(state);
}

/** Active LLD blueprint resolved from the navigation stack, or `undefined`. */
export function selectActiveLldBlueprint(
  state: WorkspaceShellState
): ReturnType<typeof getLldBlueprint> {
  const navigation = state.lldNavigation;
  if (!navigation) {
    return undefined;
  }
  const current = getLldNavigationCurrent(navigation);
  return current.blueprintId ? getLldBlueprint(current.blueprintId) : undefined;
}

/** Applies the selection/view-mode implied by the current navigation entry. */
function applyLldEntryState(
  navigation: LldNavigationState,
  state: WorkspaceShellState
): Partial<WorkspaceShellState> {
  const current = getLldNavigationCurrent(navigation);
  return {
    lldNavigation: syncLldLessonTime(navigation, state.currentTimeMs),
    lldUnavailable: null,
    lldHighlightDependencies: false,
    scopedXrayPrimitiveId: null,
    primitiveExplodeOverrides: {},
    viewMode: current.level === "lld" ? "lld" : "hld",
    selectedTarget: current.selectedTarget ?? null,
  };
}

/** Breadcrumb trail for the current LLD navigation stack (empty when inactive). */
export function selectLldBreadcrumbs(
  state: WorkspaceShellState
): readonly LldBreadcrumb[] {
  return state.lldNavigation
    ? getLldNavigationBreadcrumbs(state.lldNavigation)
    : [];
}

function appendVisitedStep(
  visitedStepIds: readonly string[],
  stepId: string
): string[] {
  if (visitedStepIds.includes(stepId)) {
    return visitedStepIds as string[];
  }
  return [...visitedStepIds, stepId];
}

function computeCompletedChapterIds(
  visitedStepIds: readonly string[],
  knowledgeCheckAnswers: Readonly<Record<string, KnowledgeCheckAnswerRecord>>,
  lesson: LessonDefinition = REQUEST_JOURNEY_LESSON
): string[] {
  const visitedSet = new Set(visitedStepIds);
  const completed: string[] = [];

  for (const chapter of lesson.chapters) {
    const allRequiredVisited = chapter.completionCondition.requiredStepIds.every(
      (stepId) => visitedSet.has(stepId)
    );
    const quiz = chapter.knowledgeCheck;
    const quizAnswer = quiz
      ? knowledgeCheckAnswers[chapter.id] ?? knowledgeCheckAnswers[quiz.id]
      : undefined;
    const quizPassed = Boolean(quizAnswer?.isCorrect);

    if (chapter.completionCondition.requiresKnowledgeCheck && !quizPassed) {
      continue;
    }

    if (chapter.completionCondition.kind === "all-steps-visited") {
      if (allRequiredVisited) {
        completed.push(chapter.id);
      }
    } else if (allRequiredVisited || quizPassed) {
      completed.push(chapter.id);
    }
  }

  return completed;
}

function withLessonStepProgress(
  state: WorkspaceShellState,
  timeMs: number,
  explicitStepId?: string,
  emitGuidedFocus = false
): Partial<WorkspaceShellState> {
  if (!isInteractiveLessonSceneId(state.activeSceneId)) {
    return {};
  }
  const activeLesson = getActiveLessonDefinition(state.activeSceneId);
  const prevStep = resolveActiveChapterAndStep(
    activeLesson,
    state.currentTimeMs
  ).step;
  const nextStep = resolveActiveChapterAndStep(activeLesson, timeMs).step;
  const stepId = explicitStepId ?? nextStep.id;
  const nextVisited = appendVisitedStep(state.visitedStepIds, stepId);

  const shouldFocus =
    emitGuidedFocus &&
    state.lessonMode === "guided" &&
    (stepId !== prevStep.id || timeMs === 0);

  if (nextVisited === state.visitedStepIds && !shouldFocus) {
    return {};
  }

  return {
    ...(nextVisited !== state.visitedStepIds
      ? {
          visitedStepIds: nextVisited,
          completedChapterIds: computeCompletedChapterIds(
            nextVisited,
            state.knowledgeCheckAnswers,
            activeLesson
          ),
        }
      : {}),
    ...(shouldFocus
      ? {
          cameraPreset:
            nextStep.cameraCue.mode === "overview" && nextStep.cameraCue.preset
              ? nextStep.cameraCue.preset
              : state.cameraPreset,
          lessonCameraFocusRequest: createCameraFocusRequest(
            nextStep.cameraCue.mode,
            nextStep.cameraCue.targetId
          ),
        }
      : {}),
  };
}

export const useWorkspaceStore = create<WorkspaceShellState>((set, get) => ({
  activeSceneId: "demo-server-rack",
  activeDomain: SHELL_BLUEPRINT_PLACEHOLDER.domain,
  viewMode: SHELL_BLUEPRINT_PLACEHOLDER.mode,
  viewportStatus: "initializing",
  isPlaying: false,
  currentTimeMs: 0,
  durationMs: SHELL_BLUEPRINT_PLACEHOLDER.durationMs,
  playbackSpeed: 1,
  cameraPreset: "isometric",
  cameraResetNonce: 0,
  explodedView: false,
  explodeProgress: 0,
  xrayMode: false,
  scopedXrayPrimitiveId: null,
  primitiveExplodeOverrides: {},
  selectedTarget: null,
  inspectionCatalog: null,
  showGrid: true,
  showBalloons: true,
  activeScenario: "nominal",
  isSideRailOpen: true,
  mobilePanelTab: "explanation",

  lessonMode: "guided",
  visitedStepIds: [],
  completedChapterIds: [],
  knowledgeCheckAnswers: {},
  showLessonDetails: false,
  lessonCameraFocusRequest: null,

  lldNavigation: null,
  lldUnavailable: null,
  lldHighlightDependencies: false,
  lldKnowledgeCheckAnswers: {},

  activeCurriculumLessonId: "lesson-ds-request-journey",

  learningDepth: "developer",
  activeFailureScenarioId: null,
  failurePreviousContext: null,
  externalReturnHref: null,
  showRequestTrace: false,

  viewportMode: "3d",
  ...EMPTY_LAB_STATE,

  setViewportMode: (viewportMode) => {
    writeStoredViewportMode(viewportMode);
    set({ viewportMode });
  },
  toggleViewportMode: () =>
    get().setViewportMode(get().viewportMode === "3d" ? "2d" : "3d"),
  hydrateViewportMode: () => {
    const stored = readStoredViewportMode();
    if (stored && stored !== get().viewportMode) {
      set({ viewportMode: stored });
    }
  },
  setLiveControlValue: (control, value) =>
    set((state) => {
      const nextOverrides = { ...state.activeOverrides };
      if (value === null || value === control.defaultValue) {
        delete nextOverrides[control.id];
      } else {
        const clamped = Math.min(control.max, Math.max(control.min, value));
        nextOverrides[control.id] = {
          parameterKey: control.parameterKey,
          value: clamped,
          ...(control.targetNodeId ? { targetNodeId: control.targetNodeId } : {}),
        };
      }
      return {
        activeOverrides: nextOverrides,
        labInterventions: buildLabInterventions(
          nextOverrides,
          state.activeChaosEvents
        ),
      };
    }),
  triggerChaos: (trigger) =>
    set((state) => {
      const ordinal =
        state.activeChaosEvents.filter((e) => e.id.startsWith(`${trigger.id}#`))
          .length + 1;
      const event: ChaosEvent = {
        id: `${trigger.id}#${ordinal}`,
        actionType: trigger.actionType,
        startMs: Math.round(state.currentTimeMs),
        durationMs: trigger.durationMs,
        ...(trigger.targetId ? { targetId: trigger.targetId } : {}),
        ...(trigger.payload ? { payload: trigger.payload } : {}),
      };
      const nextEvents = [...state.activeChaosEvents, event];
      return {
        activeChaosEvents: nextEvents,
        labInterventions: buildLabInterventions(state.activeOverrides, nextEvents),
      };
    }),
  resetLab: () =>
    set((state) => ({ ...EMPTY_LAB_STATE, highlightedControlId: state.highlightedControlId })),
  setHighlightedControlId: (highlightedControlId) => set({ highlightedControlId }),

  setActiveSceneId: (activeSceneId) =>
    set((state) => {
      const isChangingScene = activeSceneId !== state.activeSceneId;
      const labClearPatch = isChangingScene
        ? {
            ...EMPTY_LAB_STATE,
            activeScenario: "nominal" as ScenarioPresetId,
            activeFailureScenarioId: null,
            failurePreviousContext: null,
          }
        : {
            activeFailureScenarioId: null,
            failurePreviousContext: null,
          };
      if (isInteractiveLessonSceneId(activeSceneId)) {
        const lesson = getActiveLessonDefinition(activeSceneId);
        const firstStepId =
          lesson.chapters[0]?.steps[0]?.id ?? INITIAL_LESSON_STEP_ID;
        const preserveSameLesson = activeSceneId === state.activeSceneId;
        const nextVisited = preserveSameLesson
          ? appendVisitedStep(state.visitedStepIds, firstStepId)
          : [firstStepId];
        const nextAnswers = preserveSameLesson ? state.knowledgeCheckAnswers : {};
        return {
          activeSceneId,
          activeDomain: lesson.domain,
          viewMode: lesson.mode,
          durationMs: lesson.durationMs,
          currentTimeMs: 0,
          isPlaying: false,
          lessonMode: "guided",
          cameraPreset: "isometric",
          selectedTarget: null,
          scopedXrayPrimitiveId: null,
          primitiveExplodeOverrides: {},
          visitedStepIds: nextVisited,
          completedChapterIds: computeCompletedChapterIds(
            nextVisited,
            nextAnswers,
            lesson
          ),
          knowledgeCheckAnswers: nextAnswers,
          lessonCameraFocusRequest: createCameraFocusRequest("overview"),
          lldNavigation: createHldLldNavigation(activeSceneId, 0),
          lldUnavailable: null,
          lldHighlightDependencies: false,
          ...labClearPatch,
        };
      }
      const nextTimeMs = clampTime(
        state.currentTimeMs,
        SHELL_BLUEPRINT_PLACEHOLDER.durationMs
      );
      return {
        activeSceneId,
        activeDomain: isInteractiveLessonSceneId(state.activeSceneId)
          ? SHELL_BLUEPRINT_PLACEHOLDER.domain
          : state.activeDomain,
        durationMs: SHELL_BLUEPRINT_PLACEHOLDER.durationMs,
        viewMode: SHELL_BLUEPRINT_PLACEHOLDER.mode,
        selectedTarget: null,
        scopedXrayPrimitiveId: null,
        primitiveExplodeOverrides: {},
        currentTimeMs: nextTimeMs,
        lldNavigation: null,
        lldUnavailable: null,
        lldHighlightDependencies: false,
        ...labClearPatch,
      };
    }),
  setActiveDomain: (activeDomain) => set({ activeDomain }),
  setViewMode: (viewMode) =>
    set((state) => {
      if (viewMode === "hld" && isLldActiveInState(state) && state.lldNavigation) {
        return applyLldEntryState(navigateToHld(state.lldNavigation), state);
      }
      return { viewMode };
    }),
  setViewportStatus: (viewportStatus) => set({ viewportStatus }),
  togglePlay: () =>
    set((state) => {
      if (state.isPlaying) {
        return { isPlaying: false };
      }
      const nextTimeMs =
        state.currentTimeMs >= state.durationMs ? 0 : state.currentTimeMs;
      return {
        isPlaying: true,
        currentTimeMs: nextTimeMs,
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  setPlaying: (isPlaying) => set({ isPlaying }),
  advancePlayback: (deltaMs) =>
    set((state) => {
      if (!state.isPlaying || !Number.isFinite(deltaMs) || deltaMs <= 0) {
        return state;
      }
      const stepMs = Math.round(deltaMs * state.playbackSpeed);
      if (stepMs <= 0) {
        return state;
      }
      const nextTimeMs = Math.min(state.durationMs, state.currentTimeMs + stepMs);
      const reachedEnd = nextTimeMs >= state.durationMs;
      return {
        currentTimeMs: nextTimeMs,
        isPlaying: reachedEnd ? false : state.isPlaying,
        ...withLessonStepProgress(state, nextTimeMs),
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  syncPlaybackTime: (nextTimeMs) =>
    set((state) => {
      if (!state.isPlaying) {
        return state;
      }
      const clamped = clampTime(nextTimeMs, state.durationMs);
      const reachedEnd = clamped >= state.durationMs;
      return {
        currentTimeMs: clamped,
        isPlaying: reachedEnd ? false : state.isPlaying,
        ...withLessonStepProgress(state, clamped),
        ...withSyncedLldTime(state, clamped),
      };
    }),
  scrubTo: (timeMs) =>
    set((state) => {
      const nextTimeMs = clampTime(timeMs, state.durationMs);
      return {
        currentTimeMs: nextTimeMs,
        ...withLessonStepProgress(state, nextTimeMs, undefined, true),
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  stepForward: (deltaMs = DEFAULT_STEP_MS) =>
    set((state) => {
      const nextTimeMs = clampTime(
        state.currentTimeMs + deltaMs,
        state.durationMs
      );
      return {
        isPlaying: false,
        currentTimeMs: nextTimeMs,
        ...withLessonStepProgress(state, nextTimeMs, undefined, true),
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  stepBackward: (deltaMs = DEFAULT_STEP_MS) =>
    set((state) => {
      const nextTimeMs = clampTime(
        state.currentTimeMs - deltaMs,
        state.durationMs
      );
      return {
        isPlaying: false,
        currentTimeMs: nextTimeMs,
        ...withLessonStepProgress(state, nextTimeMs, undefined, true),
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  resetTimeline: () =>
    set((state) => ({
      isPlaying: false,
      currentTimeMs: 0,
      ...withLessonStepProgress(state, 0, INITIAL_LESSON_STEP_ID, true),
      ...withSyncedLldTime(state, 0),
    })),
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
  setCameraPreset: (cameraPreset) => set({ cameraPreset }),
  requestCameraReset: () =>
    set((state) => ({ cameraResetNonce: state.cameraResetNonce + 1 })),
  toggleExplodedView: () =>
    set((state) => {
      const nextExploded = !state.explodedView;
      return {
        explodedView: nextExploded,
        explodeProgress: nextExploded ? 1 : 0,
        primitiveExplodeOverrides: {},
      };
    }),
  setExplodeProgress: (progress) => {
    const clamped = clampProgress01(progress);
    set({
      explodeProgress: clamped,
      explodedView: clamped > 0,
      primitiveExplodeOverrides: {},
    });
  },
  setPrimitiveExplodeProgress: (primitiveId, progress) => {
    const clamped = clampProgress01(progress);
    set((state) => ({
      primitiveExplodeOverrides: {
        ...state.primitiveExplodeOverrides,
        [primitiveId]: clamped,
      },
    }));
  },
  toggleXrayMode: () => set((state) => ({ xrayMode: !state.xrayMode })),
  setScopedXrayPrimitiveId: (scopedXrayPrimitiveId) =>
    set({ scopedXrayPrimitiveId }),
  setSelectedTarget: (selectedTarget) =>
    set((state) => {
      if (!state.lldNavigation) {
        return { selectedTarget };
      }
      const current = getLldNavigationCurrent(state.lldNavigation);
      if (current.level !== "lld") {
        return { selectedTarget };
      }
      return {
        selectedTarget,
        lldNavigation: focusLldTarget(state.lldNavigation, selectedTarget),
      };
    }),
  setInspectionCatalog: (inspectionCatalog) => set({ inspectionCatalog }),
  toggleGrid: () => set((state) => ({ showGrid: !state.showGrid })),
  toggleBalloons: () =>
    set((state) => ({ showBalloons: !state.showBalloons })),
  setActiveScenario: (activeScenario) => set({ activeScenario }),
  toggleSideRail: () =>
    set((state) => ({ isSideRailOpen: !state.isSideRailOpen })),
  setMobilePanelTab: (mobilePanelTab) => set({ mobilePanelTab }),

  // Phase 6 LLD Navigation actions
  startLldNavigationForLesson: () =>
    set((state) => ({
      lldNavigation: createLessonLldNavigation(state.currentTimeMs),
      lldUnavailable: null,
    })),
  enterLldForHldComponent: (hldComponentId, primitiveType) => {
    const resolution = resolveLldBlueprintForHldComponent(
      hldComponentId,
      primitiveType
    );
    if (!resolution.available) {
      set({
        lldUnavailable: {
          hldComponentId,
          primitiveType,
          message: resolution.message,
        },
      });
      return false;
    }

    const wasAlreadyInLld = isLldActiveInState(get());
    const cameraVantage = wasAlreadyInLld
      ? undefined
      : readViewportCameraVantage();
    set((state) => {
      const base =
        state.lldNavigation ??
        createHldLldNavigation(state.activeSceneId, state.currentTimeMs);
      const hldRoot = navigateToHld(base);
      const preservedVantage = wasAlreadyInLld
        ? getLldNavigationCurrent(hldRoot).cameraVantage
        : cameraVantage;
      const preservedSelected = wasAlreadyInLld
        ? getLldNavigationCurrent(hldRoot).selectedTarget ?? state.selectedTarget
        : state.selectedTarget;
      const navigation = enterLldBlueprint(hldRoot, {
        blueprintId: resolution.blueprint.id,
        hldComponentId,
        entryTitle: resolution.blueprint.title,
        cameraVantage: preservedVantage,
        selectedTarget: preservedSelected,
      });
      return {
        lldNavigation: syncLldLessonTime(navigation, state.currentTimeMs),
        lldUnavailable: null,
        lldHighlightDependencies: false,
        scopedXrayPrimitiveId: null,
        primitiveExplodeOverrides: {},
        cameraPreset: "isometric",
        selectedTarget: null,
        viewMode: "lld",
      };
    });
    return true;
  },
  enterLldForSelectedComponent: () => {
    const state = get();
    const target = state.selectedTarget;
    if (!target || target.kind !== "primitive") {
      return false;
    }
    if (isLldActiveInState(state)) {
      return get().enterNestedLld(target.id);
    }
    return get().enterLldForHldComponent(
      target.id,
      getPrimitiveTypeForSelection(state, target.id)
    );
  },
  enterNestedLld: (componentId) => {
    const state = get();
    const navigation = state.lldNavigation;
    if (!navigation || !isLldNavigationInLld(navigation)) {
      return false;
    }
    const current = getLldNavigationCurrent(navigation);
    const blueprint = current.blueprintId
      ? getLldBlueprint(current.blueprintId)
      : undefined;
    const component = blueprint
      ? getLldInternalComponent(blueprint.id, componentId)
      : undefined;
    if (!component?.childBlueprintId) {
      return false;
    }

    const cameraVantage = readViewportCameraVantage();
    set((latest) => {
      if (!latest.lldNavigation) {
        return {};
      }
      const withParentVantage = cameraVantage
        ? recordLldCameraVantageState(latest.lldNavigation, cameraVantage)
        : latest.lldNavigation;
      const nextNavigation = enterNestedLldBlueprint(
        withParentVantage,
        componentId,
        cameraVantage
      );
      return {
        lldNavigation: syncLldLessonTime(
          nextNavigation,
          latest.currentTimeMs
        ),
        lldUnavailable: null,
        lldHighlightDependencies: false,
        scopedXrayPrimitiveId: null,
        primitiveExplodeOverrides: {},
        cameraPreset: "isometric",
        selectedTarget: null,
        viewMode: "lld",
      };
    });
    return true;
  },
  navigateLldBack: () =>
    set((state) => {
      if (!state.lldNavigation) {
        return {};
      }
      return applyLldEntryState(
        navigateBack(state.lldNavigation),
        state
      );
    }),
  returnToLldHld: () =>
    set((state) => {
      if (!state.lldNavigation) {
        return {};
      }
      return applyLldEntryState(
        navigateToHld(state.lldNavigation),
        state
      );
    }),
  navigateLldBreadcrumb: (index) =>
    set((state) => {
      if (!state.lldNavigation) {
        return {};
      }
      return applyLldEntryState(
        navigateToBreadcrumb(state.lldNavigation, index),
        state
      );
    }),
  selectLldTarget: (target) =>
    set((state) => {
      if (!state.lldNavigation || !isLldActiveInState(state)) {
        return { selectedTarget: target };
      }
      return {
        selectedTarget: target,
        lldNavigation: focusLldTarget(state.lldNavigation, target),
      };
    }),
  toggleLldHighlightDependencies: () =>
    set((state) => ({
      lldHighlightDependencies: !state.lldHighlightDependencies,
    })),
  recordLldCameraVantage: (vantage, entryIndex) =>
    set((state) => {
      if (!state.lldNavigation) {
        return {};
      }
      const current =
        entryIndex === undefined
          ? getLldNavigationCurrent(state.lldNavigation)
          : state.lldNavigation.entries[entryIndex];
      if (current && isSameCameraVantage(current.cameraVantage, vantage)) {
        return {};
      }
      return {
        lldNavigation:
          entryIndex === undefined
            ? recordLldCameraVantageState(state.lldNavigation, vantage)
            : recordLldCameraVantageForEntry(
                state.lldNavigation,
                entryIndex,
                vantage
              ),
      };
    }),
  dismissLldUnavailable: () => set({ lldUnavailable: null }),
  answerLldKnowledgeCheck: (blueprintId, quizId, optionId) =>
    set((state) => {
      const blueprint = getLldBlueprint(blueprintId);
      const check = blueprint?.knowledgeChecks.find(
        (quiz) => quiz.id === quizId
      );
      if (!check) {
        return {};
      }
      return {
        lldKnowledgeCheckAnswers: {
          ...state.lldKnowledgeCheckAnswers,
          [`${blueprintId}:${quizId}`]: {
            selectedOptionId: optionId,
            isCorrect: check.correctOptionId === optionId,
          },
        },
      };
    }),

  startRequestJourneyLesson: () =>
    set((state) => {
      const nextVisited = appendVisitedStep(
        state.visitedStepIds,
        INITIAL_LESSON_STEP_ID
      );
      return {
        activeSceneId: "lesson-request-journey",
        activeDomain: REQUEST_JOURNEY_LESSON.domain,
        viewMode: REQUEST_JOURNEY_LESSON.mode,
        lessonMode: "guided",
        currentTimeMs: 0,
        durationMs: REQUEST_JOURNEY_LESSON.durationMs,
        isPlaying: false,
        selectedTarget: null,
        scopedXrayPrimitiveId: null,
        primitiveExplodeOverrides: {},
        visitedStepIds: nextVisited,
        completedChapterIds: computeCompletedChapterIds(
          nextVisited,
          state.knowledgeCheckAnswers,
          REQUEST_JOURNEY_LESSON
        ),
        lessonCameraFocusRequest: createCameraFocusRequest("overview"),
        lldNavigation: createLessonLldNavigation(0),
        lldUnavailable: null,
      };
    }),
  startDynamicLesson: (lesson, sceneId, curriculumLessonId) =>
    set(() => {
      const firstStepId =
        lesson.chapters[0]?.steps[0]?.id ?? INITIAL_LESSON_STEP_ID;
      const visitedStepIds = [firstStepId];
      return {
        activeSceneId: sceneId,
        activeCurriculumLessonId: curriculumLessonId ?? lesson.id,
        activeDomain: lesson.domain,
        viewMode: lesson.mode,
        lessonMode: "guided",
        activeScenario: "nominal",
        currentTimeMs: 0,
        durationMs: lesson.durationMs,
        isPlaying: false,
        selectedTarget: null,
        scopedXrayPrimitiveId: null,
        primitiveExplodeOverrides: {},
        visitedStepIds,
        completedChapterIds: computeCompletedChapterIds(
          visitedStepIds,
          {},
          lesson
        ),
        knowledgeCheckAnswers: {},
        lessonCameraFocusRequest: createCameraFocusRequest("overview"),
        lldNavigation: createHldLldNavigation(sceneId, 0),
        lldUnavailable: null,
        lldHighlightDependencies: false,
      };
    }),
  setLessonMode: (lessonMode) => set({ lessonMode }),
  jumpToLessonTime: (timeMs, options) =>
    set((state) => {
      const activeLesson = getActiveLessonDefinition(state.activeSceneId);
      const nextTimeMs = clampTime(timeMs, state.durationMs);
      const resolved = resolveActiveChapterAndStep(activeLesson, nextTimeMs);
      const stepId = options?.stepId ?? resolved.step.id;
      const nextVisited = appendVisitedStep(state.visitedStepIds, stepId);
      const nextCompleted = computeCompletedChapterIds(
        nextVisited,
        state.knowledgeCheckAnswers,
        activeLesson
      );
      const nextFocusRequest = options?.cameraCue
        ? createCameraFocusRequest(
            options.cameraCue.mode,
            options.cameraCue.targetId
          )
        : state.lessonCameraFocusRequest;
      const nextPreset =
        options?.cameraCue?.mode === "overview" && options.cameraCue.preset
          ? options.cameraCue.preset
          : state.cameraPreset;

      return {
        isPlaying: false,
        currentTimeMs: nextTimeMs,
        lessonMode: options?.keepGuided ? "guided" : state.lessonMode,
        visitedStepIds: nextVisited,
        completedChapterIds: nextCompleted,
        cameraPreset: nextPreset,
        lessonCameraFocusRequest: nextFocusRequest,
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  nextLessonStep: () =>
    set((state) => {
      const activeLesson = getActiveLessonDefinition(state.activeSceneId);
      const { step } = resolveActiveChapterAndStep(
        activeLesson,
        state.currentTimeMs
      );
      const { nextStep } = getAdjacentSteps(activeLesson, step.id);
      if (!nextStep) {
        return state;
      }
      const nextTimeMs = clampTime(nextStep.startMs, state.durationMs);
      const nextVisited = appendVisitedStep(state.visitedStepIds, nextStep.id);
      const nextCompleted = computeCompletedChapterIds(
        nextVisited,
        state.knowledgeCheckAnswers,
        activeLesson
      );
      const shouldFocus = state.lessonMode === "guided";
      return {
        isPlaying: false,
        currentTimeMs: nextTimeMs,
        visitedStepIds: nextVisited,
        completedChapterIds: nextCompleted,
        cameraPreset:
          shouldFocus &&
          nextStep.cameraCue.mode === "overview" &&
          nextStep.cameraCue.preset
            ? nextStep.cameraCue.preset
            : state.cameraPreset,
        lessonCameraFocusRequest: shouldFocus
          ? createCameraFocusRequest(
              nextStep.cameraCue.mode,
              nextStep.cameraCue.targetId
            )
          : state.lessonCameraFocusRequest,
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  prevLessonStep: () =>
    set((state) => {
      const activeLesson = getActiveLessonDefinition(state.activeSceneId);
      const { step } = resolveActiveChapterAndStep(
        activeLesson,
        state.currentTimeMs
      );
      const { prevStep } = getAdjacentSteps(activeLesson, step.id);
      if (!prevStep) {
        return state;
      }
      const nextTimeMs = clampTime(prevStep.startMs, state.durationMs);
      const nextVisited = appendVisitedStep(state.visitedStepIds, prevStep.id);
      const nextCompleted = computeCompletedChapterIds(
        nextVisited,
        state.knowledgeCheckAnswers,
        activeLesson
      );
      const shouldFocus = state.lessonMode === "guided";
      return {
        isPlaying: false,
        currentTimeMs: nextTimeMs,
        visitedStepIds: nextVisited,
        completedChapterIds: nextCompleted,
        cameraPreset:
          shouldFocus &&
          prevStep.cameraCue.mode === "overview" &&
          prevStep.cameraCue.preset
            ? prevStep.cameraCue.preset
            : state.cameraPreset,
        lessonCameraFocusRequest: shouldFocus
          ? createCameraFocusRequest(
              prevStep.cameraCue.mode,
              prevStep.cameraCue.targetId
            )
          : state.lessonCameraFocusRequest,
        ...withSyncedLldTime(state, nextTimeMs),
      };
    }),
  restartLesson: () =>
    set((state) => {
      const activeLesson = getActiveLessonDefinition(state.activeSceneId);
      const firstStepId =
        activeLesson.chapters[0]?.steps[0]?.id ?? INITIAL_LESSON_STEP_ID;
      return {
        isPlaying: false,
        currentTimeMs: 0,
        lessonMode: "guided",
        activeScenario: "nominal",
        selectedTarget: null,
        visitedStepIds: [firstStepId],
        completedChapterIds: [],
        knowledgeCheckAnswers: {},
        cameraPreset: "isometric",
        lessonCameraFocusRequest: createCameraFocusRequest("overview"),
        lldNavigation: syncLldLessonTime(state.lldNavigation, 0),
        lldUnavailable: null,
        lldHighlightDependencies: false,
      };
    }),
  answerKnowledgeCheck: (chapterId, optionId) =>
    set((state) => {
      const activeLesson = getActiveLessonDefinition(state.activeSceneId);
      const chapter = activeLesson.chapters.find(
        (ch) => ch.id === chapterId || ch.knowledgeCheck?.id === chapterId
      );
      if (!chapter?.knowledgeCheck) {
        return state;
      }
      const isCorrect = chapter.knowledgeCheck.correctOptionId === optionId;
      const nextAnswers: Record<string, KnowledgeCheckAnswerRecord> = {
        ...state.knowledgeCheckAnswers,
        [chapter.id]: { selectedOptionId: optionId, isCorrect },
      };
      return {
        knowledgeCheckAnswers: nextAnswers,
        completedChapterIds: computeCompletedChapterIds(
          state.visitedStepIds,
          nextAnswers,
          activeLesson
        ),
      };
    }),
  toggleLessonDetails: () =>
    set((state) => ({ showLessonDetails: !state.showLessonDetails })),
  requestCameraFocus: (mode, targetId, immediate) =>
    set({
      lessonCameraFocusRequest: createCameraFocusRequest(
        mode,
        targetId,
        immediate
      ),
    }),
  returnToGuidedMode: () =>
    set((state) => {
      const activeLesson = getActiveLessonDefinition(state.activeSceneId);
      const { step } = resolveActiveChapterAndStep(
        activeLesson,
        state.currentTimeMs
      );
      const cue = step.cameraCue;
      return {
        lessonMode: "guided",
        cameraPreset:
          cue.mode === "overview" && cue.preset ? cue.preset : state.cameraPreset,
        lessonCameraFocusRequest: createCameraFocusRequest(
          cue.mode,
          cue.targetId
        ),
      };
    }),

  setActiveCurriculumLessonId: (activeCurriculumLessonId) =>
    set({ activeCurriculumLessonId }),

  setLearningDepth: (learningDepth) => set({ learningDepth }),

  setShowRequestTrace: (showRequestTrace) => set({ showRequestTrace }),

  setExternalReturnHref: (externalReturnHref) => set({ externalReturnHref }),

  clearFailureScenario: () =>
    set({
      activeFailureScenarioId: null,
      activeScenario: "nominal",
      ...EMPTY_LAB_STATE,
    }),

  returnFromFailureScenario: () => {
    const state = get();
    const prev = state.failurePreviousContext;
    if (!prev) {
      set({
        activeFailureScenarioId: null,
        activeScenario: "nominal",
        ...EMPTY_LAB_STATE,
      });
      return;
    }

    const restoredInterventions = buildLabInterventions(
      prev.activeOverrides,
      prev.activeChaosEvents
    );
    if (prev.viewportMode !== state.viewportMode) {
      writeStoredViewportMode(prev.viewportMode);
    }

    set({
      activeSceneId: prev.activeSceneId,
      activeDomain: prev.activeDomain,
      durationMs: prev.durationMs,
      currentTimeMs: prev.currentTimeMs,
      isPlaying: prev.isPlaying,
      activeScenario: prev.activeScenario,
      viewMode: prev.viewMode,
      selectedTarget: prev.selectedTarget,
      lessonMode: prev.lessonMode,
      cameraPreset: prev.cameraPreset,
      viewportMode: prev.viewportMode,
      explodedView: prev.explodedView,
      explodeProgress: prev.explodeProgress,
      xrayMode: prev.xrayMode,
      scopedXrayPrimitiveId: prev.scopedXrayPrimitiveId,
      primitiveExplodeOverrides: { ...prev.primitiveExplodeOverrides },
      lldNavigation: prev.lldNavigation,
      lldUnavailable: prev.lldUnavailable,
      lldHighlightDependencies: prev.lldHighlightDependencies,
      activeOverrides: { ...prev.activeOverrides },
      activeChaosEvents: [...prev.activeChaosEvents],
      labInterventions: restoredInterventions,
      highlightedControlId: prev.highlightedControlId,
      activeCurriculumLessonId: prev.activeCurriculumLessonId,
      mobilePanelTab: prev.mobilePanelTab,
      showRequestTrace: prev.showRequestTrace,
      activeFailureScenarioId: null,
      failurePreviousContext: null,
      externalReturnHref: prev.externalReturnHref,
      inspectionCatalog:
        prev.activeSceneId === state.activeSceneId
          ? state.inspectionCatalog
          : null,
      lessonCameraFocusRequest:
        prev.selectedTarget?.kind === "primitive"
          ? createCameraFocusRequest("focus-component", prev.selectedTarget.id)
          : prev.selectedTarget?.kind === "connection"
            ? createCameraFocusRequest("focus-connection", prev.selectedTarget.id)
            : createCameraFocusRequest("overview"),
    });
  },

  runFailureScenario: (scenarioId) => {
    const scenario = getFailureScenarioById(scenarioId);
    if (!scenario) return;
    const state = get();
    const exec = scenario.executable;
    const nextTarget: SelectionTarget = scenario.focusConnectionId
      ? { kind: "connection", id: scenario.focusConnectionId }
      : { kind: "primitive", id: scenario.focusComponentId };

    // Snapshot learner context before switching/injecting so nothing is discarded.
    const preservedContext: FailurePreviousContext =
      state.failurePreviousContext ?? {
        activeSceneId: state.activeSceneId,
        activeDomain: state.activeDomain,
        durationMs: state.durationMs,
        currentTimeMs: state.currentTimeMs,
        isPlaying: state.isPlaying,
        activeScenario: state.activeScenario,
        viewMode: state.viewMode,
        selectedTarget: state.selectedTarget,
        lessonMode: state.lessonMode,
        cameraPreset: state.cameraPreset,
        viewportMode: state.viewportMode,
        explodedView: state.explodedView,
        explodeProgress: state.explodeProgress,
        xrayMode: state.xrayMode,
        scopedXrayPrimitiveId: state.scopedXrayPrimitiveId,
        primitiveExplodeOverrides: { ...state.primitiveExplodeOverrides },
        lldNavigation: state.lldNavigation,
        lldUnavailable: state.lldUnavailable,
        lldHighlightDependencies: state.lldHighlightDependencies,
        activeOverrides: { ...state.activeOverrides },
        activeChaosEvents: [...state.activeChaosEvents],
        highlightedControlId: state.highlightedControlId,
        activeCurriculumLessonId: state.activeCurriculumLessonId,
        mobilePanelTab: state.mobilePanelTab,
        showRequestTrace: state.showRequestTrace,
        wasInLld: isLldActiveInState(state),
        lldBlueprintId:
          state.lldNavigation && isLldNavigationInLld(state.lldNavigation)
            ? getLldNavigationCurrent(state.lldNavigation).blueprintId ?? null
            : null,
        externalReturnHref: state.externalReturnHref,
      };

    // Failure scenarios target the Request Journey HLD topology; switch cleanly to HLD if needed.
    const needsLessonSwitch = state.activeSceneId !== "lesson-request-journey";
    const targetDurationMs = needsLessonSwitch
      ? REQUEST_JOURNEY_LESSON.durationMs
      : state.durationMs;
    const exitedLldNav = state.lldNavigation
      ? navigateToHld(state.lldNavigation)
      : createHldLldNavigation("lesson-request-journey", 0);

    const duringMs = Math.min(exec.duringTimeMs, targetDurationMs);
    const syncedExitedLldNav = syncLldLessonTime(exitedLldNav, duringMs);

    const baseStatePatch: Partial<WorkspaceShellState> = {
      failurePreviousContext: preservedContext,
      ...(needsLessonSwitch
        ? {
            activeSceneId: "lesson-request-journey",
            activeDomain: REQUEST_JOURNEY_LESSON.domain,
            durationMs: REQUEST_JOURNEY_LESSON.durationMs,
            inspectionCatalog: null,
          }
        : {}),
      lldNavigation: syncedExitedLldNav,
      lldUnavailable: null,
      lldHighlightDependencies: false,
      scopedXrayPrimitiveId: null,
      primitiveExplodeOverrides: {},
      viewMode: "hld",
    };

    if (exec.kind === "preset") {
      set({
        ...baseStatePatch,
        activeFailureScenarioId: scenarioId,
        activeScenario: exec.presetId,
        ...EMPTY_LAB_STATE,
        isPlaying: false,
        currentTimeMs: duringMs,
        selectedTarget: nextTarget,
        lessonCameraFocusRequest: createCameraFocusRequest(
          scenario.focusConnectionId ? "focus-connection" : "focus-component",
          scenario.focusConnectionId ?? scenario.focusComponentId
        ),
        ...withLessonStepProgress(state, duringMs, undefined, false),
      });
      return;
    }

    const startMs = Math.max(4_000, exec.beforeTimeMs + 1_500);
    const chaosEvent: ChaosEvent = {
      id: `guide-${scenario.id}`,
      actionType: exec.trigger.actionType,
      ...(exec.trigger.targetId ? { targetId: exec.trigger.targetId } : {}),
      startMs,
      durationMs: exec.trigger.durationMs,
      ...(exec.trigger.payload ? { payload: exec.trigger.payload } : {}),
    };
    const nextOverrides: Record<string, ParameterOverride> = {};
    for (const ov of exec.overrides ?? []) {
      const targetSuffix = ov.targetNodeId ? `-${ov.targetNodeId}` : "";
      nextOverrides[`guide-${ov.parameterKey}${targetSuffix}`] = ov;
    }
    const nextChaosEvents = [chaosEvent];

    set({
      ...baseStatePatch,
      activeFailureScenarioId: scenarioId,
      activeScenario: "nominal",
      activeOverrides: nextOverrides,
      activeChaosEvents: nextChaosEvents,
      labInterventions: buildLabInterventions(nextOverrides, nextChaosEvents),
      highlightedControlId: null,
      isPlaying: false,
      currentTimeMs: duringMs,
      selectedTarget: nextTarget,
      lessonCameraFocusRequest: createCameraFocusRequest(
        scenario.focusConnectionId ? "focus-connection" : "focus-component",
        scenario.focusConnectionId ?? scenario.focusComponentId
      ),
      ...withLessonStepProgress(state, duringMs, undefined, false),
    });
  },

  enterLldByBlueprintId: (blueprintId) => {
    const blueprint = getLldBlueprint(blueprintId);
    if (!blueprint) {
      return false;
    }

    set((state) => {
      const base =
        state.lldNavigation ??
        createHldLldNavigation(state.activeSceneId, state.currentTimeMs);
      const hldRoot = navigateToHld(base);

      let nextNavigation: LldNavigationState;
      if (blueprint.hierarchyLevel === 1) {
        nextNavigation = enterLldBlueprint(hldRoot, {
          blueprintId: blueprint.id,
          hldComponentId:
            blueprint.simulationMapping.hldNodeIds[0] ?? blueprint.id,
          entryTitle: blueprint.title,
        });
      } else {
        // Find level-1 parent blueprint containing an internal component pointing to this nested blueprint
        let parentBlueprint = undefined as
          | ReturnType<typeof getLldBlueprint>
          | undefined;
        let parentComponentId: string | undefined;
        const allBlueprints = [
          ...LLD_BLUEPRINT_CATALOGUE,
          ...listDynamicBundles().flatMap((bundle) => bundle.lldBlueprints),
        ];
        for (const candidate of allBlueprints) {
          if (candidate.hierarchyLevel !== 1) continue;
          const comp = candidate.internalComponents.find(
            (c) => c.childBlueprintId === blueprint.id
          );
          if (comp) {
            parentBlueprint = candidate;
            parentComponentId = comp.id;
            break;
          }
        }
        if (!parentBlueprint || !parentComponentId) {
          return {};
        }
        const level1Nav = enterLldBlueprint(hldRoot, {
          blueprintId: parentBlueprint.id,
          hldComponentId:
            parentBlueprint.simulationMapping.hldNodeIds[0] ??
            parentBlueprint.id,
          entryTitle: parentBlueprint.title,
        });
        nextNavigation = enterNestedLldBlueprint(level1Nav, parentComponentId);
      }

      return {
        lldNavigation: syncLldLessonTime(nextNavigation, state.currentTimeMs),
        lldUnavailable: null,
        lldHighlightDependencies: false,
        scopedXrayPrimitiveId: null,
        primitiveExplodeOverrides: {},
        cameraPreset: "isometric",
        selectedTarget: null,
        viewMode: "lld",
      };
    });
    return true;
  },

  hydrateLessonProgressSnapshot: (snapshot) =>
    set((state) => {
      const nextVisited = Array.from(
        new Set([
          ...state.visitedStepIds,
          ...(snapshot.visitedStepIds ?? []),
        ])
      );
      const nextKnowledgeChecks: Record<string, KnowledgeCheckAnswerRecord> = {
        ...snapshot.knowledgeCheckAnswers,
        ...state.knowledgeCheckAnswers,
      };
      const nextLldChecks: Record<string, KnowledgeCheckAnswerRecord> = {
        ...snapshot.lldKnowledgeCheckAnswers,
        ...state.lldKnowledgeCheckAnswers,
      };
      const activeLesson = getActiveLessonDefinition(state.activeSceneId);
      const computedCompleted = computeCompletedChapterIds(
        nextVisited,
        nextKnowledgeChecks,
        activeLesson
      );
      const nextCompleted = Array.from(
        new Set([
          ...computedCompleted,
          ...(snapshot.completedChapterIds ?? []),
          ...state.completedChapterIds,
        ])
      );

      const shouldApplyResumeTime =
        snapshot.resumeTimeMs !== undefined &&
        state.currentTimeMs === 0 &&
        !state.isPlaying &&
        state.visitedStepIds.length <= 1 &&
        state.viewMode === "hld";

      const nextTimeMs = shouldApplyResumeTime
        ? clampTime(snapshot.resumeTimeMs as number, state.durationMs)
        : state.currentTimeMs;

      const resolved = shouldApplyResumeTime
        ? resolveActiveChapterAndStep(activeLesson, nextTimeMs)
        : null;

      return {
        visitedStepIds: nextVisited,
        completedChapterIds: nextCompleted,
        knowledgeCheckAnswers: nextKnowledgeChecks,
        lldKnowledgeCheckAnswers: nextLldChecks,
        ...(shouldApplyResumeTime
          ? {
              currentTimeMs: nextTimeMs,
              isPlaying: false,
              cameraPreset:
                resolved?.step.cameraCue.mode === "overview" &&
                resolved.step.cameraCue.preset
                  ? resolved.step.cameraCue.preset
                  : state.cameraPreset,
              lessonCameraFocusRequest: resolved
                ? createCameraFocusRequest(
                    resolved.step.cameraCue.mode,
                    resolved.step.cameraCue.targetId,
                    true
                  )
                : state.lessonCameraFocusRequest,
              ...withSyncedLldTime(state, nextTimeMs),
            }
          : {}),
      };
    }),

}));

// Lab interventions target scene-specific node/connection ids: clear on manual scene change,
// while preserving failure-mode switches and context restoration.
useWorkspaceStore.subscribe((state, prev) => {
  if (state.activeSceneId !== prev.activeSceneId) {
    const isFailureTransition =
      state.activeFailureScenarioId !== null ||
      (prev.failurePreviousContext !== null && state.failurePreviousContext === null);
    if (isFailureTransition) {
      return;
    }
    const hasLabState =
      state.activeChaosEvents.length > 0 ||
      Object.keys(state.activeOverrides).length > 0 ||
      state.highlightedControlId !== null ||
      state.activeFailureScenarioId !== null ||
      state.failurePreviousContext !== null;
    if (hasLabState) {
      useWorkspaceStore.setState({
        ...EMPTY_LAB_STATE,
        activeFailureScenarioId: null,
        failurePreviousContext: null,
      });
    }
  }
});
