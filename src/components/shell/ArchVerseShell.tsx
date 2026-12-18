"use client";

import React, { useEffect, useRef } from "react";
import { getCurriculumLesson } from "@/engine/learning/publicCurriculum";
import {
  type MobilePanelTab,
  type SceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { PersistentViewportHost } from "../viewport/PersistentViewportHost";
import { LldNavigationBar } from "../lld/LldNavigationBar";
import { LessonPersistenceSync } from "../learning/LessonPersistenceSync";
import { DraftingHeader } from "./DraftingHeader";
import { ExplanationPanel } from "./ExplanationPanel";
import { InspectionPanel } from "./InspectionPanel";
import { TelemetryRail } from "./TelemetryRail";
import { TimelineTransport } from "./TimelineTransport";
import { WorkspaceLabDeck } from "./WorkspaceLabDeck";

const MOBILE_TABS: readonly MobilePanelTab[] = [
  "explanation",
  "inspection",
  "telemetry",
];

export interface ArchVerseShellProps {
  readonly initialSceneId?: SceneId;
}

/**
 * Responsive Engineering Atlas Workspace Shell.
 * Keeps the PersistentViewportHost mounted stably across layout breakpoints
 * while prioritizing the 3D viewport (>= 65% desktop area) and putting the A–J
 * Explanation & Learning hero first in the inspector rail.
 */
export function ArchVerseShell({
  initialSceneId = "demo-server-rack",
}: ArchVerseShellProps) {
  const isSideRailOpen = useWorkspaceStore((s) => s.isSideRailOpen);
  const mobilePanelTab = useWorkspaceStore((s) => s.mobilePanelTab);
  const setMobilePanelTab = useWorkspaceStore((s) => s.setMobilePanelTab);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const sceneParam = params.get("scene");
    const previewJobParam = params.get("previewJobId");
    const curriculumLessonParam = params.get("curriculumLessonId");
    const isDynamicCurriculumLesson =
      Boolean(curriculumLessonParam) &&
      !getCurriculumLesson(curriculumLessonParam!);
    const store = useWorkspaceStore.getState();
    const failureScenarioParam = params.get("failureScenario");
    const returnToParam = params.get("returnTo");
    const safeReturnTo =
      returnToParam && /^\/(?!\/)/.test(returnToParam) ? returnToParam : null;
    if (safeReturnTo !== store.externalReturnHref) {
      store.setExternalReturnHref(safeReturnTo);
    }

    if (failureScenarioParam) {
      store.runFailureScenario(failureScenarioParam);
      store.setMobilePanelTab("telemetry");
      return;
    }

    if (
      sceneParam === "demo-server-rack" ||
      sceneParam === "demo-distributed-web-platform" ||
      sceneParam === "lesson-request-journey" ||
      Boolean(previewJobParam) ||
      isDynamicCurriculumLesson
    ) {
      return;
    }

    if (initialSceneId === "lesson-request-journey") {
      if (store.activeSceneId !== "lesson-request-journey") {
        store.startRequestJourneyLesson();
      }
    } else if (store.activeSceneId !== initialSceneId) {
      store.setActiveSceneId(initialSceneId);
    }
  }, [initialSceneId]);

  const activateMobileTab = (idx: number) => {
    const nextTab = MOBILE_TABS[idx];
    if (!nextTab) {
      return;
    }
    setMobilePanelTab(nextTab);
    tabRefs.current[idx]?.focus();
  };

  return (
    <div className="flex min-h-screen max-w-full flex-col overflow-x-clip bg-[var(--paper)] text-[var(--ink)] lg:h-screen lg:overflow-hidden">
      <DraftingHeader />
      <LessonPersistenceSync initialSceneId={initialSceneId} />

      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Primary Drafting Column: Persistent WebGL Viewport + Slim Timeline Dock */}
        {/* On lg the column scrolls internally so the viewport keeps its
            min height (timeline/deck scroll below it on short screens). */}
        <div
          data-testid="primary-drafting-column"
          className="flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-y-auto lg:overflow-x-hidden"
        >
          <LldNavigationBar />
          <PersistentViewportHost initialSceneId={initialSceneId} />
          <TimelineTransport />
          <WorkspaceLabDeck />
        </div>

        {/* Unified Responsive Inspector Rail: Learning Hero First -> Inspection -> Telemetry */}
        <aside
          aria-label="Blueprint Inspector Side Rail"
          className={`min-h-0 min-w-0 flex-col border-t border-[var(--rule)] bg-[var(--paper)] lg:w-[340px] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-t-0 xl:w-[376px] ${
            isSideRailOpen ? "flex" : "flex lg:hidden"
          }`}
        >
          {/* Mobile / Tablet Tab Switcher (< lg) */}
          <div
            role="tablist"
            aria-label="Mobile Inspector Panels"
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                const currentIdx = MOBILE_TABS.indexOf(mobilePanelTab);
                const delta = e.key === "ArrowRight" ? 1 : -1;
                const nextIdx =
                  (currentIdx + delta + MOBILE_TABS.length) %
                  MOBILE_TABS.length;
                activateMobileTab(nextIdx);
              } else if (e.key === "Home") {
                e.preventDefault();
                activateMobileTab(0);
              } else if (e.key === "End") {
                e.preventDefault();
                activateMobileTab(MOBILE_TABS.length - 1);
              }
            }}
            className="grid grid-cols-3 border-b border-[var(--rule)] bg-[var(--desk)] font-mono text-[11px] lg:hidden"
          >
            <button
              ref={(el) => {
                tabRefs.current[0] = el;
              }}
              id="tab-explanation"
              type="button"
              role="tab"
              tabIndex={mobilePanelTab === "explanation" ? 0 : -1}
              aria-selected={mobilePanelTab === "explanation"}
              aria-controls="panel-explanation"
              onClick={() => setMobilePanelTab("explanation")}
              className={`border-r border-[var(--rule)] min-h-9 px-1.5 py-2 font-medium transition-colors ${
                mobilePanelTab === "explanation"
                  ? "bg-[var(--paper)] font-semibold text-[var(--ink)]"
                  : "text-[var(--ink-2)]"
              }`}
            >
              Explanation
            </button>
            <button
              ref={(el) => {
                tabRefs.current[1] = el;
              }}
              id="tab-inspection"
              type="button"
              role="tab"
              tabIndex={mobilePanelTab === "inspection" ? 0 : -1}
              aria-selected={mobilePanelTab === "inspection"}
              aria-controls="panel-inspection"
              onClick={() => setMobilePanelTab("inspection")}
              className={`border-r border-[var(--rule)] min-h-9 px-1.5 py-2 font-medium transition-colors ${
                mobilePanelTab === "inspection"
                  ? "bg-[var(--paper)] font-semibold text-[var(--ink)]"
                  : "text-[var(--ink-2)]"
              }`}
            >
              Inspection
            </button>
            <button
              ref={(el) => {
                tabRefs.current[2] = el;
              }}
              id="tab-telemetry"
              type="button"
              role="tab"
              tabIndex={mobilePanelTab === "telemetry" ? 0 : -1}
              aria-selected={mobilePanelTab === "telemetry"}
              aria-controls="panel-telemetry"
              onClick={() => setMobilePanelTab("telemetry")}
              className={`min-h-9 px-1.5 py-2 font-medium transition-colors ${
                mobilePanelTab === "telemetry"
                  ? "bg-[var(--paper)] font-semibold text-[var(--ink)]"
                  : "text-[var(--ink-2)]"
              }`}
            >
              Telemetry &amp; Scenarios
            </button>
          </div>

          <div
            id="panel-explanation"
            role="tabpanel"
            aria-labelledby="tab-explanation"
            className={
              mobilePanelTab === "explanation" ? "block" : "hidden lg:block"
            }
          >
            <ExplanationPanel />
          </div>
          <div
            id="panel-inspection"
            role="tabpanel"
            aria-labelledby="tab-inspection"
            className={
              mobilePanelTab === "inspection" ? "block" : "hidden lg:block"
            }
          >
            <InspectionPanel />
          </div>
          <div
            id="panel-telemetry"
            role="tabpanel"
            aria-labelledby="tab-telemetry"
            className={
              mobilePanelTab === "telemetry" ? "block" : "hidden lg:block"
            }
          >
            <TelemetryRail />
          </div>
        </aside>
      </main>
    </div>
  );
}
