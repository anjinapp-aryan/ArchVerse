import type { SimulationEventType } from "@/engine/simulation/simulationTypes";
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
}

export interface LessonValidationOptions {
  readonly validComponentIds?: Iterable<string>;
  readonly validConnectionIds?: Iterable<string>;
  readonly expectedDurationMs?: number;
}
