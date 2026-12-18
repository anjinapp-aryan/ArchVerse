import { describe, expect, it } from "vitest";
import { addNode, connect, createEmptyDocument, updateNode } from "@/engine/workbench/graphOps";
import type { ArchitectureDocument, WorkbenchComponentKind } from "@/engine/workbench/workbenchTypes";
import {
  buildChaosEvent,
  buildWorkbenchSimulation,
  compareSummaries,
  evaluateWorkbenchFrame,
  summarizeFrame,
  withOverride,
  type WorkbenchSimulationReady,
} from "@/engine/workbench/simulation";
import { EMPTY_LAB_INTERVENTIONS, type LabInterventionSet } from "@/engine/simulation/labInterventions";

function build(kinds: WorkbenchComponentKind[], seed = 7): { doc: ArchitectureDocument; ids: string[] } {
  let doc = createEmptyDocument({ id: "arch-test", nowIso: "2026-01-01T00:00:00.000Z", seed });
  const ids: string[] = [];
  kinds.forEach((kind, i) => {
    const r = addNode(doc, kind, { x: i * 100, y: 0 });
    doc = r.doc;
    ids.push(r.nodeId as string);
  });
  for (let i = 0; i < ids.length - 1; i++) {
    const r = connect(doc, ids[i] as string, ids[i + 1] as string);
    expect(r.result.ok).toBe(true);
    doc = r.doc;
  }
  return { doc, ids };
}

function ready(doc: ArchitectureDocument): WorkbenchSimulationReady {
  const plan = buildWorkbenchSimulation(doc);
  if (plan.status !== "ready") throw new Error(`blocked: ${plan.reasons.join("; ")}`);
  return plan;
}

const T = 25_000;
const KINDS: WorkbenchComponentKind[] = [
  "ClientCluster",
  "APIGateway",
  "ServiceNode",
  "CacheNode",
  "DatabaseNode",
];

