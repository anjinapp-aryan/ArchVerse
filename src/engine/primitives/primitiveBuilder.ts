import * as THREE from "three";
import type { IResourceManager } from "@/engine/core/engineTypes";
import type { InkPaletteColor } from "@/engine/materials/inkMaterials";
import {
  InfraKit,
  applyInfraStatus,
  createInfraDetailMaterial,
  type InfraStatusUniforms,
} from "@/engine/geometry/infrastructureKit";
import {
  COPLANAR_SEPARATION_EPSILON,
  PRIMITIVE_PAD_HEIGHT,
  type PrimitiveAssetCache,
  joinGeometries,
} from "./geometryFactory";
import type {
  PortDefinition,
  PortDirection,
  PrimitiveCategory,
  PrimitiveConfig,
  PrimitiveDefinition,
  PrimitiveDimensions,
  PrimitiveInstance,
  PrimitiveInternalPart,
  PrimitiveMetadata,
  PrimitivePort,
  PrimitiveSimulationBinding,
  XRayConfiguration,
} from "./primitiveTypes";

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const DEFAULT_PORT_RADIUS = 0.055;
const DEFAULT_PORT_LENGTH = 0.07;

export interface OutlinedPartOptions {
  readonly name?: string;
  readonly isShell?: boolean;
  readonly silhouette?: boolean;
  readonly includeEdges?: boolean;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly edgeThresholdDeg?: number;
}

export interface InstancedTransform {
  readonly position: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number];
  readonly scale?: readonly [number, number, number];
}

export interface InstancedPartOptions {
  readonly name?: string;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly edgeThresholdDeg?: number;
  readonly includeEdges?: boolean;
}

export interface DetailPartOptions {
  readonly name?: string;
  /** Draw the kit's merged ink edges (one extra draw call). Default true. */
  readonly edges?: boolean;
  /** Render into the key-light shadow map (an extra shadow-pass draw). Default false. */
  readonly castShadow?: boolean;
}

export interface RegisterPartOptions {
  readonly partId: string;
  readonly label: string;
  readonly role: "casing" | "internal" | "core" | "connector";
  readonly object: THREE.Object3D;
  readonly explodedOffset: readonly [number, number, number];
  readonly stage: number;
}

export interface PrimitiveAssemblyContext {
  readonly config: PrimitiveConfig;
  readonly dimensions: PrimitiveDimensions;
  readonly primaryPalette: InkPaletteColor;
  readonly accentPalette: InkPaletteColor;
  readonly shellMaterial: THREE.MeshToonMaterial;
  readonly assets: PrimitiveAssetCache;
  readonly resources: IResourceManager;
  readonly bodyBaseY: number;
  createOutlinedPart(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    options?: OutlinedPartOptions
  ): THREE.Group;
  createInstancedPart(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    transforms: readonly InstancedTransform[],
    options?: InstancedPartOptions
  ): THREE.Group;
  /**
   * Bakes a recognizable hardware assembly (many small pieces) into ONE
   * vertex-coloured mesh (+ one optional merged ink-edge line set) using the
   * shared infrastructure kit. `cacheKey` must identify the shape: primitives
   * with the same key share one GPU buffer. Status LEDs in the kit follow this
   * primitive's live health/utilization.
   */
  createDetailPart(
    cacheKey: string,
    build: (kit: InfraKit) => void,
    options?: DetailPartOptions
  ): THREE.Group;
  registerPart(options: RegisterPartOptions): THREE.Object3D;
  registerShellMesh(mesh: THREE.Mesh): void;
}

export interface PrimitiveBuildSpec extends PrimitiveDefinition {
  readonly createPorts: (dimensions: PrimitiveDimensions) => readonly PortDefinition[];
  readonly assemble: (ctx: PrimitiveAssemblyContext) => void;
}

function tagObjectTree(
  object: THREE.Object3D,
  primitiveId: string,
  internalPartId?: string,
  partRole?: string
): void {
  object.traverse((node) => {
    if (node.userData.nonPickable) {
      return;
    }
    node.userData.primitiveId = primitiveId;
    if (internalPartId !== undefined) {
      node.userData.internalPartId = internalPartId;
    }
    if (partRole !== undefined) {
      node.userData.partRole = partRole;
    }
  });
}

