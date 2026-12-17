import type {
  LabChaosDef,
  LabChaosInjection,
  LabDefinition,
  LabGuidedExperiment,
  LabKernel,
  LabMetricComparison,
  LabRunInput,
  LabSnapshot,
  LabSweepPoint,
  LabTelemetryPoint,
} from "./labTypes";

/**
 * Deterministic lab runtime: replays a kernel from tick 0 with a fixed seed.
 * Pure TS, no DOM / Three.js / wall clock. Seeking backwards restarts from the
 * nearest retained checkpoint, so results never depend on playback history.
 */

/** Merges overrides onto parameter defaults, clamped to each parameter's range. */
export function resolveLabParameters(
  lab: LabDefinition,
  overrides: Readonly<Record<string, number>> = {}
): Record<string, number> {
  const resolved: Record<string, number> = {};
  for (const p of lab.parameters) {
    const raw = overrides[p.id];
    const value = raw === undefined || !Number.isFinite(raw) ? p.defaultValue : raw;
    resolved[p.id] = Math.min(p.max, Math.max(p.min, value));
  }
  return resolved;
}

/** Creates a timeline chaos injection from a trigger definition. */
export function createChaosInjection(
  trigger: LabChaosDef,
  atMs: number,
  existing: readonly LabChaosInjection[] = []
): LabChaosInjection {
  const ordinal = existing.filter((c) => c.id.startsWith(`${trigger.id}#`)).length + 1;
  return {
    id: `${trigger.id}#${ordinal}`,
    actionId: trigger.actionId,
    atMs: Math.max(0, Math.round(atMs)),
    durationMs: trigger.durationMs,
    ...(trigger.targetId !== undefined ? { targetId: trigger.targetId } : {}),
    ...(trigger.magnitude !== undefined ? { magnitude: trigger.magnitude } : {}),
  };
}

export function buildLabRunInput(
  lab: LabDefinition,
  overrides: Readonly<Record<string, number>> = {},
  chaos: readonly LabChaosInjection[] = []
): LabRunInput {
  return {
    seed: lab.seed,
    durationMs: lab.durationMs,
    tickMs: lab.tickMs,
    parameters: resolveLabParameters(lab, overrides),
    chaos: [...chaos].sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id)),
  };
}

/** Input for a guided experiment's preset, layered on top of `baseOverrides`. */
export function buildExperimentRunInput(
  lab: LabDefinition,
  experiment: LabGuidedExperiment,
  baseOverrides: Readonly<Record<string, number>> = {}
): LabRunInput {
  const chaos: LabChaosInjection[] = [];
  for (const c of experiment.setup?.chaos ?? []) {
    const trigger = lab.chaosTriggers.find((t) => t.id === c.chaosId);
    if (trigger) chaos.push(createChaosInjection(trigger, c.atMs, chaos));
  }
  return buildLabRunInput(lab, { ...baseOverrides, ...(experiment.setup?.parameters ?? {}) }, chaos);
}

export function labRunInputKey(input: LabRunInput): string {
  return JSON.stringify(input);
}

const CHECKPOINT_EVERY_TICKS = 20;
const MAX_CHECKPOINTS = 128;

/**
 * Stateful-cache, pure-result session for one (kernel, input). Evaluating the
 * same time always returns an identical snapshot regardless of call order.
 */
export class LabSession<TState, TDetail> {
  readonly input: LabRunInput;
  private readonly kernel: LabKernel<TState, TDetail>;
  private readonly checkpoints = new Map<number, TState>();
  private readonly history: LabTelemetryPoint[] = [];
  private historyComputedToTick = -1;

  constructor(kernel: LabKernel<TState, TDetail>, input: LabRunInput) {
    this.kernel = kernel;
    this.input = input;
    this.checkpoints.set(0, kernel.init(input));
  }

  get lastTick(): number {
    return Math.floor(this.input.durationMs / this.input.tickMs);
  }

  tickForTime(timeMs: number): number {
    const clamped = Number.isFinite(timeMs) ? Math.min(this.input.durationMs, Math.max(0, timeMs)) : 0;
    return Math.floor(clamped / this.input.tickMs);
  }

  /** State after applying ticks 1..tick (tick 0 = initial state). */
  stateAt(tick: number): TState {
    const target = Math.max(0, Math.min(this.lastTick, Math.floor(tick)));
    let startTick = 0;
    for (const t of this.checkpoints.keys()) {
      if (t <= target && t > startTick) startTick = t;
    }
    let state = this.checkpoints.get(startTick) as TState;
    for (let t = startTick + 1; t <= target; t++) {
      state = this.kernel.step(state, t, t * this.input.tickMs, this.input);
      if (t % CHECKPOINT_EVERY_TICKS === 0 && !this.checkpoints.has(t) && this.checkpoints.size < MAX_CHECKPOINTS) {
        this.checkpoints.set(t, state);
      }
    }
    return state;
  }

