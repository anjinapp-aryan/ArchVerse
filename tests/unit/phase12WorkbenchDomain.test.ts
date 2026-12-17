import { describe, expect, it } from "vitest";
import { PRIMITIVE_DEFINITIONS } from "@/engine/primitives/primitiveRegistry";
import {
  COMPONENT_CATALOG,
  WORKBENCH_COMPONENT_KINDS,
  WORKBENCH_LIMITS,
  addNode,
  canConnect,
  connect,
  createEmptyDocument,
  instantiateTemplate,
  listTemplates,
  parseArchitectureDocument,
  parseArchitectureJson,
  serializeArchitecture,
  updateNode,
  validateArchitecture,
  type ArchitectureDocument,
  type WorkbenchComponentKind,
} from "@/engine/workbench";

const at = <T,>(a: readonly T[], i: number): T => a[i] as T;
const NOW = "2026-01-01T00:00:00.000Z";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

function build(kinds: WorkbenchComponentKind[], link = true): ArchitectureDocument {
  let doc = createEmptyDocument({ id: "doc-1", nowIso: NOW });
  const ids: string[] = [];
  kinds.forEach((kind, i) => {
    const r = addNode(doc, kind, { x: i * 220, y: 0 });
    doc = r.doc;
    ids.push(r.nodeId as string);
  });
  if (link) {
    for (let i = 1; i < ids.length; i += 1) doc = connect(doc, at(ids, i - 1), at(ids, i)).doc;
  }
  return doc;
}

const codes = (doc: ArchitectureDocument) => validateArchitecture(doc).issues.map((i) => i.code);

describe("graph ops", () => {
  it("creates nodes and edges with deterministic ids", () => {
    const doc = build(["ClientCluster", "LoadBalancer", "ServiceNode", "DatabaseNode"]);
    expect(doc.nodes.map((n) => n.id)).toEqual([
      "client-cluster-1",
      "load-balancer-1",
      "service-node-1",
      "database-node-1",
    ]);
    expect(doc.edges).toHaveLength(3);
  });

  it("explains rejected connections", () => {
    const doc = build(["ClientCluster", "ServiceNode", "DatabaseNode"]);
    const [c, s, d] = doc.nodes.map((n) => n.id) as [string, string, string];
    expect(canConnect(doc, c, c)).toMatchObject({ ok: false, reason: expect.stringContaining("itself") });
    expect(canConnect(doc, c, d)).toMatchObject({ ok: false, reason: expect.stringContaining("cannot call") });
    expect(canConnect(doc, c, s)).toMatchObject({ ok: false, reason: expect.stringContaining("already") });
    expect(canConnect(doc, d, s)).toMatchObject({ ok: false });
    const looped = build(["ServiceNode", "ServiceNode"]);
    const [a, b] = looped.nodes.map((n) => n.id) as [string, string];
    expect(canConnect(looped, b, a)).toMatchObject({ ok: false, reason: expect.stringContaining("cycle") });
  });

  it("clamps config in updateNode without mutating input", () => {
    const doc = deepFreeze(build(["ServiceNode"]));
    const next = updateNode(doc, at(doc.nodes, 0).id, { config: { instances: 9999, processingMs: -5, rps: 10 } });
    expect(at(next.nodes, 0).config.instances).toBe(64);
    expect(at(next.nodes, 0).config.processingMs).toBe(0.5);
    expect(at(next.nodes, 0).config.rps).toBeUndefined();
    expect(at(doc.nodes, 0).config.instances).toBe(2);
  });
});

