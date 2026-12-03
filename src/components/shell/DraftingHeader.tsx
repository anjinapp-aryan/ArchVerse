"use client";

import React from "react";
import Link from "next/link";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import {
  LEARNING_DOMAINS,
  type LearningDomainId,
  SHELL_BLUEPRINT_PLACEHOLDER,
} from "@/engines/content/shellSchema";
import {
  SCENE_OPTIONS,
  type SceneId,
  getActiveLessonDefinition,
  isInteractiveLessonSceneId,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { SidebarIcon } from "./DraftingIcons";

export function DraftingHeader() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const activeDomain = useWorkspaceStore((s) => s.activeDomain);
  const viewMode = useWorkspaceStore((s) => s.viewMode);
  const isSideRailOpen = useWorkspaceStore((s) => s.isSideRailOpen);
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);

  const setActiveSceneId = useWorkspaceStore((s) => s.setActiveSceneId);
  const startRequestJourneyLesson = useWorkspaceStore(
    (s) => s.startRequestJourneyLesson
  );
  const setActiveDomain = useWorkspaceStore((s) => s.setActiveDomain);
  const setViewMode = useWorkspaceStore((s) => s.setViewMode);
  const enterLldForSelectedComponent = useWorkspaceStore(
    (s) => s.enterLldForSelectedComponent
  );
  const returnToLldHld = useWorkspaceStore((s) => s.returnToLldHld);
  const toggleSideRail = useWorkspaceStore((s) => s.toggleSideRail);

  const isLessonScene = isInteractiveLessonSceneId(activeSceneId);
  const activeLesson = isLessonScene
    ? getActiveLessonDefinition(activeSceneId)
    : null;
  const sheetCode = activeLesson
    ? activeLesson.sheetCode
    : SHELL_BLUEPRINT_PLACEHOLDER.sheetCode;
  const lldCurrent = lldNavigation
    ? getLldNavigationCurrent(lldNavigation)
    : null;
  const isInsideLld = lldCurrent?.level === "lld";

  const handleHldClick = () => {
    if (isInsideLld) {
      returnToLldHld();
      return;
    }
    setViewMode("hld");
  };

  const handleLldClick = () => {
    if (isInsideLld) {
      return;
    }
    if (enterLldForSelectedComponent()) {
      return;
    }
    // No drillable component is selected: keep the explicit level indicator in
    // sync so the next selection can enter its blueprint.
    setViewMode("lld");
  };

  return (
    <header
      data-testid="drafting-header"
      className="border-b border-[var(--rule)] bg-[var(--paper)] text-[var(--ink)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:px-4 lg:h-11 lg:flex-nowrap lg:py-0">
        {/* Atlas Identity & Platform Navigation */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center border border-[var(--ink)] bg-[var(--desk)] font-mono text-[11px] font-bold tracking-tighter text-[var(--ink)]">
            AV
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <h1 className="atlas-serif-title truncate text-[21px] leading-none text-[var(--ink)]">
              ArchVerse
            </h1>
            <span
              data-testid="header-sheet-code"
              className="hidden border border-[var(--rule)] bg-[var(--desk)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.06em] text-[var(--ink-2)] sm:inline-block"
            >
              {sheetCode}
            </span>
          </div>

          <div className="flex items-center gap-1 border-l border-[var(--rule)] pl-2 font-mono text-[10.5px]">
            <Link
              href="/learn"
              data-testid="header-nav-paths"
              className="inline-flex h-7 items-center border border-[var(--rule)] bg-[var(--paper)] px-2 text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
            >
              Paths
            </Link>
            <Link
              href="/dashboard"
              data-testid="header-nav-dashboard"
              className="inline-flex h-7 items-center border border-[var(--rule)] bg-[var(--paper)] px-2 text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)]"
            >
              Dashboard
            </Link>
          </div>
        </div>

        {/* Atlas Sheet Controls: Scene, Domain & HLD/LLD Scope */}
        <nav
          aria-label="Architecture Domain Navigation"
          className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:gap-2"
        >
          <label className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--ink-2)]">
            <span className="hidden font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--ink-3)] xl:inline">
              Scene
            </span>
            <select
              aria-label="Blueprint Scene"
              value={activeSceneId}
              onChange={(e) => setActiveSceneId(e.target.value as SceneId)}
              className="h-7 min-w-0 max-w-[155px] border border-[var(--rule)] bg-[var(--paper)] px-1.5 font-mono text-[11px] text-[var(--ink)] focus:border-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)] sm:max-w-[220px]"
            >
              {SCENE_OPTIONS.map((scene) => (
                <option key={scene.id} value={scene.id}>
                  {scene.label}
                </option>
              ))}
              {activeLesson &&
                !SCENE_OPTIONS.some((s) => s.id === activeSceneId) && (
                  <option value={activeSceneId}>
                    {activeLesson.sheetCode} — {activeLesson.title}
                  </option>
                )}
            </select>
          </label>

          {activeSceneId !== "lesson-request-journey" && (
            <button
              type="button"
              data-testid="header-lesson-01-btn"
              onClick={startRequestJourneyLesson}
              className="inline-flex h-7 items-center border border-[var(--flow-sync)] bg-[#eff6ff] px-2 font-mono text-[10.5px] font-semibold text-[#1e40af] transition-colors hover:bg-[var(--flow-sync)] hover:text-white"
            >
              Lesson 01
            </button>
          )}

          <label className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--ink-2)]">
            <span className="hidden font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--ink-3)] xl:inline">
              Domain
            </span>
            <select
              aria-label="Learning Domain"
              value={activeDomain}
              onChange={(e) =>
                setActiveDomain(e.target.value as LearningDomainId)
              }
              className="h-7 min-w-0 max-w-[130px] border border-[var(--rule)] bg-[var(--paper)] px-1.5 font-mono text-[11px] text-[var(--ink)] focus:border-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--flow-sync)] sm:max-w-none"
            >
              {LEARNING_DOMAINS.map((domain) => (
                <option key={domain.id} value={domain.id}>
                  {domain.code} · {domain.label}
                </option>
              ))}
            </select>
          </label>

          <div
            role="group"
            aria-label="Architecture Abstraction Level"
            className="flex h-7 border border-[var(--rule)] bg-[var(--desk)] p-0.5 font-mono text-[10.5px]"
          >
            <button
              type="button"
              onClick={handleHldClick}
              aria-pressed={viewMode === "hld" && !isInsideLld}
              className={`px-2 transition-colors ${
                viewMode === "hld" && !isInsideLld
                  ? "bg-[var(--ink)] font-semibold text-white"
                  : "text-[var(--ink-2)] hover:text-[var(--ink)]"
              }`}
            >
              HLD
            </button>
            <button
              type="button"
              onClick={handleLldClick}
              aria-pressed={isInsideLld || viewMode === "lld"}
              className={`px-2 transition-colors ${
                isInsideLld || viewMode === "lld"
                  ? "bg-[var(--ink)] font-semibold text-white"
                  : "text-[var(--ink-2)] hover:text-[var(--ink)]"
              }`}
            >
              LLD
            </button>
          </div>

          {isInsideLld && lldCurrent && (
            <span
              data-testid="header-lld-indicator"
              className="hidden max-w-[12rem] truncate border border-[var(--flow-sync)] bg-[#eff6ff] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[#1e40af] xl:inline-block"
              title={lldCurrent.title}
            >
              LLD · {lldCurrent.title}
            </span>
          )}

          <button
            type="button"
            onClick={toggleSideRail}
            aria-pressed={isSideRailOpen}
            aria-label="Toggle Inspector Side Rail"
            title="Toggle Inspector Side Rail"
            className="hidden h-7 items-center gap-1 border border-[var(--rule)] bg-[var(--paper)] px-2 text-[var(--ink-2)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)] lg:inline-flex"
          >
            <SidebarIcon className="h-3.5 w-3.5" />
          </button>
        </nav>
      </div>
    </header>
  );
}