function toPrimitivePorts(
  primitiveId: string,
  portDefs: readonly PortDefinition[]
): readonly PrimitivePort[] {
  return portDefs.map((def) => ({
    id: def.id,
    parentPrimitiveId: primitiveId,
    portType: def.portType,
    direction: def.direction,
    localPosition: [...def.localPosition] as [number, number, number],
    normal: [...def.normal] as [number, number, number],
    capacity: def.capacity,
    compatibleWith: [...(def.compatibleWith ?? [def.portType])],
    label: def.label,
  }));
}

function resolveDimensions(
  spec: PrimitiveDefinition,
  config: PrimitiveConfig
): PrimitiveDimensions {
  return {
    width: config.dimensions?.width ?? spec.defaultDimensions.width,
    height: config.dimensions?.height ?? spec.defaultDimensions.height,
    depth: config.dimensions?.depth ?? spec.defaultDimensions.depth,
  };
}

function resolveMetadata(
  spec: PrimitiveDefinition,
  config: PrimitiveConfig
): PrimitiveMetadata {
  return {
    architecturalPurpose:
      config.metadata?.architecturalPurpose ??
      spec.defaultMetadata.architecturalPurpose,
    domainTags: [
      ...(config.metadata?.domainTags ?? spec.defaultMetadata.domainTags),
    ],
    scalingNotes:
      config.metadata?.scalingNotes ?? spec.defaultMetadata.scalingNotes,
    internalSummary:
      config.metadata?.internalSummary ?? spec.defaultMetadata.internalSummary,
  };
}

function resolveXrayConfig(
  spec: PrimitiveDefinition,
  config: PrimitiveConfig
): XRayConfiguration {
  return {
    enabledByDefault: spec.xrayConfig.enabledByDefault ?? false,
    shellOpacity:
      config.materialConfig?.shellOpacity ?? spec.xrayConfig.shellOpacity,
    preserveOutlines: spec.xrayConfig.preserveOutlines,
  };
}

export interface BuildPrimitiveOptions {
  readonly omitPortMeshes?: boolean;
  readonly portOverrides?: readonly PortDefinition[];
}

/**
 * Builds a complete, grounded, blueprint-styled `PrimitiveInstance` from a
 * declarative `PrimitiveBuildSpec` and validated `PrimitiveConfig`.
 */
