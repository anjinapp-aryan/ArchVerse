/**
 * Phase 13 - Flow engine: deterministic discrete-event execution of an
 * ExecutionGraph (see docs/phases/PHASE_13_EXECUTION_PLAN.md sections 2-5).
 *
 * Determinism rules
 * - Integer microsecond clock; events ordered by (timeUs, seq) in a binary heap.
 * - One seeded RNG stream. Draw order: at start, one inter-arrival draw; at each
 *   arrival event: inter-arrival draw, operation draw, key draw (key sampler);
 *   at each service start: service-time draw, then application-error draw.
 * - Every iteration is over arrays in document order. No Map/Set iteration.
 * - Faults other than cache flushes are pure functions of time.
 *
 * Telemetry is stored per bucket as mergeable counters and log-spaced latency
 * histograms plus boundary snapshots (pool integrals and gauges), so any seek
 * is answered from immutable data by flowWindowAt.
 */

import { createSeededRng } from "../prng";
import {
  createCacheModel,
  createKeySampler,
  createReplicationModel,
  createServerPool,
  createWeightedPicker,
  shardForKey,
} from "./flowComponents";
import { checkExecutionGraph } from "./flowGraph";
import { createPartitionedTopic, createWorkQueue } from "./flowMessaging";
import type {
  CacheModel,
  Delivery,
  MessageChannel,
  ReplicationModel,
  ServerPool,
  WeightedPicker,
} from "./flowModelContracts";
import {
  FLOW_ENGINE_VERSION,
  FLOW_LIMITS,
  FlowGraphError,
  type ArchitectureTelemetry,
  type CacheTelemetry,
  type ComponentTelemetry,
  type ConsumerGroupTelemetry,
  type DatabaseTelemetry,
  type EdgeTelemetry,
  type ExecutionGraph,
  type FlowBucketStore,
  type FlowEdgeMode,
  type FlowFailureReason,
  type FlowFault,
  type FlowNodeSpec,
  type FlowOperation,
  type FlowRoutingPolicy,
  type FlowRunOptions,
  type FlowRunResult,
  type FlowSeries,
  type FlowSpan,
  type FlowWindowTelemetry,
  type FlowWorkload,
  type LatencySummary,
  type MessageTrace,
  type MessagingTelemetry,
  type RequestTrace,
  type SpanOutcome,
  type StoragePoolTelemetry,
} from "./flowTypes";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const REASONS: readonly FlowFailureReason[] = [
  "queue_full",
  "node_down",
  "edge_severed",
  "timeout",
  "app_error",
  "downstream_failure",
  "overload",
  "max_depth",
  "backlog_full",
];
const NR = REASONS.length;
const R_QUEUE_FULL = 0;
const R_NODE_DOWN = 1;
const R_SEVERED = 2;
const R_TIMEOUT = 3;
const R_APP_ERROR = 4;
const R_DOWNSTREAM = 5;
const R_OVERLOAD = 6;
const R_MAX_DEPTH = 7;
const R_BACKLOG = 8;

const DEFAULT_BUCKET_MS = 500;
const DEFAULT_WINDOW_MS = 2000;
const STORAGE_WRITE_FACTOR = 1.5;
const REPLICA_APPLY_FACTOR = 0.2;
const MAX_TRACE_MESSAGES = 60;

// Event kinds
const EV_ARRIVAL = 0;
const EV_CALL_ARRIVE = 1;
const EV_SERVICE_END = 2;
const EV_RESPONSE = 3;
const EV_TIMEOUT = 4;
const EV_WAKE = 5;
const EV_FLUSH = 6;

// ---------------------------------------------------------------------------
// Latency histograms (log-spaced, mergeable)
// ---------------------------------------------------------------------------

const NBINS = 128;
const HIST_LO_MS = 0.05;
const HIST_HI_MS = 120_000;
const LOG_RATIO = Math.log(HIST_HI_MS / HIST_LO_MS) / (NBINS - 2);
const BIN_UPPER_MS: number[] = (() => {
  const out: number[] = [];
  for (let i = 0; i < NBINS - 1; i++) out.push(HIST_LO_MS * Math.exp(LOG_RATIO * i));
  return out;
})();

interface Hist {
  bins: Uint32Array;
  count: number;
  sumUs: number;
  minUs: number;
  maxUs: number;
}

function newHist(): Hist {
  return { bins: new Uint32Array(NBINS), count: 0, sumUs: 0, minUs: Infinity, maxUs: 0 };
}

function binOf(ms: number): number {
  if (ms <= HIST_LO_MS) return 0;
  const i = Math.ceil(Math.log(ms / HIST_LO_MS) / LOG_RATIO);
  return i >= NBINS - 1 ? NBINS - 1 : i;
}

function histAdd(arr: (Hist | null)[], idx: number, valueUs: number): void {
  let h = arr[idx]!;
  if (h === null) {
    h = newHist();
    arr[idx] = h;
  }
  const v = valueUs < 0 ? 0 : valueUs;
  h.bins[binOf(v / 1000)]!++;
  h.count++;
  h.sumUs += v;
  if (v < h.minUs) h.minUs = v;
  if (v > h.maxUs) h.maxUs = v;
}

function histMergeInto(target: Hist, src: Hist | null): void {
  if (src === null || src.count === 0) return;
  for (let i = 0; i < NBINS; i++) target.bins[i]! += src.bins[i]!;
  target.count += src.count;
  target.sumUs += src.sumUs;
  if (src.minUs < target.minUs) target.minUs = src.minUs;
  if (src.maxUs > target.maxUs) target.maxUs = src.maxUs;
}

function histPercentileMs(h: Hist, q: number): number {
  const target = q * h.count;
  let cum = 0;
  for (let i = 0; i < NBINS; i++) {
    const c = h.bins[i]!;
    if (c === 0) continue;
    if (cum + c >= target) {
      const lower = i === 0 ? 0 : BIN_UPPER_MS[i - 1]!;
      const upper = i === NBINS - 1 ? Math.max(h.maxUs / 1000, lower) : BIN_UPPER_MS[i]!;
      const frac = c === 0 ? 0 : (target - cum) / c;
      const v = lower + (upper - lower) * Math.min(1, Math.max(0, frac));
      return Math.min(h.maxUs / 1000, Math.max(h.minUs / 1000, v));
    }
    cum += c;
  }
  return h.maxUs / 1000;
}

function summarize(h: Hist): LatencySummary {
  if (h.count === 0) {
    return { count: 0, meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null };
  }
  return {
    count: h.count,
    meanMs: h.sumUs / h.count / 1000,
    p50Ms: histPercentileMs(h, 0.5),
    p95Ms: histPercentileMs(h, 0.95),
    p99Ms: histPercentileMs(h, 0.99),
    maxMs: h.maxUs / 1000,
  };
}

function mergeRange(arr: readonly (Hist | null)[], stride: number, offset: number, first: number, last: number): Hist {
  const out = newHist();
  for (let b = first; b <= last; b++) histMergeInto(out, arr[b * stride + offset]!);
  return out;
}

// ---------------------------------------------------------------------------
// Binary min-heap keyed (timeUs, seq)
// ---------------------------------------------------------------------------

interface Ev {
  t: number;
  seq: number;
  kind: number;
  span: Span | null;
  x: number;
  y: number;
}

class EventHeap {
  private a: Ev[] = [];
  get size(): number {
    return this.a.length;
  }
  peek(): Ev {
    return this.a[0]!;
  }
  push(e: Ev): void {
    const a = this.a;
    let i = a.length;
    a.push(e);
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pe = a[p]!;
      if (pe.t < e.t || (pe.t === e.t && pe.seq < e.seq)) break;
      a[i] = pe;
      i = p;
    }
    a[i] = e;
  }
  pop(): Ev {
    const a = this.a;
    const top = a[0]!;
    const last = a.pop() as Ev;
    const n = a.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        const r = c + 1;
        if (r < n && (a[r]!.t < a[c]!.t || (a[r]!.t === a[c]!.t && a[r]!.seq < a[c]!.seq))) c = r;
        const ce = a[c]!;
        if (last.t < ce.t || (last.t === ce.t && last.seq < ce.seq)) break;
        a[i] = ce;
        i = c;
      }
      a[i] = last;
    }
    return top;
  }
}

// ---------------------------------------------------------------------------
// Fault windows
// ---------------------------------------------------------------------------

interface TimeWindow {
  s: number;
  e: number;
  m: number;
}

function windowsFor(faults: readonly FlowFault[], kind: FlowFault["kind"], targetId: string | null): TimeWindow[] {
  const out: TimeWindow[] = [];
  for (const f of faults) {
    if (f.kind !== kind) continue;
    if (targetId !== null && !("targetId" in f && f.targetId === targetId)) continue;
    const s = Math.round(Math.max(0, f.startMs) * 1000);
    const dur = "durationMs" in f ? f.durationMs : 0;
    const e = Number.isFinite(dur) ? s + Math.round(Math.max(0, dur) * 1000) : Infinity;
    const m = "multiplier" in f ? f.multiplier : 1;
    out.push({ s, e, m });
  }
  return out;
}

function inWindow(ws: readonly TimeWindow[], t: number): boolean {
  for (let i = 0; i < ws.length; i++) if (t >= ws[i]!.s && t < ws[i]!.e) return true;
  return false;
}

function multAt(ws: readonly TimeWindow[], t: number): number {
  let m = 1;
  for (let i = 0; i < ws.length; i++) if (t >= ws[i]!.s && t < ws[i]!.e) m *= ws[i]!.m;
  return m;
}

