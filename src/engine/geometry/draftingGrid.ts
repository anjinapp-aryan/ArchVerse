import * as THREE from "three";
import type {
  EngineQualityTier,
  IResourceManager,
  ResourceScope,
} from "@/engine/core/engineTypes";
import { GRID_LINE_HEX } from "@/engine/materials/inkMaterials";

export interface DraftingEnvironmentOptions {
  readonly qualityTier?: EngineQualityTier;
  readonly scope?: ResourceScope;
  readonly sheetSize?: number;
  readonly minorStep?: number;
  readonly majorStep?: number;
  readonly showGrid?: boolean;
}

export interface DraftingEnvironment {
  readonly root: THREE.Group;
  readonly gridGroup: THREE.Group;
  readonly shadowPlane: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
  readonly registrationMarks: THREE.LineSegments<
    THREE.BufferGeometry,
    THREE.LineBasicMaterial
  >;
  readonly axesTriad: THREE.LineSegments<
    THREE.BufferGeometry,
    THREE.LineBasicMaterial
  >;
  setGridVisible(visible: boolean): void;
}

export type ArchitecturalZoneTier =
  | "edge"
  | "gateway"
  | "compute"
  | "data"
  | "async";

export interface ArchitecturalZonePlateOptions {
  readonly width: number;
  readonly depth: number;
  readonly x?: number;
  readonly z?: number;
  readonly y?: number;
  readonly tier?: ArchitecturalZoneTier;
  readonly label?: string;
  readonly labelPlacement?: "top-left" | "bottom-left";
  readonly fillColor?: string | number;
  readonly fillOpacity?: number;
  readonly borderColor?: string | number;
  readonly borderOpacity?: number;
  readonly dashedBorder?: boolean;
  readonly cornerTicks?: boolean;
  readonly tickLength?: number;
  readonly scope?: ResourceScope;
  readonly name?: string;
}

const DEFAULT_SHEET_SIZE = 16;
const DEFAULT_MINOR_STEP = 1;
const DEFAULT_MAJOR_STEP = 4;
const TRIAD_ORIGIN: readonly [number, number, number] = [-7.2, 0.02, 7.2];
const TRIAD_AXIS_LEN = 0.85;
const ZONE_PLATE_DEFAULT_Y = 0.002;

const ZONE_TIER_PRESETS: Readonly<
  Record<
    ArchitecturalZoneTier,
    {
      readonly fillColor: string;
      readonly fillOpacity: number;
      readonly borderColor: string;
      readonly borderOpacity: number;
      readonly dashed: boolean;
    }
  >
> = {
  edge: {
    fillColor: "#2563eb",
    fillOpacity: 0.035,
    borderColor: "#94a3b8",
    borderOpacity: 0.75,
    dashed: false,
  },
  gateway: {
    fillColor: "#4d8fe0",
    fillOpacity: 0.035,
    borderColor: "#94a3b8",
    borderOpacity: 0.78,
    dashed: false,
  },
  compute: {
    fillColor: "#64748b",
    fillOpacity: 0.03,
    borderColor: "#94a3b8",
    borderOpacity: 0.75,
    dashed: false,
  },
  data: {
    fillColor: "#059669",
    fillOpacity: 0.035,
    borderColor: "#94a3b8",
    borderOpacity: 0.78,
    dashed: false,
  },
  async: {
    fillColor: "#7c3aed",
    fillOpacity: 0.035,
    borderColor: "#94a3b8",
    borderOpacity: 0.82,
    dashed: true,
  },
};

function buildLineSegmentsGeometry(
  positions: readonly number[],
  colors?: readonly number[]
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  if (colors && colors.length > 0) {
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  }
  return geometry;
}

function pushSegment(
  positions: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): void {
  positions.push(ax, ay, az, bx, by, bz);
}

function pushColoredSegment(
  positions: number[],
  colors: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  color: THREE.Color
): void {
  positions.push(ax, ay, az, bx, by, bz);
  colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
}

