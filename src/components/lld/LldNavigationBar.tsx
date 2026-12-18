"use client";

import React from "react";
import {
  getLldNavigationBreadcrumbs,
  getLldNavigationCurrent,
} from "@/engine/lld/lldNavigation";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

/**
 * Explicit "LLD unavailable" notice. Kept separate from the breadcrumb bar so
 * callers can surface it in any drafting-sheet region without duplicating copy.
 */
export function LldUnavailableBanner() {
  const unavailable = useWorkspaceStore((s) => s.lldUnavailable);
  const dismissLldUnavailable = useWorkspaceStore(
    (s) => s.dismissLldUnavailable
  );

  if (!unavailable) {
    return null;
  }

  return (
    <div
      data-testid="lld-unavailable-banner"
      role="status"
      className="flex items-start justify-between gap-2 border border-amber-300 bg-amber-50 px-2.5 py-1.5"
    >
      <p className="min-w-0 font-mono text-[11px] leading-relaxed text-[#fcd34d]">
        <span className="mr-1 font-semibold uppercase tracking-wider">
          LLD unavailable
        </span>
        {unavailable.message}
      </p>
      <button
        type="button"
        data-testid="lld-dismiss-unavailable"
        aria-label="Dismiss LLD unavailable notice"
        onClick={dismissLldUnavailable}
        className="shrink-0 border border-amber-800 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#fcd34d] transition-colors hover:bg-amber-900 hover:text-white"
      >
        Dismiss
      </button>
    </div>
  );
}

/**
 * Breadcrumb navigation for the Phase 6 HLD → LLD hierarchy.
 *
 * Visibility is driven exclusively by the explicit navigation state machine,
 * never by camera position. Render it in normal document flow above the
 * persistent viewport so it never occludes the WebGL canvas.
 */
export function LldNavigationBar() {
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);
  const lldUnavailable = useWorkspaceStore((s) => s.lldUnavailable);
  const navigateLldBack = useWorkspaceStore((s) => s.navigateLldBack);
  const returnToLldHld = useWorkspaceStore((s) => s.returnToLldHld);
  const navigateLldBreadcrumb = useWorkspaceStore(
    (s) => s.navigateLldBreadcrumb
  );

  if (!lldNavigation) {
    if (!lldUnavailable) {
      return null;
    }
    return (
      <div
        data-testid="lld-navigation-bar"
        className="border-b border-[var(--rule)] bg-[var(--desk)] px-4 py-1.5 text-[var(--ink)] sm:px-5"
      >
        <LldUnavailableBanner />
      </div>
    );
  }

  const current = getLldNavigationCurrent(lldNavigation);
  const isLld = current.level === "lld";

  // At the HLD root the bar is only useful when explaining why a drill-down is
  // unavailable.
  if (!isLld && !lldUnavailable) {
    return null;
  }

  const breadcrumbs = getLldNavigationBreadcrumbs(lldNavigation);
  const canNavigateBack = lldNavigation.entries.length > 1;

  return (
    <div
      data-testid="lld-navigation-bar"
      className="border-b border-[var(--rule)] bg-[var(--desk)] text-[var(--ink)]"
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-1.5 sm:px-5">
        <span
          data-testid="lld-mode-badge"
          className={`shrink-0 border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${
            isLld
              ? "border-[var(--flow-sync)] bg-[#0f2547] text-[#7dc0ff]"
              : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]"
          }`}
        >
          {isLld ? "LLD" : "HLD"}
        </span>

        <span
          className="min-w-0 max-w-[16rem] truncate font-mono text-[11px] font-semibold text-[var(--ink)]"
          title={current.title}
        >
          {current.title}
        </span>

        <nav
          aria-label="HLD to LLD breadcrumb"
          className="min-w-0 flex-1 overflow-x-auto"
        >
          <ol className="flex items-center gap-1 whitespace-nowrap font-mono text-[11px]">
            {breadcrumbs.map((crumb) => (
              <li
                key={`${crumb.level}-${crumb.index}`}
                className="flex items-center gap-1"
              >
                {crumb.index > 0 && (
                  <span aria-hidden="true" className="text-slate-400">
                    ›
                  </span>
                )}
                <button
                  type="button"
                  data-testid={`lld-breadcrumb-${crumb.index}`}
                  aria-current={crumb.isCurrent ? "page" : undefined}
                  onClick={() => navigateLldBreadcrumb(crumb.index)}
                  className={`max-w-[12rem] truncate border px-1.5 py-0.5 uppercase tracking-wider transition-colors ${
                    crumb.isCurrent
                      ? "border-slate-900 bg-slate-900 font-semibold text-white"
                      : "border-slate-300 bg-white text-slate-600 hover:border-blue-700 hover:text-[#7dc0ff]"
                  }`}
                >
                  {crumb.title}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="lld-back-button"
            disabled={!canNavigateBack}
            onClick={navigateLldBack}
            className="border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-slate-800 transition-colors hover:border-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← Back
          </button>
          <button
            type="button"
            data-testid="lld-return-hld-button"
            disabled={!isLld}
            onClick={returnToLldHld}
            className="border border-slate-900 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-900 transition-colors hover:bg-slate-900 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            Return to HLD
          </button>
        </div>
      </div>

      {lldUnavailable && (
        <div className="px-4 pb-1.5 sm:px-5">
          <LldUnavailableBanner />
        </div>
      )}
    </div>
  );
}
