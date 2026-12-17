"use client";

import { useMemo, useState } from "react";
import {
  compareRuns,
  type ComparisonResult,
  type Finding,
  type MetricComparison,
} from "@/engine/workbench/intelligence";
import { useWorkbenchStore } from "@/state/useWorkbenchStore";
import type { DockData } from "./flowDockTypes";
import { executeSide } from "./flowRuns";
import { focusNode } from "./flowNav";
import { Badge, Heading, Note, ScrollTable, mono } from "./flowUi";
import { VERDICT_COLOR, VERDICT_GLYPH, fmtMs, fmtNum, fmtPct, fmtUtil } from "./flowView";

export function fmtMetric(m: MetricComparison, value: number | null): string {
  if (value === null) return "n/a";
  switch (m.unit) {
    case "%":
      return fmtPct(value);
    case "ms":
      return fmtMs(value);
    case "":
      return fmtUtil(value);
    default:
      return `${fmtNum(value)} ${m.unit}`;
  }
}

function fmtDelta(m: MetricComparison): string {
  if (m.delta === null) return "n/a";
  const sign = m.delta > 0 ? "+" : m.delta < 0 ? "−" : "";
  const abs = Math.abs(m.delta);
  const body = m.unit === "" ? `${fmtNum(abs * 100, 0)} pp` : m.unit === "ms" ? fmtMs(abs) : `${fmtNum(abs)}${m.unit === "%" ? " pp" : ` ${m.unit}`}`;
  const pct = m.deltaPct === null ? "" : ` (${m.deltaPct > 0 ? "+" : m.deltaPct < 0 ? "−" : ""}${fmtNum(Math.abs(m.deltaPct), 0)}%)`;
  return `${sign}${body}${pct}`;
}

export function MetricRow({ m, testId }: { readonly m: MetricComparison; readonly testId: string }) {
  return (
    <tr data-testid={testId} data-verdict={m.verdict}>
      <th scope="row">{m.label}</th>
      <td style={mono}>{fmtMetric(m, m.baseline)}</td>
      <td style={mono}>{fmtMetric(m, m.variant)}</td>
      <td style={mono}>{fmtDelta(m)}</td>
      <td style={{ color: VERDICT_COLOR[m.verdict], whiteSpace: "nowrap" }}>{VERDICT_GLYPH[m.verdict]}</td>
    </tr>
  );
}

