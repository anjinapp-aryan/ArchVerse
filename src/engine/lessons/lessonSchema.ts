import { z } from "zod";
import type { SimulationEventType } from "@/engine/simulation/simulationTypes";
import {
  CameraPresetSchema,
  LearningDomainIdSchema,
  ScenarioPresetIdSchema,
  ViewModeSchema,
} from "@/engines/content/shellSchema";
import {
  ChaosActionTypeSchema,
  ChaosEventPayloadSchema,
  LabParameterKeySchema,
} from "@/engine/simulation/labInterventions";
import type {
  ChapterCompletionCondition,
  LessonChaosTrigger,
  LessonGuidedExperiment,
  LessonLiveControl,
  KnowledgeCheckOption,
  LessonCameraCue,
  LessonChapter,
  LessonCompletionCondition,
  LessonDefinition,
  LessonExperiment,
  LessonKnowledgeCheck,
  LessonStep,
  LessonValidationOptions,
} from "./lessonTypes";

const SIMULATION_EVENT_TYPES: readonly [
  SimulationEventType,
  ...SimulationEventType[],
] = [
  "REQUEST_RECEIVED",
  "REQUEST_FORWARDED",
  "PROCESSING_STARTED",
  "PROCESSING_COMPLETED",
  "CACHE_LOOKUP_STARTED",
  "CACHE_HIT",
  "CACHE_MISS",
  "DATABASE_QUERY_STARTED",
  "DATABASE_QUERY_COMPLETED",
  "RESPONSE_RECEIVED",
  "RESPONSE_RETURNED",
  "NODE_FAILURE",
  "NODE_RECOVERED",
  "QUEUE_UPDATED",
  "REQUEST_DROPPED",
];

export const FlowKindSchema = z.enum([
  "synchronous-request",
  "synchronous-response",
  "asynchronous-background",
  "mixed",
]);

export const CameraCueModeSchema = z.enum([
  "overview",
  "focus-component",
  "focus-connection",
]);

export const SimulationEventTypeSchema = z.enum(SIMULATION_EVENT_TYPES);

export const LessonCameraCueSchema: z.ZodType<LessonCameraCue> = z
  .object({
    mode: CameraCueModeSchema,
    targetId: z.string().min(1).optional(),
    preset: CameraPresetSchema.optional(),
  })
  .superRefine((cue, ctx) => {
    if (
      (cue.mode === "focus-component" || cue.mode === "focus-connection") &&
      !cue.targetId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Camera cue mode "${cue.mode}" requires a targetId`,
        path: ["targetId"],
      });
    }
  });

export const KnowledgeCheckOptionSchema: z.ZodType<KnowledgeCheckOption> =
  z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    feedback: z.string().min(1),
  });

export const LessonKnowledgeCheckSchema: z.ZodType<LessonKnowledgeCheck> = z
  .object({
    id: z.string().min(1),
    question: z.string().min(1),
    options: z.array(KnowledgeCheckOptionSchema).min(2).max(5),
    correctOptionId: z.string().min(1),
    explanation: z.string().min(1),
  })
  .superRefine((quiz, ctx) => {
    const optionIds = new Set<string>();
    quiz.options.forEach((opt, index) => {
      if (optionIds.has(opt.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate knowledge check option id "${opt.id}"`,
          path: ["options", index, "id"],
        });
      }
      optionIds.add(opt.id);
    });

    if (!optionIds.has(quiz.correctOptionId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `correctOptionId "${quiz.correctOptionId}" not found in options`,
        path: ["correctOptionId"],
      });
    }
  });

export const ChapterCompletionConditionSchema: z.ZodType<ChapterCompletionCondition> =
  z.object({
    kind: z.enum(["steps-or-quiz", "all-steps-visited"]),
    requiredStepIds: z.array(z.string().min(1)).min(1),
    requiresKnowledgeCheck: z.boolean().optional(),
  });

export const LessonCompletionConditionSchema: z.ZodType<LessonCompletionCondition> =
  z.object({
    minimumChaptersCompleted: z.number().int().positive(),
    requiredChapterIds: z.array(z.string().min(1)).min(1),
    allowReplayAfterCompletion: z.boolean(),
  });

export const LessonStepSchema: z.ZodType<LessonStep> = z
  .object({
    id: z.string().min(1),
    chapterId: z.string().min(1),
    order: z.number().int().positive(),
    title: z.string().min(1),
    startMs: z.number().finite().nonnegative(),
    endMs: z.number().finite().positive(),
    summary: z.string().min(1),
    deepDive: z.string().min(1),
    keyTakeaways: z.array(z.string().min(1)).min(1),
    highlightComponentIds: z.array(z.string().min(1)).min(1),
    highlightConnectionIds: z.array(z.string().min(1)),
    primaryComponentId: z.string().min(1),
    flowKind: FlowKindSchema,
    cameraCue: LessonCameraCueSchema,
    eventTypes: z.array(SimulationEventTypeSchema).min(1),
    inspectHint: z.string().min(1).optional(),
  })
  .refine((step) => step.endMs > step.startMs, {
    message: "Lesson step endMs must be greater than startMs",
    path: ["endMs"],
  });

