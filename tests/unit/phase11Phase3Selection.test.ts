import { describe, expect, it } from "vitest";
import {
  buildSchematicLayout,
  getSceneSchematicLayout,
  simulationFrameToSchematic,
} from "@/engine/schematic/schematicAdapter";
import {
  SCHEMATIC_VB_H,
  SCHEMATIC_VB_W,
  computeSchematicCardRects,
  findSchematicCardOverlaps,
  findSchematicEdgeCardCrossings,
} from "@/engine/schematic/schematicGeometry";
import {
  IDENTITY_SCHEMATIC_ID_MAPPING,
  buildSchematicIdMapping,
  connectionToSchematicEdgeId,
  primitiveToSchematicNodeId,
  schematicEdgeIdForSelection,
  schematicEdgeToConnectionId,
  schematicNodeIdForSelection,
  schematicNodeToPrimitiveId,
  selectionFromSchematicEdgeId,
  selectionFromSchematicNodeId,
} from "@/engine/schematic/schematicSelection";
import { validateSchematicFrame } from "@/engine/schematic/schematicTypes";
import {
  DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
  REQUEST_JOURNEY_SIM_CONFIG,
  type SimulationConfig,
} from "@/engine/simulation";
import type { LabInterventionSet } from "@/engine/simulation/labInterventions";
import { selectSceneSimulationFrame } from "@/engine/simulation/simulationRuntime";
import {
  DISTRIBUTED_WEB_PLATFORM_CONNECTIONS,
  DISTRIBUTED_WEB_PLATFORM_PRIMITIVES,
} from "@/engine/scenes/distributedWebPlatformScene";
import {
  REQUEST_JOURNEY_CONNECTIONS,
  REQUEST_JOURNEY_PRIMITIVES,
} from "@/engine/scenes/requestJourneyScene";

/** The inspection catalog is built 1:1 from these scene definitions. */
const SCENES = [
  {
    sceneId: "lesson-request-journey",
    config: REQUEST_JOURNEY_SIM_CONFIG,
    catalog: {
      primitives: REQUEST_JOURNEY_PRIMITIVES,
      connections: REQUEST_JOURNEY_CONNECTIONS,
    },
  },
  {
    sceneId: "demo-distributed-web-platform",
    config: DISTRIBUTED_WEB_PLATFORM_SIM_CONFIG,
    catalog: {
      primitives: DISTRIBUTED_WEB_PLATFORM_PRIMITIVES,
      connections: DISTRIBUTED_WEB_PLATFORM_CONNECTIONS,
    },
  },
] as const satisfies ReadonlyArray<{
  sceneId: string;
  config: SimulationConfig;
  catalog: unknown;
}>;

describe("phase 11 / phase 3 — 2D<->3D selection id mapping", () => {
  for (const { sceneId, config, catalog } of SCENES) {
    describe(sceneId, () => {
      const mapping = buildSchematicIdMapping(catalog);
      const primitiveIds = new Set(catalog.primitives.map((p) => p.id));
      const connectionIds = new Set(catalog.connections.map((c) => c.id));

      it("every simulation node maps to a scene primitive and back", () => {
        for (const node of config.nodes) {
          const primId = schematicNodeToPrimitiveId(mapping, node.id);
          expect(primitiveIds.has(primId)).toBe(true);
          expect(primitiveToSchematicNodeId(mapping, primId)).toBe(node.id);
          const sel = selectionFromSchematicNodeId(mapping, node.id);
          expect(sel).toEqual({ kind: "primitive", id: primId });
          expect(schematicNodeIdForSelection(mapping, sel)).toBe(node.id);
          expect(schematicEdgeIdForSelection(mapping, sel)).toBeNull();
        }
      });

      it("every scene primitive maps to a simulation node and back", () => {
        const simIds = new Set(config.nodes.map((n) => n.id));
        for (const prim of catalog.primitives) {
          const nodeId = primitiveToSchematicNodeId(mapping, prim.id);
          expect(simIds.has(nodeId)).toBe(true);
          expect(schematicNodeToPrimitiveId(mapping, nodeId)).toBe(prim.id);
        }
      });

      it("every simulation connection maps to a scene connection and back", () => {
        for (const conn of config.connections) {
          const sceneConnId = schematicEdgeToConnectionId(mapping, conn.id);
          expect(connectionIds.has(sceneConnId)).toBe(true);
          expect(connectionToSchematicEdgeId(mapping, sceneConnId)).toBe(conn.id);
          const sel = selectionFromSchematicEdgeId(mapping, conn.id);
          expect(sel).toEqual({ kind: "connection", id: sceneConnId });
          expect(schematicEdgeIdForSelection(mapping, sel)).toBe(conn.id);
          expect(schematicNodeIdForSelection(mapping, sel)).toBeNull();
        }
      });

      it("every schematic node opens an inspectable record with live telemetry", () => {
        const layout = getSceneSchematicLayout(sceneId)!;
        const frame = selectSceneSimulationFrame(sceneId, 4_000, "nominal");
        const schematic = simulationFrameToSchematic(frame, layout);
        expect(schematic.nodes).toHaveLength(config.nodes.length);
        for (const node of schematic.nodes) {
          const primId = schematicNodeToPrimitiveId(mapping, node.id);
          const record = catalog.primitives.find((p) => p.id === primId);
          expect(record).toBeTruthy();
          // InspectionPanel reads telemetry via record.simulationNodeId.
          const telemetry = frame.nodes[record!.simulationNodeId ?? record!.id];
          expect(telemetry?.metrics.health).toBe(node.health);
        }
      });
    });
  }

  it("distributed web platform connection ids differ between spaces (mapping is required)", () => {
    const { catalog } = SCENES[1];
    const mapping = buildSchematicIdMapping(catalog);
    expect(schematicEdgeToConnectionId(mapping, "conn-client-dns")).toBe(
      "dwp-client-dns"
    );
    expect(connectionToSchematicEdgeId(mapping, "dwp-client-dns")).toBe(
      "conn-client-dns"
    );
  });

  it("falls back to identity without a catalog and clears on null", () => {
    const m = buildSchematicIdMapping(null);
    expect(m).toBe(IDENTITY_SCHEMATIC_ID_MAPPING);
    expect(selectionFromSchematicNodeId(m, "compute-rack")).toEqual({
      kind: "primitive",
      id: "compute-rack",
    });
    expect(selectionFromSchematicNodeId(m, null)).toBeNull();
    expect(schematicNodeIdForSelection(m, null)).toBeNull();
  });
});

