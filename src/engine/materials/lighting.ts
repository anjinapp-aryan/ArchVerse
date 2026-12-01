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
  setQualityTier(tier: EngineQualityTier): void;
}

const KEY_SHADOW_MAP_SIZE = 1024;
const KEY_SHADOW_BIAS = -0.0005;
const KEY_SHADOW_RADIUS = 3;

/**
 * Creates the balanced technical-drafting lighting rig:
 * - Sky/ground hemisphere fill (`0xffffff` / `0x8a96aa`, intensity `1.45`)
 * - Key directional light (`0xffffff`, intensity `2.05`) at `(6, 11, 8)`
 * - Cool counter-fill directional light (`0xeef2f7`, intensity `0.45`) at `(-5, 4, -6)`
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
    new THREE.HemisphereLight(0xffffff, 0x8a96aa, 1.45),
    scope
  );

  const keyLight = resources.track(
    new THREE.DirectionalLight(0xffffff, 2.05),
    scope
  );
  keyLight.position.set(6, 11, 8);
  keyLight.shadow.mapSize.set(KEY_SHADOW_MAP_SIZE, KEY_SHADOW_MAP_SIZE);
  keyLight.shadow.bias = KEY_SHADOW_BIAS;
  keyLight.shadow.radius = KEY_SHADOW_RADIUS;
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 40;
  keyLight.shadow.camera.left = -10;
  keyLight.shadow.camera.right = 10;
  keyLight.shadow.camera.top = 10;
  keyLight.shadow.camera.bottom = -10;

  const fillLight = resources.track(
    new THREE.DirectionalLight(0xeef2f7, 0.45),
    scope
  );
  fillLight.position.set(-5, 4, -6);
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
    setQualityTier,
  };
}
