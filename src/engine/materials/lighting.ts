import * as THREE from "three";
import type {
  EngineQualityTier,
  IResourceManager,
  ResourceScope,
} from "@/engine/core/engineTypes";

export interface DraftingLightingRig {
  readonly group: THREE.Group;
  readonly keyLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly fillLight: THREE.DirectionalLight;
  setQualityTier(tier: EngineQualityTier): void;
}

const KEY_SHADOW_MAP_SIZE = 1024;
const KEY_SHADOW_BIAS = -0.0005;
const KEY_SHADOW_NORMAL_BIAS = 0.015;
const KEY_SHADOW_RADIUS = 3;

/**
 * Creates the balanced 3-point engineering-atlas lighting rig:
 * - Sky/ground hemisphere fill (`0xffffff` / `0x8d9bb0`, intensity `1.38`)
 * - Soft shadow-casting daylight key light (`0xfffdf8`, intensity `2.15`) at
 *   `(6.5, 11.5, 8.0)` with a tight `[-9, 9]` frustum and normalBias `0.015`
 *   so beveled chamfers, rack fins, and tiered hardware read crisply
 * - Cool rim/counter-fill directional light (`0xdce8f8`, intensity `0.58`) at
 *   `(-6.5, 5.0, -7.0)` to lift shaded edges off `#f8f9fb` paper
 *
 * Soft shadows (`1024x1024`, bias `-0.0005`, radius `3`) are enabled only on
 * `"desktop"` and disabled on `"mobile"`.
 */
export function createDraftingLighting(
  resources: IResourceManager,
  qualityTier: EngineQualityTier = "desktop",
  scope: ResourceScope = "scene"
): DraftingLightingRig {
  const group = new THREE.Group();
  group.name = "DraftingLightingRig";

  const hemiLight = resources.track(
    new THREE.HemisphereLight(0xffffff, 0x8d9bb0, 1.38),
    scope
  );

  const keyLight = resources.track(
    new THREE.DirectionalLight(0xfffdf8, 2.15),
    scope
  );
  keyLight.position.set(6.5, 11.5, 8.0);
  keyLight.shadow.mapSize.set(KEY_SHADOW_MAP_SIZE, KEY_SHADOW_MAP_SIZE);
  keyLight.shadow.bias = KEY_SHADOW_BIAS;
  keyLight.shadow.normalBias = KEY_SHADOW_NORMAL_BIAS;
  keyLight.shadow.radius = KEY_SHADOW_RADIUS;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 34;
  keyLight.shadow.camera.left = -9;
  keyLight.shadow.camera.right = 9;
  keyLight.shadow.camera.top = 9;
  keyLight.shadow.camera.bottom = -9;

  const fillLight = resources.track(
    new THREE.DirectionalLight(0xdce8f8, 0.58),
    scope
  );
  fillLight.position.set(-6.5, 5.0, -7.0);
  fillLight.castShadow = false;

  group.add(
    hemiLight,
    keyLight,
    keyLight.target,
    fillLight,
    fillLight.target
  );

  const setQualityTier = (tier: EngineQualityTier): void => {
    const enableShadows = tier === "desktop";
    keyLight.castShadow = enableShadows;

    if (enableShadows) {
      keyLight.shadow.mapSize.set(KEY_SHADOW_MAP_SIZE, KEY_SHADOW_MAP_SIZE);
      keyLight.shadow.bias = KEY_SHADOW_BIAS;
      keyLight.shadow.normalBias = KEY_SHADOW_NORMAL_BIAS;
      keyLight.shadow.radius = KEY_SHADOW_RADIUS;
    } else if (keyLight.shadow.map) {
      keyLight.shadow.map.dispose();
      keyLight.shadow.map = null;
    }
  };

  setQualityTier(qualityTier);

  return {
    group,
    keyLight,
    hemiLight,
    fillLight,
    setQualityTier,
  };
}
