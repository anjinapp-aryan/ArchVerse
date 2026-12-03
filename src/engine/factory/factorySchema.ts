import { z } from "zod";
import {
  AssessmentDefinitionSchema,
  CurriculumLessonDefinitionSchema,
  DifficultyLevelSchema,
  IsoDatetimeStringSchema,
} from "@/engine/learning/learningSchema";
import { LessonDefinitionSchema } from "@/engine/lessons/lessonSchema";
import { LLDBlueprintSchema } from "@/engine/lld/lldSchema";
import {
  ConnectionRoutingStyleSchema,
  PrimitiveTypeSchema,
} from "@/engine/primitives/primitiveSchema";
import {
  SimulationConfigSchema,
  SimulationScenarioSchema,
} from "@/engine/simulation/simulationSchema";
import {
  LearningDomainIdSchema,
  ScenarioPresetIdSchema,
} from "@/engines/content/shellSchema";
import type {
  ContentBrief,
  CurriculumPlanProposal,
  GeneratedContentBundle,
  GeneratedExperimentSpec,
  GeneratedGlossaryEntry,
  GenerationScopeConfig,
  HldAnnotationSpec,
  HldConnectionSpec,
  HldPrimitiveSpec,
  HldTopologySpec,
  ReviewDecisionAction,
  ValidationReport,
} from "./factoryTypes";
import { containsUnsafeMarkupOrScript } from "./sanitizer";

const SafeSlugSchema = z
  .string()
  .min(3)
  .max(96)
  .regex(/^[a-z0-9][a-z0-9-]*$/, {
    message: "Identifier must be lowercase alphanumeric kebab-case",
  });

const SafeShortTextSchema = z
  .string()
  .trim()
  .min(2)
  .max(200)
  .refine((v) => !containsUnsafeMarkupOrScript(v), {
    message: "Text contains disallowed markup or script syntax",
  });

const SafeLongTextSchema = z
  .string()
  .trim()
  .min(4)
  .max(2000)
  .refine((v) => !containsUnsafeMarkupOrScript(v), {
    message: "Text contains disallowed markup or script syntax",
  });

export const AIProviderIdSchema = z.enum([
  "mock",
  "ollama",
  "openai-compatible",
  "gemini",
]);

export const TechnicalDepthSchema = z.enum([
  "introductory",
  "practical",
  "deep-dive",
]);

export const GenerationStageIdSchema = z.enum([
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
]);

export const ArtifactTypeSchema = z.enum([
  "curriculum-plan",
  "lesson-definition",
  "hld-topology",
  "lld-blueprint",
  "simulation-config",
  "experiments-pack",
  "assessment-pack",
  "glossary-pack",
]);

export const GenerationScopeConfigSchema: z.ZodType<GenerationScopeConfig> =
  z.object({
    includeHld: z.boolean().default(true),
    includeLld: z.boolean().default(true),
    includeSimulation: z.boolean().default(true),
    includeExperiments: z.boolean().default(true),
    includeAssessments: z.boolean().default(true),
  });

export const ContentBriefSchema: z.ZodType<ContentBrief> = z.object({
  id: SafeSlugSchema.optional(),
  topic: SafeShortTextSchema,
  domain: LearningDomainIdSchema,
  difficulty: DifficultyLevelSchema,
  targetPathId: z.string().trim().min(2).max(96),
  learningObjectives: z.array(SafeShortTextSchema).min(1).max(8),
  prerequisiteConcepts: z.array(SafeShortTextSchema).max(8).default([]),
  targetDurationMinutes: z.number().int().min(10).max(180),
  technicalDepth: TechnicalDepthSchema,
  desiredConcepts: z.array(SafeShortTextSchema).min(1).max(12),
  scope: GenerationScopeConfigSchema,
  hldFocusNote: SafeLongTextSchema.optional(),
  lldFocusNote: SafeLongTextSchema.optional(),
  simulationFocusNote: SafeLongTextSchema.optional(),
  assessmentFocusNote: SafeLongTextSchema.optional(),
  constraints: z.array(SafeShortTextSchema).max(10).default([]),
  preferredProvider: AIProviderIdSchema.optional(),
  preferredModel: z.string().trim().min(1).max(120).optional(),
});

