"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Sparkline } from "@/components/lab/Sparkline";
import {
  STATUS_GLYPH,
  STATUS_TEXT_COLOR,
  classifyMetric,
  formatMetricDelta,
  formatMetricValue,
  thresholdMarks,
  type TelemetryMetricKey,
} from "@/components/lab/telemetryStatus";
import {
  EMPTY_LAB_INTERVENTIONS,
  type ChaosActionType,
  type LabInterventionSet,
} from "@/engine/simulation/labInterventions";
import {
  WORKBENCH_SIM_DURATION_MS,
  buildChaosEvent,
  buildWorkbenchSimulation,
  compareSummaries,
  evaluateWorkbenchFrame,
  isEmptyExperiment,
  summarizeFrame,
  withOverride,
  type WorkbenchSimulationPlan,
  type WorkbenchSimulationReady,
  type WorkbenchSummary,
} from "@/engine/workbench/simulation";
import { useWorkbenchStore, type WorkbenchNodeStatus } from "@/state/useWorkbenchStore";

const QUANTUM_MS = 100;

const mono: CSSProperties = { fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" };
const smallLabel: CSSProperties = { fontSize: 11, color: "var(--ink-3)", textTransform: "uppercase", letterSpacing: 0.4 };
const btn: CSSProperties = {
  border: "1px solid var(--rule)",
  background: "var(--paper)",
  color: "var(--ink)",
  padding: "3px 8px",
  fontSize: 12,
  borderRadius: 0,
  cursor: "pointer",
};
const field: CSSProperties = {
  border: "1px solid var(--rule)",
  background: "var(--paper)",
  color: "var(--ink)",
  padding: "2px 6px",
  fontSize: 12,
  borderRadius: 0,
};

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Keeps the plan object identity stable across edits that do not change the simulated model (e.g. dragging). */
function useStablePlan(plan: WorkbenchSimulationPlan): WorkbenchSimulationPlan {
  const ref = useRef<{ key: string; plan: WorkbenchSimulationPlan } | null>(null);
  const key = useMemo(() => JSON.stringify(plan), [plan]);
  if (!ref.current || ref.current.key !== key) ref.current = { key, plan };
  return ref.current.plan;
}

/** Matches the catalog ceiling: concurrency (512) x instances (64). */
const MAX_WORKER_OVERRIDE = 512 * 64;

const METRIC_SPECS: ReadonlyArray<{
  id: "p95" | "rps" | "error" | "hit" | "queue";
  key: TelemetryMetricKey;
  label: string;
  unit: string;
  pick: (s: WorkbenchSummary) => number;
  series: (s: WorkbenchSummary) => readonly number[];
}> = [
  { id: "p95", key: "p95", label: "p95 latency", unit: "ms", pick: (s) => s.p95Ms, series: (s) => s.series.p95 },
  { id: "rps", key: "rps", label: "Throughput", unit: "req/s", pick: (s) => s.throughputRps, series: (s) => s.series.rps },
  { id: "error", key: "errorPct", label: "Errors", unit: "%", pick: (s) => s.errorPct, series: (s) => s.series.errorPct },
  { id: "hit", key: "hitPct", label: "Cache hits", unit: "%", pick: (s) => s.hitPct, series: (s) => s.series.hitPct },
  { id: "queue", key: "queueDepth", label: "Queue depth", unit: "", pick: (s) => s.queueDepth, series: (s) => s.series.queue },
];

const CHAOS_BUTTONS: ReadonlyArray<{ id: string; action: ChaosActionType; label: string; needs: "node" | "link" | "none" }> = [
  { id: "kill", action: "KILL_NODE", label: "Kill", needs: "node" },
  { id: "latency", action: "INJECT_LATENCY", label: "Latency x5", needs: "node" },
  { id: "sever", action: "SEVER_LINK", label: "Sever link", needs: "link" },
  { id: "spike", action: "SPIKE_TRAFFIC", label: "Spike x3", needs: "none" },
  { id: "flush", action: "FLUSH_CACHE", label: "Flush cache", needs: "none" },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ minWidth: 0 }}>
      <h3 style={{ ...smallLabel, margin: "0 0 4px", fontWeight: 600 }}>{title}</h3>
      {children}
    </section>
  );
}

