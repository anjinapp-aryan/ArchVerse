import { createSeededRng } from "@/engine/simulation/prng";
import type { SchematicEdge, SchematicFrame, SchematicNode, SchematicPacket } from "@/engine/schematic/schematicTypes";
import type { LabEvent, LabKernel, LabRunInput, LabSnapshot } from "../labTypes";

/**
 * Row-lock deadlock kernel. Transactions run seeded scripts of exclusive row
 * lock acquisitions; a lock manager keeps FIFO wait queues; a periodic detector
 * finds cycles in the wait-for graph and aborts a victim chosen by policy.
 */

export type TxnStatus = "running" | "waiting" | "committed" | "rolled-back";
export const VICTIM_YOUNGEST = 0;
export const VICTIM_FEWEST_LOCKS = 1;
export const VICTIM_MOST_LOCKS = 2;

const MAX_EVENTS = 30;
const TPS_DECAY = 0.95;
const CYCLE_SHOW_MS = 700;
const MAX_ROWS = 16;

interface Txn {
  readonly id: number;
  readonly script: readonly number[];
  readonly status: TxnStatus;
  readonly pos: number;
  readonly held: readonly number[];
  readonly waitingRow: number;
  readonly waitStartMs: number;
  readonly readyAtMs: number;
  readonly startedAtMs: number;
  readonly commits: number;
  readonly aborts: number;
  readonly attempt: number;
}

export interface WaitForEdge {
  readonly waiter: number;
  readonly holder: number;
  readonly row: number;
}

export interface DetectedCycle {
  readonly atMs: number;
  readonly txnIds: readonly number[];
  readonly edges: readonly WaitForEdge[];
  readonly victimId: number;
  readonly victimPolicy: number;
}

export interface DeadlockState {
  readonly rng: number;
  readonly txns: readonly Txn[];
  readonly holders: readonly number[];
  readonly queues: readonly (readonly number[])[];
  readonly committed: number;
  readonly aborted: number;
  readonly deadlocks: number;
  readonly timeouts: number;
  readonly waitSumMs: number;
  readonly waitCount: number;
  readonly tpsD: number;
  readonly lastCycle: DetectedCycle | null;
  readonly victimCounts: readonly number[];
  readonly events: readonly LabEvent[];
  readonly eventSeq: number;
}

export interface DeadlockTxnView {
  readonly id: number;
  readonly status: TxnStatus;
  readonly script: readonly number[];
  readonly progress: number;
  readonly held: readonly number[];
  readonly waitingForRow: number | null;
  readonly waitingOnTxn: number | null;
  readonly commits: number;
  readonly aborts: number;
  readonly attempt: number;
}

export interface DeadlockDetail {
  readonly txns: readonly DeadlockTxnView[];
  readonly rows: readonly { readonly row: number; readonly holder: number | null; readonly queue: readonly number[] }[];
  readonly waitForEdges: readonly WaitForEdge[];
  readonly lastCycle: DetectedCycle | null;
  readonly victimCounts: readonly number[];
  readonly timeouts: number;
  readonly victimPolicy: number;
  readonly consistentOrdering: boolean;
}

function nextSeed(rng: { next(): number }): number {
  return Math.floor(rng.next() * 4294967296) >>> 0;
}

function chaosActive(input: LabRunInput, action: string, timeMs: number) {
  return input.chaos.find((c) => c.actionId === action && timeMs >= c.atMs && timeMs < c.atMs + c.durationMs);
}

function genScript(
  rng: { next(): number },
  rowCount: number,
  hotRows: number,
  locksPerTxn: number,
  ordered: boolean,
  burstRows: number
): number[] {
  const pool = burstRows > 0 ? Math.min(burstRows, rowCount) : rowCount;
  const len = Math.max(1, Math.min(locksPerTxn, pool));
  const hot = Math.max(1, Math.min(hotRows, rowCount));
  const rows: number[] = [];
  let guard = 0;
  while (rows.length < len && guard++ < 200) {
    const r = burstRows > 0 ? Math.floor(rng.next() * pool) : rng.next() < 0.7 ? Math.floor(rng.next() * hot) : Math.floor(rng.next() * rowCount);
    if (!rows.includes(r)) rows.push(r);
  }
  for (let r = 0; rows.length < len && r < rowCount; r++) if (!rows.includes(r)) rows.push(r);
  return ordered ? rows.sort((a, b) => a - b) : rows;
}