export const HldPrimitiveSpecSchema: z.ZodType<HldPrimitiveSpec> = z.object({
  id: SafeSlugSchema,
  type: PrimitiveTypeSchema,
  displayName: SafeShortTextSchema,
  responsibility: SafeLongTextSchema,
  failureBehavior: SafeLongTextSchema,
  position: z.tuple([
    z.number().finite().min(-40).max(40),
    z.number().finite().min(-5).max(15),
    z.number().finite().min(-40).max(40),
  ]),
  simulationNodeId: SafeSlugSchema,
});

export const HldConnectionSpecSchema: z.ZodType<HldConnectionSpec> = z.object({
  id: SafeSlugSchema,
  sourcePrimitiveId: SafeSlugSchema,
  sourcePortId: z.string().min(1).max(64),
  targetPrimitiveId: SafeSlugSchema,
  targetPortId: z.string().min(1).max(64),
  routingStyle: ConnectionRoutingStyleSchema,
  direction: z.enum(["unidirectional", "bidirectional"]),
  label: SafeShortTextSchema,
  semantics: SafeLongTextSchema,
  simulationConnectionId: SafeSlugSchema,
});

export const HldAnnotationSpecSchema: z.ZodType<HldAnnotationSpec> = z.object({
  number: z.number().int().min(1).max(20),
  label: SafeShortTextSchema,
  anchorPrimitiveId: SafeSlugSchema,
});

export const HldTopologySpecSchema: z.ZodType<HldTopologySpec> = z.object({
  id: SafeSlugSchema,
  title: SafeShortTextSchema,
  description: SafeLongTextSchema,
  primitives: z.array(HldPrimitiveSpecSchema).min(3).max(16),
  connections: z.array(HldConnectionSpecSchema).min(2).max(28),
  annotations: z.array(HldAnnotationSpecSchema).min(1).max(16),
});

export const GeneratedGlossaryEntrySchema: z.ZodType<GeneratedGlossaryEntry> =
  z.object({
    term: SafeShortTextSchema,
    definition: SafeLongTextSchema,
    relatedComponentIds: z.array(SafeSlugSchema).max(10),
  });

export const GeneratedExperimentSpecSchema: z.ZodType<GeneratedExperimentSpec> =
  z.object({
    id: SafeSlugSchema,
    scenarioId: ScenarioPresetIdSchema,
    title: SafeShortTextSchema,
    baselineSummary: SafeLongTextSchema,
    changedParameter: SafeShortTextSchema,
    expectedBehavior: SafeLongTextSchema,
    observableEffects: z.array(SafeShortTextSchema).min(1).max(6),
    recoveryProcedure: SafeLongTextSchema,
    learningObjective: SafeShortTextSchema,
  });

export const CurriculumPlanProposalSchema: z.ZodType<CurriculumPlanProposal> =
  z.object({
    targetPathId: SafeSlugSchema,
    targetPathTitle: SafeShortTextSchema,
    courseId: SafeSlugSchema,
    courseTitle: SafeShortTextSchema,
    moduleId: SafeSlugSchema,
    moduleTitle: SafeShortTextSchema,
    moduleDescription: SafeLongTextSchema,
    lessonOrder: z.number().int().min(1).max(100),
    curriculumLesson: CurriculumLessonDefinitionSchema,
  });

export const ArtifactProvenanceSchema = z.object({
  artifactId: z.string().min(1).max(120),
  artifactType: ArtifactTypeSchema,
  schemaVersion: z.literal(1),
  contentVersion: z.number().int().positive(),
  jobId: z.string().min(1).max(120),
  providerId: AIProviderIdSchema,
  modelId: z.string().min(1).max(120),
  validationStatus: z.enum(["valid", "invalid", "pending"]),
  createdAtIso: IsoDatetimeStringSchema,
  contentHash: z.string().min(8).max(128),
});