export const LessonChapterSchema: z.ZodType<LessonChapter> = z
  .object({
    id: z.string().min(1),
    order: z.number().int().positive(),
    title: z.string().min(1),
    startMs: z.number().finite().nonnegative(),
    endMs: z.number().finite().positive(),
    summary: z.string().min(1),
    focusArea: z.string().min(1),
    steps: z.array(LessonStepSchema).min(1),
    knowledgeCheck: LessonKnowledgeCheckSchema.optional(),
    completionCondition: ChapterCompletionConditionSchema,
  })
  .refine((chapter) => chapter.endMs > chapter.startMs, {
    message: "Lesson chapter endMs must be greater than startMs",
    path: ["endMs"],
  });

export const LessonExperimentSchema: z.ZodType<LessonExperiment> = z.object({
  scenarioId: ScenarioPresetIdSchema,
  title: z.string().min(1),
  whatToWatch: z.string().min(1),
  expectedImpact: z.string().min(1),
  recommendedInspectTimeMs: z.number().finite().nonnegative(),
  focusComponentIds: z.array(z.string().min(1)).optional(),
  focusConnectionIds: z.array(z.string().min(1)).optional(),
});

export const LessonLiveControlSchema: z.ZodType<LessonLiveControl> = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    unit: z.string(),
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().finite().positive(),
    defaultValue: z.number().finite(),
    parameterKey: LabParameterKeySchema,
    targetNodeId: z.string().min(1).optional(),
  })
  .superRefine((control, ctx) => {
    if (control.max <= control.min) {
      ctx.addIssue({ code: "custom", message: "max must exceed min", path: ["max"] });
    }
    if (control.defaultValue < control.min || control.defaultValue > control.max) {
      ctx.addIssue({
        code: "custom",
        message: "defaultValue must lie within [min, max]",
        path: ["defaultValue"],
      });
    }
    if (control.parameterKey === "workerCount" && !control.targetNodeId) {
      ctx.addIssue({
        code: "custom",
        message: "workerCount controls require a targetNodeId",
        path: ["targetNodeId"],
      });
    }
  });

export const LessonChaosTriggerSchema: z.ZodType<LessonChaosTrigger> = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    severity: z.enum(["warning", "critical"]),
    actionType: ChaosActionTypeSchema,
    targetId: z.string().min(1).optional(),
    durationMs: z.number().finite().positive(),
    cooldownMs: z.number().finite().positive().optional(),
    payload: ChaosEventPayloadSchema.optional(),
  })
  .superRefine((trigger, ctx) => {
    if (trigger.cooldownMs !== undefined && trigger.cooldownMs < trigger.durationMs) {
      ctx.addIssue({
        code: "custom",
        message: "cooldownMs must be >= durationMs",
        path: ["cooldownMs"],
      });
    }
    const needsTarget =
      trigger.actionType === "KILL_NODE" ||
      trigger.actionType === "INJECT_LATENCY" ||
      trigger.actionType === "SEVER_LINK";
    if (needsTarget && !trigger.targetId) {
      ctx.addIssue({
        code: "custom",
        message: `Chaos action "${trigger.actionType}" requires a targetId`,
        path: ["targetId"],
      });
    }
  });

export const LessonGuidedExperimentSchema: z.ZodType<LessonGuidedExperiment> =
  z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    instruction: z.string().min(1),
    expectedOutcome: z.string().min(1),
    highlightControlId: z.string().min(1).optional(),
    chapterId: z.string().min(1).optional(),
  });