export function buildPrimitiveInstance(
  spec: PrimitiveBuildSpec,
  config: PrimitiveConfig,
  assets: PrimitiveAssetCache,
  resources: IResourceManager,
  options: BuildPrimitiveOptions = {}
): PrimitiveInstance {
  const dimensions = resolveDimensions(spec, config);
  const metadata = resolveMetadata(spec, config);
  const xrayConfig = resolveXrayConfig(spec, config);

  const primaryPalette: InkPaletteColor =
    config.materialConfig?.primaryPalette ??
    spec.defaultMaterial.primaryPalette;
  const accentPalette: InkPaletteColor =
    config.materialConfig?.accentPalette ??
    spec.defaultMaterial.accentPalette ??
    "accentBlue";

  // Dedicated per-primitive shell material clone so X-Ray toggling never leaks
  // across sibling primitives or shared non-shell components.
  const initialOpacity = xrayConfig.enabledByDefault
    ? xrayConfig.shellOpacity
    : 1;
  const shellMaterial = assets.createShellMaterial(
    primaryPalette,
    initialOpacity
  );
  shellMaterial.userData.xrayTargetOpacity = xrayConfig.shellOpacity;

  const root = new THREE.Group();
  root.name = `primitive-${config.type}-${config.id}`;
  root.position.set(config.position[0], config.position[1], config.position[2]);
  root.rotation.set(config.rotation[0], config.rotation[1], config.rotation[2]);
  root.scale.set(config.scale[0], config.scale[1], config.scale[2]);
  root.userData.primitiveId = config.id;
  root.userData.primitiveType = config.type;

  const padWidth = dimensions.width + 0.24;
  const padDepth = dimensions.depth + 0.24;
  const bodyBaseY = PRIMITIVE_PAD_HEIGHT + COPLANAR_SEPARATION_EPSILON;

  // 1. Subtle grounded beveled footprint pad (y in [0, PRIMITIVE_PAD_HEIGHT])
  const padGeo = assets.getBeveledBoxGeometry(
    padWidth,
    PRIMITIVE_PAD_HEIGHT,
    padDepth,
    0.014,
    1
  );
  const padEdges = assets.getEdgesGeometry(padGeo);
  const padGroup = new THREE.Group();
  padGroup.name = "footprint-pad";
  padGroup.position.set(0, PRIMITIVE_PAD_HEIGHT * 0.5, 0);

  const padMesh = new THREE.Mesh(padGeo, assets.getToonMaterial("alloy"));
  padMesh.castShadow = false;
  padMesh.receiveShadow = true;
  padMesh.userData.inkRole = "pad";
  padGroup.add(padMesh);

  const padEdgeLines = new THREE.LineSegments(padEdges, assets.edgeMaterial);
  padEdgeLines.userData.inkRole = "edges";
  padGroup.add(padEdgeLines);

  tagObjectTree(padGroup, config.id);
  root.add(padGroup);

  // 2. Selection outline frame (hidden by default)
  const frameW = padWidth + 0.12;
  const frameH = dimensions.height + 0.08;
  const frameD = padDepth + 0.12;
  const selectionGeo = assets.getBoxGeometry(frameW, frameH, frameD);
  const selectionEdges = assets.getEdgesGeometry(selectionGeo, 15);
  const selectionFrame = new THREE.LineSegments(
    selectionEdges,
    assets.selectionEdgeMaterial
  );
  selectionFrame.name = "selection-frame";
  selectionFrame.position.set(0, frameH * 0.5, 0);
  selectionFrame.visible = false;
  selectionFrame.userData.inkRole = "selection";
  selectionFrame.userData.nonPickable = true;
  root.add(selectionFrame);

  // 3. Simulation health status beacon bar & utilization meter along front edge of footprint pad
  const beaconW = Math.min(dimensions.width * 0.44, 0.72);
  const beaconH = 0.036;
  const beaconD = 0.065;
  const beaconZ = padDepth * 0.5 - beaconD * 0.5 - 0.025;
  const beaconY =
    PRIMITIVE_PAD_HEIGHT + beaconH * 0.5 + COPLANAR_SEPARATION_EPSILON;

  const beaconGeo = assets.getBeveledBoxGeometry(
    beaconW,
    beaconH,
    beaconD,
    0.008,
    1
  );
  const healthIndicatorMesh = new THREE.Mesh(
    beaconGeo,
    assets.getHealthMaterial("healthy")
  );
  healthIndicatorMesh.name = "health-indicator-beacon";
  healthIndicatorMesh.position.set(0, beaconY, beaconZ);
  healthIndicatorMesh.castShadow = false;
  healthIndicatorMesh.receiveShadow = false;
  healthIndicatorMesh.userData.primitiveId = config.id;
  healthIndicatorMesh.userData.inkRole = "health-beacon";
  root.add(healthIndicatorMesh);

  const meterH = 0.014;
  const meterGeo = assets.getBoxGeometry(beaconW * 0.82, meterH, 0.022);
  const utilizationMeterMesh = new THREE.Mesh(
    meterGeo,
    assets.getToonMaterial("ledStandby")
  );
  utilizationMeterMesh.name = "utilization-meter-bar";
  utilizationMeterMesh.position.set(
    0,
    PRIMITIVE_PAD_HEIGHT + beaconH + meterH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2,
    beaconZ
  );
  utilizationMeterMesh.scale.set(0.18, 1, 1);
  utilizationMeterMesh.castShadow = false;
  utilizationMeterMesh.receiveShadow = false;
  utilizationMeterMesh.userData.primitiveId = config.id;
  utilizationMeterMesh.userData.inkRole = "utilization-meter";
  root.add(utilizationMeterMesh);

  // 4. Ports & local port marker nubs
  const portDefs = options.portOverrides ?? spec.createPorts(dimensions);
  const ports = toPrimitivePorts(config.id, portDefs);
  const portById = new Map<string, PrimitivePort>();
  for (const port of ports) {
    portById.set(port.id, port);
  }

  if (!options.omitPortMeshes) {
    const portNubGeo = assets.getChamferedCylinderGeometry(
      DEFAULT_PORT_RADIUS * 0.9,
      DEFAULT_PORT_RADIUS * 1.15,
      DEFAULT_PORT_LENGTH,
      12,
      0.012
    );
    const portNubEdges = assets.getEdgesGeometry(portNubGeo);
    const portGroup = new THREE.Group();
    portGroup.name = "port-markers";

    const normalVec = new THREE.Vector3();
    for (const port of ports) {
      const nub = new THREE.Mesh(
        portNubGeo,
        assets.getPortMaterial(port.direction)
      );
      nub.name = `port-${port.id}`;
      nub.position.set(
        port.localPosition[0],
        port.localPosition[1],
        port.localPosition[2]
      );
      normalVec.set(port.normal[0], port.normal[1], port.normal[2]);
      if (normalVec.lengthSq() > 1e-6) {
        normalVec.normalize();
        nub.quaternion.setFromUnitVectors(UP_AXIS, normalVec);
      }
      nub.castShadow = false;
      nub.receiveShadow = false;
      nub.userData.primitiveId = config.id;
      nub.userData.portId = port.id;
      nub.userData.inkRole = "port";

      const nubLines = new THREE.LineSegments(portNubEdges, assets.edgeMaterial);
      nubLines.userData.inkRole = "edges";
      nub.add(nubLines);
      portGroup.add(nub);
    }
    root.add(portGroup);
  }

  // 5. Assemble primitive body, internal parts, and X-ray shell targets
  const internalParts: PrimitiveInternalPart[] = [];
  const xrayShellMeshes: THREE.Mesh[] = [];

  // Per-primitive detail material (lazily created): one shared shader program,
  // per-primitive status uniforms so LEDs follow this primitive's health.
  let detailMaterial: THREE.MeshToonMaterial | null = null;
  let detailStatus: InfraStatusUniforms | null = null;
  const getDetailMaterial = (): THREE.MeshToonMaterial => {
    if (!detailMaterial) {
      const created = createInfraDetailMaterial(
        assets.materials.createInkMaterial({ color: "#ffffff" })
      );
      detailMaterial = created.material;
      detailStatus = created.uniforms;
    }
    return detailMaterial;
  };

  const ctx: PrimitiveAssemblyContext = {
    config,
    dimensions,
    primaryPalette,
    accentPalette,
    shellMaterial,
    assets,
    resources,
    bodyBaseY,
    createOutlinedPart(geometry, material, options = {}) {
      const group = new THREE.Group();
      if (options.name) {
        group.name = options.name;
      }

      const primaryMesh = new THREE.Mesh(geometry, material);
      primaryMesh.castShadow = options.castShadow ?? !material.transparent;
      primaryMesh.receiveShadow = options.receiveShadow ?? !material.transparent;
      primaryMesh.userData.inkRole = options.isShell ? "shell" : "solid";
      group.add(primaryMesh);

      if (options.isShell) {
        xrayShellMeshes.push(primaryMesh);
      }

      if (options.includeEdges ?? true) {
        const edges = assets.getEdgesGeometry(
          geometry,
          options.edgeThresholdDeg ?? 30
        );
        const edgeLines = new THREE.LineSegments(edges, assets.edgeMaterial);
        edgeLines.userData.inkRole = "edges";
        group.add(edgeLines);
      }

      if (options.silhouette ?? (options.isShell === true || !spec.hasInternalAssembly)) {
        const silhouetteMesh = new THREE.Mesh(geometry, assets.outlineMaterial);
        silhouetteMesh.castShadow = false;
        silhouetteMesh.receiveShadow = false;
        silhouetteMesh.userData.inkRole = "silhouette";
        group.add(silhouetteMesh);
      }

      return group;
    },
    createInstancedPart(geometry, material, transforms, options = {}) {
      const group = new THREE.Group();
      if (options.name) {
        group.name = options.name;
      }

      const count = transforms.length;
      if (count === 0) {
        return group;
      }

      const instanced = resources.track(
        new THREE.InstancedMesh(geometry, material, count),
        "scene"
      );
      instanced.name = options.name
        ? `${options.name}-instanced`
        : "instanced-part";
      instanced.castShadow = options.castShadow ?? !material.transparent;
      instanced.receiveShadow = options.receiveShadow ?? !material.transparent;
      instanced.userData.inkRole = "solid";

      const dummy = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const t = transforms[i];
        if (!t) continue;
        dummy.position.set(t.position[0], t.position[1], t.position[2]);
        if (t.rotation) {
          dummy.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2]);
        } else {
          dummy.rotation.set(0, 0, 0);
        }
        if (t.scale) {
          dummy.scale.set(t.scale[0], t.scale[1], t.scale[2]);
        } else {
          dummy.scale.set(1, 1, 1);
        }
        dummy.updateMatrix();
        instanced.setMatrixAt(i, dummy.matrix);
      }
      instanced.instanceMatrix.needsUpdate = true;
      group.add(instanced);

      if (options.includeEdges ?? true) {
        const baseEdges = assets.getEdgesGeometry(
          geometry,
          options.edgeThresholdDeg ?? 30
        );
        const mergedEdges = assets.createMergedEdgesForInstances(
          baseEdges,
          transforms
        );
        const edgeLines = new THREE.LineSegments(
          mergedEdges,
          assets.edgeMaterial
        );
        edgeLines.userData.inkRole = "edges";
        group.add(edgeLines);
      }

      return group;
    },
    createDetailPart(cacheKey, build, options = {}) {
      const group = new THREE.Group();
      if (options.name) {
        group.name = options.name;
      }
      const built = assets.getInfraDetail(`${spec.type}:${cacheKey}`, () => {
        const kit = new InfraKit(assets);
        build(kit);
        return kit.build(resources, (g) => assets.getEdgesGeometry(g, 30));
      });
      const mesh = new THREE.Mesh(built.geometry, getDetailMaterial());
      mesh.name = options.name ? `${options.name}-detail` : "infra-detail";
      // Detail sits inside/against a shell that already casts the silhouette
      // shadow; skipping the shadow pass saves a draw call per detail part.
      mesh.castShadow = options.castShadow ?? false;
      mesh.receiveShadow = true;
      mesh.userData.inkRole = "solid";
      group.add(mesh);
      if (built.edges && (options.edges ?? true)) {
        const lines = new THREE.LineSegments(built.edges, assets.edgeMaterial);
        lines.userData.inkRole = "edges";
        group.add(lines);
      }
      return group;
    },
    registerPart(options) {
      tagObjectTree(
        options.object,
        config.id,
        options.partId,
        options.role
      );
      root.add(options.object);

      internalParts.push({
        partId: options.partId,
        label: options.label,
        role: options.role,
        object: options.object,
        restPosition: options.object.position.clone(),
        explodedOffset: new THREE.Vector3(
          options.explodedOffset[0],
          options.explodedOffset[1],
          options.explodedOffset[2]
        ),
        stage: options.stage,
      });

      return options.object;
    },
    registerShellMesh(mesh) {
      mesh.userData.primitiveId = config.id;
      mesh.userData.inkRole = "shell";
      xrayShellMeshes.push(mesh);
    },
  };

  spec.assemble(ctx);

  // Ensure every mesh in root carries primitiveId even if added outside registerPart
  tagObjectTree(root, config.id);

  let disposed = false;

  const instance: PrimitiveInstance = {
    id: config.id,
    type: spec.type,
    category: spec.category as PrimitiveCategory,
    displayName: config.displayName,
    config,
    dimensions,
    metadata,
    root,
    ports,
    internalParts,
    xrayShellMeshes,
    hasInternalAssembly: spec.hasInternalAssembly,
    xrayConfig,
    simulationNodeId: config.simulationNodeId,
    getWorldPortPosition(portId, out) {
      const port = portById.get(portId);
      if (!port) {
        return null;
      }
      root.updateMatrixWorld(true);
      const target = out ?? new THREE.Vector3();
      target.set(
        port.localPosition[0],
        port.localPosition[1],
        port.localPosition[2]
      );
      return target.applyMatrix4(root.matrixWorld);
    },
    getWorldPortNormal(portId, out) {
      const port = portById.get(portId);
      if (!port) {
        return null;
      }
      root.updateMatrixWorld(true);
      const target = out ?? new THREE.Vector3();
      target.set(port.normal[0], port.normal[1], port.normal[2]);
      return target.transformDirection(root.matrixWorld).normalize();
    },
    getWorldAnchor(out) {
      root.updateMatrixWorld(true);
      const target = out ?? new THREE.Vector3();
      target.set(0, bodyBaseY + dimensions.height * 0.5, 0);
      return target.applyMatrix4(root.matrixWorld);
    },
    applySimulationBinding(binding: PrimitiveSimulationBinding) {
      if (disposed) {
        return;
      }
      healthIndicatorMesh.material = assets.getHealthMaterial(binding.health);
      if (binding.health === "offline") {
        utilizationMeterMesh.material = assets.getToonMaterial("accentRed");
        utilizationMeterMesh.scale.x = 0.2;
      } else if (binding.activeCount > 0 || binding.utilization > 0.08) {
        utilizationMeterMesh.material = assets.getToonMaterial("ledActive");
        utilizationMeterMesh.scale.x = Math.min(
          1,
          Math.max(0.22, binding.utilization)
        );
      } else {
        utilizationMeterMesh.material = assets.getToonMaterial("ledStandby");
        utilizationMeterMesh.scale.x = 0.18;
      }
      if (detailStatus) {
        applyInfraStatus(
          detailStatus,
          binding.health,
          binding.utilization,
          binding.activeCount > 0 || binding.utilization > 0.08
        );
      }
      root.userData.lastSimulationBinding = binding;
    },
    setSelected(selected: boolean) {
      selectionFrame.visible = selected;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      // Only dispose the per-primitive isolated shellMaterial; shared cached
      // geometries and palette materials remain owned by PrimitiveAssetCache
      // and are torn down cleanly by ResourceManager.disposeScope("scene").
      shellMaterial.dispose();
      (detailMaterial as THREE.Material | null)?.dispose();
      root.removeFromParent();
      root.clear();
    },
  };

  return instance;
}

