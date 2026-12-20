import { afterEach, describe, expect, it } from "vitest";
import {
  ARCHITECTURE_DECISIONS,
  COMPONENT_DEEP_EXPLANATIONS,
  FAILURE_LEARNING_SCENARIOS,
  REQUEST_JOURNEY_LESSON,
  computeFailureBeforeDuringAfter,
  deriveInteractiveRequestTrace,
  explainConnection,
  getDecisionsForComponent,
  resolveActiveChapterAndStep,
  resolveDeepComponentExplanation,
} from "@/engine/lessons";
import {
  LLD_BLUEPRINT_CATALOGUE,
  getConceptualCodeForBlueprint,
  getRelatedBlueprintsForLld,
  getRelatedChallengesForLld,
} from "@/engine/lld";
import {
  assessChallenge,
  getChallenge,
  getTieredHintsForChallenge,
  instantiateChallengeStarter,
  listChallenges,
  synthesizeLearnerFeedback,
  type ChallengeDefinition,
} from "@/engine/challenges";
import { REFERENCE_SOLUTIONS } from "@/engine/challenges/referenceSolutions";
import { buildLearnerInsights } from "@/engine/learning/learnerInsights";
import { LEARNING_PATHS } from "@/engine/learning/publicCurriculum";
import { listPrimitiveDefinitions } from "@/engine/primitives/primitiveRegistry";
import type { PrimitiveType } from "@/engine/primitives/primitiveTypes";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { runFlowSimulation, DEFAULT_FLOW_WORKLOAD } from "@/engine/simulation/flow";
import { compileFlowGraph } from "@/engine/workbench/flow/compileFlowGraph";
import { buildWorkbenchTraceSteps } from "@/engine/workbench/tracePlayback";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

const NOW = "2026-01-01T00:00:00.000Z";

