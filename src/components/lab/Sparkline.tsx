import React from "react";
import { sparklinePath } from "./labDeckModel";
import { sparkDomain, thresholdY } from "./telemetryStatus";

export type SparklineTone = "neutral" | "good" | "bad" | "accent";

const TONE_COLOR: Record<SparklineTone, string> = {
  neutral: "var(--ink-2)",
  good: "var(--flow-response)",
  bad: "var(--flow-critical)",
  accent: "var(--flow-sync)",
};

export interface SparklineThresholds {
  readonly warn?: number;
  readonly crit?: number;
}

export interface SparklineProps {
  values: readonly number[];
  width?: number;
  height?: number;
  label: string;
  unit?: string;
  tone?: SparklineTone;
  formatValue?: (v: number) => string;
  /** Optional dashed hairline marks (drawn only when inside the plotted range). */
  thresholds?: SparklineThresholds;
  /** Optional baseline series drawn as a thin muted line on the same scale. */
  baselineValues?: readonly number[];
  /** Replaces the default svg aria-label (e.g. with a status summary). */
  ariaSummary?: string;
  /** Render the trailing latest-value text (default true). */
  showValue?: boolean;
}

export function Sparkline({
  values,
  width = 120,
  height = 28,
  label,
  unit = "",
  tone = "accent",
  formatValue,
  thresholds,
  baselineValues,
  ariaSummary,
  showValue = true,
}: SparklineProps) {
  const finite = values.filter((v) => Number.isFinite(v));
  const baseFinite = (baselineValues ?? []).filter((v) => Number.isFinite(v));
  const last = finite.length > 0 ? finite[finite.length - 1] : undefined;
  const fmt = formatValue ?? ((v: number) => String(Math.round(v * 100) / 100));
  const text = last === undefined ? "—" : `${fmt(last)}${unit ? ` ${unit}` : ""}`;
  const lo = finite.length ? Math.min(...finite) : 0;
  const hi = finite.length ? Math.max(...finite) : 0;
  const aria =
    ariaSummary ??
    (last === undefined
      ? `${label}: no data`
      : `${label}: current ${text}, range ${fmt(lo)} to ${fmt(hi)} over ${finite.length} samples`);
  const plotH = height - 4;
  const hasExtras = Boolean(thresholds) || baseFinite.length > 0;
  const domain = hasExtras
    ? sparkDomain([finite, baseFinite], [thresholds?.warn, thresholds?.crit])
    : undefined;
  const d = sparklinePath(finite, width, plotH, domain);
  const baseD = baseFinite.length > 0 ? sparklinePath(baseFinite, width, plotH, domain) : "";
  const marks: Array<{ key: string; y: number; color: string }> = [];
  if (domain && thresholds) {
    const warnY = thresholds.warn === undefined ? null : thresholdY(thresholds.warn, domain, plotH);
    const critY = thresholds.crit === undefined ? null : thresholdY(thresholds.crit, domain, plotH);
    if (warnY !== null) marks.push({ key: "warn", y: warnY, color: "#fbbf24" });
    if (critY !== null) marks.push({ key: "crit", y: critY, color: "#ff8f9b" });
  }
  return (
    <span className="lab-spark" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <svg
        role="img"
        aria-label={aria}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ flex: "none", overflow: "visible" }}
      >
        <line x1={0} x2={width} y1={height - 1} y2={height - 1} stroke="var(--rule-soft)" strokeWidth={1} />
        <g transform="translate(0 2)">
          {marks.map((m) => (
            <line
              key={m.key}
              data-threshold={m.key}
              x1={0}
              x2={width}
              y1={m.y}
              y2={m.y}
              stroke={m.color}
              strokeWidth={1}
              strokeDasharray="3 2"
              opacity={0.8}
            />
          ))}
          {baseD ? (
            <path
              data-series="baseline"
              d={baseD}
              fill="none"
              stroke="var(--ink-3)"
              strokeWidth={1}
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity={0.7}
            />
          ) : null}
          {d ? (
            <path d={d} fill="none" stroke={TONE_COLOR[tone]} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          ) : null}
        </g>
      </svg>
      {showValue ? (
        <span
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            color: "var(--ink)",
            fontVariantNumeric: "tabular-nums",
            minWidth: "8ch",
            textAlign: "right",
          }}
          data-testid="lab-spark-value"
        >
          {text}
        </span>
      ) : null}
    </span>
  );
}
