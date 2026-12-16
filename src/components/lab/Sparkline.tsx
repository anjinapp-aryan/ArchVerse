import React from "react";
import { sparklinePath } from "./labDeckModel";

export type SparklineTone = "neutral" | "good" | "bad" | "accent";

const TONE_COLOR: Record<SparklineTone, string> = {
  neutral: "var(--ink-2)",
  good: "var(--flow-response)",
  bad: "var(--flow-critical)",
  accent: "var(--flow-sync)",
};

export interface SparklineProps {
  values: readonly number[];
  width?: number;
  height?: number;
  label: string;
  unit?: string;
  tone?: SparklineTone;
  formatValue?: (v: number) => string;
}

export function Sparkline({
  values,
  width = 120,
  height = 28,
  label,
  unit = "",
  tone = "accent",
  formatValue,
}: SparklineProps) {
  const finite = values.filter((v) => Number.isFinite(v));
  const last = finite.length > 0 ? finite[finite.length - 1] : undefined;
  const fmt = formatValue ?? ((v: number) => String(Math.round(v * 100) / 100));
  const text = last === undefined ? "—" : `${fmt(last)}${unit ? ` ${unit}` : ""}`;
  const lo = finite.length ? Math.min(...finite) : 0;
  const hi = finite.length ? Math.max(...finite) : 0;
  const aria =
    last === undefined
      ? `${label}: no data`
      : `${label}: current ${text}, range ${fmt(lo)} to ${fmt(hi)} over ${finite.length} samples`;
  const d = sparklinePath(finite, width, height - 4);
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
        {d ? (
          <g transform="translate(0 2)">
            <path d={d} fill="none" stroke={TONE_COLOR[tone]} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          </g>
        ) : null}
      </svg>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink)" }} data-testid="lab-spark-value">
        {text}
      </span>
    </span>
  );
}