function createDraftingGridLines(
  sheetSize: number,
  minorStep: number,
  majorStep: number,
  resources: IResourceManager,
  scope: ResourceScope
): THREE.Group {
  const group = new THREE.Group();
  group.name = "drafting-grid-lines";

  const half = sheetSize * 0.5;
  const gridY = 0.001;

  const minorPositions: number[] = [];
  const majorPositions: number[] = [];

  const halfSteps = Math.round(half / minorStep);
  const majorRatio = Math.max(1, Math.round(majorStep / minorStep));

  for (let i = -halfSteps; i <= halfSteps; i++) {
    const coord = i * minorStep;
    const isMajor = Math.abs(i) % majorRatio === 0;
    const target = isMajor ? majorPositions : minorPositions;

    // Line parallel to Z axis (constant X)
    pushSegment(target, coord, gridY, -half, coord, gridY, half);
    // Line parallel to X axis (constant Z)
    pushSegment(target, -half, gridY, coord, half, gridY, coord);
  }

  if (minorPositions.length > 0) {
    const minorGeo = resources.track(
      buildLineSegmentsGeometry(minorPositions),
      scope
    );
    const minorMat = resources.track(
      new THREE.LineBasicMaterial({
        color: 0xcfd6e0,
        transparent: true,
        // ~40% of the original weight so the grid recedes behind the flow.
        opacity: 0.24,
        depthWrite: false,
      }),
      scope
    );
    const minorLines = new THREE.LineSegments(minorGeo, minorMat);
    minorLines.name = "drafting-grid-minor";
    minorLines.renderOrder = -2;
    group.add(minorLines);
  }

  const majorGeo = resources.track(
    buildLineSegmentsGeometry(majorPositions),
    scope
  );
  const majorMat = resources.track(
    new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    }),
    scope
  );
  const majorLines = new THREE.LineSegments(majorGeo, majorMat);
  majorLines.name = "drafting-grid-major";
  majorLines.renderOrder = -1;
  group.add(majorLines);

  return group;
}

function createSheetRegistrationMarks(
  sheetSize: number,
  resources: IResourceManager,
  scope: ResourceScope
): THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> {
  const half = sheetSize * 0.5;
  const tickLen = Math.min(0.65, sheetSize * 0.06);
  const y = 0.004;
  const positions: number[] = [];

  const corners: readonly [number, number, number, number][] = [
    [-half, -half, 1, 1],
    [half, -half, -1, 1],
    [-half, half, 1, -1],
    [half, half, -1, -1],
  ];

  for (const [cx, cz, dirX, dirZ] of corners) {
    // Corner L-bracket legs
    pushSegment(positions, cx, y, cz, cx + dirX * tickLen, y, cz);
    pushSegment(positions, cx, y, cz, cx, y, cz + dirZ * tickLen);
  }

  // Mid-edge sheet datum ticks (centerlines on +/-X and +/-Z sheet edges)
  const datumTick = tickLen * 0.5;
  pushSegment(positions, 0, y, -half, 0, y, -half + datumTick);
  pushSegment(positions, 0, y, half, 0, y, half - datumTick);
  pushSegment(positions, -half, y, 0, -half + datumTick, y, 0);
  pushSegment(positions, half, y, 0, half - datumTick, y, 0);

  const geo = resources.track(buildLineSegmentsGeometry(positions), scope);
  const mat = resources.track(
    new THREE.LineBasicMaterial({
      color: new THREE.Color(GRID_LINE_HEX),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    }),
    scope
  );

  const marks = new THREE.LineSegments(geo, mat);
  marks.name = "sheet-registration-brackets";
  marks.renderOrder = 0;
  return marks;
}

