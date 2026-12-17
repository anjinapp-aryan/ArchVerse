/**
 * Pure telemetry helpers (thresholds, status classification, formatting).
 * No React, DOM or simulation imports so it can be unit tested in node.
 */

export type TelemetryMetricKey = "rps" | "p95" | "errorPct" | "hitPct" | "queueDepth";

export type TelemetryStatus = "ok" | "warn" | "crit";

export interface MetricThreshold {
  /** "above": higher is worse. "below": lower is worse. "none": informational. */
  readonly direction: "above" | "below" | "none";
  readonly warn?: number;
  readonly crit?: number;
}

export const METRIC_THRESHOLDS: Readonly<Record<TelemetryMetricKey, MetricThreshold>> = {
  rps: { direction: "none" },
  p95: { direction: "above", warn: 250, crit: 500 },
  errorPct: { direction: "above", warn: 1, crit: 5 },
  hitPct: { direction: "below", warn: 80, crit: 50 },
  queueDepth: { direction: "above", warn: 8, crit: 16 },
};

/** Status text colours (amber uses #92400e, never --flow-alert, for contrast). */
export const STATUS_TEXT_COLOR: Readonly<Record<TelemetryStatus, string>> = {
  ok: "var(--ink-2)",
  warn: "#92400e",
  crit: "#991b1b",
};

export const STATUS_GLYPH: Readonly<Record<TelemetryStatus, string>> = {
  ok: "ok",
  warn: "▲ warn",
  crit: "▲▲ crit",
};

export function classifyMetric(metric: TelemetryMetricKey, value: number): TelemetryStatus {
  const t = METRIC_THRESHOLDS[metric];
  if (!Number.isFinite(value) || t.direction === "none") return "ok";
  if (t.direction === "above") {
    if (t.crit !== undefined && value >= t.crit) return "crit";
    if (t.warn !== undefined && value >= t.warn) return "warn";
    return "ok";
  }
  if (t.crit !== undefined && value <= t.crit) return "crit";
  if (t.warn !== undefined && value <= t.warn) return "warn";
  return "ok";
}

/** Fixed decimals per metric so value width stays stable. */
const DECIMALS: Readonly<Record<TelemetryMetricKey, number>> = {
  rps: 1,
  p95: 0,
  errorPct: 1,
  hitPct: 1,
  queueDepth: 0,
};

export function formatMetricValue(metric: TelemetryMetricKey, value: number): string {
  if (!Number.isFinite(value)) return "—";
  return value.toFixed(DECIMALS[metric]);
}

export function formatMetricDelta(metric: TelemetryMetricKey, delta: number): string {
  if (!Number.isFinite(delta)) return "—";
  const d = DECIMALS[metric];
  const factor = 10 ** d;
  const rounded = Math.round(delta * factor) / factor;
  const n = Object.is(rounded, -0) ? 0 : rounded;
  return `${n > 0 ? "+" : ""}${n.toFixed(d)}`;
}

/** Warn/crit values that are drawable on a sparkline for the metric. */
export function thresholdMarks(metric: TelemetryMetricKey): { warn?: number; crit?: number } {
  const t = METRIC_THRESHOLDS[metric];
  if (t.direction === "none") return {};
  return { warn: t.warn, crit: t.crit };
}

export interface SparkDomain {
  readonly min: number;
  readonly max: number;
}

/**
 * Shared y-domain for current + baseline series. Threshold values are pulled
 * into the domain only when close to the data (within half the larger of the
 * data span or magnitude), so a far-away threshold never flattens the trace.
 */
export function sparkDomain(
  series: ReadonlyArray<readonly number[]>,
  thresholds: ReadonlyArray<number | undefined> = [],
): SparkDomain {
  const pts = series.flat().filter((v) => Number.isFinite(v));
  if (pts.length === 0) return { min: 0, max: 0 };
  let min = Math.min(...pts);
  let max = Math.max(...pts);
  const reach = Math.max(max - min, Math.abs(max), Math.abs(min)) * 0.5;
  const dataMin = min;
  const dataMax = max;
  for (const t of thresholds) {
    if (t === undefined || !Number.isFinite(t)) continue;
    if (t > dataMax && t - dataMax <= reach) max = Math.max(max, t);
    else if (t < dataMin && dataMin - t <= reach) min = Math.min(min, t);
  }
  return { min, max };
}

/** Y position (0 = top) for a value inside the domain; null when outside it. */
export function thresholdY(value: number, domain: SparkDomain, height: number): number | null {
  if (!Number.isFinite(value) || value < domain.min || value > domain.max) return null;
  const span = domain.max - domain.min;
  if (span === 0) return null;
  return height - ((value - domain.min) / span) * height;
}

export function describeMetricForSr(args: {
  label: string;
  unit: string;
  latest: number | undefined;
  base?: number | undefined;
  status: TelemetryStatus;
  metric: TelemetryMetricKey;
}): string {
  const { label, unit, latest, base, status, metric } = args;
  if (latest === undefined || !Number.isFinite(latest)) return `${label}: no data`;
  const u = unit ? ` ${unit}` : "";
  const parts = [`${label}: now ${formatMetricValue(metric, latest)}${u}`];
  if (base !== undefined && Number.isFinite(base)) {
    parts.push(`baseline ${formatMetricValue(metric, base)}${u}`);
    parts.push(`change ${formatMetricDelta(metric, latest - base)}${u}`);
  }
  parts.push(
    `status ${status === "ok" ? "ok" : status === "warn" ? "warning" : "critical"}`,
  );
  return parts.join(", ");
}