// ---------------------------------------------------------------------------
// Internal runtime structures
// ---------------------------------------------------------------------------

interface TraceRec {
  requestId: number;
  op: number;
  key: number;
  startUs: number;
  endUs: number;
  outcome: "ok" | "failed" | "pending";
  failure: number;
  spans: Span[];
  messages: MsgTraceRec[];
  truncated: boolean;
}

interface MsgTraceRec {
  messageId: number;
  brokerNode: number;
  edge: number;
  partition: number;
  offset: number;
  publishedUs: number;
  attempts: number;
  completedUs: number;
  outcome: "acked" | "dead_letter" | "dropped" | "pending";
}

interface MsgRec {
  id: number;
  key: number;
  op: number;
  hop: number;
  publishedUs: number;
  remaining: number;
  traceRecs: MsgTraceRec[];
}

interface Ctx {
  isMessage: boolean;
  id: number;
  op: number;
  key: number;
  startUs: number;
  asyncHop: number;
  trace: TraceRec | null;
  // message contexts
  rec: MsgRec | null;
  delivery: Delivery | null;
  brokerNode: number;
  consumer: number;
}

class Span {
  id = 0;
  ctx: Ctx;
  parent: Span | null;
  edge: number;
  node: number;
  depth: number;
  sentUs: number;
  arriveUs = -1;
  startUs = -1;
  endUs = -1;
  svcEndUs = -1;
  settleUs = -1;
  settled = false;
  // caller-observed result
  outcome: 0 | 1 | 2 = 0; // 0 pending,1 ok,2 failed/timeout
  timedOut = false;
  failure = -1;
  rootCause = -1;
  // node-side
  responded = false;
  joinDone = false;
  pool = -2;
  gpool = -1;
  errorFlag = false;
  cache: 0 | 1 | 2 | 3 = 0; // 0 none,1 hit,2 miss,3 bypass
  fillOnOk = false;
  stale = -1; // -1 n/a, 0 fresh, 1 stale
  policy: FlowRoutingPolicy | null = null;
  kids: number[] = [];
  nextKid = 0;
  outstanding = 0;
  failedKids = 0;
  degraded = false;
  hadKids = false;
  constructor(ctx: Ctx, parent: Span | null, edge: number, node: number, depth: number, sentUs: number) {
    this.ctx = ctx;
    this.parent = parent;
    this.edge = edge;
    this.node = node;
    this.depth = depth;
    this.sentUs = sentUs;
  }
}

interface NodeRT {
  idx: number;
  spec: FlowNodeSpec;
  isClient: boolean;
  isStorage: boolean;
  poolBase: number;
  poolCount: number;
  slots: number;
  syncOut: number[];
  eligPos: [number[], number[]];
  skipPos: [number[], number[]];
  picker: WeightedPicker | null;
  cache: CacheModel | null;
  repl: ReplicationModel | null;
  replLagMs: number;
  replTargets: number[];
  channel: MessageChannel | null;
  consumeEdges: number[];
  consumePicker: WeightedPicker | null;
  groupBusy: Uint8Array[];
  groupBusyCount: number[];
  groupBusyInt: number[];
  groupBusyLast: number[];
  rr: number;
  /** Scheduled consumer wake times not yet processed. */
  pendingWakes: Set<number>;
  kill: TimeWindow[];
  lat: TimeWindow[];
  hasDownstream: boolean;
  callTimeoutUs: number;
  replicas: number;
}

// Snapshot payloads
interface MsgSnap {
  end: number[];
  backlog: number[];
  dlq: number;
}
interface GrpSnap {
  lag: number;
  committed: number[];
}

interface NodeMeta {
  id: string;
  kind: string;
  behavior: FlowNodeSpec["behavior"];
  queueCapacity: number;
  poolBase: number;
  poolCount: number;
  slots: number;
  cacheCapacity: number;
  hasDownstream: boolean;
  replLagMs: number | null;
  hasChannel: boolean;
  backlogCapacity: number;
  consumeEdges: number[];
  consumers: number;
  isQueue: boolean;
  hasReplicaReads: boolean;
}

interface EdgeMeta {
  id: string;
  mode: FlowEdgeMode;
  source: number;
  target: number;
}

/** Everything flowWindowAt needs; immutable after the run. */
interface FlowData {
  N: number;
  E: number;
  B: number;
  P: number;
  bucketMs: number;
  bucketUs: number;
  simulatedUs: number;
  nodes: NodeMeta[];
  edges: EdgeMeta[];
  poolSlots: number[];
  poolNode: number[];
  poolLocal: number[];
  // request level
  reqOffered: Int32Array;
  reqCompleted: Int32Array;
  reqFailed: Int32Array;
  reqFailR: Int32Array;
  reqE2E: (Hist | null)[];
  // node level
  nodeArr: Int32Array;
  nodeOk: Int32Array;
  nodeFail: Int32Array;
  nodeFailR: Int32Array;
  nodeMaxQ: Int32Array;
  nodeLat: (Hist | null)[];
  waitSumUs: Float64Array;
  waitCnt: Int32Array;
  svcSumUs: Float64Array;
  svcCnt: Int32Array;
  dbReads: Int32Array;
  dbWrites: Int32Array;
  replReads: Int32Array;
  staleReads: Int32Array;
  dbReadLat: (Hist | null)[];
  dbWriteLat: (Hist | null)[];
  replLag: (Hist | null)[];
  poolReq: Int32Array;
  msgPublished: Int32Array;
  msgRejected: Int32Array;
  // edge level
  edgeSent: Int32Array;
  edgeOk: Int32Array;
  edgeFail: Int32Array;
  edgeTimeout: Int32Array;
  edgeSkip: Int32Array;
  edgeLat: (Hist | null)[];
  gRetries: Int32Array;
  gDead: Int32Array;
  gDropped: Int32Array;
  // snapshots (index k = boundary 0..B)
  snapBusy: Float64Array;
  snapWait: Float64Array;
  snapQ: Int32Array;
  snapDown: Uint8Array;
  snapLive: Int32Array;
  snapCache: Int32Array;
  snapReplBacklog: Int32Array;
  snapGroupBusy: Float64Array;
  snapMsg: (MsgSnap | null)[];
  snapGrp: (GrpSnap | null)[];
  // consumer counts per consume edge for group telemetry
  groupAssignment: (number[] | null)[];
}

