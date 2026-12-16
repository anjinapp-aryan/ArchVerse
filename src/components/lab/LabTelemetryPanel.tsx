import React from "react";
import type { LabMetricComparison, LabMetricDef, LabTelemetryPoint } from "@/engine/labs/labTypes";
import { Sparkline, type SparklineTone } from "./Sparkline";

export interface LabTelemetryPanelProps {
  metrics: readonly LabMetricDef[];
  history: readonly LabTelemetryPoint[];
  comparison?: readonly LabMetricComparison[];
}

const VERDICT_COLOR = {
  improved: "var(--flow-response)",
  regressed: "var(--flow-critical)",
  unchanged: "var(--ink-3)",
} as const;

function fmt(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  return String(Math.round(v * (a >= 100 ? 1 : a >= 10 ? 10 : 100)) / (a >= 100 ? 1 : a >= 10 ? 10 : 100));
}

export function LabTelemetryPanel({ metrics, history, comparison }: LabTelemetryPanelProps) {
  const flagged = metrics.some((m) => m.sparkline);
  const shown = flagged ? metrics.filter((m) => m.sparkline) : metrics;
  const cmpById = new Map((comparison ?? []).map((c) => [c.metricId, c]));
  // Every metric is always shown; unflagged ones render as plain values.
  const rows = metrics.filter((m) => !shown.includes(m));
  const render = (m: LabMetricDef, spark: boolean) => {
    const series = history
      .map((p) => p.metrics[m.id])
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const cmp = cmpById.get(m.id);
    const tone: SparklineTone = "accent";
    return (
      <li
        key={m.id}
        data-testid={`lab-metric-${m.id}`}
        style={{ padding: "6px 0", borderBottom: "1px solid var(--rule-soft)", listStyle: "none" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: "var(--ink-2)" }}>
            {m.label} <span style={{ color: "var(--ink-3)" }}>({m.betterWhen} is better)</span>
          </span>
          {spark ? (
            <Sparkline values={series} label={m.label} unit={m.unit} tone={tone} formatValue={fmt} />
          ) : (
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
              {series.length ? `${fmt(series[series.length - 1] as number)} ${m.unit}` : "—"}
            </span>
          )}
        </div>
        {cmp ? (
          <div
            data-testid={`lab-compare-${m.id}`}
            style={{ fontFamily: "var(--font-mono)", fontSize: 11, marginTop: 2, color: VERDICT_COLOR[cmp.verdict] }}
          >
            baseline {fmt(cmp.baseline)} → experiment {fmt(cmp.experiment)} {m.unit} ({cmp.delta > 0 ? "+" : ""}
            {fmt(cmp.delta)}) · {cmp.verdict}
          </div>
        ) : null}
      </li>
    );
  };
  return (
    <section data-testid="lab-telemetry-panel" aria-label="Lab telemetry" style={{ border: "1px solid var(--rule)", background: "var(--paper)", padding: "8px 12px" }}>
      <h3 style={{ margin: 0, fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ink-3)" }}>Telemetry</h3>
      <ul style={{ margin: 0, padding: 0 }}>
        {shown.map((m) => render(m, true))}
        {rows.map((m) => render(m, false))}
      </ul>
    </section>
  );
}
