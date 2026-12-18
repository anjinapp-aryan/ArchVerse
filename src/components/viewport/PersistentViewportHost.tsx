"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { FLOW_SEMANTIC_COLORS } from "@/engine/primitives/flowStyle";
import {
  BADGE_DEFAULTS,
  BADGE_ROLE_COLORS,
  CANVAS_METRICS_STRIP,
  resolveBadgeRole,
  setMeasuredMetricsStripTop,
} from "@/engine/viewport/nodeBadgeLayout";
import { CanvasMetricsStrip } from "./CanvasMetricsStrip";
import { getLldSceneId } from "@/engine/lld/visual";
import {
  type SceneId,
  isInteractiveLessonSceneId,
  selectActiveLldBlueprint,
  useWorkspaceStore,
} from "@/state/useWorkspaceStore";
import { getSceneSchematicLayout } from "@/engine/schematic/schematicAdapter";
import {
  isSchematicModeAvailable,
  resolveEffectiveViewportMode,
} from "@/engine/viewport/viewportModeState";
import { WorkspaceSchematicView } from "@/components/viewport/WorkspaceSchematicView";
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

/** Gap between the measured toolbar row and the metrics strip. */
const METRICS_STRIP_GAP_PX = 6;

const ZONE_COLS = ["1", "2", "3", "4", "5", "6", "7", "8"] as const;
const ZONE_ROWS = ["A", "B", "C", "D"] as const;

/** Flow legend built from the engine's semantic colours plus conduit states. */
const FLOW_LEGEND_ITEMS: ReadonlyArray<{
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly shape: "dot" | "bar";
}> = [
  { key: "request", label: "Request", color: FLOW_SEMANTIC_COLORS.request, shape: "dot" },
  { key: "response", label: "Response", color: FLOW_SEMANTIC_COLORS.response, shape: "dot" },
  { key: "async", label: "Async", color: FLOW_SEMANTIC_COLORS.async, shape: "dot" },
  { key: "slow", label: "Slow", color: FLOW_SEMANTIC_COLORS.slow, shape: "dot" },
  { key: "error", label: "Error", color: FLOW_SEMANTIC_COLORS.error, shape: "dot" },
  { key: "active", label: "Active hop", color: FLOW_SEMANTIC_COLORS.request, shape: "bar" },
  { key: "idle", label: "Idle", color: "#5d7096", shape: "bar" },
];

