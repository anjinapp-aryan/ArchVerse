import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { SceneAnnotationAnchor } from "@/engine/core/engineTypes";
import { ResourceManager } from "@/engine/core/resourceManager";
import { SceneManager } from "@/engine/core/sceneManager";
import { CONDUIT_SELECTED_COLOR } from "@/engine/primitives/connectivity";
import { FLOW_SEMANTIC_COLORS } from "@/engine/primitives/flowStyle";
import { REQUEST_JOURNEY_SCENE } from "@/engine/scenes/requestJourneyScene";
import {
  BADGE_DEFAULTS,
  BADGE_ROLE_COLORS,
  badgesOverlap,
  layoutNodeBadges,
  resolveBadgeRole,
} from "@/engine/viewport/nodeBadgeLayout";

function isoCamera(
  position: readonly [number, number, number],
  target: readonly [number, number, number],
  fov = 42,
  aspect = 1224 / 802
): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(fov, aspect, 0.1, 500);
  camera.position.set(...position);
  camera.lookAt(...target);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

describe("layoutNodeBadges on-node pill layout", () => {
  it("returns nothing for empty anchors or invalid viewports", () => {
    const camera = isoCamera([10, 10, 10], [0, 0, 0]);
    const anchors: SceneAnnotationAnchor[] = [
      { id: "a", number: 1, label: "A", worldPosition: [0, 0, 0] },
    ];
    expect(layoutNodeBadges([], camera, 1224, 802)).toEqual([]);
    expect(layoutNodeBadges(anchors, camera, 0, 802)).toEqual([]);
    expect(layoutNodeBadges(anchors, camera, Number.NaN, 802)).toEqual([]);
  });

  it("places a lone badge just above its node with the short label", () => {
    const camera = isoCamera([10, 10, 10], [0, 0, 0]);
    const [badge] = layoutNodeBadges(
      [
        {
          id: "gw",
          number: 1,
          label: "API Gateway & Edge Router",
          shortLabel: "API Gateway",
          category: "Ingress",
          worldPosition: [0, 1, 0],
        },
      ],
      camera,
      1224,
      802
    );
    expect(badge).toBeDefined();
    expect(badge!.badgeLabel).toBe("API Gateway");
    expect(badge!.label).toBe("API Gateway & Edge Router");
    expect(Math.abs(badge!.labelX - badge!.anchorX)).toBeLessThan(1);
    // Badge sits above (smaller y) and close to its anchor — no long leader.
    expect(badge!.labelY).toBeLessThan(badge!.anchorY);
    expect(badge!.anchorY - badge!.labelY).toBeLessThanOrEqual(
      BADGE_DEFAULTS.anchorGap + BADGE_DEFAULTS.badgeHeight
    );
  });

  it("skips anchors behind the camera or far outside the frustum", () => {
    const camera = isoCamera([0, 0, 10], [0, 0, 0]);
    const result = layoutNodeBadges(
      [
        { id: "in", number: 1, label: "In", worldPosition: [0, 0, 0] },
        { id: "behind", number: 2, label: "Behind", worldPosition: [0, 0, 20] },
        { id: "far-side", number: 3, label: "Side", worldPosition: [60, 0, 0] },
      ],
      camera,
      1000,
      700
    );
    expect(result.map((r) => r.id)).toEqual(["in"]);
  });

  it("nudges clustered badges apart so none overlap and all stay in frame", () => {
    const camera = isoCamera([0, 0, 12], [0, 0, 0]);
    const anchors: SceneAnnotationAnchor[] = Array.from({ length: 6 }, (_, i) => ({
      id: `n${i}`,
      number: i + 1,
      label: `Cluster Node ${i + 1}`,
      worldPosition: [0.05 * i, 0.03 * i, 0] as const,
    }));
    const result = layoutNodeBadges(anchors, camera, 1000, 700);
    expect(result).toHaveLength(6);
    for (let i = 0; i < result.length; i++) {
      const a = result[i]!;
      const halfW = (a.badgeWidth ?? 0) / 2;
      expect(a.labelX - halfW).toBeGreaterThanOrEqual(BADGE_DEFAULTS.marginX - 0.5);
      expect(a.labelX + halfW).toBeLessThanOrEqual(1000 - BADGE_DEFAULTS.marginX + 0.5);
      for (let j = i + 1; j < result.length; j++) {
        expect(badgesOverlap(a, result[j]!)).toBe(false);
      }
    }
  });

  it("is deterministic for the same camera and flags active ids", () => {
    const camera = isoCamera([10, 8, 10], [0, 0, 0]);
    const anchors: SceneAnnotationAnchor[] = [
      { id: "a", number: 1, label: "Cache", worldPosition: [0, 1, 0] },
      { id: "b", number: 2, label: "Database", worldPosition: [0.2, 1, 0.1] },
    ];
    const first = layoutNodeBadges(anchors, camera, 1200, 800, {
      activeIds: new Set(["b"]),
    });
    const second = layoutNodeBadges(anchors, camera, 1200, 800, {
      activeIds: new Set(["b"]),
    });
    expect(second).toEqual(first);
    expect(first.find((r) => r.id === "a")?.active).toBe(false);
    expect(first.find((r) => r.id === "b")?.active).toBe(true);
  });

  it("lays out Request Journey badges at its fitted ISO preset without overlaps", () => {
    const resources = new ResourceManager();
    const manager = new SceneManager(resources);
    const instance = manager.loadScene(REQUEST_JOURNEY_SCENE, "desktop");
    const iso = instance.cameraPresets.isometric;
    const camera = isoCamera(iso.position, iso.target, iso.fov ?? 42);
    const result = layoutNodeBadges(instance.annotations, camera, 1224, 802);
    expect(result).toHaveLength(instance.annotations.length);
    for (let i = 0; i < result.length; i++) {
      // Every badge stays close to its node (no margin-pinned leader lines).
      const r = result[i]!;
      expect(Math.hypot(r.labelX - r.anchorX, r.labelY - r.anchorY)).toBeLessThan(140);
      for (let j = i + 1; j < result.length; j++) {
        expect(badgesOverlap(r, result[j]!)).toBe(false);
      }
    }
  });
});

describe("badge roles and conduit selection colour", () => {
  it("maps categories/labels to roles and never uses error red", () => {
    expect(resolveBadgeRole("Cache")).toBe("cache");
    expect(resolveBadgeRole("Storage")).toBe("storage");
    expect(resolveBadgeRole("Messaging")).toBe("messaging");
    expect(resolveBadgeRole("Traffic")).toBe("traffic");
    expect(resolveBadgeRole("Ingress")).toBe("edge");
    expect(resolveBadgeRole("Compute")).toBe("compute");
    expect(resolveBadgeRole(undefined, "Mystery")).toBe("other");
    expect(Object.values(BADGE_ROLE_COLORS)).not.toContain(
      FLOW_SEMANTIC_COLORS.error
    );
  });

  it("selected conduits use request blue, not the error red", () => {
    expect(CONDUIT_SELECTED_COLOR).toBe(FLOW_SEMANTIC_COLORS.request);
    expect(CONDUIT_SELECTED_COLOR).not.toBe(FLOW_SEMANTIC_COLORS.error);
  });
});
