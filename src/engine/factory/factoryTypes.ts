import type {
  AssessmentDefinition,
  CurriculumLessonDefinition,
  DifficultyLevel,
} from "@/engine/learning/learningTypes";
import type { LessonDefinition } from "@/engine/lessons/lessonTypes";
import type { LLDBlueprint } from "@/engine/lld/lldTypes";
import type {
  ConnectionRoutingStyle,
  PrimitiveType,
} from "@/engine/primitives/primitiveTypes";
import type {
  SimulationConfig,
  SimulationScenario,
} from "@/engine/simulation/simulationTypes";
import type {
  LearningDomainId,
  ScenarioPresetId,
} from "@/engines/content/shellSchema";

export type AIProviderId =
  | "mock"
  | "ollama"
  | "openai-compatible"
  | "gemini";

export type LearnerRole = "learner" | "author" | "reviewer" | "admin";

export type TechnicalDepth = "introductory" | "practical" | "deep-dive";

export type GenerationStageId =
  | "brief-analysis"
  | "curriculum-planning"
  | "lesson-structure"
  | "learning-content"
  | "hld-architecture"
  | "lld-blueprint"
  | "simulation-scenario"
  | "experiments"
  | "assessment"
  | "validation"
  | "quality-review";

export const GENERATION_STAGE_ORDER: readonly GenerationStageId[] = [
  "brief-analysis",
  "curriculum-planning",
  "lesson-structure",
  "learning-content",
  "hld-architecture",
  "lld-blueprint",
  "simulation-scenario",
  "experiments",
  "assessment",
  "validation",
  "quality-review",
];

export type GenerationJobStatus =
  | "queued"
  | "running"
  | "validating"
  | "awaiting-review"
  | "approved"
  | "published"
  | "failed"
  | "cancelled"
  | "rejected";

export type StageExecutionStatus =
  | "pending"
  | "running"
  | "completed"
  | "skipped"
  | "failed"
  | "stale";

export type ArtifactType =
  | "curriculum-plan"
  | "lesson-definition"
  | "hld-topology"
  | "lld-blueprint"
  | "simulation-config"
  | "experiments-pack"
  | "assessment-pack"
  | "glossary-pack";

export interface GenerationScopeConfig {
  readonly includeHld: boolean;
  readonly includeLld: boolean;
  readonly includeSimulation: boolean;
  readonly includeExperiments: boolean;
  readonly includeAssessments: boolean;
}

export interface ContentBrief {
  readonly id?: string;
  readonly topic: string;
  readonly domain: LearningDomainId;
  readonly difficulty: DifficultyLevel;
  readonly targetPathId: string;
  readonly learningObjectives: readonly string[];
  readonly prerequisiteConcepts: readonly string[];
  readonly targetDurationMinutes: number;
  readonly technicalDepth: TechnicalDepth;
  readonly desiredConcepts: readonly string[];
  readonly scope: GenerationScopeConfig;
  readonly hldFocusNote?: string;
  readonly lldFocusNote?: string;
  readonly simulationFocusNote?: string;
  readonly assessmentFocusNote?: string;
  readonly constraints: readonly string[];
  readonly preferredProvider?: AIProviderId;
  readonly preferredModel?: string;
}

export interface HldPrimitiveSpec {
  readonly id: string;
  readonly type: PrimitiveType;
  readonly displayName: string;
  readonly responsibility: string;
  readonly failureBehavior: string;
  readonly position: readonly [number, number, number];
  readonly simulationNodeId: string;
}

export interface HldConnectionSpec {
  readonly id: string;
  readonly sourcePrimitiveId: string;
  readonly sourcePortId: string;
  readonly targetPrimitiveId: string;
  readonly targetPortId: string;
  readonly routingStyle: ConnectionRoutingStyle;
  readonly direction: "unidirectional" | "bidirectional";
  readonly label: string;
  readonly semantics: string;
  readonly simulationConnectionId: string;
}

export interface HldAnnotationSpec {
  readonly number: number;
  readonly label: string;
  readonly anchorPrimitiveId: string;
}

export interface HldTopologySpec {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly primitives: readonly HldPrimitiveSpec[];
  readonly connections: readonly HldConnectionSpec[];
  readonly annotations: readonly HldAnnotationSpec[];
}

export interface GeneratedGlossaryEntry {
  readonly term: string;
  readonly definition: string;
  readonly relatedComponentIds: readonly string[];
}

export interface GeneratedExperimentSpec {
  readonly id: string;
  readonly scenarioId: ScenarioPresetId;
  readonly title: string;
  readonly baselineSummary: string;
  readonly changedParameter: string;
  readonly expectedBehavior: string;
  readonly observableEffects: readonly string[];
  readonly recoveryProcedure: string;
  readonly learningObjective: string;
}

export interface CurriculumPlanProposal {
  readonly targetPathId: string;
  readonly targetPathTitle: string;
  readonly courseId: string;
  readonly courseTitle: string;
  readonly moduleId: string;
  readonly moduleTitle: string;
  readonly moduleDescription: string;
  readonly lessonOrder: number;
  readonly curriculumLesson: CurriculumLessonDefinition;
}

