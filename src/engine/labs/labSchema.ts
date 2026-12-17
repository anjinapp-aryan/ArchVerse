import { z } from "zod";
import { LessonKnowledgeCheckSchema } from "@/engine/lessons/lessonSchema";
import type {
  LabChaosDef,
  LabDefinition,
  LabExplanation,
  LabGuidedExperiment,
  LabKernel,
  LabMetricDef,
  LabParameterDef,
  LabSweepDef,
} from "./labTypes";

export const LabParameterDefSchema: z.ZodType<LabParameterDef> = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    unit: z.string(),
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().finite().positive(),
    defaultValue: z.number().finite(),
    kind: z.enum(["range", "toggle", "select"]).optional(),
    options: z
      .array(z.object({ value: z.number().finite(), label: z.string().min(1) }))
      .min(2)
      .optional(),
    description: z.string().min(1).optional(),
  })
  .superRefine((p, ctx) => {
    if (p.max <= p.min) {
      ctx.addIssue({ code: "custom", message: "max must exceed min", path: ["max"] });
    }
    if (p.defaultValue < p.min || p.defaultValue > p.max) {
      ctx.addIssue({ code: "custom", message: "defaultValue outside [min, max]", path: ["defaultValue"] });
    }
    if (p.kind === "toggle" && (p.min !== 0 || p.max !== 1)) {
      ctx.addIssue({ code: "custom", message: "toggle parameters use min 0 / max 1", path: ["kind"] });
    }
    if (p.kind === "select") {
      if (!p.options) {
        ctx.addIssue({ code: "custom", message: "select parameters require options", path: ["options"] });
      } else if (!p.options.some((o) => o.value === p.defaultValue)) {
        ctx.addIssue({ code: "custom", message: "select defaultValue must be an option", path: ["defaultValue"] });
      }
    }
  });

export const LabChaosDefSchema: z.ZodType<LabChaosDef> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  severity: z.enum(["warning", "critical"]),
  actionId: z.string().min(1),
  durationMs: z.number().finite().positive(),
  cooldownMs: z.number().finite().nonnegative().optional(),
  targetId: z.string().min(1).optional(),
  magnitude: z.number().finite().positive().optional(),
  description: z.string().min(1).optional(),
});

export const LabMetricDefSchema: z.ZodType<LabMetricDef> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  unit: z.string(),
  betterWhen: z.enum(["lower", "higher"]),
  sparkline: z.boolean().optional(),
});

export const LabGuidedExperimentSchema: z.ZodType<LabGuidedExperiment> =
  z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    instruction: z.string().min(1),
    expectedOutcome: z.string().min(1),
    highlightControlId: z.string().min(1).optional(),
    setup: z
      .object({
        parameters: z.record(z.string(), z.number().finite()).optional(),
        chaos: z
          .array(z.object({ chaosId: z.string().min(1), atMs: z.number().finite().nonnegative() }))
          .optional(),
      })
      .optional(),
    watchMetricIds: z.array(z.string().min(1)).optional(),
  });

export const LabExplanationSchema: z.ZodType<LabExplanation> = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
});

export const LabSweepDefSchema: z.ZodType<LabSweepDef> = z.object({
  parameterId: z.string().min(1),
  values: z.array(z.number().finite()).min(2).max(12),
  metricIds: z.array(z.string().min(1)).min(1),
});

