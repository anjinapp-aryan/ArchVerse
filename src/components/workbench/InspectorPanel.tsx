"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  explainConnection,
  getDecisionsForComponent,
  LEARNING_DEPTH_LABELS,
  resolveDeepComponentExplanation,
  type LearningDepth,
} from "@/engine/lessons/architectureExplanations";
import {
  CATEGORY_LABELS,
  getComponentEntry,
  resolveConfigValue,
  type ConfigFieldSpec,
} from "@/engine/workbench/componentCatalog";
import { defaultRoutingFor, edgeModeFor } from "@/engine/workbench/flow";
import { validateArchitecture } from "@/engine/workbench/validation";
import { WORKBENCH_ROUTING_POLICIES } from "@/engine/workbench/workbenchTypes";
import type {
  ArchitectureDocument,
  WorkbenchEdgeCondition,
  WorkbenchRoutingPolicy,
  ValidationIssue,
  ValidationSeverity,
  WorkbenchEdge,
  WorkbenchNode,
} from "@/engine/workbench/workbenchTypes";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import { fmtInt, fmtMs, fmtNum, fmtUtil } from "./flowView";

const labelStyle: CSSProperties = {
  display: "block",
  fontSize: 11,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--ink-3)",
  marginBottom: 4,
};
const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "5px 7px",
  border: "1px solid var(--rule)",
  borderRadius: 0,
  background: "var(--paper)",
  color: "var(--ink)",
  fontFamily: "var(--font-mono)",
  fontSize: 12,
};
const buttonStyle: CSSProperties = {
  padding: "5px 9px",
  border: "1px solid var(--rule)",
  borderRadius: 0,
  background: "var(--paper)",
  color: "var(--ink)",
  fontSize: 12,
  cursor: "pointer",
};
const sectionStyle: CSSProperties = {
  padding: "12px 14px",
  borderBottom: "1px solid var(--rule-soft)",
};
const helpStyle: CSSProperties = { fontSize: 11, color: "var(--ink-3)", margin: "3px 0 0", lineHeight: 1.4 };
const headingStyle: CSSProperties = {
  margin: "0 0 8px",
  fontSize: 11,
  letterSpacing: "0.1em",
  textTransform: "uppercase",
  color: "var(--ink-2)",
  fontWeight: 600,
};

const SEVERITY_COLOR: Record<ValidationSeverity, string> = {
  error: "var(--flow-critical)",
  warning: "var(--flow-alert)",
  info: "var(--flow-sync)",
};
const SEVERITY_LABEL: Record<ValidationSeverity, string> = {
  error: "Error",
  warning: "Warning",
  info: "Info",
};

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Numeric input with a local draft: commits when in range on change, always on blur/Enter. */
function NumberField({
  testId,
  label,
  unit,
  min,
  max,
  step,
  value,
  help,
  onCommit,
}: {
  readonly testId: string;
  readonly label: string;
  readonly unit?: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly help?: string;
  readonly onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const focusedRef = useRef(false);
  // Never overwrite what the learner is typing; resync once focus leaves.
  useEffect(() => {
    if (!focusedRef.current) setDraft(String(value));
  }, [value]);

  const onStep = (n: number) => Math.abs((n - min) / step - Math.round((n - min) / step)) < 1e-9;

  const commit = (raw: string, force: boolean) => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) {
      if (force) setDraft(String(value));
      return;
    }
    // Live commits (spinner arrows) only for complete, in-range, on-step values;
    // partial keystrokes ("2" of "2000") wait for blur / Enter.
    if (!force && (parsed < min || parsed > max || !onStep(parsed))) return;
    if (parsed !== value) onCommit(parsed);
    if (force) {
      // Mirror graphOps clamping/snapping so the field shows the stored value.
      const clamped = Math.min(max, Math.max(min, parsed));
      setDraft(String(Number((min + Math.round((clamped - min) / step) * step).toFixed(6))));
    }
  };

  return (
    <div style={{ marginBottom: 10 }}>
      <label style={labelStyle}>
        {label}
        {unit ? ` (${unit})` : ""}
        <span style={{ display: "block", marginTop: 4 }}>
          <input
            data-testid={testId}
            type="number"
            min={min}
            max={max}
            step={step}
            value={draft}
            style={inputStyle}
            onChange={(event) => {
              setDraft(event.target.value);
              commit(event.target.value, false);
            }}
            onFocus={() => {
              focusedRef.current = true;
            }}
            onBlur={(event) => {
              focusedRef.current = false;
              commit(event.target.value, true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit(event.currentTarget.value, true);
            }}
          />
        </span>
      </label>
      {help ? <p style={helpStyle}>{help}</p> : null}
    </div>
  );
}

