"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Schematic2DViewport } from "@/components/viewport/Schematic2DViewport";
import { getLab } from "@/engine/labs/labRegistry";
import {
  buildLabRunInput,
  compareLabMetrics,
  getLabSession,
  sweepLabParameter,
} from "@/engine/labs/labRuntime";
import type { LabSweepPoint } from "@/engine/labs/labTypes";
import { useLabStore } from "@/state/useLabStore";
import { GuidedExperimentCards } from "./GuidedExperimentCards";
import { LabControlDeck } from "./LabControlDeck";
import { LabTelemetryPanel } from "./LabTelemetryPanel";

const mono = { fontFamily: "var(--font-mono)" } as const;
const panel: React.CSSProperties = {
  border: "1px solid var(--rule)",
  background: "var(--paper)",
  padding: 12,
};
const heading: React.CSSProperties = {
  margin: "0 0 8px",
  fontSize: 11,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--ink-3)",
};

function formatMetric(value: number | undefined, unit: string): string {
  if (value === undefined || !Number.isFinite(value)) return "—";
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded}${unit ? ` ${unit}` : ""}`;
}

/**
 * Phase 11 interactive lab page. All numbers shown here come from the
 * deterministic lab runtime (`LabSession`); this component only owns the UI
 * clock (requestAnimationFrame → store.advance) and learner input.
 */
export function LabWorkspace({ labId }: { readonly labId: string }) {
  const entry = getLab(labId);
  const store = useLabStore();
  const { loadLab } = store;

  useEffect(() => {
    if (entry) loadLab(entry.definition);
  }, [entry, loadLab]);

  // UI clock only: advances learner time; the simulation is replayed from seed.
  const isPlaying = store.isPlaying;
  const advance = store.advance;
  const lastFrame = useRef<number | null>(null);
  useEffect(() => {
    if (!isPlaying) {
      lastFrame.current = null;
      return;
    }
    let raf = 0;
    const loop = (now: number) => {
      if (lastFrame.current !== null) advance(Math.min(100, now - lastFrame.current));
      lastFrame.current = now;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, advance]);

  const lab = entry?.definition;
  const ready = Boolean(lab) && store.labId === labId;

  const input = useMemo(
    () => (lab ? buildLabRunInput(lab, store.overrides, store.chaos) : null),
    [lab, store.overrides, store.chaos]
  );
  const baselineInput = useMemo(() => (lab ? buildLabRunInput(lab) : null), [lab]);

  const snapshot = useMemo(
    () => (entry && input ? getLabSession(entry.kernel, input).snapshotAt(store.timeMs) : null),
    [entry, input, store.timeMs]
  );
  const history = useMemo(
    () =>
      entry && input && lab
        ? getLabSession(entry.kernel, input).historyUpTo(store.timeMs, lab.historyLimit)
        : [],
    [entry, input, lab, store.timeMs]
  );
  const comparison = useMemo(() => {
    if (!entry || !lab || !baselineInput || !snapshot || !store.compareWithBaseline) return undefined;
    const base = getLabSession(entry.kernel, baselineInput).snapshotAt(store.timeMs);
    return compareLabMetrics(lab, base.metrics, snapshot.metrics);
  }, [entry, lab, baselineInput, snapshot, store.compareWithBaseline, store.timeMs]);

  const [sweep, setSweep] = useState<readonly LabSweepPoint[] | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});

  if (!entry || !lab) {
    return (
      <main style={{ padding: 24 }}>
        <p>Unknown lab “{labId}”.</p>
        <Link href="/labs">Back to labs</Link>
      </main>
    );
  }
  if (!ready || !snapshot) {
    return <main style={{ padding: 24 }} data-testid="lab-loading">Loading lab…</main>;
  }

  const values: Record<string, number> = {};
  for (const p of lab.parameters) values[p.id] = store.overrides[p.id] ?? p.defaultValue;
  const selectedNode = snapshot.schematic.nodes.find((n) => n.id === store.selectedNodeId);
  const sweepDef = lab.sweeps[0];

  return (
    <main data-testid="lab-workspace" data-lab-id={lab.id} style={{ padding: "16px clamp(12px, 3vw, 32px)", display: "grid", gap: 16 }}>
      <header style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "baseline", justifyContent: "space-between" }}>
        <div>
          <Link href="/labs" style={{ fontSize: 12, color: "var(--ink-3)" }}>← All labs</Link>
          <h1 style={{ margin: "4px 0 2px", fontSize: 24 }}>{lab.title}</h1>
          <p style={{ margin: 0, color: "var(--ink-2)" }}>{lab.subtitle}</p>
        </div>
        <div style={{ ...mono, fontSize: 12, color: "var(--ink-3)", display: "flex", gap: 12, alignItems: "center" }} data-testid="lab-seed">
          <span>seed {lab.seed} · tick {lab.tickMs} ms</span>
          <Link
            href={`/lesson?failureScenario=${encodeURIComponent(
              lab.id.includes("cach")
                ? "redis-unavailable"
                : lab.id.includes("queue") || lab.id.includes("kafka")
                  ? "consumer-lag-backlog"
                  : "traffic-spike"
            )}&returnTo=${encodeURIComponent(`/labs/${lab.id}`)}`}
            data-testid="lab-hld-failure-link"
            style={{ color: "var(--flow-sync)", textDecoration: "underline" }}
          >
            HLD Failure Guide ↗
          </Link>
        </div>
      </header>

      <section aria-label="Timeline" style={{ ...panel, display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
        <button type="button" data-testid="lab-play" onClick={store.togglePlay} style={{ minWidth: 72, minHeight: 36 }}>
          {store.isPlaying ? "Pause" : "Play"}
        </button>
        <input
          type="range"
          aria-label="Simulation time"
          data-testid="lab-scrubber"
          min={0}
          max={lab.durationMs}
          step={lab.tickMs}
          value={store.timeMs}
          onChange={(e) => store.seek(Number(e.target.value))}
          style={{ flex: "1 1 240px" }}
        />
        <span style={{ ...mono, fontSize: 12 }} data-testid="lab-time">
          {(snapshot.timeMs / 1000).toFixed(2)}s / {(lab.durationMs / 1000).toFixed(0)}s
        </span>
        <select
          aria-label="Playback speed"
          value={store.playbackSpeed}
          onChange={(e) => store.setPlaybackSpeed(Number(e.target.value) as 0.5 | 1 | 2)}
        >
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={2}>2×</option>
        </select>
        <label style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center" }}>
          <input
            type="checkbox"
            data-testid="lab-compare-toggle"
            checked={store.compareWithBaseline}
            onChange={(e) => store.setCompareWithBaseline(e.target.checked)}
          />
          Compare with baseline
        </label>
      </section>

      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))" }}>
        <section aria-label="System schematic" style={{ ...panel, display: "grid", gap: 8, alignContent: "start" }}>
          <Schematic2DViewport
            frame={snapshot.schematic}
            selectedNodeId={store.selectedNodeId}
            onSelectNode={store.setSelectedNodeId}
            ariaLabel={`${lab.title} live schematic`}
          />
          {selectedNode ? (
            <div data-testid="lab-node-inspector" style={{ borderTop: "1px solid var(--rule-soft)", paddingTop: 8 }}>
              <strong>{selectedNode.label}</strong>{" "}
              <span style={{ ...mono, fontSize: 12, color: "var(--ink-3)" }}>
                {selectedNode.kind} · {selectedNode.health} · load {Math.round(selectedNode.utilization * 100)}%
              </span>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13 }}>
                {selectedNode.badges.map((b) => (
                  <li key={b.label}>{b.label}: <span style={mono}>{b.value}</span></li>
                ))}
              </ul>
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>Select a node to inspect it.</p>
          )}
          <div>
            <h2 style={heading}>Event log</h2>
            <ol data-testid="lab-event-log" style={{ ...mono, fontSize: 11, margin: 0, paddingLeft: 18, maxHeight: 160, overflow: "auto" }}>
              {snapshot.recentEvents.slice(-12).map((e) => (
                <li key={e.seq} style={{ color: e.severity === "critical" ? "var(--flow-critical)" : e.severity === "warning" ? "var(--flow-alert)" : "var(--ink-2)" }}>
                  {(e.timeMs / 1000).toFixed(2)}s {e.message}
                </li>
              ))}
            </ol>
          </div>
        </section>

        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <LabControlDeck
            controls={lab.parameters}
            values={values}
            onChange={(id, value) => {
              const p = lab.parameters.find((x) => x.id === id);
              if (p) store.setParameter(id, value, p.defaultValue);
            }}
            triggers={lab.chaosTriggers}
            injections={store.chaos}
            nowMs={store.timeMs}
            onTrigger={(id) => {
              const t = lab.chaosTriggers.find((x) => x.id === id);
              if (t) store.triggerChaos(t);
            }}
            onReset={store.resetToBaseline}
            canReset
            highlightedControlId={store.highlightedControlId}
            collapsed={store.deckCollapsed}
            onToggleCollapsed={store.toggleDeck}
          />
          <LabTelemetryPanel metrics={lab.metrics} history={history} comparison={comparison} />
        </div>
      </div>

      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
        <section style={panel}>
          <GuidedExperimentCards
            experiments={lab.guidedExperiments}
            activeExperimentId={store.activeExperimentId}
            onSelect={(id) => {
              const exp = lab.guidedExperiments.find((e) => e.id === id);
              store.selectExperiment(id, exp?.highlightControlId ?? null);
            }}
            onRun={(id) => store.applyExperimentSetup(lab, id)}
          />
        </section>

        <section style={panel} aria-label="Explanations">
          <h2 style={heading}>How it works</h2>
          {lab.explanations.map((x) => (
            <details key={x.id} style={{ marginBottom: 6 }}>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>{x.title}</summary>
              <p style={{ margin: "6px 0", fontSize: 14, lineHeight: 1.5 }}>{x.body}</p>
            </details>
          ))}
          {sweepDef ? (
            <div style={{ marginTop: 12 }}>
              <h2 style={heading}>Parameter sweep · {lab.parameters.find((p) => p.id === sweepDef.parameterId)?.label}</h2>
              <button
                type="button"
                data-testid="lab-run-sweep"
                onClick={() => setSweep(sweepLabParameter(lab, entry.kernel, sweepDef.parameterId, sweepDef.values, store.overrides))}
              >
                Run sweep ({sweepDef.values.length} deterministic runs)
              </button>
              {sweep ? (
                <table data-testid="lab-sweep-table" style={{ ...mono, fontSize: 12, marginTop: 8, borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: "left", paddingRight: 12 }}>{sweepDef.parameterId}</th>
                      {sweepDef.metricIds.map((m) => (
                        <th key={m} style={{ textAlign: "right", paddingRight: 12 }}>{lab.metrics.find((x) => x.id === m)?.label ?? m}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sweep.map((row) => (
                      <tr key={row.value}>
                        <td>{row.value}</td>
                        {sweepDef.metricIds.map((m) => (
                          <td key={m} style={{ textAlign: "right", paddingRight: 12 }}>
                            {formatMetric(row.metrics[m], lab.metrics.find((x) => x.id === m)?.unit ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
          ) : null}
        </section>

        <section style={panel} aria-label="Knowledge checks">
          <h2 style={heading}>Check your understanding</h2>
          {lab.knowledgeChecks.map((q) => {
            const answer = quizAnswers[q.id];
            const chosen = q.options.find((o) => o.id === answer);
            return (
              <fieldset key={q.id} data-testid={`lab-quiz-${q.id}`} style={{ border: "none", padding: 0, margin: "0 0 12px" }}>
                <legend style={{ fontWeight: 600, fontSize: 14 }}>{q.question}</legend>
                {q.options.map((o) => (
                  <label key={o.id} style={{ display: "flex", gap: 6, fontSize: 13, padding: "2px 0" }}>
                    <input
                      type="radio"
                      name={q.id}
                      checked={answer === o.id}
                      onChange={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: o.id }))}
                    />
                    {o.label}
                  </label>
                ))}
                {chosen ? (
                  <p role="status" style={{ fontSize: 13, margin: "4px 0 0", color: chosen.id === q.correctOptionId ? "var(--flow-response)" : "var(--flow-critical)" }}>
                    {chosen.id === q.correctOptionId ? "Correct. " : "Not quite. "}
                    {chosen.feedback}
                  </p>
                ) : null}
              </fieldset>
            );
          })}
        </section>
      </div>
    </main>
  );
}