function createCoordinateTriad(
  resources: IResourceManager,
  scope: ResourceScope
): THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> {
  const [ox, oy, oz] = TRIAD_ORIGIN;
  const len = TRIAD_AXIS_LEN;
  const tip = 0.11;
  const glyph = 0.07;

  const positions: number[] = [];
  const colors: number[] = [];

  const xColor = new THREE.Color(0xdc2626);
  const yColor = new THREE.Color(0x059669);
  const zColor = new THREE.Color(0x2563eb);

  // X Axis (+X) + arrowhead + crisp vector "X" glyph
  pushColoredSegment(positions, colors, ox, oy, oz, ox + len, oy, oz, xColor);
  pushColoredSegment(
    positions,
    colors,
    ox + len,
    oy,
    oz,
    ox + len - tip,
    oy,
    oz - tip * 0.55,
    xColor
  );
  pushColoredSegment(
    positions,
    colors,
    ox + len,
    oy,
    oz,
    ox + len - tip,
    oy,
    oz + tip * 0.55,
    xColor
  );
  const gx = ox + len + 0.14;
  pushColoredSegment(
    positions,
    colors,
    gx - glyph,
    oy,
    oz - glyph,
    gx + glyph,
    oy,
    oz + glyph,
    xColor
  );
  pushColoredSegment(
    positions,
    colors,
    gx - glyph,
    oy,
    oz + glyph,
    gx + glyph,
    oy,
    oz - glyph,
    xColor
  );

  // Y Axis (+Y) + arrowhead + crisp vector "Y" glyph
  pushColoredSegment(positions, colors, ox, oy, oz, ox, oy + len, oz, yColor);
  pushColoredSegment(
    positions,
    colors,
    ox,
    oy + len,
    oz,
    ox - tip * 0.5,
    oy + len - tip,
    oz,
    yColor
  );
  pushColoredSegment(
    positions,
    colors,
    ox,
    oy + len,
    oz,
    ox + tip * 0.5,
    oy + len - tip,
    oz,
    yColor
  );
  const gy = oy + len + 0.14;
  pushColoredSegment(
    positions,
    colors,
    ox,
    gy,
    oz,
    ox,
    gy + glyph,
    oz,
    yColor
  );
  pushColoredSegment(
    positions,
    colors,
    ox,
    gy + glyph,
    oz,
    ox - glyph * 0.8,
    gy + glyph * 1.9,
    oz,
    yColor
  );
  pushColoredSegment(
    positions,
    colors,
    ox,
    gy + glyph,
    oz,
    ox + glyph * 0.8,
    gy + glyph * 1.9,
    oz,
    yColor
  );

  // Z Axis (+Z) + arrowhead + crisp vector "Z" glyph
  pushColoredSegment(positions, colors, ox, oy, oz, ox, oy, oz + len, zColor);
  pushColoredSegment(
    positions,
    colors,
    ox,
    oy,
    oz + len,
    ox - tip * 0.55,
    oy,
    oz + len - tip,
    zColor
  );
  pushColoredSegment(
    positions,
    colors,
    ox,
    oy,
    oz + len,
    ox + tip * 0.55,
    oy,
    oz + len - tip,
    zColor
  );
  const gz = oz + len + 0.14;
  pushColoredSegment(
    positions,
    colors,
    ox - glyph,
    oy,
    gz - glyph,
    ox + glyph,
    oy,
    gz - glyph,
    zColor
  );
  pushColoredSegment(
    positions,
    colors,
    ox + glyph,
    oy,
    gz - glyph,
    ox - glyph,
    oy,
    gz + glyph,
    zColor
  );
  pushColoredSegment(
    positions,
    colors,
    ox - glyph,
    oy,
    gz + glyph,
    ox + glyph,
    oy,
    gz + glyph,
    zColor
  );

  const geo = resources.track(
    buildLineSegmentsGeometry(positions, colors),
    scope
  );
  const mat = resources.track(
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
    scope
  );

  const triad = new THREE.LineSegments(geo, mat);
  triad.name = "coordinate-axes-triad";
  triad.renderOrder = 1;
  return triad;
}

/**
 * Builds the drafting-sheet ground environment: subtle shadow catcher,
 * 16x16 major/minor drafting grid, corner L-registration marks, and a
 * compact XYZ reference triad.
 */
