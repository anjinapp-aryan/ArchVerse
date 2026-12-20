"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Sparkline } from "@/components/lab/Sparkline";
import { STATUS_GLYPH, STATUS_TEXT_COLOR, classifyMetric, formatMetricValue, thresholdMarks, type TelemetryMetricKey } from "@/components/lab/telemetryStatus";
import {
  analyzeArchitecture,
  compareRuns,
  type ComparisonResult,
} from "@/engine/workbench/intelligence";
import {
  checkExecutionGraph,
  flowWindowAt,
  runFlowSimulation,
  type ExecutionGraph,
  type FlowFault,
  type FlowRunResult,
  type FlowWindowTelemetry,
  type FlowWorkload,
} from "@/engine/simulation/flow";
import { getComponentEntry, resolveConfigValue } from "@/engine/workbench/componentCatalog";
import { applyNodeOverrides, compileFlowGraph, deriveWorkload, type NodeOverride } from "@/engine/workbench/flow";
import { useWorkbenchStore, type WorkbenchNodeStatus } from "@/state/useWorkbenchStore";
import { CompareTab, MetricRow } from "./CompareTab";
import { ExperimentsTab } from "./ExperimentsTab";
import { ComponentsTab, ConnectionsTab, MessagingTab, TracesTab } from "./FlowTables";
import { IntelligenceTab } from "./IntelligenceTab";
import { FLOW_TABS, type DockData, type FlowTabId, type TelemetryScope } from "./flowDockTypes";
import { Heading, ScrollTable, Stat, mono } from "./flowUi";
import {
  DURATION_CHOICES_MS,
  LIVE_WINDOW_MS,
  bottleneckComponentIds,
  buildFault,
  componentHealth,
  edgeLabelMap,
  faultLabel,
  faultStartMs,
  faultTargets,
  faultTargetsExist,
  faultsKey,
  fmtInt,
  fmtMs,
  fmtNum,
  fmtPct,
  fmtSeconds,
  fmtUtil,
  nodeLabelMap,
  numbersOnly,
  quantize,
  seriesUpTo,
  sumSeries,
  workloadKey,
  type FaultAction,
} from "./flowView";

const MAX_RPS_SLIDER = 400;
const MAX_WORKER_OVERRIDE = 512 * 64;

const CHAOS_BUTTONS: ReadonlyArray<{ id: string; action: FaultAction; label: string; needs: "node" | "link" | "none" }> = [
  { id: "kill", action: "kill", label: "Kill", needs: "node" },
  { id: "latency", action: "latency", label: "Latency x5", needs: "node" },
  { id: "sever", action: "sever", label: "Sever link", needs: "link" },
  { id: "spike", action: "spike", label: "Spike x3", needs: "none" },
  { id: "flush", action: "flush", label: "Flush cache", needs: "none" },
];

/** Keeps object identity stable while its content key is unchanged (e.g. while dragging nodes). */
function useStableByKey<T>(value: T, key: string): T {
  const ref = useRef<{ key: string; value: T } | null>(null);
  if (!ref.current || ref.current.key !== key) ref.current = { key, value };
  return ref.current.value;
}

function useStableGraph(graph: ExecutionGraph | null): ExecutionGraph | null {
  const key = useMemo(() => (graph ? JSON.stringify(graph) : "null"), [graph]);
  return useStableByKey(graph, key);
}

type RunOutcome = { readonly ok: true; readonly run: FlowRunResult } | { readonly ok: false; readonly reasons: readonly string[] };

function tryRun(graph: ExecutionGraph, workload: FlowWorkload, faults: readonly FlowFault[]): RunOutcome {
  try {
    return { ok: true, run: runFlowSimulation(graph, workload, faults) };
  } catch (error) {
    return { ok: false, reasons: [error instanceof Error ? error.message : "The simulation failed."] };
  }
}

function Section({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <section style={{ minWidth: 0 }}>
      <Heading>{title}</Heading>
      {children}
    </section>
  );
}

interface MetricSpec {
  readonly id: "p95" | "rps" | "error" | "hit" | "queue";
  readonly key: TelemetryMetricKey;
  readonly label: string;
  readonly unit: string;
}
const METRIC_SPECS: readonly MetricSpec[] = [
  { id: "p95", key: "p95", label: "p95 latency", unit: "ms" },
  { id: "rps", key: "rps", label: "Throughput", unit: "req/s" },
  { id: "error", key: "errorPct", label: "Errors", unit: "%" },
  { id: "hit", key: "hitPct", label: "Cache hits", unit: "%" },
  { id: "queue", key: "queueDepth", label: "Queue depth", unit: "" },
];

