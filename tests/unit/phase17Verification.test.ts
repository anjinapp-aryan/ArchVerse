import { afterEach, describe, expect, it } from "vitest";
import {
  FAILURE_LEARNING_SCENARIOS,
  REQUEST_JOURNEY_LESSON,
  computeFailureBeforeDuringAfter,
  deriveInteractiveRequestTrace,
  getFailureScenarioById,
  resolveActiveChapterAndStep,
} from "@/engine/lessons";
import {
  assessChallenge,
  getChallenge,
  getTieredHintsForChallenge,
  instantiateChallengeStarter,
  listChallenges,
  synthesizeLearnerFeedback,
} from "@/engine/challenges";
import { REFERENCE_SOLUTIONS } from "@/engine/challenges/referenceSolutions";
import { runFlowSimulation, DEFAULT_FLOW_WORKLOAD } from "@/engine/simulation/flow";
import { EMPTY_LAB_INTERVENTIONS, type ChaosEvent, type LabInterventionSet } from "@/engine/simulation/labInterventions";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { compileFlowGraph } from "@/engine/workbench/flow/compileFlowGraph";
import {
  addNode,
  connect,
  removeElements,
  setNodeRouting,
  updateEdge,
  updateNode,
} from "@/engine/workbench/graphOps";
import { buildWorkbenchTraceSteps } from "@/engine/workbench/tracePlayback";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

const NOW = "2026-01-01T00:00:00.000Z";

function evalScenarioFrames(scenarioId: string) {
  const s = getFailureScenarioById(scenarioId)!;
  const exec = s.executable;
  let presetId: "nominal" | "slow-database" | "node-crash" | "traffic-spike" | "cache-failure" = "nominal";
  let interventions: LabInterventionSet = EMPTY_LAB_INTERVENTIONS;
  if (exec.kind === "preset") {
    presetId = exec.presetId;
  } else {
    const startMs = Math.max(4_000, exec.beforeTimeMs + 1_500);
    const chaosEvent: ChaosEvent = {
      id: `guide-${s.id}`,
      actionType: exec.trigger.actionType,
      ...(exec.trigger.targetId ? { targetId: exec.trigger.targetId } : {}),
      startMs,
      durationMs: exec.trigger.durationMs,
      ...(exec.trigger.payload ? { payload: exec.trigger.payload } : {}),
    };
    interventions = { overrides: exec.overrides ?? [], chaosEvents: [chaosEvent] };
  }
  return {
    scenario: s,
    cmp: computeFailureBeforeDuringAfter("lesson-request-journey", s),
    before: selectSceneSimulationFrame("lesson-request-journey", exec.beforeTimeMs, presetId, interventions),
    during: selectSceneSimulationFrame("lesson-request-journey", exec.duringTimeMs, presetId, interventions),
    after: selectSceneSimulationFrame("lesson-request-journey", exec.afterTimeMs, presetId, interventions),
  };
}