describe("validation codes", () => {
  const good = () => instantiateTemplate("three-tier", { id: "t", nowIso: NOW }) as ArchitectureDocument;

  it("EMPTY", () => {
    expect(codes(createEmptyDocument({ id: "e", nowIso: NOW }))).toEqual(["EMPTY"]);
  });
  it("NO_INGRESS", () => {
    expect(codes(build(["LoadBalancer", "ServiceNode"]))).toContain("NO_INGRESS");
  });
  it("NO_PATH", () => {
    const report = validateArchitecture(build(["ClientCluster", "ServiceNode"], false));
    expect(report.issues.map((i) => i.code)).toContain("NO_PATH");
    expect(report.canSimulate).toBe(false);
  });
  it("INVALID_CONNECTION (disallowed, dangling, self-loop, duplicate)", () => {
    const base = good();
    const e = at(base.edges, 0);
    const bad = {
      ...base,
      edges: [
        ...base.edges,
        { id: "x1", source: "client", target: "db", latencyMs: 4 },
        { id: "x2", source: "client", target: "ghost", latencyMs: 4 },
        { id: "x3", source: "lb", target: "lb", latencyMs: 4 },
        { ...e, id: "x4" },
      ],
    };
    const issues = validateArchitecture(bad as ArchitectureDocument).issues.filter((i) => i.code === "INVALID_CONNECTION");
    expect(issues.map((i) => i.edgeIds?.[0]).sort()).toEqual(["x1", "x2", "x3", "x4"]);
  });
  it("CYCLE", () => {
    const base = good();
    const bad = { ...base, edges: [...base.edges, { id: "back", source: "db", target: "service", latencyMs: 4 }] };
    const cycle = validateArchitecture(bad).issues.find((i) => i.code === "CYCLE");
    expect(cycle?.severity).toBe("error");
    expect(cycle?.nodeIds).toEqual(["service", "db"]);
    expect(codes(good())).not.toContain("CYCLE");
  });
  it("INVALID_CONFIG", () => {
    const base = good();
    const nodes = base.nodes.map((n) =>
      n.id === "service"
        ? { ...n, config: { ...n.config, instances: 2.5, concurrency: 9999, cacheTtlMs: 5 } }
        : n
    );
    const issues = validateArchitecture({ ...base, nodes }).issues.filter((i) => i.code === "INVALID_CONFIG");
    expect(issues).toHaveLength(3);
  });
  it("DISCONNECTED and UNREACHABLE", () => {
    const base = good();
    const disconnected = addNode(base, "CacheNode", { x: 0, y: 200 }).doc;
    expect(codes(disconnected)).toContain("DISCONNECTED");
    const a = addNode(disconnected, "WorkerPool", { x: 0, y: 300 });
    const b = addNode(a.doc, "DatabaseNode", { x: 200, y: 300 });
    const linked = connect(b.doc, a.nodeId as string, b.nodeId as string).doc;
    expect(codes(linked)).toContain("UNREACHABLE");
  });
  it("MULTIPLE_CLIENTS", () => {
    const doc = addNode(good(), "ClientCluster", { x: 0, y: 300 }).doc;
    expect(codes(doc)).toContain("MULTIPLE_CLIENTS");
  });
  it("BRANCHING is informational and names the routing policy (Phase 13: branches are simulated)", () => {
    const doc = instantiateTemplate("microservices", { id: "m", nowIso: NOW }) as ArchitectureDocument;
    const issue = validateArchitecture(doc).issues.find((i) => i.code === "BRANCHING");
    expect(issue?.severity).toBe("info");
    expect(issue?.message).toContain("routing policy");
  });
  it("NO_PERSISTENCE", () => {
    expect(codes(build(["ClientCluster", "LoadBalancer", "ServiceNode"]))).toContain("NO_PERSISTENCE");
  });
  it("CAPACITY", () => {
    const base = good();
    const nodes = base.nodes.map((n) =>
      n.id === "client"
        ? { ...n, config: { rps: 400 } }
        : n.id === "db"
          ? { ...n, config: { ...n.config, concurrency: 1, processingMs: 100 } }
          : n
    );
    const issue = validateArchitecture({ ...base, nodes }).issues.find((i) => i.code === "CAPACITY");
    expect(issue?.nodeIds).toEqual(["db"]);
    expect(issue?.message).toContain("10 req/s");
  });
  it("NO_CACHE and SINGLE_INSTANCE (info)", () => {
    const base = good();
    const nodes = base.nodes.map((n) => (n.id === "service" ? { ...n, config: { ...n.config, instances: 1 } } : n));
    const report = validateArchitecture({ ...base, nodes });
    const infos = report.issues.filter((i) => i.severity === "info").map((i) => i.code);
    expect(infos).toEqual(["NO_CACHE", "SINGLE_INSTANCE"]);
    expect(report.canSimulate).toBe(true);
  });
  it("orders issues by severity then code and is pure", () => {
    const doc = deepFreeze(build(["ClientCluster", "ServiceNode"], false));
    const report = validateArchitecture(doc);
    const ranks = report.issues.map((i) => ({ error: 0, warning: 1, info: 2 })[i.severity]);
    expect([...ranks].sort()).toEqual(ranks);
    expect(validateArchitecture(doc)).toEqual(report);
  });
});