  snapshotAt(timeMs: number): LabSnapshot<TDetail> {
    const tick = this.tickForTime(timeMs);
    return this.kernel.snapshot(this.stateAt(tick), tick, tick * this.input.tickMs, this.input);
  }

  /**
   * Bounded per-tick metric history ending at `timeMs` (most recent `limit`
   * samples). Deterministic: sample i is always the snapshot at tick i.
   */
  historyUpTo(timeMs: number, limit: number, sampleEveryTicks = 1): readonly LabTelemetryPoint[] {
    const targetTick = this.tickForTime(timeMs);
    const every = Math.max(1, Math.floor(sampleEveryTicks));
    if (targetTick > this.historyComputedToTick) {
      let state = this.stateAt(this.historyComputedToTick + 1);
      for (let t = this.historyComputedToTick + 1; t <= targetTick; t++) {
        if (t > this.historyComputedToTick + 1) {
          state = this.kernel.step(state, t, t * this.input.tickMs, this.input);
        }
        const snap = this.kernel.snapshot(state, t, t * this.input.tickMs, this.input);
        this.history[t] = { timeMs: snap.timeMs, metrics: snap.metrics };
      }
      this.historyComputedToTick = targetTick;
    }
    const out: LabTelemetryPoint[] = [];
    for (let t = targetTick; t >= 0 && out.length < Math.max(1, limit); t -= every) {
      const point = this.history[t];
      if (point) out.push(point);
    }
    return out.reverse();
  }
}

const sessionCache = new Map<string, LabSession<unknown, unknown>>();
const MAX_SESSIONS = 24;

/** Shared bounded LRU of sessions keyed by (kernel id, input). */
export function getLabSession<TState, TDetail>(
  kernel: LabKernel<TState, TDetail>,
  input: LabRunInput
): LabSession<TState, TDetail> {
  const key = `${kernel.id}::${labRunInputKey(input)}`;
  const cached = sessionCache.get(key);
  if (cached) {
    sessionCache.delete(key);
    sessionCache.set(key, cached);
    return cached as LabSession<TState, TDetail>;
  }
  const session = new LabSession(kernel, input);
  if (sessionCache.size >= MAX_SESSIONS) {
    const oldest = sessionCache.keys().next().value;
    if (oldest !== undefined) sessionCache.delete(oldest);
  }
  sessionCache.set(key, session as LabSession<unknown, unknown>);
  return session;
}

export function evaluateLab<TState, TDetail>(
  kernel: LabKernel<TState, TDetail>,
  input: LabRunInput,
  timeMs: number
): LabSnapshot<TDetail> {
  return getLabSession(kernel, input).snapshotAt(timeMs);
}

export function compareLabMetrics(
  lab: LabDefinition,
  baseline: Readonly<Record<string, number>>,
  experiment: Readonly<Record<string, number>>,
  epsilon = 1e-9
): readonly LabMetricComparison[] {
  return lab.metrics.map((m) => {
    const b = baseline[m.id] ?? 0;
    const e = experiment[m.id] ?? 0;
    const delta = e - b;
    const verdict =
      Math.abs(delta) <= epsilon
        ? "unchanged"
        : (delta < 0) === (m.betterWhen === "lower")
          ? "improved"
          : "regressed";
    return { metricId: m.id, baseline: b, experiment: e, delta, verdict };
  });
}

/** Runs baseline (defaults, no chaos) and experiment inputs to `atMs` and compares. */
export function compareLabRuns<TState, TDetail>(
  lab: LabDefinition,
  kernel: LabKernel<TState, TDetail>,
  experimentInput: LabRunInput,
  atMs: number = lab.durationMs
): readonly LabMetricComparison[] {
  const baseline = evaluateLab(kernel, buildLabRunInput(lab), atMs);
  const experiment = evaluateLab(kernel, experimentInput, atMs);
  return compareLabMetrics(lab, baseline.metrics, experiment.metrics);
}

/** Deterministic parameter sweep: one full run per value. */
export function sweepLabParameter<TState, TDetail>(
  lab: LabDefinition,
  kernel: LabKernel<TState, TDetail>,
  parameterId: string,
  values: readonly number[],
  baseOverrides: Readonly<Record<string, number>> = {},
  atMs: number = lab.durationMs
): readonly LabSweepPoint[] {
  return values.map((value) => {
    const input = buildLabRunInput(lab, { ...baseOverrides, [parameterId]: value });
    // Uncached: sweeps should not evict interactive sessions.
    return { value, metrics: new LabSession(kernel, input).snapshotAt(atMs).metrics };
  });
}