function dims(input: LabRunInput) {
  const p = input.parameters;
  const rowCount = Math.max(2, Math.min(MAX_ROWS, Math.floor(p.rowCount ?? 10)));
  return {
    n: Math.max(2, Math.min(12, Math.floor(p.transactionCount ?? 6))),
    rowCount,
    hotRows: Math.max(1, Math.min(rowCount, Math.floor(p.hotRows ?? 4))),
    locksPerTxn: Math.max(2, Math.floor(p.locksPerTxn ?? 3)),
    holdMs: Math.max(0, p.lockHoldMs ?? 200),
    detectMs: Math.max(1, p.detectionIntervalMs ?? 1000),
    timeoutMs: Math.max(0, p.lockTimeoutMs ?? 0),
    victimPolicy: Math.round(p.victimPolicy ?? 0),
    ordered: (p.consistentLockOrdering ?? 0) >= 0.5,
  };
}

function init(input: LabRunInput): DeadlockState {
  const d = dims(input);
  const rng = createSeededRng(input.seed);
  const txns: Txn[] = [];
  for (let i = 0; i < d.n; i++) {
    txns.push({
      id: i,
      script: genScript(rng, d.rowCount, d.hotRows, d.locksPerTxn, d.ordered, 0),
      status: "running",
      pos: 0,
      held: [],
      waitingRow: -1,
      waitStartMs: 0,
      readyAtMs: i * 20,
      startedAtMs: i * 20,
      commits: 0,
      aborts: 0,
      attempt: 0,
    });
  }
  return {
    rng: nextSeed(rng),
    txns,
    holders: new Array<number>(d.rowCount).fill(-1),
    queues: Array.from({ length: d.rowCount }, () => [] as number[]),
    committed: 0,
    aborted: 0,
    deadlocks: 0,
    timeouts: 0,
    waitSumMs: 0,
    waitCount: 0,
    tpsD: 0,
    lastCycle: null,
    victimCounts: new Array<number>(d.n).fill(0),
    events: [],
    eventSeq: 0,
  };
}

interface MutTxn {
  id: number;
  script: number[];
  status: TxnStatus;
  pos: number;
  held: number[];
  waitingRow: number;
  waitStartMs: number;
  readyAtMs: number;
  startedAtMs: number;
  commits: number;
  aborts: number;
  attempt: number;
}