describe("serialization", () => {
  const doc = instantiateTemplate("scalable-web", { id: "s", nowIso: NOW }) as ArchitectureDocument;

  it("round-trips to identity with canonical key order", () => {
    const text = serializeArchitecture(doc);
    expect(text.endsWith("\n")).toBe(true);
    expect(Object.keys(JSON.parse(text))).toEqual([
      "schemaVersion", "id", "name", "description", "templateId", "seed", "nodes", "edges", "createdAt", "updatedAt",
    ]);
    const parsed = parseArchitectureJson(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.doc).toEqual(doc);
      expect(serializeArchitecture(parsed.doc)).toBe(text);
    }
  });

  it("rejects unsupported schema version", () => {
    const r = parseArchitectureDocument({ ...JSON.parse(serializeArchitecture(doc)), schemaVersion: 2 });
    expect(r).toEqual({
      ok: false,
      errors: ["Unsupported schema version 2; this ArchVerse supports version 1."],
    });
  });

  it("rejects invalid imports", () => {
    const base = JSON.parse(serializeArchitecture(doc));
    const bad = (mutate: (d: any) => void) => {
      const d = structuredClone(base);
      mutate(d);
      return parseArchitectureDocument(d);
    };
    expect(parseArchitectureJson("{not json").ok).toBe(false);
    expect(parseArchitectureJson(" ".repeat(WORKBENCH_LIMITS.maxDocumentBytes + 1)).ok).toBe(false);
    expect(bad((d) => (d.nodes[0].kind = "Mainframe")).ok).toBe(false);
    expect(bad((d) => (d.edges[0].target = "ghost")).ok).toBe(false);
    expect(bad((d) => (d.nodes[1].config.cacheTtlMs = 5)).ok).toBe(false);
    expect(bad((d) => (d.nodes[3].config.concurrency = 99999)).ok).toBe(false);
    expect(bad((d) => (d.edges[0].id = d.nodes[0].id)).ok).toBe(false);
    expect(bad((d) => (d.edges[0].target = d.edges[0].source)).ok).toBe(false);
    const proto = parseArchitectureJson(
      serializeArchitecture(doc).replace('"seed"', '"__proto__": {"polluted": true}, "seed"')
    );
    expect(proto.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("rejects component ids reserved by the simulation engine", () => {
    const raw = JSON.parse(serializeArchitecture(doc));
    const oldId = raw.nodes[0].id;
    raw.nodes[0].id = "ingress-gateway";
    for (const edge of raw.edges) {
      if (edge.source === oldId) edge.source = "ingress-gateway";
      if (edge.target === oldId) edge.target = "ingress-gateway";
    }
    const result = parseArchitectureDocument(raw);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.errors.some((e) => e.includes("reserved"))).toBe(true);
  });

  it("accepts structurally sound but graph-invalid documents and caps errors", () => {
    const cyc = { ...doc, edges: [...doc.edges, { id: "back", source: "db", target: "service", latencyMs: 4 }] };
    expect(parseArchitectureDocument(JSON.parse(JSON.stringify(cyc))).ok).toBe(true);
    const r = parseArchitectureDocument({ schemaVersion: 1, nodes: Array(50).fill({}), edges: [] });
    expect(r.ok === false && r.errors.length <= 20).toBe(true);
  });
});

describe("templates", () => {
  it("lists the six Phase 12 templates first, then the Phase 13 templates", () => {
    expect(listTemplates().map((t) => t.id)).toEqual([
      "three-tier", "scalable-web", "microservices", "cache-aside", "event-driven", "read-heavy",
      "fanout-aggregator", "kafka-pipeline", "read-replica-cqrs",
    ]);
    expect(instantiateTemplate("nope", { id: "x", nowIso: NOW })).toBeNull();
  });

  for (const { id } of listTemplates()) {
    it(`${id} is valid, deterministic and parse-clean`, () => {
      const a = instantiateTemplate(id, { id: "one", nowIso: NOW }) as ArchitectureDocument;
      const b = instantiateTemplate(id, { id: "two", nowIso: NOW }) as ArchitectureDocument;
      expect({ ...a, id: "" }).toEqual({ ...b, id: "" });
      expect(a.templateId).toBe(id);
      expect(validateArchitecture(a).errorCount).toBe(0);
      expect(parseArchitectureDocument(JSON.parse(serializeArchitecture(a)))).toEqual({ ok: true, doc: a });
    });
  }
});

describe("catalog sync", () => {
  it.each(WORKBENCH_COMPONENT_KINDS)("%s matches primitive registry", (kind) => {
    const def = PRIMITIVE_DEFINITIONS[kind];
    expect(COMPONENT_CATALOG[kind].category).toBe(def.category);
    expect(COMPONENT_CATALOG[kind].label).toBe(def.defaultDisplayName);
  });
});

describe("findFreePosition", () => {
  it("never stacks a new component on an existing one and is deterministic", async () => {
    const ops = await import("@/engine/workbench/graphOps");
    let doc = ops.createEmptyDocument({ id: "free-doc", nowIso: "2026-01-01T00:00:00.000Z" });
    const desired = { x: 400, y: 300 };
    for (let i = 0; i < 8; i += 1) {
      doc = ops.addNode(doc, "ServiceNode", ops.findFreePosition(doc, desired)).doc;
    }
    const positions = doc.nodes.map((n) => n.position);
    for (let i = 0; i < positions.length; i += 1) {
      for (let j = i + 1; j < positions.length; j += 1) {
        const a = positions[i]!;
        const b = positions[j]!;
        expect(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 110).toBe(true);
      }
    }
    expect(ops.findFreePosition(doc, desired)).toEqual(ops.findFreePosition(doc, desired));
  });
});