export function SimulationPanel() {
  const document_ = useWorkbenchStore((s) => s.document);
  const setNodeStatus = useWorkbenchStore((s) => s.setNodeStatus);
  const docId = document_.id;

  const rawPlan = useMemo(() => buildWorkbenchSimulation(document_), [document_]);
  const plan = useStablePlan(rawPlan);

  const [timeMs, setTimeMs] = useState(0);
  const timeRef = useRef(0);
  useEffect(() => {
    timeRef.current = timeMs;
  }, [timeMs]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 4>(1);
  const [experiment, setExperiment] = useState<LabInterventionSet>(EMPTY_LAB_INTERVENTIONS);
  const [chaosTarget, setChaosTarget] = useState("");
  const [announce, setAnnounce] = useState("");

  const resetAll = useCallback(() => {
    setPlaying(false);
    setTimeMs(0);
    setExperiment(EMPTY_LAB_INTERVENTIONS);
  }, []);

  // New document: start clean.
  const lastDocId = useRef(docId);
  useEffect(() => {
    if (lastDocId.current !== docId) {
      lastDocId.current = docId;
      resetAll();
      setChaosTarget("");
    }
  }, [docId, resetAll]);

  // Edits that change the simulated model invalidate overrides targeting removed nodes.
  useEffect(() => {
    if (plan.status !== "ready") {
      setPlaying(false);
      return;
    }
    const known = new Set([...plan.coverage.simulatedNodeIds, ...plan.pathEdgeIds]);
    setExperiment((prev) => {
      const overrides = prev.overrides.filter((o) => !o.targetNodeId || known.has(o.targetNodeId));
      const chaosEvents = prev.chaosEvents.filter((e) => !e.targetId || known.has(e.targetId));
      return overrides.length === prev.overrides.length && chaosEvents.length === prev.chaosEvents.length
        ? prev
        : { overrides, chaosEvents };
    });
  }, [plan]);

  // requestAnimationFrame clock: advances simulated time, stops at the end.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      if (last !== null) {
        const delta = (now - last) * speed;
        const prev = timeRef.current;
        const next = Math.min(WORKBENCH_SIM_DURATION_MS, prev + delta);
        timeRef.current = next;
        // Re-render only when the evaluated 100 ms bucket changes (or at the end).
        if (Math.floor(next / QUANTUM_MS) !== Math.floor(prev / QUANTUM_MS) || next >= WORKBENCH_SIM_DURATION_MS) {
          setTimeMs(next);
        }
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  useEffect(() => {
    if (playing && timeMs >= WORKBENCH_SIM_DURATION_MS) {
      setPlaying(false);
      setAnnounce("Simulation reached the end.");
    }
  }, [playing, timeMs]);

  const quantized = Math.min(WORKBENCH_SIM_DURATION_MS, Math.floor(timeMs / QUANTUM_MS) * QUANTUM_MS);
  const experimentActive = !isEmptyExperiment(experiment);

  const experimentSummary = useMemo<WorkbenchSummary | null>(() => {
    if (plan.status !== "ready") return null;
    return summarizeFrame(evaluateWorkbenchFrame(plan, quantized, experiment), plan);
  }, [plan, quantized, experiment]);

  const baselineSummary = useMemo<WorkbenchSummary | null>(() => {
    if (plan.status !== "ready" || !experimentActive) return null;
    return summarizeFrame(evaluateWorkbenchFrame(plan, quantized, EMPTY_LAB_INTERVENTIONS), plan);
  }, [plan, quantized, experimentActive]);

  // Canvas overlay: push only when values change; clear on blocked/unmount.
  const lastStatusKey = useRef("");
  useEffect(() => {
    if (plan.status !== "ready" || !experimentSummary) {
      if (lastStatusKey.current !== "") {
        lastStatusKey.current = "";
        setNodeStatus(null);
      }
      return;
    }
    const status: Record<string, WorkbenchNodeStatus> = {};
    for (const id of plan.coverage.unsimulatedNodeIds) status[id] = { simulated: false };
    for (const row of experimentSummary.nodes) {
      status[row.nodeId] = {
        simulated: true,
        health: row.health,
        utilization: row.utilization,
        bottleneck: row.bottleneck,
      };
    }
    const key = JSON.stringify([status, plan.coverage.unsimulatedEdgeIds]);
    if (key !== lastStatusKey.current) {
      lastStatusKey.current = key;
      setNodeStatus(status, plan.coverage.unsimulatedEdgeIds);
    }
  }, [plan, experimentSummary, setNodeStatus]);
  useEffect(() => () => setNodeStatus(null), [setNodeStatus]);

  if (plan.status === "blocked") {
    return (
      <section data-testid="workbench-sim-panel" aria-label="Simulation" style={{ padding: 10, fontSize: 13 }}>
        <div data-testid="sim-blocked" role="status" style={{ border: "1px solid var(--rule)", padding: 8 }}>
          <strong>Simulation unavailable.</strong> Fix the following to run it:
          <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
            {plan.reasons.map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ul>
        </div>
      </section>
    );
  }

  const ready: WorkbenchSimulationReady = plan;
  const summary = experimentSummary;
  const atEnd = timeMs >= WORKBENCH_SIM_DURATION_MS;
  const cacheOnPath = ready.pathNodes.some((n) => n.role === "cache");
  const rpsOverride = [...experiment.overrides].reverse().find((o) => o.parameterKey === "rps");
  const rpsValue = rpsOverride?.value ?? ready.clientRps;
  const capacityOverride = [...experiment.overrides].reverse().find((o) => o.parameterKey === "cacheCapacity");
  const baselineCapacity = ready.baselineInterventions.overrides.find((o) => o.parameterKey === "cacheCapacity")?.value;
  const nodeIsTarget = ready.coverage.simulatedNodeIds.includes(chaosTarget);
  const linkIsTarget = ready.pathEdgeIds.includes(chaosTarget);

  const setRps = (value: number) =>
    setExperiment((prev) =>
      value === ready.clientRps
        ? { ...prev, overrides: prev.overrides.filter((o) => o.parameterKey !== "rps") }
        : withOverride(prev, { parameterKey: "rps", value })
    );

  const setWorkers = (nodeId: string, raw: string, defaultValue: number) => {
    const value = Math.round(Number(raw));
    setExperiment((prev) => {
      if (!Number.isFinite(value) || value < 1 || value === defaultValue) {
        return {
          ...prev,
          overrides: prev.overrides.filter((o) => !(o.parameterKey === "workerCount" && o.targetNodeId === nodeId)),
        };
      }
      return withOverride(prev, { parameterKey: "workerCount", targetNodeId: nodeId, value: Math.min(MAX_WORKER_OVERRIDE, value) });
    });
  };

  const setCapacity = (raw: string) => {
    const value = Number(raw);
    setExperiment((prev) =>
      !Number.isFinite(value) || value < 0 || value === baselineCapacity
        ? { ...prev, overrides: prev.overrides.filter((o) => o.parameterKey !== "cacheCapacity") }
        : withOverride(prev, { parameterKey: "cacheCapacity", value })
    );
  };

  const addChaos = (action: ChaosActionType, needs: "node" | "link" | "none") => {
    const target = needs === "none" ? undefined : chaosTarget;
    if (needs !== "none" && !target) return;
    const event = buildChaosEvent(action, target, timeMs);
    setExperiment((prev) =>
      prev.chaosEvents.some((e) => e.id === event.id) ? prev : { ...prev, chaosEvents: [...prev.chaosEvents, event] }
    );
    setAnnounce(`Applied ${action.replace("_", " ").toLowerCase()} at ${formatSeconds(event.startMs)}.`);
  };

  const describeOverride = (o: LabInterventionSet["overrides"][number]) => {
    const label = o.targetNodeId ? (ready.labels[o.targetNodeId] ?? o.targetNodeId) : "";
    switch (o.parameterKey) {
      case "rps":
        return `Traffic ${o.value} req/s`;
      case "workerCount":
        return `${label}: ${o.value} workers`;
      case "cacheCapacity":
        return `Cache capacity ${o.value}`;
      default:
        return `${o.parameterKey} ${o.value}`;
    }
  };

  const rows =
    baselineSummary && summary
      ? compareSummaries(baselineSummary, summary).filter((r) => cacheOnPath || r.metric !== "Cache hit rate")
      : null;

  return (
    <section
      data-testid="workbench-sim-panel"
      aria-label="Simulation"
      style={{ padding: 10, fontSize: 12, color: "var(--ink)", display: "flex", flexDirection: "column", gap: 10, maxHeight: "100%", overflow: "auto" }}
    >
      <style>{`
        .sim-grid{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
        @media(min-width:1000px){.sim-grid{grid-template-columns:minmax(220px,1fr) minmax(260px,1.2fr) minmax(300px,1.4fr)}}
        .sim-panel-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
        .sim-panel-row button:disabled{opacity:.45;cursor:not-allowed}
      `}</style>

      <div aria-live="polite" role="status" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
        {announce}
      </div>

      <div data-testid="sim-coverage" role="note" style={{ border: "1px solid var(--rule-soft)", padding: "4px 8px", color: "var(--ink-2)" }}>
        <strong>
          Simulating {ready.coverage.simulatedNodeIds.length} of{" "}
          {ready.coverage.simulatedNodeIds.length + ready.coverage.unsimulatedNodeIds.length} components
        </strong>
        {ready.coverage.unsimulatedNodeIds.length > 0 ? (
          <>
            {" "}
            (not simulated: {ready.coverage.unsimulatedNodeIds.map((id) => ready.labels[id] ?? id).join(", ")})
          </>
        ) : null}
        {ready.coverage.notes.map((note, i) => (
          <div key={`n${i}`}>{note}</div>
        ))}
        {ready.pathNodes
          .filter((n) => n.modelingNote)
          .map((n) => (
            <div key={n.id}>
              {n.label}: {n.modelingNote}
            </div>
          ))}
      </div>

      <div className="sim-panel-row" role="group" aria-label="Transport">
        <button type="button" data-testid="sim-play" style={btn} disabled={playing} onClick={() => {
          if (atEnd) setTimeMs(0);
          setPlaying(true);
        }}>
          Play
        </button>
        <button type="button" data-testid="sim-pause" style={btn} disabled={!playing} onClick={() => setPlaying(false)}>
          Pause
        </button>
        <button
          type="button"
          data-testid="sim-reset"
          style={btn}
          title="Rewinds to 0 s and clears the experiment (overrides and chaos)"
          onClick={() => {
            resetAll();
            setAnnounce("Simulation reset to 0 seconds; experiment cleared.");
          }}
        >
          Reset
        </button>
        <button
          type="button"
          style={btn}
          aria-pressed={speed === 4}
          title="Toggle playback speed"
          onClick={() => setSpeed((s) => (s === 1 ? 4 : 1))}
        >
          {speed}x
        </button>
        <span data-testid="sim-time" style={mono}>
          {formatSeconds(timeMs)} / {formatSeconds(WORKBENCH_SIM_DURATION_MS)}
        </span>
        <input
          type="range"
          aria-label="Scrub simulated time"
          min={0}
          max={WORKBENCH_SIM_DURATION_MS}
          step={QUANTUM_MS}
          value={Math.round(timeMs)}
          onChange={(e) => setTimeMs(Number(e.target.value))}
          style={{ flex: "1 1 120px", minWidth: 80 }}
        />
      </div>

      <div className="sim-grid">
        <Section title="Experiment">
          <div style={{ display: "grid", gap: 6 }}>
            <label style={{ display: "grid", gap: 2 }}>
              <span>
                Traffic: <span style={mono}>{rpsValue} req/s</span>
              </span>
              <input
                data-testid="sim-rps"
                type="range"
                min={1}
                max={400}
                step={1}
                value={rpsValue}
                onChange={(e) => setRps(Number(e.target.value))}
              />
            </label>
            {ready.pathNodes.map((node) => {
              const override = experiment.overrides.find((o) => o.parameterKey === "workerCount" && o.targetNodeId === node.id);
              return (
                <label key={node.id} style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                  <span>{node.label} workers</span>
                  <input
                    data-testid={`sim-workers-${node.id}`}
                    type="number"
                    min={1}
                    max={MAX_WORKER_OVERRIDE}
                    value={override?.value ?? node.concurrency}
                    onChange={(e) => setWorkers(node.id, e.target.value, node.concurrency)}
                    style={{ ...field, width: 70, ...mono }}
                  />
                </label>
              );
            })}
            {cacheOnPath ? (
              <label style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                <span>Cache capacity</span>
                <input
                  data-testid="sim-cache-capacity"
                  type="number"
                  min={0}
                  step={100}
                  value={capacityOverride?.value ?? baselineCapacity ?? 10_000}
                  onChange={(e) => setCapacity(e.target.value)}
                  style={{ ...field, width: 90, ...mono }}
                />
              </label>
            ) : null}

            <label style={{ display: "grid", gap: 2 }}>
              <span>Chaos target (applies at the playhead for 20 s)</span>
              <select
                data-testid="sim-chaos-target"
                value={chaosTarget}
                onChange={(e) => setChaosTarget(e.target.value)}
                style={field}
              >
                <option value="">Select target</option>
                <optgroup label="Components">
                  {ready.pathNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </optgroup>
                {ready.pathEdgeIds.length > 0 ? (
                  <optgroup label="Links">
                    {ready.pathEdgeIds.map((id) => {
                      const conn = ready.config.connections.find((c) => c.id === id);
                      return (
                        <option key={id} value={id}>
                          {conn ? `${ready.labels[conn.sourceNodeId] ?? conn.sourceNodeId} to ${ready.labels[conn.targetNodeId] ?? conn.targetNodeId}` : id}
                        </option>
                      );
                    })}
                  </optgroup>
                ) : null}
              </select>
            </label>
            <div className="sim-panel-row">
              {CHAOS_BUTTONS.map((b) => {
                const disabled =
                  (b.needs === "node" && !nodeIsTarget) ||
                  (b.needs === "link" && !linkIsTarget) ||
                  (b.action === "FLUSH_CACHE" && !cacheOnPath);
                return (
                  <button
                    key={b.id}
                    type="button"
                    data-testid={`sim-chaos-${b.id}`}
                    style={btn}
                    disabled={disabled}
                    title={
                      b.needs === "node" ? "Pick a component as target" : b.needs === "link" ? "Pick a link as target" : undefined
                    }
                    onClick={() => addChaos(b.action, b.needs)}
                  >
                    {b.label}
                  </button>
                );
              })}
            </div>
            {experimentActive ? (
              <ul data-testid="sim-experiment-list" style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 2 }}>
                {experiment.overrides.map((o) => (
                  <li key={`${o.parameterKey}-${o.targetNodeId ?? ""}`} style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                    <span>{describeOverride(o)}</span>
                    <button
                      type="button"
                      style={btn}
                      aria-label={`Remove ${describeOverride(o)}`}
                      onClick={() =>
                        setExperiment((prev) => ({
                          ...prev,
                          overrides: prev.overrides.filter((x) => x !== o),
                        }))
                      }
                    >
                      Remove
                    </button>
                  </li>
                ))}
                {experiment.chaosEvents.map((e) => (
                  <li key={e.id} style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                    <span>
                      {e.actionType.replace("_", " ").toLowerCase()}
                      {e.targetId ? ` ${ready.labels[e.targetId] ?? e.targetId}` : ""} @ {formatSeconds(e.startMs)}
                    </span>
                    <button
                      type="button"
                      style={btn}
                      aria-label={`Remove chaos ${e.id}`}
                      onClick={() =>
                        setExperiment((prev) => ({
                          ...prev,
                          chaosEvents: prev.chaosEvents.filter((x) => x.id !== e.id),
                        }))
                      }
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <button
              type="button"
              style={btn}
              disabled={!experimentActive}
              onClick={() => {
                setExperiment(EMPTY_LAB_INTERVENTIONS);
                setAnnounce("Experiment cleared.");
              }}
            >
              Clear experiment
            </button>
          </div>
        </Section>

        <Section title="Metrics at playhead">
          <div style={{ display: "grid", gap: 4 }}>
            {summary
              ? METRIC_SPECS.map((spec) => {
                  if (spec.id === "hit" && !cacheOnPath) {
                    return (
                      <div key={spec.id} data-testid="sim-metric-hit" data-status="na" style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                        <span style={{ minWidth: 80 }}>{spec.label}</span>
                        <span style={{ color: "var(--ink-3)" }}>n/a · no cache on the simulated path</span>
                      </div>
                    );
                  }
                  const value = spec.pick(summary);
                  const status = classifyMetric(spec.key, value);
                  return (
                    <div
                      key={spec.id}
                      data-testid={`sim-metric-${spec.id}`}
                      data-status={status}
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}
                    >
                      <span style={{ minWidth: 80 }}>{spec.label}</span>
                      <Sparkline
                        label={spec.label}
                        unit={spec.unit}
                        width={90}
                        height={22}
                        values={spec.series(summary)}
                        baselineValues={baselineSummary ? spec.series(baselineSummary) : undefined}
                        thresholds={thresholdMarks(spec.key)}
                        formatValue={(v) => formatMetricValue(spec.key, v)}
                        tone={status === "crit" ? "bad" : "accent"}
                      />
                      <span style={{ color: STATUS_TEXT_COLOR[status], fontSize: 11, minWidth: 44 }}>
                        {status === "ok" ? "" : STATUS_GLYPH[status]}
                      </span>
                    </div>
                  );
                })
              : null}
          </div>
        </Section>

        <Section title="Components and comparison">
          <table style={{ width: "100%", borderCollapse: "collapse" }} aria-label="Per-component state">
            <thead>
              <tr style={{ ...smallLabel, textAlign: "left" }}>
                <th scope="col">Component</th>
                <th scope="col">Health</th>
                <th scope="col">Util</th>
                <th scope="col">Queue</th>
                <th scope="col">Errors</th>
              </tr>
            </thead>
            <tbody>
              {summary?.nodes.map((row) => (
                <tr key={row.nodeId} data-testid={`sim-node-row-${row.nodeId}`} data-bottleneck={row.bottleneck ? "true" : "false"} style={{ borderTop: "1px solid var(--rule-soft)" }}>
                  <th scope="row" style={{ textAlign: "left", fontWeight: 400 }}>
                    {row.label}
                    {row.bottleneck ? (
                      <span style={{ color: "#991b1b", marginLeft: 4 }} title="Bottleneck: saturated or queue nearly full">
                        ▲ bottleneck
                      </span>
                    ) : null}
                  </th>
                  <td>{row.health}</td>
                  <td style={mono}>{Math.round(row.utilization * 100)}%</td>
                  <td style={mono}>{row.queueDepth}</td>
                  <td style={mono}>{row.errorCount}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div data-testid="sim-compare" style={{ marginTop: 8 }}>
            {rows ? (
              <table style={{ width: "100%", borderCollapse: "collapse" }} aria-label="Baseline versus experiment">
                <thead>
                  <tr style={{ ...smallLabel, textAlign: "left" }}>
                    <th scope="col">Metric</th>
                    <th scope="col">Baseline</th>
                    <th scope="col">Experiment</th>
                    <th scope="col">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const better = r.delta === 0 ? null : r.betterIsLower ? r.delta < 0 : r.delta > 0;
                    return (
                      <tr key={r.metric} style={{ borderTop: "1px solid var(--rule-soft)" }}>
                        <th scope="row" style={{ textAlign: "left", fontWeight: 400 }}>
                          {r.metric}
                        </th>
                        <td style={mono}>{r.baseline.toFixed(1)}</td>
                        <td style={mono}>{r.experiment.toFixed(1)}</td>
                        <td style={{ ...mono, color: better === null ? "var(--ink-2)" : better ? "var(--flow-response)" : "#991b1b" }}>
                          {r.delta > 0 ? "+" : ""}
                          {r.delta.toFixed(1)}
                          {r.unit ? ` ${r.unit}` : ""} {better === null ? "" : better ? "better" : "worse"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <span style={{ color: "var(--ink-3)" }}>No experiment applied</span>
            )}
          </div>
        </Section>
      </div>
    </section>
  );
}
