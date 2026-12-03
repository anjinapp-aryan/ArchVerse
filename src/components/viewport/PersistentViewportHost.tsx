"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  EngineQualityTier,
  EngineRenderStats,
  ProjectedAnnotation,
  ViewportStatus,
} from "@/engine/core/engineTypes";
import type { ViewportController } from "@/engine/viewport/viewportController";
import {
  acquireViewportController,
  detectQualityTier,
  releaseViewportController,
} from "@/engine/viewport/viewportLifecycle";
import {
  type PersistentViewportHandle,
  type ViewportDimensions,
  type ViewportMountStatus,
} from "@/engines/visual/viewportContract";
import { getCurriculumLesson } from "@/engine/learning/publicCurriculum";
import { getLldSceneId } from "@/engine/lld/visual";
import {
  type SceneId,
  isInteractiveLessonSceneId,
  selectActiveLldBlueprint,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { ViewportFallback } from "./ViewportFallback";
import { ViewportToolbar } from "./ViewportToolbar";

export interface PersistentViewportHostProps {
  readonly initialSceneId?: SceneId;
}

const INITIAL_STATS: EngineRenderStats = {
  calls: 0,
  triangles: 0,
  geometries: 0,
  textures: 0,
  programs: 0,
  frameTimeMs: 0,
  fps: 0,
};

const ZONE_COLS = ["1", "2", "3", "4", "5", "6", "7", "8"] as const;
const ZONE_ROWS = ["A", "B", "C", "D"] as const;

/**
 * Single persistent WebGL viewport mount host.
 *
 * Designed to stay mounted across Next.js lesson/mode transitions and React 19
 * StrictMode double-mounts so a single `ViewportController` and
 * `THREE.WebGLRenderer` persist without context leaks.
 */
export function PersistentViewportHost({
  initialSceneId,
}: PersistentViewportHostProps = {}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<PersistentViewportHandle | null>(null);
  const controllerRef = useRef<ViewportController | null>(null);

  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const showGrid = useWorkspaceStore((s) => s.showGrid);
  const showBalloons = useWorkspaceStore((s) => s.showBalloons);
  const cameraPreset = useWorkspaceStore((s) => s.cameraPreset);
  const viewMode = useWorkspaceStore((s) => s.viewMode);
  const explodedView = useWorkspaceStore((s) => s.explodedView);
  const xrayMode = useWorkspaceStore((s) => s.xrayMode);
  const scopedXrayPrimitiveId = useWorkspaceStore((s) => s.scopedXrayPrimitiveId);
  const selectedTarget = useWorkspaceStore((s) => s.selectedTarget);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);
  const activeLldBlueprint = useWorkspaceStore(selectActiveLldBlueprint);
  const renderedSceneId = activeLldBlueprint
    ? getLldSceneId(activeLldBlueprint.id)
    : activeSceneId;

  const [status, setStatus] = useState<ViewportStatus>("initializing");
  const [stats, setStats] = useState<EngineRenderStats>(INITIAL_STATS);
  const [qualityTier, setQualityTier] = useState<EngineQualityTier>(() =>
    detectQualityTier(typeof window !== "undefined" ? window.innerWidth : 1024)
  );
  const [annotations, setAnnotations] = useState<readonly ProjectedAnnotation[]>(
    []
  );
  const [dimensions, setDimensions] = useState<ViewportDimensions>({
    width: 0,
    height: 0,
    devicePixelRatio: 1,
  });

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const sceneParam = params.get("scene");
      const previewJobParam = params.get("previewJobId");
      const curriculumLessonParam = params.get("curriculumLessonId");
      const isDynamicLessonUrl =
        Boolean(previewJobParam) ||
        (Boolean(curriculumLessonParam) &&
          !getCurriculumLesson(curriculumLessonParam!));
      const store = useWorkspaceStore.getState();
      if (isDynamicLessonUrl) {
        // Dynamic preview/published AI bundles are hydrated asynchronously by LessonPersistenceSync.
      } else if (sceneParam === "lesson-request-journey") {
        if (store.activeSceneId !== "lesson-request-journey") {
          store.startRequestJourneyLesson();
        }
      } else if (
        sceneParam === "demo-server-rack" ||
        sceneParam === "demo-distributed-web-platform"
      ) {
        if (store.activeSceneId !== sceneParam) {
          store.setActiveSceneId(sceneParam);
        }
      } else if (initialSceneId === "lesson-request-journey") {
        if (store.activeSceneId !== "lesson-request-journey") {
          store.startRequestJourneyLesson();
        }
      } else if (
        initialSceneId &&
        store.activeSceneId !== initialSceneId
      ) {
        store.setActiveSceneId(initialSceneId);
      }
    }

    const readDims = (): ViewportDimensions => ({
      width: Math.round(el.clientWidth),
      height: Math.round(el.clientHeight),
      devicePixelRatio:
        typeof window !== "undefined"
          ? Math.min(window.devicePixelRatio || 1, 2)
          : 1,
    });

    const handle: PersistentViewportHandle = {
      container: el,
      rendererSlotId: "archverse-persistent-webgl-slot",
      getDimensions: readDims,
    };
    handleRef.current = handle;

    const initialDims = readDims();
    setDimensions(initialDims);

    const controller = acquireViewportController();
    controllerRef.current = controller;

    const unsubStatus = controller.subscribeStatus((nextStatus) => {
      setStatus(nextStatus);
      setQualityTier(controller.getQualityTier());
      useWorkspaceStore.getState().setViewportStatus(nextStatus);
    });
    const unsubStats = controller.subscribeStats((nextStats) => {
      setStats(nextStats);
    });
    const unsubAnnotations = controller.subscribeAnnotations((nextAnnotations) => {
      setAnnotations(nextAnnotations);
    });

    controller.attach(handle);
    setQualityTier(controller.getQualityTier());

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        const nextDims = readDims();
        setDimensions(nextDims);
        controller.resize(nextDims);
        setQualityTier(controller.getQualityTier());
      });
      observer.observe(el);
    }

    return () => {
      observer?.disconnect();
      unsubStatus();
      unsubStats();
      unsubAnnotations();
      releaseViewportController();
      controllerRef.current = null;
      handleRef.current = null;
    };
  }, [initialSceneId]);

  const mountStatus: ViewportMountStatus =
    status === "ready" ? "renderer-attached" : "mount-ready";

  const visibleAnnotations =
    showBalloons &&
    status === "ready" &&
    dimensions.width > 0 &&
    dimensions.height > 0
      ? annotations.filter((ann) => ann.visible)
      : [];

  const isNarrowMobile = dimensions.width > 0 && dimensions.width < 520;
  const activePrimitiveLabel =
    selectedTarget?.kind === "primitive"
      ? inspectionCatalog?.primitives.find((p) => p.id === selectedTarget.id)
          ?.displayName ?? selectedTarget.id
      : visibleAnnotations[0]?.label ?? null;

  return (
    <section
      aria-label="3D Blueprint Viewport"
      className="relative flex h-[45vh] min-h-[320px] flex-col overflow-hidden bg-[var(--paper)] sm:h-[48vh] sm:min-h-[380px] lg:h-auto lg:min-h-0 lg:flex-1"
    >
      {/* Persistent WebGL Mount Container */}
      <div
        ref={mountRef}
        data-testid="webgl-viewport-mount"
        data-renderer-slot="archverse-persistent-webgl-slot"
        data-mount-status={mountStatus}
        data-engine-status={status}
        data-active-scene={activeSceneId}
        data-rendered-scene={renderedSceneId}
        data-active-lld-blueprint={activeLldBlueprint?.id ?? ""}
        style={{ backgroundColor: showGrid ? undefined : "var(--paper)" }}
        className={`relative h-full w-full flex-1 select-none ${
          showGrid ? "drafting-sheet-grid" : "bg-white"
        }`}
      >
        {/* Outer Engineering Sheet Frame & Coordinate Zone Margin (Desktop >= lg) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 z-10 hidden border border-[var(--rule)] lg:block"
        >
          {/* Top Coordinate Ticks (1-8) */}
          <div className="absolute inset-x-3.5 top-0 grid h-[14px] grid-cols-8">
            {ZONE_COLS.map((col) => (
              <div
                key={`top-${col}`}
                className="flex items-center justify-center border-r border-[var(--rule)] font-mono text-[8.5px] leading-none text-[var(--ink-3)] last:border-r-0"
              >
                {col}
              </div>
            ))}
          </div>
          {/* Bottom Coordinate Ticks (1-8) */}
          <div className="absolute inset-x-3.5 bottom-0 grid h-[14px] grid-cols-8">
            {ZONE_COLS.map((col) => (
              <div
                key={`bot-${col}`}
                className="flex items-center justify-center border-r border-[var(--rule)] font-mono text-[8.5px] leading-none text-[var(--ink-3)] last:border-r-0"
              >
                {col}
              </div>
            ))}
          </div>
          {/* Left Coordinate Ticks (A-D) */}
          <div className="absolute inset-y-3.5 left-0 grid w-[14px] grid-rows-4">
            {ZONE_ROWS.map((row) => (
              <div
                key={`left-${row}`}
                className="flex items-center justify-center border-b border-[var(--rule)] font-mono text-[8.5px] leading-none text-[var(--ink-3)] last:border-b-0"
              >
                {row}
              </div>
            ))}
          </div>
          {/* Right Coordinate Ticks (A-D) */}
          <div className="absolute inset-y-3.5 right-0 grid w-[14px] grid-rows-4">
            {ZONE_ROWS.map((row) => (
              <div
                key={`right-${row}`}
                className="flex items-center justify-center border-b border-[var(--rule)] font-mono text-[8.5px] leading-none text-[var(--ink-3)] last:border-b-0"
              >
                {row}
              </div>
            ))}
          </div>
        </div>

        {/* Inner Active Ink Drafting Frame & Corner Registration Marks */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 z-10 border-[1.5px] border-[var(--ink)]/85 lg:inset-[22px]"
        >
          <span className="absolute -left-px -top-px h-2.5 w-2.5 border-l-2 border-t-2 border-[var(--ink)]" />
          <span className="absolute -right-px -top-px h-2.5 w-2.5 border-r-2 border-t-2 border-[var(--ink)]" />
          <span className="absolute -bottom-px -left-px h-2.5 w-2.5 border-b-2 border-l-2 border-[var(--ink)]" />
          <span className="absolute -bottom-px -right-px h-2.5 w-2.5 border-b-2 border-r-2 border-[var(--ink)]" />
        </div>

        {/* Non-overlapping Top Overlay Row: Sheet Stamp + Authoritative ViewportToolbar */}
        <div className="pointer-events-none absolute inset-x-4 top-3.5 z-20 flex flex-wrap items-start justify-between gap-1.5 lg:inset-x-8 lg:top-7">
          <div className="flex flex-wrap items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--ink-2)]">
            <span className="border border-[var(--rule)] bg-[var(--paper)]/95 px-1.5 py-0.5 font-semibold text-[var(--ink)]">
              VIEW: {cameraPreset}
            </span>
            <span className="border border-[var(--rule)] bg-[var(--paper)]/95 px-1.5 py-0.5">
              SCOPE: {viewMode}
            </span>
            {explodedView && (
              <span className="border border-[var(--flow-sync)] bg-[#eff6ff] px-1.5 py-0.5 font-semibold text-[#1e40af]">
                EXPLODED
              </span>
            )}
            {(xrayMode || scopedXrayPrimitiveId !== null) && (
              <span className="border border-[var(--ink)] bg-[var(--ink)] px-1.5 py-0.5 font-semibold text-white">
                {xrayMode ? "X-RAY" : "X-RAY SCOPED"}
              </span>
            )}
          </div>

          <ViewportToolbar
            status={status}
            stats={stats}
            qualityTier={qualityTier}
          />
        </div>

        {/* Projected SVG Drafting Leader-Lines & Margin-Pinned Numbered Callouts (Desktop / Tablet >= 520px) */}
        {visibleAnnotations.length > 0 && !isNarrowMobile && (
          <>
            <svg
              data-testid="viewport-annotations"
              aria-label="Blueprint Component Callouts"
              viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
              className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible"
            >
              {visibleAnnotations.map((ann) => {
                const isSelected =
                  selectedTarget?.kind === "primitive" &&
                  selectedTarget.id === ann.id;
                const pinX =
                  ann.side === "left"
                    ? Math.max(30, Math.min(ann.labelX, 38))
                    : Math.min(
                        dimensions.width - 30,
                        Math.max(ann.labelX, dimensions.width - 38)
                      );
                const elbowX =
                  ann.side === "left"
                    ? Math.min(ann.anchorX, Math.max(pinX + 18, ann.labelX + 20))
                    : Math.max(ann.anchorX, Math.min(pinX - 18, ann.labelX - 20));

                return (
                  <g key={ann.id} data-annotation-id={ann.id}>
                    <polyline
                      points={`${ann.anchorX},${ann.anchorY} ${elbowX},${ann.labelY} ${pinX},${ann.labelY}`}
                      fill="none"
                      stroke={isSelected ? "#2563eb" : "rgba(22, 27, 38, 0.58)"}
                      strokeWidth={isSelected ? 1.4 : 1}
                      strokeLinejoin="round"
                    />
                    <circle
                      cx={ann.anchorX}
                      cy={ann.anchorY}
                      r={isSelected ? 3.2 : 2.5}
                      fill={isSelected ? "#2563eb" : "#161b26"}
                      stroke="#f8f9fb"
                      strokeWidth={1.1}
                    />
                  </g>
                );
              })}
            </svg>

            <div className="pointer-events-none absolute inset-0 z-15 overflow-hidden">
              {visibleAnnotations.map((ann) => {
                const isSelected =
                  selectedTarget?.kind === "primitive" &&
                  selectedTarget.id === ann.id;
                const pinX =
                  ann.side === "left"
                    ? Math.max(30, Math.min(ann.labelX, 38))
                    : Math.min(
                        dimensions.width - 30,
                        Math.max(ann.labelX, dimensions.width - 38)
                      );

                return (
                  <div
                    key={ann.id}
                    style={{
                      left: `${pinX}px`,
                      top: `${ann.labelY}px`,
                    }}
                    className={`absolute -translate-y-1/2 flex items-center gap-1.5 border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                      isSelected
                        ? "border-[1.5px] border-[var(--flow-sync)] bg-[#eff6ff] text-[var(--ink)]"
                        : "border-[var(--ink)]/80 bg-[rgba(248,249,251,0.92)] text-[var(--ink)]"
                    } ${
                      ann.side === "left"
                        ? "translate-x-0"
                        : "-translate-x-full flex-row-reverse"
                    }`}
                  >
                    <span
                      className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border font-mono text-[9.5px] font-medium tabular-nums ${
                        isSelected
                          ? "border-[var(--flow-sync)] bg-[var(--flow-sync)] text-white"
                          : "border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)]"
                      }`}
                    >
                      {ann.number}
                    </span>
                    <span>{ann.label}</span>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Center Standby Placeholder (shown only while initializing) */}
        {status === "initializing" && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
            <div className="max-w-md border border-[var(--rule)] bg-[var(--paper)]/95 px-5 py-4 text-center">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--flow-sync)]">
                Initializing Drafting Viewport
              </p>
              <h2 className="atlas-serif-title mt-1 text-xl text-[var(--ink)]">
                Engineering Blueprint Canvas
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-2)]">
                Mounting persistent Three.js{" "}
                <code className="font-mono text-[11px] text-[var(--ink)]">
                  WebGLRenderer
                </code>{" "}
                and blueprint geometry.
              </p>
            </div>
          </div>
        )}

        {/* WebGL Unavailable / Context Lost Fallback Banner */}
        {(status === "fallback" || status === "context-lost") && (
          <ViewportFallback
            status={status}
            onRetry={() => controllerRef.current?.retryInitialization()}
          />
        )}

        {/* Non-overlapping Bottom Viewport Overlay Bar */}
        <div className="pointer-events-none absolute inset-x-4 bottom-3.5 z-10 flex flex-wrap items-center justify-between gap-2 lg:inset-x-8 lg:bottom-7">
          <div className="flex flex-wrap items-center gap-1.5">
            {isInteractiveLessonSceneId(activeSceneId) &&
              !activeLldBlueprint &&
              status === "ready" && (
                <div
                  data-testid="lesson-flow-legend"
                  aria-label="Lesson Packet Flow Legend"
                  className="flex flex-wrap items-center gap-2 border border-[var(--rule)] bg-[var(--paper)]/95 px-2 py-0.5 font-mono text-[9.5px] text-[var(--ink-2)]"
                >
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--flow-sync)]" />
                    <span>Request</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--flow-response)]" />
                    <span>Response</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--flow-async)]" />
                    <span>Async</span>
                  </span>
                </div>
              )}

            {/* Compact single-line focused component pill on narrow mobile (< 520px) */}
            {isNarrowMobile && showBalloons && activePrimitiveLabel && (
              <div
                data-testid="mobile-active-component-pill"
                className="inline-flex items-center gap-1.5 border border-[var(--ink)] bg-[var(--paper)]/95 px-2 py-0.5 font-mono text-[9.5px] font-medium text-[var(--ink)]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--flow-sync)]" />
                <span className="max-w-[160px] truncate">
                  {activePrimitiveLabel}
                </span>
              </div>
            )}
          </div>

          {/* Drafting Dimensions & Renderer Slot Readout (compact & unobtrusive) */}
          <div
            data-testid="viewport-dimensions"
            className="hidden border border-[var(--rule)] bg-[var(--paper)]/90 px-2 py-0.5 font-mono text-[9.5px] tabular-nums text-[var(--ink-3)] sm:block"
          >
            {dimensions.width} × {dimensions.height}px · DPR{" "}
            {dimensions.devicePixelRatio} · {mountStatus}
          </div>
        </div>
      </div>
    </section>
  );
}