const CACHE_FIELDS = 8; // lookups, hits, misses, evictions, expirations, invalidations, flushes, entries

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function runFlowSimulation(
  graph: ExecutionGraph,
  workload: FlowWorkload,
  faults: readonly FlowFault[] = [],
  options: FlowRunOptions = {},
): FlowRunResult {
  const check = checkExecutionGraph(graph);
  if (!check.ok) {
    throw new FlowGraphError(check.issues.filter((i) => i.severity === "error"));
  }

  // ---- sanitize workload ----
  const durationMs = Math.min(
    FLOW_LIMITS.maxDurationMs,
    Math.max(0, Number.isFinite(workload.durationMs) ? workload.durationMs : 0),
  );
  const rps = Number.isFinite(workload.rps) ? Math.max(0, workload.rps) : 0;
  const readRatio = Number.isFinite(workload.readRatio) ? Math.min(1, Math.max(0, workload.readRatio)) : 1;
  const keySpace = Math.max(1, Math.floor(Number.isFinite(workload.keySpace) ? workload.keySpace : 1));
  const zipf = Number.isFinite(workload.zipfSkew) ? Math.max(0, workload.zipfSkew) : 0;
  const durationUs = Math.round(durationMs * 1000);
  const untilMs = options.untilMs === undefined ? durationMs : Math.max(0, Math.min(options.untilMs, durationMs));
  let horizonUs = Math.round(untilMs * 1000);
  const maxEvents = Math.max(1, options.maxEvents ?? FLOW_LIMITS.maxEvents);

  // ---- buckets ----
  let bucketMs = Math.max(1, Math.round(options.bucketMs ?? DEFAULT_BUCKET_MS));
  if (Math.ceil(durationMs / bucketMs) > FLOW_LIMITS.maxBuckets) {
    bucketMs = Math.ceil(durationMs / FLOW_LIMITS.maxBuckets);
  }
  const bucketUs = bucketMs * 1000;
  let B = Math.max(1, Math.ceil(horizonUs / bucketUs));

  // ---- graph indexing ----
  const nodes = graph.nodes;
  const edges = graph.edges;
  const N = nodes.length;
  const E = edges.length;
  const nodeIndex = new Map<string, number>();
  nodes.forEach((n, i) => nodeIndex.set(n.id, i));
  const edgeIndex = new Map<string, number>();
  edges.forEach((e, i) => edgeIndex.set(e.id, i));
  const eSrc: number[] = [];
  const eDst: number[] = [];
  const eLatUs: number[] = [];
  const eTimeoutUs: number[] = [];
  const eOptional: boolean[] = [];
  const eMode: FlowEdgeMode[] = [];
  const eSever: TimeWindow[][] = [];
  for (let i = 0; i < E; i++) {
    const e = edges[i]!;
    const s = nodeIndex.get(e.source) as number;
    const t = nodeIndex.get(e.target) as number;
    eSrc.push(s);
    eDst.push(t);
    eLatUs.push(Math.round(e.latencyMs * 1000));
    const tmo = e.timeoutMs ?? nodes[s]!.callTimeoutMs;
    eTimeoutUs.push(tmo !== undefined && tmo > 0 ? Math.round(tmo * 1000) : 0);
    eOptional.push(e.optional);
    eMode.push(e.mode);
    eSever.push(windowsFor(faults, "sever-edge", e.id));
  }

  const rng = createSeededRng(workload.seed);
  const keyFn = createKeySampler(keySpace, zipf, rng);

  // ---- node runtime ----
  const rts: NodeRT[] = [];
  const pools: ServerPool[] = [];
  const poolSlotsArr: number[] = [];
  const poolNode: number[] = [];
  const poolLocal: number[] = [];
  let clientIdx = 0;
  const replTargetSet = new Set<number>();
  for (let i = 0; i < E; i++) if (eMode[i]! === "replication") replTargetSet.add(eDst[i]!);

  for (let i = 0; i < N; i++) {
    const spec = nodes[i]!;
    const isClient = spec.behavior === "client";
    if (isClient) clientIdx = i;
    const isStorage = spec.behavior === "database" || spec.behavior === "replica-set" || spec.behavior === "shard-ring";
    const slots = Math.max(1, Math.floor(spec.concurrency));
    const qcap = Math.max(0, Math.floor(spec.queueCapacity));
    let poolCount = 1;
    let replicas = 0;
    if (isClient) poolCount = 0;
    else if (spec.behavior === "replica-set") {
      replicas = Math.max(1, Math.floor(spec.storage?.partitions ?? 1));
      poolCount = 1 + replicas;
    } else if (spec.behavior === "shard-ring") {
      poolCount = Math.max(1, Math.floor(spec.storage?.partitions ?? 1));
    }
    const poolBase = pools.length;
    for (let p = 0; p < poolCount; p++) {
      pools.push(createServerPool(slots, qcap));
      poolSlotsArr.push(slots);
      poolNode.push(i);
      poolLocal.push(spec.behavior === "replica-set" ? p - 1 : p);
    }
    const syncOut: number[] = [];
    const replTargets: number[] = [];
    const consumeEdges: number[] = [];
    for (let e = 0; e < E; e++) {
      if (eSrc[e] !== i) continue;
      if (eMode[e]! === "sync" || eMode[e]! === "publish") syncOut.push(e);
      else if (eMode[e]! === "replication") replTargets.push(e);
      else if (eMode[e]! === "consume") consumeEdges.push(e);
    }
    const eligPos: [number[], number[]] = [[], []];
    const skipPos: [number[], number[]] = [[], []];
    for (let p = 0; p < syncOut.length; p++) {
      const c = edges[syncOut[p]!]!.condition;
      for (let op = 0; op < 2; op++) {
        const opName: FlowOperation = op === 0 ? "read" : "write";
        if (c === "always" || c === opName) eligPos[op]!.push(p);
        else skipPos[op]!.push(p);
      }
    }
    const picker = syncOut.length > 1 ? createWeightedPicker(syncOut.map((e) => Math.max(1, edges[e]!.weight))) : null;

    let cache: CacheModel | null = null;
    if (spec.behavior === "cache") {
      cache = createCacheModel(Math.max(0, Math.floor(spec.cache?.capacity ?? 0)), Math.max(0, spec.cache?.ttlMs ?? 0));
    }
    let repl: ReplicationModel | null = null;
    const lagMs = spec.storage?.replicationLagMs ?? 0;
    if (spec.behavior === "replica-set" || (isStorage && replTargetSet.has(i))) {
      repl = createReplicationModel(lagMs, spec.serviceMs * REPLICA_APPLY_FACTOR);
    }

    let channel: MessageChannel | null = null;
    let consumePicker: WeightedPicker | null = null;
    const groupBusy: Uint8Array[] = [];
    const isChannelNode = spec.behavior === "broker" || spec.behavior === "queue";
    const msg = spec.messaging;
    const consumers = Math.max(1, Math.floor(msg?.consumersPerGroup ?? 1));
    if (isChannelNode && consumeEdges.length > 0) {
      const common = {
        partitions: spec.behavior === "queue" ? 1 : Math.max(1, Math.floor(msg?.partitions ?? 1)),
        backlogCapacity: Math.max(0, Math.floor(msg?.backlogCapacity ?? 1000)),
        maxRetries: Math.max(0, Math.floor(msg?.maxRetries ?? 3)),
        retryBackoffMs: msg?.retryBackoffMs ?? 100,
        deadLetter: msg?.deadLetter ?? true,
      };
      if (spec.behavior === "queue") {
        channel = createWorkQueue({ ...common, groupConsumers: [consumers] });
        if (consumeEdges.length > 1) {
          consumePicker = createWeightedPicker(consumeEdges.map((e) => Math.max(1, edges[e]!.weight)));
        }
        groupBusy.push(new Uint8Array(consumers));
      } else {
        channel = createPartitionedTopic({ ...common, groupConsumers: consumeEdges.map(() => consumers) });
        for (let g = 0; g < consumeEdges.length; g++) groupBusy.push(new Uint8Array(consumers));
      }
    }

    rts.push({
      idx: i,
      spec,
      isClient,
      isStorage,
      poolBase,
      poolCount,
      slots,
      syncOut,
      eligPos,
      skipPos,
      picker,
      cache,
      repl,
      replLagMs: lagMs,
      replTargets,
      channel,
      consumeEdges,
      consumePicker,
      groupBusy,
      groupBusyCount: groupBusy.map(() => 0),
      groupBusyInt: groupBusy.map(() => 0),
      groupBusyLast: groupBusy.map(() => 0),
      rr: 0,
      pendingWakes: new Set<number>(),
      kill: windowsFor(faults, "kill-node", spec.id),
      lat: windowsFor(faults, "latency", spec.id),
      hasDownstream: syncOut.length > 0,
      callTimeoutUs: spec.callTimeoutMs !== undefined && spec.callTimeoutMs > 0 ? Math.round(spec.callTimeoutMs * 1000) : 0,
      replicas,
    });
  }
  const P = pools.length;
  const trafficWindows = windowsFor(faults, "traffic-spike", null);
  /** Earliest end of an active zero-rate spike window covering t; t when none, Infinity when open-ended. */
  const trafficWindowEndAt = (t: number): number => {
    let end = Infinity;
    let found = false;
    for (const w of trafficWindows) {
      if (t >= w.s && t < w.e && !(w.m > 0)) {
        found = true;
        if (w.e < end) end = w.e;
      }
    }
    return found ? end : t;
  };

  // ---- data arrays ----
  const nullArr = (n: number): (Hist | null)[] => new Array<Hist | null>(n).fill(null);
  const BN = B * N;
  const BE = B * E;
  const data: FlowData = {
    N,
    E,
    B,
    P,
    bucketMs,
    bucketUs,
    simulatedUs: horizonUs,
    nodes: rts.map((r) => ({
      id: r.spec.id,
      kind: r.spec.kind,
      behavior: r.spec.behavior,
      queueCapacity: r.spec.queueCapacity,
      poolBase: r.poolBase,
      poolCount: r.poolCount,
      slots: r.slots,
      cacheCapacity: r.cache ? r.cache.capacity : 0,
      hasDownstream: r.hasDownstream,
      replLagMs: r.repl ? r.replLagMs : null,
      hasChannel: r.channel !== null,
      backlogCapacity: r.spec.messaging?.backlogCapacity ?? 0,
      consumeEdges: r.consumeEdges,
      consumers: Math.max(1, Math.floor(r.spec.messaging?.consumersPerGroup ?? 1)),
      isQueue: r.spec.behavior === "queue",
      hasReplicaReads: r.repl !== null,
    })),
    edges: edges.map((e, i) => ({ id: e.id, mode: e.mode, source: eSrc[i]!, target: eDst[i]! })),
    poolSlots: poolSlotsArr,
    poolNode,
    poolLocal,
    reqOffered: new Int32Array(B),
    reqCompleted: new Int32Array(B),
    reqFailed: new Int32Array(B),
    reqFailR: new Int32Array(B * NR),
    reqE2E: nullArr(B),
    nodeArr: new Int32Array(BN),
    nodeOk: new Int32Array(BN),
    nodeFail: new Int32Array(BN),
    nodeFailR: new Int32Array(BN * NR),
    nodeMaxQ: new Int32Array(BN),
    nodeLat: nullArr(BN),
    waitSumUs: new Float64Array(BN),
    waitCnt: new Int32Array(BN),
    svcSumUs: new Float64Array(BN),
    svcCnt: new Int32Array(BN),
    dbReads: new Int32Array(BN),
    dbWrites: new Int32Array(BN),
    replReads: new Int32Array(BN),
    staleReads: new Int32Array(BN),
    dbReadLat: nullArr(BN),
    dbWriteLat: nullArr(BN),
    replLag: nullArr(BN),
    poolReq: new Int32Array(B * P),
    msgPublished: new Int32Array(BN),
    msgRejected: new Int32Array(BN),
    edgeSent: new Int32Array(BE),
    edgeOk: new Int32Array(BE),
    edgeFail: new Int32Array(BE),
    edgeTimeout: new Int32Array(BE),
    edgeSkip: new Int32Array(BE),
    edgeLat: nullArr(BE),
    gRetries: new Int32Array(BE),
    gDead: new Int32Array(BE),
    gDropped: new Int32Array(BE),
    snapBusy: new Float64Array((B + 1) * P),
    snapWait: new Float64Array((B + 1) * P),
    snapQ: new Int32Array((B + 1) * P),
    snapDown: new Uint8Array((B + 1) * N),
    snapLive: new Int32Array(B + 1),
    snapCache: new Int32Array((B + 1) * N * CACHE_FIELDS),
    snapReplBacklog: new Int32Array((B + 1) * N),
    snapGroupBusy: new Float64Array((B + 1) * E),
    snapMsg: new Array<MsgSnap | null>((B + 1) * N).fill(null),
    snapGrp: new Array<GrpSnap | null>((B + 1) * E).fill(null),
    groupAssignment: new Array<number[] | null>(E).fill(null),
  };
  for (const r of rts) {
    if (r.channel) {
      for (let gi = 0; gi < r.consumeEdges.length; gi++) {
        const g = r.spec.behavior === "queue" ? 0 : gi;
        data.groupAssignment[r.consumeEdges[gi]!] = Array.from(r.channel.assignment(g));
      }
    }
  }

  // ---- engine state ----
  const heap = new EventHeap();
  let seq = 0;
  let eventCount = 0;
  let liveRequests = 0;
  let nextSpanId = 1;
  let nextReqId = 0;
  let nextMsgId = 1;
  const queuedSpans = new Map<number, Span>();
  const messages = new Map<number, MsgRec>();
  const traces: TraceRec[] = [];
  const expectedRequests = rps * (durationMs / 1000);
  const traceEvery = Math.max(
    1,
    Math.floor(options.traceEvery ?? Math.floor(expectedRequests / FLOW_LIMITS.maxTraces)),
  );

  const bk = (t: number): number => {
    const b = Math.floor(t / bucketUs);
    return b >= B ? B - 1 : b;
  };

  const schedule = (t: number, kind: number, span: Span | null, x: number, y: number): void => {
    heap.push({ t, seq: seq++, kind, span, x, y });
  };

  const isDown = (r: NodeRT, t: number): boolean => inWindow(r.kill, t);

  // ---- boundary snapshots ----
  let nextBoundary = 0;
  const boundaryTime = (k: number): number => Math.min(k * bucketUs, horizonUs);

  const snapshot = (k: number): void => {
    const t = boundaryTime(k);
    for (let p = 0; p < P; p++) {
      const pool = pools[p]!;
      const ig = pool.integrals(t);
      data.snapBusy[k * P + p] = ig.busySlotUs;
      data.snapWait[k * P + p] = ig.waitingItemUs;
      data.snapQ[k * P + p] = pool.waiting();
    }
    data.snapLive[k] = liveRequests;
    for (let n = 0; n < N; n++) {
      const r = rts[n]!;
      data.snapDown[k * N + n] = isDown(r, t) ? 1 : 0;
      if (r.cache) {
        const c = r.cache.counters();
        const o = (k * N + n) * CACHE_FIELDS;
        data.snapCache[o] = c.lookups;
        data.snapCache[o + 1] = c.hits;
        data.snapCache[o + 2] = c.misses;
        data.snapCache[o + 3] = c.evictions;
        data.snapCache[o + 4] = c.expirations;
        data.snapCache[o + 5] = c.invalidations;
        data.snapCache[o + 6] = c.flushes;
        data.snapCache[o + 7] = c.entries;
      }
      if (r.repl) data.snapReplBacklog[k * N + n] = r.repl.backlog(t);
      if (r.channel) {
        data.snapMsg[k * N + n] = {
          end: Array.from(r.channel.endOffsets()),
          backlog: Array.from(r.channel.backlog()),
          dlq: r.channel.deadLetterDepth(),
        };
        for (let gi = 0; gi < r.consumeEdges.length; gi++) {
          const g = r.spec.behavior === "queue" ? 0 : gi;
          advanceBusy(r, g, t);
          const e = r.consumeEdges[gi]!;
          data.snapGroupBusy[k * E + e] = r.groupBusyInt[g]!;
          const first = r.spec.behavior !== "queue" || gi === 0;
          data.snapGrp[k * E + e] = {
            lag: first ? r.channel.lag(g) : 0,
            committed: Array.from(r.channel.committedOffsets(g)),
          };
        }
      }
    }
  };

  const closeBoundaries = (t: number): void => {
    while (nextBoundary <= B && boundaryTime(nextBoundary) <= t) {
      snapshot(nextBoundary);
      nextBoundary++;
    }
  };

  function advanceBusy(r: NodeRT, g: number, t: number): void {
    const dt = t - r.groupBusyLast[g]!;
    if (dt > 0) {
      r.groupBusyInt[g]! += r.groupBusyCount[g]! * dt;
      r.groupBusyLast[g] = t;
    }
  }

  // ---- helpers ----
  const failBucket = (arr: Int32Array, base: number, reason: number): void => {
    arr[base * NR + reason]!++;
  };

  const recordNodeQueue = (r: NodeRT, t: number): void => {
    let w = 0;
    for (let p = 0; p < r.poolCount; p++) w += pools[r.poolBase + p]!.waiting();
    const i = bk(t) * N + r.idx;
    if (w > data.nodeMaxQ[i]!) data.nodeMaxQ[i] = w;
  };

  const newSpan = (ctx: Ctx, parent: Span | null, edge: number, node: number, depth: number, t: number): Span => {
    const s = new Span(ctx, parent, edge, node, depth, t);
    s.id = nextSpanId++;
    const tr = ctx.trace;
    if (tr !== null) {
      if (tr.spans.length < FLOW_LIMITS.maxSpansPerTrace) tr.spans.push(s);
      else tr.truncated = true;
    }
    return s;
  };

  // ---- core: sending calls ----
  const sendCall = (ctx: Ctx, parent: Span | null, edge: number, t: number): Span => {
    const depth = parent === null ? 1 : parent.depth + 1;
    const span = newSpan(ctx, parent, edge, eDst[edge]!, depth, t);
    data.edgeSent[bk(t) * E + edge]!++;
    if (depth > FLOW_LIMITS.maxCallDepth) {
      schedule(t, EV_RESPONSE, span, R_MAX_DEPTH + 1, R_MAX_DEPTH);
      return span;
    }
    if (inWindow(eSever[edge]!, t)) {
      schedule(t, EV_RESPONSE, span, R_SEVERED + 1, R_SEVERED);
      return span;
    }
    schedule(t + eLatUs[edge]!, EV_CALL_ARRIVE, span, 0, 0);
    if (eTimeoutUs[edge]! > 0) schedule(t + eTimeoutUs[edge]!, EV_TIMEOUT, span, 0, 0);
    return span;
  };

  const settleSpan = (span: Span, ok: boolean, reason: number, root: number, t: number, timedOut: boolean): void => {
    if (span.settled) return;
    span.settled = true;
    span.settleUs = t;
    span.outcome = ok ? 1 : 2;
    span.timedOut = timedOut;
    span.failure = ok ? -1 : reason;
    span.rootCause = ok ? -1 : root;
    if (span.edge >= 0) {
      const b = bk(t);
      const i = b * E + span.edge;
      if (ok) data.edgeOk[i]!++;
      else {
        data.edgeFail[i]!++;
        if (timedOut) data.edgeTimeout[i]!++;
      }
      if (eMode[span.edge] !== "consume") histAdd(data.edgeLat, i, t - span.sentUs);
    }
    if (span.parent !== null) onChildSettled(span.parent, span, ok, t);
    else if (span.edge >= 0) onDeliverySettled(span, ok, t);
    else completeRequest(span.ctx, ok, root, t);
  };

  const finishNode = (span: Span, ok: boolean, reason: number, root: number, t: number): void => {
    if (span.responded) return;
    span.responded = true;
    span.endUs = t;
    const r = rts[span.node]!;
    const b = bk(t);
    const ni = b * N + span.node;
    if (ok) data.nodeOk[ni]!++;
    else {
      data.nodeFail[ni]!++;
      failBucket(data.nodeFailR, ni, span.edge < 0 ? root : reason);
    }
    if (span.arriveUs >= 0 && !r.isClient) {
      histAdd(data.nodeLat, ni, t - span.arriveUs);
      if (ok && r.isStorage) {
        if (span.ctx.op === 0) histAdd(data.dbReadLat, ni, t - span.arriveUs);
        else histAdd(data.dbWriteLat, ni, t - span.arriveUs);
      }
    }
    if (ok && span.fillOnOk && span.hadKids && r.cache) r.cache.fill(span.ctx.key, t);
    if (span.edge < 0) {
      settleSpan(span, ok, reason, root, t, false);
      return;
    }
    schedule(t + eLatUs[span.edge]!, EV_RESPONSE, span, ok ? 0 : reason + 1, ok ? -1 : root);
  };

  const finishJoinOk = (span: Span, t: number): void => {
    span.joinDone = true;
    finishNode(span, true, -1, -1, t);
  };
  const finishJoinFail = (span: Span, root: number, t: number): void => {
    span.joinDone = true;
    finishNode(span, false, R_DOWNSTREAM, root, t);
  };

  // ---- routing (node-side downstream dispatch) ----
  const routeDownstream = (span: Span, t: number): void => {
    const r = rts[span.node]!;
    const op = span.ctx.op;
    const elig = r.eligPos[op]!;
    const skip = r.skipPos[op]!;
    if (skip.length > 0) {
      const b = bk(t);
      for (let i = 0; i < skip.length; i++) data.edgeSkip[b * E + r.syncOut[skip[i]!]!]!++;
    }
    if (elig.length === 0) {
      finishJoinOk(span, t);
      return;
    }
    span.hadKids = true;
    const policy = r.spec.routing;
    span.policy = policy;
    if (policy === "weighted") {
      let pos = elig[0]!;
      if (elig.length > 1 && r.picker !== null) pos = r.picker.pick(elig);
      span.kids = [r.syncOut[pos]!];
      span.outstanding = 1;
      sendCall(span.ctx, span, span.kids[0]!, t);
      return;
    }
    span.kids = elig.map((p) => r.syncOut[p]!);
    if (policy === "sequential") {
      span.nextKid = 1;
      span.outstanding = 1;
      sendCall(span.ctx, span, span.kids[0]!, t);
      return;
    }
    // fanout / first: parallel dispatch in edge order
    span.outstanding = span.kids.length;
    for (let i = 0; i < span.kids.length; i++) sendCall(span.ctx, span, span.kids[i]!, t);
  };

  function onChildSettled(parent: Span, child: Span, ok: boolean, t: number): void {
    if (parent.joinDone) return;
    const optional = eOptional[child.edge]!;
    parent.outstanding--;
    switch (parent.policy) {
      case "first": {
        if (ok) {
          finishJoinOk(parent, t);
        } else {
          parent.failedKids++;
          if (parent.failedKids >= parent.kids.length) finishJoinFail(parent, child.rootCause, t);
        }
        return;
      }
      case "sequential": {
        if (!ok) {
          if (!optional) {
            finishJoinFail(parent, child.rootCause, t);
            return;
          }
          parent.degraded = true;
        }
        if (parent.nextKid < parent.kids.length) {
          const e = parent.kids[parent.nextKid++]!;
          parent.outstanding++;
          sendCall(parent.ctx, parent, e, t);
        } else finishJoinOk(parent, t);
        return;
      }
      default: {
        // fanout and weighted
        if (!ok) {
          if (!optional) {
            finishJoinFail(parent, child.rootCause, t);
            return;
          }
          parent.degraded = true;
        }
        if (parent.outstanding <= 0) finishJoinOk(parent, t);
      }
    }
  }

  // ---- requests ----
  function completeRequest(ctx: Ctx, ok: boolean, root: number, t: number): void {
    liveRequests--;
    const b = bk(t);
    if (ok) {
      data.reqCompleted[b]!++;
      histAdd(data.reqE2E, b, t - ctx.startUs);
    } else {
      data.reqFailed[b]!++;
      data.reqFailR[b * NR + root]!++;
    }
    const tr = ctx.trace;
    if (tr !== null) {
      tr.endUs = t;
      tr.outcome = ok ? "ok" : "failed";
      tr.failure = ok ? -1 : root;
    }
  }

  // ---- service ----
  const startService = (span: Span, t: number): void => {
    const r = rts[span.node]!;
    const u1 = rng.next();
    const u2 = rng.next();
    let svc = r.spec.serviceMs * 1000 * (0.5 + u1);
    if (r.isStorage && span.ctx.op === 1) svc *= STORAGE_WRITE_FACTOR;
    if (r.lat.length > 0) svc *= multAt(r.lat, t);
    const svcUs = Math.max(0, Math.round(svc));
    span.startUs = t;
    span.errorFlag = u2 < r.spec.errorRate;
    const b = bk(t);
    const ni = b * N + span.node;
    data.waitSumUs[ni]! += t - span.arriveUs;
    data.waitCnt[ni]!++;
    schedule(t + svcUs, EV_SERVICE_END, span, svcUs, 0);
  };

  const onCallArrive = (span: Span, t: number): void => {
    const r = rts[span.node]!;
    const b = bk(t);
    span.arriveUs = t;
    data.nodeArr[b * N + span.node]!++;
    if (isDown(r, t)) {
      if (eMode[span.edge]! === "publish" && r.channel !== null) data.msgRejected[b * N + span.node]!++;
      finishNode(span, false, R_NODE_DOWN, R_NODE_DOWN, t);
      return;
    }
    let local = 0;
    const beh = r.spec.behavior;
    if (beh === "replica-set") {
      if (span.ctx.op === 1) local = 0;
      else {
        local = 1 + (r.rr % r.replicas);
        r.rr++;
      }
    } else if (beh === "shard-ring") {
      local = shardForKey(span.ctx.key, r.poolCount);
    }
    span.pool = local;
    span.gpool = r.poolBase + local;
    data.poolReq[b * P + span.gpool]!++;
    const res = pools[span.gpool]!.admit(span.id, t);
    if (res === "rejected") {
      finishNode(span, false, R_QUEUE_FULL, R_QUEUE_FULL, t);
    } else if (res === "start") {
      startService(span, t);
    } else {
      queuedSpans.set(span.id, span);
      recordNodeQueue(r, t);
    }
  };

  // Every distinct wake time is scheduled (wakes are idempotent). A pending
  // earlier wake must not swallow a later one (e.g. a second kill-window end).
  const scheduleWake = (n: number, t: number): void => {
    const r = rts[n]!;
    if (r.pendingWakes.has(t)) return;
    r.pendingWakes.add(t);
    schedule(t, EV_WAKE, null, n, 0);
  };

  const commitWrite = (r: NodeRT, span: Span, t: number): void => {
    const b = bk(t);
    const key = span.ctx.key;
    const record = (model: ReplicationModel, nodeIdx: number, edge: number): void => {
      const applyUs = model.commitWrite(key, t);
      const ab = Math.floor(applyUs / bucketUs);
      if (ab < B) {
        histAdd(data.replLag, ab * N + nodeIdx, applyUs - t);
        if (edge >= 0) {
          data.edgeOk[ab * E + edge]!++;
          histAdd(data.edgeLat, ab * E + edge, applyUs - t);
        }
      }
    };
    if (r.spec.behavior === "replica-set" && r.repl) record(r.repl, r.idx, -1);
    for (let i = 0; i < r.replTargets.length; i++) {
      const e = r.replTargets[i]!;
      data.edgeSent[b * E + e]!++;
      const target = rts[eDst[e]!]!;
      if (target.repl) record(target.repl, target.idx, e);
    }
  };

  const onServiceEnd = (span: Span, svcUs: number, t: number): void => {
    const r = rts[span.node]!;
    const b = bk(t);
    const ni = b * N + span.node;
    const next = pools[span.gpool]!.release(t);
    if (next !== null) {
      const ns = queuedSpans.get(next);
      if (ns !== undefined) {
        queuedSpans.delete(next);
        startService(ns, t);
      }
    }
    span.svcEndUs = t;
    data.svcSumUs[ni]! += svcUs;
    data.svcCnt[ni]!++;
    if (isDown(r, t)) {
      finishNode(span, false, R_NODE_DOWN, R_NODE_DOWN, t);
      return;
    }
    if (span.errorFlag) {
      finishNode(span, false, R_APP_ERROR, R_APP_ERROR, t);
      return;
    }
    const op = span.ctx.op;
    switch (r.spec.behavior) {
      case "cache": {
        const cache = r.cache as CacheModel;
        if (cache.capacity <= 0) {
          if (op === 0) span.cache = 3;
          routeDownstream(span, t);
        } else if (op === 0) {
          if (cache.lookup(span.ctx.key, t) === "hit") {
            span.cache = 1;
            finishJoinOk(span, t);
          } else {
            span.cache = 2;
            span.fillOnOk = true;
            routeDownstream(span, t);
          }
        } else {
          cache.invalidate(span.ctx.key);
          routeDownstream(span, t);
        }
        return;
      }
      case "database":
      case "replica-set":
      case "shard-ring": {
        if (op === 1) {
          data.dbWrites[ni]!++;
          commitWrite(r, span, t);
        } else {
          data.dbReads[ni]!++;
          if (r.repl !== null) {
            const stale = r.repl.isStale(span.ctx.key, t);
            span.stale = stale ? 1 : 0;
            data.replReads[ni]!++;
            if (stale) data.staleReads[ni]!++;
          }
        }
        routeDownstream(span, t);
        return;
      }
      case "broker":
      case "queue": {
        publish(r, span, t);
        return;
      }
      default:
        routeDownstream(span, t);
    }
  };

  // ---- messaging ----
  function publish(r: NodeRT, span: Span, t: number): void {
    const b = bk(t);
    const ni = b * N + r.idx;
    if (r.channel === null) {
      // no subscribers: acknowledged and discarded
      data.msgPublished[ni]!++;
      finishJoinOk(span, t);
      return;
    }
    const ctx = span.ctx;
    const id = nextMsgId++;
    const res = r.channel.append(ctx.key, id, t);
    if (!res.ok) {
      data.msgRejected[ni]!++;
      finishNode(span, false, R_BACKLOG, R_BACKLOG, t);
      return;
    }
    data.msgPublished[ni]!++;
    const rec: MsgRec = {
      id,
      key: ctx.key,
      op: ctx.op,
      hop: ctx.asyncHop + 1,
      publishedUs: t,
      remaining: r.spec.behavior === "queue" ? 1 : r.consumeEdges.length,
      traceRecs: [],
    };
    const tr = ctx.trace;
    if (tr !== null) {
      const copies = r.spec.behavior === "queue" ? 1 : r.consumeEdges.length;
      for (let i = 0; i < copies && tr.messages.length < MAX_TRACE_MESSAGES; i++) {
        const mt: MsgTraceRec = {
          messageId: id,
          brokerNode: r.idx,
          edge: r.consumeEdges[i]!,
          partition: res.message.partition,
          offset: res.message.offset,
          publishedUs: t,
          attempts: 0,
          completedUs: -1,
          outcome: "pending",
        };
        tr.messages.push(mt);
        rec.traceRecs.push(mt);
      }
    }
    messages.set(id, rec);
    scheduleWake(r.idx, t);
    finishJoinOk(span, t);
  }

  const finishMessageGroup = (rec: MsgRec): void => {
    rec.remaining--;
    if (rec.remaining <= 0) messages.delete(rec.id);
  };

  const startDelivery = (r: NodeRT, g: number, consumer: number, d: Delivery, t: number): boolean => {
    const rec = messages.get(d.message.messageId);
    const channel = r.channel as MessageChannel;
    const gi = r.spec.behavior === "queue" ? 0 : g;
    let edge = r.consumeEdges[gi]!;
    if (r.spec.behavior === "queue" && r.consumePicker !== null) {
      const all: number[] = [];
      for (let i = 0; i < r.consumeEdges.length; i++) all.push(i);
      edge = r.consumeEdges[r.consumePicker.pick(all)]!;
    }
    if (rec === undefined) {
      channel.ack(d, t);
      return false;
    }
    const traceRec = rec.traceRecs.length === 0 ? null : rec.traceRecs[r.spec.behavior === "queue" ? 0 : g]! ?? null;
    if (traceRec !== null) {
      traceRec.attempts = d.attempt;
      traceRec.edge = edge;
    }
    if (rec.hop > FLOW_LIMITS.maxAsyncHops) {
      channel.ack(d, t);
      data.gDropped[bk(t) * E + edge]!++;
      if (traceRec !== null) {
        traceRec.outcome = "dropped";
        traceRec.completedUs = t;
      }
      finishMessageGroup(rec);
      return false;
    }
    const ctx: Ctx = {
      isMessage: true,
      id: rec.id,
      op: rec.op,
      key: rec.key,
      startUs: t,
      asyncHop: rec.hop,
      trace: null,
      rec,
      delivery: d,
      brokerNode: r.idx,
      consumer,
    };
    advanceBusy(r, g, t);
    r.groupBusy[g]![consumer] = 1;
    r.groupBusyCount[g]!++;
    sendCall(ctx, null, edge, t);
    return true;
  };

  const onWake = (n: number, t: number): void => {
    const r = rts[n]!;
    r.pendingWakes.delete(t);
    const channel = r.channel;
    if (channel === null || isDown(r, t)) return;
    const groups = r.groupBusy.length;
    for (let g = 0; g < groups; g++) {
      const consumers = channel.consumers(g);
      for (let c = 0; c < consumers; c++) {
        if (r.groupBusy[g]![c]! === 1) continue;
        for (;;) {
          const d = channel.poll(g, c, t);
          if (d === null) break;
          if (startDelivery(r, g, c, d, t)) break;
        }
      }
    }
    let nxt: number | null = null;
    for (let g = 0; g < groups; g++) {
      const x = channel.nextRetryUs(g);
      if (x !== null && x > t && (nxt === null || x < nxt)) nxt = x;
    }
    if (nxt !== null) scheduleWake(n, nxt);
  };

  function onDeliverySettled(span: Span, ok: boolean, t: number): void {
    const ctx = span.ctx;
    const d = ctx.delivery as Delivery;
    const rec = ctx.rec as MsgRec;
    const r = rts[ctx.brokerNode]!;
    const channel = r.channel as MessageChannel;
    const g = r.spec.behavior === "queue" ? 0 : d.groupIndex;
    const b = bk(t);
    const traceRec = rec.traceRecs.length === 0 ? null : rec.traceRecs[r.spec.behavior === "queue" ? 0 : g]! ?? null;
    advanceBusy(r, g, t);
    r.groupBusy[g]![ctx.consumer] = 0;
    r.groupBusyCount[g]!--;
    if (ok) {
      channel.ack(d, t);
      histAdd(data.edgeLat, b * E + span.edge, t - rec.publishedUs);
      if (traceRec !== null) {
        traceRec.outcome = "acked";
        traceRec.completedUs = t;
      }
      finishMessageGroup(rec);
    } else {
      const res = channel.nack(d, t);
      if (res.kind === "retry") {
        data.gRetries[b * E + span.edge]!++;
        scheduleWake(r.idx, res.retryAtUs);
      } else {
        if (res.kind === "dead_letter") data.gDead[b * E + span.edge]!++;
        else data.gDropped[b * E + span.edge]!++;
        if (traceRec !== null) {
          traceRec.outcome = res.kind === "dead_letter" ? "dead_letter" : "dropped";
          traceRec.completedUs = t;
        }
        finishMessageGroup(rec);
      }
    }
    scheduleWake(r.idx, t);
  }

  // ---- arrivals ----
  let arrivalClock = 0;
  const keyDraw = keyFn;
  const nextGapUs = (t: number): number => {
    const u = rng.next();
    // Skip any zero-rate windows (spike multiplier <= 0), then draw the gap at the rate in
    // effect where arrivals resume, so no extra arrival lands exactly on the window boundary.
    let at = t;
    let rate = rps * (trafficWindows.length > 0 ? multAt(trafficWindows, at) : 1);
    while (!(rate > 0)) {
      const resume = trafficWindowEndAt(at);
      if (!(resume > at) || !Number.isFinite(resume)) return -1;
      at = resume;
      rate = rps * multAt(trafficWindows, at);
    }
    const gap = workload.arrival === "uniform" ? 1e6 / rate : (-Math.log(1 - u) * 1e6) / rate;
    return at - t + gap;
  };
  const scheduleNextArrival = (t: number): void => {
    const gap = nextGapUs(t);
    if (gap < 0) return;
    arrivalClock += gap;
    // A gap drawn before a zero-rate window must not land inside it: re-draw from the landing point.
    while (trafficWindows.length > 0 && !(multAt(trafficWindows, arrivalClock) > 0)) {
      const more = nextGapUs(arrivalClock);
      if (more < 0) return;
      arrivalClock += more;
    }
    const at = Math.max(t, Math.round(arrivalClock));
    if (at < durationUs) schedule(at, EV_ARRIVAL, null, 0, 0);
  };

  const onArrival = (t: number): void => {
    scheduleNextArrival(t);
    const op = rng.next() < readRatio ? 0 : 1;
    const key = keyDraw();
    const id = nextReqId++;
    const b = bk(t);
    data.reqOffered[b]!++;
    if (liveRequests >= FLOW_LIMITS.maxLiveRequests) {
      data.reqFailed[b]!++;
      data.reqFailR[b * NR + R_OVERLOAD]!++;
      data.nodeArr[b * N + clientIdx]!++;
      data.nodeFail[b * N + clientIdx]!++;
      data.nodeFailR[(b * N + clientIdx) * NR + R_OVERLOAD]!++;
      return;
    }
    liveRequests++;
    let tr: TraceRec | null = null;
    if (id % traceEvery === 0 && traces.length < FLOW_LIMITS.maxTraces) {
      tr = {
        requestId: id,
        op,
        key,
        startUs: t,
        endUs: -1,
        outcome: "pending",
        failure: -1,
        spans: [],
        messages: [],
        truncated: false,
      };
      traces.push(tr);
    }
    const ctx: Ctx = {
      isMessage: false,
      id,
      op,
      key,
      startUs: t,
      asyncHop: 0,
      trace: tr,
      rec: null,
      delivery: null,
      brokerNode: -1,
      consumer: -1,
    };
    const root = newSpan(ctx, null, -1, clientIdx, 0, t);
    root.arriveUs = t;
    data.nodeArr[b * N + clientIdx]!++;
    routeDownstream(root, t);
  };

  // ---- initial events ----
  for (const f of faults) {
    if (f.kind === "cache-flush") {
      const n = nodeIndex.get(f.targetId);
      if (n !== undefined && rts[n]!.cache) {
        schedule(Math.round(Math.max(0, f.startMs) * 1000), EV_FLUSH, null, n, 0);
      }
    }
  }
  for (const r of rts) {
    if (r.channel !== null) {
      for (const w of r.kill) if (Number.isFinite(w.e)) scheduleWake(r.idx, w.e);
    }
  }
  scheduleNextArrival(0);

  // ---- main loop ----
  let truncation: { limit: string; atMs: number } | undefined;
  closeBoundaries(0);
  while (heap.size > 0) {
    const ev = heap.peek();
    if (ev.t >= horizonUs) break;
    if (eventCount >= maxEvents) {
      truncation = { limit: "maxEvents", atMs: ev.t / 1000 };
      horizonUs = ev.t;
      break;
    }
    closeBoundaries(ev.t);
    heap.pop();
    eventCount++;
    switch (ev.kind) {
      case EV_ARRIVAL:
        onArrival(ev.t);
        break;
      case EV_CALL_ARRIVE:
        onCallArrive(ev.span as Span, ev.t);
        break;
      case EV_SERVICE_END:
        onServiceEnd(ev.span as Span, ev.x, ev.t);
        break;
      case EV_RESPONSE:
        settleSpan(ev.span as Span, ev.x === 0, ev.x - 1, ev.y, ev.t, false);
        break;
      case EV_TIMEOUT:
        settleSpan(ev.span as Span, false, R_TIMEOUT, R_TIMEOUT, ev.t, true);
        break;
      case EV_WAKE:
        onWake(ev.x, ev.t);
        break;
      case EV_FLUSH: {
        const c = rts[ev.x]!.cache;
        if (c) c.flush();
        break;
      }
      default:
        break;
    }
  }
  if (truncation) {
    B = Math.max(1, Math.ceil(horizonUs / bucketUs));
  }
  data.simulatedUs = horizonUs;
  data.B = B;
  // finalize remaining boundaries at the horizon
  while (nextBoundary <= B) {
    snapshot(nextBoundary);
    nextBoundary++;
  }

  // ---- traces ----
  const outTraces: RequestTrace[] = traces.map((tr) => buildTrace(tr, rts, edges, nodes, eMode));

  const store: FlowBucketStore = { bucketMs, count: B, data };
  const partial: FlowRunResult = {
    engineVersion: FLOW_ENGINE_VERSION,
    graphId: graph.id,
    workload,
    faults,
    status: truncation ? "truncated" : "complete",
    ...(truncation ? { truncation } : {}),
    simulatedMs: horizonUs / 1000,
    eventCount,
    total: undefined as unknown as FlowWindowTelemetry,
    series: undefined as unknown as FlowSeries,
    traces: outTraces,
    fingerprint: "",
    buckets: store,
  };
  const total = flowWindowAt(partial, partial.simulatedMs, Infinity);
  const series = buildSeries(data, rts);
  const fingerprint = fnv1aHex(JSON.stringify([total.architecture, total.components, total.edges, series]));
  return { ...partial, total, series, fingerprint };
}