const ROUTING_HELP: Record<WorkbenchRoutingPolicy, string> = {
  fanout: "Calls every eligible downstream connection in parallel and waits for all required ones.",
  sequential: "Calls downstream connections one after another; a required failure stops the chain.",
  weighted: "Sends each request to exactly one downstream connection, in proportion to the connection weights.",
  first: "Calls all in parallel; the first success wins, and it fails only if every call fails.",
};

/** Small live readout of the selected element at the simulation playhead. */
function LiveReadout({ kind, id }: { readonly kind: "node" | "edge"; readonly id: string }) {
  const win = useWorkbenchStore((s) => s.liveWindow);
  if (!win) {
    return (
      <p style={helpStyle} data-testid="inspector-live">
        Live telemetry appears here while a simulation is available.
      </p>
    );
  }
  const mono: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 11, margin: "2px 0", color: "var(--ink-2)" };
  if (kind === "node") {
    const c = win.components[id];
    if (!c) {
      return (
        <p style={helpStyle} data-testid="inspector-live">
          Not simulated: this component is not reachable from the client.
        </p>
      );
    }
    return (
      <div data-testid="inspector-live" aria-label="Live telemetry at the playhead">
        <p style={mono}>
          util {fmtUtil(c.utilization)} · queue {c.queueDepth}/{c.queueCapacity} · {c.down ? "DOWN" : "up"}
        </p>
        <p style={mono}>
          arrivals {c.arrivals} · done {c.completed} · failed {c.failed} · p95 {fmtMs(c.latency.p95Ms)}
        </p>
      </div>
    );
  }
  const e = win.edges[id];
  if (!e) {
    return (
      <p style={helpStyle} data-testid="inspector-live">
        Not simulated: this connection carries no traffic.
      </p>
    );
  }
  return (
    <div data-testid="inspector-live" aria-label="Live telemetry at the playhead">
      <p style={mono}>
        {e.mode} · sent {fmtInt(e.sent)} · ok {fmtInt(e.succeeded)} · failed {fmtInt(e.failed)} · timeouts {fmtInt(e.timeouts)}
      </p>
      <p style={mono}>
        p95 {fmtMs(e.latency.p95Ms)} · {fmtNum(e.throughputPerSec)} /s
      </p>
    </div>
  );
}

