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

  return (
    <section
      aria-label="3D Blueprint Viewport"
      className="relative flex min-h-[340px] flex-1 flex-col overflow-hidden bg-white sm:min-h-[420px]"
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
        className={`relative h-full w-full flex-1 select-none ${
          showGrid ? "drafting-sheet-grid" : "bg-white"
        }`}
      >
        {/* Engineering Sheet Corner Registration Marks */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-3 z-10 border border-slate-300/80"
        >
          <span className="absolute -left-px -top-px h-2.5 w-2.5 border-l-2 border-t-2 border-slate-900" />
          <span className="absolute -right-px -top-px h-2.5 w-2.5 border-r-2 border-t-2 border-slate-900" />
          <span className="absolute -bottom-px -left-px h-2.5 w-2.5 border-b-2 border-l-2 border-slate-900" />
          <span className="absolute -bottom-px -right-px h-2.5 w-2.5 border-b-2 border-r-2 border-slate-900" />
        </div>

        {/* Non-overlapping Top Overlay Row: Metadata Stamp + Viewport Toolbar */}
        <div className="pointer-events-none absolute inset-x-5 top-4 z-20 flex flex-wrap items-start justify-between gap-2 sm:inset-x-6 sm:top-5">
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-600">
            <span className="border border-slate-300 bg-white/95 px-2 py-0.5 font-semibold text-slate-900">
              VIEW: {cameraPreset}
            </span>
            <span className="border border-slate-300 bg-white/95 px-2 py-0.5">
              SCOPE: {viewMode}
            </span>
            {explodedView && (
              <span className="border border-blue-700 bg-blue-50 px-2 py-0.5 text-blue-800">
                EXPLODED
              </span>
            )}
            {(xrayMode || scopedXrayPrimitiveId !== null) && (
              <span className="border border-slate-900 bg-slate-900 px-2 py-0.5 text-white">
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

        {/* Projected SVG Drafting Leader-Lines & Numbered Callout Balloons */}
        {visibleAnnotations.length > 0 && (
          <>
            <svg
              data-testid="viewport-annotations"
              aria-label="Blueprint Component Callouts"
              viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
              className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible"
            >
              {visibleAnnotations.map((ann) => {
                const elbowX =
                  ann.side === "left"
                    ? Math.min(ann.anchorX, ann.labelX + 22)
                    : Math.max(ann.anchorX, ann.labelX - 22);

                return (
                  <g key={ann.id} data-annotation-id={ann.id}>
                    <polyline
                      points={`${ann.anchorX},${ann.anchorY} ${elbowX},${ann.labelY} ${ann.labelX},${ann.labelY}`}
                      fill="none"
                      stroke="#334155"
                      strokeWidth={1.1}
                      strokeLinejoin="round"
                    />
                    <circle
                      cx={ann.anchorX}
                      cy={ann.anchorY}
                      r={3}
                      fill="#1d4ed8"
                      stroke="#ffffff"
                      strokeWidth={1.25}
                    />
                  </g>
                );
              })}
            </svg>

            <div className="pointer-events-none absolute inset-0 z-15 overflow-hidden">
              {visibleAnnotations.map((ann) => (
                <div
                  key={ann.id}
                  style={{
                    left: `${ann.labelX}px`,
                    top: `${ann.labelY}px`,
                  }}
                  className={`absolute -translate-y-1/2 flex items-center gap-1.5 border border-slate-900 bg-white/95 px-2 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-slate-950 shadow-xs ${
                    ann.side === "left"
                      ? "-translate-x-2.5"
                      : "-translate-x-[calc(100%-10px)] flex-row-reverse"
                  }`}
                >
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-900 bg-white text-[9px] font-bold">
                    {ann.number}
                  </span>
                  <span>{ann.label}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Center Standby Placeholder (shown only while initializing) */}
        {status === "initializing" && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
            <div className="max-w-md border border-slate-300 bg-white/95 px-5 py-4 text-center shadow-xs">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-blue-700">
                Initializing Drafting Viewport
              </p>
              <h2 className="mt-1 text-sm font-semibold text-slate-900">
                Engineering Blueprint Canvas Container
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Mounting persistent Three.js{" "}
                <code className="font-mono text-[11px] text-slate-800">
                  WebGLRenderer
                </code>{" "}
                and demonstration blueprint scene.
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
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-10 flex flex-wrap items-center justify-between gap-2 sm:inset-x-6 sm:bottom-5">
          {isInteractiveLessonSceneId(activeSceneId) &&
          !activeLldBlueprint &&
          status === "ready" ? (
            <div
              data-testid="lesson-flow-legend"
              aria-label="Lesson Packet Flow Legend"
              className="flex flex-wrap items-center gap-2.5 border border-slate-300 bg-white/95 px-2.5 py-1 font-mono text-[10px] text-slate-700"
            >
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-blue-600" />
                <span>Request</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                <span>Response</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-violet-600" />
                <span>Async</span>
              </span>
            </div>
          ) : (
            <span />
          )}

          {/* Drafting Dimensions & Renderer Slot Readout */}
          <div
            data-testid="viewport-dimensions"
            className="hidden border border-slate-300 bg-white/95 px-2.5 py-1 font-mono text-[10px] tabular-nums text-slate-600 sm:block"
          >
            {dimensions.width} × {dimensions.height}px · DPR{" "}
            {dimensions.devicePixelRatio} · {mountStatus}
          </div>
        </div>
      </div>
    </section>
  );
}