export const LessonDefinitionSchema: z.ZodType<LessonDefinition> = z
  .object({
    id: z.string().min(1),
    sheetCode: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().min(1),
    description: z.string().min(1),
    domain: LearningDomainIdSchema,
    mode: ViewModeSchema,
    durationMs: z.number().finite().positive(),
    learningObjectives: z.array(z.string().min(1)).min(1),
    componentIds: z.array(z.string().min(1)).min(1),
    connectionIds: z.array(z.string().min(1)).min(1),
    chapters: z.array(LessonChapterSchema).min(1),
    experiments: z.array(LessonExperimentSchema).min(1),
    completionCondition: LessonCompletionConditionSchema,
    liveControls: z.array(LessonLiveControlSchema).default([]),
    chaosTriggers: z.array(LessonChaosTriggerSchema).default([]),
    guidedExperiments: z.array(LessonGuidedExperimentSchema).default([]),
  })
  .superRefine((lesson, ctx) => {
    const labIds = new Set<string>();
    const labEntries: Array<readonly [string, string, number]> = [
      ...lesson.liveControls.map((c, i) => ["liveControls", c.id, i] as const),
      ...lesson.chaosTriggers.map((c, i) => ["chaosTriggers", c.id, i] as const),
    ];
    for (const [field, id, index] of labEntries) {
      if (labIds.has(id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate lab control id "${id}"`,
          path: [field, index, "id"],
        });
      }
      labIds.add(id);
    }
    const lessonChapterIds = new Set(lesson.chapters.map((c) => c.id));
    const experimentIds = new Set<string>();
    lesson.guidedExperiments.forEach((exp, index) => {
      if (experimentIds.has(exp.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate guided experiment id "${exp.id}"`,
          path: ["guidedExperiments", index, "id"],
        });
      }
      experimentIds.add(exp.id);
      if (exp.highlightControlId && !labIds.has(exp.highlightControlId)) {
        ctx.addIssue({
          code: "custom",
          message: `Guided experiment "${exp.id}" highlights unknown control "${exp.highlightControlId}"`,
          path: ["guidedExperiments", index, "highlightControlId"],
        });
      }
      if (exp.chapterId && !lessonChapterIds.has(exp.chapterId)) {
        ctx.addIssue({
          code: "custom",
          message: `Guided experiment "${exp.id}" references unknown chapter "${exp.chapterId}"`,
          path: ["guidedExperiments", index, "chapterId"],
        });
      }
    });

    const componentSet = new Set<string>();
    lesson.componentIds.forEach((id, index) => {
      if (componentSet.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate componentId "${id}" in lesson`,
          path: ["componentIds", index],
        });
      }
      componentSet.add(id);
    });

    const connectionSet = new Set<string>();
    lesson.connectionIds.forEach((id, index) => {
      if (connectionSet.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate connectionId "${id}" in lesson`,
          path: ["connectionIds", index],
        });
      }
      connectionSet.add(id);
    });

    const chapterIds = new Set<string>();
    const stepIds = new Set<string>();
    const quizIds = new Set<string>();
    let prevChapterEnd = 0;

    lesson.chapters.forEach((chapter, cIdx) => {
      if (chapterIds.has(chapter.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate chapter id "${chapter.id}"`,
          path: ["chapters", cIdx, "id"],
        });
      }
      chapterIds.add(chapter.id);

      if (chapter.startMs !== prevChapterEnd) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Chapter "${chapter.id}" startMs (${chapter.startMs}) must align contiguously with previous endMs (${prevChapterEnd})`,
          path: ["chapters", cIdx, "startMs"],
        });
      }
      if (chapter.endMs > lesson.durationMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Chapter "${chapter.id}" endMs exceeds lesson durationMs (${lesson.durationMs})`,
          path: ["chapters", cIdx, "endMs"],
        });
      }
      prevChapterEnd = chapter.endMs;

      if (chapter.knowledgeCheck) {
        if (quizIds.has(chapter.knowledgeCheck.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate knowledgeCheck id "${chapter.knowledgeCheck.id}"`,
            path: ["chapters", cIdx, "knowledgeCheck", "id"],
          });
        }
        quizIds.add(chapter.knowledgeCheck.id);
      }

      const chapterStepIds = new Set<string>();
      let prevStepEnd = chapter.startMs;

      chapter.steps.forEach((step, sIdx) => {
        if (stepIds.has(step.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate step id "${step.id}"`,
            path: ["chapters", cIdx, "steps", sIdx, "id"],
          });
        }
        stepIds.add(step.id);
        chapterStepIds.add(step.id);

        if (step.chapterId !== chapter.id) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Step "${step.id}" chapterId "${step.chapterId}" must match parent chapter "${chapter.id}"`,
            path: ["chapters", cIdx, "steps", sIdx, "chapterId"],
          });
        }

        if (step.startMs !== prevStepEnd) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Step "${step.id}" startMs (${step.startMs}) must align contiguously with previous (${prevStepEnd})`,
            path: ["chapters", cIdx, "steps", sIdx, "startMs"],
          });
        }
        if (step.endMs > chapter.endMs) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Step "${step.id}" endMs exceeds chapter "${chapter.id}" endMs (${chapter.endMs})`,
            path: ["chapters", cIdx, "steps", sIdx, "endMs"],
          });
        }
        prevStepEnd = step.endMs;

        if (!componentSet.has(step.primaryComponentId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Unknown primaryComponentId "${step.primaryComponentId}"`,
            path: ["chapters", cIdx, "steps", sIdx, "primaryComponentId"],
          });
        }

        step.highlightComponentIds.forEach((compId, hIdx) => {
          if (!componentSet.has(compId)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Unknown highlightComponentId "${compId}"`,
              path: ["chapters", cIdx, "steps", sIdx, "highlightComponentIds", hIdx],
            });
          }
        });

        step.highlightConnectionIds.forEach((connId, hIdx) => {
          if (!connectionSet.has(connId)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Unknown highlightConnectionId "${connId}"`,
              path: [
                "chapters",
                cIdx,
                "steps",
                sIdx,
                "highlightConnectionIds",
                hIdx,
              ],
            });
          }
        });

        if (
          step.cameraCue.mode === "focus-component" &&
          step.cameraCue.targetId &&
          !componentSet.has(step.cameraCue.targetId)
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Unknown cameraCue target component "${step.cameraCue.targetId}"`,
            path: ["chapters", cIdx, "steps", sIdx, "cameraCue", "targetId"],
          });
        }
        if (
          step.cameraCue.mode === "focus-connection" &&
          step.cameraCue.targetId &&
          !connectionSet.has(step.cameraCue.targetId)
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Unknown cameraCue target connection "${step.cameraCue.targetId}"`,
            path: ["chapters", cIdx, "steps", sIdx, "cameraCue", "targetId"],
          });
        }
      });

      if (prevStepEnd !== chapter.endMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Steps in chapter "${chapter.id}" end at ${prevStepEnd}ms instead of chapter endMs ${chapter.endMs}ms`,
          path: ["chapters", cIdx, "steps"],
        });
      }

      chapter.completionCondition.requiredStepIds.forEach((reqStepId, rIdx) => {
        if (!chapterStepIds.has(reqStepId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Required completion step "${reqStepId}" does not belong to chapter "${chapter.id}"`,
            path: ["chapters", cIdx, "completionCondition", "requiredStepIds", rIdx],
          });
        }
      });
    });

    if (prevChapterEnd !== lesson.durationMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Chapters end at ${prevChapterEnd}ms instead of lesson durationMs ${lesson.durationMs}ms`,
        path: ["chapters"],
      });
    }

    lesson.completionCondition.requiredChapterIds.forEach((reqChId, idx) => {
      if (!chapterIds.has(reqChId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Required chapter "${reqChId}" not found in lesson`,
          path: ["completionCondition", "requiredChapterIds", idx],
        });
      }
    });

    const experimentScenarios = new Set<string>();
    lesson.experiments.forEach((exp, idx) => {
      if (experimentScenarios.has(exp.scenarioId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate experiment scenarioId "${exp.scenarioId}"`,
          path: ["experiments", idx, "scenarioId"],
        });
      }
      experimentScenarios.add(exp.scenarioId);
      exp.focusComponentIds?.forEach((compId, cIdx) => {
        if (!componentSet.has(compId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Experiment "${exp.scenarioId}" references unknown component "${compId}"`,
            path: ["experiments", idx, "focusComponentIds", cIdx],
          });
        }
      });
      exp.focusConnectionIds?.forEach((connId, cIdx) => {
        if (!connectionSet.has(connId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Experiment "${exp.scenarioId}" references unknown connection "${connId}"`,
            path: ["experiments", idx, "focusConnectionIds", cIdx],
          });
        }
      });
    });
  });

/**
 * Parses and cross-validates a declarative `LessonDefinition` against optional
 * simulation topology node/connection IDs and timeline duration.
 */
export function validateLessonDefinition(
  input: unknown,
  options?: LessonValidationOptions
): LessonDefinition {
  const parsed = LessonDefinitionSchema.parse(input);

  if (
    options?.expectedDurationMs !== undefined &&
    parsed.durationMs !== options.expectedDurationMs
  ) {
    throw new Error(
      `Lesson "${parsed.id}" durationMs (${parsed.durationMs}) does not match expected ${options.expectedDurationMs}`
    );
  }

  if (options?.validComponentIds) {
    const validSet = new Set(options.validComponentIds);
    for (const componentId of parsed.componentIds) {
      if (!validSet.has(componentId)) {
        throw new Error(
          `Lesson "${parsed.id}" references unknown topology component "${componentId}"`
        );
      }
    }
  }

  if (options?.validConnectionIds) {
    const validSet = new Set(options.validConnectionIds);
    for (const connectionId of parsed.connectionIds) {
      if (!validSet.has(connectionId)) {
        throw new Error(
          `Lesson "${parsed.id}" references unknown topology connection "${connectionId}"`
        );
      }
    }
  }

  return parsed;
}
