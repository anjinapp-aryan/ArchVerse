"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { PlatformTopNav } from "@/components/learning/PlatformTopNav";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { ArchitectureLibraryControls } from "./ArchitectureLibrary";
import { ComponentPalette } from "./ComponentPalette";
import { InspectorPanel } from "./InspectorPanel";
import { SimulationPanel } from "./SimulationPanel";
import { WorkbenchToolbar } from "./WorkbenchToolbar";
import "@xyflow/react/dist/base.css";
import "./workbench.css";

const ArchitectureCanvas = dynamic(() => import("./ArchitectureCanvas").then((m) => m.ArchitectureCanvas), {
  ssr: false,
  loading: () => (
    <div data-testid="workbench-canvas-loading" className="wb-canvas wb-micro" style={{ display: "grid", placeItems: "center" }}>
      Loading canvas…
    </div>
  ),
});

const ChallengePanel = dynamic(() => import("./ChallengePanel").then((m) => m.ChallengePanel), { ssr: false });

type MobileTab = "palette" | "inspect" | "simulate" | "challenge";

export interface WorkbenchAppProps {
  readonly initialArchitectureId?: string | null;
  /** Phase 14: validated challenge id; enables challenge mode. */
  readonly challengeId?: string | null;
  /** Phase 14: past attempt whose design should be reopened. */
  readonly attemptId?: string | null;
}

export function WorkbenchApp({ initialArchitectureId = null, challengeId = null, attemptId = null }: WorkbenchAppProps) {
  const [tab, setTab] = useState<MobileTab>("palette");
  const [simOpen, setSimOpen] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [challengeOpen, setChallengeOpen] = useState(true);

  // Warn before leaving with unsaved edits to a non-empty architecture.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const state = useWorkbenchStore.getState();
      if (state.dirty && state.document.nodes.length > 0) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Prevent stale challenge state from leaking into freeform `/workbench`, while preserving freeform edits.
  useEffect(() => {
    if (challengeId) return;
    const store = useWorkbenchStore.getState();
    if (store.sessionContext?.kind === "challenge") {
      store.newDocument(undefined, { context: { kind: "freeform", architectureId: null } });
    } else if (!initialArchitectureId && store.sessionContext === null) {
      store.setSessionContext({ kind: "freeform", architectureId: null });
    }
  }, [challengeId, initialArchitectureId]);

  useEffect(() => {
    if (window.innerWidth < 1024) {
      setSimOpen(false);
      setPaletteOpen(false);
    }
  }, []);

  return (
    <div data-testid="workbench-root" className="wb-root drafting-sheet-grid" data-tab={tab} data-palette-open={paletteOpen} data-sim-open={simOpen} data-challenge={challengeId ? "true" : undefined}>
      <PlatformTopNav sheetCode="AV-ARCHITECT" />

      <div className="wb-header">
        <div className="wb-title-block">
          <h1 className="font-serif wb-title">Architecture Workbench</h1>
          <p className="wb-micro" style={{ margin: 0 }}>
            Explore. Understand. Architect.
          </p>
        </div>
        <WorkbenchToolbar />
        <ArchitectureLibraryControls initialArchitectureId={initialArchitectureId} />
      </div>

      <div className="wb-body">
        <div className="wb-tabs" role="tablist" aria-label="Workbench panels">
          {(
            [
              ["palette", "Palette"],
              ["inspect", "Inspect"],
              ["simulate", "Simulate"],
              ...(challengeId ? ([["challenge", "Challenge"]] as const) : []),
            ] as ReadonlyArray<readonly [MobileTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-testid={`wb-tab-${id}`}
              className="wb-tab"
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <section className="wb-cell wb-palette-cell" data-cell="palette" aria-label="Component palette">
          <button
            type="button"
            className="wb-btn wb-palette-toggle"
            aria-expanded={paletteOpen}
            aria-controls="wb-palette-body"
            onClick={() => setPaletteOpen((open) => !open)}
          >
            {paletteOpen ? "Hide components" : "Show components"}
          </button>
          <div id="wb-palette-body" className="wb-palette-body">
            <ComponentPalette />
          </div>
        </section>

        <div className="wb-canvas-cell">
          <ArchitectureCanvas />
        </div>

        <aside className="wb-cell wb-inspector-cell" data-cell="inspect" aria-label="Inspector">
          <InspectorPanel />
        </aside>

        {challengeId && (
          <ChallengePanel challengeId={challengeId} attemptId={attemptId} open={challengeOpen} onToggle={() => setChallengeOpen((o) => !o)} />
        )}

        <section className="wb-dock" data-cell="simulate" aria-label="Simulation">
          <button
            type="button"
            className="wb-btn wb-dock-toggle"
            aria-expanded={simOpen}
            aria-controls="wb-dock-body"
            onClick={() => setSimOpen((open) => !open)}
          >
            <span className="wb-micro">Simulation</span> {simOpen ? "▾ Collapse" : "▸ Expand"}
          </button>
          <div id="wb-dock-body" className="wb-dock-body">
            <SimulationPanel routeKey={`${initialArchitectureId ?? ""}:${challengeId ?? ""}:${attemptId ?? ""}`} />
          </div>
        </section>
      </div>
    </div>
  );
}