function step(state: DeadlockState, tickIndex: number, timeMs: number, input: LabRunInput): DeadlockState {
  const d = dims(input);
  const rng = createSeededRng(state.rng);
  const txns: MutTxn[] = state.txns.map((t) => ({ ...t, script: [...t.script], held: [...t.held] }));
  const holders = [...state.holders];
  const queues = state.queues.map((q) => [...q]);
  const events: LabEvent[] = [...state.events];
  const victimCounts = [...state.victimCounts];
  let eventSeq = state.eventSeq;
  let committed = state.committed;
  let aborted = state.aborted;
  let deadlocks = state.deadlocks;
  let timeouts = state.timeouts;
  let waitSumMs = state.waitSumMs;
  let waitCount = state.waitCount;
  let lastCycle = state.lastCycle;
  let commitsTick = 0;

  const pushEvent = (type: string, message: string, severity: LabEvent["severity"]) => {
    eventSeq += 1;
    events.push({ seq: eventSeq, timeMs, type, message, severity });
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  };

  const burst = chaosActive(input, "CONTENTION_BURST", timeMs);
  const burstRows = burst ? Math.max(2, Math.round(burst.magnitude ?? 3)) : 0;
  const slow = chaosActive(input, "SLOW_TRANSACTION", timeMs);
  const slowId = slow ? Math.max(0, Math.min(d.n - 1, Number.parseInt(slow.targetId ?? "0", 10) || 0)) : -1;
  for (const c of input.chaos) {
    if ((c.atMs > timeMs - input.tickMs && c.atMs <= timeMs) || (tickIndex === 1 && c.atMs <= 0)) {
      if (c.actionId === "CONTENTION_BURST") pushEvent("burst", "Contention burst: new transactions target the same few rows", "warning");
      if (c.actionId === "SLOW_TRANSACTION") pushEvent("slow", "Slow transaction: one transaction holds its locks far longer", "warning");
    }
  }

  const think = (t: MutTxn) => {
    const factor = t.id === slowId ? 8 : 1;
    return Math.round((40 + rng.next() * 60) * factor);
  };
  const holdFor = (t: MutTxn) => d.holdMs * (t.id === slowId ? 8 : 1);

  const grantNext = (row: number) => {
    const q = queues[row]!;
    if (holders[row] !== -1 || q.length === 0) return;
    const wid = q.shift()!;
    const w = txns[wid]!;
    holders[row] = wid;
    w.held.push(row);
    waitSumMs += timeMs - w.waitStartMs;
    waitCount += 1;
    w.status = "running";
    w.waitingRow = -1;
    w.pos += 1;
    w.readyAtMs = timeMs + (w.pos >= w.script.length ? holdFor(w) : think(w));
  };

  const releaseAll = (t: MutTxn) => {
    const held = [...t.held].sort((a, b) => a - b);
    t.held = [];
    for (const row of held) {
      holders[row] = -1;
      grantNext(row);
    }
  };

  const abort = (t: MutTxn, reason: "deadlock" | "timeout") => {
    if (t.status === "waiting") {
      const q = queues[t.waitingRow]!;
      const i = q.indexOf(t.id);
      if (i >= 0) q.splice(i, 1);
      waitSumMs += timeMs - t.waitStartMs;
      waitCount += 1;
    }
    t.waitingRow = -1;
    releaseAll(t);
    t.status = "rolled-back";
    t.aborts += 1;
    t.attempt += 1;
    aborted += 1;
    if (reason === "deadlock") victimCounts[t.id] = (victimCounts[t.id] ?? 0) + 1;
    t.readyAtMs = timeMs + 100 * 2 ** Math.min(t.attempt, 4) + Math.floor(rng.next() * 150);
    t.pos = 0;
  };

  // 1. Lock timeouts.
  if (d.timeoutMs > 0) {
    for (const t of txns) {
      if (t.status === "waiting" && timeMs - t.waitStartMs >= d.timeoutMs) {
        timeouts += 1;
        pushEvent("timeout", `T${t.id} lock wait timed out after ${Math.round(timeMs - t.waitStartMs)}ms; rolled back`, "warning");
        abort(t, "timeout");
      }
    }
  }

  // 2. Periodic deadlock detection on the wait-for graph.
  if (Math.floor(timeMs / d.detectMs) > Math.floor((timeMs - input.tickMs) / d.detectMs)) {
    const waitsFor = txns.map((t) => (t.status === "waiting" ? (holders[t.waitingRow] ?? -1) : -1));
    const color = new Array<number>(txns.length).fill(0); // 0 new, 1 on path, 2 done
    const cycles: number[][] = [];
    for (let s = 0; s < txns.length; s++) {
      if (color[s] !== 0) continue;
      const path: number[] = [];
      let cur = s;
      while (cur >= 0 && color[cur] === 0) {
        color[cur] = 1;
        path.push(cur);
        cur = waitsFor[cur]!;
      }
      if (cur >= 0 && color[cur] === 1) {
        const cyc = path.slice(path.indexOf(cur));
        const minIdx = cyc.indexOf(Math.min(...cyc));
        cycles.push([...cyc.slice(minIdx), ...cyc.slice(0, minIdx)]);
      }
      for (const v of path) color[v] = 2;
    }
    for (const cyc of cycles) {
      const edges: WaitForEdge[] = cyc.map((w, i) => ({ waiter: w, holder: cyc[(i + 1) % cyc.length]!, row: txns[w]!.waitingRow }));
      let victim = cyc[0]!;
      for (const id of cyc) {
        const a = txns[id]!;
        const b = txns[victim]!;
        const better =
          d.victimPolicy === VICTIM_FEWEST_LOCKS
            ? a.held.length < b.held.length || (a.held.length === b.held.length && id > victim)
            : d.victimPolicy === VICTIM_MOST_LOCKS
              ? a.held.length > b.held.length || (a.held.length === b.held.length && id > victim)
              : a.startedAtMs > b.startedAtMs || (a.startedAtMs === b.startedAtMs && id > victim);
        if (better) victim = id;
      }
      deadlocks += 1;
      lastCycle = { atMs: timeMs, txnIds: cyc, edges, victimId: victim, victimPolicy: d.victimPolicy };
      pushEvent("deadlock", `Deadlock: ${[...cyc, cyc[0]!].map((i) => `T${i}`).join(" -> ")}; victim T${victim}`, "critical");
      abort(txns[victim]!, "deadlock");
    }
  }

  // 3. Deterministic round-robin scheduler: each txn takes at most one action.
  for (let k = 0; k < txns.length; k++) {
    const t = txns[(k + tickIndex) % txns.length]!;
    if (t.status === "committed") {
      if (timeMs >= t.readyAtMs) {
        t.script = genScript(rng, d.rowCount, d.hotRows, d.locksPerTxn, d.ordered, burstRows);
        t.status = "running";
        t.pos = 0;
        t.attempt = 0;
        t.startedAtMs = timeMs;
        t.readyAtMs = timeMs;
      }
      continue;
    }
    if (t.status === "rolled-back") {
      if (timeMs >= t.readyAtMs) {
        t.status = "running";
        t.pos = 0;
        t.readyAtMs = timeMs;
      }
      continue;
    }
    if (t.status !== "running" || t.readyAtMs > timeMs) continue;
    if (t.pos >= t.script.length) {
      releaseAll(t);
      t.status = "committed";
      t.commits += 1;
      committed += 1;
      commitsTick += 1;
      t.readyAtMs = timeMs + 100;
      continue;
    }
    const row = t.script[t.pos]!;
    if (holders[row] === -1 && queues[row]!.length === 0) {
      holders[row] = t.id;
      t.held.push(row);
      t.pos += 1;
      t.readyAtMs = timeMs + (t.pos >= t.script.length ? holdFor(t) : think(t));
    } else {
      t.status = "waiting";
      t.waitingRow = row;
      t.waitStartMs = timeMs;
      queues[row]!.push(t.id);
    }
  }

  return {
    rng: nextSeed(rng),
    txns,
    holders,
    queues,
    committed,
    aborted,
    deadlocks,
    timeouts,
    waitSumMs,
    waitCount,
    tpsD: state.tpsD * TPS_DECAY + commitsTick,
    lastCycle,
    victimCounts,
    events,
    eventSeq,
  };
}

