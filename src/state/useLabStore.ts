import { create } from "zustand";
import { createChaosInjection } from "@/engine/labs/labRuntime";
import type { LabChaosDef, LabChaosInjection, LabDefinition } from "@/engine/labs/labTypes";

/**
 * Phase 11 interactive lab session state. Holds only learner input (overrides,
 * chaos injections, clock); every metric/snapshot is derived from the
 * deterministic lab runtime, never stored here.
 */
export interface LabStoreState {
  labId: string | null;
  durationMs: number;
  timeMs: number;
  isPlaying: boolean;
  playbackSpeed: 0.5 | 1 | 2;
  overrides: Record<string, number>;
  chaos: readonly LabChaosInjection[];
  highlightedControlId: string | null;
  activeExperimentId: string | null;
  /** When set, telemetry compares the live run against the default baseline. */
  compareWithBaseline: boolean;
  selectedNodeId: string | null;
  deckCollapsed: boolean;

  loadLab: (lab: LabDefinition) => void;
  setPlaying: (playing: boolean) => void;
  togglePlay: () => void;
  advance: (deltaMs: number) => void;
  seek: (timeMs: number) => void;
  setPlaybackSpeed: (speed: 0.5 | 1 | 2) => void;
  setParameter: (id: string, value: number, defaultValue: number) => void;
  triggerChaos: (trigger: LabChaosDef) => void;
  /** Reset to baseline: defaults, no chaos, t = 0 (same seed → same run). */
  resetToBaseline: () => void;
  selectExperiment: (id: string | null, highlightControlId?: string | null) => void;
  applyExperimentSetup: (
    lab: LabDefinition,
    experimentId: string
  ) => void;
  setCompareWithBaseline: (on: boolean) => void;
  setSelectedNodeId: (id: string | null) => void;
  toggleDeck: () => void;
}

const INITIAL = {
  labId: null,
  durationMs: 0,
  timeMs: 0,
  isPlaying: false,
  playbackSpeed: 1 as const,
  overrides: {},
  chaos: [] as readonly LabChaosInjection[],
  highlightedControlId: null,
  activeExperimentId: null,
  compareWithBaseline: false,
  selectedNodeId: null,
  deckCollapsed: false,
};

const clamp = (t: number, max: number) =>
  Number.isFinite(t) ? Math.min(max, Math.max(0, Math.round(t))) : 0;

export const useLabStore = create<LabStoreState>((set, get) => ({
  ...INITIAL,

  loadLab: (lab) => {
    if (get().labId === lab.id) return;
    set({ ...INITIAL, labId: lab.id, durationMs: lab.durationMs });
  },
  setPlaying: (isPlaying) => set({ isPlaying }),
  togglePlay: () =>
    set((s) =>
      // Replay from the start when play is pressed at the end.
      s.timeMs >= s.durationMs && !s.isPlaying
        ? { isPlaying: true, timeMs: 0 }
        : { isPlaying: !s.isPlaying }
    ),
  advance: (deltaMs) =>
    set((s) => {
      const next = clamp(s.timeMs + deltaMs * s.playbackSpeed, s.durationMs);
      return next >= s.durationMs
        ? { timeMs: s.durationMs, isPlaying: false }
        : { timeMs: next };
    }),
  seek: (timeMs) => set((s) => ({ timeMs: clamp(timeMs, s.durationMs) })),
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
  setParameter: (id, value, defaultValue) =>
    set((s) => {
      const overrides = { ...s.overrides };
      if (value === defaultValue) delete overrides[id];
      else overrides[id] = value;
      return { overrides };
    }),
  triggerChaos: (trigger) =>
    set((s) => ({
      chaos: [...s.chaos, createChaosInjection(trigger, s.timeMs, s.chaos)],
    })),
  resetToBaseline: () =>
    set({
      overrides: {},
      chaos: [],
      timeMs: 0,
      isPlaying: false,
      activeExperimentId: null,
      highlightedControlId: null,
      compareWithBaseline: false,
    }),
  selectExperiment: (activeExperimentId, highlightControlId = null) =>
    set({ activeExperimentId, highlightedControlId: highlightControlId }),
  applyExperimentSetup: (lab, experimentId) => {
    const experiment = lab.guidedExperiments.find((e) => e.id === experimentId);
    if (!experiment) return;
    const chaos: LabChaosInjection[] = [];
    for (const c of experiment.setup?.chaos ?? []) {
      const trigger = lab.chaosTriggers.find((t) => t.id === c.chaosId);
      if (trigger) chaos.push(createChaosInjection(trigger, c.atMs, chaos));
    }
    set({
      overrides: { ...(experiment.setup?.parameters ?? {}) },
      chaos,
      timeMs: 0,
      isPlaying: true,
      activeExperimentId: experiment.id,
      highlightedControlId: experiment.highlightControlId ?? null,
      compareWithBaseline: true,
    });
  },
  setCompareWithBaseline: (compareWithBaseline) => set({ compareWithBaseline }),
  setSelectedNodeId: (selectedNodeId) => set({ selectedNodeId }),
  toggleDeck: () => set((s) => ({ deckCollapsed: !s.deckCollapsed })),
}));
