/**
 * Phase 13 - ExecutionGraph structural validation.
 *
 * Pure TypeScript. Errors block execution (runFlowSimulation throws
 * FlowGraphError); warnings are advisory (async cycles are bounded at runtime
 * by FLOW_LIMITS.maxAsyncHops, unreachable nodes simply never run).
 */

import {
  FLOW_LIMITS,
  type ExecutionGraph,
  type FlowGraphCheck,
  type FlowGraphIssue,
} from "./flowTypes";

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function checkExecutionGraph(graph: ExecutionGraph): FlowGraphCheck {
  const issues: FlowGraphIssue[] = [];
  const push = (issue: FlowGraphIssue): void => {
    issues.push(issue);
  };

  // --- size ---
  if (graph.nodes.length > FLOW_LIMITS.maxNodes) {
    push({
      code: "TOO_LARGE",
      severity: "error",
      message: `Graph has ${graph.nodes.length} nodes; the limit is ${FLOW_LIMITS.maxNodes}.`,
    });
  }
  if (graph.edges.length > FLOW_LIMITS.maxEdges) {
    push({
      code: "TOO_LARGE",
      severity: "error",
      message: `Graph has ${graph.edges.length} edges; the limit is ${FLOW_LIMITS.maxEdges}.`,
    });
  }

  // --- node specs ---
  const indexById = new Map<string, number>();
  graph.nodes.forEach((node, i) => {
    if (indexById.has(node.id)) {
      push({
        code: "INVALID_SPEC",
        severity: "error",
        message: `Duplicate node id "${node.id}".`,
        nodeIds: [node.id],
      });
    } else {
      indexById.set(node.id, i);
    }
    const bad: string[] = [];
    if (!isFiniteNumber(node.serviceMs) || node.serviceMs < 0) bad.push("serviceMs");
    if (!isFiniteNumber(node.concurrency) || node.concurrency < 1) bad.push("concurrency");
    if (!isFiniteNumber(node.queueCapacity) || node.queueCapacity < 0) bad.push("queueCapacity");
    if (!isFiniteNumber(node.instances) || node.instances < 1) bad.push("instances");
    if (!isFiniteNumber(node.errorRate) || node.errorRate < 0 || node.errorRate > 1) {
      bad.push("errorRate");
    }
    if (node.callTimeoutMs !== undefined && (!isFiniteNumber(node.callTimeoutMs) || node.callTimeoutMs <= 0)) {
      bad.push("callTimeoutMs");
    }
    if (node.cache) {
      if (!isFiniteNumber(node.cache.capacity) || node.cache.capacity < 0) bad.push("cache.capacity");
      if (!isFiniteNumber(node.cache.ttlMs) || node.cache.ttlMs < 0) bad.push("cache.ttlMs");
    }
    if (node.messaging) {
      const m = node.messaging;
      if (!isFiniteNumber(m.partitions) || m.partitions < 1) bad.push("messaging.partitions");
      if (!isFiniteNumber(m.consumersPerGroup) || m.consumersPerGroup < 1) {
        bad.push("messaging.consumersPerGroup");
      }
      if (!isFiniteNumber(m.backlogCapacity) || m.backlogCapacity < 0) bad.push("messaging.backlogCapacity");
      if (!isFiniteNumber(m.maxRetries) || m.maxRetries < 0) bad.push("messaging.maxRetries");
      if (!isFiniteNumber(m.retryBackoffMs) || m.retryBackoffMs < 0) bad.push("messaging.retryBackoffMs");
    }
    if (node.storage) {
      if (!isFiniteNumber(node.storage.partitions) || node.storage.partitions < 1) {
        bad.push("storage.partitions");
      }
      if (!isFiniteNumber(node.storage.replicationLagMs) || node.storage.replicationLagMs < 0) {
        bad.push("storage.replicationLagMs");
      }
    }
    if (bad.length > 0) {
      push({
        code: "INVALID_SPEC",
        severity: "error",
        message: `Node "${node.id}" has invalid values: ${bad.join(", ")}.`,
        nodeIds: [node.id],
      });
    }
  });

  // --- clients ---
  const clients = graph.nodes.filter((n) => n.behavior === "client");
  if (clients.length === 0) {
    push({ code: "NO_CLIENT", severity: "error", message: "The graph has no client node." });
  } else if (clients.length > 1) {
    push({
      code: "MULTIPLE_CLIENTS",
      severity: "error",
      message: `The graph has ${clients.length} client nodes; exactly one is required.`,
      nodeIds: clients.map((c) => c.id),
    });
  }

  // --- edges ---
  const n = graph.nodes.length;
  const syncAdj: number[][] = Array.from({ length: n }, () => []);
  const allAdj: number[][] = Array.from({ length: n }, () => []);
  const edgeIds = new Set<string>();
  graph.edges.forEach((edge, ei) => {
    if (edgeIds.has(edge.id)) {
      push({
        code: "INVALID_SPEC",
        severity: "error",
        message: `Duplicate edge id "${edge.id}".`,
        edgeIds: [edge.id],
      });
    }
    edgeIds.add(edge.id);
    const si = indexById.get(edge.source);
    const ti = indexById.get(edge.target);
    if (si === undefined || ti === undefined) {
      push({
        code: "UNKNOWN_ENDPOINT",
        severity: "error",
        message: `Edge "${edge.id}" references an unknown ${si === undefined ? "source" : "target"} node.`,
        edgeIds: [edge.id],
      });
      return;
    }
    const bad: string[] = [];
    if (!isFiniteNumber(edge.latencyMs) || edge.latencyMs < 0) bad.push("latencyMs");
    if (!isFiniteNumber(edge.weight) || edge.weight < 1) bad.push("weight");
    if (edge.timeoutMs !== undefined && (!isFiniteNumber(edge.timeoutMs) || edge.timeoutMs <= 0)) {
      bad.push("timeoutMs");
    }
    if (bad.length > 0) {
      push({
        code: "INVALID_SPEC",
        severity: "error",
        message: `Edge "${edge.id}" has invalid values: ${bad.join(", ")}.`,
        edgeIds: [edge.id],
      });
    }
    // Mode / endpoint consistency is advisory: the engine tolerates mismatches.
    const sBeh = graph.nodes[si]!.behavior;
    const tBeh = graph.nodes[ti]!.behavior;
    const isChannel = (b: string): boolean => b === "broker" || b === "queue";
    if (edge.mode === "publish" && !isChannel(tBeh)) {
      push({
        code: "INVALID_SPEC",
        severity: "warning",
        message: `Publish edge "${edge.id}" does not target a broker or queue; it behaves as a sync call.`,
        edgeIds: [edge.id],
      });
    }
    if (edge.mode === "consume" && !isChannel(sBeh)) {
      push({
        code: "INVALID_SPEC",
        severity: "warning",
        message: `Consume edge "${edge.id}" does not start at a broker or queue; it never delivers.`,
        edgeIds: [edge.id],
      });
    }
    allAdj[si]!.push(ti);
    if (edge.mode === "sync" || edge.mode === "publish") syncAdj[si]!.push(ti);
  });

  // --- cycles ---
  const findCycle = (adj: readonly (readonly number[])[]): number[] | null => {
    const color = new Uint8Array(n); // 0 white, 1 gray, 2 black
    const stack: number[] = [];
    const visit = (u: number): number[] | null => {
      color[u] = 1;
      stack.push(u);
      for (const v of adj[u]!) {
        if (color[v]! === 1) {
          return stack.slice(stack.indexOf(v));
        }
        if (color[v]! === 0) {
          const found = visit(v);
          if (found) return found;
        }
      }
      stack.pop();
      color[u] = 2;
      return null;
    };
    for (let i = 0; i < n; i++) {
      if (color[i]! === 0) {
        const found = visit(i);
        if (found) return found;
      }
    }
    return null;
  };

  const syncCycle = findCycle(syncAdj);
  if (syncCycle) {
    push({
      code: "SYNC_CYCLE",
      severity: "error",
      message: `Synchronous call cycle: ${syncCycle.map((i) => graph.nodes[i]!.id).join(" -> ")}.`,
      nodeIds: syncCycle.map((i) => graph.nodes[i]!.id),
    });
  } else {
    const anyCycle = findCycle(allAdj);
    if (anyCycle) {
      push({
        code: "ASYNC_CYCLE",
        severity: "warning",
        message: `Asynchronous cycle (bounded at runtime to ${FLOW_LIMITS.maxAsyncHops} hops): ${anyCycle
          .map((i) => graph.nodes[i]!.id)
          .join(" -> ")}.`,
        nodeIds: anyCycle.map((i) => graph.nodes[i]!.id),
      });
    }
  }

  // --- reachability (BFS over all modes, document order) ---
  const reachable: string[] = [];
  if (clients.length === 1) {
    const start = indexById.get(clients[0]!.id) ?? 0;
    const seen = new Uint8Array(n);
    const queue: number[] = [start];
    seen[start] = 1;
    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi]!;
      reachable.push(graph.nodes[u]!.id);
      for (const v of allAdj[u]!) {
        if (!seen[v]!) {
          seen[v] = 1;
          queue.push(v);
        }
      }
    }
    const unreachable = graph.nodes.filter((_, i) => !seen[i]!).map((x) => x.id);
    if (unreachable.length > 0) {
      push({
        code: "UNREACHABLE",
        severity: "warning",
        message: `Nodes not reachable from the client: ${unreachable.join(", ")}.`,
        nodeIds: unreachable,
      });
    }
  }

  // --- max sync depth (edges on the longest sync/publish path from the client) ---
  let maxSyncDepth = 0;
  if (clients.length === 1 && !syncCycle) {
    const start = indexById.get(clients[0]!.id) ?? 0;
    const memo = new Int32Array(n).fill(-1);
    const depthOf = (u: number): number => {
      if (memo[u]! >= 0) return memo[u]!;
      let best = 0;
      for (const v of syncAdj[u]!) best = Math.max(best, 1 + depthOf(v));
      memo[u] = best;
      return best;
    };
    maxSyncDepth = depthOf(start);
  }

  const ok = !issues.some((i) => i.severity === "error");
  return { ok, issues, reachable, maxSyncDepth };
}
