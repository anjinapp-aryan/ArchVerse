import { beforeEach, describe, expect, it } from "vitest";
import {
  createLldNavigationState,
  enterLldBlueprint,
  enterNestedLldBlueprint,
  getLldNavigationBreadcrumbs,
  getLldNavigationCurrent,
  navigateBack,
  navigateToBreadcrumb,
  navigateToHld,
} from "@/engine/lld/lldNavigation";
import { MAX_LLD_HIERARCHY_DEPTH } from "@/engine/lld/lldTypes";
import { SHELL_BLUEPRINT_PLACEHOLDER } from "@/engines/content/shellSchema";
import {
  selectIsLldActive,
  selectLldBreadcrumbs,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";

describe("ArchVerse Phase 6 HLD -> LLD Navigation Stack & Store State Preservation", () => {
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
      lldNavigation: null,
      lldUnavailable: null,
      lldHighlightDependencies: false,
      lldKnowledgeCheckAnswers: {},
    });
  });

  it("manages immutable navigation stack transitions across HLD -> Level 1 LLD -> Level 2 LLD -> Back -> HLD", () => {
    let nav = createLldNavigationState({
      hldSceneId: "lesson-request-journey",
      hldTitle: "How a Request Travels",
      lessonTimeMs: 4_500,
    });

    nav = enterLldBlueprint(nav, {
      blueprintId: "lld-api-gateway",
      hldComponentId: "api-gateway",
      entryTitle: "API Gateway Internals",
      cameraVantage: {
        position: [12, 9, 12],
        target: [0, 0.5, 0],
        fov: 40,
      },
      selectedTarget: { kind: "primitive", id: "api-gateway" },
    });
    expect(nav.entries).toHaveLength(2);
    expect(getLldNavigationCurrent(nav).blueprintId).toBe("lld-api-gateway");

    nav = enterNestedLldBlueprint(nav, "request-router", {
      position: [6, 5, 6],
      target: [0, 0.4, 0],
    });
    expect(nav.entries).toHaveLength(3);
    expect(nav.entries.length).toBeLessThanOrEqual(MAX_LLD_HIERARCHY_DEPTH);
    expect(getLldNavigationCurrent(nav).blueprintId).toBe(
      "lld-request-router-internals"
    );

    const crumbs = getLldNavigationBreadcrumbs(nav);
    expect(crumbs.map((c) => c.title)).toEqual([
      "How a Request Travels",
      "API Gateway Internals",
      "Request Router",
    ]);

    nav = navigateBack(nav);
    expect(nav.entries).toHaveLength(2);
    expect(getLldNavigationCurrent(nav).blueprintId).toBe("lld-api-gateway");

    nav = navigateToBreadcrumb(nav, 0);
    expect(nav.entries).toHaveLength(1);
    expect(getLldNavigationCurrent(nav).level).toBe("hld");
    expect(getLldNavigationCurrent(nav).selectedTarget).toEqual({
      kind: "primitive",
      id: "api-gateway",
    });
    expect(getLldNavigationCurrent(nav).cameraVantage).toEqual({
      position: [12, 9, 12],
      target: [0, 0.5, 0],
      fov: 40,
    });

    // Returning via navigateToHld from depth 2 unwinds cleanly
    nav = enterLldBlueprint(nav, {
      blueprintId: "lld-api-gateway",
      hldComponentId: "api-gateway",
      entryTitle: "API Gateway Internals",
    });
    nav = navigateToHld(nav);
    expect(nav.entries).toHaveLength(1);
    expect(getLldNavigationCurrent(nav).level).toBe("hld");
  });

  it("preserves Phase 5 lesson time, completion progress, selection, and resets dependency highlights across LLD drill-down", () => {
    const store = useWorkspaceStore.getState();
    store.startRequestJourneyLesson();
    store.nextLessonStep();
    store.jumpToLessonTime(5_200, {
      stepId: "step-04-api-gateway-routing",
      chapterId: "ch-04-api-gateway",
    });
    store.answerKnowledgeCheck("ch-02-dns-resolution", "b");
    store.setSelectedTarget({ kind: "primitive", id: "api-gateway" });

    const beforeVisited = [...useWorkspaceStore.getState().visitedStepIds];
    const beforeCompleted = [...useWorkspaceStore.getState().completedChapterIds];

    const entered = useWorkspaceStore
      .getState()
      .enterLldForSelectedComponent();
    expect(entered).toBe(true);

    let state = useWorkspaceStore.getState();
    expect(selectIsLldActive(state)).toBe(true);
    expect(state.viewMode).toBe("lld");
    expect(state.currentTimeMs).toBe(5_200);
    expect(state.selectedTarget).toBeNull();
    expect(selectLldBreadcrumbs(state)).toHaveLength(2);

    // Select internal component, toggle dependency highlight, scrub time, answer quiz, enter nested LLD
    state.selectLldTarget({ kind: "primitive", id: "request-router" });
    state.toggleLldHighlightDependencies();
    expect(useWorkspaceStore.getState().lldHighlightDependencies).toBe(true);

    state.scrubTo(7_800);
    state.answerLldKnowledgeCheck("lld-api-gateway", "gw-quiz-auth", "correct");
    const enteredNested = useWorkspaceStore
      .getState()
      .enterNestedLld("request-router");
    expect(enteredNested).toBe(true);

    state = useWorkspaceStore.getState();
    expect(selectLldBreadcrumbs(state)).toHaveLength(3);
    expect(state.lldHighlightDependencies).toBe(false);
    expect(state.currentTimeMs).toBe(7_800);

    // Clicking header HLD scope button while inside LLD returns cleanly to HLD
    state.setViewMode("hld");
    state = useWorkspaceStore.getState();
    expect(selectIsLldActive(state)).toBe(false);
    expect(state.viewMode).toBe("hld");
    expect(state.currentTimeMs).toBe(7_800);
    expect(state.selectedTarget).toEqual({
      kind: "primitive",
      id: "api-gateway",
    });
    expect(state.visitedStepIds).toEqual(expect.arrayContaining(beforeVisited));
    expect(state.completedChapterIds).toEqual(
      expect.arrayContaining(beforeCompleted)
    );
  });

  it("handles missing LLD blueprints gracefully without crashing or changing active view", () => {
    const store = useWorkspaceStore.getState();
    store.startRequestJourneyLesson();
    store.setSelectedTarget({ kind: "primitive", id: "client-cluster" });

    const ok = useWorkspaceStore.getState().enterLldForSelectedComponent();
    expect(ok).toBe(false);

    const state = useWorkspaceStore.getState();
    expect(selectIsLldActive(state)).toBe(false);
    expect(state.viewMode).toBe("hld");
    expect(state.lldUnavailable).not.toBeNull();
    expect(state.lldUnavailable?.hldComponentId).toBe("client-cluster");

    state.dismissLldUnavailable();
    expect(useWorkspaceStore.getState().lldUnavailable).toBeNull();
  });
});