describe("phase 12 workbench simulation", () => {
  it("is deterministic: plans deep-equal and summaries identical", () => {
    const { doc } = build(KINDS);
    const a = ready(doc);
    const b = ready(doc);
    expect(a).toEqual(b);
    const sa = summarizeFrame(evaluateWorkbenchFrame(a, T), a);
    const sb = summarizeFrame(evaluateWorkbenchFrame(b, T), b);
    expect(sa).toEqual(sb);
    expect(sa.throughputRps).toBeGreaterThan(0);
  });

  it("maps the path in request order with entry first as gateway", () => {
    const { doc, ids } = build(KINDS);
    const plan = ready(doc);
    expect(plan.config.nodes.map((n) => n.id)).toEqual(ids.slice(1));
    expect(plan.config.nodes[0]?.role).toBe("gateway");
    expect(plan.coverage.unsimulatedNodeIds).toEqual([]);
  });

  it("higher rps raises load (queue or latency)", () => {
    const { doc, ids } = build(KINDS);
    const plan = ready(doc);
    // Constrain the service so extra traffic must show up as load (the default config has headroom).
    const constrained = withOverride(EMPTY_LAB_INTERVENTIONS, { parameterKey: "workerCount", targetNodeId: ids[2] as string, value: 2 });
    const base = summarizeFrame(evaluateWorkbenchFrame(plan, T, constrained), plan);
    const exp: LabInterventionSet = withOverride(constrained, { parameterKey: "rps", value: 400 });
    const hot = summarizeFrame(evaluateWorkbenchFrame(plan, T, exp), plan);
    expect(hot.throughputRps).toBeGreaterThan(base.throughputRps);
    const stressed = hot.queueDepth > base.queueDepth || hot.p95Ms > base.p95Ms || hot.errorPct > base.errorPct;
    expect(stressed).toBe(true);
  });

  it("reducing service workers under load hurts latency, queueing or errors", () => {
    let { doc, ids } = build(KINDS);
    doc = updateNode(doc, ids[2] as string, { config: { rps: undefined } });
    const plan = ready(doc);
    const heavy = withOverride(EMPTY_LAB_INTERVENTIONS, { parameterKey: "rps", value: 200 });
    const squeezed = withOverride(heavy, { parameterKey: "workerCount", targetNodeId: ids[2] as string, value: 1 });
    const a = summarizeFrame(evaluateWorkbenchFrame(plan, T, heavy), plan);
    const b = summarizeFrame(evaluateWorkbenchFrame(plan, T, squeezed), plan);
    const worse = b.p95Ms > a.p95Ms || b.queueDepth > a.queueDepth || b.errorPct > a.errorPct || b.throughputRps < a.throughputRps;
    expect(worse).toBe(true);
    const rows = compareSummaries(a, b);
    expect(rows.some((r) => r.delta !== 0)).toBe(true);
  });

  it("cache capacity override changes the hit rate", () => {
    const { doc } = build(KINDS);
    const plan = ready(doc);
    const small = withOverride(EMPTY_LAB_INTERVENTIONS, { parameterKey: "cacheCapacity", value: 200 });
    const base = summarizeFrame(evaluateWorkbenchFrame(plan, T), plan);
    const exp = summarizeFrame(evaluateWorkbenchFrame(plan, T, small), plan);
    expect(base.hitPct).toBeGreaterThan(exp.hitPct);
  });

  it("KILL_NODE on a path node raises errors during the window", () => {
    const { doc, ids } = build(KINDS);
    const plan = ready(doc);
    const kill: LabInterventionSet = { overrides: [], chaosEvents: [buildChaosEvent("KILL_NODE", ids[2], 5_000)] };
    const base = summarizeFrame(evaluateWorkbenchFrame(plan, 15_000), plan);
    const hit = summarizeFrame(evaluateWorkbenchFrame(plan, 15_000, kill), plan);
    expect(base.errorPct).toBe(0);
    expect(hit.errorPct).toBeGreaterThan(0);
    expect(hit.nodes.find((n) => n.nodeId === ids[2])?.health).toBe("offline");
  });

  it("empty experiment equals baseline exactly", () => {
    const { doc } = build(KINDS);
    const plan = ready(doc);
    const a = summarizeFrame(evaluateWorkbenchFrame(plan, T), plan);
    const b = summarizeFrame(evaluateWorkbenchFrame(plan, T, { overrides: [], chaosEvents: [] }), plan);
    expect(b).toEqual(a);
    expect(compareSummaries(a, b).every((r) => r.delta === 0)).toBe(true);
  });

  it("branching doc leaves off-path nodes unsimulated", () => {
    const { doc, ids } = build(KINDS);
    const extra = addNode(doc, "WorkerPool", { x: 0, y: 200 });
    const linked = connect(extra.doc, ids[2] as string, extra.nodeId as string);
    expect(linked.result.ok).toBe(true);
    const plan = ready(linked.doc);
    expect(plan.coverage.unsimulatedNodeIds).toEqual([extra.nodeId]);
    expect(plan.coverage.unsimulatedEdgeIds).toEqual([linked.edgeId]);
    expect(plan.coverage.notes.join(" ")).toMatch(/Off the primary request path/);
    const frame = evaluateWorkbenchFrame(plan, 5_000);
    expect(Object.keys(frame.nodes)).not.toContain(extra.nodeId);
  });

  it("blocks when there is no client or no path", () => {
    const empty = createEmptyDocument({ id: "arch-empty", nowIso: "2026-01-01T00:00:00.000Z" });
    expect(buildWorkbenchSimulation(empty).status).toBe("blocked");
    const noClient = build(["APIGateway", "ServiceNode"]).doc;
    expect(buildWorkbenchSimulation(noClient).status).toBe("blocked");
    const lone = build(["ClientCluster"]).doc;
    expect(buildWorkbenchSimulation(lone).status).toBe("blocked");
  });

  it("blocks a request cycle", () => {
    const { doc, ids } = build(["ClientCluster", "APIGateway", "ServiceNode"]);
    const cyclic: ArchitectureDocument = {
      ...doc,
      edges: [...doc.edges, { id: "e-back", source: ids[2] as string, target: ids[1] as string, latencyMs: 2 }],
    };
    const plan = buildWorkbenchSimulation(cyclic);
    expect(plan.status).toBe("blocked");
  });
});