describe("Phase 17.1 — Verification & Refinement", () => {
  afterEach(() => {
    const s = useWorkspaceStore.getState();
    s.clearFailureScenario();
    s.setExternalReturnHref(null);
    s.setActiveSceneId("demo-server-rack");
  });

  describe("1. HLD Architecture Journey Trace vs Workbench FlowEngine Trace", () => {
    it("distinguishes Architecture Journey Trace from FlowEngine Request Execution Trace without fabricating span telemetry", () => {
      const frame = selectSceneSimulationFrame("lesson-request-journey", 8_500, "nominal");
      const { step } = resolveActiveChapterAndStep(REQUEST_JOURNEY_LESSON, 8_500);
      const journey = deriveInteractiveRequestTrace(REQUEST_JOURNEY_LESSON, frame, step);

      expect(journey.traceKind).toBe("architecture-journey");
      expect(journey.traceId).toBe(`journey-${REQUEST_JOURNEY_LESSON.id}`);
      expect(journey.requestId).toBe(`step-${step.id}`);
      expect(journey.telemetrySource).toBe("architecture-journey-sim");
      expect(journey.activeSpan.durationMs).toBeNull();
      expect(journey.activeSpan.nodeSimLatencyMs).not.toBeNull();

      // FlowEngine trace uses real RequestTrace spans and parent-child relationships
      const c = getChallenge("api-caching")!;
      const starter = instantiateChallengeStarter(c, { id: "trace-verify", nowIso: NOW });
      const refDoc = REFERENCE_SOLUTIONS["api-caching"]!.build(starter);
      const compiled = compileFlowGraph(refDoc);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;
      const run = runFlowSimulation(compiled.graph, { ...DEFAULT_FLOW_WORKLOAD, durationMs: 3_000, rps: 25 }, []);
      expect(run.traces.length).toBeGreaterThan(0);

      const steps = buildWorkbenchTraceSteps(run.traces[0]!, {
        client: "Client",
        service: "API Service",
        db: "Database",
      });
      expect(steps[0]!.traceKind).toBe("request-execution");
      expect(steps[0]!.traceId).toBe(`flow-req-${run.traces[0]!.requestId}`);
      expect(steps[0]!.parentSpanId).toBeNull();
      expect(steps[0]!.totalDurationMs).not.toBeNull();
      if (steps.length > 1) {
        expect(steps[1]!.parentSpanId).toBe(steps[0]!.spanId);
        expect(steps[0]!.outgoingAction).toContain("Calls ");
      }
    });
  });

  describe("2. Failure Scenario Context Preservation", () => {
    it("preserves and restores HLD scene, selection, time, viewport/exploration mode, lab overrides, and learner progress", () => {
      const store = useWorkspaceStore.getState();
      store.setActiveSceneId("demo-distributed-web-platform");
      store.setSelectedTarget({ kind: "primitive", id: "cache-cluster" });
      store.scrubTo(6_000);
      store.setViewportMode("2d");
      store.setLessonMode("exploration");
      store.toggleExplodedView();
      store.setLiveControlValue(
        {
          id: "rps",
          label: "Traffic",
          parameterKey: "rps",
          unit: "req/s",
          min: 1,
          max: 50,
          step: 1,
          defaultValue: 5,
        },
        20
      );

      store.runFailureScenario("database-unavailable");
      const during = useWorkspaceStore.getState();
      expect(during.activeSceneId).toBe("lesson-request-journey");
      expect(during.activeFailureScenarioId).toBe("database-unavailable");
      expect(during.labInterventions.chaosEvents.length).toBe(1);
      expect(during.failurePreviousContext).not.toBeNull();
      expect(during.failurePreviousContext?.activeSceneId).toBe("demo-distributed-web-platform");

      store.returnFromFailureScenario();
      const after = useWorkspaceStore.getState();
      expect(after.activeFailureScenarioId).toBeNull();
      expect(after.failurePreviousContext).toBeNull();
      expect(after.activeSceneId).toBe("demo-distributed-web-platform");
      expect(after.selectedTarget).toEqual({ kind: "primitive", id: "cache-cluster" });
      expect(after.currentTimeMs).toBe(6_000);
      expect(after.viewportMode).toBe("2d");
      expect(after.lessonMode).toBe("exploration");
      expect(after.explodedView).toBe(true);
      expect(after.activeOverrides["rps"]?.value).toBe(20);
    });

    it("preserves and restores LLD navigation stack and internal selection without losing lesson progress", () => {
      const store = useWorkspaceStore.getState();
      store.startRequestJourneyLesson();
      store.jumpToLessonTime(5_000);
      const quizChapter = REQUEST_JOURNEY_LESSON.chapters.find((ch) => Boolean(ch.knowledgeCheck))!;
      const firstQuiz = quizChapter.knowledgeCheck!;
      store.answerKnowledgeCheck(quizChapter.id, firstQuiz.correctOptionId);
      const visitedBefore = [...useWorkspaceStore.getState().visitedStepIds];

      expect(store.enterLldForHldComponent("cache-cluster", "CacheCluster")).toBe(true);
      expect(useWorkspaceStore.getState().viewMode).toBe("lld");

      store.runFailureScenario("redis-unavailable");
      const during = useWorkspaceStore.getState();
      expect(during.viewMode).toBe("hld");
      expect(during.lldNavigation?.entries.length).toBe(1);
      expect(during.failurePreviousContext?.wasInLld).toBe(true);
      expect(during.failurePreviousContext?.lldBlueprintId).toBe("lld-cache-cluster");

      store.returnFromFailureScenario();
      const after = useWorkspaceStore.getState();
      expect(after.viewMode).toBe("lld");
      expect(after.lldNavigation?.entries.length).toBe(2);
      expect(after.visitedStepIds.length).toBeGreaterThanOrEqual(visitedBefore.length);
      expect(Object.keys(after.knowledgeCheckAnswers).length).toBeGreaterThan(0);
    });

    it("clears failure overrides and chaos events when manually switching scenes instead of leaking them", () => {
      const store = useWorkspaceStore.getState();
      store.setActiveSceneId("demo-distributed-web-platform");
      store.runFailureScenario("redis-unavailable");
      expect(useWorkspaceStore.getState().activeFailureScenarioId).toBe("redis-unavailable");
      expect(Object.keys(useWorkspaceStore.getState().activeOverrides).length).toBeGreaterThan(0);

      store.setActiveSceneId("demo-server-rack");
      const switched = useWorkspaceStore.getState();
      expect(switched.activeSceneId).toBe("demo-server-rack");
      expect(switched.activeFailureScenarioId).toBeNull();
      expect(switched.failurePreviousContext).toBeNull();
      expect(Object.keys(switched.activeOverrides)).toHaveLength(0);
      expect(switched.activeChaosEvents).toHaveLength(0);
    });
  });

  describe("3. Failure Realism Verification", () => {
    it("verifies Redis unavailable & DB fallback before/during/after metrics", () => {
      const { cmp, before, during, after } = evalScenarioFrames("redis-unavailable");
      expect(before.nodes["cache-cluster"]?.metrics.health).toBe("healthy");
      expect(during.nodes["cache-cluster"]?.metrics.health).toBe("offline");
      expect(during.nodes["database-node"]!.metrics.requestCount).toBeGreaterThan(
        before.nodes["database-node"]!.metrics.requestCount
      );
      expect(cmp.during.p95LatencyMs).toBeGreaterThanOrEqual(cmp.healthy.p95LatencyMs);
      expect(after.nodes["cache-cluster"]?.metrics.health).toBe("healthy");
    });

    it("verifies Kafka consumer failure builds queue backlog safely without HTTP outage, and drains on recovery", () => {
      const { before, during, after } = evalScenarioFrames("consumer-failure");
      expect(before.nodes["queue-node"]?.metrics.queueDepth).toBe(0);
      expect(during.nodes["worker-pool"]?.metrics.health).toBe("offline");
      expect(during.nodes["queue-node"]!.metrics.queueDepth).toBeGreaterThan(0);
      expect(during.nodes["api-gateway"]!.metrics.errorCount).toBe(0);
      expect(after.nodes["worker-pool"]?.metrics.health).toBe("healthy");
      expect(after.nodes["queue-node"]?.metrics.queueDepth).toBe(0);
    });

    it("verifies consumer lag & backlog builds worker queue under slow consumers and drains after recovery", () => {
      const { before, during, after } = evalScenarioFrames("consumer-lag-backlog");
      expect(before.nodes["worker-pool"]?.metrics.queueDepth).toBe(0);
      expect(during.nodes["worker-pool"]?.metrics.health).toBe("degraded");
      expect(during.nodes["worker-pool"]!.metrics.queueDepth).toBeGreaterThan(0);
      expect(after.nodes["worker-pool"]?.metrics.health).toBe("healthy");
      expect(after.nodes["worker-pool"]?.metrics.queueDepth).toBe(0);
    });

    it("verifies Database unavailable fails DB traffic while insulating cache hits, and recovers cleanly", () => {
      const { before, during, after } = evalScenarioFrames("database-unavailable");
      expect(before.nodes["database-node"]?.metrics.health).toBe("healthy");
      expect(during.nodes["database-node"]?.metrics.health).toBe("offline");
      expect(during.nodes["database-node"]!.metrics.errorCount).toBeGreaterThan(0);
      expect(during.networkMetrics.successfulCount).toBeGreaterThan(before.networkMetrics.successfulCount);
      expect(after.nodes["database-node"]?.metrics.health).toBe("healthy");
    });

    it("verifies Service unavailable and dependency link propagation", () => {
      const svc = evalScenarioFrames("app-service-unavailable");
      expect(svc.during.nodes["user-service"]?.metrics.health).toBe("offline");
      expect(svc.during.nodes["user-service"]!.metrics.errorCount).toBeGreaterThan(0);
      expect(svc.after.nodes["user-service"]?.metrics.health).toBe("healthy");

      const dep = evalScenarioFrames("dependency-failure");
      const depPostRecovery = selectSceneSimulationFrame(
        "lesson-request-journey",
        11_000,
        "nominal",
        {
          overrides: [],
          chaosEvents: [
            {
              id: "guide-dependency-failure",
              actionType: "SEVER_LINK",
              targetId: "conn-order-product",
              startMs: 4_500,
              durationMs: 6_000,
            },
          ],
        }
      );
      expect(dep.before.networkMetrics.failedCount).toBe(0);
      expect(dep.during.nodes["order-service"]!.metrics.errorCount).toBeGreaterThan(0);
      expect(dep.after.nodes["order-service"]!.metrics.errorCount).toBe(
        depPostRecovery.nodes["order-service"]!.metrics.errorCount
      );
    });

    it("verifies Traffic spike builds real queue pressure/drops during burst and recovers after", () => {
      const { cmp, before, during, after } = evalScenarioFrames("traffic-spike");
      expect(before.networkMetrics.failedCount).toBe(0);
      expect(cmp.healthy.totalQueueDepth).toBe(0);
      expect(cmp.during.totalQueueDepth).toBeGreaterThan(0);
      expect(during.networkMetrics.failedCount).toBeGreaterThan(0);
      expect(cmp.recovered.totalQueueDepth).toBe(0);
      expect(after.networkMetrics.throughputRps).toBeLessThan(during.networkMetrics.throughputRps);
    });

    it("verifies Network timeout and Connection pool exhaustion do not fail healthy baselines and show real fault impact", () => {
      const to = evalScenarioFrames("network-timeout");
      expect(to.before.networkMetrics.failedCount).toBe(0);
      expect(to.during.networkMetrics.failedCount).toBeGreaterThan(0);

      const pool = evalScenarioFrames("connection-pool-exhaustion");
      expect(pool.before.nodes["order-service"]?.metrics.queueDepth).toBe(0);
      expect(pool.during.nodes["order-service"]!.metrics.utilization).toBe(1);
      expect(pool.during.nodes["order-service"]!.metrics.errorCount).toBeGreaterThan(0);
      expect(pool.after.nodes["order-service"]?.metrics.queueDepth).toBe(0);
    });
  });

  describe("4. Challenge Assessment Verification (All 5 Challenges)", () => {
    it("verifies valid alternatives, invalid dependencies, unnecessary components, constraints, hints, and explainable feedback", () => {
      for (const summary of listChallenges()) {
        const c = getChallenge(summary.id)!;
        const starter = instantiateChallengeStarter(c, { id: `st-${c.id}`, nowIso: NOW });
        const refDoc = REFERENCE_SOLUTIONS[c.id]!.build(starter);

        // Starter fails; Reference passes
        expect(assessChallenge(c, starter).passed).toBe(false);
        expect(assessChallenge(c, refDoc).passed).toBe(true);

        // Valid alternative architectures per challenge
        let altDoc = starter;
        if (c.id === "api-caching") {
          const e = altDoc.edges.find((x) => x.source === "service" && x.target === "db")!;
          altDoc = removeElements(altDoc, { edgeIds: [e.id] });
          const cc = addNode(altDoc, "CacheCluster", { x: 100, y: 100 }, "Redis Cluster");
          altDoc = updateNode(cc.doc, cc.nodeId!, {
            config: { instances: 2, concurrency: 32, processingMs: 1, cacheCapacity: 1_500, cacheTtlMs: 60_000 },
          });
          altDoc = connect(altDoc, "service", cc.nodeId!).doc;
          altDoc = connect(altDoc, cc.nodeId!, "db").doc;
        } else if (c.id === "async-orders") {
          const e = altDoc.edges.find((x) => x.source === "service" && x.target === "db")!;
          altDoc = removeElements(altDoc, { edgeIds: [e.id] });
          const mb = addNode(altDoc, "MessageBroker", { x: 100, y: 100 }, "Kafka");
          altDoc = updateNode(mb.doc, mb.nodeId!, { config: { instances: 16, concurrency: 16 } });
          altDoc = connect(altDoc, "service", mb.nodeId!).doc;
          const w = addNode(altDoc, "WorkerPool", { x: 200, y: 100 }, "Workers");
          altDoc = updateNode(w.doc, w.nodeId!, { config: { concurrency: 16, processingMs: 20 } });
          altDoc = connect(altDoc, mb.nodeId!, w.nodeId!).doc;
          altDoc = connect(altDoc, w.nodeId!, "db").doc;
        } else if (c.id === "url-shortener") {
          altDoc = updateNode(altDoc, "service", { config: { instances: 3, concurrency: 8 } });
          const e = altDoc.edges.find((x) => x.source === "service" && x.target === "db")!;
          altDoc = removeElements(altDoc, { edgeIds: [e.id] });
          const cc = addNode(altDoc, "CacheCluster", { x: 100, y: 100 }, "Redis Cluster");
          altDoc = updateNode(cc.doc, cc.nodeId!, {
            config: { instances: 2, concurrency: 32, cacheCapacity: 2_000, cacheTtlMs: 60_000 },
          });
          altDoc = connect(altDoc, "service", cc.nodeId!).doc;
          altDoc = connect(altDoc, cc.nodeId!, "db").doc;
        } else if (c.id === "read-replicas") {
          const e = altDoc.edges.find((x) => x.source === "service" && x.target === "db")!;
          altDoc = removeElements(altDoc, { edgeIds: [e.id] });
          const rs = addNode(altDoc, "ReplicaSet", { x: 100, y: 100 }, "Replicas");
          altDoc = updateNode(rs.doc, rs.nodeId!, { config: { instances: 4, concurrency: 6 } });
          altDoc = connect(altDoc, "service", "db").doc;
          altDoc = connect(altDoc, "service", rs.nodeId!).doc;
          altDoc = connect(altDoc, "db", rs.nodeId!).doc;
          const toDb = altDoc.edges.find((x) => x.source === "service" && x.target === "db")!;
          const toRs = altDoc.edges.find((x) => x.source === "service" && x.target === rs.nodeId!)!;
          altDoc = updateEdge(altDoc, toDb.id, { condition: "write" });
          altDoc = updateEdge(altDoc, toRs.id, { condition: "read" });
        } else if (c.id === "resilient-service") {
          altDoc = updateNode(altDoc, "service", { config: { instances: 1, concurrency: 8 } });
          const s2 = addNode(altDoc, "ServiceNode", { x: 100, y: 100 }, "Service B");
          altDoc = updateNode(s2.doc, s2.nodeId!, { config: { instances: 1, concurrency: 8 } });
          const db2 = addNode(altDoc, "DatabaseNode", { x: 200, y: 100 }, "Database B");
          altDoc = updateNode(db2.doc, db2.nodeId!, { config: { concurrency: 8 } });
          altDoc = removeElements(altDoc, {
            edgeIds: [altDoc.edges.find((x) => x.source === "lb" && x.target === "service")!.id],
          });
          altDoc = setNodeRouting(altDoc, "lb", "first");
          altDoc = connect(altDoc, "lb", "service").doc;
          altDoc = connect(altDoc, "lb", s2.nodeId!).doc;
          altDoc = setNodeRouting(altDoc, "service", "first");
          altDoc = setNodeRouting(altDoc, s2.nodeId!, "first");
          altDoc = connect(altDoc, "service", db2.nodeId!).doc;
          altDoc = connect(altDoc, s2.nodeId!, "db").doc;
          altDoc = connect(altDoc, s2.nodeId!, db2.nodeId!).doc;
        }

        const altRes = assessChallenge(c, altDoc);
        expect(altRes.passed, `alt failed for ${c.id}: ${JSON.stringify(altRes.criteria.filter((x) => x.status !== "passed"))}`).toBe(true);
        const altFb = synthesizeLearnerFeedback(c, altDoc, altRes, 1);
        expect(altFb.referenceComparison?.available).toBe(true);

        // Invalid dependency: optional edge to primary DB fails mandatory-storage-calls required gate AND flags correctness as Needs review
        const dbEdge = refDoc.edges.find((e) => e.target === "db");
        if (dbEdge) {
          const optDoc = updateEdge(refDoc, dbEdge.id, { optional: true });
          const optRes = assessChallenge(c, optDoc);
          expect(optRes.passed).toBe(false);
          const optFb = synthesizeLearnerFeedback(c, optDoc, optRes, 0);
          const corrRow = optFb.dimensionTable.find((r) => r.dimension === "correctness");
          expect(corrRow?.rating).toBe("Needs review");
        }

        // Unnecessary disconnected component surfaces topology warning in feedback
        const unnec = addNode(refDoc, "CacheCluster", { x: 400, y: 400 }, "Unused Redis");
        const unnecRes = assessChallenge(c, unnec.doc);
        const unnecFb = synthesizeLearnerFeedback(c, unnec.doc, unnecRes, 0);
        expect(unnecFb.missingOrIncorrect.some((m) => m.includes("Topology warning"))).toBe(true);

        // Constraint violation: capacity budget exceeded
        const overCap = updateNode(refDoc, "service", { config: { instances: 50, concurrency: 20 } });
        const overCapRes = assessChallenge(c, overCap);
        expect(overCapRes.criteria.some((x) => x.criterionId === "capacity-budget" && x.status === "failed")).toBe(true);

        // Hint progression
        const hints = getTieredHintsForChallenge(c);
        expect(hints[0]?.tier).toBe(1);
        expect(hints[hints.length - 1]?.tier).toBe(3);
      }
    });
  });

  describe("5. Workbench Session Context & Unsaved-State Preservation", () => {
    afterEach(() => {
      useWorkbenchStore.getState().newDocument();
      useWorkbenchStore.getState().setSessionContext(null);
    });

    it("tracks challenge sessionContext, preserves unsaved edits/config/routing/undo-redo, and isolates unrelated sessions", () => {
      const challenge = getChallenge("api-caching")!;
      const starter = instantiateChallengeStarter(challenge, { id: "wb-ctx-1", nowIso: NOW });
      const store = useWorkbenchStore.getState();

      store.loadDocument(starter, {
        persisted: false,
        context: { kind: "challenge", challengeId: "api-caching", attemptId: null },
      });
      expect(useWorkbenchStore.getState().sessionContext).toEqual({
        kind: "challenge",
        challengeId: "api-caching",
        attemptId: null,
      });

      const cacheId = useWorkbenchStore.getState().addNode("CacheCluster", { x: 400, y: 120 });
      expect(cacheId).not.toBeNull();
      const connRes = useWorkbenchStore.getState().connect("service", cacheId!);
      expect(connRes.ok).toBe(true);
      useWorkbenchStore.getState().updateNode("service", { config: { instances: 4, concurrency: 16 } });
      useWorkbenchStore.getState().setNodeRouting("service", "weighted");

      const edited = useWorkbenchStore.getState();
      expect(edited.dirty).toBe(true);
      expect(edited.past.length).toBe(4);
      expect(edited.document.nodes.some((n) => n.id === cacheId)).toBe(true);
      expect(edited.document.edges.some((e) => e.source === "service" && e.target === cacheId)).toBe(true);
      expect(edited.document.nodes.find((n) => n.id === "service")?.routing).toBe("weighted");
      expect(edited.document.nodes.find((n) => n.id === "service")?.config.instances).toBe(4);

      // Undo + Redo still work
      useWorkbenchStore.getState().undo();
      expect(useWorkbenchStore.getState().document.nodes.find((n) => n.id === "service")?.routing).toBeUndefined();
      expect(useWorkbenchStore.getState().future.length).toBe(1);
      useWorkbenchStore.getState().redo();
      expect(useWorkbenchStore.getState().document.nodes.find((n) => n.id === "service")?.routing).toBe("weighted");

      // Duplicate node preserves challenge sessionContext
      const dupId = useWorkbenchStore.getState().duplicateNode(cacheId!);
      expect(dupId).not.toBeNull();
      expect(useWorkbenchStore.getState().sessionContext).toEqual({
        kind: "challenge",
        challengeId: "api-caching",
        attemptId: null,
      });

      // Loading a different challenge isolates sessionContext and resets history
      const other = getChallenge("read-replicas")!;
      const otherStarter = instantiateChallengeStarter(other, { id: "wb-ctx-2", nowIso: NOW });
      useWorkbenchStore.getState().loadDocument(otherStarter, {
        persisted: false,
        context: { kind: "challenge", challengeId: "read-replicas", attemptId: null },
      });
      const afterSwitch = useWorkbenchStore.getState();
      expect(afterSwitch.sessionContext).toEqual({
        kind: "challenge",
        challengeId: "read-replicas",
        attemptId: null,
      });
      expect(afterSwitch.dirty).toBe(false);
      expect(afterSwitch.past).toHaveLength(0);
      expect(afterSwitch.document.nodes.some((n) => n.id === cacheId)).toBe(false);

      // In-page template/new design while in challenge mode keeps challenge sessionContext
      // so remounting the challenge route does not overwrite the new design with starter.
      expect(useWorkbenchStore.getState().loadTemplate("three-tier")).toBe(true);
      expect(useWorkbenchStore.getState().sessionContext).toEqual({
        kind: "challenge",
        challengeId: "read-replicas",
        attemptId: null,
      });

      // Explicit context switch to freeform (when leaving challenge mode for /workbench) resets cleanly
      useWorkbenchStore.getState().newDocument("Custom Design", {
        context: { kind: "freeform", architectureId: null },
      });
      const freeform = useWorkbenchStore.getState();
      expect(freeform.sessionContext).toEqual({ kind: "freeform", architectureId: null });
      expect(freeform.document.nodes).toHaveLength(0);
    });
  });
});
