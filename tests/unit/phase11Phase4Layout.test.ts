import { afterEach, describe, expect, it } from "vitest";
import {
  CANVAS_METRICS_STRIP,
  CANVAS_METRICS_STRIP_FOOTPRINT_HEIGHT,
  canvasMetricsReservedRects,
  getMeasuredMetricsStripTop,
  resolveMetricsStripReserve,
  setMeasuredMetricsStripTop,
} from "@/engine/viewport/nodeBadgeLayout";

afterEach(() => setMeasuredMetricsStripTop(null));

describe("metrics strip badge reserve", () => {
  it("keeps the static default when no offset is measured", () => {
    expect(resolveMetricsStripReserve(null)).toBe(CANVAS_METRICS_STRIP.reserve);
    expect(resolveMetricsStripReserve(undefined)).toBe(CANVAS_METRICS_STRIP.reserve);
    expect(resolveMetricsStripReserve(Number.NaN)).toBe(CANVAS_METRICS_STRIP.reserve);
    expect(resolveMetricsStripReserve(-4)).toBe(CANVAS_METRICS_STRIP.reserve);
    expect(canvasMetricsReservedRects(1224)).toEqual([CANVAS_METRICS_STRIP.reserve]);
  });

  it("never shrinks below the default for the default strip top", () => {
    expect(resolveMetricsStripReserve(58).height).toBe(CANVAS_METRICS_STRIP.reserve.height);
    expect(resolveMetricsStripReserve(10).height).toBe(CANVAS_METRICS_STRIP.reserve.height);
  });

  it("grows to follow a strip pushed below a wrapped toolbar", () => {
    const rect = resolveMetricsStripReserve(96.2);
    expect(rect.height).toBe(97 + CANVAS_METRICS_STRIP_FOOTPRINT_HEIGHT);
    expect(rect.x).toBe(0);
    expect(rect.y).toBe(0);
    expect(rect.width).toBe(CANVAS_METRICS_STRIP.reserve.width);
  });

  it("uses the imperatively measured top and is hidden on narrow canvases", () => {
    setMeasuredMetricsStripTop(100);
    expect(getMeasuredMetricsStripTop()).toBe(100);
    expect(canvasMetricsReservedRects(1224)[0]?.height).toBe(
      100 + CANVAS_METRICS_STRIP_FOOTPRINT_HEIGHT
    );
    expect(canvasMetricsReservedRects(CANVAS_METRICS_STRIP.minCanvasWidth - 1)).toEqual([]);
    setMeasuredMetricsStripTop(Number.POSITIVE_INFINITY);
    expect(getMeasuredMetricsStripTop()).toBeNull();
  });
});
