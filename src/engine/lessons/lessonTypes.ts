import type { SimulationEventType } from "@/engine/simulation/simulationTypes";
import type {
  ChaosActionType,
  ChaosEventPayload,
  LabParameterKey,
} from "@/engine/simulation/labInterventions";
import type {
  CameraPreset,
  LearningDomainId,
  ScenarioPresetId,
  ViewMode,
} from "@/engines/content/shellSchema";

export type LessonMode = "guided" | "exploration";

export type FlowKind =
  | "synchronous-request"
  | "synchronous-response"
  | "asynchronous-background"
  | "mixed";

export type CameraCueMode =
  | "overview"
  | "focus-component"
  | "focus-connection";

export interface LessonCameraCue {
  readonly mode: CameraCueMode;
  readonly targetId?: string;
  readonly preset?: CameraPreset;
}

export interface KnowledgeCheckOption {
  readonly id: string;
  readonly label: string;
  readonly feedback: string;
}

export interface LessonKnowledgeCheck {
  readonly id: string;
  readonly question: string;
  readonly options: readonly KnowledgeCheckOption[];
  readonly correctOptionId: string;
  readonly explanation: string;
}

export interface ChapterCompletionCondition {
  readonly kind: "steps-or-quiz" | "all-steps-visited";
  readonly requiredStepIds: readonly string[];
  readonly requiresKnowledgeCheck?: boolean;
}

export interface LessonCompletionCondition {
  readonly minimumChaptersCompleted: number;
  readonly requiredChapterIds: readonly string[];
  readonly allowReplayAfterCompletion: boolean;
}

export interface LessonStep {
  readonly id: string;
  readonly chapterId: string;
  readonly order: number;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly summary: string;
  readonly deepDive: string;
  readonly keyTakeaways: readonly string[];
  readonly highlightComponentIds: readonly string[];
  readonly highlightConnectionIds: readonly string[];
  readonly primaryComponentId: string;
  readonly flowKind: FlowKind;
  readonly cameraCue: LessonCameraCue;
  readonly eventTypes: readonly SimulationEventType[];
  readonly inspectHint?: string;
}

export interface LessonChapter {
  readonly id: string;
  readonly order: number;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly summary: string;
  readonly focusArea: string;
  readonly steps: readonly LessonStep[];
  readonly knowledgeCheck?: LessonKnowledgeCheck;
  readonly completionCondition: ChapterCompletionCondition;
}

export interface LessonExperiment {
  readonly scenarioId: ScenarioPresetId;
  readonly title: string;
  readonly whatToWatch: string;
  readonly expectedImpact: string;
  readonly recommendedInspectTimeMs: number;
  readonly focusComponentIds?: readonly string[];
  readonly focusConnectionIds?: readonly string[];
}

/** Phase 11: learner-adjustable slider bound to one simulation parameter. */
export interface LessonLiveControl {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly defaultValue: number;
  readonly parameterKey: LabParameterKey;
  /** Node the parameter targets; omit for global parameters (rps, cache, timeout). */
  readonly targetNodeId?: string;
}

/** Phase 11: one-click fault injected at the current timeline position. */
export interface LessonChaosTrigger {
  readonly id: string;
  readonly label: string;
  readonly severity: "warning" | "critical";
  readonly actionType: ChaosActionType;
  readonly targetId?: string;
  readonly durationMs: number;
  /**
   * Re-arm delay (simulation ms) measured from the injection start. Defaults
   * to `durationMs` when omitted; must be >= `durationMs` when given.
   */
  readonly cooldownMs?: number;
  readonly payload?: ChaosEventPayload;
}

/** Phase 11: "Try This" card that points the learner at a control or trigger. */
export interface LessonGuidedExperiment {
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly expectedOutcome: string;
  readonly highlightControlId?: string;
  readonly chapterId?: string;
}

export interface LessonDefinition {
  readonly id: string;
  readonly sheetCode: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly domain: LearningDomainId;
  readonly mode: ViewMode;
  readonly durationMs: number;
  readonly learningObjectives: readonly string[];
  readonly componentIds: readonly string[];
  readonly connectionIds: readonly string[];
  readonly chapters: readonly LessonChapter[];
  readonly experiments: readonly LessonExperiment[];
  readonly completionCondition: LessonCompletionCondition;
  readonly liveControls?: readonly LessonLiveControl[];
  readonly chaosTriggers?: readonly LessonChaosTrigger[];
  readonly guidedExperiments?: readonly LessonGuidedExperiment[];
}

export interface LessonValidationOptions {
  readonly validComponentIds?: Iterable<string>;
  readonly validConnectionIds?: Iterable<string>;
  readonly expectedDurationMs?: number;
}