const PORT_DIRECTIONS: readonly PortDirection[] = [
  "input",
  "output",
  "bidirectional",
];

/**
 * Batches port marker nubs across all `primitives` into at most 3
 * `InstancedMesh` objects (one per `PortDirection`: `"input"`, `"output"`,
 * `"bidirectional"`), tracked cleanly in `"scene"` scope.
 */
export function createInstancedPortMarkers(
  primitives: readonly PrimitiveInstance[],
  assets: PrimitiveAssetCache,
  resources: IResourceManager
): THREE.Group {
  const group = new THREE.Group();
  group.name = "instanced-port-markers";

  const matricesByDirection: Record<PortDirection, THREE.Matrix4[]> = {
    input: [],
    output: [],
    bidirectional: [],
  };

  const worldPos = new THREE.Vector3();
  const worldNormal = new THREE.Vector3();
  const dummy = new THREE.Object3D();

  for (const primitive of primitives) {
    for (const port of primitive.ports) {
      const pos = primitive.getWorldPortPosition(port.id, worldPos);
      const normal = primitive.getWorldPortNormal(port.id, worldNormal);
      if (!pos || !normal) {
        continue;
      }

      dummy.position.copy(pos);
      if (normal.lengthSq() > 1e-6) {
        normal.normalize();
        dummy.quaternion.setFromUnitVectors(UP_AXIS, normal);
      } else {
        dummy.quaternion.identity();
      }
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      matricesByDirection[port.direction].push(dummy.matrix.clone());
    }
  }

  const totalCount =
    matricesByDirection.input.length +
    matricesByDirection.output.length +
    matricesByDirection.bidirectional.length;
  if (totalCount === 0) {
    return group;
  }

  const portNubGeo = assets.getChamferedCylinderGeometry(
    DEFAULT_PORT_RADIUS * 0.9,
    DEFAULT_PORT_RADIUS * 1.15,
    DEFAULT_PORT_LENGTH,
    12,
    0.012
  );

  for (const direction of PORT_DIRECTIONS) {
    const matrices = matricesByDirection[direction];
    if (matrices.length === 0) {
      continue;
    }

    const instanced = resources.track(
      new THREE.InstancedMesh(
        portNubGeo,
        assets.getPortMaterial(direction),
        matrices.length
      ),
      "scene"
    );
    instanced.name = `port-markers-${direction}`;
    instanced.frustumCulled = false;
    instanced.castShadow = false;
    instanced.receiveShadow = false;
    instanced.userData.inkRole = "port";
    instanced.userData.nonPickable = true;

    for (let i = 0; i < matrices.length; i++) {
      instanced.setMatrixAt(i, matrices[i]!);
    }
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingBox();
    instanced.computeBoundingSphere();

    group.add(instanced);
  }

  return group;
}