function waitEdgesOf(state: DeadlockState): WaitForEdge[] {
  const out: WaitForEdge[] = [];
  for (const t of state.txns) {
    if (t.status !== "waiting") continue;
    const holder = state.holders[t.waitingRow] ?? -1;
    if (holder >= 0) out.push({ waiter: t.id, holder, row: t.waitingRow });
  }
  return out;
}

function snapshot(state: DeadlockState, tickIndex: number, timeMs: number, input: LabRunInput): LabSnapshot<DeadlockDetail> {
  const d = dims(input);
  let ongoingSum = 0;
  let ongoing = 0;
  for (const t of state.txns) {
    if (t.status === "waiting") {
      ongoingSum += timeMs - t.waitStartMs;
      ongoing += 1;
    }
  }
  const waitDen = state.waitCount + ongoing;
  const metrics: Record<string, number> = {
    committed: state.committed,
    aborted: state.aborted,
    deadlocksDetected: state.deadlocks,
    avgLockWaitMs: waitDen > 0 ? (state.waitSumMs + ongoingSum) / waitDen : 0,
    throughputTps: (state.tpsD * (1 - TPS_DECAY)) / (input.tickMs / 1000),
    activeWaits: ongoing,
  };

  const waitForEdges = waitEdgesOf(state);
  const cycleVisible = state.lastCycle !== null && timeMs - state.lastCycle.atMs < CYCLE_SHOW_MS;
  const cycleKeys = new Set(cycleVisible ? state.lastCycle!.edges.map((e) => `t${e.waiter}-r${e.row}`) : []);

  const n = state.txns.length;
  const rows = state.holders.length;
  const nodes: SchematicNode[] = [];
  state.txns.forEach((t, i) => {
    const health = t.status === "rolled-back" ? "offline" : t.status === "waiting" ? "degraded" : "healthy";
    nodes.push({
      id: `t${t.id}`,
      label: `T${t.id}`,
      kind: "transaction",
      x: n === 1 ? 0.5 : 0.06 + (0.88 * i) / (n - 1),
      // Stagger dense rows onto two lines so cards stay readable.
      y: n > 5 ? (i % 2 === 0 ? 0.04 : 0.3) : 0.18,
      health,
      utilization: Math.min(1, t.held.length / Math.max(1, t.script.length)),
      badges: [
        { label: "state", value: t.status, tone: t.status === "waiting" ? "warn" : t.status === "rolled-back" ? "bad" : t.status === "committed" ? "good" : "neutral" },
        { label: "locks", value: String(t.held.length) },
        { label: "aborts", value: String(t.aborts) },
      ],
    });
  });
  for (let r = 0; r < rows; r++) {
    const q = state.queues[r]!;
    const holder = state.holders[r]!;
    nodes.push({
      id: `r${r}`,
      label: `Row ${r}`,
      kind: "row",
      x: rows === 1 ? 0.5 : 0.04 + (0.92 * r) / (rows - 1),
      y: rows > 5 ? (r % 2 === 0 ? 0.7 : 0.96) : 0.82,
      health: q.length > 0 ? "degraded" : "healthy",
      utilization: holder >= 0 ? Math.min(1, 0.4 + q.length * 0.2) : 0,
      badges: [{ label: "holder", value: holder >= 0 ? `T${holder}` : "free" }, { label: "queue", value: String(q.length) }],
    });
  }

  const edgeMap = new Map<string, SchematicEdge>();
  for (const t of state.txns) {
    for (const r of t.held) {
      const id = `t${t.id}-r${r}`;
      edgeMap.set(id, { id, sourceId: `t${t.id}`, targetId: `r${r}`, label: "holds", state: "active" });
    }
    if (t.status === "waiting") {
      const id = `t${t.id}-r${t.waitingRow}`;
      edgeMap.set(id, { id, sourceId: `t${t.id}`, targetId: `r${t.waitingRow}`, label: "waits", state: "waiting" });
    }
  }
  for (const key of cycleKeys) {
    const e = state.lastCycle!.edges.find((x) => `t${x.waiter}-r${x.row}` === key)!;
    edgeMap.set(key, { id: key, sourceId: `t${e.waiter}`, targetId: `r${e.row}`, label: "deadlock", state: "cycle" });
  }
  const edges = [...edgeMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  const packets: SchematicPacket[] = edges.map((e, i) => ({
    id: `p-${tickIndex}-${e.id}`,
    edgeId: e.id,
    progress: (((tickIndex * 0.11 + i * 0.13) % 1) + 1) % 1,
    direction: "forward",
    status: e.state === "cycle" ? "dropped" : e.state === "waiting" ? "delayed" : "healthy",
  }));
  const schematic: SchematicFrame = { timeMs, nodes, edges, packets };

  const txnViews: DeadlockTxnView[] = state.txns.map((t) => {
    const waiting = t.status === "waiting";
    const holder = waiting ? (state.holders[t.waitingRow] ?? -1) : -1;
    return {
      id: t.id,
      status: t.status,
      script: t.script,
      progress: t.pos,
      held: t.held,
      waitingForRow: waiting ? t.waitingRow : null,
      waitingOnTxn: holder >= 0 ? holder : null,
      commits: t.commits,
      aborts: t.aborts,
      attempt: t.attempt,
    };
  });

  return {
    timeMs,
    tickIndex,
    metrics,
    schematic,
    recentEvents: state.events,
    detail: {
      txns: txnViews,
      rows: state.holders.map((h, row) => ({ row, holder: h >= 0 ? h : null, queue: state.queues[row]! })),
      waitForEdges,
      lastCycle: state.lastCycle,
      victimCounts: state.victimCounts,
      timeouts: state.timeouts,
      victimPolicy: d.victimPolicy,
      consistentOrdering: d.ordered,
    },
  };
}

export const deadlockKernel: LabKernel<DeadlockState, DeadlockDetail> = {
  id: "deadlock",
  parameterIds: [
    "transactionCount",
    "rowCount",
    "hotRows",
    "locksPerTxn",
    "lockHoldMs",
    "detectionIntervalMs",
    "lockTimeoutMs",
    "victimPolicy",
    "consistentLockOrdering",
  ],
  chaosActions: ["CONTENTION_BURST", "SLOW_TRANSACTION"],
  metricIds: ["committed", "aborted", "deadlocksDetected", "avgLockWaitMs", "throughputTps", "activeWaits"],
  init,
  step,
  snapshot,
};