export function createDraftingEnvironment(
  resources: IResourceManager,
  options: DraftingEnvironmentOptions = {}
): DraftingEnvironment {
  const qualityTier = options.qualityTier ?? "desktop";
  const scope = options.scope ?? "scene";
  const sheetSize = options.sheetSize ?? DEFAULT_SHEET_SIZE;
  const minorStep = options.minorStep ?? DEFAULT_MINOR_STEP;
  const majorStep = options.majorStep ?? DEFAULT_MAJOR_STEP;
  const showGrid = options.showGrid ?? true;

  const root = new THREE.Group();
  root.name = "drafting-environment";

  // Subtle shadow-catcher plane (disabled/hidden on mobile quality tier)
  const planeGeo = resources.track(
    new THREE.PlaneGeometry(sheetSize, sheetSize),
    scope
  );
  const shadowMat = resources.track(
    new THREE.ShadowMaterial({ opacity: 0.07 }),
    scope
  );
  const shadowPlane = new THREE.Mesh(planeGeo, shadowMat);
  shadowPlane.name = "ground-shadow-catcher";
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.002;
  shadowPlane.receiveShadow = qualityTier !== "mobile";
  shadowPlane.visible = qualityTier !== "mobile";
  root.add(shadowPlane);

  // Isometric drafting grid (1u minor, 4u major)
  const gridGroup = createDraftingGridLines(
    sheetSize,
    minorStep,
    majorStep,
    resources,
    scope
  );
  gridGroup.visible = showGrid;
  root.add(gridGroup);

  // Corner L-brackets & sheet datum ticks
  const registrationMarks = createSheetRegistrationMarks(
    sheetSize,
    resources,
    scope
  );
  root.add(registrationMarks);

  // Compact XYZ reference triad near (-7.2, 0.02, 7.2)
  const axesTriad = createCoordinateTriad(resources, scope);
  root.add(axesTriad);

  return {
    root,
    gridGroup,
    shadowPlane,
    registrationMarks,
    axesTriad,
    setGridVisible(visible: boolean) {
      gridGroup.visible = visible;
    },
  };
}

function createZoneLabelTexture(
  label: string,
  textColor: string,
  resources: IResourceManager,
  scope: ResourceScope
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = textColor;
  const text = label.toUpperCase();
  let fontSize = 32;
  ctx.font = `600 ${fontSize}px "Geist Mono", ui-monospace, Menlo, Consolas, monospace`;
  while (fontSize > 18 && ctx.measureText(text).width > canvas.width - 36) {
    fontSize -= 2;
    ctx.font = `600 ${fontSize}px "Geist Mono", ui-monospace, Menlo, Consolas, monospace`;
  }
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, 16, 48);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return resources.track(texture, scope);
}

/**
 * Builds a subtle paper-tinted architectural tier zone plate grounded at
 * `y = 0.002` (cleanly separated above the `0.001` drafting grid and below
 * `0.004` registration marks) so HLD scenes can demarcate Edge, Gateway,
 * Compute, Data, and Async tiers without z-fighting.
 */
