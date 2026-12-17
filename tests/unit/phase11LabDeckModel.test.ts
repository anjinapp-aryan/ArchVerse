import { describe, expect, it } from "vitest";
import {
  computeTriggerStatus,
  formatControlValue,
  isControlModified,
  sparklinePath,
  type DeckControl,
} from "@/components/lab/labDeckModel";

const trig = { id: "flush", durationMs: 1000, cooldownMs: 3000 };
const inj = [{ id: "flush#1", atMs: 500, durationMs: 1000 }];

describe("computeTriggerStatus", () => {
  it("ready before and with no injections", () => {
    expect(computeTriggerStatus(trig, [], 0).state).toBe("ready");
    expect(computeTriggerStatus(trig, inj, 499).state).toBe("ready");
  });
  it("transitions at exact boundaries", () => {
    const a = computeTriggerStatus(trig, inj, 500);
    expect(a).toMatchObject({ state: "active", remainingMs: 1000, activeCount: 1 });
    expect(computeTriggerStatus(trig, inj, 1499).state).toBe("active");
    const c = computeTriggerStatus(trig, inj, 1500);
    expect(c.state).toBe("cooldown");
    expect(c.remainingMs).toBe(2000);
    expect(computeTriggerStatus(trig, inj, 3499).state).toBe("cooldown");
    expect(computeTriggerStatus(trig, inj, 3500).state).toBe("ready");
  });
  it("cooldown defaults to duration", () => {
    const t = { id: "x", durationMs: 100 };
    const i = [{ id: "x#1", atMs: 0, durationMs: 100 }];
    expect(computeTriggerStatus(t, i, 99).state).toBe("active");
    expect(computeTriggerStatus(t, i, 100).state).toBe("ready");
  });
  it("ignores other triggers and id prefix collisions", () => {
    const i = [{ id: "flush2#1", atMs: 0, durationMs: 1000 }, { id: "other#1", atMs: 0, durationMs: 1000 }];
    expect(computeTriggerStatus(trig, i, 10).state).toBe("ready");
  });
  it("handles multiple injections", () => {
    const i = [
      { id: "flush#1", atMs: 0, durationMs: 1000 },
      { id: "flush#2", atMs: 500, durationMs: 1000 },
    ];
    const s = computeTriggerStatus(trig, i, 700);
    expect(s.activeCount).toBe(2);
    expect(s.remainingMs).toBe(800);
    expect(computeTriggerStatus(trig, i, 1200).activeCount).toBe(1);
  });
  it("reports cooldown progress", () => {
    expect(computeTriggerStatus(trig, inj, 2000).cooldownProgress).toBeCloseTo(0.5);
  });
});

describe("formatControlValue / isControlModified", () => {
  const range: DeckControl = { id: "r", label: "R", unit: "ms", min: 0, max: 10, step: 0.5, defaultValue: 2 };
  it("formats numbers with units", () => {
    expect(formatControlValue(range, 2)).toBe("2 ms");
    expect(formatControlValue(range, 2.5)).toBe("2.5 ms");
    expect(formatControlValue({ ...range, unit: "", step: 1 }, 7)).toBe("7");
  });
  it("formats toggle and select", () => {
    expect(formatControlValue({ ...range, kind: "toggle" }, 1)).toBe("On");
    expect(formatControlValue({ ...range, kind: "toggle" }, 0)).toBe("Off");
    const sel: DeckControl = { ...range, kind: "select", options: [{ value: 1, label: "LRU" }] };
    expect(formatControlValue(sel, 1)).toBe("LRU");
  });
  it("detects modification", () => {
    expect(isControlModified(range, 2)).toBe(false);
    expect(isControlModified(range, 2.5)).toBe(true);
  });
});

describe("sparklinePath", () => {
  it("is deterministic", () => {
    const a = sparklinePath([1, 3, 2], 100, 20);
    expect(a).toBe(sparklinePath([1, 3, 2], 100, 20));
    expect(a).toBe("M0 20L50 0L100 10");
  });
  it("handles empty, single, flat and non-finite", () => {
    expect(sparklinePath([], 10, 10)).toBe("");
    expect(sparklinePath([5], 10, 10)).toBe("M0 5L10 5");
    expect(sparklinePath([4, 4, 4], 10, 10)).toBe("M0 5L5 5L10 5");
    expect(sparklinePath([NaN, 1, 2], 10, 10)).toBe("M0 10L10 0");
  });
  it("respects fixed bounds and clamps", () => {
    expect(sparklinePath([0, 50, 200], 10, 10, { min: 0, max: 100 })).toBe("M0 10L5 5L10 0");
  });
});
