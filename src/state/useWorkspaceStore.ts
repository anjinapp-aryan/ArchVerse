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
  type LessonCameraCue,
  type LessonMode,
  REQUEST_JOURNEY_LESSON,
  getAdjacentSteps,
  resolveActiveChapterAndStep,
} from "@/engine/lessons";
import {
  selectSimulationFrame,
  sharedSimulationEngine,
} from "@/engine/simulation/simulationRuntime";

export { selectSimulationFrame, sharedSimulationEngine };

export type PlaybackSpeed = 0.5 | 1 | 2;
export type MobilePanelTab = "explanation" | "telemetry" | "inspection";

export type SceneId =
  | "demo-server-rack"
  | "demo-distributed-web-platform"
  | "lesson-request-journey";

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

function clampTime(valueMs: number, durationMs: number): number {
  if (!Number.isFinite(valueMs)) return 0;
  return Math.min(Math.max(0, Math.round(valueMs)), durationMs);
}

function clampProgress01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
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
  knowledgeCheckAnswers: Readonly<Record<string, KnowledgeCheckAnswerRecord>>
): string[] {
  const visitedSet = new Set(visitedStepIds);
  const completed: string[] = [];

  for (const chapter of REQUEST_JOURNEY_LESSON.chapters) {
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
  if (state.activeSceneId !== "lesson-request-journey") {
    return {};
  }
  const prevStep = resolveActiveChapterAndStep(
    REQUEST_JOURNEY_LESSON,
    state.currentTimeMs
  ).step;
  const nextStep = resolveActiveChapterAndStep(
    REQUEST_JOURNEY_LESSON,
    timeMs
  ).step;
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
            state.knowledgeCheckAnswers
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

export const useWorkspaceStore = create<WorkspaceShellState>((set) => ({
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

  setActiveSceneId: (activeSceneId) =>
    set((state) => {
      if (activeSceneId === "lesson-request-journey") {
        const nextVisited = appendVisitedStep(
          state.visitedStepIds,
          INITIAL_LESSON_STEP_ID
        );
        return {
          activeSceneId,
          activeDomain: REQUEST_JOURNEY_LESSON.domain,
          viewMode: REQUEST_JOURNEY_LESSON.mode,
          durationMs: REQUEST_JOURNEY_LESSON.durationMs,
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
            state.knowledgeCheckAnswers
          ),
          lessonCameraFocusRequest: createCameraFocusRequest("overview"),
        };
      }
      const nextTimeMs = clampTime(
        state.currentTimeMs,
        SHELL_BLUEPRINT_PLACEHOLDER.durationMs
      );
      return {
        activeSceneId,
        activeDomain:
          state.activeSceneId === "lesson-request-journey"
            ? SHELL_BLUEPRINT_PLACEHOLDER.domain
            : state.activeDomain,
        durationMs: SHELL_BLUEPRINT_PLACEHOLDER.durationMs,
        selectedTarget: null,
        scopedXrayPrimitiveId: null,
        primitiveExplodeOverrides: {},
        currentTimeMs: nextTimeMs,
      };
    }),
  setActiveDomain: (activeDomain) => set({ activeDomain }),
  setViewMode: (viewMode) => set({ viewMode }),
  setViewportStatus: (viewportStatus) => set({ viewportStatus }),
  togglePlay: () =>
    set((state) => {
      if (state.isPlaying) {
        return { isPlaying: false };
      }
      return {
        isPlaying: true,
        currentTimeMs:
          state.currentTimeMs >= state.durationMs ? 0 : state.currentTimeMs,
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
      };
    }),
  scrubTo: (timeMs) =>
    set((state) => {
      const nextTimeMs = clampTime(timeMs, state.durationMs);
      return {
        currentTimeMs: nextTimeMs,
        ...withLessonStepProgress(state, nextTimeMs, undefined, true),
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
      };
    }),
  resetTimeline: () =>
    set((state) => ({
      isPlaying: false,
      currentTimeMs: 0,
      ...withLessonStepProgress(state, 0, INITIAL_LESSON_STEP_ID, true),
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
  setSelectedTarget: (selectedTarget) => set({ selectedTarget }),
  setInspectionCatalog: (inspectionCatalog) => set({ inspectionCatalog }),
  toggleGrid: () => set((state) => ({ showGrid: !state.showGrid })),
  toggleBalloons: () =>
    set((state) => ({ showBalloons: !state.showBalloons })),
  setActiveScenario: (activeScenario) => set({ activeScenario }),
  toggleSideRail: () =>
    set((state) => ({ isSideRailOpen: !state.isSideRailOpen })),
  setMobilePanelTab: (mobilePanelTab) => set({ mobilePanelTab }),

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
          state.knowledgeCheckAnswers
        ),
        lessonCameraFocusRequest: createCameraFocusRequest("overview"),
      };
    }),
  setLessonMode: (lessonMode) => set({ lessonMode }),
  jumpToLessonTime: (timeMs, options) =>
    set((state) => {
      const nextTimeMs = clampTime(timeMs, state.durationMs);
      const resolved = resolveActiveChapterAndStep(
        REQUEST_JOURNEY_LESSON,
        nextTimeMs
      );
      const stepId = options?.stepId ?? resolved.step.id;
      const nextVisited = appendVisitedStep(state.visitedStepIds, stepId);
      const nextCompleted = computeCompletedChapterIds(
        nextVisited,
        state.knowledgeCheckAnswers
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
      };
    }),
  nextLessonStep: () =>
    set((state) => {
      const { step } = resolveActiveChapterAndStep(
        REQUEST_JOURNEY_LESSON,
        state.currentTimeMs
      );
      const { nextStep } = getAdjacentSteps(REQUEST_JOURNEY_LESSON, step.id);
      if (!nextStep) {
        return state;
      }
      const nextTimeMs = clampTime(nextStep.startMs, state.durationMs);
      const nextVisited = appendVisitedStep(state.visitedStepIds, nextStep.id);
      const nextCompleted = computeCompletedChapterIds(
        nextVisited,
        state.knowledgeCheckAnswers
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
      };
    }),
  prevLessonStep: () =>
    set((state) => {
      const { step } = resolveActiveChapterAndStep(
        REQUEST_JOURNEY_LESSON,
        state.currentTimeMs
      );
      const { prevStep } = getAdjacentSteps(REQUEST_JOURNEY_LESSON, step.id);
      if (!prevStep) {
        return state;
      }
      const nextTimeMs = clampTime(prevStep.startMs, state.durationMs);
      const nextVisited = appendVisitedStep(state.visitedStepIds, prevStep.id);
      const nextCompleted = computeCompletedChapterIds(
        nextVisited,
        state.knowledgeCheckAnswers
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
      };
    }),
  restartLesson: () =>
    set({
      isPlaying: false,
      currentTimeMs: 0,
      lessonMode: "guided",
      activeScenario: "nominal",
      selectedTarget: null,
      visitedStepIds: [INITIAL_LESSON_STEP_ID],
      completedChapterIds: [],
      knowledgeCheckAnswers: {},
      cameraPreset: "isometric",
      lessonCameraFocusRequest: createCameraFocusRequest("overview"),
    }),
  answerKnowledgeCheck: (chapterId, optionId) =>
    set((state) => {
      const chapter = REQUEST_JOURNEY_LESSON.chapters.find(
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
          nextAnswers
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
      const { step } = resolveActiveChapterAndStep(
        REQUEST_JOURNEY_LESSON,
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
}));