export const GeneratedContentBundleSchema: z.ZodType<GeneratedContentBundle> =
  z.object({
    schemaVersion: z.literal(1),
    bundleId: SafeSlugSchema,
    slug: SafeSlugSchema,
    brief: ContentBriefSchema,
    curriculumPlan: CurriculumPlanProposalSchema,
    lessonDefinition: LessonDefinitionSchema,
    hldTopology: HldTopologySpecSchema,
    lldBlueprints: z.array(LLDBlueprintSchema).max(4),
    simulationConfig: SimulationConfigSchema,
    simulationScenarios: z.array(SimulationScenarioSchema).min(1).max(5),
    experiments: z.array(GeneratedExperimentSpecSchema).max(6),
    assessments: z.array(AssessmentDefinitionSchema).max(4),
    keyConcepts: z.array(SafeShortTextSchema).min(2).max(12),
    architectureTradeoffs: z.array(SafeLongTextSchema).min(1).max(8),
    failureModes: z.array(SafeLongTextSchema).min(1).max(8),
    bestPractices: z.array(SafeLongTextSchema).min(1).max(8),
    glossary: z.array(GeneratedGlossaryEntrySchema).min(1).max(16),
    provenance: z.array(ArtifactProvenanceSchema).min(1).max(24),
  });

export const ValidationReportSchema: z.ZodType<ValidationReport> = z.object({
  schemaVersion: z.literal(1),
  validatedAtIso: IsoDatetimeStringSchema,
  structurallyValid: z.boolean(),
  domainValid: z.boolean(),
  crossArtifactConsistent: z.boolean(),
  simulationVerified: z.boolean(),
  qualityReviewed: z.boolean(),
  publicationBlocked: z.boolean(),
  blockingReasons: z.array(z.string().min(1)),
  overallQualityScorePct: z.number().min(0).max(100),
  dimensions: z.array(
    z.object({
      dimension: z.enum([
        "objective-coverage",
        "artifact-completeness",
        "terminology-consistency",
        "assessment-alignment",
        "explanation-clarity",
      ]),
      label: z.string().min(1),
      scorePct: z.number().min(0).max(100),
      rationale: z.string().min(1),
    })
  ),
  simulationSummary: z.object({
    verified: z.boolean(),
    scenariosTested: z.array(ScenarioPresetIdSchema),
    deterministicReplayVerified: z.boolean(),
    maxQueueDepthObserved: z.number().nonnegative(),
    sampleLatencyMsByScenario: z.record(z.string(), z.number().finite()),
    notes: z.array(z.string().min(1)),
  }),
  findings: z.array(
    z.object({
      id: z.string().min(1),
      severity: z.enum(["critical", "high", "medium", "low"]),
      gate: z.enum([
        "structural",
        "domain",
        "cross-artifact",
        "simulation",
        "quality",
      ]),
      artifactType: z.union([ArtifactTypeSchema, z.literal("bundle")]),
      path: z.string().min(1),
      message: z.string().min(1),
      suggestion: z.string().min(1),
    })
  ),
});

export const CreateJobInputSchema = z.object({
  brief: ContentBriefSchema,
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  autoRun: z.boolean().optional(),
});

export const RegenerateStagesInputSchema = z.object({
  stages: z.array(GenerationStageIdSchema).min(1).max(11),
  preferredProvider: AIProviderIdSchema.optional(),
  preferredModel: z.string().trim().min(1).max(120).optional(),
});

export const ReviewDecisionInputSchema: z.ZodType<{
  readonly versionId?: string;
  readonly decision: ReviewDecisionAction;
  readonly notes: string;
}> = z.object({
  versionId: z.string().min(1).max(120).optional(),
  decision: z.enum(["approved", "rejected", "changes-requested"]),
  notes: SafeLongTextSchema,
});

export const PublishVersionInputSchema = z.object({
  versionId: z.string().min(1).max(120).optional(),
});