// ---------------------------------------------------------------------------
// Trace building
// ---------------------------------------------------------------------------

function buildTrace(
  tr: TraceRec,
  rts: readonly NodeRT[],
  edges: ExecutionGraph["edges"],
  nodes: ExecutionGraph["nodes"],
  eMode: readonly FlowEdgeMode[],
): RequestTrace {
  const ms = (us: number): number | null => (us < 0 ? null : us / 1000);
  const spans: FlowSpan[] = tr.spans.map((s) => {
    let outcome: SpanOutcome | "pending" = "pending";
    if (s.settled) outcome = s.outcome === 1 ? "ok" : s.timedOut ? "timeout" : "failed";
    else if (s.parent !== null && s.parent.joinDone) outcome = "abandoned";
    const out: {
      -readonly [K in keyof FlowSpan]: FlowSpan[K];
    } = {
      spanId: s.id,
      parentSpanId: s.parent ? s.parent.id : null,
      nodeId: nodes[s.node]!.id,
      edgeId: s.edge >= 0 ? edges[s.edge]!.id : null,
      mode: s.edge >= 0 ? eMode[s.edge]! : "root",
      depth: s.depth,
      sentMs: s.sentUs / 1000,
      arrivedMs: ms(s.arriveUs),
      serviceStartMs: ms(s.startUs),
      serviceEndMs: ms(s.svcEndUs),
      settledMs: ms(s.settleUs),
      outcome,
    };
    if (s.failure >= 0) out.failure = REASONS[s.failure]!;
    if (s.cache !== 0) out.cache = s.cache === 1 ? "hit" : s.cache === 2 ? "miss" : "bypass";
    if (s.pool > -2) {
      const beh = rts[s.node]!.spec.behavior;
      if (beh === "replica-set") out.pool = s.pool - 1;
      else if (beh === "shard-ring") out.pool = s.pool;
    }
    if (s.stale >= 0) out.staleRead = s.stale === 1;
    if (s.policy !== null) out.routing = s.policy;
    if (s.degraded) out.degraded = true;
    return out;
  });
  const messages: MessageTrace[] = tr.messages.map((m) => ({
    messageId: m.messageId,
    brokerId: nodes[m.brokerNode]!.id,
    edgeId: edges[m.edge]!.id,
    partition: m.partition,
    offset: m.offset,
    publishedMs: m.publishedUs / 1000,
    attempts: m.attempts,
    completedMs: m.completedUs < 0 ? null : m.completedUs / 1000,
    outcome: m.outcome,
  }));
  const out: {
    -readonly [K in keyof RequestTrace]: RequestTrace[K];
  } = {
    requestId: tr.requestId,
    operation: tr.op === 0 ? "read" : "write",
    key: tr.key,
    startMs: tr.startUs / 1000,
    endMs: tr.endUs < 0 ? null : tr.endUs / 1000,
    outcome: tr.outcome,
    spans,
    messages,
    truncatedSpans: tr.truncated,
  };
  if (tr.failure >= 0) out.failure = REASONS[tr.failure]!;
  return out;
}