function FindingList({
  title,
  findings,
  testId,
  current,
}: {
  readonly title: string;
  readonly findings: readonly Finding[];
  readonly testId: string;
  readonly current: ReadonlySet<string>;
}) {
  return (
    <div data-testid={testId}>
      <p className="wb-micro-label">
        {title} ({findings.length})
      </p>
      {findings.length === 0 ? (
        <p className="wb-note wb-muted">None.</p>
      ) : (
        <ul className="wb-plain-list">
          {findings.map((f) => {
            const target = f.componentIds.find((id) => current.has(id));
            return (
              <li key={f.id}>
                <Badge tone={f.severity === "critical" ? "critical" : f.severity === "warning" ? "warning" : "info"}>{f.severity}</Badge> {f.title}{" "}
                {target ? (
                  <button type="button" className="wb-link" data-testid={`wb-compare-goto-${f.id}`} onClick={() => focusNode(target)}>
                    show component
                  </button>
                ) : (
                  <span className="wb-muted">(component not in the current architecture)</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function CompareTab({ data }: { readonly data: DockData }) {
  const baselineDoc = useWorkbenchStore((s) => s.comparisonBaseline);
  const currentDoc = useWorkbenchStore((s) => s.document);
  const dirty = useWorkbenchStore((s) => s.dirty);
  const setBaseline = useWorkbenchStore((s) => s.setComparisonBaseline);
  const clearBaseline = useWorkbenchStore((s) => s.clearComparisonBaseline);
  const [confirmLoad, setConfirmLoad] = useState(false);

  const baseOutcome = useMemo(
    () => (baselineDoc ? executeSide(baselineDoc, data.workload, data.faults) : null),
    [baselineDoc, data.workload, data.faults]
  );

  const comparison = useMemo<ComparisonResult | null>(() => {
    if (!baseOutcome || !baseOutcome.ok) return null;
    return compareRuns({
      baseline: { graph: baseOutcome.side.graph, run: baseOutcome.side.run, report: baseOutcome.side.report },
      variant: { graph: data.graph, run: data.run, report: data.report },
    });
  }, [baseOutcome, data.graph, data.run, data.report]);

  const currentIds = useMemo(() => new Set(currentDoc.nodes.map((n) => n.id)), [currentDoc]);
  const labelOf = (id: string): string =>
    data.nodeLabels[id] ?? baselineDoc?.nodes.find((n) => n.id === id)?.label ?? id;

  const loadBaseline = () => {
    if (!baselineDoc) return;
    const store = useWorkbenchStore.getState();
    const { isPersisted: wasPersisted, comparisonBaseline, flowWorkload, flowFaults } = store;
    store.loadDocument(baselineDoc, { persisted: wasPersisted });
    // loadDocument resets the comparison setup; keep the baseline, seed/workload and faults so later edits stay a fair comparison.
    const after = useWorkbenchStore.getState();
    if (comparisonBaseline) after.setComparisonBaseline(comparisonBaseline);
    after.setFlowWorkload(flowWorkload, { replace: true });
    after.setFlowFaults(flowFaults);
    useWorkbenchStore.setState({ dirty: true });
    setConfirmLoad(false);
  };

  return (
    <div data-testid="wb-flow-compare">
      <div className="wb-row-actions">
        <button
          type="button"
          className="wb-btn"
          data-testid="wb-compare-set-baseline"
          onClick={() => setBaseline(currentDoc)}
          title="Snapshot the current architecture; then edit it to create the variant"
        >
          {baselineDoc ? "Replace baseline with current" : "Set current as baseline"}
        </button>
        <button type="button" className="wb-btn" data-testid="wb-compare-clear-baseline" disabled={!baselineDoc} onClick={clearBaseline}>
          Clear baseline
        </button>
        <button
          type="button"
          className="wb-btn"
          data-testid="wb-compare-load-baseline"
          disabled={!baselineDoc}
          onClick={() => (dirty && currentDoc.nodes.length > 0 ? setConfirmLoad(true) : loadBaseline())}
        >
          Load baseline into canvas
        </button>
      </div>
      {confirmLoad ? (
        <div className="wb-confirm" role="alertdialog" aria-label="Replace the canvas with the baseline" data-testid="wb-compare-confirm-load">
          <p className="wb-note" style={{ marginTop: 0 }}>
            You have unsaved changes. Loading the baseline replaces the canvas and discards them.
          </p>
          <div className="wb-row-actions">
            <button type="button" className="wb-btn" data-testid="wb-compare-confirm-load-yes" onClick={loadBaseline}>
              Discard changes and load
            </button>
            <button type="button" className="wb-btn" onClick={() => setConfirmLoad(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {!baselineDoc ? (
        <Note testId="wb-compare-empty">
          Compare two architectures on identical load. Click &ldquo;Set current as baseline&rdquo; to snapshot this design, then change the architecture: the edited
          design becomes the variant and both are simulated with the same workload, seed and faults.
        </Note>
      ) : (
        <p className="wb-note" data-testid="wb-compare-baseline-info">
          Baseline: <strong>{baselineDoc.name}</strong> ({baselineDoc.nodes.length} components, {baselineDoc.edges.length} connections). Variant: the current
          architecture ({currentDoc.nodes.length} components).
        </p>
      )}

      {baselineDoc && baseOutcome && !baseOutcome.ok ? (
        <div className="wb-confirm" role="status" data-testid="wb-compare-error">
          The baseline cannot be simulated: {baseOutcome.reasons.join(" ")}
        </div>
      ) : null}

      {comparison ? (
        <>
          <p
            className="wb-note"
            data-testid="wb-compare-fairness"
            data-fair={comparison.fairness.fair ? "true" : "false"}
            style={{ borderLeft: `3px solid ${comparison.fairness.fair ? "var(--flow-response)" : "var(--flow-alert)"}`, paddingLeft: 8 }}
          >
            <strong>{comparison.fairness.fair ? "Fair comparison" : "Not a fair comparison"}</strong>
            {": "}
            {comparison.fairness.fair
              ? `same seed (${data.workload.seed}), same workload, same faults, same engine version.`
              : `${comparison.fairness.notes.join(", ")}.`}
          </p>
          <p className="wb-note" data-testid="wb-compare-headline">
            <strong>Result.</strong> {comparison.headline}{" "}
            <span style={{ color: VERDICT_COLOR[comparison.overall === "mixed" ? "unchanged" : comparison.overall] }}>
              [{comparison.overall === "mixed" ? "mixed result" : VERDICT_GLYPH[comparison.overall]}]
            </span>
          </p>

          <Heading>Architecture metrics</Heading>
          <ScrollTable label="Architecture metrics, baseline versus variant">
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Baseline</th>
                <th scope="col">Variant</th>
                <th scope="col">Change</th>
                <th scope="col">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {comparison.architecture.map((m) => (
                <MetricRow key={m.key} m={m} testId={`wb-compare-row-${m.key}`} />
              ))}
            </tbody>
          </ScrollTable>
          <Note>Changes within the noise tolerance (5% or an absolute floor) are reported as unchanged.</Note>

          <Heading>Components</Heading>
          {comparison.addedComponentIds.length + comparison.removedComponentIds.length > 0 ? (
            <p className="wb-note" data-testid="wb-compare-structure">
              {comparison.addedComponentIds.length > 0 ? (
                <span>Added: {comparison.addedComponentIds.map(labelOf).join(", ")}. </span>
              ) : null}
              {comparison.removedComponentIds.length > 0 ? (
                <span>Removed: {comparison.removedComponentIds.map(labelOf).join(", ")}.</span>
              ) : null}
            </p>
          ) : (
            <Note>Same set of components in both architectures.</Note>
          )}
          {comparison.components.length > 0 ? (
            <ScrollTable label="Component metrics, baseline versus variant">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">Baseline</th>
                  <th scope="col">Variant</th>
                  <th scope="col">Change</th>
                  <th scope="col">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {comparison.components.map((m) => (
                  <MetricRow key={`${m.componentId}-${m.key}`} m={m} testId={`wb-compare-comp-${m.componentId}-${m.key}`} />
                ))}
              </tbody>
            </ScrollTable>
          ) : null}

          <Heading>Findings</Heading>
          <FindingList title="Resolved" findings={comparison.findings.resolved} testId="wb-compare-resolved" current={currentIds} />
          <FindingList title="Introduced" findings={comparison.findings.introduced} testId="wb-compare-introduced" current={currentIds} />
          <FindingList title="Persisting" findings={comparison.findings.persisting} testId="wb-compare-persisting" current={currentIds} />
        </>
      ) : null}
    </div>
  );
}
