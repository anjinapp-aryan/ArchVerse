"use client";

import React from "react";
import Link from "next/link";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import {
  type CameraPreset,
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
import {
  GridIcon,
  LayersIcon,
  ResetIcon,
  SidebarIcon,
  TagIcon,
  XRayIcon,
} from "./DraftingIcons";

const CAMERA_PRESETS: ReadonlyArray<{ id: CameraPreset; label: string }> = [
  { id: "isometric", label: "ISO" },
  { id: "top-blueprint", label: "TOP" },
  { id: "front-elevation", label: "FRONT" },
  { id: "side-elevation", label: "SIDE" },
];

export function DraftingHeader() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const activeDomain = useWorkspaceStore((s) => s.activeDomain);
  const viewMode = useWorkspaceStore((s) => s.viewMode);
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const explodedView = useWorkspaceStore((s) => s.explodedView);
  const xrayMode = useWorkspaceStore((s) => s.xrayMode);
  const showGrid = useWorkspaceStore((s) => s.showGrid);
  const showBalloons = useWorkspaceStore((s) => s.showBalloons);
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
  const setCameraPreset = useWorkspaceStore((s) => s.setCameraPreset);
  const requestCameraReset = useWorkspaceStore((s) => s.requestCameraReset);
  const toggleExplodedView = useWorkspaceStore((s) => s.toggleExplodedView);
  const toggleXrayMode = useWorkspaceStore((s) => s.toggleXrayMode);
  const toggleGrid = useWorkspaceStore((s) => s.toggleGrid);
  const toggleBalloons = useWorkspaceStore((s) => s.toggleBalloons);
  const toggleSideRail = useWorkspaceStore((s) => s.toggleSideRail);

  const currentDomain =
    LEARNING_DOMAINS.find((d) => d.id === activeDomain) ?? LEARNING_DOMAINS[0];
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
      className="border-b border-slate-300 bg-white text-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
        {/* Title Block & Sheet Identity */}
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center border border-slate-900 bg-slate-50 font-mono text-xs font-bold tracking-tighter text-slate-900">
            AV
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight text-slate-950">
                ArchVerse
              </h1>
              <span
                data-testid="header-sheet-code"
                className="hidden border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-slate-600 sm:inline-block"
              >
                {sheetCode}
              </span>
            </div>
            <p className="text-[11px] tracking-wide text-slate-500">
              Explore. Understand. Architect.
            </p>
          </div>
          <div className="flex items-center gap-1 font-mono text-[11px]">
            <Link
              href="/learn"
              data-testid="header-nav-paths"
              className="inline-flex h-7 items-center border border-slate-300 bg-white px-2 text-slate-700 transition-colors hover:border-slate-900 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
            >
              Paths
            </Link>
            <Link
              href="/dashboard"
              data-testid="header-nav-dashboard"
              className="inline-flex h-7 items-center border border-slate-300 bg-white px-2 text-slate-700 transition-colors hover:border-slate-900 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
            >
              Dashboard
            </Link>
          </div>
        </div>

        {/* Navigation: Blueprint Scene, Domain Selector & HLD/LLD Scope Toggle */}
        <nav
          aria-label="Architecture Domain Navigation"
          className="flex flex-wrap items-center gap-2"
        >
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <span className="hidden font-mono text-[10px] uppercase tracking-wider text-slate-500 md:inline">
              Scene
            </span>
            <select
              aria-label="Blueprint Scene"
              value={activeSceneId}
              onChange={(e) => setActiveSceneId(e.target.value as SceneId)}
              className="h-7 max-w-[190px] border border-slate-300 bg-white px-2 font-mono text-xs text-slate-800 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1 sm:max-w-none"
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
              className="inline-flex h-7 items-center border border-blue-700 bg-blue-50 px-2 font-mono text-[11px] font-semibold text-blue-800 transition-colors hover:bg-blue-700 hover:text-white"
            >
              Lesson 01
            </button>
          )}

          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <span className="hidden font-mono text-[10px] uppercase tracking-wider text-slate-500 md:inline">
              Domain
            </span>
            <select
              aria-label="Learning Domain"
              value={activeDomain}
              onChange={(e) =>
                setActiveDomain(e.target.value as LearningDomainId)
              }
              className="h-7 border border-slate-300 bg-white px-2 font-mono text-xs text-slate-800 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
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
            className="flex h-7 border border-slate-300 bg-slate-50 p-0.5 font-mono text-[11px]"
          >
            <button
              type="button"
              onClick={handleHldClick}
              aria-pressed={viewMode === "hld" && !isInsideLld}
              className={`px-2 transition-colors ${
                viewMode === "hld" && !isInsideLld
                  ? "bg-slate-900 font-semibold text-white"
                  : "text-slate-600 hover:text-slate-900"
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
                  ? "bg-slate-900 font-semibold text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              LLD
            </button>
          </div>

          <span className="hidden border-l border-slate-200 pl-2 font-mono text-[11px] text-slate-500 xl:inline">
            {currentDomain?.label} · {viewMode.toUpperCase()}
          </span>

          {isInsideLld && lldCurrent && (
            <span
              data-testid="header-lld-indicator"
              className="hidden max-w-[14rem] truncate border border-blue-700 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-800 lg:inline-block"
              title={lldCurrent.title}
            >
              LLD · {lldCurrent.title}
            </span>
          )}
        </nav>

        {/* Drafting Inspection Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="Camera Presets"
            className="flex h-7 border border-slate-300 bg-white font-mono text-[11px]"
          >
            {CAMERA_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setCameraPreset(preset.id)}
                aria-pressed={cameraPreset === preset.id}
                className={`border-r border-slate-200 px-2 last:border-r-0 transition-colors ${
                  cameraPreset === preset.id
                    ? "bg-blue-700 font-semibold text-white"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={requestCameraReset}
            aria-label="Reset Camera"
            title="Reset Camera to Active Preset"
            className="inline-flex h-7 items-center gap-1 border border-slate-300 bg-white px-2 font-mono text-[11px] text-slate-700 transition-colors hover:border-slate-500 hover:text-slate-950"
          >
            <ResetIcon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">RESET</span>
          </button>

          <button
            type="button"
            onClick={toggleExplodedView}
            aria-pressed={explodedView}
            aria-label="Toggle Exploded View"
            title="Toggle Exploded View"
            className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-[11px] transition-colors ${
              explodedView
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
            }`}
          >
            <LayersIcon />
            <span className="hidden sm:inline">Explode</span>
          </button>

          <button
            type="button"
            onClick={toggleXrayMode}
            aria-pressed={xrayMode}
            aria-label="Toggle X-Ray Cutaway"
            title="Toggle X-Ray Cutaway"
            className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-[11px] transition-colors ${
              xrayMode
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
            }`}
          >
            <XRayIcon />
            <span className="hidden sm:inline">X-Ray</span>
          </button>

          <button
            type="button"
            onClick={toggleGrid}
            aria-pressed={showGrid}
            aria-label="Toggle Drafting Grid"
            title="Toggle Drafting Grid"
            className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-[11px] transition-colors ${
              showGrid
                ? "border-slate-700 bg-slate-100 text-slate-900"
                : "border-slate-300 bg-white text-slate-500 hover:border-slate-500"
            }`}
          >
            <GridIcon />
            <span className="hidden md:inline">Grid</span>
          </button>

          <button
            type="button"
            onClick={toggleBalloons}
            aria-pressed={showBalloons}
            aria-label="Toggle Drafting Callouts"
            title="Toggle Drafting Balloons"
            className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-[11px] transition-colors ${
              showBalloons
                ? "border-slate-700 bg-slate-100 text-slate-900"
                : "border-slate-300 bg-white text-slate-500 hover:border-slate-500"
            }`}
          >
            <TagIcon />
            <span className="hidden md:inline">Callouts</span>
          </button>

          <button
            type="button"
            onClick={toggleSideRail}
            aria-pressed={isSideRailOpen}
            aria-label="Toggle Inspector Side Rail"
            title="Toggle Inspector Side Rail"
            className="hidden h-7 items-center gap-1 border border-slate-300 bg-white px-2 text-slate-700 hover:border-slate-500 lg:inline-flex"
          >
            <SidebarIcon />
          </button>
        </div>
      </div>
    </header>
  );
}