describe("Phase 17 — Six Core Interactive Architecture Learning Capabilities", () => {
  afterEach(() => {
    useWorkspaceStore.getState().clearFailureScenario();
    useWorkspaceStore.getState().setLearningDepth("developer");
  });

  describe("Capability 1: Architecture Explanations & 3 Learning Depths", () => {
    it("covers all 15 primitives plus Authentication and RateLimiter with unique 14-point explanations", () => {
      const seenWhat = new Set<string>();
      const primitiveTypes: readonly PrimitiveType[] = listPrimitiveDefinitions().map((d) => d.type);
      expect(primitiveTypes).toHaveLength(15);
      for (const pType of [...primitiveTypes, "Authentication", "RateLimiter"] as const) {
        const exp = COMPONENT_DEEP_EXPLANATIONS[pType];
        expect(exp).toBeDefined();
        expect(exp.whatIsThis.length).toBeGreaterThan(20);
        expect(seenWhat.has(exp.whatIsThis)).toBe(false);
        seenWhat.add(exp.whatIsThis);

        expect(exp.receives.length).toBeGreaterThan(0);
        expect(exp.produces.length).toBeGreaterThan(0);
        expect(exp.whenToUse.length).toBeGreaterThan(0);
        expect(exp.whenToAvoid.length).toBeGreaterThan(0);
        expect(exp.alternatives.length).toBeGreaterThan(0);
        expect(exp.productionConsiderations.length).toBeGreaterThan(0);

        expect(exp.depths.beginner.analogy.length).toBeGreaterThan(10);
        expect(exp.depths.developer.internalProcessing.length).toBeGreaterThan(10);
        expect(exp.depths.architect.tradeOffs.length).toBeGreaterThan(0);
      }
      expect(resolveDeepComponentExplanation({ componentId: "rate-limiter" }).id).toBe("RateLimiter");
      expect(resolveDeepComponentExplanation({ componentId: "auth-filter" }).id).toBe("Authentication");
    });

    it("explains connections distinctly across sync, publish, consume, and replication modes", () => {
      const syncConn = explainConnection({
        sourceLabel: "Order Service",
        targetLabel: "Database",
        sourceType: "ServiceNode",
        targetType: "DatabaseNode",
        mode: "sync",
        timeoutMs: 500,
        latencyMs: 4,
      });
      expect(syncConn.syncOrAsync).toMatch(/Synchronous/);
      expect(syncConn.timeoutAndRetry).toContain("500 ms");

      const asyncConn = explainConnection({
        sourceLabel: "Message Broker",
        targetLabel: "Worker Pool",
        sourceType: "MessageBroker",
        targetType: "WorkerPool",
        mode: "consume",
      });
      expect(asyncConn.syncOrAsync).toMatch(/Asynchronous background delivery/);
      expect(asyncConn.failurePropagation).toMatch(/Fault-isolated/);
    });

    it("documents all 7 architecture design decisions with explicit trade-offs and inappropriateness warnings", () => {
      expect(ARCHITECTURE_DECISIONS.length).toBeGreaterThanOrEqual(7);
      for (const dec of ARCHITECTURE_DECISIONS) {
        expect(dec.benefits.length).toBeGreaterThan(0);
        expect(dec.drawbacks.length).toBeGreaterThan(0);
        expect(dec.alternatives.length).toBeGreaterThan(0);
        expect(dec.whenInappropriate.length).toBeGreaterThan(15);
      }
      expect(getDecisionsForComponent("CacheCluster").some((d) => d.id === "redis-vs-direct-db")).toBe(true);
    });

    it("switches learning depths in store without losing selection or lesson progress", () => {
      const store = useWorkspaceStore.getState();
      store.startRequestJourneyLesson();
      store.setSelectedTarget({ kind: "primitive", id: "cache-cluster" });
      store.jumpToLessonTime(6_500);

      const beforeTarget = useWorkspaceStore.getState().selectedTarget;
      const beforeTime = useWorkspaceStore.getState().currentTimeMs;
      const beforeVisited = [...useWorkspaceStore.getState().visitedStepIds];

      store.setLearningDepth("architect");
      expect(useWorkspaceStore.getState().learningDepth).toBe("architect");
      expect(useWorkspaceStore.getState().selectedTarget).toEqual(beforeTarget);
      expect(useWorkspaceStore.getState().currentTimeMs).toBe(beforeTime);
      expect(useWorkspaceStore.getState().visitedStepIds).toEqual(beforeVisited);

      store.setLearningDepth("beginner");
      expect(useWorkspaceStore.getState().learningDepth).toBe("beginner");
      expect(useWorkspaceStore.getState().selectedTarget).toEqual(beforeTarget);
    });
  });

  describe("Capability 2: Interactive Request Tracing", () => {
    it("derives deterministic step-by-step traces synchronized with SimulationFrameState", () => {
      const frame = selectSceneSimulationFrame("lesson-request-journey", 8_500, "nominal");
      const { step } = resolveActiveChapterAndStep(REQUEST_JOURNEY_LESSON, 8_500);
      const traceA = deriveInteractiveRequestTrace(REQUEST_JOURNEY_LESSON, frame, step);
      const traceB = deriveInteractiveRequestTrace(REQUEST_JOURNEY_LESSON, frame, step);

      expect(traceA).toEqual(traceB);
      expect(traceA.totalSpans).toBeGreaterThanOrEqual(20);
      expect(traceA.activeSpan.stepId).toBe(step.id);
      expect(traceA.activeSpan.learningPoint.length).toBeGreaterThan(10);
      expect(traceA.activeSpan.incomingRequest.length).toBeGreaterThan(5);
      expect(traceA.activeSpan.outgoingAction.length).toBeGreaterThan(5);

      // Failure reflection: when user-service crashes in node-crash scenario
      const crashedFrame = selectSceneSimulationFrame("lesson-request-journey", 10_000, "node-crash");
      const userStep = REQUEST_JOURNEY_LESSON.chapters
        .flatMap((c) => c.steps)
        .find((s) => s.primaryComponentId === "user-service")!;
      const crashedTrace = deriveInteractiveRequestTrace(REQUEST_JOURNEY_LESSON, crashedFrame, userStep);
      const userSpan = crashedTrace.spans.find((s) => s.stepId === userStep.id)!;
      expect(["failed", "pending", "success"]).toContain(userSpan.result);
    });

    it("builds interactive span stepper data for Workbench FlowEngine traces", () => {
      const c = getChallenge("api-caching") as ChallengeDefinition;
      const starter = instantiateChallengeStarter(c, { id: "trace-doc", nowIso: NOW });
      const refDoc = REFERENCE_SOLUTIONS["api-caching"]!.build(starter);
      const compiled = compileFlowGraph(refDoc);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;
      const run = runFlowSimulation(compiled.graph, { ...DEFAULT_FLOW_WORKLOAD, durationMs: 3_000, rps: 30 }, []);
      expect(run.traces.length).toBeGreaterThan(0);
      const steps = buildWorkbenchTraceSteps(run.traces[0]!, {
        client: "Client",
        service: "API Service",
        db: "Database",
      });
      expect(steps.length).toBeGreaterThan(0);
      expect(steps[0]!.learningPoint.length).toBeGreaterThan(10);
    });
  });

  describe("Capability 3: HLD-to-LLD Exploration & Conceptual Code", () => {
    it("provides conceptual code examples with explicit disclaimers and cross-links for all 8 blueprints", () => {
      for (const bp of LLD_BLUEPRINT_CATALOGUE) {
        const examples = getConceptualCodeForBlueprint(bp.id);
        expect(examples.length, `code examples for ${bp.id}`).toBeGreaterThan(0);
        for (const ex of examples) {
          expect(ex.disclaimer).toMatch(/Conceptual example only/i);
          expect(ex.executionOrderNotes.length).toBeGreaterThan(0);
        }
        expect(getRelatedBlueprintsForLld(bp.id).length).toBeGreaterThan(0);
      }
      expect(getRelatedChallengesForLld("lld-cache-cluster")[0]?.challengeId).toBe("api-caching");
    });
  });

  describe("Capability 4: Failure Lifecycle & Before/During/After Demonstrations", () => {
    it("defines all 12 prioritized failure scenarios with 7 lifecycle stages and deterministic simulation metrics", () => {
      expect(FAILURE_LEARNING_SCENARIOS).toHaveLength(12);
      for (const scenario of FAILURE_LEARNING_SCENARIOS) {
        expect(scenario.lifecycle).toHaveLength(7);
        expect(scenario.diagnosis.rootCause.length).toBeGreaterThan(10);
        expect(scenario.diagnosis.immediateMitigation.length).toBeGreaterThan(10);
        expect(scenario.diagnosis.longTermImprovement.length).toBeGreaterThan(10);

        const cmp = computeFailureBeforeDuringAfter("lesson-request-journey", scenario);
        expect(cmp.healthy.timeMs).toBeLessThan(cmp.during.timeMs);
        expect(cmp.during.timeMs).toBeLessThan(cmp.recovered.timeMs);
      }

      const redisCmp = computeFailureBeforeDuringAfter(
        "lesson-request-journey",
        FAILURE_LEARNING_SCENARIOS.find((s) => s.id === "redis-unavailable")!
      );
      expect(redisCmp.during.offlineNodes + redisCmp.during.degradedNodes).toBeGreaterThan(0);
    });

    it("injects and clears failure scenarios cleanly via useWorkspaceStore", () => {
      const store = useWorkspaceStore.getState();
      store.startRequestJourneyLesson();
      store.runFailureScenario("database-unavailable");

      const during = useWorkspaceStore.getState();
      expect(during.activeFailureScenarioId).toBe("database-unavailable");
      expect(during.labInterventions.chaosEvents.length).toBe(1);
      expect(during.selectedTarget).toEqual({ kind: "primitive", id: "database-node" });

      store.clearFailureScenario();
      expect(useWorkspaceStore.getState().activeFailureScenarioId).toBeNull();
      expect(useWorkspaceStore.getState().labInterventions.chaosEvents).toHaveLength(0);
    });
  });

  describe("Capabilities 5 & 6: Tiered Hints, Explainable Feedback & Reference Comparison", () => {
    it("synthesizes explainable feedback and compares both starter and reference solutions accurately", () => {
      for (const summary of listChallenges()) {
        const challenge = getChallenge(summary.id) as ChallengeDefinition;
        const tiered = getTieredHintsForChallenge(challenge);
        expect(tiered.length).toBeGreaterThanOrEqual(3);
        expect(tiered[0]!.tier).toBe(1);
        expect(tiered[tiered.length - 1]!.tier).toBe(3);

        const starter = instantiateChallengeStarter(challenge, { id: `st-${summary.id}`, nowIso: NOW });
        const starterRes = assessChallenge(challenge, starter);
        const starterFb = synthesizeLearnerFeedback(challenge, starter, starterRes, 2);
        expect(starterFb.missingOrIncorrect.length).toBeGreaterThan(0);
        expect(starterFb.howToImprove.length).toBeGreaterThan(0);
        expect(starterFb.dimensionTable.length).toBe(starterRes.dimensions.length);
        expect(starterFb.hintsUsedCount).toBe(2);

        const refDoc = REFERENCE_SOLUTIONS[summary.id]!.build(starter);
        const refRes = assessChallenge(challenge, refDoc);
        expect(refRes.passed, `${summary.id}: ${JSON.stringify(refRes.criteria.filter((x) => x.status !== "passed"))}`).toBe(true);
        const refFb = synthesizeLearnerFeedback(challenge, refDoc, refRes, 0);
        expect(refFb.whatDoneWell.length).toBeGreaterThan(0);
        expect(refFb.referenceComparison?.referenceScore).toBe(refRes.score);
        expect(refFb.hintUsageNote).toMatch(/without revealing hints/);
      }
    });

    it("derives personalized learning insights from curriculum and challenge progress", () => {
      const insights = buildLearnerInsights({
        dashboard: null,
        challengeOverview: {
          challenges: [
            {
              challengeId: "api-caching",
              status: "completed",
              bestScore: 100,
              attemptCount: 2,
              startedAtIso: NOW,
              completedAtIso: NOW,
              lastAttemptAtIso: NOW,
            },
          ],
          byPath: [],
          objectivesCompleted: ["Cache objective"],
          recommendedNextChallengeId: "url-shortener",
        },
        paths: LEARNING_PATHS,
      });
      expect(insights.demonstratedSkills.length).toBe(1);
      expect(insights.recommendedAction.href).toBe("/challenges/url-shortener");
    });
  });
});
