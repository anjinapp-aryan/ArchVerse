import { describe, expect, it } from "vitest";
import {
  COMPACT_MAX_HEIGHT_PX,
  COMPACT_MEDIA_QUERY,
  shouldAutoCompact,
  countModified,
  formatBaseValue,
  formatSeconds,
  isShortViewport,
  resolveCompact,
  summarizeDeck,
  triggerTiming,
  type DeckControl,
} from "@/components/lab/labDeckModel";

const rps: DeckControl = { id: "rps", label: "Rate", unit: "rps", min: 10, max: 500, step: 10, defaultValue: 120 };
const ratio: DeckControl = { id: "hit", label: "Hit", unit: "", min: 0, max: 1, step: 0.05, defaultValue: 0.5 };
const toggle: DeckControl = { id: "t", label: "T", unit: "", min: 0, max: 1, step: 1, defaultValue: 0, kind: "toggle" };

describe("phase 11.4 deck model", () => {
  it("formats baseline values with units", () => {
    expect(formatBaseValue(rps)).toBe("base 120 rps");
    expect(formatBaseValue(ratio)).toBe("base 0.5");
    expect(formatBaseValue(toggle)).toBe("base Off");
  });

  it("formats seconds and separate duration/cooldown", () => {
    expect(formatSeconds(6000)).toBe("6 s");
    expect(formatSeconds(1500)).toBe("1.5 s");
    expect(triggerTiming({ durationMs: 6000, cooldownMs: 8000 })).toEqual({ duration: "6 s", cooldown: "8 s" });
    expect(triggerTiming({ durationMs: 4000 })).toEqual({ duration: "4 s", cooldown: "4 s" });
  });

  it("counts modified controls and summarizes", () => {
    expect(countModified([rps, ratio], { rps: 120, hit: 0.5 })).toBe(0);
    expect(countModified([rps, ratio], { rps: 200 })).toBe(1);
    expect(summarizeDeck(0, 0)).toBe("No changes");
    expect(summarizeDeck(2, 1)).toBe("2 modified · 1 incident");
    expect(summarizeDeck(1, 3)).toBe("1 modified · 3 incidents");
    expect(summarizeDeck(0, 1)).toBe("1 incident");
  });

  it("auto-compacts on short viewports; learner override wins", () => {
    expect(isShortViewport(COMPACT_MAX_HEIGHT_PX)).toBe(true);
    expect(isShortViewport(900)).toBe(false);
    expect(shouldAutoCompact(1440, 820)).toBe(true);
    expect(shouldAutoCompact(1440, 900)).toBe(false);
    expect(shouldAutoCompact(390, 1000)).toBe(true);
    expect(shouldAutoCompact(767, 1000)).toBe(true);
    expect(shouldAutoCompact(768, 1024)).toBe(false);
    expect(COMPACT_MEDIA_QUERY).toContain("max-width: 767px");
    expect(resolveCompact(null, true)).toBe(true);
    expect(resolveCompact(null, false)).toBe(false);
    expect(resolveCompact(false, true)).toBe(false);
    expect(resolveCompact(true, false)).toBe(true);
  });
});
