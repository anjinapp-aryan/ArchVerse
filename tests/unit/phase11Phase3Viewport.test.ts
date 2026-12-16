import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { PersistentRenderer } from "@/engine/core/renderer";
import {
  decideRenderLoop,
  isSchematicModeAvailable,
  isViewportModeShortcut,
  resolveEffectiveViewportMode,
  type ShortcutKeyEventLike,
} from "@/engine/viewport/viewportModeState";

function key(
  overrides: Partial<ShortcutKeyEventLike> = {}
): ShortcutKeyEventLike {
  return {
    key: "v",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  };
}

describe("Phase 3 viewport: effective mode", () => {
  it("2D is available only with a schematic layout and no active LLD", () => {
    expect(isSchematicModeAvailable({ hasSchematicLayout: true, lldActive: false })).toBe(true);
    expect(isSchematicModeAvailable({ hasSchematicLayout: false, lldActive: false })).toBe(false);
    expect(isSchematicModeAvailable({ hasSchematicLayout: true, lldActive: true })).toBe(false);
  });

  it("falls back to 3D when 2D is unavailable", () => {
    const ok = { hasSchematicLayout: true, lldActive: false };
    expect(resolveEffectiveViewportMode("2d", ok)).toBe("2d");
    expect(resolveEffectiveViewportMode("3d", ok)).toBe("3d");
    expect(
      resolveEffectiveViewportMode("2d", { hasSchematicLayout: false, lldActive: false })
    ).toBe("3d");
    expect(
      resolveEffectiveViewportMode("2d", { hasSchematicLayout: true, lldActive: true })
    ).toBe("3d");
  });
});

describe("Phase 3 viewport: V shortcut filter", () => {
  it("accepts plain v / V", () => {
    expect(isViewportModeShortcut(key())).toBe(true);
    expect(isViewportModeShortcut(key({ key: "V" }))).toBe(true);
  });

  it("ignores modifiers, repeats, other keys and prevented events", () => {
    expect(isViewportModeShortcut(key({ ctrlKey: true }))).toBe(false);
    expect(isViewportModeShortcut(key({ metaKey: true }))).toBe(false);
    expect(isViewportModeShortcut(key({ altKey: true }))).toBe(false);
    expect(isViewportModeShortcut(key({ shiftKey: true, key: "V" }))).toBe(false);
    expect(isViewportModeShortcut(key({ repeat: true }))).toBe(false);
    expect(isViewportModeShortcut(key({ defaultPrevented: true }))).toBe(false);
    expect(isViewportModeShortcut(key({ key: "b" }))).toBe(false);
  });

  it("ignores editable targets", () => {
    for (const tag of ["INPUT", "textarea", "Select"]) {
      expect(isViewportModeShortcut(key({ targetTagName: tag }))).toBe(false);
    }
    expect(isViewportModeShortcut(key({ targetIsContentEditable: true }))).toBe(false);
    expect(isViewportModeShortcut(key({ targetTagName: "BUTTON" }))).toBe(true);
  });
});

describe("Phase 3 viewport: render loop decision", () => {
  it("3D visible: render loop only", () => {
    expect(decideRenderLoop({ modePaused: false, pageHidden: false }, true)).toEqual({
      renderPaused: false,
      runRenderLoop: true,
      runClockLoop: false,
    });
  });

  it("2D: no render loop; clock loop only while playing", () => {
    expect(decideRenderLoop({ modePaused: true, pageHidden: false }, true)).toEqual({
      renderPaused: true,
      runRenderLoop: false,
      runClockLoop: true,
    });
    expect(
      decideRenderLoop({ modePaused: true, pageHidden: false }, false).runClockLoop
    ).toBe(false);
  });

  it("hidden page: nothing runs", () => {
    for (const modePaused of [true, false]) {
      const d = decideRenderLoop({ modePaused, pageHidden: true }, true);
      expect(d.renderPaused).toBe(true);
      expect(d.runRenderLoop).toBe(false);
      expect(d.runClockLoop).toBe(false);
    }
  });
});

describe("Phase 3 viewport: PersistentRenderer pause + identity (no WebGL)", () => {
  it("assigns a stable id per instance and counts constructions", () => {
    const before = PersistentRenderer.getConstructedCount();
    const a = new PersistentRenderer();
    const b = new PersistentRenderer();
    expect(PersistentRenderer.getConstructedCount()).toBe(before + 2);
    expect(b.rendererId).toBe(a.rendererId + 1);
    expect(a.rendererId).toBe(before + 1);
    // Pausing / resuming never creates or changes identity.
    a.setPaused(true);
    a.setPaused(false);
    expect(a.rendererId).toBe(before + 1);
    expect(PersistentRenderer.getConstructedCount()).toBe(before + 2);
  });

  it("pause/resume is idempotent and never disposes", () => {
    const r = new PersistentRenderer();
    expect(r.isPaused()).toBe(false);
    expect(r.setPaused(true)).toBe(true);
    expect(r.setPaused(true)).toBe(false);
    expect(r.isPaused()).toBe(true);
    expect(r.isDisposed()).toBe(false);
    expect(r.setPaused(false)).toBe(true);
    expect(r.setPaused(false)).toBe(false);
    expect(r.isPaused()).toBe(false);
    expect(r.isDisposed()).toBe(false);
  });

  it("render() without a WebGL context draws nothing (paused or not)", () => {
    const r = new PersistentRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    r.render(scene, camera);
    r.setPaused(true);
    r.render(scene, camera);
    expect(r.getFramesRendered()).toBe(0);
    expect(r.getDomElement()).toBeNull();
  });
});