export function createArchitecturalZonePlate(
  resources: IResourceManager,
  options: ArchitecturalZonePlateOptions
): THREE.Group {
  const scope = options.scope ?? "scene";
  const w = Math.max(0.2, options.width);
  const d = Math.max(0.2, options.depth);
  const x = options.x ?? 0;
  const z = options.z ?? 0;
  const y = options.y ?? ZONE_PLATE_DEFAULT_Y;

  const tierStyle = options.tier ? ZONE_TIER_PRESETS[options.tier] : null;
  const fillColor = options.fillColor ?? tierStyle?.fillColor ?? "#e4e9f0";
  const fillOpacity = options.fillOpacity ?? tierStyle?.fillOpacity ?? 0.04;
  const borderColor = options.borderColor ?? tierStyle?.borderColor ?? "#94a3b8";
  const borderOpacity =
    options.borderOpacity ?? tierStyle?.borderOpacity ?? 0.72;
  const dashedBorder = options.dashedBorder ?? tierStyle?.dashed ?? false;
  const cornerTicks = options.cornerTicks ?? true;

  const group = new THREE.Group();
  group.name =
    options.name ??
    `zone-plate-${options.tier ?? "custom"}`;
  group.position.set(x, 0, z);

  // Subtle recessed paper-tinted zone plate fill
  const fillGeo = resources.track(new THREE.PlaneGeometry(w, d), scope);
  const fillMat = resources.track(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(fillColor),
      transparent: true,
      opacity: fillOpacity,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
    scope
  );
  const fillMesh = new THREE.Mesh(fillGeo, fillMat);
  fillMesh.name = "zone-plate-fill";
  fillMesh.rotation.x = -Math.PI / 2;
  fillMesh.position.y = y;
  fillMesh.castShadow = false;
  fillMesh.receiveShadow = false;
  fillMesh.renderOrder = -1;
  group.add(fillMesh);

  // Crisp perimeter border hairline
  const hw = w * 0.5;
  const hd = d * 0.5;
  const borderY = y + 0.0004;
  const borderPositions: number[] = [];
  pushSegment(borderPositions, -hw, borderY, -hd, hw, borderY, -hd);
  pushSegment(borderPositions, hw, borderY, -hd, hw, borderY, hd);
  pushSegment(borderPositions, hw, borderY, hd, -hw, borderY, hd);
  pushSegment(borderPositions, -hw, borderY, hd, -hw, borderY, -hd);

  const borderGeo = resources.track(
    buildLineSegmentsGeometry(borderPositions),
    scope
  );
  const borderMat = dashedBorder
    ? resources.track(
        new THREE.LineDashedMaterial({
          color: new THREE.Color(borderColor),
          transparent: true,
          opacity: borderOpacity,
          dashSize: 0.16,
          gapSize: 0.1,
          depthWrite: false,
        }),
        scope
      )
    : resources.track(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(borderColor),
          transparent: true,
          opacity: borderOpacity,
          depthWrite: false,
        }),
        scope
      );

  const borderLines = new THREE.LineSegments(borderGeo, borderMat);
  if (dashedBorder) {
    borderLines.computeLineDistances();
  }
  borderLines.name = "zone-plate-border";
  borderLines.renderOrder = 0;
  group.add(borderLines);

  // Optional corner L-registration ticks
  if (cornerTicks) {
    const tickLen =
      options.tickLength ?? Math.min(0.28, Math.min(w, d) * 0.18);
    const tickY = y + 0.0008;
    const tickPositions: number[] = [];
    const corners: readonly [number, number, number, number][] = [
      [-hw, -hd, 1, 1],
      [hw, -hd, -1, 1],
      [-hw, hd, 1, -1],
      [hw, hd, -1, -1],
    ];
    for (const [cx, cz, dx, dz] of corners) {
      pushSegment(tickPositions, cx, tickY, cz, cx + dx * tickLen, tickY, cz);
      pushSegment(tickPositions, cx, tickY, cz, cx, tickY, cz + dz * tickLen);
    }

    const tickGeo = resources.track(
      buildLineSegmentsGeometry(tickPositions),
      scope
    );
    const tickMat = resources.track(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(GRID_LINE_HEX),
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      }),
      scope
    );
    const ticks = new THREE.LineSegments(tickGeo, tickMat);
    ticks.name = "zone-plate-ticks";
    ticks.renderOrder = 0;
    group.add(ticks);
  }

  // Optional ground stencil label
  if (options.label) {
    const labelTex = createZoneLabelTexture(
      options.label,
      "#4a5263",
      resources,
      scope
    );
    if (labelTex) {
      const labelW = Math.min(w * 0.88, 3.85);
      const labelH = labelW * (96 / 1024);
      const labelGeo = resources.track(
        new THREE.PlaneGeometry(labelW, labelH),
        scope
      );
      const labelMat = resources.track(
        new THREE.MeshBasicMaterial({
          map: labelTex,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          side: THREE.FrontSide,
        }),
        scope
      );
      const labelMesh = new THREE.Mesh(labelGeo, labelMat);
      labelMesh.name = "zone-plate-label";
      labelMesh.rotation.x = -Math.PI / 2;
      const labelZ =
        options.labelPlacement === "bottom-left"
          ? hd - labelH * 0.5 - 0.1
          : -hd + labelH * 0.5 + 0.08;
      labelMesh.position.set(-hw + labelW * 0.5 + 0.1, y + 0.001, labelZ);
      labelMesh.castShadow = false;
      labelMesh.receiveShadow = false;
      labelMesh.renderOrder = 0;
      group.add(labelMesh);
    }
  }

  return group;
}
