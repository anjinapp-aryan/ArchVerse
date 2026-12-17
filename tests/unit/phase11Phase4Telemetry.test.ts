import { describe, expect, it } from "vitest";
import {
  METRIC_THRESHOLDS,
  classifyMetric,
  describeMetricForSr,
  formatMetricDelta,
  formatMetricValue,
  sparkDomain,
  thresholdMarks,
  thresholdY,
} from "@/components/lab/telemetryStatus";

describe("classifyMetric", () => {
  it("classifies upper-bound metrics", () => {
    expect(classifyMetric("p95", 100)).toBe("ok");
    expect(classifyMetric("p95", METRIC_THRESHOLDS.p95.warn as number)).toBe("warn");
    expect(classifyMetric("p95", METRIC_THRESHOLDS.p95.crit as number)).toBe("crit");
    expect(classifyMetric("errorPct", 0)).toBe("ok");
    expect(classifyMetric("errorPct", 2)).toBe("warn");
    expect(classifyMetric("errorPct", 9)).toBe("crit");
    expect(classifyMetric("queueDepth", 3)).toBe("ok");
    expect(classifyMetric("queueDepth", 8)).toBe("warn");
    expect(classifyMetric("queueDepth", 20)).toBe("crit");
  });
  it("classifies cache hit as lower-is-worse", () => {
    expect(classifyMetric("hitPct", 95)).toBe("ok");
    expect(classifyMetric("hitPct", 70)).toBe("warn");
    expect(classifyMetric("hitPct", 40)).toBe("crit");
  });
  it("treats rps and non-finite as ok", () => {
    expect(classifyMetric("rps", 1e9)).toBe("ok");
    expect(classifyMetric("p95", Number.NaN)).toBe("ok");
  });
  it("thresholds are ordered sensibly", () => {
    for (const k of ["p95", "errorPct", "queueDepth"] as const) {
      expect(METRIC_THRESHOLDS[k].crit as number).toBeGreaterThan(METRIC_THRESHOLDS[k].warn as number);
    }
    expect(METRIC_THRESHOLDS.hitPct.crit as number).toBeLessThan(METRIC_THRESHOLDS.hitPct.warn as number);
    expect(thresholdMarks("rps")).toEqual({});
  });
});

describe("formatting", () => {
  it("uses fixed decimals", () => {
    expect(formatMetricValue("rps", 3)).toBe("3.0");
    expect(formatMetricValue("p95", 120.6)).toBe("121");
    expect(formatMetricValue("queueDepth", 4)).toBe("4");
    expect(formatMetricValue("hitPct", Number.NaN)).toBe("—");
  });
  it("signs deltas and normalises negative zero", () => {
    expect(formatMetricDelta("rps", 1.25)).toBe("+1.3");
    expect(formatMetricDelta("p95", -40)).toBe("-40");
    expect(formatMetricDelta("errorPct", -0.01)).toBe("0.0");
  });
});

describe("spark domain and threshold marks", () => {
  it("pulls near thresholds into the domain but not far ones", () => {
    expect(sparkDomain([[0, 10]], [12])).toEqual({ min: 0, max: 12 });
    expect(sparkDomain([[0, 10]], [500])).toEqual({ min: 0, max: 10 });
    expect(sparkDomain([[]], [5])).toEqual({ min: 0, max: 0 });
  });
  it("includes baseline series in the domain", () => {
    expect(sparkDomain([[1, 2], [0, 9]])).toEqual({ min: 0, max: 9 });
  });
  it("maps threshold y or null when outside", () => {
    const d = { min: 0, max: 10 };
    expect(thresholdY(10, d, 20)).toBe(0);
    expect(thresholdY(0, d, 20)).toBe(20);
    expect(thresholdY(50, d, 20)).toBeNull();
    expect(thresholdY(5, { min: 3, max: 3 }, 20)).toBeNull();
  });
});

describe("describeMetricForSr", () => {
  it("summarises latest, base and status in words", () => {
    const s = describeMetricForSr({
      label: "p95 latency", unit: "ms", latest: 600, base: 100, status: "crit", metric: "p95",
    });
    expect(s).toContain("now 600 ms");
    expect(s).toContain("baseline 100 ms");
    expect(s).toContain("change +500 ms");
    expect(s).toContain("status critical");
  });
  it("handles no data and no baseline", () => {
    expect(describeMetricForSr({ label: "X", unit: "", latest: undefined, status: "ok", metric: "rps" })).toBe("X: no data");
    expect(describeMetricForSr({ label: "X", unit: "", latest: 2, status: "ok", metric: "rps" })).toBe("X: now 2.0, status ok");
  });
});
