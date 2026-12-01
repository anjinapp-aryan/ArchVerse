import { describe, expect, it } from "vitest";
import {
  REQUEST_JOURNEY_COMPONENT_IDS,
  REQUEST_JOURNEY_CONNECTION_IDS,
  REQUEST_JOURNEY_LESSON,
  type LessonDefinition,
  validateLessonDefinition,
} from "@/engine/lessons";
import {
  REQUEST_JOURNEY_SCENARIO_LIST,
  REQUEST_JOURNEY_SCENARIOS,
  REQUEST_JOURNEY_SIM_CONFIG,
} from "@/engine/simulation/lessonTopologies";
import type { SimulationEventType } from "@/engine/simulation/simulationTypes";
import type { ScenarioPresetId } from "@/engines/content/shellSchema";

const VALID_EVENT_TYPES = new Set<SimulationEventType>([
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
]);

type DeepMutable<T> = {
  -readonly [K in keyof T]: DeepMutable<T[K]>;
};

function cloneLesson(): DeepMutable<LessonDefinition> {
  return structuredClone(REQUEST_JOURNEY_LESSON) as DeepMutable<LessonDefinition>;
}

describe("ArchVerse Phase 5 Lesson Definition & Schema Validation", () => {
  it("validates REQUEST_JOURNEY_LESSON strictly with 11 chapters, 22 contiguous steps [0..24000], >=6 quizzes, and 5 experiments", () => {
    const simNodeIds = REQUEST_JOURNEY_SIM_CONFIG.nodes.map((n) => n.id);
    const simConnIds = REQUEST_JOURNEY_SIM_CONFIG.connections.map((c) => c.id);

    const validated = validateLessonDefinition(REQUEST_JOURNEY_LESSON, {
      validComponentIds: simNodeIds,
      validConnectionIds: simConnIds,
      expectedDurationMs: REQUEST_JOURNEY_SIM_CONFIG.durationMs,
    });

    expect(validated.id).toBe("lesson-request-journey");
    expect(validated.sheetCode).toBe("AV-L01-RJ");
    expect(validated.domain).toBe("distributed-systems");
    expect(validated.mode).toBe("hld");
    expect(validated.durationMs).toBe(24_000);

    // 14 topology nodes & 19 conduits
    expect(validated.componentIds).toEqual(REQUEST_JOURNEY_COMPONENT_IDS);
    expect(validated.connectionIds).toEqual(REQUEST_JOURNEY_CONNECTION_IDS);
    expect(validated.componentIds).toHaveLength(14);
    expect(validated.connectionIds).toHaveLength(19);

    // 11 chapters contiguous across [0, 24000]
    expect(validated.chapters).toHaveLength(11);
    const chapterIds = new Set<string>();
    const stepIds = new Set<string>();
    const quizIds = new Set<string>();
    const allSteps = validated.chapters.flatMap((ch) => ch.steps);

    let expectedChapterStart = 0;
    for (let i = 0; i < validated.chapters.length; i++) {
      const ch = validated.chapters[i]!;
      expect(chapterIds.has(ch.id)).toBe(false);
      chapterIds.add(ch.id);
      expect(ch.order).toBe(i + 1);
      expect(ch.startMs).toBe(expectedChapterStart);
      expect(ch.endMs).toBeGreaterThan(ch.startMs);
      expectedChapterStart = ch.endMs;

      if (ch.knowledgeCheck) {
        expect(quizIds.has(ch.knowledgeCheck.id)).toBe(false);
        quizIds.add(ch.knowledgeCheck.id);
        const optionIds = new Set(ch.knowledgeCheck.options.map((o) => o.id));
        expect(optionIds.size).toBe(ch.knowledgeCheck.options.length);
        expect(optionIds.has(ch.knowledgeCheck.correctOptionId)).toBe(true);
      }
    }
    expect(expectedChapterStart).toBe(24_000);
    expect(chapterIds.size).toBe(11);

    // 22 contiguous steps across [0, 24000]
    expect(allSteps).toHaveLength(22);
    const simNodeSet = new Set(simNodeIds);
    const simConnSet = new Set(simConnIds);
    let expectedStepStart = 0;

    for (const step of allSteps) {
      expect(stepIds.has(step.id)).toBe(false);
      stepIds.add(step.id);

      expect(step.startMs).toBe(expectedStepStart);
      expect(step.endMs).toBeGreaterThan(step.startMs);
      expectedStepStart = step.endMs;

      expect(simNodeSet.has(step.primaryComponentId)).toBe(true);
      expect(step.highlightComponentIds.length).toBeGreaterThan(0);
      for (const compId of step.highlightComponentIds) {
        expect(simNodeSet.has(compId)).toBe(true);
      }
      for (const connId of step.highlightConnectionIds) {
        expect(simConnSet.has(connId)).toBe(true);
      }

      if (step.cameraCue.mode === "focus-component") {
        expect(step.cameraCue.targetId).toBeDefined();
        expect(simNodeSet.has(step.cameraCue.targetId!)).toBe(true);
      } else if (step.cameraCue.mode === "focus-connection") {
        expect(step.cameraCue.targetId).toBeDefined();
        expect(simConnSet.has(step.cameraCue.targetId!)).toBe(true);
      }

      expect(step.eventTypes.length).toBeGreaterThan(0);
      for (const evtType of step.eventTypes) {
        expect(VALID_EVENT_TYPES.has(evtType)).toBe(true);
      }
    }
    expect(expectedStepStart).toBe(24_000);
    expect(stepIds.size).toBe(22);

    // >= 6 knowledge checks
    expect(quizIds.size).toBeGreaterThanOrEqual(6);

    // 5 experiments matching REQUEST_JOURNEY_SCENARIOS
    expect(validated.experiments).toHaveLength(5);
    const expectedScenarioIds: readonly ScenarioPresetId[] = [
      "nominal",
      "slow-database",
      "cache-failure",
      "traffic-spike",
      "node-crash",
    ];
    expect(validated.experiments.map((e) => e.scenarioId)).toEqual(
      expectedScenarioIds
    );
    expect(REQUEST_JOURNEY_SCENARIO_LIST.map((s) => s.id)).toEqual(
      expectedScenarioIds
    );

    for (const exp of validated.experiments) {
      const scenario = REQUEST_JOURNEY_SCENARIOS[exp.scenarioId];
      expect(scenario).toBeDefined();
      expect(scenario.id).toBe(exp.scenarioId);
      expect(exp.recommendedInspectTimeMs).toBeGreaterThanOrEqual(0);
      expect(exp.recommendedInspectTimeMs).toBeLessThanOrEqual(
        validated.durationMs
      );
      for (const compId of exp.focusComponentIds ?? []) {
        expect(simNodeSet.has(compId)).toBe(true);
      }
      for (const connId of exp.focusConnectionIds ?? []) {
        expect(simConnSet.has(connId)).toBe(true);
      }
    }
  });

  it("rejects duplicate chapter IDs", () => {
    const mutated = cloneLesson();
    mutated.chapters = mutated.chapters.map((ch, idx) =>
      idx === 1 ? { ...ch, id: mutated.chapters[0]!.id } : ch
    );

    expect(() => validateLessonDefinition(mutated)).toThrow(
      /Duplicate chapter id/i
    );
  });

  it("rejects duplicate step IDs", () => {
    const mutated = cloneLesson();
    const firstStepId = mutated.chapters[0]!.steps[0]!.id;
    mutated.chapters = mutated.chapters.map((ch, idx) =>
      idx === 1
        ? {
            ...ch,
            steps: ch.steps.map((s, sIdx) =>
              sIdx === 0 ? { ...s, id: firstStepId } : s
            ),
          }
        : ch
    );

    expect(() => validateLessonDefinition(mutated)).toThrow(
      /Duplicate step id/i
    );
  });

  it("rejects unknown primaryComponentId", () => {
    const mutated = cloneLesson();
    mutated.chapters = mutated.chapters.map((ch, idx) =>
      idx === 0
        ? {
            ...ch,
            steps: ch.steps.map((s, sIdx) =>
              sIdx === 0 ? { ...s, primaryComponentId: "ghost-service" } : s
            ),
          }
        : ch
    );

    expect(() => validateLessonDefinition(mutated)).toThrow(
      /Unknown primaryComponentId/i
    );
  });

  it("rejects unknown highlightConnectionIds", () => {
    const mutated = cloneLesson();
    mutated.chapters = mutated.chapters.map((ch, idx) =>
      idx === 0
        ? {
            ...ch,
            steps: ch.steps.map((s, sIdx) =>
              sIdx === 0
                ? {
                    ...s,
                    highlightConnectionIds: [
                      ...s.highlightConnectionIds,
                      "conn-nonexistent",
                    ],
                  }
                : s
            ),
          }
        : ch
    );

    expect(() => validateLessonDefinition(mutated)).toThrow(
      /Unknown highlightConnectionId/i
    );
  });

  it("rejects chapter and step timeline gaps", () => {
    const chapterGap = cloneLesson();
    chapterGap.chapters = chapterGap.chapters.map((ch, idx) =>
      idx === 1 ? { ...ch, startMs: ch.startMs + 100 } : ch
    );
    expect(() => validateLessonDefinition(chapterGap)).toThrow(
      /align contiguously/i
    );

    const stepGap = cloneLesson();
    stepGap.chapters = stepGap.chapters.map((ch, idx) =>
      idx === 0
        ? {
            ...ch,
            steps: ch.steps.map((s, sIdx) =>
              sIdx === 1 ? { ...s, startMs: s.startMs + 50 } : s
            ),
          }
        : ch
    );
    expect(() => validateLessonDefinition(stepGap)).toThrow(
      /align contiguously/i
    );
  });

  it("rejects mismatched expectedDurationMs and unknown topology IDs", () => {
    expect(() =>
      validateLessonDefinition(REQUEST_JOURNEY_LESSON, {
        expectedDurationMs: 12_000,
      })
    ).toThrow(/does not match expected 12000/i);

    expect(() =>
      validateLessonDefinition(REQUEST_JOURNEY_LESSON, {
        validComponentIds: REQUEST_JOURNEY_COMPONENT_IDS.slice(0, 5),
      })
    ).toThrow(/unknown topology component/i);

    expect(() =>
      validateLessonDefinition(REQUEST_JOURNEY_LESSON, {
        validConnectionIds: REQUEST_JOURNEY_CONNECTION_IDS.slice(0, 5),
      })
    ).toThrow(/unknown topology connection/i);
  });

  it("rejects invalid correctOptionId in knowledge checks", () => {
    const mutated = cloneLesson();
    mutated.chapters = mutated.chapters.map((ch) => {
      if (ch.knowledgeCheck) {
        return {
          ...ch,
          knowledgeCheck: {
            ...ch.knowledgeCheck,
            correctOptionId: "z",
          },
        };
      }
      return ch;
    });

    expect(() => validateLessonDefinition(mutated)).toThrow(
      /correctOptionId .*z.* not found in options/i
    );
  });

  it("rejects focus-component or focus-connection cameraCue missing targetId", () => {
    const missingComponentTarget = cloneLesson();
    missingComponentTarget.chapters = missingComponentTarget.chapters.map(
      (ch, idx) =>
        idx === 0
          ? {
              ...ch,
              steps: ch.steps.map((s, sIdx) =>
                sIdx === 0
                  ? {
                      ...s,
                      cameraCue: { mode: "focus-component", preset: "isometric" },
                    }
                  : s
              ),
            }
          : ch
    );
    expect(() => validateLessonDefinition(missingComponentTarget)).toThrow(
      /requires a targetId/i
    );

    const missingConnTarget = cloneLesson();
    missingConnTarget.chapters = missingConnTarget.chapters.map((ch, idx) =>
      idx === 0
        ? {
            ...ch,
            steps: ch.steps.map((s, sIdx) =>
              sIdx === 1
                ? {
                    ...s,
                    cameraCue: { mode: "focus-connection", preset: "isometric" },
                  }
                : s
            ),
          }
        : ch
    );
    expect(() => validateLessonDefinition(missingConnTarget)).toThrow(
      /requires a targetId/i
    );
  });
});