describe("phase 11 / phase 3 — request journey 2D layout", () => {
  for (const { sceneId, config } of SCENES) {
    it(`${sceneId}: all nodes placed, no card overlap, no edge through a card`, () => {
      const layout = getSceneSchematicLayout(sceneId)!;
      expect(layout).toBeTruthy();
      // Existing contract: scene layout == buildSchematicLayout(config).
      expect(buildSchematicLayout(config)).toEqual(layout);
      expect(Object.keys(layout.nodes).sort()).toEqual(
        config.nodes.map((n) => n.id).sort()
      );
      const nodes = Object.entries(layout.nodes).map(([id, n]) => ({
        id,
        x: n.x,
        y: n.y,
      }));
      const rects = computeSchematicCardRects(nodes);
      expect(findSchematicCardOverlaps(rects)).toEqual([]);
      expect(findSchematicEdgeCardCrossings(nodes, layout.connections)).toEqual(
        []
      );
      for (const r of rects) {
        // Readable cards, fully inside the 1000x600 view box.
        expect(r.width).toBeGreaterThanOrEqual(140);
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(SCHEMATIC_VB_W);
        expect(r.y + r.height).toBeLessThanOrEqual(SCHEMATIC_VB_H);
      }
    });
  }

  it("explicit positions still override presets", () => {
    const layout = buildSchematicLayout(REQUEST_JOURNEY_SIM_CONFIG, {
      "client-cluster": { x: 0.25, y: 0.25 },
    });
    expect(layout.nodes["client-cluster"]).toMatchObject({ x: 0.25, y: 0.25 });
  });
});

describe("phase 11 / phase 3 — schematic reflects learner interventions", () => {
  const sceneId = "lesson-request-journey";
  const layout = getSceneSchematicLayout(sceneId)!;
  const target = "database-node";
  const kill: LabInterventionSet = {
    overrides: [],
    chaosEvents: [
      {
        id: "kill-db#1",
        actionType: "KILL_NODE",
        targetId: target,
        startMs: 2_000,
        durationMs: 10_000,
      },
    ],
  };

  it("a KILL_NODE chaos event takes the node offline in the 2D frame", () => {
    const t = 6_000;
    const base = simulationFrameToSchematic(
      selectSceneSimulationFrame(sceneId, t, "nominal"),
      layout
    );
    const killed = simulationFrameToSchematic(
      selectSceneSimulationFrame(sceneId, t, "nominal", kill),
      layout
    );
    expect(() => validateSchematicFrame(killed)).not.toThrow();
    expect(base.nodes.find((n) => n.id === target)?.health).toBe("healthy");
    expect(killed.nodes.find((n) => n.id === target)?.health).not.toBe(
      "healthy"
    );
  });

  it("before the chaos start time the frame is unchanged", () => {
    const t = 1_000;
    const base = simulationFrameToSchematic(
      selectSceneSimulationFrame(sceneId, t, "nominal"),
      layout
    );
    const killed = simulationFrameToSchematic(
      selectSceneSimulationFrame(sceneId, t, "nominal", kill),
      layout
    );
    expect(killed.nodes.find((n) => n.id === target)?.health).toBe(
      base.nodes.find((n) => n.id === target)?.health
    );
  });
});
