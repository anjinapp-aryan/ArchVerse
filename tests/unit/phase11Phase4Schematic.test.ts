import { describe, expect, it } from "vitest";
import {
  SCHEMATIC_COMPACT_MAX_WIDTH,
  SCHEMATIC_MIN_FONT_PX,
  clipToSchematicCardRect,
  computeSchematicPxLayout,
  findPxLayoutOverlaps,
  SCHEMATIC_REGULAR_CARD_TIERS,
  isCompactSchematicWidth,
  schematicBadgeCapacity,
  schematicLabelFontPx,
  schematicEffectiveFontPx,
  schematicFontSize,
  schematicHitPadding,
  schematicMaxChars,
  wrapSchematicLabel,
} from "@/engine/schematic/schematicGeometry";
import {
  getSceneSchematicLayout,
} from "@/engine/schematic/schematicAdapter";

const SCENES = ["demo-server-rack", "demo-distributed-web-platform", "lesson-request-journey"];

const NODES = [
  { id: "a", x: 0, y: 0.5 },
  { id: "b", x: 0.2, y: 0.15 },
  { id: "c", x: 0.2, y: 0.85 },
  { id: "d", x: 0.4, y: 0.5 },
  { id: "e", x: 0.6, y: 0.0 },
  { id: "f", x: 0.6, y: 0.5 },
  { id: "g", x: 0.6, y: 1 },
  { id: "h", x: 0.8, y: 0.25 },
  { id: "i", x: 0.8, y: 0.75 },
  { id: "j", x: 1, y: 0.5 },
];

describe("compact decision", () => {
  it("is compact below the threshold only", () => {
    expect(isCompactSchematicWidth(360)).toBe(true);
    expect(isCompactSchematicWidth(390)).toBe(true);
    expect(isCompactSchematicWidth(SCHEMATIC_COMPACT_MAX_WIDTH - 1)).toBe(true);
    expect(isCompactSchematicWidth(SCHEMATIC_COMPACT_MAX_WIDTH)).toBe(false);
    expect(isCompactSchematicWidth(1024)).toBe(false);
    expect(isCompactSchematicWidth(0)).toBe(false);
  });
});

describe("px layout fits the width (no horizontal scroll)", () => {
  for (const w of [1440, 1024, 768, 390, 360]) {
    it(`width ${w}: all cards inside [0, width], no overlaps`, () => {
      const l = computeSchematicPxLayout(NODES, w, 500);
      expect(l.width).toBe(w);
      for (const c of l.centers.values()) {
        expect(c.x - l.cardW / 2).toBeGreaterThanOrEqual(0);
        expect(c.x + l.cardW / 2).toBeLessThanOrEqual(l.width);
      }
      expect(findPxLayoutOverlaps(l)).toEqual([]);
      expect(l.height).toBeGreaterThanOrEqual(500);
    });
  }

  it("uses compact mode on phones with cards >= 36px hit size", () => {
    const l = computeSchematicPxLayout(NODES, 360, 500);
    expect(l.mode).toBe("compact");
    expect(l.cardH).toBeGreaterThanOrEqual(36);
    expect(l.cardW).toBeGreaterThanOrEqual(36);
    expect(l.height).toBeGreaterThan(500);
  });

  it("keeps regular mode on wide containers", () => {
    expect(computeSchematicPxLayout(NODES, 1440, 700).mode).toBe("regular");
  });

  it("real scene layouts never overflow at phone widths", () => {
    for (const sceneId of SCENES) {
      const layout = getSceneSchematicLayout(sceneId)!;
      const nodes = Object.entries(layout.nodes).map(([id, p]) => ({
        id,
        x: p.x,
        y: p.y,
      }));
      expect(nodes.length).toBeGreaterThan(0);
      for (const w of [360, 390, 768, 1024, 1440]) {
        const l = computeSchematicPxLayout(nodes, w, 480);
        expect(findPxLayoutOverlaps(l)).toEqual([]);
        for (const c of l.centers.values()) {
          expect(c.x - l.cardW / 2).toBeGreaterThanOrEqual(0);
          expect(c.x + l.cardW / 2).toBeLessThanOrEqual(w);
        }
      }
    }
  });

  it("is deterministic", () => {
    const a = computeSchematicPxLayout(NODES, 390, 600);
    const b = computeSchematicPxLayout(NODES, 390, 600);
    expect([...a.centers]).toEqual([...b.centers]);
  });
});

describe("font sizing", () => {
  it("never renders below the floor", () => {
    for (const scale of [0.3, 0.5, 0.77, 1, 1.4]) {
      const fs = schematicFontSize(9, scale);
      expect(schematicEffectiveFontPx(fs, scale)).toBeGreaterThanOrEqual(
        SCHEMATIC_MIN_FONT_PX - 1e-9
      );
    }
    expect(schematicFontSize(13, 1)).toBe(13);
  });
  it("max chars is derived from the mono advance", () => {
    expect(schematicMaxChars(66, 11)).toBe(10);
    expect(schematicMaxChars(1, 11)).toBe(1);
  });
});