function clampNumber(value: number, min: number, max: number): number {
  if (min > max) return (min + max) / 2;
  return Math.min(Math.max(value, min), max);
}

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
  // Top overlay row (sheet stamp + toolbar) can wrap to two lines on narrower
  // canvases; the metrics strip is placed below its measured bottom edge so it
  // never covers toolbar controls.
  const overlayRowRef = useRef<HTMLDivElement | null>(null);
  const [overlayRowBottom, setOverlayRowBottom] = useState<number | null>(null);
  useEffect(() => {
    const row = overlayRowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const next = Math.ceil(row.offsetTop + row.offsetHeight);
      // Bail out when unchanged so ResizeObserver churn never re-renders.
      setOverlayRowBottom((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    // Web fonts / orientation changes can re-wrap the row without resizing it.
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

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
  const requestedViewportMode = useWorkspaceStore((s) => s.viewportMode);
  const modeAvailability = {
    hasSchematicLayout: getSceneSchematicLayout(activeSceneId) !== null,
    lldActive: Boolean(activeLldBlueprint),
  };
  const schematicAvailable = isSchematicModeAvailable(modeAvailability);
  // Effective mode: a persisted "2d" preference falls back to 3D whenever the
  // current scene has no schematic layout or an LLD blueprint is active.
  const effectiveMode = resolveEffectiveViewportMode(
    requestedViewportMode,
    modeAvailability
  );
  const is2D = effectiveMode === "2d";
  // Toolbar contents differ per mode, so the overlay row can re-wrap on a mode
  // switch. Re-measure synchronously (before paint) so the remounted metrics
  // strip never renders one frame against the previous mode's row height.
  useLayoutEffect(() => {
    const row = overlayRowRef.current;
    if (!row) return;
    const next = Math.ceil(row.offsetTop + row.offsetHeight);
    setOverlayRowBottom((prev) => (prev === next ? prev : next));
  }, [is2D]);
  const is2DRef = useRef(is2D);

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
  // Engineering readouts (FPS/DC, dimensions, coordinate frame) are shown only
  // with `?debug`. Read after mount so SSR and hydration markup match.
  const [showDebug, setShowDebug] = useState(false);
  useEffect(() => {
    setShowDebug(new URLSearchParams(window.location.search).has("debug"));
    // Restore the persisted 3D/2D preference after mount so SSR markup (always
    // "3d") and the first client render match.
    useWorkspaceStore.getState().hydrateViewportMode();
  }, []);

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
        // In 2D the mount grows with the schematic (h-auto on mobile); the
        // paused renderer must not reallocate a buffer for that height. The
        // effect below resizes once when 3D resumes.
        if (is2DRef.current) return;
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

  // Pause WebGL draws (never dispose) while the effective mode is 2D. Declared
  // after the attach effect so the controller exists on first run; re-run on
  // status changes so a retry/restore honours the current mode.
  useEffect(() => {
    is2DRef.current = is2D;
    const controller = controllerRef.current;
    controller?.setRenderPaused(is2D);
    const handle = handleRef.current;
    if (!is2D && controller && handle) {
      const dims = handle.getDimensions();
      setDimensions(dims);
      controller.resize(dims);
      setQualityTier(controller.getQualityTier());
    }
  }, [is2D, status, initialSceneId]);

  // The metrics strip's actual top (below the measured toolbar row) is pushed
  // imperatively to the badge layout so its reserve follows the strip.
  const metricsStripVisible =
    !is2D &&
    status === "ready" &&
    dimensions.width >= CANVAS_METRICS_STRIP.minCanvasWidth;
  const metricsStripTop =
    overlayRowBottom === null ? null : overlayRowBottom + METRICS_STRIP_GAP_PX;
  useEffect(() => {
    setMeasuredMetricsStripTop(metricsStripVisible ? metricsStripTop : null);
    return () => setMeasuredMetricsStripTop(null);
  }, [metricsStripVisible, metricsStripTop]);

  const mountStatus: ViewportMountStatus =
    status === "ready" ? "renderer-attached" : "mount-ready";

  const visibleAnnotations =
    !is2D &&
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
      className={`relative flex min-h-[320px] min-w-0 flex-col overflow-hidden bg-[var(--paper)] sm:min-h-[380px] lg:h-auto lg:min-h-[360px] lg:flex-1 ${
        is2D ? "h-auto" : "h-[45vh] sm:h-[48vh]"
      }`}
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
        data-viewport-mode={effectiveMode}
        data-render-paused={is2D ? "true" : "false"}
        style={{ backgroundColor: showGrid ? undefined : "var(--paper)" }}
        className={`relative h-full w-full flex-1 select-none ${
          showGrid ? "drafting-sheet-grid" : "bg-white"
        }`}
      >
        {/* Outer Engineering Sheet Frame & Coordinate Zone Margin (Desktop >= lg, `?debug` only) */}
        <div
          aria-hidden="true"
          data-testid="viewport-coordinate-frame"
          className={`pointer-events-none absolute inset-2 z-10 hidden border border-[var(--rule)] ${
            showDebug ? "lg:block" : ""
          }`}
        >
          {/* Top Coordinate Ticks (1-8) */}
          <div className="absolute inset-x-3.5 top-0 grid h-[14px] grid-cols-8">
            {ZONE_COLS.map((col) => (
              <div
                key={`top-${col}`}
                className="flex items-center justify-center border-r border-[var(--rule)] font-mono text-[11px] leading-none text-[var(--ink-3)] last:border-r-0"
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
                className="flex items-center justify-center border-r border-[var(--rule)] font-mono text-[11px] leading-none text-[var(--ink-3)] last:border-r-0"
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
                className="flex items-center justify-center border-b border-[var(--rule)] font-mono text-[11px] leading-none text-[var(--ink-3)] last:border-b-0"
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
                className="flex items-center justify-center border-b border-[var(--rule)] font-mono text-[11px] leading-none text-[var(--ink-3)] last:border-b-0"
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
        <div
          ref={overlayRowRef}
          className="pointer-events-none absolute inset-x-4 top-3.5 z-20 flex flex-wrap items-start justify-between gap-1.5 lg:inset-x-8 lg:top-7"
        >
          <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--ink-2)]">
            <span className="border border-[var(--rule)] bg-[var(--paper)]/95 px-1.5 py-0.5 font-semibold text-[var(--ink)]">
              VIEW: {is2D ? "2D schematic" : cameraPreset}
            </span>
            <span className="border border-[var(--rule)] bg-[var(--paper)]/95 px-1.5 py-0.5">
              SCOPE: {viewMode}
            </span>
            {!is2D && explodedView && (
              <span className="border border-[var(--flow-sync)] bg-[#0f2547] px-1.5 py-0.5 font-semibold text-[#7dc0ff]">
                EXPLODED
              </span>
            )}
            {!is2D && (xrayMode || scopedXrayPrimitiveId !== null) && (
              <span className="border border-[var(--ink)] bg-[var(--ink)] px-1.5 py-0.5 font-semibold text-white">
                {xrayMode ? "X-RAY" : "X-RAY SCOPED"}
              </span>
            )}
          </div>

          <ViewportToolbar
            status={status}
            stats={stats}
            qualityTier={qualityTier}
            showDebug={showDebug}
            effectiveMode={effectiveMode}
            schematicAvailable={schematicAvailable}
          />
        </div>

        {/* 2D schematic layer: the WebGL canvas stays mounted underneath
            (visibility:hidden, draws paused) so switching back is instant. */}
        {is2D && (
          <div
            data-viewport-layer="schematic"
            className="relative z-[5] mx-3 mb-3 mt-12 lg:absolute lg:inset-x-[26px] lg:bottom-[26px] lg:top-16 lg:m-0"
          >
            <WorkspaceSchematicView />
          </div>
        )}

        {/* Live Metrics Strip (DOM overlay, 0 draw calls; footprint reserved in badge layout) */}
        {metricsStripVisible && (
          <CanvasMetricsStrip
            minTopPx={metricsStripTop === null ? undefined : metricsStripTop}
          />
        )}

        {/* Anchored On-Node Pill Badges (pure DOM/SVG overlay, 0 WebGL draw calls; >= 520px) */}
        {visibleAnnotations.length > 0 && !isNarrowMobile && (
          <>
            <svg
              data-testid="viewport-annotations"
              aria-label="Blueprint Component Callouts"
              viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
              className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible"
            >
              {visibleAnnotations.map((ann) => {
                const isActive = ann.active === true;
                const halfW = (ann.badgeWidth ?? 80) / 2;
                const halfH = BADGE_DEFAULTS.badgeHeight / 2;
                // Short stem from the node anchor to the nearest badge edge.
                const attachX = clampNumber(
                  ann.anchorX,
                  ann.labelX - halfW + 10,
                  ann.labelX + halfW - 10
                );
                const attachY =
                  ann.anchorY >= ann.labelY
                    ? ann.labelY + halfH
                    : ann.labelY - halfH;
                const stroke = isActive ? "#38bdf8" : "#8497ba";
                return (
                  <g
                    key={ann.id}
                    data-annotation-id={ann.id}
                    data-annotation-active={isActive ? "true" : "false"}
                  >
                    <line
                      x1={ann.anchorX}
                      y1={ann.anchorY}
                      x2={attachX}
                      y2={attachY}
                      stroke={stroke}
                      strokeOpacity={isActive ? 0.9 : 0.55}
                      strokeWidth={isActive ? 1.6 : 1.2}
                      strokeLinecap="round"
                    />
                    <circle
                      cx={ann.anchorX}
                      cy={ann.anchorY}
                      r={isActive ? 3.4 : 2.6}
                      fill={stroke}
                      stroke="#050912"
                      strokeWidth={1.2}
                    />
                    <circle cx={attachX} cy={attachY} r={1.4} fill={stroke} />
                  </g>
                );
              })}
            </svg>

            <div
              data-testid="viewport-node-badges"
              className="pointer-events-none absolute inset-0 z-15 overflow-hidden"
            >
              {visibleAnnotations.map((ann) => {
                const isActive = ann.active === true;
                const role = resolveBadgeRole(ann.category, ann.label);
                const text = ann.badgeLabel ?? ann.label;
                return (
                  <div
                    key={ann.id}
                    data-badge-id={ann.id}
                    data-badge-role={role}
                    data-badge-active={isActive ? "true" : "false"}
                    title={ann.label}
                    style={{
                      left: `${ann.labelX}px`,
                      top: `${ann.labelY}px`,
                      height: `${BADGE_DEFAULTS.badgeHeight}px`,
                      boxShadow: isActive
                        ? "0 0 0 4px rgba(37, 99, 235, 0.18), 0 2px 8px rgba(15, 23, 42, 0.18)"
                        : "0 1px 2px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08)",
                    }}
                    className={`absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold leading-none tracking-[-0.005em] transition-[border-color,background-color,box-shadow] duration-200 ${
                      isActive
                        ? "border-2 border-[var(--flow-sync)] bg-[#0f2547] text-[#9ccfff]"
                        : "border-[1.5px] border-[#5d7096] bg-white text-[#e8eef9]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full ring-1 ring-black/10"
                      style={{
                        backgroundColor:
                          ann.accentColor ?? BADGE_ROLE_COLORS[role],
                      }}
                    />
                    <span>{text}</span>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Center Standby Placeholder (shown only while initializing) */}
        {!is2D && status === "initializing" && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
            <div className="max-w-md border border-[var(--rule)] bg-[var(--paper)]/95 px-5 py-4 text-center">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--flow-sync)]">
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
        {!is2D && (status === "fallback" || status === "context-lost") && (
          <ViewportFallback
            status={status}
            onRetry={() => controllerRef.current?.retryInitialization()}
          />
        )}

        {/* Non-overlapping Bottom Viewport Overlay Bar */}
        <div className="pointer-events-none absolute inset-x-4 bottom-3.5 z-10 flex flex-wrap items-center justify-between gap-2 lg:inset-x-8 lg:bottom-7">
          <div className="flex flex-wrap items-center gap-1.5">
            {!is2D &&
              isInteractiveLessonSceneId(activeSceneId) &&
              !activeLldBlueprint &&
              status === "ready" && (
                <div
                  data-testid="lesson-flow-legend"
                  aria-label="Lesson Packet Flow Legend"
                  className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 border border-[var(--rule)] bg-[var(--paper)]/95 px-2 py-1 font-mono text-[11px] text-[var(--ink-2)]"
                >
                  {FLOW_LEGEND_ITEMS.map((item) => (
                    <span
                      key={item.key}
                      data-legend-key={item.key}
                      className="inline-flex items-center gap-1"
                    >
                      <span
                        aria-hidden="true"
                        className={
                          item.shape === "dot"
                            ? "h-2 w-2 rounded-full"
                            : "h-[3px] w-3.5 rounded-full"
                        }
                        style={{ backgroundColor: item.color }}
                      />
                      <span>{item.label}</span>
                    </span>
                  ))}
                </div>
              )}

            {/* Compact single-line focused component pill on narrow mobile (< 520px) */}
            {!is2D && isNarrowMobile && showBalloons && activePrimitiveLabel && (
              <div
                data-testid="mobile-active-component-pill"
                className="inline-flex items-center gap-1.5 border border-[var(--ink)] bg-[var(--paper)]/95 px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)]"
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
            className={`hidden border border-[var(--rule)] bg-[var(--paper)]/90 px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--ink-3)] ${
              showDebug ? "sm:block" : ""
            }`}
          >
            {dimensions.width} × {dimensions.height}px · DPR{" "}
            {dimensions.devicePixelRatio} · {mountStatus}
          </div>
        </div>
      </div>
    </section>
  );
}
