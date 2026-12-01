import { beforeEach, describe, expect, it } from "vitest";
import { REVISION } from "three";
import {
  LEARNING_DOMAINS,
  SHELL_BLUEPRINT_PLACEHOLDER,
  ShellBlueprintMetadataSchema,
} from "@/engines/content/shellSchema";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

describe("ArchVerse Phase 1.1 Shell Contracts", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeDomain: "hld",
      viewMode: "hld",
      isPlaying: false,
      currentTimeMs: 0,
      durationMs: SHELL_BLUEPRINT_PLACEHOLDER.durationMs,
      playbackSpeed: 1,
      cameraPreset: "isometric",
      explodedView: false,
      xrayMode: false,
      showGrid: true,
      showBalloons: true,
      activeScenario: "nominal",
      isSideRailOpen: true,
      mobilePanelTab: "explanation",
    });
  });

  it("validates the placeholder blueprint metadata and covers all 8 learning domains", () => {
    const parsed = ShellBlueprintMetadataSchema.parse(
      SHELL_BLUEPRINT_PLACEHOLDER
    );
    expect(parsed.phases).toHaveLength(4);
    expect(LEARNING_DOMAINS).toHaveLength(8);
  });

  it("clamps scrubbing and timeline steps deterministically within [0, durationMs]", () => {
    const store = useWorkspaceStore.getState();

    store.stepForward(2_500);
    expect(useWorkspaceStore.getState().currentTimeMs).toBe(2_500);

    store.stepBackward(5_000);
    expect(useWorkspaceStore.getState().currentTimeMs).toBe(0);

    store.scrubTo(99_999);
    expect(useWorkspaceStore.getState().currentTimeMs).toBe(
      SHELL_BLUEPRINT_PLACEHOLDER.durationMs
    );

    store.resetTimeline();
    expect(useWorkspaceStore.getState().currentTimeMs).toBe(0);
    expect(useWorkspaceStore.getState().isPlaying).toBe(false);
  });

  it("updates inspection, navigation, and scenario UI toggles cleanly", () => {
    const store = useWorkspaceStore.getState();

    store.setActiveDomain("distributed-systems");
    store.setViewMode("lld");
    store.setCameraPreset("top-blueprint");
    store.toggleExplodedView();
    store.toggleXrayMode();
    store.setActiveScenario("traffic-spike");

    const next = useWorkspaceStore.getState();
    expect(next.activeDomain).toBe("distributed-systems");
    expect(next.viewMode).toBe("lld");
    expect(next.cameraPreset).toBe("top-blueprint");
    expect(next.explodedView).toBe(true);
    expect(next.xrayMode).toBe(true);
    expect(next.activeScenario).toBe("traffic-spike");
  });

  it("resolves installed Three.js dependency without instantiating scenes", () => {
    expect(typeof REVISION).toBe("string");
    expect(REVISION.length).toBeGreaterThan(0);
  });
});
