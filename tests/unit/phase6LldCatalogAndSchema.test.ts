import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LLD_BLUEPRINT_CATALOGUE,
  getLldBlueprint,
  getLldBlueprintForHldComponent,
  listLldHldMappings,
  resolveLldBlueprintForHldComponent,
} from "@/engine/lld/lldCatalog";
import {
  validateBlueprintHierarchy,
  validateLldBlueprint,
} from "@/engine/lld/lldSchema";
import { MAX_LLD_HIERARCHY_DEPTH } from "@/engine/lld/lldTypes";

const REQUIRED_BLUEPRINT_IDS = [
  "lld-api-gateway",
  "lld-load-balancer",
  "lld-microservice",
  "lld-cache-cluster",
  "lld-message-broker",
  "lld-database",
  "lld-worker-pool",
] as const;

const PRIORITY_COMPONENT_REQUIREMENTS: Readonly<
  Record<string, readonly string[]>
> = {
  "lld-api-gateway": [
    "Request Listener",
    "Request Parser",
    "Authentication Filter",
    "Authorization Filter",
    "Rate Limiter",
    "Request Router",
    "Routing Strategy",
    "Circuit Breaker",
    "Connection Pool",
    "Upstream Client",
    "Response Handler",
    "Error Handler",
  ],
  "lld-load-balancer": [
    "Frontend Listener",
    "Connection Manager",
    "Backend Registry",
    "Health Checker",
    "Routing Strategy",
    "Round-Robin Selector",
    "Weighted Selector",
    "Least-Connections Selector",
    "Backend Connection Pool",
    "Failure Handler",
  ],
  "lld-microservice": [
    "API Controller",
    "Request Validator",
    "Application Service",
    "Domain Logic",
    "Repository Interface",
    "Database Adapter",
    "Cache Adapter",
    "Event Publisher",
    "Exception Handler",
    "Response Mapper",
  ],
  "lld-cache-cluster": [
    "Client Interface",
    "Key Lookup",
    "Hash-Partition Router",
    "Cache Node",
    "Eviction Policy",
    "TTL Manager",
    "Replication Handler",
    "Cache Miss Handler",
  ],
  "lld-message-broker": [
    "Producer Interface",
    "Message Validator",
    "Topic Router",
    "Partition Selector",
    "Message Log",
    "Consumer Group",
    "Offset Manager",
    "Delivery Handler",
    "Retry Handler",
    "Dead-Letter Queue",
  ],
  "lld-database": [
    "Connection Listener",
    "Connection Pool",
    "Query Parser",
    "Query Planner",
    "Optimizer",
    "Execution Engine",
    "Buffer Cache Manager",
    "Index Manager",
    "Storage Engine",
    "Transaction Manager",
    "Write-Ahead Log",
    "Replication Handler",
  ],
  "lld-worker-pool": [
    "Job Consumer",
    "Queue Poller",
    "Scheduler",
    "Worker Registry",
    "Worker Instance",
    "Job Executor",
    "Retry Manager",
    "Completion Handler",
  ],
};

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("ArchVerse Phase 6 LLD Schema, Catalog & Blueprint Integrity", () => {
  it("validates all 7 priority HLD->LLD blueprints and nested Level-2 hierarchy", () => {
    const validated = validateBlueprintHierarchy(LLD_BLUEPRINT_CATALOGUE);
    expect(validated.length).toBeGreaterThanOrEqual(8);

    for (const id of REQUIRED_BLUEPRINT_IDS) {
      const bp = getLldBlueprint(id);
      expect(bp).toBeDefined();
      expect(bp!.hierarchyLevel).toBe(1);
      expect(bp!.internalComponents.length).toBeGreaterThan(0);
      expect(bp!.internalConnections.length).toBeGreaterThan(0);
      expect(bp!.processingStages.length).toBeGreaterThan(0);
      expect(bp!.knowledgeChecks.length).toBeGreaterThan(0);

      for (const expectedName of PRIORITY_COMPONENT_REQUIREMENTS[id]!) {
        const found = bp!.internalComponents.some(
          (c) =>
            c.name.toLowerCase().includes(expectedName.toLowerCase()) ||
            expectedName.toLowerCase().includes(c.name.toLowerCase())
        );
        expect(
          found,
          `Blueprint "${id}" missing expected component "${expectedName}"`
        ).toBe(true);
      }
    }

    const nested = getLldBlueprint("lld-request-router-internals");
    expect(nested).toBeDefined();
    expect(nested!.hierarchyLevel).toBe(2);
    expect(nested!.hierarchyLevel).toBeLessThan(MAX_LLD_HIERARCHY_DEPTH);
  });

  it("maps every supported Phase 5 HLD node cleanly to its Level-1 LLD blueprint", () => {
    const hldExpected: ReadonlyArray<[string, string | undefined, string]> = [
      ["api-gateway", "APIGateway", "lld-api-gateway"],
      ["load-balancer", "LoadBalancer", "lld-load-balancer"],
      ["user-service", "ServiceNode", "lld-microservice"],
      ["product-service", "ServiceNode", "lld-microservice"],
      ["order-service", "ServiceNode", "lld-microservice"],
      ["cache-cluster", "CacheCluster", "lld-cache-cluster"],
      ["message-broker", "MessageBroker", "lld-message-broker"],
      ["database-node", "DatabaseNode", "lld-database"],
      ["worker-pool", "WorkerPool", "lld-worker-pool"],
    ];

    for (const [hldId, hint, expectedBlueprintId] of hldExpected) {
      const match = getLldBlueprintForHldComponent(hldId, hint);
      expect(match?.id).toBe(expectedBlueprintId);
      expect(match?.hierarchyLevel).toBe(1);
    }

    expect(listLldHldMappings().length).toBeGreaterThanOrEqual(9);
  });

  it("returns explicit unavailable resolution for HLD nodes without LLD blueprints", () => {
    for (const missingId of ["client-cluster", "dns-resolver", "cdn-edge", "nonexistent-node"]) {
      const resolution = resolveLldBlueprintForHldComponent(missingId);
      expect(resolution.available).toBe(false);
      if (!resolution.available) {
        expect(resolution.reason).toBe("missing-blueprint");
        expect(resolution.message.toLowerCase()).toContain(
          "lld blueprint not available"
        );
      }
    }
  });

  it("rejects schema errors, footprint overlaps, cycles, and excessive hierarchy depth", () => {
    const base = structuredClone(getLldBlueprint("lld-api-gateway")!);

    // Overlapping XZ footprint
    const overlapping = structuredClone(base);
    (
      overlapping.internalComponents[1] as unknown as {
        position: [number, number, number];
      }
    ).position = [...overlapping.internalComponents[0]!.position];
    expect(() => validateLldBlueprint(overlapping)).toThrow();

    // Excessive hierarchy depth (>= MAX_LLD_HIERARCHY_DEPTH)
    const tooDeep = structuredClone(base);
    (tooDeep as { hierarchyLevel: number }).hierarchyLevel =
      MAX_LLD_HIERARCHY_DEPTH;
    expect(() => validateLldBlueprint(tooDeep)).toThrow();

    // Direct self-cycle
    const cyclic = structuredClone(base);
    (cyclic.internalComponents[0] as { childBlueprintId?: string }).childBlueprintId =
      cyclic.id;
    expect(() => validateLldBlueprint(cyclic)).toThrow();

    // Cross-blueprint cycle
    const bpA = structuredClone(base);
    const bpB = structuredClone(getLldBlueprint("lld-request-router-internals")!);
    (bpB.internalComponents[0] as { childBlueprintId?: string }).childBlueprintId =
      bpA.id;
    expect(() => validateBlueprintHierarchy([bpA, bpB])).toThrow(/cycle/i);
  });

  it("keeps non-visual src/engine/lld modules pure with zero Three.js, React, Zustand, or DOM imports", () => {
    const lldRoot = path.resolve(process.cwd(), "src/engine/lld");
    const nonVisualFiles = collectTsFiles(lldRoot).filter(
      (file) => !file.includes(`${path.sep}visual${path.sep}`)
    );

    expect(nonVisualFiles.length).toBeGreaterThanOrEqual(10);
    for (const file of nonVisualFiles) {
      const content = readFileSync(file, "utf8");
      expect(content).not.toMatch(/from\s+["']three["']/);
      expect(content).not.toMatch(/from\s+["']react["']/);
      expect(content).not.toMatch(/from\s+["']zustand["']/);
      expect(content).not.toMatch(/\b(window|document)\.(addEventListener|getElementById|querySelector|location|innerWidth)/);
    }
  });
});