export interface OpenBayEnclosureOptions {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly postSize?: number;
  readonly plinthHeight?: number;
  readonly topFrameHeight?: number;
  readonly topFrameThickness?: number;
  readonly includeGlassSidePanels?: boolean;
}

/**
 * Builds an open-bay architectural chassis enclosure (beveled plinth, 4 corner
 * stanchions, and hollow rounded top bezel frame) using `ctx.shellMaterial`
 * (`isShell: true`) so internal components remain immediately legible in the
 * default isometric view while preserving full X-Ray support.
 */
export function assembleOpenBayEnclosure(
  ctx: PrimitiveAssemblyContext,
  options: OpenBayEnclosureOptions
): THREE.Group {
  const { assets, shellMaterial, bodyBaseY } = ctx;
  const w = options.width;
  const h = options.height;
  const d = options.depth;
  const postSize = options.postSize ?? 0.11;
  const plinthH = options.plinthHeight ?? 0.11;
  const topH = options.topFrameHeight ?? 0.1;
  const topT = options.topFrameThickness ?? Math.min(0.15, w * 0.16, d * 0.16);
  const postH = Math.max(0.12, h - plinthH - topH - COPLANAR_SEPARATION_EPSILON * 2);

  const group = new THREE.Group();
  group.name = options.name;

  // Batch plinth + 4 stanchions + hollow top frame into one merged shell mesh
  // to preserve open-bay architecture while keeping HLD/LLD draw calls low.
  const plinthGeo = assets.getBeveledBoxGeometry(w, plinthH, d, 0.02, 2);
  const postGeo = assets.getBeveledBoxGeometry(postSize, postH, postSize, 0.014, 1);
  const topFrameGeo = assets.getRoundedFrameGeometry(w, d, topH, topT);
  const px = w * 0.5 - postSize * 0.55;
  const pz = d * 0.5 - postSize * 0.55;
  const postY = bodyBaseY + plinthH + postH * 0.5 + COPLANAR_SEPARATION_EPSILON;
  const topY =
    bodyBaseY + plinthH + postH + topH * 0.5 + COPLANAR_SEPARATION_EPSILON * 2;

  const mergedCageGeo = joinGeometries(
    [
      {
        geometry: plinthGeo,
        position: [0, bodyBaseY + plinthH * 0.5, 0],
      },
      { geometry: postGeo, position: [-px, postY, -pz] },
      { geometry: postGeo, position: [px, postY, -pz] },
      { geometry: postGeo, position: [-px, postY, pz] },
      { geometry: postGeo, position: [px, postY, pz] },
      {
        geometry: topFrameGeo,
        position: [0, topY, 0],
        rotation: [Math.PI * 0.5, 0, 0],
      },
    ],
    ctx.resources,
    { groundToZero: false, layerSeparation: 0 }
  );

  const cagePart = ctx.createOutlinedPart(mergedCageGeo, shellMaterial, {
    name: `${options.name}-cage`,
    isShell: true,
    silhouette: true,
  });
  group.add(cagePart);

  if (options.includeGlassSidePanels) {
    const glassMat = assets.getToonMaterial("panelGlass");
    const sideGlassGeo = assets.getBoxGeometry(0.018, postH * 0.72, d * 0.56);
    const mergedGlassGeo = joinGeometries(
      [
        {
          geometry: sideGlassGeo,
          position: [-(w * 0.5 - postSize * 0.5), postY, 0],
        },
        {
          geometry: sideGlassGeo,
          position: [w * 0.5 - postSize * 0.5, postY, 0],
        },
      ],
      ctx.resources,
      { groundToZero: false, layerSeparation: 0 }
    );
    const glassPane = ctx.createOutlinedPart(mergedGlassGeo, glassMat, {
      name: `${options.name}-glass-panels`,
      includeEdges: false,
      silhouette: false,
      castShadow: false,
      receiveShadow: false,
    });
    group.add(glassPane);
  }

  return group;
}