export const LabDefinitionSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().min(1),
    summary: z.string().min(1),
    kernelId: z.string().min(1),
    seed: z.number().int(),
    durationMs: z.number().finite().positive(),
    tickMs: z.number().finite().positive(),
    historyLimit: z.number().int().positive().max(2_000).default(240),
    parameters: z.array(LabParameterDefSchema).default([]),
    chaosTriggers: z.array(LabChaosDefSchema).default([]),
    metrics: z.array(LabMetricDefSchema).min(1),
    guidedExperiments: z.array(LabGuidedExperimentSchema).default([]),
    explanations: z.array(LabExplanationSchema).default([]),
    knowledgeChecks: z.array(LessonKnowledgeCheckSchema).default([]),
    sweeps: z.array(LabSweepDefSchema).default([]),
    learningObjectives: z.array(z.string().min(1)).default([]),
  })
  .superRefine((lab, ctx) => {
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: "custom", message, path });
    if (lab.tickMs > lab.durationMs) issue("tickMs exceeds durationMs", ["tickMs"]);

    const unique = (ids: readonly string[], field: string) => {
      const seen = new Set<string>();
      ids.forEach((id, i) => {
        if (seen.has(id)) issue(`Duplicate ${field} id "${id}"`, [field, i, "id"]);
        seen.add(id);
      });
      return seen;
    };
    const paramIds = unique(lab.parameters.map((p) => p.id), "parameters");
    const chaosIds = unique(lab.chaosTriggers.map((c) => c.id), "chaosTriggers");
    const metricIds = unique(lab.metrics.map((m) => m.id), "metrics");
    unique(lab.guidedExperiments.map((e) => e.id), "guidedExperiments");
    unique(lab.knowledgeChecks.map((k) => k.id), "knowledgeChecks");
    for (const id of chaosIds) {
      if (paramIds.has(id)) issue(`Control id "${id}" used by both a parameter and a chaos trigger`, ["chaosTriggers"]);
    }

    lab.guidedExperiments.forEach((exp, i) => {
      if (exp.highlightControlId && !paramIds.has(exp.highlightControlId) && !chaosIds.has(exp.highlightControlId)) {
        issue(`Experiment "${exp.id}" highlights unknown control "${exp.highlightControlId}"`, ["guidedExperiments", i, "highlightControlId"]);
      }
      for (const key of Object.keys(exp.setup?.parameters ?? {})) {
        if (!paramIds.has(key)) issue(`Experiment "${exp.id}" sets unknown parameter "${key}"`, ["guidedExperiments", i, "setup"]);
      }
      exp.setup?.chaos?.forEach((c, j) => {
        if (!chaosIds.has(c.chaosId)) issue(`Experiment "${exp.id}" uses unknown chaos "${c.chaosId}"`, ["guidedExperiments", i, "setup", "chaos", j]);
        if (c.atMs >= lab.durationMs) issue("chaos atMs beyond durationMs", ["guidedExperiments", i, "setup", "chaos", j]);
      });
      exp.watchMetricIds?.forEach((m, j) => {
        if (!metricIds.has(m)) issue(`Experiment "${exp.id}" watches unknown metric "${m}"`, ["guidedExperiments", i, "watchMetricIds", j]);
      });
    });
    lab.sweeps.forEach((sweep, i) => {
      if (!paramIds.has(sweep.parameterId)) issue(`Sweep parameter "${sweep.parameterId}" unknown`, ["sweeps", i]);
      sweep.metricIds.forEach((m) => {
        if (!metricIds.has(m)) issue(`Sweep metric "${m}" unknown`, ["sweeps", i]);
      });
    });
  });

/** Parses a lab and, when a kernel is given, cross-checks ids against it. */
export function validateLabDefinition(input: unknown, kernel?: LabKernel): LabDefinition {
  const lab: LabDefinition = LabDefinitionSchema.parse(input);
  if (kernel) {
    if (kernel.id !== lab.kernelId) {
      throw new Error(`Lab "${lab.id}" expects kernel "${lab.kernelId}", got "${kernel.id}"`);
    }
    const params = new Set(kernel.parameterIds);
    const actions = new Set(kernel.chaosActions);
    const metrics = new Set(kernel.metricIds);
    for (const p of lab.parameters) {
      if (!params.has(p.id)) throw new Error(`Lab "${lab.id}" parameter "${p.id}" not supported by kernel "${kernel.id}"`);
    }
    for (const c of lab.chaosTriggers) {
      if (!actions.has(c.actionId)) throw new Error(`Lab "${lab.id}" chaos action "${c.actionId}" not supported by kernel "${kernel.id}"`);
    }
    for (const m of lab.metrics) {
      if (!metrics.has(m.id)) throw new Error(`Lab "${lab.id}" metric "${m.id}" not produced by kernel "${kernel.id}"`);
    }
  }
  return lab;
}
