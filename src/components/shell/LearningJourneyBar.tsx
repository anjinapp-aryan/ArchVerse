"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { resolveLldBlueprintForHldComponent } from "@/engine/lld/lldCatalog";
import { getLldNavigationCurrent } from "@/engine/lld/lldNavigation";
import { useWorkspaceStore } from "@/state/useWorkspaceStore";

const COMPONENT_TO_CHALLENGE: Readonly<Record<string, { readonly id: string; readonly label: string }>> = {
  "cache-cluster": { id: "api-caching", label: "API Caching" },
  "cache-node": { id: "api-caching", label: "API Caching" },
  "message-broker": { id: "async-orders", label: "Async Orders" },
  "queue-node": { id: "async-orders", label: "Async Orders" },
  "worker-pool": { id: "async-orders", label: "Async Orders" },
  "replica-set": { id: "read-replicas", label: "Read Replicas" },
  "database-node": { id: "read-replicas", label: "Read Replicas" },
  "load-balancer": { id: "resilient-service", label: "Resilient Service" },
  "api-gateway": { id: "resilient-service", label: "Resilient Service" },
};

export function LearningJourneyBar() {
  const activeSceneId = useWorkspaceStore((s) => s.activeSceneId);
  const selectedTarget = useWorkspaceStore((s) => s.selectedTarget);
  const inspectionCatalog = useWorkspaceStore((s) => s.inspectionCatalog);
  const lldNavigation = useWorkspaceStore((s) => s.lldNavigation);
  const showRequestTrace = useWorkspaceStore((s) => s.showRequestTrace);
  const activeFailureScenarioId = useWorkspaceStore((s) => s.activeFailureScenarioId);
  const activeScenario = useWorkspaceStore((s) => s.activeScenario);
  const completedChapterIds = useWorkspaceStore((s) => s.completedChapterIds);

  const setShowRequestTrace = useWorkspaceStore((s) => s.setShowRequestTrace);
  const startRequestJourneyLesson = useWorkspaceStore((s) => s.startRequestJourneyLesson);
  const enterLldForHldComponent = useWorkspaceStore((s) => s.enterLldForHldComponent);
  const runFailureScenario = useWorkspaceStore((s) => s.runFailureScenario);
  const setMobilePanelTab = useWorkspaceStore((s) => s.setMobilePanelTab);

  const isInsideLld =
    lldNavigation !== null && getLldNavigationCurrent(lldNavigation).level === "lld";

  const selectedPrimitive = useMemo(() => {
    if (selectedTarget?.kind !== "primitive") return null;
    return inspectionCatalog?.primitives.find((p) => p.id === selectedTarget.id) ?? null;
  }, [inspectionCatalog, selectedTarget]);

  const targetComponentId = selectedPrimitive?.id ?? "api-gateway";
  const lldRes = useMemo(
    () => resolveLldBlueprintForHldComponent(targetComponentId, selectedPrimitive?.type),
    [targetComponentId, selectedPrimitive?.type]
  );

  const challengeTarget =
    COMPONENT_TO_CHALLENGE[targetComponentId] ?? { id: "api-caching", label: "API Caching" };

  const step1Done = activeSceneId === "lesson-request-journey" || completedChapterIds.length > 0;
  const step2Done = Boolean(selectedTarget);
  const step3Done = showRequestTrace;
  const step4Done = isInsideLld;
  const step5Done = Boolean(activeFailureScenarioId) || activeScenario !== "nominal";

  return (
    <nav
      data-testid="learning-journey-bar"
      aria-label="Connected Learning Journey"
      className="border border-[var(--rule)] bg-[var(--desk)] p-2"
    >
      <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ink-3)]">
        <span>Learning Journey</span>
        <span className="text-[#7dc0ff]">{challengeTarget.label} Track</span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[10.5px]">
        <button
          type="button"
          data-testid="journey-step-hld"
          aria-pressed={step1Done}
          onClick={() => {
            if (activeSceneId !== "lesson-request-journey") startRequestJourneyLesson();
            setMobilePanelTab("explanation");
          }}
          className={`border px-1.5 py-0.5 ${
            step1Done
              ? "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]"
              : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]"
          }`}
        >
          1. HLD
        </button>
        <button
          type="button"
          data-testid="journey-step-explain"
          aria-pressed={step2Done}
          onClick={() => {
            setMobilePanelTab("inspection");
          }}
          className={`border px-1.5 py-0.5 ${
            step2Done
              ? "border-[var(--flow-response)] bg-[#0b2a26] text-[#6ee7b7]"
              : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)]"
          }`}
        >
          2. Inspect
        </button>
        <button
          type="button"
          data-testid="journey-step-trace"
          aria-pressed={step3Done}
          onClick={() => {
            if (activeSceneId !== "lesson-request-journey") startRequestJourneyLesson();
            setShowRequestTrace(true);
            setMobilePanelTab("explanation");
          }}
          className={`border px-1.5 py-0.5 ${
            step3Done
              ? "border-[var(--flow-sync)] bg-[#0f2547] text-[#7dc0ff]"
              : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--flow-sync)]"
          }`}
        >
          3. Trace
        </button>
        <button
          type="button"
          data-testid="journey-step-lld"
          aria-pressed={step4Done}
          onClick={() => {
            if (lldRes.available) {
              enterLldForHldComponent(targetComponentId, selectedPrimitive?.type);
            } else {
              enterLldForHldComponent("api-gateway", "APIGateway");
            }
          }}
          className={`border px-1.5 py-0.5 ${
            step4Done
              ? "border-[var(--flow-sync)] bg-[#0f2547] text-[#7dc0ff]"
              : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--flow-sync)]"
          }`}
        >
          4. Internals
        </button>
        <button
          type="button"
          data-testid="journey-step-failure"
          aria-pressed={step5Done}
          onClick={() => {
            runFailureScenario("redis-unavailable");
            setMobilePanelTab("telemetry");
          }}
          className={`border px-1.5 py-0.5 ${
            step5Done
              ? "border-[var(--flow-alert)] bg-[#2e2410] text-[#fcd34d]"
              : "border-[var(--rule)] bg-[var(--paper)] text-[var(--ink-2)] hover:border-[var(--flow-alert)]"
          }`}
        >
          5. Failure
        </button>
        <Link
          href={`/workbench?challenge=${encodeURIComponent(challengeTarget.id)}`}
          data-testid="journey-step-challenge"
          className="border border-[var(--flow-sync)] bg-[#0f2547] px-1.5 py-0.5 font-semibold text-[#7dc0ff] hover:bg-[var(--flow-sync)] hover:text-white"
        >
          6. Challenge →
        </Link>
      </div>
    </nav>
  );
}