function NodeInspector({ node, doc }: { readonly node: WorkbenchNode; readonly doc: ArchitectureDocument }) {
  const updateNode = useWorkbenchStore((s) => s.updateNode);
  const connect = useWorkbenchStore((s) => s.connect);
  const select = useWorkbenchStore((s) => s.select);
  const duplicateNode = useWorkbenchStore((s) => s.duplicateNode);
  const removeSelection = useWorkbenchStore((s) => s.removeSelection);
  const setNodeRouting = useWorkbenchStore((s) => s.setNodeRouting);
  const entry = getComponentEntry(node.kind);
  const defaultRouting = defaultRoutingFor(node.kind);
  const routedEdges = doc.edges.filter((e) => {
    if (e.source !== node.id) return false;
    const target = doc.nodes.find((n) => n.id === e.target);
    if (!target) return false;
    const mode = edgeModeFor(node.kind, target.kind);
    return mode === "sync" || mode === "publish";
  }).length;

  const [labelDraft, setLabelDraft] = useState(node.label);
  useEffect(() => setLabelDraft(node.label), [node.label, node.id]);
  const [target, setTarget] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [depth, setDepth] = useState<LearningDepth>("developer");
  const [showLearnMore, setShowLearnMore] = useState(false);
  useEffect(() => {
    setTarget("");
    setConnectError(null);
  }, [node.id]);

  const deepInfo = useMemo(
    () => resolveDeepComponentExplanation({ primitiveType: node.kind, componentId: node.id }),
    [node.kind, node.id]
  );
  const nodeDecisions = useMemo(() => getDecisionsForComponent(deepInfo.id), [deepInfo.id]);

  const others = doc.nodes.filter((n) => n.id !== node.id);
  const nodeLabel = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
  const outgoing = doc.edges.filter((e) => e.source === node.id);
  const incoming = doc.edges.filter((e) => e.target === node.id);

  const commitLabel = () => {
    const trimmed = labelDraft.trim();
    if (trimmed === "" || trimmed === node.label) {
      setLabelDraft(node.label);
      return;
    }
    updateNode(node.id, { label: trimmed });
  };

  const edgeRow = (edge: WorkbenchEdge, peerId: string, arrow: string) => (
    <li key={edge.id}>
      <button
        type="button"
        data-testid={`inspector-edge-link-${edge.id}`}
        style={{ ...buttonStyle, width: "100%", textAlign: "left", marginBottom: 3 }}
        onClick={() => select({ type: "edge", id: edge.id })}
      >
        {arrow} {nodeLabel(peerId)}{" "}
        <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-3)" }}>{edge.latencyMs} ms</span>
      </button>
    </li>
  );

  return (
    <>
      <section style={sectionStyle}>
        <h2 style={headingStyle}>{entry.label}</h2>
        <p style={{ ...helpStyle, marginTop: 0 }}>
          <span style={{ textTransform: "uppercase", letterSpacing: "0.08em" }}>{CATEGORY_LABELS[entry.category]}</span>
          {" · "}
          {entry.summary}
        </p>
        <label style={{ ...labelStyle, marginTop: 10 }}>
          Label
          <input
            data-testid="inspector-label"
            style={{ ...inputStyle, marginTop: 4, fontFamily: "inherit" }}
            maxLength={60}
            value={labelDraft}
            onChange={(event) => setLabelDraft(event.target.value)}
            onBlur={commitLabel}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitLabel();
            }}
          />
        </label>
      </section>

      {entry.fields.length > 0 ? (
        <section style={sectionStyle}>
          <h2 style={headingStyle}>Configuration</h2>
          {entry.fields.map((field: ConfigFieldSpec) => (
            <NumberField
              key={`${node.id}-${field.key}`}
              testId={`inspector-field-${field.key}`}
              label={field.label}
              unit={field.unit}
              min={field.min}
              max={field.max}
              step={field.step}
              help={field.help}
              value={resolveConfigValue(node.kind, node.config, field.key) ?? field.defaultValue}
              onCommit={(value) => updateNode(node.id, { config: { [field.key]: value } })}
            />
          ))}
        </section>
      ) : null}

      {routedEdges > 0 ? (
        <section style={sectionStyle}>
          <h2 style={headingStyle}>Routing</h2>
          <label style={labelStyle} htmlFor="inspector-routing">
            Downstream policy
          </label>
          <select
            id="inspector-routing"
            data-testid="inspector-routing"
            style={{ ...inputStyle, fontFamily: "inherit" }}
            value={node.routing ?? ""}
            onChange={(event) => {
              const value = event.target.value;
              setNodeRouting(node.id, (WORKBENCH_ROUTING_POLICIES as readonly string[]).includes(value) ? (value as WorkbenchRoutingPolicy) : undefined);
            }}
          >
            <option value="">default ({defaultRouting})</option>
            {WORKBENCH_ROUTING_POLICIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <p style={helpStyle}>{ROUTING_HELP[node.routing ?? defaultRouting]}</p>
        </section>
      ) : null}

      <section style={sectionStyle}>
        <h2 style={headingStyle}>Live telemetry</h2>
        <LiveReadout kind="node" id={node.id} />
      </section>

      {entry.modelingNote ? (
        <section style={sectionStyle}>
          <h2 style={headingStyle}>Modeling note</h2>
          <p style={{ ...helpStyle, fontStyle: "italic" }}>{entry.modelingNote}</p>
        </section>
      ) : null}

      <section style={sectionStyle} data-testid="wb-inspector-explanation">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <h2 style={{ ...headingStyle, margin: 0 }}>Architecture guide</h2>
          <button
            type="button"
            data-testid="wb-inspector-guide-toggle"
            aria-expanded={showLearnMore}
            style={{ ...buttonStyle, padding: "2px 7px", fontSize: 11 }}
            onClick={() => setShowLearnMore((v) => !v)}
          >
            {showLearnMore ? "Hide" : "Explain"}
          </button>
        </div>
        {showLearnMore && (
          <div style={{ marginTop: 8 }}>
            <div role="group" aria-label="Explanation depth" style={{ display: "flex", gap: 4, marginBottom: 8 }}>
              {(["beginner", "developer", "architect"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  data-testid={`wb-depth-${lvl}`}
                  aria-pressed={depth === lvl}
                  onClick={() => setDepth(lvl)}
                  style={{
                    ...buttonStyle,
                    padding: "2px 6px",
                    fontSize: 11,
                    background: depth === lvl ? "var(--ink)" : "var(--paper)",
                    color: depth === lvl ? "var(--paper)" : "var(--ink-2)",
                  }}
                >
                  {LEARNING_DEPTH_LABELS[lvl].label}
                </button>
              ))}
            </div>
            <p style={{ margin: "0 0 6px", fontSize: 12, lineHeight: 1.45, color: "var(--ink)" }}>
              {depth === "beginner"
                ? deepInfo.depths.beginner.summary
                : depth === "developer"
                  ? deepInfo.depths.developer.internalProcessing
                  : deepInfo.depths.architect.designRationale}
            </p>
            {depth === "beginner" && (
              <p style={helpStyle}>
                <strong>Analogy:</strong> {deepInfo.depths.beginner.analogy}
              </p>
            )}
            {depth === "developer" && (
              <p style={helpStyle}>
                <strong>When to use:</strong> {deepInfo.whenToUse[0]} · <strong>Avoid when:</strong> {deepInfo.whenToAvoid[0]}
              </p>
            )}
            {depth === "architect" && nodeDecisions[0] && (
              <p style={helpStyle}>
                <strong>Key decision:</strong> {nodeDecisions[0].decision} — {nodeDecisions[0].whenInappropriate}
              </p>
            )}
            <p style={{ ...helpStyle, marginTop: 4 }}>
              <strong>On failure:</strong> {deepInfo.whenItFails}
            </p>
          </div>
        )}
      </section>

      <section style={sectionStyle}>
        <h2 style={headingStyle}>Connect to…</h2>
        <label style={labelStyle} htmlFor="inspector-connect-target">
          Target component
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <select
            id="inspector-connect-target"
            data-testid="inspector-connect-target"
            style={{ ...inputStyle, fontFamily: "inherit", flex: 1 }}
            value={target}
            onChange={(event) => {
              setTarget(event.target.value);
              setConnectError(null);
            }}
          >
            <option value="">Select…</option>
            {others.map((other) => (
              <option key={other.id} value={other.id}>
                {other.label} ({other.kind})
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="inspector-connect-button"
            style={buttonStyle}
            disabled={target === ""}
            onClick={() => {
              const result = connect(node.id, target);
              if (result.ok) {
                setConnectError(null);
                setTarget("");
              } else {
                setConnectError(result.reason);
              }
            }}
          >
            Connect
          </button>
        </div>
        {connectError ? (
          <p role="alert" data-testid="inspector-connect-error" style={{ ...helpStyle, color: "var(--flow-critical)" }}>
            {connectError}
          </p>
        ) : null}
        {outgoing.length + incoming.length > 0 ? (
          <div style={{ marginTop: 10 }}>
            <span style={labelStyle}>Connections</span>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {outgoing.map((edge) => edgeRow(edge, edge.target, "→"))}
              {incoming.map((edge) => edgeRow(edge, edge.source, "←"))}
            </ul>
          </div>
        ) : null}
      </section>

      <section style={{ ...sectionStyle, display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button type="button" data-testid="inspector-duplicate" style={buttonStyle} onClick={() => duplicateNode(node.id)}>
          Duplicate
        </button>
        <button
          type="button"
          data-testid="inspector-delete"
          style={{ ...buttonStyle, borderColor: "var(--flow-critical)", color: "var(--flow-critical)" }}
          onClick={() => removeSelection()}
        >
          Delete (undo with Ctrl+Z)
        </button>
      </section>
    </>
  );
}

function EdgeInspector({ edge, doc }: { readonly edge: WorkbenchEdge; readonly doc: ArchitectureDocument }) {
  const updateEdge = useWorkbenchStore((s) => s.updateEdge);
  const removeSelection = useWorkbenchStore((s) => s.removeSelection);
  const select = useWorkbenchStore((s) => s.select);
  const label = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
  const sourceKind = doc.nodes.find((n) => n.id === edge.source)?.kind;
  const targetKind = doc.nodes.find((n) => n.id === edge.target)?.kind;
  const mode = sourceKind && targetKind ? edgeModeFor(sourceKind, targetKind) : "sync";
  const edgeExplanation = useMemo(
    () =>
      explainConnection({
        id: edge.id,
        sourceLabel: label(edge.source),
        targetLabel: label(edge.target),
        sourceType: sourceKind,
        targetType: targetKind,
        mode,
        condition: edge.condition,
        optional: edge.optional,
        timeoutMs: edge.timeoutMs,
        latencyMs: edge.latencyMs,
      }),
    [edge, sourceKind, targetKind, mode, doc.nodes]
  );
  const callable = mode === "sync" || mode === "publish";
  const [timeoutDraft, setTimeoutDraft] = useState(edge.timeoutMs === undefined ? "" : String(edge.timeoutMs));
  useEffect(() => setTimeoutDraft(edge.timeoutMs === undefined ? "" : String(edge.timeoutMs)), [edge.timeoutMs, edge.id]);
  const commitTimeout = () => {
    const raw = timeoutDraft.trim();
    if (raw === "") {
      if (edge.timeoutMs !== undefined) updateEdge(edge.id, { timeoutMs: null });
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setTimeoutDraft(edge.timeoutMs === undefined ? "" : String(edge.timeoutMs));
      return;
    }
    updateEdge(edge.id, { timeoutMs: parsed });
  };
  return (
    <>
      <section style={sectionStyle}>
        <h2 style={headingStyle}>Connection</h2>
        <p style={{ margin: 0, fontSize: 13 }}>
          <button
            type="button"
            style={{ ...buttonStyle, border: "none", padding: 0, textDecoration: "underline" }}
            onClick={() => select({ type: "node", id: edge.source })}
          >
            {label(edge.source)}
          </button>
          {" → "}
          <button
            type="button"
            style={{ ...buttonStyle, border: "none", padding: 0, textDecoration: "underline" }}
            onClick={() => select({ type: "node", id: edge.target })}
          >
            {label(edge.target)}
          </button>
        </p>
        <p style={helpStyle} data-testid="inspector-edge-mode">
          Mode: <strong>{mode}</strong>
          {mode === "consume" ? " (asynchronous delivery; never blocks the producer)" : null}
          {mode === "replication" ? " (asynchronous write propagation)" : null}
          {mode === "publish" ? " (answered after the append; consumers never block it)" : null}
        </p>
      </section>
      <section style={sectionStyle}>
        <NumberField
          key={edge.id}
          testId="inspector-edge-latency"
          label="Network latency"
          unit="ms"
          min={0.1}
          max={5000}
          step={0.5}
          value={edge.latencyMs}
          help="One-way transit time added to every request crossing this connection."
          onCommit={(value) => updateEdge(edge.id, { latencyMs: value })}
        />
        {callable ? (
          <label style={labelStyle}>
            Call timeout (ms, empty = none)
            <input
              data-testid="inspector-edge-timeout"
              type="number"
              min={10}
              max={60000}
              step={10}
              value={timeoutDraft}
              placeholder="none"
              style={{ ...inputStyle, marginTop: 4 }}
              onChange={(event) => setTimeoutDraft(event.target.value)}
              onBlur={commitTimeout}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitTimeout();
              }}
            />
          </label>
        ) : null}
      </section>
      {mode === "sync" ? (
        <section style={sectionStyle}>
          <h2 style={headingStyle}>Routing behavior</h2>
          <label style={labelStyle} htmlFor="inspector-edge-condition">
            Taken for
          </label>
          <select
            id="inspector-edge-condition"
            data-testid="inspector-edge-condition"
            style={{ ...inputStyle, fontFamily: "inherit", marginBottom: 10 }}
            value={edge.condition ?? "always"}
            onChange={(event) => updateEdge(edge.id, { condition: event.target.value as WorkbenchEdgeCondition })}
          >
            <option value="always">every request</option>
            <option value="read">reads only</option>
            <option value="write">writes only</option>
          </select>
          <NumberField
            key={`${edge.id}-weight`}
            testId="inspector-edge-weight"
            label="Weight"
            min={1}
            max={100}
            step={1}
            value={edge.weight ?? 1}
            help="Share of traffic when the source uses weighted routing."
            onCommit={(value) => updateEdge(edge.id, { weight: value === 1 ? null : value })}
          />
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
            <input
              data-testid="inspector-edge-optional"
              type="checkbox"
              checked={edge.optional === true}
              onChange={(event) => updateEdge(edge.id, { optional: event.target.checked ? true : null })}
            />
            Optional branch (a failure degrades the request instead of failing it)
          </label>
        </section>
      ) : (
        <section style={sectionStyle}>
          <p style={helpStyle}>Conditions, weights and optional branches apply to synchronous calls only.</p>
        </section>
      )}
      <section style={sectionStyle}>
        <h2 style={headingStyle}>Live telemetry</h2>
        <LiveReadout kind="edge" id={edge.id} />
      </section>
      <section style={sectionStyle} data-testid="wb-edge-explanation">
        <h2 style={headingStyle}>Connection guide</h2>
        <p style={{ margin: "0 0 6px", fontSize: 12, lineHeight: 1.45, color: "var(--ink)" }}>
          {edgeExplanation.whyExists}
        </p>
        <p style={helpStyle}><strong>Data:</strong> {edgeExplanation.dataExchanged}</p>
        <p style={helpStyle}><strong>Sync/Async:</strong> {edgeExplanation.syncOrAsync}</p>
        <p style={helpStyle}><strong>Timeouts &amp; Retries:</strong> {edgeExplanation.timeoutAndRetry}</p>
        <p style={helpStyle}><strong>Failure propagation:</strong> {edgeExplanation.failurePropagation}</p>
        <p style={helpStyle}><strong>Security:</strong> {edgeExplanation.securityImplications}</p>
      </section>
      <section style={sectionStyle}>
        <button
          type="button"
          data-testid="inspector-delete"
          style={{ ...buttonStyle, borderColor: "var(--flow-critical)", color: "var(--flow-critical)" }}
          onClick={() => removeSelection()}
        >
          Delete (undo with Ctrl+Z)
        </button>
      </section>
    </>
  );
}

function ValidationSection({ doc }: { readonly doc: ArchitectureDocument }) {
  const select = useWorkbenchStore((s) => s.select);
  const report = useMemo(() => validateArchitecture(doc), [doc]);
  const onIssue = (issue: ValidationIssue) => {
    const nodeId = issue.nodeIds?.[0];
    if (nodeId) select({ type: "node", id: nodeId });
    else if (issue.edgeIds?.[0]) select({ type: "edge", id: issue.edgeIds[0] });
  };
  return (
    <section data-testid="workbench-validation" style={{ ...sectionStyle, borderBottom: "none" }}>
      <h2 style={headingStyle}>Validation</h2>
      <p data-testid="validation-summary" style={{ margin: "0 0 8px", fontFamily: "var(--font-mono)", fontSize: 12 }}>
        {plural(report.errorCount, "error")} · {plural(report.warningCount, "warning")} · {report.infoCount} info
      </p>
      {report.issues.length === 0 ? (
        <p style={helpStyle}>No issues found.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {report.issues.map((issue, index) => {
            const clickable = Boolean(issue.nodeIds?.length || issue.edgeIds?.length);
            return (
              <li key={`${issue.code}-${index}`} style={{ marginBottom: 4 }}>
                <button
                  type="button"
                  data-testid={`validation-issue-${issue.code}`}
                  data-severity={issue.severity}
                  onClick={() => onIssue(issue)}
                  style={{
                    ...buttonStyle,
                    width: "100%",
                    textAlign: "left",
                    borderLeft: `3px solid ${SEVERITY_COLOR[issue.severity]}`,
                    cursor: clickable ? "pointer" : "default",
                    lineHeight: 1.4,
                  }}
                >
                  <span
                    style={{
                      color: SEVERITY_COLOR[issue.severity],
                      fontSize: 10,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      marginRight: 6,
                    }}
                  >
                    {SEVERITY_LABEL[issue.severity]}
                  </span>
                  {issue.message}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function SummaryInspector({ doc }: { readonly doc: ArchitectureDocument }) {
  const setDescription = useWorkbenchStore((s) => s.setDescription);
  const [draft, setDraft] = useState(doc.description);
  useEffect(() => setDraft(doc.description), [doc.description, doc.id]);
  return (
    <section style={sectionStyle}>
      <h2 style={headingStyle}>Architecture</h2>
      <p style={{ margin: "0 0 8px", fontFamily: "var(--font-mono)", fontSize: 12 }}>
        {plural(doc.nodes.length, "component")} · {plural(doc.edges.length, "connection")}
      </p>
      <label style={labelStyle}>
        Description
        <textarea
          data-testid="inspector-description"
          rows={4}
          maxLength={500}
          value={draft}
          style={{ ...inputStyle, marginTop: 4, fontFamily: "inherit", resize: "vertical" }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => setDescription(draft)}
        />
      </label>
      <p style={helpStyle}>Select a component or connection on the canvas to edit it.</p>
    </section>
  );
}

export function InspectorPanel() {
  const doc = useWorkbenchStore((s) => s.document);
  const selection = useWorkbenchStore((s) => s.selection);
  const node = selection?.type === "node" ? doc.nodes.find((n) => n.id === selection.id) : undefined;
  const edge = selection?.type === "edge" ? doc.edges.find((e) => e.id === selection.id) : undefined;

  return (
    <aside
      data-testid="workbench-inspector"
      aria-label="Inspector"
      style={{
        display: "flex",
        flexDirection: "column",
        overflowY: "auto",
        background: "var(--paper)",
        color: "var(--ink)",
        borderLeft: "1px solid var(--rule)",
        fontSize: 13,
      }}
    >
      {node ? (
        <NodeInspector key={node.id} node={node} doc={doc} />
      ) : edge ? (
        <EdgeInspector key={edge.id} edge={edge} doc={doc} />
      ) : (
        <SummaryInspector doc={doc} />
      )}
      <ValidationSection doc={doc} />
    </aside>
  );
}