function metricSeries(spec: MetricSpec, run: FlowRunResult, firstCacheId: string | undefined, timeMs: number): number[] {
  const s = run.series;
  const upTo = <T,>(v: readonly T[]) => seriesUpTo(v, s.bucketMs, timeMs);
  switch (spec.id) {
    case "p95":
      return numbersOnly(upTo(s.p95Ms));
    case "rps":
      return upTo(s.throughputRps) as number[];
    case "error":
      return numbersOnly(upTo(s.errorPct));
    case "hit":
      return firstCacheId ? numbersOnly(upTo(s.cacheHitPct[firstCacheId] ?? [])) : [];
    case "queue":
      return upTo(sumSeries(s.queueDepth));
  }
}

function Overview(props: {
  readonly data: DockData;
  readonly win: FlowWindowTelemetry;
  readonly baseRun: FlowRunResult | null;
  readonly comparison: ComparisonResult | null;
  readonly experimentActive: boolean;
  readonly bottlenecks: ReadonlySet<string>;
  readonly onFault: (action: FaultAction, needs: "node" | "link" | "none") => void;
  readonly onResetExperiment: () => void;
  readonly chaosTarget: string;
  readonly setChaosTarget: (id: string) => void;
  readonly docRps: number;
  readonly rawDocForOverrides: DockData["doc"];
  readonly failureGuideHref: string;
}) {
  const { data, win, baseRun, comparison, experimentActive, bottlenecks, chaosTarget, setChaosTarget } = props;
  const { graph, run, workload, faults, nodeLabels, edgeLabels } = data;
  const flowWorkload = useWorkbenchStore((s) => s.flowWorkload);
  const flowOverrides = useWorkbenchStore((s) => s.flowOverrides);
  const setFlowWorkload = useWorkbenchStore((s) => s.setFlowWorkload);
  const setFlowFaults = useWorkbenchStore((s) => s.setFlowFaults);
  const setFlowOverrides = useWorkbenchStore((s) => s.setFlowOverrides);

  const targets = useMemo(() => faultTargets(graph), [graph]);
  const firstCache = targets.cacheNodeIds[0];
  const arch = win.architecture;

  // Traffic slider: local draft, committed (debounced) so dragging does not re-run on every pixel.
  const [rpsDraft, setRpsDraft] = useState(workload.rps);
  useEffect(() => setRpsDraft(workload.rps), [workload.rps]);
  const rpsTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(rpsTimer.current), []);
  const commitRps = (value: number) => {
    setRpsDraft(value);
    window.clearTimeout(rpsTimer.current);
    rpsTimer.current = window.setTimeout(() => {
      if (value === props.docRps) {
        const { rps: _rps, ...rest } = useWorkbenchStore.getState().flowWorkload;
        void _rps;
        setFlowWorkload(rest, { replace: true });
      } else setFlowWorkload({ rps: value });
    }, 120);
  };

  const setOverride = (override: NodeOverride, defaultValue: number, raw: string) => {
    const value = Math.round(Number(raw));
    const others = flowOverrides.filter((o) => !(o.nodeId === override.nodeId && o.key === override.key));
    // Empty input reads as 0: workers need at least 1, a cache may legitimately be 0.
    const min = override.key === "cacheCapacity" ? 0 : 1;
    if (raw.trim() === "" || !Number.isFinite(value) || value < min || value === defaultValue) setFlowOverrides(others);
    else setFlowOverrides([...others, { ...override, value: Math.min(MAX_WORKER_OVERRIDE, value) }]);
  };

  const workerNodes = props.rawDocForOverrides.nodes.filter(
    (n) => n.kind !== "ClientCluster" && getComponentEntry(n.kind).fields.some((f) => f.key === "concurrency")
  );
  const cacheNode = props.rawDocForOverrides.nodes.find((n) => n.kind === "CacheNode" || n.kind === "CacheCluster");
  const cacheOverride = cacheNode ? flowOverrides.find((o) => o.nodeId === cacheNode.id && o.key === "cacheCapacity") : undefined;
  const cacheDefault = cacheNode ? (resolveConfigValue(cacheNode.kind, cacheNode.config, "cacheCapacity") ?? 0) : 0;

  const nodeIsTarget = targets.nodeIds.includes(chaosTarget);
  const linkIsTarget = targets.edgeIds.includes(chaosTarget);
  const hasDurationChoice = (DURATION_CHOICES_MS as readonly number[]).includes(workload.durationMs);

  const overrideLabel = (o: NodeOverride) =>
    o.key === "cacheCapacity" ? `${nodeLabels[o.nodeId] ?? o.nodeId}: cache capacity ${o.value}` : `${nodeLabels[o.nodeId] ?? o.nodeId}: ${o.value} workers`;

  const compareRows = comparison?.architecture ?? null;

  return (
    <div className="sim-grid" data-testid="wb-flow-overview">
      <Section title="Workload and experiment">
        <div style={{ display: "grid", gap: 6 }}>
          <label className="wb-field">
            <span>
              Traffic: <span style={mono}>{rpsDraft} req/s</span>
            </span>
            <input
              data-testid="sim-rps"
              type="range"
              min={1}
              max={MAX_RPS_SLIDER}
              step={1}
              value={Math.min(MAX_RPS_SLIDER, rpsDraft)}
              onChange={(e) => commitRps(Number(e.target.value))}
            />
          </label>
          <div className="wb-form-grid">
            <label className="wb-field">
              <span>Duration</span>
              <select
                className="wb-input"
                data-testid="sim-duration"
                value={workload.durationMs}
                onChange={(e) => setFlowWorkload({ durationMs: Number(e.target.value) })}
              >
                {hasDurationChoice ? null : <option value={workload.durationMs}>{fmtSeconds(workload.durationMs)}</option>}
                {DURATION_CHOICES_MS.map((ms) => (
                  <option key={ms} value={ms}>
                    {ms / 1000} s
                  </option>
                ))}
              </select>
            </label>
            <label className="wb-field">
              <span>Seed</span>
              <input
                className="wb-input"
                data-testid="sim-seed"
                type="number"
                min={0}
                max={2147483647}
                step={1}
                value={workload.seed}
                onChange={(e) => {
                  const v = Math.floor(Number(e.target.value));
                  if (Number.isFinite(v) && v >= 0 && v <= 2147483647) setFlowWorkload({ seed: v });
                }}
              />
            </label>
            <label className="wb-field">
              <span>Reads (%)</span>
              <input
                className="wb-input"
                data-testid="sim-read-ratio"
                type="number"
                min={0}
                max={100}
                step={5}
                value={Math.round(workload.readRatio * 100)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0 && v <= 100) setFlowWorkload({ readRatio: v / 100 });
                }}
              />
            </label>
            <label className="wb-field">
              <span>Arrivals</span>
              <select
                className="wb-input"
                data-testid="sim-arrival"
                value={workload.arrival}
                onChange={(e) => setFlowWorkload({ arrival: e.target.value === "uniform" ? "uniform" : "poisson" })}
              >
                <option value="poisson">Poisson (random)</option>
                <option value="uniform">Uniform (steady)</option>
              </select>
            </label>
          </div>

          {workerNodes.map((node) => {
            const def = resolveConfigValue(node.kind, node.config, "concurrency") ?? 1;
            const override = flowOverrides.find((o) => o.nodeId === node.id && o.key === "concurrency");
            return (
              <label key={node.id} className="wb-field wb-inline-field">
                <span>{node.label} workers</span>
                <input
                  data-testid={`sim-workers-${node.id}`}
                  type="number"
                  min={1}
                  max={MAX_WORKER_OVERRIDE}
                  className="wb-input"
                  style={{ width: 76, ...mono }}
                  value={override?.value ?? def}
                  onChange={(e) => setOverride({ nodeId: node.id, key: "concurrency", value: 0 }, def, e.target.value)}
                />
              </label>
            );
          })}
          {cacheNode ? (
            <label className="wb-field wb-inline-field">
              <span>{cacheNode.label} capacity</span>
              <input
                data-testid="sim-cache-capacity"
                type="number"
                min={0}
                step={100}
                className="wb-input"
                style={{ width: 90, ...mono }}
                value={cacheOverride?.value ?? cacheDefault}
                onChange={(e) => setOverride({ nodeId: cacheNode.id, key: "cacheCapacity", value: 0 }, cacheDefault, e.target.value)}
              />
            </label>
          ) : null}

          <label className="wb-field">
            <span>Fault target (applies at the playhead for 10 s)</span>
            <select data-testid="sim-chaos-target" className="wb-input" value={chaosTarget} onChange={(e) => setChaosTarget(e.target.value)}>
              <option value="">Select target</option>
              <optgroup label="Components">
                {targets.nodeIds.map((id) => (
                  <option key={id} value={id}>
                    {nodeLabels[id] ?? id}
                  </option>
                ))}
              </optgroup>
              {targets.edgeIds.length > 0 ? (
                <optgroup label="Links">
                  {targets.edgeIds.map((id) => (
                    <option key={id} value={id}>
                      {edgeLabels[id] ?? id}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
          <div className="sim-panel-row">
            {CHAOS_BUTTONS.map((b) => {
              const disabled =
                (b.needs === "node" && !nodeIsTarget) || (b.needs === "link" && !linkIsTarget) || (b.action === "flush" && !firstCache);
              return (
                <button
                  key={b.id}
                  type="button"
                  className="wb-btn"
                  data-testid={`sim-chaos-${b.id}`}
                  disabled={disabled}
                  title={b.needs === "node" ? "Pick a component as target" : b.needs === "link" ? "Pick a link as target" : b.action === "flush" ? "Flushes the selected cache (or the first cache)" : undefined}
                  onClick={() => props.onFault(b.action, b.needs)}
                >
                  {b.label}
                </button>
              );
            })}
          </div>
          {experimentActive ? (
            <ul data-testid="sim-experiment-list" className="wb-plain-list" style={{ display: "grid", gap: 2 }}>
              {workload.rps !== props.docRps ? (
                <li className="wb-exp-item">
                  <span>Traffic {workload.rps} req/s</span>
                  <button
                    type="button"
                    className="wb-btn"
                    aria-label="Remove traffic override"
                    onClick={() => {
                      const { rps: _rps, ...rest } = flowWorkload;
                      void _rps;
                      setFlowWorkload(rest, { replace: true });
                    }}
                  >
                    Remove
                  </button>
                </li>
              ) : null}
              {flowOverrides.map((o) => (
                <li key={`${o.nodeId}-${o.key}`} className="wb-exp-item">
                  <span>{overrideLabel(o)}</span>
                  <button type="button" className="wb-btn" aria-label={`Remove ${overrideLabel(o)}`} onClick={() => setFlowOverrides(flowOverrides.filter((x) => x !== o))}>
                    Remove
                  </button>
                </li>
              ))}
              {faults.map((f) => (
                <li key={f.id} className="wb-exp-item" data-testid={`sim-fault-${f.id}`}>
                  <span>{faultLabel(f, nodeLabels, edgeLabels)}</span>
                  <button type="button" className="wb-btn" aria-label={`Remove fault ${f.id}`} onClick={() => setFlowFaults(faults.filter((x) => x.id !== f.id))}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="wb-btn" data-testid="sim-clear-experiment" disabled={!experimentActive} onClick={props.onResetExperiment}>
              Clear experiment
            </button>
            <Link
              href={props.failureGuideHref}
              data-testid="wb-hld-failure-link"
              className="wb-link"
              style={{ fontSize: 11.5 }}
            >
              HLD Failure Guide ↗
            </Link>
          </div>
        </div>
      </Section>

      <Section title="Metrics at playhead">
        <div style={{ display: "grid", gap: 4 }}>
          {METRIC_SPECS.map((spec) => {
            if (spec.id === "hit" && !firstCache) {
              return (
                <div key={spec.id} data-testid="sim-metric-hit" data-status="na" className="wb-metric-row">
                  <span className="wb-metric-name">{spec.label}</span>
                  <span style={{ color: "var(--ink-3)" }}>n/a · no cache in this architecture</span>
                </div>
              );
            }
            const values = metricSeries(spec, run, firstCache, props.data.timeMs);
            const base = baseRun ? metricSeries(spec, baseRun, firstCache, props.data.timeMs) : undefined;
            const last = values.length > 0 ? (values[values.length - 1] as number) : null;
            const status = last === null ? "ok" : classifyMetric(spec.key, last);
            return (
              <div key={spec.id} data-testid={`sim-metric-${spec.id}`} data-status={status} className="wb-metric-row">
                <span className="wb-metric-name">{spec.label}</span>
                <Sparkline
                  label={spec.label}
                  unit={spec.unit}
                  width={90}
                  height={22}
                  values={values}
                  baselineValues={base}
                  thresholds={thresholdMarks(spec.key)}
                  formatValue={(v) => formatMetricValue(spec.key, v)}
                  tone={status === "crit" ? "bad" : "accent"}
                />
                <span style={{ color: STATUS_TEXT_COLOR[status], fontSize: 11, minWidth: 28 }}>{status === "ok" ? "" : STATUS_GLYPH[status]}</span>
              </div>
            );
          })}
        </div>
        <div className="wb-detail-grid" data-testid="wb-overview-stats" style={{ marginTop: 8 }}>
          <Stat label="Throughput" value={`${fmtNum(arch.throughputRps)} req/s`} testId="wb-stat-throughput" />
          <Stat label="Offered" value={`${fmtNum(arch.offeredRps)} req/s`} testId="wb-stat-offered" />
          <Stat label="p50" value={fmtMs(arch.latency.p50Ms)} testId="wb-stat-p50" />
          <Stat label="p95" value={fmtMs(arch.latency.p95Ms)} testId="wb-stat-p95" />
          <Stat label="p99" value={fmtMs(arch.latency.p99Ms)} testId="wb-stat-p99" />
          <Stat label="Errors" value={fmtPct(arch.errorPct)} testId="wb-stat-errors" />
          <Stat label="In flight" value={fmtInt(arch.inFlight)} testId="wb-stat-inflight" />
          <Stat
            label="Peak utilization"
            value={arch.peakUtilization ? `${fmtUtil(arch.peakUtilization.value)} ${nodeLabels[arch.peakUtilization.nodeId] ?? arch.peakUtilization.nodeId}` : "not modeled"}
            testId="wb-stat-peak"
          />
        </div>
        <p className="wb-note" data-testid="wb-failures-by-reason">
          Failures ({fmtSeconds(LIVE_WINDOW_MS)} window):{" "}
          {Object.entries(arch.failuresByReason).filter(([, n]) => (n ?? 0) > 0).length === 0
            ? "none"
            : Object.entries(arch.failuresByReason)
                .filter(([, n]) => (n ?? 0) > 0)
                .map(([k, n]) => `${k.replace(/_/g, " ")} ${n}`)
                .join(", ")}
        </p>
      </Section>

      <Section title="Components and comparison">
        <ScrollTable label="Per-component state">
          <thead>
            <tr>
              <th scope="col">Component</th>
              <th scope="col">Health</th>
              <th scope="col">Util</th>
              <th scope="col">Queue</th>
              <th scope="col">Errors</th>
            </tr>
          </thead>
          <tbody>
            {graph.nodes
              .filter((n) => n.behavior !== "client")
              .map((n) => {
                const c = win.components[n.id];
                if (!c) return null;
                const bottleneck = bottlenecks.has(n.id);
                return (
                  <tr key={n.id} data-testid={`sim-node-row-${n.id}`} data-bottleneck={bottleneck ? "true" : "false"}>
                    <th scope="row">
                      {n.label}
                      {bottleneck ? (
                        <span style={{ color: "var(--flow-critical)", marginLeft: 4 }} title="Flagged as a bottleneck by the analysis of the whole run">
                          ▲ bottleneck
                        </span>
                      ) : null}
                    </th>
                    <td>{componentHealth(c)}</td>
                    <td style={mono}>{fmtUtil(c.utilization)}</td>
                    <td style={mono}>{c.queueDepth}</td>
                    <td style={mono}>{c.failed}</td>
                  </tr>
                );
              })}
          </tbody>
        </ScrollTable>

        <div data-testid="sim-compare" style={{ marginTop: 8 }}>
          {compareRows ? (
            <>
              <ScrollTable label="Baseline versus experiment">
                <thead>
                  <tr>
                    <th scope="col">Metric (whole run)</th>
                    <th scope="col">Baseline</th>
                    <th scope="col">Experiment</th>
                    <th scope="col">Change</th>
                    <th scope="col">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {compareRows.map((m) => (
                    <MetricRow key={m.key} m={m} testId={`sim-compare-row-${m.key}`} />
                  ))}
                </tbody>
              </ScrollTable>
              <p className="wb-note">Baseline: the architecture with no faults and no overrides at its document traffic. Experiment: what you have applied above.</p>
            </>
          ) : (
            <span style={{ color: "var(--ink-3)" }}>No experiment applied</span>
          )}
        </div>
      </Section>
    </div>
  );
}

export function SimulationPanel({ routeKey = "" }: { readonly routeKey?: string } = {}) {
  const rawDoc = useWorkbenchStore((s) => s.document);
  const flowWorkload = useWorkbenchStore((s) => s.flowWorkload);
  const flowFaults = useWorkbenchStore((s) => s.flowFaults);
  const flowOverrides = useWorkbenchStore((s) => s.flowOverrides);
  const setFlowWorkload = useWorkbenchStore((s) => s.setFlowWorkload);
  const setFlowFaults = useWorkbenchStore((s) => s.setFlowFaults);
  const setFlowOverrides = useWorkbenchStore((s) => s.setFlowOverrides);
  const setNodeStatus = useWorkbenchStore((s) => s.setNodeStatus);
  const setLiveWindow = useWorkbenchStore((s) => s.setLiveWindow);
  const docId = rawDoc.id;

  // ---- compile (positions never reach the graph; the stable key hides drags) ------------------
  const effectiveDoc = useMemo(
    () => (flowOverrides.length > 0 ? applyNodeOverrides(rawDoc, flowOverrides) : rawDoc),
    [rawDoc, flowOverrides]
  );
  const compiled = useMemo(() => compileFlowGraph(effectiveDoc), [effectiveDoc]);
  const graph = useStableGraph(compiled.ok ? compiled.graph : null);
  const notes = compiled.ok ? compiled.notes : [];
  const notesKey = notes.join("|");
  const stableNotes = useStableByKey(notes, notesKey);

  const docRps = deriveWorkload(rawDoc).rps;
  const workloadValue = deriveWorkload(effectiveDoc, flowWorkload);
  const workload = useStableByKey(workloadValue, workloadKey(workloadValue));
  const faults = flowFaults;

  // ---- run once per (graph, workload, faults) ---------------------------------------------------
  const outcome = useMemo(() => (graph ? tryRun(graph, workload, faults) : null), [graph, workload, faults]);
  const run = outcome?.ok ? outcome.run : null;
  const report = useMemo(() => (graph && run ? analyzeArchitecture(graph, run) : null), [graph, run]);
  const check = useMemo(() => (graph ? checkExecutionGraph(graph) : null), [graph]);

  const rpsOverrideActive = workload.rps !== docRps;
  const experimentActive = faults.length > 0 || rpsOverrideActive || flowOverrides.length > 0;

  // ---- baseline of the experiment: same document, no faults, no overrides, document traffic ----
  const baseCompiled = useMemo(() => (flowOverrides.length > 0 ? compileFlowGraph(rawDoc) : compiled), [flowOverrides.length, rawDoc, compiled]);
  const baseGraph = useStableGraph(experimentActive && baseCompiled.ok ? baseCompiled.graph : null);
  const baseWorkloadValue = { ...workload, rps: docRps };
  const baseWorkload = useStableByKey(baseWorkloadValue, workloadKey(baseWorkloadValue));
  const baseOutcome = useMemo(() => (baseGraph ? tryRun(baseGraph, baseWorkload, []) : null), [baseGraph, baseWorkload]);
  const baseRun = baseOutcome?.ok ? baseOutcome.run : null;
  const comparison = useMemo<ComparisonResult | null>(() => {
    if (!baseGraph || !baseRun || !graph || !run || !report) return null;
    return compareRuns({
      baseline: { graph: baseGraph, run: baseRun, report: analyzeArchitecture(baseGraph, baseRun) },
      variant: { graph, run, report },
    });
  }, [baseGraph, baseRun, graph, run, report]);

  // ---- playback ----------------------------------------------------------------------------------
  const maxMs = run?.simulatedMs ?? workload.durationMs;
  const [timeMs, setTimeMs] = useState(0);
  const timeRef = useRef(0);
  useEffect(() => {
    timeRef.current = timeMs;
  }, [timeMs]);
  const [playing, setPlaying] = useState(false);
  // A shorter or truncated run must not leave the playhead past its end.
  useEffect(() => {
    if (timeMs > maxMs) setTimeMs(maxMs);
  }, [timeMs, maxMs]);
  const [speed, setSpeed] = useState<1 | 4>(1);
  const [chaosTarget, setChaosTarget] = useState("");
  const [announce, setAnnounce] = useState("");
  const [tab, setTab] = useState<FlowTabId>("overview");
  const [visited, setVisited] = useState<ReadonlySet<FlowTabId>>(new Set(["overview"]));
  const [scope, setScope] = useState<TelemetryScope>("run");

  const resetAll = useCallback(() => {
    setPlaying(false);
    setTimeMs(0);
    const store = useWorkbenchStore.getState();
    const { rps: _rps, ...rest } = store.flowWorkload;
    void _rps;
    store.setFlowWorkload(rest, { replace: true });
    store.setFlowFaults([]);
    store.setFlowOverrides([]);
  }, []);

  const lastDocId = useRef(docId);
  useEffect(() => {
    if (lastDocId.current !== docId) {
      lastDocId.current = docId;
      setPlaying(false);
      setTimeMs(0);
      setChaosTarget("");
    }
  }, [docId]);

  // Faults that target removed components/links are dropped.
  useEffect(() => {
    if (!graph) {
      setPlaying(false);
      return;
    }
    const live = flowFaults.filter((f) => faultTargetsExist(f, graph));
    if (live.length !== flowFaults.length) setFlowFaults(live);
  }, [graph, flowFaults, setFlowFaults]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      if (last !== null) {
        const prev = timeRef.current;
        const next = Math.min(maxMs, prev + (now - last) * speed);
        timeRef.current = next;
        // Re-render only when the 100 ms quantum changes (or at the end).
        if (Math.floor(next / 100) !== Math.floor(prev / 100) || next >= maxMs) setTimeMs(next);
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, maxMs]);

  useEffect(() => {
    if (playing && timeMs >= maxMs) {
      setPlaying(false);
      setAnnounce("Simulation reached the end.");
    }
  }, [playing, timeMs, maxMs]);

  const quantized = quantize(timeMs, maxMs);
  const win = useMemo(() => (run ? flowWindowAt(run, quantized, LIVE_WINDOW_MS) : null), [run, quantized]);
  const scoped = useMemo(() => {
    if (!run) return null;
    return scope === "run" ? run.total : flowWindowAt(run, quantized, Number.POSITIVE_INFINITY);
  }, [run, scope, quantized]);

  useEffect(() => {
    setLiveWindow(win);
  }, [win, setLiveWindow]);

  // ---- canvas overlay: write only when values change ---------------------------------------------
  const bottlenecks = useMemo(() => bottleneckComponentIds(report), [report]);
  const lastStatusKey = useRef("");
  useEffect(() => {
    if (!graph || !win || !check) {
      if (lastStatusKey.current !== "") {
        lastStatusKey.current = "";
        setNodeStatus(null);
      }
      return;
    }
    const reachable = new Set(check.reachable);
    const status: Record<string, WorkbenchNodeStatus> = {};
    for (const n of graph.nodes) {
      if (!reachable.has(n.id)) {
        status[n.id] = { simulated: false };
        continue;
      }
      const c = win.components[n.id];
      if (!c || n.behavior === "client") {
        status[n.id] = { simulated: true, ...(c ? { health: "healthy" as const } : {}) };
        continue;
      }
      status[n.id] = {
        simulated: true,
        health: componentHealth(c),
        ...(c.utilization !== null ? { utilization: c.utilization } : {}),
        bottleneck: bottlenecks.has(n.id),
        down: c.down,
      };
    }
    const unsimEdges = graph.edges.filter((e) => !reachable.has(e.source) || !reachable.has(e.target)).map((e) => e.id);
    const key = JSON.stringify([status, unsimEdges]);
    if (key !== lastStatusKey.current) {
      lastStatusKey.current = key;
      setNodeStatus(status, unsimEdges);
    }
  }, [graph, win, check, bottlenecks, setNodeStatus]);
  useEffect(
    () => () => {
      setNodeStatus(null);
      setLiveWindow(null);
    },
    [setNodeStatus, setLiveWindow]
  );

  const nodeLabels = useMemo(() => (graph ? nodeLabelMap(graph) : {}), [graph]);
  const edgeLabels = useMemo(() => (graph ? edgeLabelMap(graph) : {}), [graph]);
  const targets = useMemo(() => (graph ? faultTargets(graph) : null), [graph]);

  const onFault = (action: FaultAction, needs: "node" | "link" | "none") => {
    if (!targets) return;
    if (needs !== "none" && !chaosTarget) return;
    const start = faultStartMs(timeMs, workload.durationMs);
    const fault = buildFault(action, chaosTarget, start, targets);
    if (!fault) return;
    if (faults.some((f) => f.id === fault.id)) return;
    setFlowFaults([...faults, fault]);
    setAnnounce(`Applied ${faultLabel(fault, nodeLabels, edgeLabels)}.`);
  };

  const onResetExperiment = () => {
    const { rps: _rps, ...rest } = useWorkbenchStore.getState().flowWorkload;
    void _rps;
    setFlowWorkload(rest, { replace: true });
    setFlowFaults([]);
    setFlowOverrides([]);
    setAnnounce("Experiment cleared.");
  };

  // ---- tabs ----------------------------------------------------------------------------------------
  const selectTab = (id: FlowTabId) => {
    setTab(id);
    setVisited((prev) => (prev.has(id) ? prev : new Set([...prev, id])));
  };
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const ids = FLOW_TABS.map((t) => t[0]);
    const index = ids.indexOf(tab);
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % ids.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + ids.length) % ids.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = ids.length - 1;
    else return;
    event.preventDefault();
    const id = ids[next] as FlowTabId;
    selectTab(id);
    globalThis.document.getElementById(`wb-flow-tab-${id}`)?.focus();
  };

  const isPersisted = useWorkbenchStore((s) => s.isPersisted);
  const [returnPath, setReturnPath] = useState("/workbench");
  useEffect(() => {
    const sync = () => {
      if (typeof window !== "undefined") {
        setReturnPath(`${window.location.pathname}${window.location.search}`);
      }
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [routeKey, rawDoc.id, isPersisted]);
  const failureGuideHref = `/lesson?failureScenario=database-unavailable&returnTo=${encodeURIComponent(returnPath)}`;

  // ---- blocked ---------------------------------------------------------------------------------------
  const blockedReasons: readonly string[] | null = !compiled.ok
    ? compiled.reasons
    : outcome && !outcome.ok
      ? outcome.reasons
      : null;
  if (blockedReasons || !graph || !run || !report || !win || !scoped || !check) {
    return (
      <section data-testid="workbench-sim-panel" aria-label="Simulation" style={{ padding: 10, fontSize: 13 }}>
        <div data-testid="sim-blocked" role="status" style={{ border: "1px solid var(--rule)", padding: 8 }}>
          <strong>Simulation unavailable.</strong> Fix the following to run it:
          <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
            {(blockedReasons ?? ["The architecture could not be compiled."]).map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ul>
          <p style={{ margin: "8px 0 0" }}>
            <Link
              href={failureGuideHref}
              data-testid="wb-hld-failure-link"
              className="wb-link"
              style={{ fontSize: 11.5 }}
            >
              HLD Failure Guide ↗
            </Link>
          </p>
        </div>
      </section>
    );
  }

  const data: DockData = { doc: effectiveDoc, graph, run, report, workload, faults, nodeLabels, edgeLabels, timeMs: quantized, scoped, scope };
  const reachable = new Set(check.reachable);
  const unsimulated = graph.nodes.filter((n) => !reachable.has(n.id)).map((n) => n.label);
  const atEnd = timeMs >= maxMs;

  return (
    <section data-testid="workbench-sim-panel" aria-label="Simulation" className="wb-sim">
      <div aria-live="polite" role="status" className="wb-sr-only">
        {announce}
      </div>

      <div data-testid="sim-coverage" role="note" className="wb-coverage">
        <strong>
          Simulating {reachable.size} of {graph.nodes.length} components
        </strong>
        {" · "}
        {unsimulated.length > 0 ? <>not simulated: {unsimulated.join(", ")}</> : <>not simulated: none (every component is reachable from the client)</>}
        {stableNotes.map((note, i) => (
          <div key={`n${i}`}>{note}</div>
        ))}
        <div data-testid="wb-flow-run-status" data-status={run.status}>
          Run {run.status === "complete" ? "complete" : "truncated"} · <span style={mono}>{run.eventCount.toLocaleString("en-US")}</span> events · simulated{" "}
          <span style={mono}>{fmtSeconds(run.simulatedMs)}</span> · fingerprint{" "}
          <span style={mono} data-testid="wb-fingerprint" title={run.fingerprint}>
            {run.fingerprint}
          </span>
          {run.status === "truncated" && run.truncation ? (
            <span style={{ color: "var(--flow-critical)" }}>
              {" "}
              ▲ stopped at {fmtSeconds(run.truncation.atMs)} ({run.truncation.limit}); results cover only the simulated part.
            </span>
          ) : null}
        </div>
      </div>

      <div className="sim-panel-row" role="group" aria-label="Transport">
        <button
          type="button"
          className="wb-btn"
          data-testid="sim-play"
          disabled={playing}
          onClick={() => {
            if (atEnd) setTimeMs(0);
            setPlaying(true);
          }}
        >
          Play
        </button>
        <button type="button" className="wb-btn" data-testid="sim-pause" disabled={!playing} onClick={() => setPlaying(false)}>
          Pause
        </button>
        <button
          type="button"
          className="wb-btn"
          data-testid="sim-reset"
          title="Rewinds to 0 s and clears the experiment (traffic override, what-ifs and faults)"
          onClick={() => {
            resetAll();
            setAnnounce("Simulation reset to 0 seconds; experiment cleared.");
          }}
        >
          Reset
        </button>
        <button type="button" className="wb-btn" aria-pressed={speed === 4} title="Toggle playback speed" onClick={() => setSpeed((s) => (s === 1 ? 4 : 1))}>
          {speed}x
        </button>
        <span data-testid="sim-time" style={mono}>
          {fmtSeconds(timeMs)} / {fmtSeconds(maxMs)}
        </span>
        <input
          type="range"
          aria-label="Scrub simulated time"
          min={0}
          max={maxMs}
          step={100}
          value={Math.round(Math.min(timeMs, maxMs))}
          onChange={(e) => setTimeMs(Number(e.target.value))}
          style={{ flex: "1 1 120px", minWidth: 80 }}
        />
        <label className="wb-scope" title="Which window the Components, Connections and Messaging tables report">
          <span className="wb-micro">Tables</span>
          <select className="wb-input" data-testid="wb-scope" value={scope} onChange={(e) => setScope(e.target.value === "playhead" ? "playhead" : "run")}>
            <option value="run">whole run</option>
            <option value="playhead">to playhead</option>
          </select>
        </label>
      </div>

      <div className="wb-dock-tabs" role="tablist" aria-label="Simulation views" onKeyDown={onTabKey}>
        {FLOW_TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`wb-flow-tab-${id}`}
            data-testid={`wb-flow-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={tab === id ? `wb-flow-panel-${id}` : undefined}
            tabIndex={tab === id ? 0 : -1}
            className="wb-dock-tab"
            onClick={() => selectTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div id={`wb-flow-panel-${tab}`} role="tabpanel" aria-labelledby={`wb-flow-tab-${tab}`} className="wb-dock-panel">
        {tab === "overview" ? (
          <Overview
            data={data}
            win={win}
            baseRun={baseRun}
            comparison={comparison}
            experimentActive={experimentActive}
            bottlenecks={bottlenecks}
            onFault={onFault}
            onResetExperiment={onResetExperiment}
            chaosTarget={chaosTarget}
            setChaosTarget={setChaosTarget}
            docRps={docRps}
            rawDocForOverrides={rawDoc}
            failureGuideHref={failureGuideHref}
          />
        ) : null}
        {tab === "components" ? <ComponentsTab data={data} /> : null}
        {tab === "connections" ? <ConnectionsTab data={data} /> : null}
        {tab === "messaging" ? <MessagingTab data={data} /> : null}
        {tab === "traces" ? <TracesTab data={data} /> : null}
        {tab === "intelligence" ? <IntelligenceTab data={data} /> : null}
        {tab === "compare" ? <CompareTab data={data} /> : null}
        {/* Experiments stays mounted once opened so the replay verdict survives tab switches. */}
        {visited.has("experiments") ? (
          <div hidden={tab !== "experiments"}>
            <ExperimentsTab data={data} active={tab === "experiments"} />
          </div>
        ) : null}
      </div>
    </section>
  );
}