describe("hit padding", () => {
  it("pads small cards up to the target and never below base", () => {
    expect(schematicHitPadding(20, 36)).toBe(8);
    expect(schematicHitPadding(64, 36, 3)).toBe(3);
    expect(20 + 2 * schematicHitPadding(20, 36)).toBeGreaterThanOrEqual(36);
  });
});

describe("wrapSchematicLabel", () => {
  it("keeps short labels on one line", () => {
    expect(wrapSchematicLabel("Cache", 10, 2)).toEqual(["Cache"]);
  });
  it("wraps on spaces", () => {
    expect(wrapSchematicLabel("Load Balancer", 8, 2)).toEqual(["Load", "Balancer"]);
  });
  it("ellipsises overflow on the last line", () => {
    const out = wrapSchematicLabel("Very Long Service Name Here", 8, 2);
    expect(out).toHaveLength(2);
    expect(out[1]!.endsWith("…")).toBe(true);
    for (const l of out) expect(l.length).toBeLessThanOrEqual(8);
  });
  it("truncates over-long words with an ellipsis and handles empty input", () => {
    expect(wrapSchematicLabel("Supercalifragilistic", 8, 3)).toEqual(["Superca\u2026"]);
    expect(wrapSchematicLabel("   ", 8, 2)).toEqual([""]);
  });
});

describe("clipToSchematicCardRect", () => {
  it("leaves the card boundary on the dominant axis", () => {
    const p = clipToSchematicCardRect({ x: 0, y: 0 }, { x: 100, y: 0 }, 60, 40, 0);
    expect(p).toEqual({ x: 30, y: 0 });
    const q = clipToSchematicCardRect({ x: 0, y: 0 }, { x: 0, y: 100 }, 60, 40, 0);
    expect(q).toEqual({ x: 0, y: 20 });
    expect(clipToSchematicCardRect({ x: 1, y: 1 }, { x: 1, y: 1 }, 60, 40)).toEqual({ x: 1, y: 1 });
  });
});

describe("fit both dimensions (regular)", () => {
  it("steps card tiers down so every node fits a short box", () => {
    for (const sceneId of SCENES) {
      const layout = getSceneSchematicLayout(sceneId)!;
      const nodes = Object.entries(layout.nodes).map(([id, p]) => ({ id, x: p.x, y: p.y }));
      for (const [w, h] of [[1440, 380], [1024, 370], [768, 400]] as const) {
        const l = computeSchematicPxLayout(nodes, w, h);
        if (l.mode !== "regular") continue;
        expect(l.height).toBe(h);
        expect(findPxLayoutOverlaps(l)).toEqual([]);
        for (const c of l.centers.values()) {
          expect(c.y - l.cardH / 2).toBeGreaterThanOrEqual(0);
          expect(c.y + l.cardH / 2).toBeLessThanOrEqual(l.height);
        }
      }
    }
  });
  it("uses the tallest tier when there is room", () => {
    const l = computeSchematicPxLayout(NODES, 1440, 900);
    expect(l.cardH).toBe(SCHEMATIC_REGULAR_CARD_TIERS[0]);
  });
  it("intrinsic height (0) never clips and is taller than a short box", () => {
    const l = computeSchematicPxLayout(NODES, 390, 0);
    expect(l.mode).toBe("compact");
    expect(l.height).toBeGreaterThan(400);
    for (const c of l.centers.values()) {
      expect(c.y + l.cardH / 2).toBeLessThanOrEqual(l.height);
    }
  });
  it("badge capacity shrinks with card height", () => {
    expect(schematicBadgeCapacity(96)).toBe(3);
    expect(schematicBadgeCapacity(84)).toBe(2);
    expect(schematicBadgeCapacity(72)).toBe(1);
    expect(schematicBadgeCapacity(60)).toBe(0);
  });
});

describe("word-boundary labels", () => {
  it("never splits a word that fits a line", () => {
    for (const label of ["Primary Database", "Database Replicas", "Product Service", "Browser / Client Cluster"]) {
      for (const chars of [7, 8, 9, 10, 14]) {
        const longest = Math.max(...label.split(" ").map((w) => w.length));
        if (longest > chars) continue;
        const out = wrapSchematicLabel(label, chars, 2).join(" ").replace(/\u2026/g, "");
        for (const w of out.split(" ").filter(Boolean)) {
          expect(label.split(" ").some((x) => x.startsWith(w))).toBe(true);
        }
      }
    }
  });
  it("prefers ellipsis on the last line", () => {
    const out = wrapSchematicLabel("Browser / Client Cluster", 9, 2);
    expect(out[0]).toBe("Browser /");
    expect(out[1]!.endsWith("\u2026")).toBe(true);
  });
  it("shrinks font toward the floor so the longest word stays whole", () => {
    expect(schematicLabelFontPx("Database Replicas", 200, 13)).toBe(13);
    expect(schematicLabelFontPx("Database Replicas", 50, 13)).toBe(11);
    expect(schematicLabelFontPx("Database", 60, 13)).toBe(12);
  });
});