// ---------------------------------------------------------------------------
// Fingerprint
// ---------------------------------------------------------------------------

function fnv1aHex(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ---------------------------------------------------------------------------
// Telemetry assembly
// ---------------------------------------------------------------------------

function boundaryUs(d: FlowData, k: number): number {
  return Math.min(k * d.bucketUs, d.simulatedUs);
}

function sumI32(arr: Int32Array, stride: number, offset: number, first: number, last: number): number {
  let s = 0;
  for (let b = first; b <= last; b++) s += arr[b * stride + offset]!;
  return s;
}

function reasonRecord(
  arr: Int32Array,
  base: (b: number) => number,
  first: number,
  last: number,
): Partial<Record<FlowFailureReason, number>> {
  const out: Partial<Record<FlowFailureReason, number>> = {};
  for (let r = 0; r < NR; r++) {
    let s = 0;
    for (let b = first; b <= last; b++) s += arr[base(b) * NR + r]!;
    if (s > 0) out[REASONS[r]!] = s;
  }
  return out;
}

export function flowWindowAt(
  result: FlowRunResult,
  timeMs: number,
  windowMs: number = DEFAULT_WINDOW_MS,
): FlowWindowTelemetry {
  const d = result.buckets.data as FlowData;
  const { N, E, P } = d;
  const simMs = d.simulatedUs / 1000;
  const t = Math.min(simMs, Math.max(0, Number.isFinite(timeMs) ? timeMs : 0));
  const bm = d.bucketMs;
  // Only buckets that are complete at t are included (no events after the
  // playhead leak in). At/after the end of the run every bucket is complete.
  let last = t >= simMs ? d.B - 1 : Math.floor(t / bm) - 1;
  if (last > d.B - 1) last = d.B - 1;
  let first = 0;
  if (Number.isFinite(windowMs)) {
    first = Math.floor(Math.max(0, t - Math.max(0, windowMs)) / bm);
    if (first > last) first = Math.max(0, last);
  }
  if (last < 0) {
    first = 0;
    last = -1;
  }
  const kStart = first;
  const kEnd = last + 1;
  const fromUs = boundaryUs(d, kStart);
  const toUs = boundaryUs(d, kEnd);
  const spanUs = toUs - fromUs;
  const sec = spanUs / 1e6;

  // ---- components ----
  const components: Record<string, ComponentTelemetry> = {};
  let peak: { nodeId: string; value: number } | null = null;
  for (let n = 0; n < N; n++) {
    const meta = d.nodes[n]!;
    const isClient = meta.behavior === "client";
    const arrivals = sumI32(d.nodeArr, N, n, first, last);
    const completed = sumI32(d.nodeOk, N, n, first, last);
    const failed = sumI32(d.nodeFail, N, n, first, last);
    const failuresByReason = reasonRecord(d.nodeFailR, (b) => b * N + n, first, last);
    // pools
    let busy = 0;
    let slotsTotal = 0;
    let queueDepth = 0;
    const pools: StoragePoolTelemetry[] = [];
    let poolReqTotal = 0;
    for (let p = 0; p < meta.poolCount; p++) {
      const gp = meta.poolBase + p;
      const dBusy = d.snapBusy[kEnd * P + gp]! - d.snapBusy[kStart * P + gp]!;
      const q = d.snapQ[kEnd * P + gp]!;
      busy += dBusy;
      slotsTotal += meta.slots;
      queueDepth += q;
      let req = 0;
      for (let b = first; b <= last; b++) req += d.poolReq[b * P + gp]!;
      poolReqTotal += req;
      const role: StoragePoolTelemetry["role"] =
        meta.behavior === "shard-ring" ? "shard" : meta.behavior === "replica-set" ? (p === 0 ? "primary" : "replica") : "primary";
      pools.push({
        pool: meta.behavior === "replica-set" ? p - 1 : meta.behavior === "shard-ring" ? p : -1,
        role,
        requests: req,
        utilization: spanUs > 0 ? dBusy / (meta.slots * spanUs) : 0,
        queueDepth: q,
      });
    }
    void poolReqTotal;
    const utilization = isClient || spanUs <= 0 || slotsTotal === 0 ? null : busy / (slotsTotal * spanUs);
    if (utilization !== null && (peak === null || utilization > peak.value)) {
      peak = { nodeId: meta.id, value: utilization };
    }
    let maxQ = queueDepth;
    for (let b = first; b <= last; b++) maxQ = Math.max(maxQ, d.nodeMaxQ[b * N + n]!);
    let waitSum = 0;
    let waitCnt = 0;
    let svcSum = 0;
    let svcCnt = 0;
    for (let b = first; b <= last; b++) {
      waitSum += d.waitSumUs[b * N + n]!;
      waitCnt += d.waitCnt[b * N + n]!;
      svcSum += d.svcSumUs[b * N + n]!;
      svcCnt += d.svcCnt[b * N + n]!;
    }
    const latency = summarize(mergeRange(d.nodeLat, N, n, first, last));

    // cache
    let cache: CacheTelemetry | null = null;
    if (meta.behavior === "cache") {
      const o0 = (kStart * N + n) * CACHE_FIELDS;
      const o1 = (kEnd * N + n) * CACHE_FIELDS;
      const delta = (j: number): number => d.snapCache[o1 + j]! - d.snapCache[o0 + j]!;
      const lookups = delta(0);
      const hits = delta(1);
      const entries = d.snapCache[o1 + 7]!;
      cache = {
        lookups,
        hits,
        misses: delta(2),
        hitRatePct: lookups > 0 ? (hits / lookups) * 100 : null,
        evictions: delta(3),
        expirations: delta(4),
        invalidations: delta(5),
        flushes: delta(6),
        entries,
        capacity: meta.cacheCapacity,
        fillPct: meta.cacheCapacity > 0 ? (entries / meta.cacheCapacity) * 100 : null,
        backendRequestsAvoided: meta.hasDownstream ? hits : 0,
      };
    }

    // database / storage
    let database: DatabaseTelemetry | null = null;
    if (meta.behavior === "database" || meta.behavior === "replica-set" || meta.behavior === "shard-ring") {
      const replicaReads = sumI32(d.replReads, N, n, first, last);
      const staleReads = sumI32(d.staleReads, N, n, first, last);
      database = {
        reads: sumI32(d.dbReads, N, n, first, last),
        writes: sumI32(d.dbWrites, N, n, first, last),
        readLatency: summarize(mergeRange(d.dbReadLat, N, n, first, last)),
        writeLatency: summarize(mergeRange(d.dbWriteLat, N, n, first, last)),
        poolUtilization: utilization ?? 0,
        poolRejections: failuresByReason.queue_full ?? 0,
        pools,
        replication:
          meta.replLagMs === null
            ? null
            : {
                configuredLagMs: meta.replLagMs,
                backlog: d.snapReplBacklog[kEnd * N + n]!,
                observedLag: summarize(mergeRange(d.replLag, N, n, first, last)),
                replicaReads,
                staleReads,
                staleReadPct: replicaReads > 0 ? (staleReads / replicaReads) * 100 : null,
              },
      };
    }

    // messaging
    let messaging: MessagingTelemetry | null = null;
    if (meta.behavior === "broker" || meta.behavior === "queue") {
      const snap = d.snapMsg[kEnd * N + n]!;
      const partitions = snap
        ? snap.end.map((end, p) => ({ partition: p, endOffset: end, backlog: snap.backlog[p]! ?? 0 }))
        : [];
      const groups: ConsumerGroupTelemetry[] = [];
      for (let gi = 0; gi < meta.consumeEdges.length; gi++) {
        const e = meta.consumeEdges[gi]!;
        const gs = d.snapGrp[kEnd * E + e]!;
        const assignment = d.groupAssignment[e]! ?? [];
        const busyInt = d.snapGroupBusy[kEnd * E + e]! - d.snapGroupBusy[kStart * E + e]!;
        const consumers = meta.consumers;
        const active = meta.isQueue ? consumers : new Set(assignment).size;
        const e2e = summarize(mergeRange(d.edgeLat, E, e, first, last));
        groups.push({
          edgeId: d.edges[e]!.id,
          consumerNodeId: d.nodes[d.edges[e]!.target]!.id,
          consumers,
          activeConsumers: active,
          assignment,
          committedOffsets: gs ? gs.committed : [],
          lag: gs ? gs.lag : 0,
          delivered: sumI32(d.edgeSent, E, e, first, last),
          acked: sumI32(d.edgeOk, E, e, first, last),
          retries: sumI32(d.gRetries, E, e, first, last),
          deadLettered: sumI32(d.gDead, E, e, first, last),
          dropped: sumI32(d.gDropped, E, e, first, last),
          utilization: spanUs > 0 ? busyInt / (consumers * spanUs) : 0,
          endToEnd: e2e,
        });
      }
      messaging = {
        published: sumI32(d.msgPublished, N, n, first, last),
        rejected: sumI32(d.msgRejected, N, n, first, last),
        backlog: snap ? snap.backlog.reduce((a, b) => a + b, 0) : 0,
        backlogCapacity: meta.backlogCapacity,
        partitions,
        groups,
        deadLetterDepth: snap ? snap.dlq : 0,
      };
    }

    components[meta.id] = {
      nodeId: meta.id,
      kind: meta.kind,
      behavior: meta.behavior,
      arrivals,
      completed,
      failed,
      failuresByReason,
      utilization,
      queueDepth,
      maxQueueDepth: maxQ,
      queueCapacity: meta.queueCapacity,
      meanWaitMs: waitCnt > 0 ? waitSum / waitCnt / 1000 : null,
      latency,
      meanServiceMs: svcCnt > 0 ? svcSum / svcCnt / 1000 : null,
      capacitySlots: slotsTotal,
      cache,
      database,
      messaging,
      down: d.snapDown[kEnd * N + n]! === 1,
    };
  }

  // ---- edges ----
  const edgesOut: Record<string, EdgeTelemetry> = {};
  for (let e = 0; e < E; e++) {
    const succeeded = sumI32(d.edgeOk, E, e, first, last);
    edgesOut[d.edges[e]!.id] = {
      edgeId: d.edges[e]!.id,
      mode: d.edges[e]!.mode,
      sent: sumI32(d.edgeSent, E, e, first, last),
      succeeded,
      failed: sumI32(d.edgeFail, E, e, first, last),
      timeouts: sumI32(d.edgeTimeout, E, e, first, last),
      skippedByCondition: sumI32(d.edgeSkip, E, e, first, last),
      latency: summarize(mergeRange(d.edgeLat, E, e, first, last)),
      throughputPerSec: sec > 0 ? succeeded / sec : 0,
    };
  }

  // ---- architecture ----
  let offered = 0;
  let completed = 0;
  let failed = 0;
  for (let b = first; b <= last; b++) {
    offered += d.reqOffered[b]!;
    completed += d.reqCompleted[b]!;
    failed += d.reqFailed[b]!;
  }
  const architecture: ArchitectureTelemetry = {
    offeredRequests: offered,
    completedRequests: completed,
    failedRequests: failed,
    inFlight: d.snapLive[kEnd]!,
    offeredRps: sec > 0 ? offered / sec : 0,
    throughputRps: sec > 0 ? completed / sec : 0,
    errorPct: completed + failed > 0 ? (failed / (completed + failed)) * 100 : null,
    latency: summarize(mergeRange(d.reqE2E, 1, 0, first, last)),
    failuresByReason: reasonRecord(d.reqFailR, (b) => b, first, last),
    peakUtilization: peak,
  };

  return { fromMs: fromUs / 1000, toMs: toUs / 1000, architecture, components, edges: edgesOut };
}

function buildSeries(d: FlowData, rts: readonly NodeRT[]): FlowSeries {
  const { N, E, P, B } = d;
  const throughputRps: number[] = [];
  const offeredRps: number[] = [];
  const p95Ms: (number | null)[] = [];
  const errorPct: (number | null)[] = [];
  const utilization: Record<string, number[]> = {};
  const queueDepth: Record<string, number[]> = {};
  const consumerLag: Record<string, number[]> = {};
  const cacheHitPct: Record<string, (number | null)[]> = {};
  for (let n = 0; n < N; n++) {
    const meta = d.nodes[n]!;
    if (meta.behavior === "client") continue;
    utilization[meta.id] = [];
    queueDepth[meta.id] = [];
    if (meta.behavior === "cache") cacheHitPct[meta.id] = [];
  }
  for (const r of rts) {
    for (const e of r.consumeEdges) consumerLag[d.edges[e]!.id] = [];
  }
  for (let b = 0; b < B; b++) {
    const t0 = boundaryUs(d, b);
    const t1 = boundaryUs(d, b + 1);
    const dt = t1 - t0;
    const sec = dt / 1e6;
    throughputRps.push(sec > 0 ? d.reqCompleted[b]! / sec : 0);
    offeredRps.push(sec > 0 ? d.reqOffered[b]! / sec : 0);
    const h = d.reqE2E[b]!;
    p95Ms.push(h && h.count > 0 ? histPercentileMs(h, 0.95) : null);
    const done = d.reqCompleted[b]! + d.reqFailed[b]!;
    errorPct.push(done > 0 ? (d.reqFailed[b]! / done) * 100 : null);
    for (let n = 0; n < N; n++) {
      const meta = d.nodes[n]!;
      if (meta.behavior === "client") continue;
      let busy = 0;
      let q = 0;
      for (let p = 0; p < meta.poolCount; p++) {
        const gp = meta.poolBase + p;
        busy += d.snapBusy[(b + 1) * P + gp]! - d.snapBusy[b * P + gp]!;
        q += d.snapQ[(b + 1) * P + gp]!;
      }
      utilization[meta.id]!.push(dt > 0 && meta.poolCount > 0 ? busy / (meta.slots * meta.poolCount * dt) : 0);
      queueDepth[meta.id]!.push(q);
      if (meta.behavior === "cache") {
        const o0 = (b * N + n) * CACHE_FIELDS;
        const o1 = ((b + 1) * N + n) * CACHE_FIELDS;
        const lookups = d.snapCache[o1]! - d.snapCache[o0]!;
        cacheHitPct[meta.id]!.push(lookups > 0 ? ((d.snapCache[o1 + 1]! - d.snapCache[o0 + 1]!) / lookups) * 100 : null);
      }
    }
    for (const r of rts) {
      for (const e of r.consumeEdges) {
        const gs = d.snapGrp[(b + 1) * E + e]!;
        consumerLag[d.edges[e]!.id]!.push(gs ? gs.lag : 0);
      }
    }
  }
  return { bucketMs: d.bucketMs, throughputRps, offeredRps, p95Ms, errorPct, utilization, queueDepth, consumerLag, cacheHitPct };
}
