import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_MATCHED_EVENTS,
  REQUEST_JOURNEY_LESSON,
  compareExperimentFrames,
  deriveLessonState,
  extractMetricsBreakdown,
  getAdjacentSteps,
  resolveActiveChapterAndStep,
} from "@/engine/lessons";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";
import { SCENE_OPTIONS, useWorkspaceStore } from "@/state/useWorkspaceStore";

describe("ArchVerse Phase 5 Lesson Store & Derived Telemetry Integration", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeSceneId: "demo-server-rack",
      activeDomain: SHELL_BLUEPRINT_PLACEHOLDER.domain,
      viewMode: SHELL_BLUEPRINT_PLACEHOLDER.mode,
      isPlaying: false,
      currentTimeMs: 0,
      durationMs: SHELL_BLUEPRINT_PLACEHOLDER.durationMs,
      playbackSpeed: 1,
      cameraPreset: "isometric",
      selectedTarget: null,
      activeScenario: "nominal",
      lessonMode: "guided",
      visitedStepIds: [],
      completedChapterIds: [],
      knowledgeCheckAnswers: {},
      showLessonDetails: false,
      lessonCameraFocusRequest: null,
    });
  });

  it("preserves default demo-server-rack initialization and registers lesson-request-journey in SCENE_OPTIONS", () => {
    expect(useWorkspaceStore.getState().activeSceneId).toBe("demo-server-rack");
    expect(SCENE_OPTIONS.map((o) => o.id)).toEqual([
      "demo-server-rack",
      "demo-distributed-web-platform",
      "lesson-request-journey",
    ]);
  });

  it("starts Request Journey lesson in guided mode, sets domain/mode, marks step 1 visited, and queues overview focus", () => {
    useWorkspaceStore.getState().startRequestJourneyLesson();
    const state = useWorkspaceStore.getState();

    expect(state.activeSceneId).toBe("lesson-request-journey");
    expect(state.activeDomain).toBe("distributed-systems");
    expect(state.viewMode).toBe("hld");
    expect(state.lessonMode).toBe("guided");
    expect(state.currentTimeMs).toBe(0);
    expect(state.isPlaying).toBe(false);
    expect(state.visitedStepIds).toContain("step-01-http-intent");
    expect(state.lessonCameraFocusRequest?.mode).toBe("overview");
  });

  it("navigates steps, tracks chapter completion via visited steps and knowledge checks, and restarts cleanly", () => {
    const store = useWorkspaceStore.getState();
    store.startRequestJourneyLesson();

    // Advance from step 1 -> step 2 (completes Chapter 1: all-steps-visited)
    store.nextLessonStep();
    let next = useWorkspaceStore.getState();
    expect(next.currentTimeMs).toBe(900);
    expect(next.visitedStepIds).toContain("step-01-request-headers");
    expect(next.completedChapterIds).toContain("ch-01-user-request");

    // Jump to Chapter 2 and answer its knowledge check (steps-or-quiz)
    store.jumpToLessonTime(1_800, {
      stepId: "step-02-dns-lookup",
      chapterId: "ch-02-dns-resolution",
    });
    store.answerKnowledgeCheck("ch-02-dns-resolution", "b");
    next = useWorkspaceStore.getState();
    expect(next.knowledgeCheckAnswers["ch-02-dns-resolution"]).toEqual({
      selectedOptionId: "b",
      isCorrect: true,
    });
    expect(next.completedChapterIds).toContain("ch-02-dns-resolution");

    // Switch to exploration and return to guided mode
    store.setLessonMode("exploration");
    expect(useWorkspaceStore.getState().lessonMode).toBe("exploration");
    const prevNonce = useWorkspaceStore.getState().lessonCameraFocusRequest?.nonce ?? 0;
    store.returnToGuidedMode();
    next = useWorkspaceStore.getState();
    expect(next.lessonMode).toBe("guided");
    expect(next.lessonCameraFocusRequest?.nonce).toBeGreaterThan(prevNonce);
    expect(next.lessonCameraFocusRequest?.mode).toBe("focus-component");
    expect(next.lessonCameraFocusRequest?.targetId).toBe("dns-resolver");

    // Step backward & toggle details
    store.prevLessonStep();
    expect(useWorkspaceStore.getState().currentTimeMs).toBe(900);
    store.toggleLessonDetails();
    expect(useWorkspaceStore.getState().showLessonDetails).toBe(true);

    // Restart resets timeline and lesson progress
    store.restartLesson();
    next = useWorkspaceStore.getState();
    expect(next.currentTimeMs).toBe(0);
    expect(next.lessonMode).toBe("guided");
    expect(next.visitedStepIds).toEqual(["step-01-http-intent"]);
    expect(next.completedChapterIds).toEqual([]);
    expect(next.knowledgeCheckAnswers).toEqual({});
  });

  it("derives lesson state, telemetry breakdown, and experiment comparison from live simulation frames", () => {
    const baseline = selectSceneSimulationFrame(
      "lesson-request-journey",
      12_000,
      "nominal"
    );
    const slowDb = selectSceneSimulationFrame(
      "lesson-request-journey",
      12_000,
      "slow-database"
    );

    const derived = deriveLessonState(REQUEST_JOURNEY_LESSON, baseline, {
      mode: "guided",
    });
    expect(derived.activeChapter.id).toBe("ch-06-microservices");
    expect(derived.totalSteps).toBe(22);

    const breakdown = extractMetricsBreakdown(baseline);
    expect(breakdown.windowed3s.windowMs).toBe(3000);
    expect(breakdown.instantaneous.totalQueueCapacity).toBeGreaterThan(0);

    const comparison = compareExperimentFrames(baseline, slowDb);
    expect(comparison.experimentScenarioId).toBe("slow-database");
    expect(comparison.endToEndLatencyDeltaMs).toBeGreaterThan(0);
    expect(comparison.degradedOrOfflineNodes.length).toBeGreaterThan(0);
  });

  it("handles lessonController boundary clamping, invalid step lookups, event capping, completion, and guided timeline focus", () => {
    const clampedStart = resolveActiveChapterAndStep(REQUEST_JOURNEY_LESSON, -500);
    expect(clampedStart.chapter.id).toBe("ch-01-user-request");
    expect(clampedStart.globalStepIndex).toBe(0);

    const clampedEnd = resolveActiveChapterAndStep(REQUEST_JOURNEY_LESSON, 999_999);
    expect(clampedEnd.chapter.id).toBe("ch-11-arch-recap");
    expect(clampedEnd.globalStepIndex).toBe(21);

    const missingAdjacent = getAdjacentSteps(
      REQUEST_JOURNEY_LESSON,
      "non-existent-step"
    );
    expect(missingAdjacent.prevStep).toBeNull();
    expect(missingAdjacent.nextStep).toBeNull();
    expect(missingAdjacent.currentIndex).toBe(-1);

    const lateFrame = selectSceneSimulationFrame(
      "lesson-request-journey",
      23_500,
      "nominal"
    );
    const allChaptersCompleted = new Set(
      REQUEST_JOURNEY_LESSON.chapters.map((c) => c.id)
    );
    const completedState = deriveLessonState(REQUEST_JOURNEY_LESSON, lateFrame, {
      completedChapterIds: allChaptersCompleted,
      mode: "guided",
    });
    expect(completedState.isLessonCompleted).toBe(true);
    expect(completedState.matchedEvents.length).toBeLessThanOrEqual(
      MAX_MATCHED_EVENTS
    );

    const store = useWorkspaceStore.getState();
    store.setActiveSceneId("lesson-request-journey");
    expect(useWorkspaceStore.getState().activeDomain).toBe("distributed-systems");
    expect(useWorkspaceStore.getState().lessonMode).toBe("guided");

    // Stepping into a new step emits guided camera focus, and reset restores overview
    store.scrubTo(1_900);
    const afterScrubNonce =
      useWorkspaceStore.getState().lessonCameraFocusRequest?.nonce ?? 0;
    expect(afterScrubNonce).toBeGreaterThan(0);
    expect(useWorkspaceStore.getState().lessonCameraFocusRequest?.targetId).toBe(
      "dns-resolver"
    );

    store.resetTimeline();
    const afterReset = useWorkspaceStore.getState();
    expect(afterReset.currentTimeMs).toBe(0);
    expect(afterReset.lessonCameraFocusRequest?.nonce).toBeGreaterThan(
      afterScrubNonce
    );
    expect(afterReset.lessonCameraFocusRequest?.targetId).toBe("client-cluster");

    // Switching back to demo-server-rack restores placeholder domain & duration
    store.setActiveSceneId("demo-server-rack");
    expect(useWorkspaceStore.getState().activeDomain).toBe(
      SHELL_BLUEPRINT_PLACEHOLDER.domain
    );
    expect(useWorkspaceStore.getState().durationMs).toBe(
      SHELL_BLUEPRINT_PLACEHOLDER.durationMs
    );
  });
});