export interface UsageMetadata {
  readonly available: boolean;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
  readonly estimatedCostUsd?: number;
  readonly note: string;
}

export interface ArtifactProvenance {
  readonly artifactId: string;
  readonly artifactType: ArtifactType;
  readonly schemaVersion: 1;
  readonly contentVersion: number;
  readonly jobId: string;
  readonly providerId: AIProviderId;
  readonly modelId: string;
  readonly validationStatus: "valid" | "invalid" | "pending";
  readonly createdAtIso: string;
  readonly contentHash: string;
}

export interface GeneratedContentBundle {
  readonly schemaVersion: 1;
  readonly bundleId: string;
  readonly slug: string;
  readonly brief: ContentBrief;
  readonly curriculumPlan: CurriculumPlanProposal;
  readonly lessonDefinition: LessonDefinition;
  readonly hldTopology: HldTopologySpec;
  readonly lldBlueprints: readonly LLDBlueprint[];
  readonly simulationConfig: SimulationConfig;
  readonly simulationScenarios: readonly SimulationScenario[];
  readonly experiments: readonly GeneratedExperimentSpec[];
  readonly assessments: readonly AssessmentDefinition[];
  readonly keyConcepts: readonly string[];
  readonly architectureTradeoffs: readonly string[];
  readonly failureModes: readonly string[];
  readonly bestPractices: readonly string[];
  readonly glossary: readonly GeneratedGlossaryEntry[];
  readonly provenance: readonly ArtifactProvenance[];
}

export type ValidationGate =
  | "structural"
  | "domain"
  | "cross-artifact"
  | "simulation"
  | "quality";

export type ValidationSeverity = "critical" | "high" | "medium" | "low";

export interface ValidationFinding {
  readonly id: string;
  readonly severity: ValidationSeverity;
  readonly gate: ValidationGate;
  readonly artifactType: ArtifactType | "bundle";
  readonly path: string;
  readonly message: string;
  readonly suggestion: string;
}

export interface QualityDimensionScore {
  readonly dimension:
    | "objective-coverage"
    | "artifact-completeness"
    | "terminology-consistency"
    | "assessment-alignment"
    | "explanation-clarity";
  readonly label: string;
  readonly scorePct: number;
  readonly rationale: string;
}

export interface SimulationVerificationSummary {
  readonly verified: boolean;
  readonly scenariosTested: readonly ScenarioPresetId[];
  readonly deterministicReplayVerified: boolean;
  readonly maxQueueDepthObserved: number;
  readonly sampleLatencyMsByScenario: Readonly<Record<string, number>>;
  readonly notes: readonly string[];
}

export interface ValidationReport {
  readonly schemaVersion: 1;
  readonly validatedAtIso: string;
  readonly structurallyValid: boolean;
  readonly domainValid: boolean;
  readonly crossArtifactConsistent: boolean;
  readonly simulationVerified: boolean;
  readonly qualityReviewed: boolean;
  readonly publicationBlocked: boolean;
  readonly blockingReasons: readonly string[];
  readonly overallQualityScorePct: number;
  readonly dimensions: readonly QualityDimensionScore[];
  readonly simulationSummary: SimulationVerificationSummary;
  readonly findings: readonly ValidationFinding[];
}

export interface StageExecutionRecord {
  readonly stageId: GenerationStageId;
  readonly status: StageExecutionStatus;
  readonly attemptCount: number;
  readonly startedAtIso?: string;
  readonly completedAtIso?: string;
  readonly durationMs?: number;
  readonly errorMessage?: string;
  readonly artifactIds: readonly string[];
}

export interface GenerationJobRecord {
  readonly id: string;
  readonly ownerLearnerId: string;
  readonly idempotencyKey?: string;
  readonly brief: ContentBrief;
  readonly providerId: AIProviderId;
  readonly modelId: string;
  readonly status: GenerationJobStatus;
  readonly currentStage: GenerationStageId;
  readonly stages: readonly StageExecutionRecord[];
  readonly retryCount: number;
  readonly errorMessage?: string;
  readonly usage: UsageMetadata;
  readonly activeVersionId?: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface ContentVersionRecord {
  readonly id: string;
  readonly jobId: string;
  readonly versionNumber: number;
  readonly bundle: GeneratedContentBundle;
  readonly validationReport: ValidationReport;
  readonly bundleHash: string;
  readonly createdByLearnerId: string;
  readonly createdAtIso: string;
}

export type ReviewDecisionAction =
  | "approved"
  | "rejected"
  | "changes-requested";

export interface ReviewDecisionRecord {
  readonly id: string;
  readonly jobId: string;
  readonly versionId: string;
  readonly reviewerLearnerId: string;
  readonly decision: ReviewDecisionAction;
  readonly notes: string;
  readonly createdAtIso: string;
}

export interface PublishedContentRecord {
  readonly id: string;
  readonly jobId: string;
  readonly versionId: string;
  readonly slug: string;
  readonly targetPathId: string;
  readonly targetLessonId: string;
  readonly status: "published" | "rolled-back";
  readonly publishedByLearnerId: string;
  readonly publishedAtIso: string;
  readonly rolledBackAtIso?: string;
}
